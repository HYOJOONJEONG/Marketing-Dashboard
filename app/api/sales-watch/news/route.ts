import { headlineInstitutionOwner } from "@/lib/sales-watch-employer"
import {ruleCompanies,ruleDepartments,ruleRelatedDepartments,isBroadHeadline} from "@/lib/sales-watch-rules"
import { isCompanyMention } from "@/lib/sales-watch-company-evidence"
import { NextResponse } from "next/server"
import { readSalesWatchCrmSnapshot } from "@/lib/shared-db-store"
import { salesWatchRequestAllowed } from "@/lib/sales-watch-access"
import { localPull } from "@/lib/sales-watch-local-pull"
import { createCrmCompanyLookup, createCrmSignal, crmAmount, crmCompanyTotal, crmKey, getSalesWatchCrmIndex, findCrmDepartmentsInText, matchCrmDepartment, type CrmSignal } from "@/lib/sales-watch-crm-index"
import { groupCrmSignals, industryCrmSignal, mentionsShortTelecomAlias, resolveArticleGroup, resolveKnownArticleSubjects } from "@/lib/sales-watch-crm-context"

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
    const response = await fetch(url, { headers, signal: controller.signal, next: { revalidate: 90 } })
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
    const crmIndex = getSalesWatchCrmIndex(snapshot)
    const lookupCompany = createCrmCompanyLookup(crmIndex)
    const unit = snapshot?.quantitySource
    const headlineSubjects = items.map(item => {
      const known = resolveKnownArticleSubjects(item.title, item.description)
      if (known || ruleCompanies(crmIndex, item.title, item.description).length) return known
      const explicit = headlineInstitutionOwner(item.title)
      return explicit ? { companies: [explicit.company], note: "" } : null
    })
    const articleGroups = items.map(item => resolveArticleGroup(item.title, item.description))
    const visibleCompanies = items.map(item => {
      const title = crmKey(item.title)
      const bankExecutive = /부행장|은행장|행장/.test(item.title)
      const bankNames = bankExecutive ? [
        ["신한은행", /(?:^|[^\p{L}\p{N}])신한(?:은|는|이|가|도|과|와)?(?=$|[^\p{L}\p{N}])/u],
        ["KB국민은행", /(?:^|[^\p{L}\p{N}])KB(?:은|는|이|가|도|과|와)?(?=$|[^\p{L}\p{N}])/iu],
        ["하나은행", /(?:^|[^\p{L}\p{N}])하나(?:은|는|이|가|도|과|와)?(?=$|[^\p{L}\p{N}])/u],
      ] as const : []
      const mentions = (key: string) => key === "kt" || key === "skt" ? mentionsShortTelecomAlias(item.title, key) : isCompanyMention(item.title, key)
      const candidates = ruleCompanies(crmIndex, item.title, item.description)
      // A short alias contained in a longer matched company name is not a separate subject.
      const headlineMatches = candidates.filter(company => company.keys.some(key => {
        if (!mentions(key)) return !company.keys.some(alias => mentions(alias))
        const longer = candidates.flatMap(other => other === company ? [] : other.keys.filter(alias => alias.length > key.length && alias.includes(key)))
        return longer.reduce((remaining, alias) => remaining.replaceAll(alias, ""), title).includes(key)
      }))
      for (const [name, token] of bankNames) {
        const company = token.test(item.title) ? lookupCompany(name) : undefined
        if (company && !headlineMatches.includes(company)) headlineMatches.push(company)
      }
      return headlineMatches
    })

    const enriched = items.map((item, index) => {
      const group = articleGroups[index]
      if (group) {
        const crmSignals = groupCrmSignals(crmIndex, group, snapshot, !crmAvailable)
        return {
          ...item,
          headlineIndustry: group === "telecom" ? "기업" as const : undefined,
          crmSignals,
          crmStatus: !crmAvailable ? "unavailable" : !snapshot ? "unregistered" : crmSignals.some(signal => signal.status === "matched") ? "matched" : "unmatched",
          crmLabel: "",
        }
      }
      const text = [crmKey(item.title), crmKey(item.description)]
      const bankExecutive = /부행장|은행장|행장/.test(item.title)
      const executive = bankExecutive || /임원|대표이사|부사장|사장|회장|대표.{0,15}(?:취임|사임|선임)/.test(item.title)
      const roomOrder = /부행장/.test(item.title) && !/은행장/.test(item.title)
        ? [/^부행장(?:실)?$/, /^임원실$/, /^(?:은행장|행장)(?:실)?$/]
        : [/^(?:은행장|행장)(?:실)?$/, /^임원실$/, /^부행장(?:실)?$/]
      const rank = (name: string) => {
        const match = roomOrder.findIndex(pattern => pattern.test(crmKey(name)))
        return match < 0 ? roomOrder.length : match
      }
      const signals: CrmSignal[] = []
      const subject = headlineSubjects[index]
      const subjects = subject ? subject.companies.map(lookupCompany).filter(company => company != null) : visibleCompanies[index]
      const labels = subjects.map(company => {
        const direct = ruleDepartments(company, item.title, item.description, crmIndex)
        if (direct.length === 1) {
          signals.push(createCrmSignal(company.name, company, snapshot, { exact: direct[0], source: "text" }))
          return `${company.name} · ${direct[0].name} · ${crmAmount(direct[0].count, unit)}`
        }
        const rooms = executive ? company.departments.filter(dept =>
          /^(?:임원실|대표이사실|사장실|회장실)$/.test(crmKey(dept.name)) ||
          (bankExecutive && rank(dept.name) < roomOrder.length && /은행/.test(company.name + company.industries.join(" "))),
        ).sort((a, b) => rank(a.name) - rank(b.name)) : []
        const related = !direct.length && !rooms.length ? ruleRelatedDepartments(company, item.title, item.description) : []
        signals.push(createCrmSignal(company.name, company, snapshot, { candidates: direct.length ? direct : rooms.length ? rooms : related }))
        return direct.length ? direct.map(dept => `${company.name} · ${dept.name} · ${crmAmount(dept.count, unit)}`).join(" / ") : rooms.length ? rooms.map(dept => `${company.name} · ${dept.name} 후보 · ${crmAmount(dept.count, unit)}`).join(" / ") : crmCompanyTotal(company, unit)
      })
      if (subject) {
        for (const name of subject.companies) if (!lookupCompany(name)) signals.push(createCrmSignal(name, undefined, snapshot, { unavailable: !crmAvailable }))
        if (subject.note) for (const signal of signals) signal.companyNote = subject.note
      }
      if (!signals.length) signals.push(industryCrmSignal(crmIndex, item.title, item.description, snapshot) ||
        createCrmSignal("", undefined, snapshot, { unavailable: !crmAvailable }))
      const crmStatus = !crmAvailable ? "unavailable" : !snapshot ? "unregistered" : signals.some(signal => signal.status === "matched") ? "matched" : "unmatched"
      return { ...item, headlineIndustry: subject?.industry, crmStatus, crmSignals: signals, crmLabel: labels.join(" / ") }
    })

    const cached = await localPull("news-v5", enriched, true)
    const eligible = enriched.map((_, index) => index).filter(index => !articleGroups[index] && enriched[index].url && (!isBroadHeadline(enriched[index].title) || visibleCompanies[index].length > 0))
    const needsDepartment = eligible.filter(index => {
      const [signal, second] = enriched[index].crmSignals
      return signal?.status === "matched" && !second && !signal.scope && !signal.department && signal.candidates.length > 0
    })
    const unknownCompany = eligible.filter(index => enriched[index].crmSignals.every(signal => !signal.company))
    const priority = [...new Set([...needsDepartment, ...unknownCompany])].slice(0, 2)
    const analyzed = (await localPull("news-v5", priority.map(index => cached[index]))).map((item, position) => {
      const index = priority[position]
      const evidence = item as typeof item & { newsCompany?: string; newsDepartment?: string; newsIndustry?: string }
      if (articleGroups[index]) return item
      const subject = headlineSubjects[index]
      const headlineMatches = subject ? subject.companies.map(lookupCompany).filter(company => company != null) : visibleCompanies[index]
      const aiCompany = typeof evidence.newsCompany === "string" ? evidence.newsCompany : ""
      const aiDepartment = typeof evidence.newsDepartment === "string" ? evidence.newsDepartment : ""
      const company = aiCompany ? lookupCompany(aiCompany) : aiDepartment && headlineMatches.length === 1 ? headlineMatches[0] : undefined
      // Do not replace independently matched companies in a multi-company headline.
      if (subject && (subject.note || subject.companies.length !== 1 || !company || company !== lookupCompany(subject.companies[0]))) return item
      if (!aiCompany && !company) {
        const sector = !subject && !headlineMatches.length && industryCrmSignal(crmIndex, item.title, item.description, snapshot, evidence.newsIndustry)
        return sector ? { ...item, crmStatus: "matched", crmSignals: [sector] } : item
      }
      if (headlineMatches.length > 1 || (headlineMatches.length === 1 && headlineMatches[0] !== company)) return item
      if (!company && item.crmSignals.some(signal => signal.scope === "industry")) return item
      if (!company) return { ...item, crmSignals: [createCrmSignal(aiCompany, undefined, snapshot, { unavailable: !crmAvailable })] }
      const { exact, candidates } = matchCrmDepartment(company, aiDepartment)
      if (item.crmSignals.some(signal => signal.company === company.name && signal.departmentSource === "text")) return item
      if (exact) return { ...item, crmStatus: "matched", crmSignals: [createCrmSignal(company.name, company, snapshot, { exact, source: "ai" })], crmLabel: `${company.name} · ${exact.name} · ${crmAmount(exact.count, unit)}` }
      const similar = candidates.map(dept => `${dept.name} · ${crmAmount(dept.count, unit)}`).join(" / ")
      const fallback = item.crmLabel || crmCompanyTotal(company, unit)
      const existing = item.crmSignals.find(signal => signal.company === company.name)
      const combined = [...new Map([...(existing?.candidates ?? []), ...candidates].map(dept => [dept.name, dept])).values()]
      const crmSignals = existing?.department ? [existing] : [createCrmSignal(company.name, company, snapshot, { candidates: combined })]
      return { ...item, crmStatus: crmSignals[0].status === "matched" ? "matched" : "unmatched", crmSignals, crmLabel: similar ? `${fallback} / 유사 부서 후보: ${similar}` : fallback }
    })
    const byIndex = new Map(priority.map((index, position) => [index, analyzed[position]] as const))
    return NextResponse.json({ mode, query, total: Number(payload.total) || items.length, items: enriched.map((item, index) => {
      const result = byIndex.get(index) ?? cached[index] ?? item
      const ai = (result as {newsIndustry?:string}).newsIndustry?.trim()
      const companies = result.crmSignals.filter(signal => signal.company && !signal.scope).map(signal => lookupCompany(signal.company)).filter(company => company != null)
      const industries = [...new Set(companies.flatMap(company => company.industries))]
      const crmIndustry = industries.length === 1 ? industries[0] : ""
      const ruleIndustry = headlineInstitutionOwner(item.title)?.industry || result.crmSignals.find(signal => signal.scope === "industry")?.company || ""
      const validAi = ai && !["기타","미분류","unknown"].includes(ai) ? ai : ""
      const industry = crmIndustry || ruleIndustry || validAi
      return {...result, industry, industrySource: industry === ai ? "AI 분석" : crmIndustry ? "CRM 업종" : ruleIndustry ? "회사·기사 분류" : "업종 미확인"}
    }) })
  } catch (error) {
    const cause = error instanceof Error && error.cause instanceof Error ? `${error.cause.name}: ${error.cause.message}` : ""
    console.error("Sales Watch Naver request failed", error instanceof Error ? `${error.name}: ${error.message} ${cause}` : "unknown error")
    const message = error instanceof Error && error.name === "AbortError" ? "네이버 응답이 늦어져 요청을 취소했습니다." : "네이버 API에 연결하지 못했습니다. 네트워크 상태를 확인해주세요."
    return NextResponse.json({ error: message }, { status: 502 })
  } finally {
    clearTimeout(timeout)
  }
}
