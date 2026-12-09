import {registerHooks} from "node:module"
registerHooks({resolve(s,c,next){return next(s.startsWith("./sales-watch-") && c.parentURL?.includes("/lib/") && !s.endsWith(".ts")?s+".ts":s,c)}})
import assert from "node:assert/strict"
import { test } from "node:test"
import { buildSalesWatchCrmIndex, createCrmCompanyLookup, createCrmSignal, crmCompanyTotal, getSalesWatchCrmIndex, matchCrmDepartment, matchCrmJobDepartments } from "../../lib/sales-watch-crm-index.ts"

const record = (company, department, recordCount, additions = {}) => ({
  company, department, recordCount, industry: "자산운용", product: "단말기", customerCategory: "계약", ...additions,
})
const records = [
  record("한국투자신탁운용(주)", "채권운용본부", 4),
  record("한투운용", "채권 운용 본부", 2),
  record("한국투자신탁운용", "채권팀", 3),
  record("한국투자신탁운용", "", 1),
  record("한국투자신탁운용", "채권운용본부", 30, { product: "데이터" }),
  record("한국투자신탁운용", "채권운용본부", 10, { customerCategory: "잠재" }),
  record("나이스피앤아이", "채권운용본부", 99),
  record("신협중앙회", "임원실", 2),
  record("신협사회공헌재단", "임원실", 1),
]

test("normalizes aliases, excludes other products and preserves the unit", () => {
  const index = buildSalesWatchCrmIndex(records)
  const lookup = createCrmCompanyLookup(index)
  const company = lookup("한투운용")
  assert.equal(company, lookup("한국투자신탁운용"))
  assert.equal(company.total, 10)
  assert.deepEqual(company.industries, ["자산운용"])
  assert.match(crmCompanyTotal(company, "explicit"), /10대/)
  assert.match(crmCompanyTotal(company, "row-count"), /10행 · 실제 대수 미확인/)
  assert.equal(lookup("나이스신용평가"), undefined)
  assert.equal(lookup("신협").total, 2)
  assert.equal(lookup("신협재단").total, 1)
})

test("confirms evidence-backed names and keeps similar departments as candidates", () => {
  const company = createCrmCompanyLookup(buildSalesWatchCrmIndex(records))("한투운용")
  assert.equal(matchCrmDepartment(company, "채권 운용 본부장").exact.count, 6)
  const similar = matchCrmDepartment(company, "채권운용실")
  assert.equal(similar.exact, null)
  assert.deepEqual(similar.candidates.map(dept => dept.name), ["채권운용본부", "채권팀"])
  assert.deepEqual(matchCrmDepartment(company, "본부장"), { exact: null, candidates: [] })
  assert.deepEqual(matchCrmDepartment(company, "리스크실"), { exact: null, candidates: [] })
})

test("existing snapshots work without a write and saved indexes are reused", () => {
  const old = { records }
  assert.deepEqual(getSalesWatchCrmIndex(old), buildSalesWatchCrmIndex(records))
  const saved = { records, matchIndex: buildSalesWatchCrmIndex(records) }
  assert.equal(getSalesWatchCrmIndex(saved), saved.matchIndex)
})

test("inline labels distinguish executive candidates, absent contracts, and unavailable CRM", () => {
  const snapshot = { quantitySource: "explicit" }
  const company = createCrmCompanyLookup(buildSalesWatchCrmIndex([
    record("에스지씨에너지", "임원실", 3), record("SGC에너지", "영업팀", 5),
  ]))("SGC에너지")
  const candidate = createCrmSignal("SGC에너지", company, snapshot, { candidates: [company.departments[0]] })
  assert.equal(candidate.company, "SGC에너지")
  assert.equal(candidate.count, 8)
  assert.equal(candidate.department, null)
  assert.deepEqual(candidate.candidates, [{ name: "임원실", count: 3 }])
  assert.equal(createCrmSignal("SGC에너지", undefined, snapshot).status, "unregistered")
  assert.equal(createCrmSignal("SGC에너지", undefined, null).status, "missing-snapshot")
  assert.equal(createCrmSignal("SGC에너지", undefined, null, { unavailable: true }).status, "unavailable")
})

test("reconciles each hiring department without replacing it with a single AI result", () => {
  const title = "경영기획본부 디지털혁신부 경력 직원 채용"
  const lookup = createCrmCompanyLookup(buildSalesWatchCrmIndex([
    record("한양증권", "경영기획본부", 8),
    record("한양증권", "디지털 혁신부", 3),
    record("한양증권", "전략기획부", 2),
    record("타증권", "디지털혁신부", 40),
  ]))
  const company = lookup("한양증권")
  const result = matchCrmJobDepartments(company, title, "경영기획본부")
  assert.deepEqual(result.confirmed.map(({ name, count }) => [name, count]), [["경영기획본부", 8], ["디지털 혁신부", 3]])
  assert.deepEqual(result.unmatchedDepartments, [])
  const partial = matchCrmJobDepartments({ ...company, departments: [company.departments[0]] }, title)
  assert.deepEqual(partial.unmatchedDepartments, ["디지털혁신부"])
  assert.deepEqual(partial.confirmed.map(dept => dept.count), [8])
})

test("department mentions respect organization boundaries and spaced role names", () => {
  const company = createCrmCompanyLookup(buildSalesWatchCrmIndex([
    record("한양증권","채권운용부",2),
    record("한양증권","해외채권운용부",3),
  ]))("한양증권")
  assert.deepEqual(matchCrmJobDepartments(company, "해외채권운용부 인사").confirmed.map(x=>x.name), ["해외채권운용부"])
  assert.deepEqual(matchCrmJobDepartments(company, "채권 운용 부장을 선임했다").confirmed.map(x=>x.name), ["채권운용부"])
})
test("normalizes organization aliases without merging separate legal companies", () => {
  const lookup = createCrmCompanyLookup(buildSalesWatchCrmIndex([
    record("DAXA","사무국",2),
    record("NH-Amundi자산운용","채권운용본부",3),
    record("신한은행","리스크부",7),
    record("신한금융지주","리스크부",1),
  ]))
  assert.equal(lookup("닥사"), lookup("디지털자산거래소공동협의체"))
  assert.equal(lookup("NH아문디자산운용").total,3)
  assert.notEqual(lookup("신한은행"),lookup("신한금융지주"))
})

test("handles punctuation in live CRM departments without invalid Unicode escapes", () => {
 const company={name:"은행",departments:[{name:"S&T기획부",count:2},{name:"리스크(시장)팀",count:1}]}
 assert.equal(matchCrmJobDepartments(company,"S & T 기획부 채용").confirmed[0].count,2)
 assert.doesNotThrow(()=>matchCrmJobDepartments(company,"시장리스크 채용"))
})

test("maps the agricultural federation alias without merging its bank or holding company",()=>{
 const lookup=createCrmCompanyLookup(buildSalesWatchCrmIndex([
 record("농업협동조합중앙회","회장실",3),record("농협은행","자금부",10),record("농협금융지주","임원실",2)]))
 assert.equal(lookup("농협중앙회").name,"농협중앙회")
 assert.equal(lookup("농협중앙회").total,3)
 assert.equal(lookup("농협은행").total,10)
 assert.equal(lookup("NH농협금융지주").total,2)
 assert.equal(lookup("농협"),undefined)
})
