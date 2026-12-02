const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')
const Module = require('node:module')
const { JSDOM } = require('jsdom')
const dom = new JSDOM('<main id="page"><div id="root"></div></main>', { url: 'https://example.test/?view=type-analysis&reportYear=2027' })
for (const key of ['window', 'document', 'HTMLElement', 'Element', 'MutationObserver']) global[key] = dom.window[key]
global.IS_REACT_ACT_ENVIRONMENT = true
const React = require('react')
const { createRoot } = require('react-dom/client')
let shell
const load = Module._load
Module._load = function (request, ...args) {
  if (request === '@/components/dashboard-shell') return { DashboardShell: (props) => { shell = props; return React.createElement('p', null, `year:${props.initialData.annual.selectedYear}`) } }
  return load.call(this, request, ...args)
}
require.extensions['.tsx'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText, filename)
const { DashboardWorkspace } = require('../components/auth/dashboard-workspace.tsx')
const { ReportReadonlyBoundary } = require('../components/report-readonly-boundary.tsx')
const calls = []
const alerts = []
window.alert = (message) => alerts.push(message)
let fail = false
global.fetch = async (url, options) => {
  assert.equal(options.cache, 'no-store')
  calls.push(url)
  if (fail) return { ok: false, json: async () => ({ error: 'test failure' }) }
  const year = Number(new URL(url, window.location.href).searchParams.get('year'))
  return { ok: true, json: async () => ({ data: { annual: { activeYear: 2027, selectedYear: year, years: ['2026', '2027'], closedAt: year === 2026 ? '2026-12-31T00:00:00Z' : null }, weeklyReport: { marker: calls.length } } }) }
}
async function run() {
  const page = document.getElementById('page')
  const root = createRoot(document.getElementById('root'))
  await React.act(async () => root.render(React.createElement(DashboardWorkspace, { initialData: { annual: { selectedYear: 2027, activeYear: 2027 }, collection: { marker: 'keep-operational-data' } }, initialView: 'type-analysis', currentUser: {}, permissions: {}, directoryUsers: [] })))
  await React.act(async () => shell.onReportYearChange(2026))
  assert.equal(shell.initialData.annual.selectedYear, 2026)
  assert.equal(new URL(window.location.href).searchParams.get('reportYear'), '2026')
  await React.act(async () => shell.onReportYearChange(2027))
  assert.equal(shell.initialData.annual.selectedYear, 2027)
  await React.act(async () => shell.onReportYearChange(2026))
  assert.equal(calls.length, 2, 'Closed report must be reused without another network read')
  assert.equal(shell.initialData.collection.marker, 'keep-operational-data')
  assert.equal(document.getElementById('page'), page, 'Year selection must keep the page in place')
  fail = true
  await React.act(async () => shell.onReportYearChange(2027))
  assert.equal(shell.initialData.annual.selectedYear, 2026)
  assert.equal(new URL(window.location.href).searchParams.get('reportYear'), '2026')
  assert.equal(alerts[0], 'test failure')
  assert.equal(document.querySelector('fieldset').disabled, false)
  await React.act(async () => root.render(React.createElement(ReportReadonlyBoundary, { readOnly: true }, React.createElement('input'), React.createElement('button', null, '저장'), React.createElement('button', null, '요약'))))
  const boundary = document.querySelector('#root > div')
  let wholeScans = 0
  const query = boundary.querySelectorAll.bind(boundary)
  boundary.querySelectorAll = (...args) => { wholeScans++; return query(...args) }
  const input = document.querySelector('input')
  assert(input.disabled)
  await React.act(async () => { input.disabled = false; await new Promise((resolve) => setTimeout(resolve, 0)) })
  assert(input.disabled)
  assert.equal(wholeScans, 0, 'Disabled attribute updates must not rescan the report')
  assert(document.querySelector('button').disabled)
  assert.equal([...document.querySelectorAll('button')].find((button) => button.textContent === '요약').disabled, false)
  await React.act(async () => root.unmount())
  console.log('PASS: in-place year switching, immutable archive cache, live fetch, failure preservation, operational data preservation, incremental readonly controls')
}
run().catch((error) => { console.error(error); process.exitCode = 1 })
