const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const ts = require('typescript')
const { JSDOM } = require('jsdom')
const dom = new JSDOM('<main></main>')
global.window = dom.window
global.document = dom.window.document
global.IS_REACT_ACT_ENVIRONMENT = true
const { act, createElement } = require('react')
const { createRoot } = require('react-dom/client')
const source = fs.readFileSync(path.join(__dirname, '../components/weekly-summary.tsx'), 'utf8')
const api = {}
new Function('exports', 'require', ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 }
}).outputText)(api, require)

const reasons = {}
new Function('exports', ts.transpileModule(fs.readFileSync(path.join(__dirname, '../lib/termination-reasons.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText)(reasons)

function loadReportFunctions() {
  const files = ['components/dashboard-shell.tsx', 'components/type-analysis/type-analysis-dashboard.tsx', 'lib/type-analysis-year.ts']
  const names = new Set([
    'sanitizeSummaryText', 'sanitizeCellValue', 'parseLooseNumber', 'computeTerminationRowTotal',
    'weeklyTerminationOverviewRows', 'reportTerminationColumnsStatic', 'buildTerminationOverviewRows',
    'buildTerminationOverviewRowsWithComputedTotals', 'buildTerminationRatioValues',
    'displayedTerminationRows', 'WeeklyTerminationWarning', 'confirmedForReportYear', 'analysisRecordBelongsToYear',
    'buildTypeAnalysisTerminationReasonSummary', 'buildTypeAnalysisTerminationIndustrySummary',
    'buildTypeAnalysisTerminationState', 'legacyTerminationReason', 'buildTypeAnalysisCompetitorSummary',
    'toNumber', 'normalizeSummaryLabel', 'exactSummaryValueByLabel', 'summaryTotalValue', 'reasonMetrics',
  ])
  const snippets = files.flatMap(file => {
    const code = fs.readFileSync(path.join(__dirname, '..', file), 'utf8')
    const doc = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true)
    return doc.statements.filter(s => names.has(s.name?.text || s.declarationList?.declarations?.[0]?.name?.text))
      .map(s => s.getText(doc))
  })
  const compiled = ts.transpileModule(snippets.join('\n'), {
    fileName:'test.tsx', compilerOptions:{module:ts.ModuleKind.CommonJS, jsx:ts.JsxEmit.ReactJSX, target:ts.ScriptTarget.ES2022},
  }).outputText
  const deps = { exports:{}, require, ...reasons, formatNumber:String, TYPE_ANALYSIS_INDUSTRY_LABELS:['예시'], normalizeTypeAnalysisIndustryGroup:()=> '예시' }
  return new Function(...Object.keys(deps), compiled + ';return {displayedTerminationRows,WeeklyTerminationWarning,buildTypeAnalysisTerminationState,reasonMetrics,confirmedForReportYear}')( ...Object.values(deps))
}

const reports = loadReportFunctions()

test('all three views count each termination exactly once without changing the source', () => {
  const rows = [
    ['사용자 퇴사', 2], ['사용자퇴사', 26], ['계약만료', 32], ['비용절감', 6], ['활용저조', 4],
    ['조직개편', 2], ['합병매각', 2], [' 사용자 퇴사, 계약만료 ', 1], ['사용자퇴사,계약만료', 1],
    ['기타(로비 전광판 중단)', 1], ['사용자이동', 1], ['기타(폐업)', 1],
  ].flatMap(([reason, n]) => Array.from({length:n}, () => Object.freeze({reason})))
  const summary = reasons.summarizeTerminationReasons(Object.freeze(rows))
  assert.deepEqual(summary, [['계약만료',32],['퇴사/이직',31],['비용절감',6],['활용저조',4],['합병매각',3],['조직개편',2],['기타',1]])
  assert.equal(summary.reduce((sum, [, count]) => sum + count, 0), 79)
  assert.deepEqual(reasons.summarizeTerminationReasons([{reason:'  '}, {}, {reason:'기타'}, {reason:'분류 불명'}]), [['기타', 4]])
  assert.deepEqual(reasons.weeklyTerminationCounts(rows), { values: ['32','6','31','2','0','3','4','0','0','79'], otherCount: 1 })
  const canonical = rows.map(({reason})=>({reason:reasons.classifyTermination(reason).analysis}))
  assert.deepEqual(reasons.summarizeTerminationReasons(canonical),summary)
  const source = ['주간','누적','비율'].map(label=>({label,...reasons.weeklyTerminationCounts(rows)}))
  const display = reports.displayedTerminationRows(source,false)
  assert.deepEqual(display[1].values,['32','6','31','2','0','3','4','0','0','1','79'])
  assert.equal(display[2].values.at(-2),'1%')
  assert.equal(reports.WeeklyTerminationWarning({rows:display}),null)
  const result = reports.buildTypeAnalysisTerminationState({},canonical,'test')
  const metrics = reports.reasonMetrics(result.reasonSummary,2027)
  assert.equal(metrics.at(-1).value,79)
  for (const {key,label} of reasons.terminationReasons) {
    const n = new Map(summary).get(label) ?? 0
    assert.equal(metrics.find(m=>m.label===label).value,n)
    assert.equal(result.industrySummary.at(-1)[key],n)
  }
  assert.equal(reasons.terminationWarning('해지',79,summary.map(([,n])=>n)),'')
  assert.match(reasons.terminationWarning('해지',79,[32,42]),/79건.*74건/)
  for (const {label,analysis,key} of reasons.terminationReasons) {
    for (const variant of [label,analysis,analysis.split('').join(' ')]) assert.equal(reasons.classifyTermination(variant).key,key)
  }
  for (const reason of ['비용미납','비용 미납','구독료 미수']) assert.equal(reasons.classifyTermination(reason).key,'unpaid')
})

test('legacy report is untouched, active mismatches warn, annual totals respect reflection dates', () => {
  const values = ['89','11','87','6','1','6','10','0','1','221']
  const saved = [{label:'누적',values}]
  const before = JSON.stringify(saved)
  assert.deepEqual(reports.displayedTerminationRows(saved,true)[0].values,values)
  const rows = reports.displayedTerminationRows(saved,false)
  const html = require('react-dom/server').renderToStaticMarkup(createElement(reports.WeeklyTerminationWarning,{rows}))
  assert.match(html,/role="alert".*221건.*211건/)
  assert.equal(JSON.stringify(saved),before)
  const closed = reports.buildTypeAnalysisTerminationState({},[{reason:'비용미납'}],'test',true)
  assert.equal(closed.industrySummary[0].costCut,1)
  assert.equal(closed.reasonSummary.length,10)
  const confirmed = [{reflectedDate:'2026.12.31'}, {reflectedDate:'2027-01-01',terminationDate:'2026-11-30'}]
  assert.deepEqual(reports.confirmedForReportYear(confirmed,2027),[confirmed[1]])
})

test('weekly report and print share a dated price, three formulas and monthly units', () => {
  const render = props => new JSDOM(require('react-dom/server').renderToStaticMarkup(
    createElement(api.WeeklyRevenueBasis, props),
  )).window.document
  const basis = render({ price: '6,160,000', mmdd: '01/01', year: 2027 })
  assert.equal(basis.querySelector('strong').textContent, '6,160,000원')
  assert.match(basis.body.textContent, /01\/01 기준/)
  assert.deepEqual([...basis.querySelectorAll('.revenue-basis-formulas dd')].map(el => el.textContent), [
    '금주 순증 대수 × 단가 + 추가 계약 금액',
    '누적순증 합계 × 단가 + (합계 − 매출순증) × 1,000,000 + 추가 계약 금액 + 신사업 매출',
    '총 계약대수 × 단가 + 추가 계약 금액 + 신사업 매출',
  ])
  assert.match(basis.body.textContent, /위약금·이전비월별 집계월별 매출표 단위백만 원/)
  const undated = render({ price: '7,500,000', mmdd: '', year: 2026 })
  assert.match(undated.body.textContent, /총 계약대수 × 단가 \+ 추가매출/)
  assert.doesNotMatch(undated.body.textContent, /신사업 매출/)
  assert.equal(undated.querySelector('strong').textContent, '7,500,000원')
  assert.doesNotMatch(undated.body.textContent, /기준/)
})

test('business sales use the cumulative breakdown, not the sum of mixed billing amounts', () => {
  const sales = {}
  new Function('exports', ts.transpileModule(fs.readFileSync(path.join(__dirname, '../lib/additional-sales.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText)(sales)
  const rows = [
    { company: ' ', amount: '', billingType: 'monthly' },
    { company: 'A', amount: '100,000', billingType: 'one-time' },
    { company: 'B', amount: '500000', billingType: 'annual' },
    { company: 'C', amount: '25000', billingType: 'monthly' },
    { company: 'D', amount: '1000000', billingType: 'multi-year', prepaidYears: 3, paymentYear: 2026 },
    { company: 'E', amount: '3000000', billingType: 'multi-year', prepaidYears: 5, paymentYear: 2027 },
  ]
  const items = sales.additionalSalesBreakdown(rows, 2027)
  const doc = new JSDOM(require('react-dom/server').renderToStaticMarkup(
    createElement(api.WeeklyBusinessSales, { items }),
  )).window.document
  assert.match(doc.querySelector('h2').textContent, /5건/)
  assert.equal(doc.querySelector('strong').textContent, '3,900,000원')
  const body = [...doc.querySelectorAll('tbody tr')]
  assert.deepEqual(body.map(row => row.cells[4].textContent), ['100,000원', '500,000원', '300,000원', '0원', '3,000,000원'])
  assert.match(body[3].cells[2].textContent, /3년 연선납.*2026년 결제/)
  assert.equal(sales.cumulativeRevenueBreakdown(2, 100, 50, rows, 2027).total, 3900250)
})

test('hold toggle exposes the weekly exclusion and full count without changing the list', async () => {
  const el = document.querySelector('main')
  const root = createRoot(el)
  try {
    const show = future => act(async () => root.render(createElement(api.BillingHoldCount, { total: 35, future })))
    await show(9)
    const [weekly, all] = el.querySelectorAll('button')
    const output = el.querySelector('[aria-live]')
    assert.equal(weekly.getAttribute('aria-pressed'), 'true')
    assert.equal(output.firstChild.textContent, '26건')
    assert.match(output.textContent, /전체 35건 중 다음 달 이후 9건 제외/)
    await act(async () => all.click())
    assert.equal(output.firstChild.textContent, '35건')
    assert.match(output.textContent, /금주 26건 \+ 다음 달 이후 9건/)
    await act(async () => weekly.click())
    assert.equal(output.firstChild.textContent, '26건')
    await show(0)
    assert.equal(output.firstChild.textContent, '35건')
  } finally {
    await act(async () => root.unmount())
  }
})

test('weekly M365 preserves saved data, uses source then counts only, and never mixes years', async () => {
  const el = document.querySelector('main')
  const root = createRoot(el)
  const original = global.fetch
  const calls = []
  global.fetch = async url => {
    calls.push(url)
    return { ok: calls.length === 1, json: async () => ({ cards: [{ category_code: 'M365', count_value: 17 }] }) }
  }
  function Summary({ year, saved, source }) {
    const extra = api.useWeeklyM365(year, saved, source)
    return saved.find(c => c.title === 'M365')?.total ?? extra
  }
  const show = async (year, saved = [], source = []) => {
    await act(async () => root.render(createElement(Summary, { year, saved, source })))
    return el.textContent
  }
  const column = n => [{ title: 'M365', total: n + '건' }]
  try {
    assert.equal(await show(null, [], column(11)), '')
    assert.equal(await show(2027, column(0), column(11)), '0건')
    assert.equal(await show(2027, [], column(11)), '11건')
    assert.equal(calls.length, 0)
    assert.equal(await show(2027), '17건')
    assert.match(calls[0], /includeRecords=0&readOnly=1/)
    assert.equal(await show(null), '')
    assert.equal(await show(2028), '조회 불가')
    assert.equal(calls.length, 2)
  } finally {
    global.fetch = original
    await act(async () => root.unmount())
    dom.window.close()
  }
})
