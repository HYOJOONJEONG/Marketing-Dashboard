import { NextResponse } from "next/server"
import territories from "@/lib/sales-watch-territories.json"
import { readSalesWatchCrmSnapshot } from "@/lib/shared-db-store"
import { salesWatchRequestAllowed } from "@/lib/sales-watch-access"
import { enqueueBatch } from "@/lib/sales-watch-queue"
import dns from "node:dns/promises"
import { isIP } from "node:net"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

type NewsInput = { id: number; title: string; description: string; url?: string; knownOwner?: string }
type CRMMatch = { company: string; department: string; industry: string; product: string; registeredRows: number; departmentMentioned: boolean; departmentRelated: boolean }
type Analysis = { id: number; kind: "인사·조직" | "채용" | "기타"; score: number; reason: string; summary: string; action: string; owner: string; ownerReason: string; crmMatches: CRMMatch[]; sourceType: "기사 원문" | "검색 설명"; sourceCharacters: number }

function isPublicIpv4(address: string) {
  const parts = address.split(".").map(Number)
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return false
  const [a, b, c] = parts
  return !(a === 0 || a === 10 || a === 127 || a >= 224 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && (b === 0 || b === 168)) || (a === 198 && (b === 18 || b === 19)) || (a === 100 && b >= 64 && b <= 127) || (a === 192 && b === 88 && c === 99))
}

function isPublicAddress(address: string, family: number) {
  if (family === 4) return isPublicIpv4(address)
  if (family !== 6) return false
  const value = address.toLowerCase().split("%")[0]
  const first = parseInt(value.split(":")[0] || "0", 16)
  if ((first & 0xe000) !== 0x2000) return false
  if (value.startsWith("2001:db8:") || value.startsWith("2001:0:")) return false
  return true
}

