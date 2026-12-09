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
