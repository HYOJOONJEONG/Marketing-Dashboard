export function isCompanyMention(title: string, key: string) {
  if (["기업","회사","은행","증권","보험","금융","본사","비은행"].includes(key)) return false
  if (key === "대상") return /대상(?:홀딩스|그룹|주식회사|㈜)|(?:^|[\s,·\[‘'"])대상(?:은|는|이|가|의)?[\s,·\]’'"]+(?:그룹|임원|대표|회장|사장|실적|주가|식품|청정원|종가)/u.test(title)
  return title.toLocaleLowerCase().replace(/[\s·.,()（）]/g,"").includes(key)
}
