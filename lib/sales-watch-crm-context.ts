import { createCrmCompanyLookup, createCrmSignal, crmKey, type CrmSignal, type SalesWatchCrmIndex } from "./sales-watch-crm-index"
import type { SalesWatchCrmSnapshot } from "./shared-db-store"

type SnapshotUnit = Pick<SalesWatchCrmSnapshot, "quantitySource"> | null
type GroupKind = "financial" | "financial-holdings" | "corporate"
export type HeadlineIndustry = "기업" | "기타금융"
type ArticleSubjects = { companies: string[]; note: string; industry?: HeadlineIndustry }
type Sector = { name: string; crmNames: string[]; evidence: RegExp }

const telecomCompanies = ["SK텔레콤", "KT", "LG유플러스"]

const financialGroups = [
  { name: "KB금융그룹", members: [["KB금융지주", "KB금융"], ["KB국민은행", "국민은행"]] },
  { name: "신한금융그룹", members: [["신한금융지주", "신한금융지주회사"], ["신한은행"]] },
  { name: "하나금융그룹", members: [["하나금융지주", "하나금융"], ["하나은행", "KEB하나은행"]] },
  { name: "우리금융그룹", members: [["우리금융지주", "우리금융"], ["우리은행"]] },
]
const corporateGroups = [
  { name: "삼성그룹", members: [["삼성전자"]] },
  { name: "SK그룹", members: [["SK", "SK주식회사", "에스케이"]] },
  { name: "현대차그룹", members: [["현대자동차", "현대차"]] },
  { name: "LG그룹", members: [["LG", "LG주식회사", "엘지"]] },
]
const sectors: Sector[] = [
  { name: "은행", crmNames: ["은행", "국내은행"], evidence: /은행권|시중은행|인터넷전문은행|은행업계/ },
  { name: "증권", crmNames: ["증권", "국내증권"], evidence: /증권업계|증권업권|증권사/ },
  { name: "자산운용", crmNames: ["자산운용"], evidence: /자산운용업계|운용업계|자산운용사/ },
  { name: "보험", crmNames: ["보험"], evidence: /보험업계|보험업권|보험사|생명보험업계|손해보험업계/ },
  { name: "연기금", crmNames: ["연기금"], evidence: /연기금|공적연금/ },
  { name: "기타금융", crmNames: ["기타금융"], evidence: /저축은행업계|저축은행권/ },
]

const sgcCompanies = [
  { name: "SGC에너지", evidence: /(?:SGC|에스지씨)\s*에너지/i },
  { name: "SGC이앤씨", evidence: /(?:SGC|에스지씨)\s*(?:E\s*&\s*C|이앤씨)/i },
]

export function resolveSgcArticleSubjects(title: string, description: string) {
  const explicit = sgcCompanies.filter(({ evidence }) => evidence.test(title)).map(({ name }) => name)
  if (explicit.length) return { companies: explicit, note: "" }
  const executive = /(?:^|[^\p{L}])이우성[\s,]*(?:대표(?:이사)?|부회장|사장)(?=$|[^\p{L}]|은|는|이|가|을|를)|(?:대표(?:이사)?|부회장|사장)\s+이우성(?=$|[^\p{L}]|은|는|이|가|을|를)/u
  if (!executive.test(title)) return null

  // SGC Energy's 2026 AGM filing lists both appointments. A name alone does not identify one legal entity.
  const stated = sgcCompanies.filter(({ evidence }) => evidence.test(description)).map(({ name }) => name)
  return { companies: stated.length ? stated : sgcCompanies.map(({ name }) => name), note: "이우성 대표 소속 후보" }
}

export function resolveKnownArticleSubjects(title: string, description: string): ArticleSubjects | null {
  if (/농협\s*중앙회|농업\s*협동\s*조합\s*중앙회/.test(title)) return { companies: ["농협중앙회"], note: "" }
  if (/(?:^|[^a-z])DAXA(?:[^a-z]|$)|디지털자산거래소공동협의체|닥사/i.test(title)) return { companies: ["DAXA"], note: "" }
  if (/원프레딕트|(?<![a-z0-9])onepredict(?![a-z0-9])/i.test(title)) {
    return { companies: ["원프레딕트"], note: "", industry: "기업" }
  }
  if (/대전\s*투자\s*금융/.test(title)) return { companies: ["대전투자금융"], note: "", industry: "기타금융" }
  return resolveSgcArticleSubjects(title, description)
}

export function mentionsShortTelecomAlias(title: string, key: "kt" | "skt") {
  const pattern = key === "kt"
    ? /(?:^|[^\p{L}\p{N}&+])kt(?:은|는|이|가|도|과|와|의)?(?=$|[^\p{L}\p{N}&+])/iu
    : /(?:^|[^\p{L}\p{N}&+])skt(?:은|는|이|가|도|과|와|의)?(?=$|[^\p{L}\p{N}&+])/iu
  return pattern.test(title.normalize("NFKC"))
}

