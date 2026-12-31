const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const Module = require('node:module')
const test = require('node:test')
const ts = require('typescript')

// Exercise the real request handlers and file store, never an environment DB.
const root = path.resolve(__dirname, '..')
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'dashboard-roundtrip-'))
for (const key of ['CENTRAL_DB_API_URL', 'KV_REST_API_URL', 'UPSTASH_REDIS_REST_URL', 'REDIS_URL', 'VERCEL']) process.env[key] = ''
Object.assign(process.env, {
  NODE_ENV: 'test', SHARED_DB_PATH: path.join(temp, 'store.json'),
  SHARED_DB_ALLOW_SEED: '0', SHARED_DB_READ_ONLY: '0', SHARED_DB_REQUIRE_CENTRAL: '0',
})
const context = { user: { id: 'test', name: 'Test', teamId: 'team' }, sessionId: 'local' }
const mocks = {
  'server-only': {},
  'next/server': { NextResponse: Response },
  '@/lib/auth/server': { requireApiPermission: async () => ({ ok: true, context }), getRequestIp: () => 'localhost' },
  '@/lib/auth/store': { updateAuthState: async fn => fn({}), appendActivityLog() {} },
  '@/lib/auth/session': {}, '@/lib/auth/permissions': {},
}
const originalLoad = Module._load
Module._load = function (name, ...args) {
  if (Object.hasOwn(mocks, name)) return mocks[name]
  return originalLoad.call(this, name.startsWith('@/') ? path.join(root, name.slice(2)) : name, ...args)
}
require.extensions['.ts'] = (mod, filename) => mod._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText, filename)
const store = require('../lib/shared-db-store.ts')
const dashboard = require('../app/api/dashboard/route.ts')
const manual = require('../app/api/dashboard/manual-input/route.ts')

test('write, retry and read back all three forms in an isolated dashboard', async t => {
  const confirmedItems = [{ id: 'closed', customerId: 'CLOSED' }]
  const holdItems = [{ id: 'held', customerId: 'HELD' }]
  const rows = n => Array.from({ length: n }, (_, i) => ({ id: 'original' + i, companyName: 'Sample', idCode: 'O' + i, customerId: 'O' + i }))
  const sheet = { id: 'test-sheet', items: rows(59), confirmedItems, holdItems }
  const weeklyReport = { reportingYear: 2027, manualSaveVersion: 'start' }
  await store.writeDashboardState({ ui: {}, contracts: rows(108), termination: { sheets: [sheet] } }, {}, ['ui', 'contracts', 'termination'])
  assert.ok(fs.existsSync(process.env.SHARED_DB_PATH))
  await store.compareAndSetAnnualReports(null, { activeYear: 2027, revision: 1, years: { 2027: { data: { weeklyReport } } } })
  const times = { contract: [], termination: [], manual: [] }
  async function post(type, body, status = 200, measure = true) {
    const start = performance.now()
    const response = await (type === 'manual' ? manual : dashboard).POST(new Request('http://localhost/', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    }))
    const receipt = await response.json()
    if (measure) times[type].push(performance.now() - start)
    assert.equal(response.status, status, receipt.error)
    assert.equal(receipt.ok, status === 200)
    return receipt
  }
  let version = 'start'
  for (let i = 0; i < 10; i++) {
    const contract = { action: 'addContract', compact: true, contract: { id: 'new' + i, idCode: 'N' + i, companyName: 'Test' } }
    const termination = { action: 'addTermination', sheetId: sheet.id, termination: {
      id: 'end' + i, customerId: 'E' + i, companyName: 'Test', terminationDate: '2027.01.31',
    } }
    assert.equal((await post('contract', contract)).contract.id, contract.contract.id)
    assert.equal((await post('termination', termination)).item.id, termination.termination.id)
    const update = { reportYear: 2027, baseVersion: version, weeklyReport: {
      manualSaveVersion: 'v' + i, additionalSales: [{ amount: i + 1 }], manualLastSavedAt: new Date().toISOString(),
    } }
    version = (await post('manual', update)).data.weeklyReport.manualSaveVersion
    assert.equal(version, 'v' + i)
    if (i === 0) {
      await post('contract', contract, 200, false)
      await post('termination', termination, 200, false)
      await post('manual', update, 409, false)
    }
    const saved = await store.readDashboardState()
    assert.equal(saved.contracts.length, 109 + i)
    assert.equal(saved.contracts.filter(r => r.idCode === contract.contract.idCode).length, 1)
    const current = saved.termination.sheets[0]
    assert.equal(current.items.length, 60 + i)
    assert.equal(current.items.filter(r => r.customerId === termination.termination.customerId).length, 1)
    assert.deepEqual(current.confirmedItems, confirmedItems)
    assert.deepEqual(current.holdItems, holdItems)
    assert.equal(saved.weeklyReport.additionalSales[0].amount, i + 1)
    assert.equal(saved.weeklyReport.manualSaveVersion, version)
  }
  for (const [type, values] of Object.entries(times)) {
    values.sort((a,b) => a-b)
    t.diagnostic(type + ': local n=10 median=' + ((values[4]+values[5])/2).toFixed(1) + 'ms max=' + values[9].toFixed(1) + 'ms')
  }
})

