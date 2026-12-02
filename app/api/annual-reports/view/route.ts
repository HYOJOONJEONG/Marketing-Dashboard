import { NextResponse } from "next/server"
import { requireAnyApiPermission } from "@/lib/auth/server"
import { filterContractsForUser } from "@/lib/auth/permissions"
import { readAnnualReportsSnapshot, readDashboardStateSlices } from "@/lib/shared-db-store"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function GET(request: Request) {
  const auth = await requireAnyApiPermission(["weeklyReport", "manualInput", "typeAnalysis"], "view")
  if (!auth.ok) return auth.response
  try {
    const { book } = await readAnnualReportsSnapshot()
    const activeYear = book?.activeYear || 2026
    const requested = new URL(request.url).searchParams.get("year")
    const year = requested == null ? activeYear : Number(requested)
    if (!Number.isInteger(year) || (year !== activeYear && !book?.years[String(year)])) return NextResponse.json({ error: "해당 연도 보고서가 없습니다." }, { status: 404 })
    const archived = year !== activeYear ? book?.years[String(year)] : null
    // Archived snapshots need no live contracts, collection, directory or daily-report reads.
    const source = archived?.data || await readDashboardStateSlices<any>(["weeklyReport", "typeAnalysis", "contracts", "termination", "paidOptionSourceColumns", "ui"], undefined, true)
    if (!source?.weeklyReport) return NextResponse.json({ error: "보고서를 조회하지 못했습니다." }, { status: 503 })
    if (!archived && source.annual && source.annual.activeYear !== activeYear) return NextResponse.json({ error: "보고서 연도가 변경됐습니다. 새로고침 후 다시 선택해주세요." }, { status: 409 })
    const annual = { activeYear, selectedYear: year, years: book ? Object.keys(book.years) : [String(activeYear)], closedAt: archived?.closedAt || null, revision: source.annual?.revision ?? book?.revision ?? 0 }
    return NextResponse.json({ data: {
      weeklyReport: source.weeklyReport, typeAnalysis: source.typeAnalysis,
      contracts: filterContractsForUser(source.contracts || [], auth.context.user, auth.context.permissionIndex),
      termination: source.termination, paidOptionSourceColumns: source.paidOptionSourceColumns || [],
      currentYear: year, ui: { ...source.ui, reportingYear: year }, annual,
    } }, { headers: { "Cache-Control": "private, no-store" } })
  } catch (error) {
    console.error("Annual view read failed", error instanceof Error ? error.message : "unknown error")
    return NextResponse.json({ error: "연도별 보고서 조회가 지연되고 있습니다. 다시 시도해주세요." }, { status: 503 })
  }
}
