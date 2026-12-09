import {companyIdentityKey,companyIdentityNames,companyAliasCandidates} from "./sales-watch-company-aliases"
import type { SalesWatchCrmRecord, SalesWatchCrmSnapshot } from "./shared-db-store"

export const crmKey = (text: string) => text.normalize("NFKC").toLowerCase().replace(/[\s·.,()（）\-_/]/g, "")
export const crmCompanyKey = companyIdentityKey
const departmentKey = (text: string) => crmKey(text).replace(/&/g, "")
export type CrmDepartment = { name: string; count: number }
type ConfirmedCrmDepartment = CrmDepartment & { source: "ai" | "text" }
export type CrmCompany = { name: string; keys: string[]; industries: string[]; total: number; departments: CrmDepartment[] }
type CrmIndustryTotal = { name: string; count: number; companyCount: number }
const crmIndexVersion = 8
export type SalesWatchCrmIndex = { version: typeof crmIndexVersion; companies: CrmCompany[]; industries: CrmIndustryTotal[] }
export type CrmSignal = {
  company: string
  status: "matched" | "unregistered" | "unavailable" | "missing-snapshot" | "unknown"
  count: number | null
  unit: SalesWatchCrmSnapshot["quantitySource"]
  department: string | null
  departmentSource: "ai" | "text" | null
  candidates: CrmDepartment[]
  confirmedDepartments?: ConfirmedCrmDepartment[]
  unmatchedDepartments?: string[]
  scope?: "group" | "industry" | "peer"
  scopeNote?: string
  companyNote?: string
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
  const variantsByName = new Map<string, {names:string[];keys:string[]}>()
  const directClaims = new Map<string, Set<string>>()
  const byCompany = new Map<string, { company: CrmCompany; departments: Map<string, CrmDepartment>; industries: Set<string> }>()
  const byIndustry = new Map<string, { name: string; count: number; companies: Set<string> }>()
  for (const row of records) {
    const key = crmCompanyKey(row.company)
    if (key.length < 2) continue
    let variants=variantsByName.get(row.company)
    if (!variants) {
      variants={names:companyIdentityNames(row.company),keys:[...new Set(companyAliasCandidates(row.company).flatMap(name=>[crmKey(name),crmCompanyKey(name)]))]}
      variantsByName.set(row.company,variants)
    }
    const names=variants.names
    const canonical = crmCompanyKey(names[0])
    let entry = byCompany.get(canonical)
    if (!entry) {
      entry = { company: { name: names[0], keys: [...variants.keys], industries: [], total: 0, departments: [] }, departments: new Map(), industries: new Set() }
      byCompany.set(canonical, entry)
    }
    entry.company.keys = [...new Set([...entry.company.keys, ...variants.keys])]
    for (const exact of [crmKey(row.company),crmCompanyKey(row.company),crmKey(names[0]),crmCompanyKey(names[0])]) {
      const owners=directClaims.get(exact) ?? new Set<string>()
      owners.add(crmCompanyKey(entry.company.name))
      directClaims.set(exact,owners)
    }
    if (row.industry.trim()) entry.industries.add(row.industry.trim())
    if (crmKey(row.product) !== "단말기" || crmKey(row.customerCategory) !== "계약") continue
    entry.company.total += row.recordCount
    const industry = row.industry.trim()
    const industryKey = crmKey(industry)
    if (industryKey) {
      const aggregate = byIndustry.get(industryKey) ?? { name: industry, count: 0, companies: new Set<string>() }
      aggregate.count += row.recordCount
      aggregate.companies.add(canonical)
      byIndustry.set(industryKey, aggregate)
    }
    const dept = crmKey(row.department)
    if (dept.length < 2) continue
    const existing = entry.departments.get(dept)
    if (existing) existing.count += row.recordCount
    else entry.departments.set(dept, { name: row.department, count: row.recordCount })
  }
  const companies = [...byCompany.values()].map(({company,departments,industries}) => ({
    ...company, industries:[...industries].sort(), departments:[...departments.values()],
  }))
  const claims = new Map<string, Set<string>>()
  for (const company of companies) for (const key of company.keys) {
    const owners=claims.get(key) ?? new Set<string>()
    owners.add(crmCompanyKey(company.name))
    claims.set(key,owners)
  }
  for (const company of companies) company.keys=company.keys.filter(key=> {
    const exact=directClaims.get(key)
    return exact ? exact.size===1 && exact.has(crmCompanyKey(company.name)) : claims.get(key)?.size===1
  })
  return {version:crmIndexVersion,industries:[...byIndustry.values()].map(({name,count,companies})=>({name,count,companyCount:companies.size})),companies}
}

