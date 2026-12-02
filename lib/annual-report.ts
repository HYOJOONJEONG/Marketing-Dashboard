export type AnnualBook = { activeYear: number; years: Record<string, { closedAt?: string; closedBy?: string; data: any }>; revision: number; closePassword?: { salt: string; hash: string } }

import { carryRecurringAdditionalSales, annualAdditionalSalesAmount } from "./additional-sales"

function zeroAnalysis(value: any, year: number, key = ""): any {
  if (["records", "weeklySnapshots"].includes(key)) return []
  if (key === "asOf") return `${year}.01.01 기준`
  if (typeof value === "number") return 0
  if (typeof value === "string") return value.replace(new RegExp(String(year - 1), "g"), String(year))
  if (Array.isArray(value)) return value.map((item) => zeroAnalysis(item, year))
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([name, child]) => [name, zeroAnalysis(child, year, name)]))
  return value
}

export function createNextReportYear(previous: any, year: number) {
  const weekly = previous.weeklyReport || {}
  const opening = Number(weekly.manualSummary?.totalContracts || 0)
  const additionalSales = carryRecurringAdditionalSales(weekly.additionalSales, year)
  const annualAdditionalRevenue = annualAdditionalSalesAmount(additionalSales, year)
  const zeroSummary = Object.fromEntries(Object.entries(weekly.manualSummary || {}).map(([key, value]) => [key, typeof value === "number" ? 0 : ""]))
  const zeroRows = (rows: any[]) => (rows || []).map((row) => ({ ...row, months: Array(12).fill(0) }))
  const typeAnalysis = zeroAnalysis(previous.typeAnalysis || {}, year)
  for (const key of ["newReplacement", "terminationType", "areaNetGrowth"]) {
    typeAnalysis[key] = { ...(typeAnalysis[key] || {}), records: [] }
  }
  typeAnalysis.personalPerformance = { ...(typeAnalysis.personalPerformance || {}) }
  typeAnalysis.weeklySnapshots = []
  typeAnalysis.year = year
  typeAnalysis.reportingYear = year
  typeAnalysis.baseDate = `${year}-01-01`
  typeAnalysis.sourceUpdatedAt = new Date().toISOString()
  typeAnalysis.areaNetGrowth.cumulativeNetLabel = `누적 : ${opening.toLocaleString("ko-KR")}대`
  return {
    ...previous, currentYear: year, contracts: [], termination: { sheets: [] }, typeAnalysis,
    ui: { ...(previous.ui || {}), reportingYear: year },
    weeklyReport: {
      ...weekly, reportingYear: year, baseDate: `${year}-01-01`, manualSaveHistory: [], additionalSales, additionalContractCount: 0,
      manualRestoreId: "", manualRestoredAt: "", manualSaveVersion: "", manualLastSavedAt: "",
      openingContracts: opening,
      manualSummary: { ...zeroSummary, totalContracts: opening },
      revenueRows: zeroRows(weekly.revenueRows),
      goalRows: Array.from({ length: 12 }, (_, index) => ({ month: `${index + 1}월`, netTarget: 0, targetContracts: opening, quarterNetTarget: 0, monthlyActual: 0, quarterActual: 0, gap: 0 })),
      industryStats: [],
      terminationOverviewRows: ["주간", "누적", "비율"].map((label) => ({ label, values: Array(10).fill(label === "비율" ? "0%" : "0") })),
      weeklyIndustryOverviewRows: ["신규", "순증"].map((label) => ({ label, values: Array(10).fill("0") })),
      revenueHeaderText: "주간 순증 매출 (약 0원)", subtitleOne: `${String(year).slice(-2)}년 순증 매출 (약 ${annualAdditionalRevenue.toLocaleString("ko-KR")}원)`,
      subtitleTwo: `연간 누적 매출 (약 ${(opening * Number(weekly.revenueUnitPrice || 0) + annualAdditionalRevenue).toLocaleString("ko-KR")}원)`,
    },
  }
}

export function applyAnnualTargets(data: any, opening: number, targets: number[]) {
  if (!Number.isInteger(opening) || opening < 0 || targets.length !== 12 || targets.some((value) => !Number.isInteger(value))) throw new Error("연초 계약대수와 월별 목표를 정수로 입력해주세요.")
  let total = opening
  const oldRows = data.weeklyReport?.goalRows || []
  const goalRows = targets.map((netTarget, index) => {
    total += netTarget
    return { ...oldRows[index], month: `${index + 1}월`, netTarget, targetContracts: total,
      quarterNetTarget: index % 3 === 0 ? targets.slice(index, index + 3).reduce((a, b) => a + b, 0) : "",
      monthlyActual: oldRows[index]?.monthlyActual || 0 }
  })
  return { ...data, weeklyReport: { ...data.weeklyReport, openingContracts: opening, goalRows } }
}
