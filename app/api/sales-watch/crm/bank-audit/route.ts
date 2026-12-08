import { NextResponse } from "next/server"
import { resolveRequestSession } from "@/lib/auth/session"
import { readSalesWatchCrmSnapshot } from "@/lib/shared-db-store"
import { readNewsAuditResult } from "@/lib/sales-watch-queue"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const headers = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex" }
const normalize = (value: string) => value.normalize("NFKC").toLowerCase().replace(/[\s·.,()（）\-_/]/g, "")

export async function GET(request: Request) {
  const session = await resolveRequestSession()
  if (!session || session.user.loginId !== "정효준") {
    return NextResponse.json({ error: "조회 권한이 없습니다." }, { status: 403, headers })
  }

  try {
    const snapshot = await readSalesWatchCrmSnapshot()
    if (!snapshot) return NextResponse.json({ snapshot: null, reason: "운영 CRM 스냅샷 없음" }, { headers })

    const banks = [
      { name: "신한은행", aliases: ["신한은행"] },
      { name: "KB국민은행", aliases: ["KB국민은행", "국민은행"] },
    ]
    const departments = [
      { name: "은행장실", variants: /^(?:은행장|행장)(?:실)?$/ },
      { name: "임원실", variants: /^임원실$/ },
      { name: "부행장실", variants: /^부행장(?:실)?$/ },
    ]
    const companyNames = ["한국투자신탁운용", "한투운용"].map(normalize)
    const investmentContracts = snapshot.records.filter(row =>
      companyNames.includes(normalize(row.company.normalize("NFKC").replace(/주식회사|\(주\)|㈜/g, ""))) &&
      normalize(row.product) === "단말기" && normalize(row.customerCategory) === "계약")
    const articleUrl = new URL(request.url).searchParams.get("articleUrl")
    const job = articleUrl && articleUrl.length <= 2048 ? await readNewsAuditResult(articleUrl) : null
    const relevant = job && /한투\s*운용|한국투자\s*신탁운용/.test(job.payload?.headline || "")
    const result = relevant ? job.result : null
    const department = typeof result?.newsDepartment === "string" ? result.newsDepartment : ""
    const matches = department ? investmentContracts.filter(row => normalize(row.department).replace(/&/g, "") === normalize(department).replace(/&/g, "")) : []
    const uniqueDepartment = new Set(matches.map(row => normalize(row.department))).size === 1
    const companyCount = investmentContracts.reduce((total, row) => total + row.recordCount, 0)
    return NextResponse.json({
      importedAt: snapshot.importedAt,
      unit: snapshot.quantitySource === "explicit" ? "대" : "등록 행",
      investmentManagement: {
        company: "한국투자신탁운용",
        companyCount,
        article: articleUrl ? {
          status: result ? "완료" : relevant ? "대기 또는 처리 중" : "해당 기사 작업 없음",
          source: result?.sourceType ?? null,
          aiDepartment: department || null,
          crmDepartment: uniqueDepartment ? matches[0].department : null,
          displayScope: uniqueDepartment ? "부서" : "회사 전체",
          displayCount: uniqueDepartment ? matches.reduce((sum, row) => sum + row.recordCount, 0) : companyCount,
        } : null,
      },
      banks: banks.map(bank => {
        const aliases = bank.aliases.map(normalize)
        const rows = snapshot.records.filter(row => aliases.includes(normalize(row.company.normalize("NFKC").replace(/주식회사|\(주\)|㈜/g, ""))))
        return {
          company: bank.name,
          companyFound: rows.length > 0,
          departments: departments.map(department => {
            const found = rows.filter(row => department.variants.test(normalize(row.department)))
            const contracts = found.filter(row => normalize(row.product) === "단말기" && normalize(row.customerCategory) === "계약")
            return {
              department: department.name,
              count: contracts.reduce((total, row) => total + row.recordCount, 0),
              candidate: contracts.length > 0,
              reason: !rows.length ? "회사 불일치" : !found.length ? "부서 미등록" : !contracts.length ? "단말기 계약 없음" : "기사 후보 집계 대상",
            }
          }),
        }
      }),
    }, { headers })
  } catch {
    return NextResponse.json({ error: "운영 CRM을 읽지 못했습니다." }, { status: 503, headers })
  }
}