export function getSalesWatchCrmIndex(snapshot: SalesWatchCrmSnapshot | null) {
  if (!snapshot) return buildSalesWatchCrmIndex([])
  return snapshot.matchIndex?.version === crmIndexVersion ? snapshot.matchIndex : buildSalesWatchCrmIndex(snapshot.records)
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

export function findCrmDepartmentsInText(company: CrmCompany, text: string) {
  return company.departments.filter(dept => {
    const name = dept.name.normalize("NFKC")
    if (stem(name).length < 2) return false
    const tokens = [...name.replace(/\s/g, "")].map(char => "\\u{" + char.codePointAt(0)!.toString(16) + "}")
    const pattern = new RegExp("(?:^|[^\\p{L}\\p{N}])" + tokens.join("\\s*") + "(?=$|[^\\p{L}\\p{N}]|장(?=$|[^\\p{L}\\p{N}]|은|는|을|이)|(?:은|는|이|가|을|를|에서|으로|의|과|와)(?=$|[^\\p{L}\\p{N}]))", "iu")
    return pattern.test(text.normalize("NFKC"))
  })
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

export function matchCrmJobDepartments(company: CrmCompany, title: string, aiDepartment?: string) {
  const confirmed = new Map<string, ConfirmedCrmDepartment>()
  const candidates = new Map<string, CrmDepartment>()
  const unmatchedDepartments: string[] = []
  for (const dept of findCrmDepartmentsInText(company, title)) {
    confirmed.set(crmKey(dept.name), { ...dept, source: "text" })
  }

  // Keep each organization named in the posting rather than letting one AI result replace the list.
  const requested = [...new Set(title.match(/[가-힣A-Za-z0-9&]{2,}(?:본부|센터|그룹|파트|실|부|팀|단)(?![가-힣A-Za-z0-9&])/g) ?? [])].slice(0, 6)
  for (const name of requested) {
    const match = matchCrmDepartment(company, name)
    if (match.exact) {
      confirmed.set(crmKey(match.exact.name), { ...match.exact, source: "text" })
    } else if (![...confirmed.keys()].some(key => key.includes(crmKey(name)))) {
      unmatchedDepartments.push(name)
      for (const dept of match.candidates) candidates.set(crmKey(dept.name), dept)
    }
  }

  if (aiDepartment) {
    const match = matchCrmDepartment(company, aiDepartment)
    if (match.exact) {
      const key = crmKey(match.exact.name)
      if (!confirmed.has(key)) confirmed.set(key, { ...match.exact, source: "ai" })
    } else {
      for (const dept of match.candidates) candidates.set(crmKey(dept.name), dept)
    }
  }
  return {
    confirmed: [...confirmed.values()],
    candidates: [...candidates].filter(([key]) => !confirmed.has(key)).map(([, dept]) => dept).slice(0, 3),
    unmatchedDepartments,
  }
}

export function crmAmount(count: number, quantitySource?: SalesWatchCrmSnapshot["quantitySource"]) {
  return quantitySource === "explicit" ? `CRM 수량 ${count}대` : `단말기 등록 ${count}행 · 실제 대수 미확인`
}

export function crmCompanyTotal(company: CrmCompany, quantitySource?: SalesWatchCrmSnapshot["quantitySource"]) {
  return company.total
    ? `${company.name} · 부서 미확인 · 회사 전체 ${crmAmount(company.total, quantitySource)}`
    : `${company.name} · 회사 일치 (단말기 계약 집계 없음)`
}
