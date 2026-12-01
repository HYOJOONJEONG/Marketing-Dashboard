import { NextResponse } from "next/server"
import path from "path"
import { requireApiPermission, requireAnyApiPermission } from "@/lib/auth/server"
import { annualReportSnapshot, hashAnnualPassword, selectAnnualReport, verifyAnnualPassword } from "@/lib/annual-report-server"
import { applyAnnualTargets, createNextReportYear, type AnnualBook } from "@/lib/annual-report"
import { compareAndSetAnnualReports, readAnnualReportsSnapshot, readDashboardState } from "@/lib/shared-db-store"
import { appendActivityLog, updateAuthState } from "@/lib/auth/store"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
async function dashboard() {
  const data = await readDashboardState<any>(path.join(process.cwd(), "data", "app-state.json"))
  if (!data?.weeklyReport) throw new Error("보고서 자료를 읽지 못했습니다. 마감을 중단합니다.")
  return data
}
export async function GET(request: Request) {
  const auth = await requireAnyApiPermission(["weeklyReport", "manualInput", "typeAnalysis"], "view")
  if (!auth.ok) return auth.response
  try {
    const selected = await selectAnnualReport(await dashboard(), new URL(request.url).searchParams.get("year"))
    return NextResponse.json({ annual: selected.annual, weeklyReport: { openingContracts: selected.weeklyReport?.openingContracts, manualSummary: { totalContracts: selected.weeklyReport?.manualSummary?.totalContracts }, goalRows: selected.weeklyReport?.goalRows || [] } })
  }
  catch (error) {
    console.error("Annual report settings read failed", error instanceof Error ? error.message : "unknown error")
    return NextResponse.json({ error: error instanceof Error ? error.message : "연도 조회 실패" }, { status: 400 })
  }
}
export async function POST(request: Request) {
  const auth = await requireApiPermission("manualInput", "edit")
  if (!auth.ok) return auth.response
  const origin = request.headers.get("origin")
  if (origin && origin !== new URL(request.url).origin) return new NextResponse(null, { status: 403 })
  if (!request.headers.get("content-type")?.includes("application/json")) return new NextResponse(null, { status: 415 })
  try {
    const body = await request.json()
    const snapshot = await readAnnualReportsSnapshot(true)
    const data = await dashboard()
    if (snapshot.book && data.annual?.revision !== snapshot.book.revision) throw new Error("보고서가 변경됐습니다. 다시 조회한 뒤 진행해주세요.")
    const book: AnnualBook = snapshot.book || { activeYear: 2026, years: { "2026": { data: annualReportSnapshot(data, 2026) } }, revision: 0 }
    if (body.revision !== book.revision) throw new Error("다른 사용자가 변경했습니다. 새로고침 후 다시 시도해주세요.")
    const year = Number(body.year)
    const entry = book.years[String(year)]
    if (!entry || (body.action !== "password" && (entry.closedAt || year !== book.activeYear))) throw new Error("마감된 연도는 수정할 수 없습니다.")
    if (body.action === "close" || body.action === "password") {
      if (!verifyAnnualPassword(book, body.password)) return NextResponse.json({ error: "마감 비밀번호가 올바르지 않습니다." }, { status: 403 })
    }
    if (body.action === "close") {
      if (book.years[String(year + 1)]) throw new Error("다음 연도가 이미 존재합니다.")
      // Refresh the live report context immediately before archiving it.
      entry.data = annualReportSnapshot(data, year)
      entry.closedAt = new Date().toISOString(); entry.closedBy = auth.context.user.name
      book.years[String(year + 1)] = { data: createNextReportYear(entry.data, year + 1) }
      book.activeYear = year + 1
    } else if (body.action === "targets") {
      entry.data = applyAnnualTargets(entry.data, body.opening, body.targets)
    } else if (body.action === "password") {
      if (typeof body.newPassword !== "string" || body.newPassword.length < 8 || body.newPassword.length > 128 || body.newPassword !== body.confirmPassword) throw new Error("새 비밀번호는 8~128자이며 확인값과 일치해야 합니다.")
      book.closePassword = hashAnnualPassword(body.newPassword)
    } else throw new Error("지원하지 않는 요청입니다.")
    book.revision++
    await compareAndSetAnnualReports(snapshot.raw, book, snapshot.guards)
    await updateAuthState((state) => appendActivityLog(state, { actorUserId: auth.context.user.id, actorName: auth.context.user.name, actionType: "dashboard_put", targetType: "annual_report", targetId: String(year), pageKey: "manualInput", beforeValue: "", afterValue: JSON.stringify({ detail: `${year}년 ${body.action === "close" ? "연간 마감 및 다음 연도 생성" : body.action === "targets" ? "판매목표 저장" : "마감 비밀번호 변경"}` }), ipAddress: request.headers.get("x-forwarded-for") || "unknown", sessionId: auth.context.sessionId, success: true })).catch((error) => console.error("Annual report audit failed", error))
    return NextResponse.json({ ok: true, activeYear: book.activeYear })
  } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "연간 보고서 저장 실패" }, { status: 409 }) }
}
