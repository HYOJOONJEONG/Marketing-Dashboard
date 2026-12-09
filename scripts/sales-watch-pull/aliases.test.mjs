
import {test} from "node:test"
import assert from "node:assert/strict"
import {buildSalesWatchCrmIndex,createCrmCompanyLookup} from "../../lib/sales-watch-crm-index.ts"
import {auditCompanyAliases} from "../../lib/sales-watch-alias-audit.ts"
const row=(company,count=2)=>({company,recordCount:count,department:"자금운용부",industry:"금융",customerCategory:"계약",product:"단말기"})
test("covers phonetic brands, public institutions and insurer legal names",()=>{
 const records=["케이비증권","엔에이치투자증권","아이비케이투자증권","중소기업은행","수산업협동조합중앙회","한국금융투자협회","삼성생명보험","메리츠화재해상보험","케이비라이프생명보험","현대해상화재보험","농협손해보험","상호저축은행중앙회","에스케이텔레콤 본점","디비에스은행","에스케이씨","삼성에스디아이","씨제이이엔엠"].map(name=>row(name))
 const lookup=createCrmCompanyLookup(buildSalesWatchCrmIndex(records))
 for(const name of ["KB증권","NH투자증권","IBK투자증권","IBK기업은행","수협중앙회","금투협","삼성생명","메리츠화재","KB라이프","현대해상","NH농협손보","저축은행중앙회","SKT","DBS은행","SKC","삼성SDI","CJ ENM"]) assert.equal(lookup(name)?.total,2,name)
})
test("holds ambiguous international branch aliases and keeps legal company originals",()=>{
 const records=["모간스탠리은행 서울지점","모간스탠리은행 홍콩","삼성전자","삼성전자 북미법인","농협은행","농협금융지주","농업협동조합중앙회"].map(name=>row(name))
 const lookup=createCrmCompanyLookup(buildSalesWatchCrmIndex(records))
 assert.equal(lookup("모간스탠리은행"),undefined)
 for(const name of records.map(r=>r.company)) assert.equal(lookup(name)?.total,2,name)
 assert.notEqual(lookup("농협은행"),lookup("농협중앙회"))
 assert.notEqual(lookup("농협은행"),lookup("농협금융지주"))
 assert.notEqual(lookup("삼성전자"),lookup("삼성전자 북미법인"))
 assert.equal(lookup("농협"),undefined)
})
test("audits every original, preserves contract totals and folds only identity variants",()=>{
 const records=[row("(주)케이비증권",3),row("KB증권",4),row("KB금융지주",10),row("KB국민은행",20)]
 const audit=auditCompanyAliases(records)
 assert.deepEqual(audit.missingOriginalNames,[])
 assert.equal(audit.totalsPreserved,true)
 assert.equal(audit.indexTotal,37)
 const lookup=createCrmCompanyLookup(buildSalesWatchCrmIndex(records))
 assert.equal(lookup("케이비증권").total,7)
 assert.equal(lookup("KB금융지주").total,10)
 assert.equal(lookup("국민은행").total,20)
})

const {isCompanyMention}=await import("../../lib/sales-watch-company-evidence.ts")
test("does not find short English brands inside unrelated words",()=>{
 assert.equal(isCompanyMention("TikTok 글로벌 서비스","kt"),false)
 assert.equal(isCompanyMention("KT, 신사업 추진","kt"),true)
 assert.equal(isCompanyMention("LH공사 발표","lh"),false)
 assert.equal(isCompanyMention("LH 사장 인사","lh"),true)
 assert.equal(isCompanyMention("세계 기아 문제 해결","기아"),false)
 assert.equal(isCompanyMention("기아, 전기차 출시","기아"),true)
})
