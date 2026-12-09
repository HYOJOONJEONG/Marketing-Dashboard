const prefixes: readonly (readonly [string,string])[] = [
["디비에스","DBS"],
["디더블유에스","DWS"],
["비엔피","BNP"],
["에스씨케이","SCK"],
["에스엔에프","SNF"],
["에스지","SG"],
["에스케이씨","SKC"],
["에스케이피아이씨","SK PIC"],
["에스티","ST"],
["에이비피","ABP"],
["에이치앤엘","H&L"],
["에이치엠시","HMC"],
["엘에스엠앤엠","LS MnM"],
["엘에프","LF"],
["엘제이씨","LJC"],
["엠지","MG"],
["엠케이","MK"],
["비에이치","BH"],
["아이아이","II"],
["아이씨비","ICB"],
["제이엔케이","JNK"],
["지알엠","GRM"],
["지에프아이","GFI"],
["케이아이디비","KIDB"],
["케이알","KR"],
["케이엔제이","KNJ"],
["케이엘엔지","KLNG"],
["케이와이","KY"],
["케이제이","KJ"],
["케이지","KG"],
["케이피","KP"],
["티에스","TS"],
["티피","TP"],
["씨제이씨지브이","CJ CGV"],
["씨제이이엔엠","CJ ENM"],
["삼성에스디아이","삼성SDI"],
["삼성이앤에이","삼성E&A"],
["포스코디엑스","포스코DX"],
["포스코이앤씨","포스코E&C"],
["한국경제티브이","한국경제TV"],
["연합뉴스티브이","연합뉴스TV"],
["여천엔씨씨","여천NCC"],

  [
    "에이치에스",
    "HS"
  ],
  [
    "에이치디씨",
    "HDC"
  ],
  [
    "에이치디",
    "HD"
  ],
  [
    "아이비케이",
    "IBK"
  ],
  [
    "비엔케이",
    "BNK"
  ],
  [
    "엔에이치",
    "NH"
  ],
  [
    "케이비",
    "KB"
  ],
  [
    "디비",
    "DB"
  ],
  [
    "디에스",
    "DS"
  ],
  [
    "에스케이",
    "SK"
  ],
  [
    "엘지",
    "LG"
  ],
  [
    "엘엑스",
    "LX"
  ],
  [
    "엘에스",
    "LS"
  ],
  [
    "씨제이",
    "CJ"
  ],
  [
    "지에스",
    "GS"
  ],
  [
    "제이비",
    "JB"
  ],
  [
    "아이엠엠",
    "IMM"
  ],
  [
    "아이엠",
    "iM"
  ],
  [
    "아이엔지",
    "ING"
  ],
  [
    "에이비엘",
    "ABL"
  ],
  [
    "에이아이에이",
    "AIA"
  ],
  [
    "에이아이지",
    "AIG"
  ],
  [
    "에이치엠엠",
    "HMM"
  ],
  [
    "오씨아이",
    "OCI"
  ],
  [
    "디엘",
    "DL"
  ],
  [
    "비씨",
    "BC"
  ],
  [
    "에스티엑스",
    "STX"
  ],
  [
    "티케이지",
    "TKG"
  ],
  [
    "케이씨지아이",
    "KCGI"
  ],
  [
    "케이디비",
    "KDB"
  ],
  [
    "에이치케이",
    "HK"
  ],
  [
    "나이스",
    "NICE"
  ],
  [
    "에스피씨",
    "SPC"
  ],
  [
    "에스디엔",
    "SDN"
  ],
  [
    "에스엘엘",
    "SLL"
  ],
  [
    "에스엘",
    "SL"
  ]
]
const curatedGroups: readonly (readonly string[])[] = [
["농협생명보험","NH농협생명보험","NH농협생명","농협생명"],
["농협손해보험","NH농협손해보험","NH농협손보","농협손보"],
["수협은행","Sh수협은행"],
["부산은행","BNK부산은행"],
["경남은행","BNK경남은행"],
["전북은행","JB전북은행"],
["광주은행","JB광주은행"],

  [
    "농협중앙회",
    "농업협동조합중앙회"
  ],
  [
    "농협은행",
    "NH농협은행",
    "엔에이치농협은행"
  ],
  [
    "농협금융지주",
    "NH농협금융지주",
    "엔에이치농협금융지주"
  ],
  [
    "KB국민은행",
    "국민은행"
  ],
  [
    "KB금융지주",
    "KB금융"
  ],
  [
    "신한금융지주",
    "신한금융지주회사"
  ],
  [
    "하나금융지주",
    "하나금융"
  ],
  [
    "우리금융지주",
    "우리금융"
  ],
  [
    "나이스신용평가",
    "NICE신용평가"
  ],
  [
    "한국투자신탁운용",
    "한투운용"
  ],
  [
    "신한라이프생명보험",
    "신한생명보험",
    "신한라이프",
    "신한생명"
  ],
  [
    "하나은행",
    "KEB하나은행"
  ],
  [
    "HK이노엔",
    "에이치케이이노엔"
  ],
  [
    "SGC에너지",
    "에스지씨에너지"
  ],
  [
    "SGC이앤씨",
    "SGC E&C",
    "에스지씨이앤씨"
  ],
  [
    "신협중앙회",
    "신용협동조합중앙회",
    "신협"
  ],
  [
    "신협사회공헌재단",
    "신협재단"
  ],
  [
    "SK텔레콤",
    "에스케이텔레콤",
    "SKT"
  ],
  [
    "KT",
    "케이티"
  ],
  [
    "LG유플러스",
    "엘지유플러스",
    "LG U+"
  ],
  [
    "원프레딕트",
    "OnePredict"
  ],
  [
    "디지털자산거래소공동협의체",
    "DAXA",
    "닥사"
  ],
  [
    "NH-Amundi자산운용",
    "NH아문디자산운용",
    "엔에이치아문디자산운용"
  ],
  [
    "수협중앙회",
    "수산업협동조합중앙회"
  ],
  [
    "저축은행중앙회",
    "상호저축은행중앙회"
  ],
  [
    "IBK기업은행",
    "중소기업은행",
    "기업은행"
  ],
  [
    "한국산업은행",
    "산업은행",
    "KDB산업은행"
  ],
  [
    "한국수출입은행",
    "수출입은행"
  ],
  [
    "SC제일은행",
    "한국스탠다드차타드은행",
    "SC은행"
  ],
  [
    "한국씨티은행",
    "씨티은행"
  ],
  [
    "전국은행연합회",
    "은행연합회"
  ],
  [
    "한국금융투자협회",
    "금융투자협회",
    "금투협"
  ],
  [
    "한국여신전문금융업협회",
    "여신금융협회"
  ],
  [
    "한국예탁결제원",
    "예탁결제원",
    "예탁원"
  ],
  [
    "국민연금공단",
    "국민연금"
  ],
  [
    "사립학교교직원연금공단",
    "사학연금공단",
    "사학연금"
  ],
  [
    "공무원연금공단",
    "공무원연금"
  ],
  [
    "대한지방행정공제회",
    "행정공제회"
  ],
  [
    "한국자본시장연구원",
    "자본시장연구원"
  ],
  [
    "한국전력공사",
    "한국전력"
  ],
  [
    "한국주택금융공사",
    "주택금융공사"
  ],
  [
    "한국자산관리공사",
    "자산관리공사",
    "캠코"
  ],
  [
    "한국무역보험공사",
    "무역보험공사"
  ],
  [
    "한국토지주택공사",
    "LH공사",
    "LH"
  ],
  [
    "서울올림픽기념국민체육진흥공단",
    "국민체육진흥공단"
  ],
  [
    "HSBC은행",
    "홍콩샹하이은행",
    "홍콩상하이은행"
  ],
  [
    "MUFG은행",
    "엠유에프지은행(MUFG Bank,Ltd.)",
    "엠유에프지은행"
  ],
  [
    "SGI서울보증",
    "서울보증보험",
    "SGI서울보증보험"
  ],
  [
    "KT&G",
    "케이티앤지"
  ],
  [
    "S-OIL",
    "에쓰오일"
  ],
  [
    "KIA",
    "기아자동차",
    "기아"
  ]
]

