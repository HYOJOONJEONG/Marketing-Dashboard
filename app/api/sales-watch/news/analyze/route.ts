import { NextResponse } from "next/server"
import { readSalesWatchCrmSnapshot } from "@/lib/shared-db-store"
import { salesWatchRequestAllowed } from "@/lib/sales-watch-access"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

type NewsInput = { id: number; title: string; description: string; knownOwner?: string }
type CRMMatch = { company: string; department: string; industry: string; product: string; registeredRows: number; departmentMentioned: boolean; departmentRelated: boolean }
type Analysis = { id: number; kind: "인사·조직" | "채용" | "기타"; score: number; reason: string; action: string; owner: string; ownerReason: string; crmMatches: CRMMatch[] }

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

  const safeItems = items.map((item, index) => ({
    id: Number.isInteger(item.id) ? item.id : index,
    title: String(item.title || "").slice(0, 240),
    description: String(item.description || "").slice(0, 320),
    knownOwner: ["이상철", "신무길", "이홍민", "정효준", "조홍희", "정진영", "박혜리"].includes(String(item.knownOwner || "")) ? String(item.knownOwner) : "",
  }))
  const snapshot = await readSalesWatchCrmSnapshot().catch(() => null)
  const crmByItem = new Map<number, CRMMatch[]>()
  const crmEvidence = safeItems.map((item) => {
    const articleText = normalize(`${item.title} ${item.description}`)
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
    return { id: item.id, title: item.title, description: item.description, knownOwner: item.knownOwner, crm: matches.map(({ company, department, industry, product, registeredRows, departmentMentioned }) => ({ company, department, industry, product, registeredRows, departmentMentioned })) }
  })
  const owners = "이상철: ㄱ~ㅅ 증권사, 공기업 / 신무길: ㅇ~ㅎ 증권사, 정부기관 / 이홍민: 기업 / 정효준: 은행·공사·전광판 / 조홍희: 자산운용·연기금 / 정진영: 기타금융·외국계 / 박혜리: 보험·중개사"
  const prompt = `금융 B2B 영업신호 보조 분석. 기사 근거만 사용하고 구매의사를 단정하지 마세요.
담당자 기준: ${owners}
CRM은 회사/부서별 상품 등록 행수입니다. 수량 열이 없는 원본이므로 행수를 실제 단말기 대수라고 표현하지 마세요. 기사에서 회사/부서명이 일치하면 CRM 정보를 참고하세요.
응답은 반드시 JSON 객체 {"items":[...]}만 반환하세요. 배열 원소 형식: {id,kind("인사·조직"|"채용"|"기타"),score(0~100),reason(25자 이내),action(30자 이내),owner,ownerReason(30자 이내)}. knownOwner는 우선 유지, 근거가 약하면 미배정. 채용·인력충원·조직신설/확대·임원인사처럼 명시적인 변화가 없고 일반 영업/상품/시장 뉴스라면 kind="기타", score는 0~35로 제한하세요. CRM에 기존 부서나 상품이 있다는 사실만으로 현재 영업기회를 높게 평가하지 마세요. 명시적 변화 신호가 있고 CRM 부서까지 연관될 때만 70점 이상을 부여하세요.
입력: ${JSON.stringify(crmEvidence)}`

  const configuredBase = process.env.OLLAMA_BASE_URL?.trim()
  const ollamaBase = configuredBase || (process.env.NODE_ENV === "development" ? "http://127.0.0.1:11434" : "")
  if (!ollamaBase) return NextResponse.json({ error: "Ollama 서버 연결 주소가 아직 설정되지 않았습니다." }, { status: 503 })
  let ollamaUrl: URL
  try {
    ollamaUrl = new URL(ollamaBase)
    if (process.env.NODE_ENV === "production" && ollamaUrl.protocol !== "https:") throw new Error("HTTPS required")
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
        options: { temperature: 0, num_predict: 360, num_ctx: 4096 },
      }),
    })
    if (!response.ok) return NextResponse.json({ error: "Ollama 분석 요청에 실패했습니다." }, { status: 502 })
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
        action: String(entry.action || "").slice(0, 120),
        owner: source.knownOwner || (allowedOwners.includes(String(entry.owner)) ? String(entry.owner) : "미배정"),
        ownerReason: String(source.knownOwner ? "2026 유형분석의 업체별 기존 담당자 매칭" : entry.ownerReason || "").slice(0, 100),
        crmMatches: crmByItem.get(source.id) || [],
      }]
    })
    return NextResponse.json({ items: result, model: process.env.OLLAMA_MODEL || "qwen2.5:latest", crmSnapshotImportedAt: snapshot?.importedAt || null })
  } catch (error) {
    const message = error instanceof Error && error.name === "AbortError" ? "Ollama 분석 시간이 초과됐습니다." : "Ollama 서버에 연결하지 못했습니다. 서버 실행과 접속 주소를 확인해주세요."
    return NextResponse.json({ error: message }, { status: 503 })
  } finally {
    clearTimeout(timeout)
  }
}
