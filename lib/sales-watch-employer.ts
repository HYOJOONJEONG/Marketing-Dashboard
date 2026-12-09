
import { companyIdentityNames } from "./sales-watch-company-aliases"

const clean = (text: string) => text.normalize("NFKC").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim()
const administrative = /^(?:기간\s*연장|추가\s*접수|재공고|수정(?:공고)?|마감(?:임박|연장)?|채용(?:공고|안내)?|모집(?:공고)?|신입|경력(?:직)?|인턴|정규직|계약직|경영지원|운용지원|IT|공채|긴급|수시채용)$/i
const companyPattern = /[가-힣A-Za-z0-9&.+-]{2,55}(?:투자신탁운용|자산운용|투자운용|외국환중개|투자증권|증권|은행|보험|생명|캐피탈|금융|거래소)(?:\s*[가-힣A-Za-z0-9]+지점)?/g
const institutionPattern = /(?:디지털\s*자산\s*거래소\s*공동\s*협의체|\bDAXA\b|닥사)/i

/** Only inspect this posting, never the other links in a Telegram digest. */
export function extractJobIdentity(value: string) {
  const title = clean(value)
  const brackets = [...title.matchAll(/\[([^\[\]]{1,80})\]/g)]
  const financial = (text: string) => text.match(companyPattern)?.[0] || (institutionPattern.test(text) ? "DAXA" : "")
  const bracket = brackets.find(match => !administrative.test(clean(match[1])) && financial(match[1]))
  const named = financial(title)
  const other = brackets.find(match => !administrative.test(clean(match[1])) && !/채용|모집|마감|경력|신입|팀|본부|센터|부문/.test(match[1]))
  const company = clean(bracket?.[1] || named || other?.[1] || title.split(/[|｜]/)[0] || "")
  let body = title.replace(/\[([^\[\]]{1,80})\]/g, (whole, inside: string) => {
    const token = clean(inside)
    return token === company || administrative.test(token) && !/경영지원|운용지원|IT/i.test(token) ? "" : token + " "
  }).trim()
  if (!bracket && company) body = body.replace(company, "").replace(/^[\s·:|｜-]+/, "").trim()
  return { company, title: clean(body) || title }
}

/** Company identity wins over incidental product/role keywords and old AI assignments. */
export function priorityInstitutionOwner(value: string) {
  const company = companyIdentityNames(clean(value))[0].replace(/주식회사|㈜|\(주\)/g, "").trim()
  if (institutionPattern.test(company)) return { company: "DAXA", owner: "정효준", industry: "디지털자산", reason: "DAXA 기관명 기준 · 디지털자산 담당영역" }
  if (/자산운용|투자신탁운용|투자운용/.test(company)) return { company, owner: "조홍희", industry: "자산운용", reason: "채용·기사 회사 기준 · 자산운용 담당영역" }
  if (/증권(?:\s*\S+지점)?$/.test(company)) {
    const initial = company.match(/[가-힣]/)?.[0]
    if (!initial) return undefined
    const early = Math.floor((initial.charCodeAt(0) - 0xac00) / 588) <= 10
    return { company, owner: early ? "이상철" : "신무길", industry: "국내증권", reason: early ? "회사명 초성 ㄱ~ㅅ 담당영역" : "회사명 초성 ㅇ~ㅎ 담당영역" }
  }
}


export function headlineInstitutionOwner(title: string) {
  const value=clean(title)
  const named=value.match(companyPattern)?.[0] || (institutionPattern.test(value) ? "DAXA" : "")
  return named ? priorityInstitutionOwner(named) : undefined
}

export function postingDeadline(title: string, singlePostingBody = "") {
  const text=title+" "+singlePostingBody
  return text.match(/(?:~|마감\s*[:：]?)\s*(\d{1,2}[./]\d{1,2}(?:\([^)]*\))?)/)?.[1] || (/채용\s*시까지/.test(text) ? "채용 시까지" : "")
}
