
import {test} from "node:test"
import assert from "node:assert/strict"
import {extractJobIdentity,priorityInstitutionOwner,headlineInstitutionOwner,postingDeadline} from "../../lib/sales-watch-employer.ts"
import {buildSalesWatchCrmIndex,createCrmCompanyLookup,matchCrmJobDepartments} from "../../lib/sales-watch-crm-index.ts"
import {ruleCompanies} from "../../lib/sales-watch-rules.ts"

test("ignores administration and role brackets when identifying an asset manager",()=>{
 for (const [title,company] of [
  ["[기간연장] [한국투자신탁운용] 해외투자전략부 경력직원 채용공고(~12/13)","한국투자신탁운용"],
  ["[기간연장] [한국투자신탁운용]해외투자운용부 경력직원 채용공고","한국투자신탁운용"],
  ["[경영지원] 시몬느자산운용 신입 채용공고","시몬느자산운용"],
  ["[NH-Amundi자산운용] 마케팅부문 상품전략본부 상품전략팀 경력직원 채용","NH-Amundi자산운용"],
  ["[마스턴투자운용] 경력사원 수시채용 (CM본부 / 팀장급)","마스턴투자운용"],
  ["[토스증권] Customer Protection Manager (FDS/금융사기대응)","토스증권"],
 ]) assert.equal(extractJobIdentity(title).company,company,title)
 assert.match(extractJobIdentity("[기간연장] [한국투자신탁운용] 해외투자전략부 채용").title,/해외투자전략부/)
 assert.doesNotMatch(extractJobIdentity("[기간연장] [한국투자신탁운용] 해외투자전략부 채용").title,/기간연장|한국투자신탁운용/)
})
test("routes clear company identity consistently instead of digital role keywords",()=>{
 for(const company of ["토스증권","토스증권 주식회사"]) assert.equal(priorityInstitutionOwner(company)?.owner,"신무길")
 for(const company of ["한국투자신탁운용","삼성자산운용","NH-Amundi자산운용","마스턴투자운용"]) assert.equal(priorityInstitutionOwner(company)?.owner,"조홍희")
 for(const company of ["DAXA","닥사","디지털자산거래소공동협의체"]) assert.equal(priorityInstitutionOwner(company)?.owner,"정효준")
 assert.equal(priorityInstitutionOwner("토스뱅크"),undefined)
 assert.equal(priorityInstitutionOwner(extractJobIdentity("토스증권, 가상자산 ETF 서비스 확대").company)?.owner,"신무길")
 assert.equal(priorityInstitutionOwner(extractJobIdentity("삼성자산운용, 디지털자산 투자전략").company)?.owner,"조홍희")
})
const row=(company,department,count)=>({company,department,recordCount:count,industry:"자산운용",product:"단말기",customerCategory:"계약"})
test("preserves company matches while making absent departments explicit",()=>{
 const index=buildSalesWatchCrmIndex([row("한국투자신탁운용","글로벌운용본부",30),row("삼성자산운용","채권운용본부",1),row("삼성자산운용","글로벌크레딧전략",1)])
 const lookup=createCrmCompanyLookup(index)
 const parsed=extractJobIdentity("[기간연장] [한국투자신탁운용] 해외투자전략부 채용")
 const result=matchCrmJobDepartments(lookup(parsed.company),parsed.title)
 assert.deepEqual(result.confirmed,[])
 assert.ok(result.unmatchedDepartments.includes("해외투자전략부"))
 const samsung=matchCrmJobDepartments(lookup("삼성자산운용"),"채권운용본부 글로벌크레딧전략 경력 채용")
 assert.deepEqual(samsung.confirmed.map(d=>d.name),["채권운용본부","글로벌크레딧전략"])
 assert.equal(lookup("토스증권"),undefined)
 assert.equal(lookup("DAXA"),undefined)
})
test("does not turn the word target into a company in DAXA coverage",()=>{
 const index=buildSalesWatchCrmIndex([row("대상","영업부",1),row("DAXA","사무국",1)])
 assert.deepEqual(ruleCompanies(index,"DAXA, 어르신 대상 가상자산 사기 예방 교육 진행","").map(c=>c.name),["디지털자산거래소공동협의체"])
})


test("only finds explicit financial employers in headlines",()=>{
 assert.equal(headlineInstitutionOwner("DAXA, 어르신 대상 가상자산 사기 예방 교육").owner,"정효준")
 assert.equal(headlineInstitutionOwner("자산운용사 인사, 업계 재편"),undefined)
 assert.equal(headlineInstitutionOwner("토스증권, 디지털자산 투자전략").owner,"신무길")
})
test("keeps the hiring deadline within its posting, not the whole digest",()=>{
 assert.equal(postingDeadline("[기간연장] [한국투자신탁운용] 해외투자운용부 채용(~12/20)"),"12/20")
 assert.equal(postingDeadline("삼성자산운용 채용"),"")
 assert.equal(postingDeadline("채용시까지"),"채용 시까지")
 assert.equal(extractJobIdentity("[경영지원] 시몬느자산운용 신입 채용공고").title,"경영지원 신입 채용공고")
})
