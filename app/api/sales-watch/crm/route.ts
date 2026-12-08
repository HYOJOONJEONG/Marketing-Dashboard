import { NextResponse } from "next/server"
import { resolveRequestSession } from "@/lib/auth/session"
import { readSalesWatchCrmSnapshot, writeSalesWatchCrmSnapshot, type SalesWatchCrmRecord } from "@/lib/shared-db-store"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

function canManageCrm(user: { role: string; loginId: string }) {
  return user.role === "admin" || user.role === "director" || user.loginId === "정효준"
}

function localPreview() {
  return process.env.NODE_ENV === "development" && process.env.VERCEL !== "1" && process.env.LOCAL_ANNUAL_SANDBOX === "1"
}

function normalize(value: string) {
  return value.toLocaleLowerCase().replace(/[\s·.,()（）\-_/]/g, "")
}

function safeRecord(value: unknown): SalesWatchCrmRecord | null {
  if (!value || typeof value !== "object") return null
  const row = value as Record<string, unknown>
  const company = String(row.company || "").trim().slice(0, 160)
  const department = String(row.department || "").trim().slice(0, 160)
  const industry = String(row.industry || "").trim().slice(0, 100)
  const customerCategory = String(row.customerCategory || "").trim().slice(0, 80)
  const product = String(row.product || "").trim().slice(0, 120)
  const recordCount = Number(row.recordCount)
  if (!company || !Number.isInteger(recordCount) || recordCount < 1 || recordCount > 1_000_000) return null
  return { company, department, industry, customerCategory, product, recordCount }
}

export async function GET() {
  let canManage = true
  if (process.env.VERCEL === "1" || process.env.NODE_ENV === "production") {
    const session = await resolveRequestSession()
    if (!session) return NextResponse.json({ error: "로그인이 필요합니다." }, { status: 401 })
    canManage = canManageCrm(session.user)
  } else if (!localPreview()) {
    return NextResponse.json({ error: "로컬 세일즈워치 미리보기에서만 사용할 수 있습니다." }, { status: 404 })
  }

  try {
    const snapshot = await readSalesWatchCrmSnapshot()
    if (!snapshot) return NextResponse.json({ available: false, snapshot: null, canManage }, { headers: { "Cache-Control": "no-store" } })
    const { records: _privateRecords, matchIndex: _privateIndex, ...metadata } = snapshot
    return NextResponse.json({ available: true, snapshot: metadata, canManage }, { headers: { "Cache-Control": "no-store" } })
  } catch {
    return NextResponse.json({ error: "CRM 저장 정보를 읽지 못했습니다." }, { status: 500 })
  }
}

export async function POST(request: Request) {
  let actor = "local-preview"
  if (process.env.VERCEL === "1" || process.env.NODE_ENV === "production") {
    const session = await resolveRequestSession()
    if (!session) return NextResponse.json({ error: "로그인이 필요합니다." }, { status: 401 })
    if (!canManageCrm(session.user)) {
      return NextResponse.json({ error: "CRM 등록 권한이 없습니다." }, { status: 403 })
    }
    actor = session.user.name || session.user.loginId
  } else if (!localPreview()) {
    return NextResponse.json({ error: "로컬 세일즈워치 미리보기에서만 사용할 수 있습니다." }, { status: 404 })
  }

  let body: Record<string, unknown>
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: "CRM 저장 요청을 읽지 못했습니다." }, { status: 400 })
  }
  if (!Array.isArray(body.records) || body.records.length < 1 || body.records.length > 30_000) {
    return NextResponse.json({ error: "CRM 부서별 집계 건수가 올바르지 않습니다." }, { status: 400 })
  }

  const records = body.records.map(safeRecord)
  if (records.some((record) => !record)) return NextResponse.json({ error: "회사명 또는 등록 건수가 올바르지 않은 항목이 있습니다." }, { status: 400 })
  const normalizedRecords = records as SalesWatchCrmRecord[]
  const seen = new Set<string>()
  for (const row of normalizedRecords) {
    const key = [row.company, row.department, row.industry, row.customerCategory, row.product].map(normalize).join("|")
    if (seen.has(key)) return NextResponse.json({ error: "중복 집계 행이 있습니다. 엑셀 미리보기를 다시 만들어주세요." }, { status: 400 })
    seen.add(key)
  }

  const sourceRowCount = normalizedRecords.reduce((sum, row) => sum + row.recordCount, 0)
  if (sourceRowCount !== Number(body.sourceRowCount) || sourceRowCount > 100_000) {
    return NextResponse.json({ error: "엑셀 행 수와 집계 건수가 일치하지 않습니다." }, { status: 400 })
  }
  const companies = new Set(normalizedRecords.map((row) => normalize(row.company)))
  const departmentPairs = new Set(normalizedRecords.filter((row) => row.department).map((row) => `${normalize(row.company)}|${normalize(row.department)}`))
  const missingDepartmentCount = normalizedRecords.filter((row) => !row.department).reduce((sum, row) => sum + row.recordCount, 0)

  try {
    await writeSalesWatchCrmSnapshot({
      schemaVersion: 1,
      importedAt: new Date().toISOString(),
      sourceFileName: String(body.sourceFileName || "CRM.xlsx").replace(/[\\/:*?"<>|]/g, "_").slice(0, 120),
      sourceRowCount,
      companyCount: companies.size,
      departmentPairCount: departmentPairs.size,
      missingDepartmentCount,
      quantitySource: body.quantitySource === "explicit" ? "explicit" : "row-count",
      records: normalizedRecords,
    })
    return NextResponse.json({ ok: true, sourceRowCount, companyCount: companies.size, departmentPairCount: departmentPairs.size, missingDepartmentCount, actor }, { headers: { "Cache-Control": "no-store" } })
  } catch (error) {
    console.error("Sales Watch CRM import failed", error)
    return NextResponse.json({ error: error instanceof Error ? error.message : "CRM 저장에 실패했습니다." }, { status: 500 })
  }
}
