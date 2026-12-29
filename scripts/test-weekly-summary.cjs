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

test('termination summary combines spacing variants only and preserves each source row', () => {
  const rows = [
    ['사용자 퇴사', 2], ['사용자퇴사', 26], ['계약만료', 32], ['비용절감', 6], ['활용저조', 4],
    ['조직개편', 2], ['합병매각', 2], [' 사용자 퇴사, 계약만료 ', 1], ['사용자퇴사,계약만료', 1],
    ['기타(로비 전광판 중단)', 1], ['사용자이동', 1], ['기타(폐업)', 1],
  ].flatMap(([reason, n]) => Array.from({length:n}, () => Object.freeze({reason})))
  const summary = api.summarizeTerminationReasons(Object.freeze(rows))
  assert.equal(summary.length, 10)
  assert.deepEqual(summary.slice(0, 2), [['계약만료', 32], ['사용자퇴사', 28]])
  assert.equal(new Map(summary).get('사용자퇴사,계약만료'), 2)
  assert.equal(new Map(summary).get('기타(로비 전광판 중단)'), 1)
  assert.equal(summary.reduce((sum, [, count]) => sum + count, 0), 79)
  assert.deepEqual(api.summarizeTerminationReasons([{reason:'  '}, {}, {reason:'기타'}]), [['기타', 3]])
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