const brandPrefixes = [...prefixes].sort((a,b)=>b[0].length-a[0].length)
const latinPrefixes = [...prefixes].sort((a,b)=>b[1].length-a[1].length)
const officeSuffix = /\s*\(?(?:서울(?:지점|지사|영업소)?|서울사업소|영업소|본점|본사|홍콩(?:법인|지점)?|싱가(?:포르|폴)(?:지점|법인)?|북미법인)\)?$/
export const companyTextKey = (value: string) => value.normalize("NFKC").toLowerCase().replace(/[\s·.,()（）\-_/]/g,"")

function legalName(value: string) {
  return value.normalize("NFKC").trim().replace(/주식회사|\(주\)|\[주\]|㈜/g,"")
    .replace(/^(?:유한책임회사|유한회사|합자회사|합명회사|\(유\))\s*|\s*(?:유한회사|\(유\))$/g,"").trim()
}
export function brandName(value: string) {
  const name=legalName(value)
  const prefix=brandPrefixes.find(([hangul])=>name.startsWith(hangul))
  return prefix ? prefix[1]+name.slice(prefix[0].length) : name
}
export const companyIdentityKey = (value: string) => companyTextKey(brandName(value))
const curated = new Map<string, readonly string[]>()
for (const names of curatedGroups) for (const name of names) {
  const key=companyIdentityKey(name)
  const existing=curated.get(key)
  if (existing && companyIdentityKey(existing[0]) !== companyIdentityKey(names[0])) {
    throw new Error("Conflicting curated company alias: "+name)
  }
  curated.set(key,names)
}
export function companyIdentityNames(value: string): string[] {
  const names=curated.get(companyIdentityKey(value))
  return [...new Set([...(names ?? [brandName(value)]),value])]
}
export function companyAliasCandidates(value: string): string[] {
  const names = new Set(companyIdentityNames(value))
  const short=legalName(value).replace(officeSuffix,"")
  const officeNames=curated.get(companyIdentityKey(short))
  if (short!==legalName(value)) {
    names.add(short)
    for (const name of officeNames ?? []) names.add(name)
  }
  for (const name of [...names]) {
    const brand=brandName(name)
    names.add(brand)
    const prefix=latinPrefixes.find(([,latin])=>brand.toLowerCase().startsWith(latin.toLowerCase()))
    if (prefix) names.add(prefix[0]+brand.slice(prefix[1].length))
  }
  for (const name of [...names]) {
    if (/라이프.*생명보험$/.test(name)) names.add(name.replace(/생명보험$/, ""))
    if (/해상화재보험$/.test(name)) names.add(name.replace(/화재보험$/, ""))
    if (/생명보험$/.test(name)) names.add(name.replace(/보험$/,""))
    if (/손해보험$/.test(name)) names.add(name.replace(/손해보험$/,"손보"))
    if (/화재해상보험$/.test(name)) names.add(name.replace(/화재해상보험$/,"화재"))
    if (/재보험$/.test(name)) names.add(name.replace(/재보험$/,""))
    if (/증권회사$/.test(name)) names.add(name.replace(/회사$/,""))
  }
  return [...names].map(legalName).filter(name=>companyTextKey(name).length>=2)
}
