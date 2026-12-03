import { NextResponse } from "next/server"
import { salesWatchRequestAllowed } from "@/lib/sales-watch-access"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

type SaraminValue = string | number | { name?: string; code?: string; min?: number; max?: number } | null | undefined
type SaraminJob = {
  id?: SaraminValue
  url?: SaraminValue
  active?: SaraminValue
  "posting-date"?: SaraminValue
  "posting-timestamp"?: SaraminValue
  "expiration-date"?: SaraminValue
  "expiration-timestamp"?: SaraminValue
  company?: { detail?: { name?: SaraminValue } }
  position?: {
    title?: SaraminValue
    industry?: SaraminValue
    location?: SaraminValue
    "job-mid-code"?: SaraminValue
    "job-code"?: SaraminValue
    "job-type"?: SaraminValue
    "experience-level"?: SaraminValue
  }
  keyword?: SaraminValue
}

function text(value: SaraminValue) {
  if (value && typeof value === "object") return String(value.name || "")
  return String(value ?? "")
}

function classifyFinancialRole(job: SaraminJob) {
  const position = job.position || {}
  const title = text(position.title)
  const detail = [text(position.industry), text(position["job-mid-code"]), text(position["job-code"]), text(job.keyword)].join(" ")
  const searchable = `${title} ${detail}`.toLocaleLowerCase()
  const financeCompany = `${text(job.company?.detail?.name)} ${text(position.industry)}`
  const isFinanceCompany = /(은행|증권|투자증권|자산운용|선물|금융투자|캐피탈|저축은행|카드|보험|신용평가|신용정보|핀테크|거래소)/i.test(financeCompany)
  if (!isFinanceCompany) return null

  if (/(세일즈\s*&?\s*트레이딩|sales\s*(and|&)\s*trading|s\s*&\s*t|trading|트레이딩|트레이더|파생상품|파생운용|ficc|외환|채권운용|주식운용)/i.test(searchable)) return { title, category: "시장·트레이딩" as const }
  if (/(퀀트|계량분석|금융공학|시장리스크|신용리스크|리스크관리|위험관리|리스크모델|리스크 모델)/i.test(searchable)) return { title, category: "퀀트·리스크" as const }
  if (/(금융데이터|시장데이터|시세|데이터피드|금융정보|디지털자산|가상자산|블록체인|디지털금융)/i.test(searchable)) return { title, category: "금융데이터·디지털자산" as const }
  return null
}

export async function GET(request: Request) {
  if (!(await salesWatchRequestAllowed())) return NextResponse.json({ error: "로그인이 필요합니다." }, { status: 401 })

  const { searchParams } = new URL(request.url)
  const query = (searchParams.get("query") || "").trim()
  if (query.length < 2 || query.length > 80) return NextResponse.json({ error: "검색어는 2~80자로 입력해주세요." }, { status: 400 })

  const accessKey = process.env.SARAMIN_API_KEY?.trim()
  if (!accessKey) return NextResponse.json({ error: "사람인 API 키가 아직 설정되지 않았습니다. .env.local에 SARAMIN_API_KEY를 추가해주세요." }, { status: 503 })

  const url = new URL("https://oapi.saramin.co.kr/job-search")
  url.searchParams.set("access-key", accessKey)
  url.searchParams.set("keywords", query)
  url.searchParams.set("count", "110")
  url.searchParams.set("sort", "pd")
  url.searchParams.set("sr", "directhire")
  url.searchParams.set("fields", "posting-date,expiration-date")

  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 12000)
  try {
    const response = await fetch(url, { headers: { Accept: "application/json" }, signal: controller.signal, cache: "no-store" })
    if (!response.ok) return NextResponse.json({ error: `사람인 채용 검색에 실패했습니다. (HTTP ${response.status})` }, { status: 502 })
    const payload = await response.json() as { jobs?: { total?: string | number; job?: SaraminJob | SaraminJob[] }; code?: number; message?: string }
    if (payload.code) return NextResponse.json({ error: payload.code === 2 ? "사람인 API 키를 확인해주세요." : payload.code === 4 ? "사람인 API 일일 호출 한도에 도달했습니다." : "사람인 API가 검색을 거절했습니다. 키와 요청 조건을 확인해주세요." }, { status: payload.code === 4 ? 429 : 502 })

    const jobsValue = payload.jobs?.job
    const jobs = (Array.isArray(jobsValue) ? jobsValue : jobsValue ? [jobsValue] : []).map((job) => {
      const classified = classifyFinancialRole(job)
      const position = job.position || {}
      return {
        id: text(job.id),
        company: text(job.company?.detail?.name),
        title: text(position.title),
        category: classified?.category || null,
        location: text(position.location),
        experience: text(position["experience-level"]),
        employmentType: text(position["job-type"]),
        postedAt: text(job["posting-date"]) || text(job["posting-timestamp"]),
        deadline: text(job["expiration-date"]) || text(job["expiration-timestamp"]),
        active: String(text(job.active)) === "1",
        url: text(job.url),
      }
    }).filter((job) => job.active && job.category)

    return NextResponse.json({ source: "사람인", query, total: Number(payload.jobs?.total) || jobs.length, items: jobs })
  } catch (error) {
    const message = error instanceof Error && error.name === "AbortError" ? "사람인 응답이 늦어져 검색을 취소했습니다." : "사람인 API에 연결하지 못했습니다. 네트워크 상태를 확인해주세요."
    return NextResponse.json({ error: message }, { status: 502 })
  } finally {
    clearTimeout(timeout)
  }
}
