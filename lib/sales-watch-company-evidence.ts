export function isCompanyMention(title: string, key: string) {
  if (["기업","회사","은행","증권","보험","금융","본사","비은행"].includes(key)) return false
  if (/^[a-z0-9]{2,5}$/i.test(key)) return new RegExp("(?:^|[^\\p{L}\\p{N}])"+key+"(?:은|는|이|가|도|과|와|의|회장|사장|대표)?(?=$|[^\\p{L}\\p{N}])","iu").test(title.normalize("NFKC"))
  if (key === "기아") return /기아(?:차|자동차)|(?:^|[\s,·\[‘’“”])기아(?:은|는|가|의)?(?:[,·]|\s+(?:대표|회장|사장|실적|매출|영업|주가|신차|자동차|전기차|노조))/.test(title)
  if (key === "대상") return /대상(?:홀딩스|그룹|주식회사|㈜)|(?:^|[\s,·\[‘'"])대상(?:은|는|이|가|의)?[\s,·\]’'"]+(?:그룹|임원|대표|회장|사장|실적|주가|식품|청정원|종가)/u.test(title)
  return title.toLocaleLowerCase().replace(/[\s·.,()（）]/g,"").includes(key)
}