export function resolveArticleGroup(title: string, description: string): GroupKind | "telecom" | "ambiguous" | null {
  const headline = crmKey(title)
  if (/4대(?:국내)?금융(?:지주|그룹|순익|순이익|실적|이익|결산)/.test(headline) && !/4대(?:국내)?금융(?:지주|그룹)?(?:중|가운데)/.test(headline)) return "financial-holdings"
  if (/(?:이동통신|이통|통신)3(?:사|社)/.test(headline) && !/(?:이동통신|이통|통신)3(?:사|社)(?:중|가운데)/.test(headline)) return "telecom"
  if (!/4대(?:국내)?(?:금융그룹|금융지주|그룹|대기업|기업집단)|재계4대그룹/.test(headline)) return null
  if (/(?:그룹|지주|대기업|기업집단)중/.test(headline)) return null
  const financeHeadline = /4대(?:국내)?금융(?:그룹|지주)/.test(headline)
  const corporateHeadline = /재계4대그룹|4대(?:국내)?(?:대기업|기업집단)/.test(headline)
  if (financeHeadline && corporateHeadline) return "ambiguous"
  if (financeHeadline) return "financial"
  if (corporateHeadline) return "corporate"
  const evidence = `${title} ${description}`
  const financial = [/KB금융|KB국민은행/i, /신한금융|신한은행/, /하나금융|하나은행/, /우리금융|우리은행/].filter(pattern => pattern.test(evidence)).length
  const corporate = [
    /(?:^|[^\p{L}\p{N}])삼성(?:전자|그룹)?(?=$|[^\p{L}\p{N}])/u,
    /(?:^|[^\p{L}\p{N}])SK(?:그룹|하이닉스)?(?=$|[^\p{L}\p{N}])/iu,
    /(?:^|[^\p{L}\p{N}])현대(?:자동차|차그룹|차)(?=$|[^\p{L}\p{N}])/u,
    /(?:^|[^\p{L}\p{N}])LG(?:그룹|전자)?(?=$|[^\p{L}\p{N}])/iu,
  ].filter(pattern => pattern.test(evidence)).length
  if (financial >= 2 && corporate === 0) return "financial"
  if (corporate >= 2 && financial === 0) return "corporate"
  return "ambiguous"
}

export function groupCrmSignals(index: SalesWatchCrmIndex, group: GroupKind | "telecom" | "ambiguous", snapshot: SnapshotUnit, unavailable: boolean): CrmSignal[] {
  if (group === "ambiguous") return [{ ...createCrmSignal("", undefined, snapshot, { unavailable }), scope: "group", scopeNote: "4대 그룹 범위 확인 필요" }]
  const lookup = createCrmCompanyLookup(index)
  if (group === "financial-holdings") return [
    ["KB금융지주", "KB금융"], ["신한금융지주", "신한금융지주회사"],
    ["하나금융지주", "하나금융"], ["우리금융지주", "우리금융"],
  ].map(aliases => {
    const company = aliases.map(lookup).find(Boolean)
    return { ...createCrmSignal(aliases[0], company, snapshot, { unavailable }), scope: "peer" as const }
  })
  if (group === "telecom") return telecomCompanies.map(name => ({
    ...createCrmSignal(name, lookup(name), snapshot, { unavailable }),
    scope: "peer",
  }))
  return (group === "financial" ? financialGroups : corporateGroups).map(({ name, members }) => {
    const companies = [...new Set(members.map(aliases => aliases.map(lookup).find(Boolean)).filter(company => company != null))]
    const total = companies.reduce((count, company) => count + company.total, 0)
    const note = group === "financial" ? "지주·은행만 집계" : "대표 법인만 집계"
    return {
      ...createCrmSignal(name, undefined, snapshot, { unavailable }),
      status: unavailable ? "unavailable" : !snapshot ? "missing-snapshot" : total ? "matched" : "unregistered",
      count: total && snapshot && !unavailable ? total : null,
      scope: "group",
      scopeNote: note,
    }
  })
}

export function industryCrmSignal(index: SalesWatchCrmIndex, title: string, description: string, snapshot: SnapshotUnit, aiIndustry?: string): CrmSignal | null {
  if (!snapshot) return null
  const headlineSectors = sectors.filter(sector => sector.evidence.test(title))
  const inferred = typeof aiIndustry === "string" && aiIndustry ? sectors.find(sector =>
    (crmKey(sector.name) === crmKey(aiIndustry) || sector.crmNames.some(name => crmKey(name) === crmKey(aiIndustry))) && sector.evidence.test(description),
  ) : undefined
  const sector = headlineSectors.length === 1 ? headlineSectors[0] : headlineSectors.length === 0 ? inferred : undefined
  if (!sector) return null
  const keys = new Set(sector.crmNames.map(crmKey))
  const total = index.industries.filter(industry => keys.has(crmKey(industry.name))).reduce((count, industry) => count + industry.count, 0)
  if (!total) return null
  return { ...createCrmSignal(sector.name, undefined, snapshot), count: total, status: "matched", scope: "industry", scopeNote: "업종 전체 참고 집계" }
}
