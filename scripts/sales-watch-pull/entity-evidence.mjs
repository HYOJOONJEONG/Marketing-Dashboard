const key = value => String(value || "").normalize("NFKC").toLowerCase().replace(/[\s·.,()（）\-_/&]/g, "")
const oldEmployment = /(?:전직|전임|이전\s*직장|과거\s*근무|출신|역임|기자|특파원)/
const organization = value => String(value || "").replace(/(본부|센터|그룹|사업부|파트|실|부|팀|단)장$/, "$1")

export function validateEntities(result, source, headline = "") {
  const evidence = key(source)
  const quote = value => typeof value === "string" && value.trim().length >= 4 && evidence.includes(key(value)) ? value.trim().slice(0, 400) : ""
  const companyEvidence = quote(result.companyEvidence)
  const company = typeof result.company === "string" ? result.company.trim().slice(0, 160) : ""
  const companySupported = key(company).length >= 2 && companyEvidence && key(companyEvidence).includes(key(company)) &&
    !oldEmployment.test(companyEvidence) &&
    (key(company) !== "대상" || /대상(?:홀딩스|그룹|주식회사)|대상.{0,5}(?:대표|회장|식품|청정원|종가)/.test(companyEvidence))
  const departmentEvidence = quote(result.departmentEvidence)
  const department = organization(typeof result.department === "string" ? result.department.trim().slice(0, 160) : "")
  const stem = department.replace(/(?:본부|센터|그룹|사업부|파트|실|부|팀|단)$/, "")
  const companyInHeadline = companySupported && key(headline).includes(key(company))
  const otherEmployer = [...departmentEvidence.matchAll(/([가-힣A-Za-z0-9&]+(?:자산운용|증권|은행|보험|캐피탈|금융지주))/g)].some(match => key(match[1]) !== key(company))
  const genericRole = /^(?:대표(?:이사)?|회장|사장|부사장|전무|상무|임원|CEO|CFO|부서|본부|팀|실|담당자)$/i.test(department)
  const departmentSupported = !genericRole && companySupported && key(stem).length >= 2 && departmentEvidence &&
    key(departmentEvidence).includes(key(department)) && !oldEmployment.test(departmentEvidence) &&
    (key(departmentEvidence).includes(key(company)) || (companyInHeadline && !otherEmployer))
  return {
    newsCompany: companySupported ? company : "",
    newsDepartment: departmentSupported ? department : "",
    companyEvidence: companySupported ? companyEvidence : "",
    departmentEvidence: departmentSupported ? departmentEvidence : "",
    entityAuditVersion: 1,
  }
}
