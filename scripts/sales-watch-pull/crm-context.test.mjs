import assert from "node:assert/strict"
import { registerHooks } from "node:module"
import { test } from "node:test"
import { buildSalesWatchCrmIndex, getSalesWatchCrmIndex } from "../../lib/sales-watch-crm-index.ts"

const hook = registerHooks({
  resolve(specifier, context, nextResolve) {
    const internal = specifier === "./sales-watch-crm-index" && context.parentURL?.endsWith("/sales-watch-crm-context.ts")
    return nextResolve(internal ? specifier + ".ts" : specifier, context)
  },
})
const { groupCrmSignals, industryCrmSignal, mentionsShortTelecomAlias, resolveArticleGroup, resolveKnownArticleSubjects, resolveSgcArticleSubjects } = await import("../../lib/sales-watch-crm-context.ts")
hook.deregister()

const snapshot = { quantitySource: "row-count" }
const row = (company, industry, recordCount, product = "단말기") => ({ company, industry, recordCount, product, department: "임원실", customerCategory: "계약" })

test("uses the headline to scope a group instead of treating four groups as a fixed set", () => {
  assert.equal(resolveArticleGroup("4대 금융그룹 임원 인사", ""), "financial")
  assert.equal(resolveArticleGroup("4대 그룹 임원 인사", "삼성·SK·현대차·LG의 정기 인사"), "corporate")
  assert.equal(resolveArticleGroup("4대 그룹 정기 인사", "업계 관계자는 인사를 전망했다"), "ambiguous")
  assert.equal(resolveArticleGroup("4대 금융그룹 중 KB금융만 임원 인사", ""), null)
  assert.equal(resolveArticleGroup("A사 대표이사 선임", "4대 금융그룹은 인사 현황을 공개했다."), null)
})

test("aggregates only configured group entities and never folds in unrelated affiliates", () => {
  const index = buildSalesWatchCrmIndex([
    row("KB금융지주", "기타금융", 2), row("KB금융", "기타금융", 3), row("국민은행", "국내은행", 5),
    row("KB증권", "국내증권", 35), row("신한은행", "국내은행", 4),
    row("삼성전자", "일반기업", 7), row("삼성증권", "국내증권", 30),
  ])
  const financial = groupCrmSignals(index, "financial", snapshot, false)
  assert.deepEqual(financial.map(signal => [signal.company, signal.count]), [["KB금융그룹", 10], ["신한금융그룹", 4], ["하나금융그룹", null], ["우리금융그룹", null]])
  assert.equal(financial[0].scopeNote, "지주·은행만 집계")
  assert.equal(groupCrmSignals(index, "corporate", snapshot, false)[0].count, 7)
  assert.equal(groupCrmSignals(index, "ambiguous", snapshot, false)[0].count, null)
})

test("industry fallback uses contract rows of that industry, not entire company totals", () => {
  const index = buildSalesWatchCrmIndex([
    row("A운용", "자산운용", 5), row("A운용", "기타금융", 9),
    row("B운용", "자산운용", 2), row("B운용", "자산운용", 20, "데이터"),
  ])
  assert.equal(industryCrmSignal(index, "자산운용업계 조직개편", "", snapshot).count, 7)
  assert.equal(industryCrmSignal(index, "시장 판도가 바뀐다", "자산운용사 조직 개편", snapshot, "자산운용").count, 7)
  assert.equal(industryCrmSignal(index, "시장 판도가 바뀐다", "업계 관계자는", snapshot, "자산운용"), null)
})

test("does not turn a person's name into a CRM company or collapse two appointments", () => {
  assert.deepEqual(resolveSgcArticleSubjects("SGC에너지 대표 이우성 선임", "").companies, ["SGC에너지"])
  assert.deepEqual(resolveSgcArticleSubjects("이우성 대표, 부회장 승진", "SGC E&C 조직 개편").companies, ["SGC이앤씨"])
  assert.deepEqual(resolveSgcArticleSubjects("대표 이우성, 부회장 승진", "").companies, ["SGC에너지", "SGC이앤씨"])
  assert.equal(resolveSgcArticleSubjects("박이우성 대표 취임", ""), null)
})

test("identifies the named company rather than the organizer or a company in the excerpt", () => {
  assert.deepEqual(resolveKnownArticleSubjects("윤병동 원프레딕트 대표, 산은 M.AX 인사이트 포럼서 제조업 AI 과제", "산업은행 주최"), {
    companies: ["원프레딕트"], note: "", industry: "기업",
  })
  assert.deepEqual(resolveKnownArticleSubjects("강태희 대전투자금융 신임 대표이사 취임", "대전시는 이번 인사를 발표했다."), {
    companies: ["대전투자금융"], note: "", industry: "기타금융",
  })
  assert.equal(resolveKnownArticleSubjects("산업은행 대표이사 선임", "원프레딕트 대표가 참석했다."), null)
})

test("expands telecom roundups only where the title refers to all three carriers", () => {
  assert.equal(resolveArticleGroup("[분석] 통신 3사 인사로 미리 보는 2027년", ""), "telecom")
  assert.equal(resolveArticleGroup("이통3社 조직 개편", ""), "telecom")
  assert.equal(resolveArticleGroup("이동통신 3사 중 KT만 조직 개편", ""), null)
  assert.equal(resolveArticleGroup("KT 대표 취임", "통신 3사 임원 인사"), null)
  for (const name of ["KT&G", "KT스카이라이프", "SKT이노베이션"]) {
    assert.equal(mentionsShortTelecomAlias(name, name.startsWith("KT") ? "kt" : "skt"), false)
  }
  assert.equal(mentionsShortTelecomAlias("이동통신 3사 중 KT가 인사", "kt"), true)
})

test("shows each carrier's paid CRM total separately without including affiliates or non-terminal rows", () => {
  const records = [
    row("SKT", "일반기업", 3), row("에스케이텔레콤", "일반기업", 2),
    row("주식회사 케이티", "일반기업", 4), row("KT스카이라이프", "일반기업", 30),
    row("LG U+", "일반기업", 99, "데이터"), row("LG헬로비전", "일반기업", 50),
  ]
  const previousSnapshot = { ...snapshot, records, matchIndex: { version: 3, companies: [], industries: [] } }
  const index = getSalesWatchCrmIndex(previousSnapshot)
  const signals = groupCrmSignals(index, "telecom", previousSnapshot, false)
  assert.deepEqual(signals.map(({ company, count, status, unit }) => [company, count, status, unit]), [
    ["SK텔레콤", 5, "matched", "row-count"],
    ["KT", 4, "matched", "row-count"],
    ["LG유플러스", null, "unregistered", "row-count"],
  ])
  assert.equal(previousSnapshot.matchIndex.version, 3)
  assert.equal(groupCrmSignals(index, "telecom", { quantitySource: "explicit" }, false)[0].unit, "explicit")
  assert.ok(groupCrmSignals(index, "telecom", null, true).every(signal => signal.status === "unavailable" && signal.count === null))
})
