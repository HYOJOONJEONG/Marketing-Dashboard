import type { SalesWatchCrmRecord, SalesWatchCrmSnapshot } from "./shared-db-store"

export const crmKey = (text: string) => text.normalize("NFKC").toLowerCase().replace(/[\s·.,()（）\-_/]/g, "")
export const crmCompanyKey = (text: string) => crmKey(text.normalize("NFKC").replace(/주식회사|\(주\)|㈜/g, ""))
const departmentKey = (text: string) => crmKey(text).replace(/&/g, "")
const companyAliases = [
  ["KB국민은행", "국민은행"],
  ["나이스신용평가", "NICE신용평가"],
  ["한국투자신탁운용", "한투운용"],
  ["신한라이프생명보험", "신한생명보험", "신한라이프", "신한생명"],
  ["하나은행", "KEB하나은행"],
  ["HK이노엔", "에이치케이이노엔"],
  ["SGC에너지", "에스지씨에너지"],
  ["신협중앙회", "신용협동조합중앙회", "신협"],
  ["신협사회공헌재단", "신협재단"],
]
const aliasesByKey = new Map(companyAliases.flatMap(group => group.map(name => [crmCompanyKey(name), group] as const)))

export type CrmDepartment = { name: string; count: number }
export type CrmCompany = { name: string; keys: string[]; industries: string[]; total: number; departments: CrmDepartment[] }
export type SalesWatchCrmIndex = { version: 2; companies: CrmCompany[] }
export type CrmSignal = {
  company: string
  status: "matched" | "unregistered" | "unavailable" | "missing-snapshot" | "unknown"
  count: number | null
  unit: SalesWatchCrmSnapshot["quantitySource"]
  department: string | null
  departmentSource: "ai" | "text" | null
  candidates: CrmDepartment[]
}

export function createCrmSignal(
  companyName: string,
  company: CrmCompany | undefined,
  snapshot: Pick<SalesWatchCrmSnapshot, "quantitySource"> | null,
  options: { exact?: CrmDepartment | null; source?: "ai" | "text"; candidates?: CrmDepartment[]; unavailable?: boolean } = {},
): CrmSignal {
  const exact = options.exact
  const status = options.unavailable ? "unavailable" : !companyName ? "unknown" : !snapshot ? "missing-snapshot" : company?.total ? "matched" : "unregistered"
  return {
    company: company?.name ?? companyName,
    status,
    count: status === "matched" ? exact?.count ?? company?.total ?? null : null,
    unit: snapshot?.quantitySource ?? "row-count",
    department: status === "matched" ? exact?.name ?? null : null,
    departmentSource: status === "matched" && exact ? options.source ?? null : null,
    candidates: status === "matched" ? (options.candidates ?? []).slice(0, 3) : [],
  }
}

export function buildSalesWatchCrmIndex(records: SalesWatchCrmRecord[]): SalesWatchCrmIndex {
  const byCompany = new Map<string, { company: CrmCompany; departments: Map<string, CrmDepartment>; industries: Set<string> }>()
  for (const row of records) {
    const key = crmCompanyKey(row.company)
    if (key.length < 2) continue
    const names = aliasesByKey.get(key) ?? [row.company]
    const canonical = crmCompanyKey(names[0])
    let entry = byCompany.get(canonical)
    if (!entry) {
      entry = { company: { name: names[0], keys: [...new Set(names.map(crmCompanyKey))], industries: [], total: 0, departments: [] }, departments: new Map(), industries: new Set() }
      byCompany.set(canonical, entry)
    }
    if (row.industry.trim()) entry.industries.add(row.industry.trim())
    if (crmKey(row.product) !== "단말기" || crmKey(row.customerCategory) !== "계약") continue
    entry.company.total += row.recordCount
    const dept = crmKey(row.department)
    if (dept.length < 2) continue
    const existing = entry.departments.get(dept)
    if (existing) existing.count += row.recordCount
    else entry.departments.set(dept, { name: row.department, count: row.recordCount })
  }
  return { version: 2, companies: [...byCompany.values()].map(({ company, departments, industries }) => ({
    ...company, industries: [...industries].sort(), departments: [...departments.values()],
  })) }
}

export function getSalesWatchCrmIndex(snapshot: SalesWatchCrmSnapshot | null) {
  if (!snapshot) return buildSalesWatchCrmIndex([])
  return snapshot.matchIndex?.version === 2 ? snapshot.matchIndex : buildSalesWatchCrmIndex(snapshot.records)
}

export function createCrmCompanyLookup(index: SalesWatchCrmIndex) {
  const byKey = new Map(index.companies.flatMap(company => company.keys.map(key => [key, company] as const)))
  return (name: string) => byKey.get(crmCompanyKey(name))
}

const roleSuffix = /(?:본부장|센터장|그룹장|실장|부장|팀장|파트장|단장)$/
const organizationSuffix = /(?:본부|센터|그룹|파트|사업부|실|부|팀|단)$/
function stem(name: string) {
  return departmentKey(name).replace(organizationSuffix, "")
}

export function matchCrmDepartment(company: CrmCompany, value: string) {
  const plain = crmKey(value)
  const roleToDepartment = plain.replace(roleSuffix, suffix => suffix.slice(0, -1))
  const key = departmentKey(roleToDepartment)
  if (key.length < 2) return { exact: null, candidates: [] }
  const same = company.departments.filter(dept => departmentKey(dept.name) === key)
  if (same.length === 1) return { exact: same[0], candidates: [] }
  if (same.length > 1) return { exact: null, candidates: same.slice(0, 3) }
  const base = stem(key)
  // Similar names are review candidates, never confirmed matches.
  const candidates = base.length >= 2 ? company.departments.map(dept => {
    const other = stem(dept.name)
    const short = base.length <= other.length ? base : other
    const long = base.length <= other.length ? other : base
    const score = base === other ? 2 : short.length >= 2 && long.length - short.length <= 4 && long.startsWith(short) ? 1 : 0
    return { dept, score }
  }).filter(candidate => candidate.score > 0) : []
  return { exact: null, candidates: candidates.sort((a, b) => b.score - a.score || b.dept.count - a.dept.count || a.dept.name.localeCompare(b.dept.name, "ko")).slice(0, 3).map(candidate => candidate.dept) }
}

export function crmAmount(count: number, quantitySource?: SalesWatchCrmSnapshot["quantitySource"]) {
  return quantitySource === "explicit" ? `CRM 수량 ${count}대` : `단말기 등록 ${count}행 · 실제 대수 미확인`
}

export function crmCompanyTotal(company: CrmCompany, quantitySource?: SalesWatchCrmSnapshot["quantitySource"]) {
  return company.total
    ? `${company.name} · 부서 미확인 · 회사 전체 ${crmAmount(company.total, quantitySource)}`
    : `${company.name} · 회사 일치 (단말기 계약 집계 없음)`
}