function htmlToText(html: string) {
  const clean = html.replace(/<!--[\s\S]*?-->/g, " ").replace(/<(script|style|noscript|svg|header|footer|nav|aside|form|button)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
  const findElement = (tag: string, openingIndex: number) => {
    const tokens = new RegExp(`<\\/?${tag}\\b[^>]*>`, "gi")
    tokens.lastIndex = openingIndex
    let depth = 1
    let token: RegExpExecArray | null
    while ((token = tokens.exec(clean))) {
      if (/^<\//.test(token[0])) depth--
      else if (!/\/>$/.test(token[0])) depth++
      if (depth === 0) return clean.slice(openingIndex + token[0].length, token.index)
    }
    return ""
  }
  let preferred = ""
  const openings = /<(article|main|div|section)\b[^>]*>/gi
  let opening: RegExpExecArray | null
  while ((opening = openings.exec(clean))) {
    const tag = opening[1].toLowerCase()
    const attributes = opening[0]
    const isArticleBody = /(?:id|class)\s*=\s*["'][^"']*(?:dic_area|newsct_article|articleBody|article_body|article-view|article_view|article_txt|article-body|article_content)[^"']*["']/i.test(attributes) || /itemprop\s*=\s*["']articleBody["']/i.test(attributes)
    const isSemanticArticle = tag === "article" || tag === "main"
    if (!isArticleBody && !isSemanticArticle) continue
    const text = findElement(tag, opening.index + opening[0].length).replace(/<br\s*\/?>|<\/(?:p|div|li|h[1-6])\s*>/gi, "\n").replace(/<[^>]+>/g, " ")
    if (text.trim().length > preferred.trim().length) preferred = text
    if (preferred.trim().length >= 400 && isArticleBody) break
  }
  if (!preferred) preferred = clean
  return preferred
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([\da-f]+);/gi, (_, code: string) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&nbsp;|&#160;/gi, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/[\t\u00a0 ]+/g, " ").replace(/\s*\n\s*/g, "\n").replace(/\n{3,}/g, "\n\n").trim()
}

async function readArticleText(rawUrl: string) {
  try {
    const article = new URL(rawUrl)
    if (article.protocol !== "https:" || article.username || article.password || isIP(article.hostname)) return ""
    const records = await dns.lookup(article.hostname, { all: true, verbatim: true })
    if (!records.length || records.some((record) => !isPublicAddress(record.address, record.family))) return ""
    const guard = (globalThis as typeof globalThis & { __salesWatchAllowArticleHost?: (hostname: string, addresses: string[]) => void }).__salesWatchAllowArticleHost
    guard?.(article.hostname, records.map((record) => record.address))
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 6500)
    try {
      const response = await fetch(article, { signal: controller.signal, redirect: "manual", cache: "no-store", headers: { Accept: "text/html", "User-Agent": "Mozilla/5.0 (compatible; SalesWatch/1.0)" } })
      if (!response.ok || !(response.headers.get("content-type") || "").toLowerCase().includes("text/html")) return ""
      const reader = response.body?.getReader()
      if (!reader) return ""
      const chunks: Uint8Array[] = []
      let size = 0
      while (size < 1024 * 1024) {
        const { done, value } = await reader.read()
        if (done) break
        const chunk = value.subarray(0, 1024 * 1024 - size)
        chunks.push(chunk)
        size += chunk.byteLength
        if (chunk.byteLength < value.byteLength) break
      }
      await reader.cancel().catch(() => {})
      return htmlToText(new TextDecoder().decode(Buffer.concat(chunks))).slice(0, 6500)
    } finally { clearTimeout(timeout) }
  } catch { return "" }
}

function normalize(value: string) {
  return value.toLocaleLowerCase().replace(/[\s·.,()（）\-_/]/g, "")
}

function longestCommonRun(left: string, right: string) {
  let best = 0
  let previous = new Array(right.length + 1).fill(0)
  for (const character of left) {
    const current = new Array(right.length + 1).fill(0)
    for (let index = 1; index <= right.length; index++) {
      if (character === right[index - 1]) {
        current[index] = previous[index - 1] + 1
        best = Math.max(best, current[index])
      }
    }
    previous = current
  }
  return best
}

export async function POST(request: Request) {
  if (!(await salesWatchRequestAllowed())) return NextResponse.json({ error: "로그인이 필요합니다." }, { status: 401 })

  let items: NewsInput[]
  try {
    const body = await request.json()
    items = Array.isArray(body.items) ? body.items.slice(0, 5) : []
  } catch {
    return NextResponse.json({ error: "기사 목록을 읽지 못했습니다." }, { status: 400 })
  }
  if (!items.length) return NextResponse.json({ items: [] })

  if (process.env.NODE_ENV === "production") {
    if (!process.env.SW_WORKER_KEY) return NextResponse.json({ error: "PC 분석 작업기 인증이 설정되지 않았습니다." }, { status: 503 })
    const item = items[0]
    if (!item || typeof item.url !== "string" || !/^https:\/\//i.test(item.url) || item.url.length > 2048) return NextResponse.json({ error: "기사 주소를 확인해주세요." }, { status: 400 })
    try {
      const [result] = await enqueueBatch("news-summary-v1", [{url: item.url, title: String(item.title || "").slice(0,240), description: String(item.description || "").slice(0,320)}])
      if (!result?.summary) return NextResponse.json({ pending: true }, { status: 202 })
      return NextResponse.json({ model: result.model, items: [{ ...result, id: item.id, owner: result.owner || "미배정", ownerReason: result.reason, crmMatches: result.registeredRows == null ? [] : [{ company: result.company, department: result.department, product: "단말기", registeredRows: result.registeredRows }] }] })
    } catch {
      return NextResponse.json({ error: "PC 분석 작업함에 연결하지 못했습니다." }, { status: 503 })
    }
  }

  const safeItems = await Promise.all(items.map(async (item, index) => ({
    id: Number.isInteger(item.id) ? item.id : index,
    title: String(item.title || "").slice(0, 240),
    description: String(item.description || "").slice(0, 320),
    articleText: await readArticleText(String(item.url || "")),
    knownOwner: ["이상철", "신무길", "이홍민", "정효준", "조홍희", "정진영", "박혜리"].includes(String(item.knownOwner || "")) ? String(item.knownOwner) : "",
  })))
  const snapshot = await readSalesWatchCrmSnapshot().catch(() => null)
  const crmByItem = new Map<number, CRMMatch[]>()
  const crmEvidence = safeItems.map((item) => {
    const articleText = normalize(`${item.title} ${item.description} ${item.articleText}`)
    const candidates = (snapshot?.records || []).filter((record) => {
      const company = normalize(record.company)
      return company.length >= 2 && articleText.includes(company)
    }).map((record) => {
      const departmentMentioned = Boolean(record.department && articleText.includes(normalize(record.department)))
      const normalizedDepartment = normalize(record.department)
      const commonRun = record.department ? longestCommonRun(normalizedDepartment, articleText) : 0
      const departmentRelated = Boolean(record.department && commonRun >= 4 && commonRun / normalizedDepartment.length >= 0.55)
      return { company: record.company, department: record.department, industry: record.industry, product: record.product, registeredRows: record.recordCount, departmentMentioned, departmentRelated }
    })
    const matches = candidates.filter((record) => record.departmentMentioned || record.departmentRelated).sort((left, right) => Number(right.departmentMentioned) - Number(left.departmentMentioned) || Number(right.departmentRelated) - Number(left.departmentRelated) || right.registeredRows - left.registeredRows).slice(0, 5)
    crmByItem.set(item.id, matches)
    return { id: item.id, title: item.title, description: item.description, articleText: item.articleText.length >= 400 ? item.articleText : "", knownOwner: item.knownOwner, crm: matches.map(({ company, department, industry, product, registeredRows, departmentMentioned }) => ({ company, department, industry, product, registeredRows, departmentMentioned })) }
  })
  const owners = JSON.stringify(territories)
  const prompt = `금융 B2B 뉴스 분석. 매 항목에 대해 제공된 기사 원문을 먼저 읽고 제목/검색설명은 보조 근거로만 사용하세요. 원문이 비어 있으면 검색 설명만 근거로 요약하고, 없는 사실을 만들지 마세요.
담당자 기준: ${owners}
디지털자산·가상자산·블록체인·토큰증권 관련 기사와 부서는 기존 업체 담당 정보와 무관하게 담당자 정효준으로 배정하세요. 그 외에는 특정 고객사 기존 담당자(knownOwner)를 우선하고, 없으면 위 담당영역 기준으로 배정하세요. ownerReason에는 어떤 업종/표현으로 배정했는지 짧게 적으세요.
CRM은 회사/부서별 상품 등록 행수입니다. 수량 열이 없는 원본이므로 행수를 실제 단말기 대수라고 표현하지 마세요. 기사에서 회사/부서명이 일치하면 CRM 정보를 참고하세요.
응답은 반드시 입력 id마다 빠짐없이 하나씩 JSON 객체 {"items":[...]}로 반환하세요. 배열 원소 형식: {id,kind("인사·조직"|"채용"|"기타"),score(0~100),reason(25자 이내),summary(근거에 기반한 핵심 내용 2~3문장 요약),action(30자 이내),owner,ownerReason(30자 이내)}. knownOwner는 우선 유지, 근거가 약하면 미배정. 채용·인력충원·조직신설/확대·임원인사처럼 명시적인 변화가 없고 일반 영업/상품/시장 뉴스라면 kind="기타", score는 0~35로 제한하세요. CRM에 기존 부서나 상품이 있다는 사실만으로 현재 영업기회를 높게 평가하지 마세요.
입력: ${JSON.stringify(crmEvidence)}`

  const configuredBase = process.env.OLLAMA_BASE_URL?.trim()
  const ollamaBase = configuredBase || (process.env.NODE_ENV === "development" ? "http://127.0.0.1:11434" : "")
  if (!ollamaBase) return NextResponse.json({ error: "Ollama 서버 연결 주소가 아직 설정되지 않았습니다." }, { status: 503 })
  let ollamaUrl: URL
  try {
    ollamaUrl = new URL(ollamaBase)
    if (ollamaUrl.protocol !== "https:" && !(process.env.NODE_ENV === "development" && ollamaUrl.protocol === "http:" && ollamaUrl.hostname === "127.0.0.1")) throw new Error("HTTPS required except for local development loopback")
  } catch {
    return NextResponse.json({ error: "운영 Ollama 연결은 HTTPS 주소로 설정해야 합니다." }, { status: 503 })
  }
  ollamaUrl.pathname = `${ollamaUrl.pathname.replace(/\/$/, "")}/api/chat`
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 90000)
  try {
    const response = await fetch(ollamaUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(process.env.OLLAMA_API_KEY ? { Authorization: `Bearer ${process.env.OLLAMA_API_KEY}` } : {}) },
      signal: controller.signal,
      cache: "no-store",
      body: JSON.stringify({
        model: process.env.OLLAMA_MODEL || "qwen2.5:latest",
        messages: [{ role: "user", content: prompt }],
        stream: false,
        format: "json",
        keep_alive: "5m",
        options: { temperature: 0, num_predict: 1100, num_ctx: 8192 },
      }),
    })
    if (!response.ok) return NextResponse.json({ error: `Ollama 분석 요청에 실패했습니다. (HTTP ${response.status})` }, { status: 502 })
    const payload = await response.json()
    let parsed: unknown
    try { parsed = JSON.parse(payload.message?.content || "null") } catch { parsed = null }
    const candidates = Array.isArray(parsed) ? parsed : Array.isArray((parsed as { items?: unknown[] } | null)?.items) ? (parsed as { items: unknown[] }).items : []
    const byId = new Map(safeItems.map((item) => [item.id, item]))
    const result: Analysis[] = candidates.flatMap((entry: Record<string, unknown>) => {
      const source = byId.get(Number(entry.id))
      if (!source) return []
      const kind = entry.kind === "인사·조직" || entry.kind === "채용" ? entry.kind : "기타"
      const allowedOwners = ["이상철", "신무길", "이홍민", "정효준", "조홍희", "정진영", "박혜리"]
      return [{
        id: source.id,
        kind,
        score: Math.max(0, Math.min(100, Math.round(Number(entry.score) || 0))),
        reason: String(entry.reason || "").slice(0, 100),
        summary: String(entry.summary || "").slice(0, 600),
        action: String(entry.action || "").slice(0, 120),
        owner: /디지털자산|가상자산|블록체인|토큰증권|암호화폐|crypto|digital asset/i.test(`${source.title} ${source.description} ${source.articleText}`) ? "정효준" : source.knownOwner || (allowedOwners.includes(String(entry.owner)) ? String(entry.owner) : "미배정"),
        ownerReason: /디지털자산|가상자산|블록체인|토큰증권|암호화폐|crypto|digital asset/i.test(`${source.title} ${source.description} ${source.articleText}`) ? "디지털자산 담당영역 · 정효준 배정" : String(source.knownOwner ? "2026 유형분석의 업체별 기존 담당자 매칭" : entry.ownerReason || "").slice(0, 100),
        crmMatches: crmByItem.get(source.id) || [],
        sourceType: source.articleText.length >= 400 ? "기사 원문" : "검색 설명",
        sourceCharacters: source.articleText.length >= 400 ? source.articleText.length : source.description.length,
      }]
    })
    if (result.length !== safeItems.length || result.some((item) => !item.summary.trim())) return NextResponse.json({ error: "Ollama가 일부 기사 요약을 반환하지 않았습니다. 다시 시도해주세요." }, { status: 502 })
    return NextResponse.json({ items: result, model: process.env.OLLAMA_MODEL || "qwen2.5:latest", aiAnalyzed: true, crmSnapshotImportedAt: snapshot?.importedAt || null })
  } catch (error) {
    const message = error instanceof Error && error.name === "AbortError" ? "Ollama 분석 시간이 초과됐습니다." : "Ollama 서버에 연결하지 못했습니다. 서버 실행과 접속 주소를 확인해주세요."
    return NextResponse.json({ error: message }, { status: 503 })
  } finally {
    clearTimeout(timeout)
  }
}
