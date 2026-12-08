import { NextResponse } from "next/server"
import { resolveRequestSession } from "@/lib/auth/session"
import { readSalesWatchCrmSnapshot } from "@/lib/shared-db-store"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const headers = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex" }
const normalize = (value: string) => value.normalize("NFKC").toLowerCase().replace(/[\s·.,()（）\-_/]/g, "")

export async function GET() {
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
    return NextResponse.json({
      importedAt: snapshot.importedAt,
      unit: snapshot.quantitySource === "explicit" ? "대" : "등록 행",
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
