const derivedSummary = new Set(["weeklyNetUnits", "weeklyNewContracts", "weeklyTerminationContracts", "newContractTotal", "holdTotal", "terminationTypeTotal"])
const fields = ["revenueUnitPrice", "additionalContractCount", "manualSummary", "revenueRows", "goalRows", "industryStats", "paidOptionInfoColumns", "terminationOverviewRows", "weeklyIndustryOverviewRows", "additionalSales"]
const textField = /^(id|idCode|key|label|category|name|company|companyName|content|note|kind|month)$/

function canonical(value: any, key = ""): any {
  if (Array.isArray(value)) return value.map((item) => canonical(item, key))
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).filter((name) => value[name] !== undefined && !(key === "manualSummary" && derivedSummary.has(name))).sort().map((name) => [name, canonical(value[name], name)]))
  if (textField.test(key)) return value ?? ""
  if (value == null || value === "") return 0
  if (typeof value === "string" && /^[-+]?\d[\d,]*(\.\d+)?$/.test(value.trim())) return Number(value.replace(/,/g, ""))
  return value
}

export function hasUnsavedManualInput(base: any, draft: any) {
  return fields.some((key) => JSON.stringify(canonical(base?.[key], key)) !== JSON.stringify(canonical(draft?.[key], key)))
}
