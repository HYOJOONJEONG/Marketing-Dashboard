export const ADDITIONAL_SALE_BILLING_OPTIONS = [
  { value: "one-time", label: "일시납(1회성)" },
  { value: "annual", label: "연선납" },
  { value: "multi-year", label: "N년 연선납" },
  { value: "monthly", label: "월납" },
] as const

export function normalizeAdditionalSaleBilling(value: unknown) {
  return value === "annual" || value === "monthly" || value === "multi-year" ? value : "one-time"
}

export function prepaidContractYears(value: unknown) {
  const years = Number(value)
  return Number.isInteger(years) && years >= 2 && years <= 100 ? years : 2
}

export function prepaidPaymentYear(value: unknown, fallback: number) {
  const year = Number(value)
  return Number.isInteger(year) && year >= 2000 && year <= 9999 ? year : fallback
}

function amount(value: unknown) {
  const number = Number(String(value ?? "").replace(/,/g, "").trim())
  return Number.isFinite(number) ? Math.max(0, number) : 0
}

export function additionalSalesBreakdown(rows: any[], year: number) {
  return (Array.isArray(rows) ? rows : []).filter(row => row && [row.idCode, row.company, row.amount, row.content, row.note].some(value => String(value ?? "").trim() !== "")).map(row => {
    const billingType = normalizeAdditionalSaleBilling(row.billingType)
    const multiplier = year >= 2027 && billingType === "monthly" ? 12 : 1
    const enteredAmount = amount(row.amount)
    const paymentYear = prepaidPaymentYear(row.paymentYear, year)
    const prepaidYears = prepaidContractYears(row.prepaidYears)
    const annualAmount = year >= 2027 && billingType === "multi-year" && year !== paymentYear ? 0 : Math.round(enteredAmount * multiplier)
    const billingLabel = billingType === "multi-year"
      ? `${prepaidYears}년 연선납`
      : ADDITIONAL_SALE_BILLING_OPTIONS.find(option => option.value === billingType)?.label
    return { ...row, billingType, billingLabel, enteredAmount, multiplier, paymentYear, prepaidYears, annualAmount }
  })
}

export function annualAdditionalSalesAmount(rows: any[], year = 2026) {
  return additionalSalesBreakdown(rows, year).reduce((sum, row) => sum + row.annualAmount, 0)
}

export function carryRecurringAdditionalSales(rows: any[], nextYear: number) {
  const carried = []
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!row) continue
    if (row.billingType === "annual" || row.billingType === "monthly") {
      carried.push({ ...row })
    } else if (row.billingType === "multi-year") {
      const paymentYear = prepaidPaymentYear(row.paymentYear, nextYear - 1)
      const prepaidYears = prepaidContractYears(row.prepaidYears)
      carried.push({ ...row, paymentYear: String(paymentYear), prepaidYears: String(prepaidYears) })
    }
  }
  return carried
}

export function cumulativeRevenueBreakdown(totalContracts: unknown, unitPrice: unknown, additionalContractAmount: unknown, rows: any[], year: number) {
  const contracts = amount(totalContracts)
  const price = amount(unitPrice) || 6160000
  const terminalRevenue = contracts * price
  const additionalContract = amount(additionalContractAmount)
  const items = additionalSalesBreakdown(rows, year)
  const additionalSales = items.reduce((sum, row) => sum + row.annualAmount, 0)
  return { contracts, price, terminalRevenue, additionalContract, items, additionalSales, total: terminalRevenue + additionalContract + additionalSales }
}
