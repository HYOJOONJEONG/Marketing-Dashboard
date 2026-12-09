import {test} from "node:test"
import assert from "node:assert/strict"
import {buildSalesWatchCrmIndex} from "../../lib/sales-watch-crm-index.ts"
import {registerHooks} from "node:module"
const hook=registerHooks({resolve(s,c,next){return next(s.startsWith("./sales-watch-") && c.parentURL?.includes("/lib/")?s+".ts":s,c)}})
const {ruleCompanies,ruleDepartments,ruleRelatedDepartments}=await import("../../lib/sales-watch-rules.ts")

const row=(company,department)=>({company,department,recordCount:2,product:"단말기",customerCategory:"계약",industry:"은행"})
const index=buildSalesWatchCrmIndex([row("신한은행","S&T기획부"),row("하나은행","리스크관리부"),row("대상","영업팀"),row("DAXA","사무국")])
test("resolves headline aliases and the subject of a lead sentence",()=>{
 assert.equal(ruleCompanies(index,"DAXA, 어르신 대상 예방 교육","")[0].name,"디지털자산거래소공동협의체")
 assert.equal(ruleCompanies(index,"새 부서 출범","신한은행은 S&T기획부를 신설했다.")[0].name,"신한은행")
 assert.deepEqual(ruleCompanies(index,"임원 선임","신한은행 출신 임원이 하나은행에 합류했다."),[])
})
test("matches current-company departments without AI and rejects another employer",()=>{
 const company=index.companies.find(x=>x.name==="신한은행")
 assert.equal(ruleDepartments(company,"신한은행 인사","신한은행은 S&T기획부를 신설했다.",index)[0].name,"S&T기획부")
 assert.deepEqual(ruleDepartments(company,"신한은행 인사","하나은행 리스크관리부에서 근무했다.",index),[])
 assert.deepEqual(ruleDepartments(company,"신한은행 인사","신한은행 S&T기획부 출신 임원이다.",index),[])
})

test("does not promote an example bank into the subject of an industry trend story",()=>{
 assert.deepEqual(ruleCompanies(index,"은행장 교체 바람, 부행장 인사로 이어질까","신한은행은 차기 행장을 검토 중이다."),[])
})

test("recognizes the federation in a chairman headline with its CRM legal name",()=>{
 const crm=buildSalesWatchCrmIndex([row("농업협동조합중앙회","회장실"),row("농협은행","임원실")])
 const matches=ruleCompanies(crm,"강호동 농협중앙회장, 제주 우박 피해현장 방문... 농가 복구·경영안정","")
 assert.deepEqual(matches.map(x=>x.name),["농협중앙회"])
})

test("suggests only company CRM departments and preserves their counts",()=>{
 const company={name:"삼성자산운용",keys:[],industries:[],total:12,departments:[{name:"채권운용본부",count:4},{name:"리스크관리팀",count:2},{name:"ETF상품전략팀",count:6}]}
 assert.deepEqual(ruleRelatedDepartments(company,"삼성자산운용, 채권 전략 발표",""),[{name:"채권운용본부",count:4}])
 assert.deepEqual(ruleRelatedDepartments(company,"삼성자산운용, 지역사회 기부",""),[])
 assert.equal(ruleRelatedDepartments(company,"삼성자산운용, 위험관리 강화","")[0].count,2)
})

test("does not use background bond mentions for marketing and wealth stories",()=>{
 const company={name:"삼성자산운용",keys:[],industries:[],total:9,departments:[{name:"채권운용팀",count:4},{name:"마케팅팀",count:2},{name:"WM영업팀",count:3}]}
 assert.deepEqual(ruleRelatedDepartments(company,"삼성자산운용, 콘텐츠 디지털 광고상","전주에서 주식·채권 운용"),[{name:"마케팅팀",count:2}])
 assert.deepEqual(ruleRelatedDepartments(company,"KB증권 패밀리오피스 가업승계 서비스","금리와 환율 전망"),[{name:"WM영업팀",count:3}])
 assert.deepEqual(ruleRelatedDepartments({...company,departments:[company.departments[0]]},"콘텐츠 광고상","채권 투자"),[])
})
