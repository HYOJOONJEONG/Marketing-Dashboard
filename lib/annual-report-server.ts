import "server-only"
import { randomBytes, scryptSync, timingSafeEqual } from "crypto"
import type { AnnualBook } from "./annual-report"
import { readAnnualReportsSnapshot } from "./shared-db-store"
import typeAnalysisSource from "@/data/type-analysis-source.json"

export function verifyAnnualPassword(book: AnnualBook | null, password: unknown) {
  if (typeof password !== "string" || password.length > 128) return false
  const salt = book?.closePassword?.salt || "annual-close-initial-password"
  const expected = book?.closePassword ? Buffer.from(book.closePassword.hash, "hex") : scryptSync(process.env.ANNUAL_CLOSE_PASSWORD || "infomax4953", salt, 64)
  const actual = scryptSync(password, salt, 64)
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}
export function hashAnnualPassword(password: string) {
  const salt = randomBytes(16).toString("hex")
  return { salt, hash: scryptSync(password, salt, 64).toString("hex") }
}
export function annualReportSnapshot(data: any, year: number) {
  return {
    weeklyReport: { ...data.weeklyReport, reportingYear: year },
    typeAnalysis: { ...(data.typeAnalysis?.newReplacement ? data.typeAnalysis : typeAnalysisSource), reportingYear: year },
    paidOptionSourceColumns: data.paidOptionSourceColumns || [],
    contracts: (data.contracts || []).filter((row: any) => row.includedInWeekly),
    termination: data.termination || { sheets: [] },
    ui: { ...data.ui, reportingYear: year }, currentYear: year,
  }
}
export async function selectAnnualReport(data: any, requestedYear: unknown) {
  const { book } = await readAnnualReportsSnapshot()
  const activeYear = book?.activeYear || 2026
  const year = requestedYear == null ? activeYear : Number(requestedYear)
  const entry = book?.years[String(year)]
  if (year !== activeYear && !entry) throw new Error("해당 연도 보고서가 없습니다.")
  return {
    ...data,
    ...(year !== activeYear ? entry?.data : {}),
    ui: { ...data.ui, ...(year !== activeYear ? entry?.data?.ui : {}), reportingYear: year },
    annual: { activeYear, selectedYear: year, years: book ? Object.keys(book.years) : ["2026"], closedAt: entry?.closedAt || null, revision: book?.revision || 0 },
  }
}
