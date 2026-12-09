import { crmKey, findCrmDepartmentsInText, type CrmCompany, type SalesWatchCrmIndex } from "./sales-watch-crm-index"
import { isCompanyMention } from "./sales-watch-company-evidence"

export const isBroadHeadline = (title: string) => /교체\s*바람|업계|업권|금융권|은행권|증권가|4대|전반|이어질까/.test(title)

const pastEmployer = /출신|역임|전직|이전\s*직장|기자|특파원/
export function ruleCompanies(index: SalesWatchCrmIndex, title: string, description: string) {
  const matches = index.companies.filter(company => company.keys.some(alias => isCompanyMention(title, alias)))
  const longest = matches.filter(company => company.keys.some(alias => isCompanyMention(title, alias) &&
    !matches.some(other => other !== company && other.keys.some(key => key.length > alias.length && key.includes(alias) && isCompanyMention(title,key)))))
  if (longest.length) return longest
  if (isBroadHeadline(title)) return []
  const lead = description.split(/[.!?。\n]/)[0]?.trim().replace(/^["'‘“]+/, "") || ""
  if (pastEmployer.test(lead)) return []
  const key = crmKey(lead)
  return index.companies.filter(company => company.keys.some(alias => alias.length >= 2 &&
    key.startsWith(alias) && /^(?:은|는|이|가|에서|측은|,)/.test(key.slice(alias.length))))
}

export function ruleDepartments(company: CrmCompany, title: string, description: string, index: SalesWatchCrmIndex) {
  const direct = findCrmDepartmentsInText(company, title)
  if (direct.length) return direct
  const sentences = description.split(/(?<=[.!?。])\s+|\n/).filter(sentence => {
    if (pastEmployer.test(sentence)) return false
    if (!company.keys.some(alias => isCompanyMention(sentence,alias))) return false
    return !index.companies.some(other => other !== company && other.keys.some(alias =>
      !company.keys.some(own => own.includes(alias)) && isCompanyMention(sentence,alias)))
  })
  return [...new Map(sentences.flatMap(sentence => findCrmDepartmentsInText(company,sentence)).map(dept=>[crmKey(dept.name),dept])).values()]
}


/** Candidate departments are always drawn from this company's paid CRM contracts. */
export function ruleRelatedDepartments(company: CrmCompany, title: string, description: string) {
  const topics = [
    { article: /광고|마케팅|브랜드|콘텐츠|캠페인/i, department: /마케팅|브랜드|홍보|고객/i },
    { article: /패밀리오피스|가업승계|자산관리|WM/i, department: /자산관리|WM|고객|패밀리|컨설팅/i },
    { article: /적금|예금|수신상품/i, department: /수신|상품|개인|리테일/i },
    { article: /퇴직연금|연금|OCIO/i, department: /연금|퇴직|OCIO/i },
    { article: /채권|크레딧|크레팃|금리|국채/i, department: /채권|크레딧|크레팃|금리|FI운용/i },
    { article: /외환|환율|외화|FX/i, department: /외환|외화|FX|자금/i },
    { article: /리스크|위험관리|내부통제|사기|FDS/i, department: /리스크|위험|준법|컴플라이언스|내부통제/i },
    { article: /ETF|상장지수/i, department: /ETF|패시브|상품전략/i },
    { article: /디지털자산|가상자산|토큰증권|블록체인/i, department: /디지털|신사업|블록체인|가상자산/i },
    { article: /(?<![a-z])AI(?![a-z])|인공지능|데이터|전산|시스템/i, department: /디지털|데이터|IT|전산|정보|시스템/i },
    { article: /인사|승진|조직개편|임원/i, department: /인사|HR|경영지원|인재/i },
  ]
  const headlineTopics = topics.filter(topic => topic.article.test(title))
  const active = headlineTopics.length ? headlineTopics : topics.filter(topic => topic.article.test(description))
  return company.departments.map(dept => ({ dept, score: active.filter(topic => topic.department.test(dept.name)).length }))
    .filter(item => item.score > 0)
    .sort((a,b) => b.score-a.score || b.dept.count-a.dept.count || a.dept.name.localeCompare(b.dept.name,"ko"))
    .slice(0,3).map(item => item.dept)
}
