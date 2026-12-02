import { createNextReportYear } from "./annual-report"

export function analysisRecordBelongsToYear(record: any, year: number) {
  const date = String(record?.date || record?.reflectedDate || "").trim()
  const match = /^(\d{4})[.\-/]?/.exec(date)
  return !match || Number(match[1]) === year
}

export function typeAnalysisForYear(value: any, year: number, template: any) {
  const empty = createNextReportYear({ typeAnalysis: template }, year).typeAnalysis
  const savedYear = Number(value?.reportingYear || value?.year || year)
  const saved = savedYear === year && value && typeof value === "object" ? value : {}
  const records = (section: string) => (Array.isArray(saved[section]?.records) ? saved[section].records : [])
    .filter((record: any) => analysisRecordBelongsToYear(record, year))
  const section = (key: string) => ({ ...empty[key], ...saved[key], asOf: String(saved[key]?.asOf || "").startsWith(String(year)) ? saved[key].asOf : empty[key]?.asOf })
  return {
    ...empty, ...saved, year, reportingYear: year,
    newReplacement: { ...section("newReplacement"), records: records("newReplacement") },
    terminationType: { ...section("terminationType"), records: records("terminationType") },
    areaNetGrowth: { ...section("areaNetGrowth"), records: [] },
  }
}

export function canApplyLegacyTypeAnalysisCorrection(data: any) {
  return Number(data?.annual?.selectedYear || data?.annual?.activeYear || data?.typeAnalysis?.reportingYear || data?.typeAnalysis?.year || data?.ui?.reportingYear || 2026) === 2026
}
