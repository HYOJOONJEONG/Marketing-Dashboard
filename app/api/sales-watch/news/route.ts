import { NextResponse } from "next/server"
import { readSalesWatchCrmSnapshot } from "@/lib/shared-db-store"
import { salesWatchRequestAllowed } from "@/lib/sales-watch-access"
import { localPull } from "@/lib/sales-watch-local-pull"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

type NaverNewsItem = {
  title?: string
  originallink?: string
  link?: string
  description?: string
  thumbnail?: string
  image?: string
  imageUrl?: string
  pubDate?: string
}

function classifyNews(title: string): "인사·조직" | "채용" | "기타" {
  const text = title.toLowerCase()
  if (/(채용|모집|공개채용|경력직|신입사원|인턴|인재 영입|인력 영입|구인)/.test(text)) return "채용"
  if (/(인사|임원|대표이사|사장|부사장|전무|상무|본부장|보직|승진|선임|취임|사임|조직개편|조직 신설|조직 확대|부서 신설|그룹 신설|본부 신설)/.test(text)) return "인사·조직"
  return "기타"
}

function cleanText(value: unknown) {
  return String(value ?? "").replace(/<[^>]*>/g, "").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&")
}

export async function GET(request: Request) {
  if (!(await salesWatchRequestAllowed())) return NextResponse.json({ error: "로그인이 필요합니다." }, { status: 401 })

  const { searchParams } = new URL(request.url)
  const query = (searchParams.get("query") || "금융").trim()
  if (query.length < 2 || query.length > 100) return NextResponse.json({ error: "검색어는 2~100자로 입력해주세요." }, { status: 400 })

  const mode = process.env.NAVER_API_MODE === "legacy" ? "legacy" : "hub"
  const clientId = mode === "hub" ? process.env.NAVER_API_CLIENT_ID : process.env.NAVER_CLIENT_ID
  const clientSecret = mode === "hub" ? process.env.NAVER_API_CLIENT_SECRET : process.env.NAVER_CLIENT_SECRET
  if (!clientId?.trim() || !clientSecret?.trim()) {
    return NextResponse.json({ error: mode === "hub" ? "NAVER API HUB 키를 .env.local에 설정한 뒤 로컬 서버를 다시 시작해주세요." : "기존 네이버 검색 API 키를 .env.local에 설정한 뒤 로컬 서버를 다시 시작해주세요." }, { status: 503 })
  }

  const display = Math.min(100, Math.max(1, Number(searchParams.get("display")) || 100))
  const endpoint = mode === "hub"
    ? "https://naverapihub.apigw.ntruss.com/search/v1/news"
    : "https://openapi.naver.com/v1/search/news.json"
  const url = new URL(endpoint)
  url.searchParams.set("query", query)
  url.searchParams.set("display", String(display))
  url.searchParams.set("sort", "date")
  if (mode === "hub") url.searchParams.set("format", "json")

  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 10000)
  try {
    const headers: Record<string, string> = mode === "hub"
      ? { "X-NCP-APIGW-API-KEY-ID": clientId, "X-NCP-APIGW-API-KEY": clientSecret }
      : { "X-Naver-Client-Id": clientId, "X-Naver-Client-Secret": clientSecret }
    const response = await fetch(url, { headers, signal: controller.signal, cache: "no-store" })
    if (!response.ok) {
      const status = response.status === 401 || response.status === 403 ? 502 : response.status === 429 ? 429 : 502
      const message = response.status === 401 || response.status === 403
        ? "인증에 실패했습니다. API 종류와 키, 뉴스 검색 권한을 확인해주세요."
        : response.status === 429 ? "네이버 API 호출 한도를 초과했습니다. 잠시 후 다시 시도해주세요." : `네이버 뉴스 검색이 실패했습니다. (HTTP ${response.status})`
      return NextResponse.json({ error: message }, { status })
    }
    const payload = await response.json() as { total?: number; items?: NaverNewsItem[] }
    const items = (Array.isArray(payload.items) ? payload.items : []).map((item) => {
      const title = cleanText(item.title)
      return {
      title,
      kind: classifyNews(title),
      description: cleanText(item.description),
      url: item.originallink || item.link || "",
      naverUrl: item.link || "",
      thumbnail: item.thumbnail || item.image || item.imageUrl || "",
      publishedAt: item.pubDate || "",
    }})
    let snapshot = null
    let crmAvailable = true
    try { snapshot = await readSalesWatchCrmSnapshot() } catch (error) {
      crmAvailable = false
      console.error("Sales Watch CRM snapshot read failed", error instanceof Error ? error.message : "unknown error")
    }
    const normalize = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[\s·.,()（）\-_/]/g, "")
    const companyKey = (name: string) => normalize(name.normalize("NFKC").replace(/주식회사|\(주\)|㈜/g, ""))
    const aliases = [
      ["KB국민은행", "국민은행"],
      ["신한은행"],
      ["나이스신용평가", "NICE신용평가"],
      ["한국투자신탁운용", "한투운용"],
      ["신한라이프생명보험", "신한생명보험", "신한라이프", "신한생명"],
      ["하나은행", "KEB하나은행"],
      ["HK이노엔", "에이치케이이노엔"],
      ["신협", "신용협동조합중앙회", "신협중앙회", "신협재단", "신협사회공헌재단"],
    ].map(group => group.map(companyKey))
    const companies = new Map<string, NonNullable<typeof snapshot>["records"]>()
    for (const row of snapshot?.records ?? []) {
      const key = companyKey(row.company)
      if (key.length < 2) continue
      if (!companies.has(key)) companies.set(key, [])
      companies.get(key)!.push(row)
    }
    const isTerminalContract = (row: NonNullable<typeof snapshot>["records"][number]) =>
      normalize(row.product) === "단말기" && normalize(row.customerCategory) === "계약"
    const companyTotal = (rows: NonNullable<typeof snapshot>["records"], name: string) => {
      const contracts = rows.filter(isTerminalContract)
      if (!contracts.length) return `${name} · 회사 일치 (단말기 계약 집계 없음)`
      const count = contracts.reduce((total, row) => total + row.recordCount, 0)
      const amount = snapshot?.quantitySource === "explicit" ? `CRM 수량 ${count}대` : `단말기 등록 ${count}행 · 실제 대수 미확인`
      return `${name} · 부서 미확인 · 회사 전체 ${amount}`
    }
    const enriched = items.map(item => {
      const fields = [normalize(item.title), normalize(item.description)]
      const bankExecutive = /(?:부행장|은행장|행장)/.test(item.title)
      const bankAliases = bankExecutive ? [
        { key: companyKey("신한은행"), token: /(?:^|[^\p{L}\p{N}])신한(?:은|는|이|가|도|과|와)?(?=$|[^\p{L}\p{N}])/u },
        { key: companyKey("KB국민은행"), token: /(?:^|[^\p{L}\p{N}])KB(?:은|는|이|가|도|과|와)?(?=$|[^\p{L}\p{N}])/iu },
        { key: companyKey("하나은행"), token: /(?:^|[^\p{L}\p{N}])하나(?:은|는|이|가|도|과|와)?(?=$|[^\p{L}\p{N}])/u },
      ] : []
      const executive = bankExecutive || /임원|대표이사|부사장|사장|회장|대표.{0,15}(?:취임|사임|선임)/.test(item.title)
      const executiveOrder = /부행장/.test(item.title) && !/은행장/.test(item.title)
        ? [/^부행장(?:실)?$/, /^임원실$/, /^(?:은행장|행장)(?:실)?$/]
        : [/^(?:은행장|행장)(?:실)?$/, /^임원실$/, /^부행장(?:실)?$/]
      const roomPriority = (name: string) => {
        const rank = executiveOrder.findIndex(pattern => pattern.test(normalize(name)))
        return rank < 0 ? executiveOrder.length : rank
      }
      const labels: string[] = []
      for (const [key, rows] of companies) {
        const names = aliases.find(group => group.includes(key)) ?? [key]
        const contextualBank = bankAliases.some(alias => names.includes(alias.key) && alias.token.test(item.title))
        if (!contextualBank && !names.some(name => fields[0].includes(name))) continue
        const departments = new Map<string, { name: string; count: number }>()
        for (const row of rows) {
          const department = normalize(row.department)
          const bareTitle = bankExecutive && /^(?:은행장|행장|부행장)$/.test(department)
          if (department.length >= 2 && !bareTitle && fields.some(field => field.includes(department))) {
            const existing = departments.get(department)
            departments.set(department, { name: existing?.name ?? row.department, count: (existing?.count ?? 0) + row.recordCount })
          }
        }
        const executiveRooms = executive && !departments.size ? rows.filter(row =>
          (/^(?:임원실|대표이사실|사장실|회장실)$/.test(normalize(row.department)) ||
            (bankExecutive && roomPriority(row.department) < executiveOrder.length && /은행/.test(row.company + row.industry))) &&
          normalize(row.product) === "단말기" && normalize(row.customerCategory) === "계약") : []
        const roomCounts = new Map<string, number>()
        for (const row of executiveRooms) roomCounts.set(row.department, (roomCounts.get(row.department) ?? 0) + row.recordCount)
        const roomLabels = Array.from(roomCounts).sort(([a], [b]) => roomPriority(a) - roomPriority(b)).map(([name, count]) =>
          `${rows[0].company} · ${name} 후보 · ${snapshot?.quantitySource === "explicit" ? `CRM 수량 ${count}대` : `등록 ${count}행`}`)
        labels.push(departments.size ? Array.from(departments.values(), ({ name, count }) => rows[0].company + " · " + name + " · 등록 " + count + "행").join(" / ") : roomLabels.join(" / ") || companyTotal(rows, rows[0].company))
      }
      const crmStatus = !crmAvailable ? "unavailable" : !snapshot ? "unregistered" : labels.length ? "matched" : "unmatched"
      return { ...item, crmStatus, crmLabel: labels.join(" / ") }
    })
    const departmentKey = (name: string) => normalize(name).replace(/&/g, "")
    const priority = (await localPull("news-v4", enriched.slice(0, 8))).map(item => {
      const evidence = item as typeof item & { newsCompany?: string; newsDepartment?: string }
      if (!evidence.newsCompany) return item
      const key = companyKey(evidence.newsCompany)
      const keys = aliases.find(group => group.includes(key)) ?? [key]
      const companyRows = keys.flatMap(name => companies.get(name) ?? [])
      const department = departmentKey(evidence.newsDepartment || "")
      const candidates = department.length >= 2 ? companyRows.filter(row => departmentKey(row.department) === department && isTerminalContract(row)) : []
      const matches = new Set(candidates.map(row => normalize(row.department))).size > 1 ? [] : candidates
      if (!matches.length) {
        if (!companyRows.length || item.crmLabel) return item
        return { ...item, crmStatus: "matched", crmLabel: companyTotal(companyRows, companyRows[0].company) }
      }
      const count = matches.reduce((total, row) => total + row.recordCount, 0)
      const unit = snapshot?.quantitySource === "explicit" ? `CRM 수량 합계 ${count}대` : `단말기 등록 ${count}행 · 실제 대수 미확인`
      return { ...item, crmStatus: "matched", crmLabel: `${matches[0].company} · ${matches[0].department} · ${unit}` }
    })
    return NextResponse.json({ mode, query, total: Number(payload.total) || items.length, items: [...priority, ...enriched.slice(8)] })
  } catch (error) {
    const cause = error instanceof Error && error.cause instanceof Error ? `${error.cause.name}: ${error.cause.message}` : ""
    console.error("Sales Watch Naver request failed", error instanceof Error ? `${error.name}: ${error.message} ${cause}` : "unknown error")
    const message = error instanceof Error && error.name === "AbortError" ? "네이버 응답이 늦어져 요청을 취소했습니다." : "네이버 API에 연결하지 못했습니다. 네트워크 상태를 확인해주세요."
    return NextResponse.json({ error: message }, { status: 502 })
  } finally {
    clearTimeout(timeout)
  }
}