test('manual and weekly screens: local undo, concurrent saves and saved business sales', { timeout: 30000 }, async t => {
  const { JSDOM } = require('jsdom')
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/?view=manual-input' })
  for (const key of ['window', 'document', 'location', 'HTMLElement', 'HTMLInputElement', 'HTMLTextAreaElement',
    'HTMLSelectElement', 'Node', 'Element', 'MutationObserver', 'localStorage', 'sessionStorage']) global[key] = dom.window[key]
  window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
  window.requestAnimationFrame = global.requestAnimationFrame = cb => window.setTimeout(cb, 0)
  window.cancelAnimationFrame = global.cancelAnimationFrame = id => window.clearTimeout(id)
  window.scrollTo = () => {}
  global.IS_REACT_ACT_ENVIRONMENT = true
  const React = require('react')
  const { createRoot } = require('react-dom/client')
  require.extensions['.tsx'] = (mod, filename) => mod._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText, filename)
  Object.assign(mocks, {
    'next/dynamic': () => () => null,
    'next/navigation': { useRouter: () => ({}) },
    './theme-provider': { ThemeToggle: () => null },
    './daily-report/daily-report-page': {}, './option-dashboard/OptionDashboardPage': {},
    '@/data/type-analysis-source.json': {},
  })
  const { DashboardShell } = require('../components/dashboard-shell')
  const { raw } = await store.readAnnualReportsSnapshot()
  const weeklyReport = { reportingYear: 2027, additionalContractCount: 34567, manualSaveVersion: 'active', revenueUnitPrice: 7123456,
    goalRows: Array.from({ length: 12 }, (_, i) => ({ month: i + 1 + '월', netTarget: 42 })),
    manualSaveHistory: [{ id: 'previous', reportingYear: 2027, revenueUnitPrice: 6123456 }] }
  await store.compareAndSetAnnualReports(raw, { activeYear: 2027, revision: 1, years: { 2027: { data: { weeklyReport } } } })
  await store.writeDashboardState({ ui: {}, paidOptionSourceColumns: [] }, {}, ['ui', 'paidOptionSourceColumns'])
  const requests = []
  let failSave = false
  let lastSaved
  global.fetch = async (path, options = {}) => {
    if (path === '/api/dashboard?slice=weeklyReport') {
      return Response.json(await store.readDashboardStateSlices(['weeklyReport', 'paidOptionSourceColumns', 'ui']))
    }
    if (path.startsWith('/api/dashboard/manual-input')) {
      requests.push(options.method || 'GET')
      const result = failSave
        ? Response.json({ ok: false, error: '저장 실패' }, { status: 503 })
        : await manual[options.method || 'GET'](new Request('http://localhost' + path, options))
      if (options.method === 'POST') lastSaved = result.status
      return result
    }
    return Response.json({})
  }
  const ui = createRoot(document.getElementById('root'))
  t.after(async () => { await React.act(() => ui.unmount()); window.close() })
  const render = async (view, readOnly = false, selectedYear = 2027) => {
    const state = await store.readDashboardState()
    await React.act(() => ui.render(React.createElement(DashboardShell, {
      key: view + readOnly + selectedYear, initialView: view, readOnly, directoryUsers: [],
      initialData: { ...state, annual: { activeYear: 2027, selectedYear }, contracts: [], termination: { sheets: [] } },
      permissions: { manualInput: { view: true, edit: true }, weeklyReport: { view: true } },
    })))
  }
  const undo = () => document.querySelector('button.undo-action')
  const input = value => [...document.querySelectorAll('input')].find(el => el.value.replaceAll(',', '') === String(value))
  const click = el => React.act(async () => el.click())
  const menu = title => [...document.querySelectorAll('button')].find(el => el.textContent.trim() === title)
  async function typeInto(cell, ...values) {
    assert.ok(cell)
    await React.act(() => cell.focus())
    for (const value of values) await React.act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(cell, String(value))
      cell.dispatchEvent(new window.Event('input', { bubbles: true }))
    })
  }
  async function edit(from, ...values) {
    const cell = input(from)
    await typeInto(cell, ...values)
    await React.act(() => cell.blur())
  }
  async function ctrlZ(overrides = {}, target = document.activeElement) {
    const event = new window.KeyboardEvent('keydown', {
      key: 'z', code: 'KeyZ', ctrlKey: true, bubbles: true, cancelable: true, ...overrides,
    })
    await React.act(async () => { target.dispatchEvent(event) })
    return event.defaultPrevented
  }
  async function save() {
    lastSaved = undefined
    await React.act(async () => {
      document.querySelector('button[aria-label="저장"]').click()
      for (let i = 0; i < 100 && !lastSaved; i++) await new Promise(resolve => setTimeout(resolve, 10))
    })
    assert.ok(lastSaved)
  }
  await render('manual-input')
  assert.equal(undo().disabled, true)
  assert.equal(undo().getAttribute('aria-keyshortcuts'), 'Control+Z')
  await edit(7123456, 8123456)
  await typeInto(input(34567), 6, 65, 65432)
  for (const skip of [{ shiftKey: true }, { altKey: true }, { isComposing: true }, { ctrlKey: false }]) {
    assert.equal(await ctrlZ(skip), false)
  }
  const password = document.body.appendChild(document.createElement('input'))
  password.type = 'password'
  assert.equal(await ctrlZ({}, password), false)
  password.remove()
  assert.ok(input(65432))
  assert.equal(await ctrlZ({ key: 'ㅋ' }), true)
  assert.ok(input(8123456) && input(34567))
  await ctrlZ({ repeat: true })
  assert.ok(input(8123456))
  const goal = [...document.querySelectorAll('table')].find(table => table.querySelector('th')?.textContent.includes('판매 목표')).querySelector('tbody input')
  const originalGoal = goal.value
  await typeInto(goal, 57)
  assert.equal(goal.value, '57')
  assert.equal(await ctrlZ(), true)
  assert.equal(goal.value, originalGoal)
  assert.ok(input(8123456))
  await click(menu('주간실적보고'))
  assert.equal(await ctrlZ(), true)
  assert.equal(undo().disabled, true)
  await click(menu('수동 입력 리스트'))
  assert.ok(input(7123456) && input(34567))
  assert.deepEqual(requests, [])
  await edit(7123456, 8, 81, 8123456)
  await edit(34567, 65432)
  await click(undo())
  assert.ok(input(8123456) && input(34567))
  await click(menu('주간실적보고'))
  assert.match(document.body.textContent, /7,123,456/)
  await click(undo())
  await click(menu('수동 입력 리스트'))
  assert.ok(input(7123456))
  assert.equal(undo().disabled, true)
  assert.deepEqual(requests, [])
  await edit(7123456, 9123456)
  const other = { ...weeklyReport, additionalContractCount: 88888, manualSaveVersion: 'other' }
  await store.writeDashboardState({ weeklyReport: other }, { expectedManualVersion: 'active' }, ['weeklyReport'])
  await click(undo())
  assert.deepEqual((await store.readDashboardState()).weeklyReport, other)
  assert.deepEqual(requests, [])
  await edit(7123456, 8123456)
  failSave = true
  await save()
  assert.equal(lastSaved, 503)
  assert.equal(undo().disabled, false)
  await click(undo())
  assert.ok(input(7123456))
  failSave = false
  await edit(7123456, 9123456)
  await save()
  assert.equal(lastSaved, 200)
  assert.equal(undo().disabled, true)
  await ctrlZ()
  assert.ok(input(9123456))
  await edit(9123456, 2222222)
  await click(undo())
  assert.ok(input(9123456) && input(88888))
  assert.equal(undo().disabled, true)
  assert.deepEqual(requests, ['POST', 'POST'])
  await render('weekly-report')
  assert.equal(undo().disabled, true)
  assert.match(document.body.textContent, /9,123,456/)
  await t.test('only saved business sales appear below terminal results and in print', async () => {
    const salesTable = () => document.querySelector('.weekly-report-print table[aria-label="신사업 매출"]')
    assert.match(salesTable().textContent, /등록된 신사업 매출이 없습니다/)
    await click(menu('수동 입력 리스트'))
    const salesInput = document.querySelector('select[aria-label="신사업 매출 1행 납부 구분"]')
    const table = salesInput.closest('table')
    const fill = async (placeholder, value) => {
      const cell = table.querySelector('input[placeholder="' + placeholder + '"]')
      await typeInto(cell, value)
      await React.act(() => cell.blur())
    }
    await fill('회사', '테스트회사')
    await fill('ID', 'TEST-01')
    await fill('내용', '데이터 공급')
    await fill('비고', '매월 청구')
    await React.act(() => {
      salesInput.value = 'monthly'
      salesInput.dispatchEvent(new window.Event('change', { bubbles: true }))
    })
    await fill('월 금액', '125000')
    assert.equal(table.querySelector('[aria-label="신사업 매출 1행 매출 반영액"]').textContent, '1,500,000원')
    await click(menu('주간실적보고'))
    assert.doesNotMatch(salesTable().textContent, /테스트회사/)
    await click(menu('수동 입력 리스트'))
    await save()
    assert.equal(lastSaved, 200)
    await click(menu('주간실적보고'))
    const check = () => {
      const report = salesTable()
      const section = report.closest('section')
      assert.ok(section.previousElementSibling.querySelector('.print-combined-summary-table'))
      assert.ok(section.nextElementSibling.querySelector('.print-goal-table'))
      assert.match(section.querySelector('h2').textContent, /신사업 매출 1건/)
      assert.equal(section.querySelector('strong').textContent, '1,500,000원')
      assert.deepEqual([...report.tBodies[0].rows[0].cells].map(cell => cell.textContent), [
        '테스트회사TEST-01', '데이터 공급', '월납', '125,000원', '1,500,000원', '매월 청구',
      ])
    }
    check()
    await render('weekly-report', true)
    check()
    await render('weekly-report', true, 2026)
    assert.equal(salesTable(), null)
  })
  await render('manual-input', true)
  assert.equal(undo().disabled, true)
  assert.equal(await ctrlZ(), false)
})
