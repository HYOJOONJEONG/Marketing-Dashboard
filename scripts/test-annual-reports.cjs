const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const Module = require('node:module')
const load = Module._load
Module._load = function (request, ...rest) { return request === 'server-only' ? {} : load.call(this, request, ...rest) }
const ts = require('typescript')

const root = path.resolve(__dirname, '..')
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'infobiz-annual-test-'))
for (const key of ['CENTRAL_DB_API_URL', 'KV_REST_API_URL', 'UPSTASH_REDIS_REST_URL', 'REDIS_URL']) process.env[key] = ''
process.env.SHARED_DB_PATH = path.join(temporary, 'store.json')
process.env.SHARED_DB_READ_ONLY = '0'
process.env.SHARED_DB_REQUIRE_CENTRAL = '0'
process.env.NODE_ENV = 'test'
const resolve = Module._resolveFilename
Module._resolveFilename = function (request, ...rest) {
  return resolve.call(this, request.startsWith('@/') ? path.join(root, request.slice(2)) : request, ...rest)
}
require.extensions['.ts'] = function (module, filename) {
  module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText, filename)
}
const store = require('../lib/shared-db-store.ts')
const { createNextReportYear, applyAnnualTargets } = require('../lib/annual-report.ts')
const { selectAnnualReport } = require('../lib/annual-report-server.ts')

async function run() {
  const previous = { ui: {}, currentYear: 2026, contracts: [{ id: 'keep' }], termination: { sheets: [] }, weeklyReport: { reportingYear: 2026, revenueUnitPrice: 6160000, manualSummary: { totalContracts: 6358, cumulativeNetUnits: 254 }, revenueRows: [{ key: 'sales', months: [12] }] }, typeAnalysis: { reportingYear: 2026, newReplacement: { records: [{ id: 'old' }], workSummary: [{ value: 20 }] }, areaNetGrowth: {} } }
  await store.writeDashboardState(previous, {}, ['weeklyReport', 'typeAnalysis', 'contracts', 'ui'])
  const legacy = JSON.parse(fs.readFileSync(process.env.SHARED_DB_PATH, 'utf8'))
  legacy.kv_store.dashboard_state = { value: JSON.stringify(previous), updated_at: new Date().toISOString() }
  delete legacy.kv_store.dashboard_contracts
  fs.writeFileSync(process.env.SHARED_DB_PATH, JSON.stringify(legacy))
  const mixed = await store.readDashboardStateSlices(['contracts', 'weeklyReport'], undefined, true)
  assert.deepEqual(mixed.contracts, previous.contracts)
  assert.deepEqual(mixed.weeklyReport, previous.weeklyReport)
  const next = createNextReportYear(previous, 2027)
  assert.equal(previous.weeklyReport.manualSummary.cumulativeNetUnits, 254)
  assert.equal(next.weeklyReport.manualSummary.totalContracts, 6358)
  assert.equal(next.weeklyReport.manualSummary.cumulativeNetUnits, 0)
  assert.equal(next.weeklyReport.revenueUnitPrice, 6160000)
  assert.equal(next.weeklyReport.revenueRows[0].months.length, 12)
  assert(next.weeklyReport.revenueRows[0].months.every((value) => value === 0))
  assert.equal(next.typeAnalysis.newReplacement.records.length, 0)
  const target = applyAnnualTargets(next, 6358, Array(12).fill(10))
  assert.equal(target.weeklyReport.goalRows[11].targetContracts, 6478)
  assert.equal(target.weeklyReport.goalRows[0].quarterNetTarget, 30)
  assert.throws(() => applyAnnualTargets(next, -1, Array(12).fill(10)))
  assert.throws(() => applyAnnualTargets(next, 6358, [1]))
  const first = await store.readAnnualReportsSnapshot(true)
  // An intervening save must stop the first archive from capturing stale values.
  await store.writeDashboardState({ weeklyReport: { ...previous.weeklyReport, changed: true } }, {}, ['weeklyReport'])
  const book = { activeYear: 2027, revision: 1, years: { '2026': { closedAt: new Date().toISOString(), data: previous }, '2027': { data: next } } }
  await assert.rejects(store.compareAndSetAnnualReports(first.raw, book, first.guards))
  const latest = await store.readAnnualReportsSnapshot(true)
  const originalEntries = JSON.parse(fs.readFileSync(process.env.SHARED_DB_PATH, 'utf8')).kv_store
  await store.compareAndSetAnnualReports(latest.raw, book, latest.guards)
  const afterCloseEntries = JSON.parse(fs.readFileSync(process.env.SHARED_DB_PATH, 'utf8')).kv_store
  for (const [key, value] of Object.entries(originalEntries)) assert.deepEqual(afterCloseEntries[key], value, `Existing DB entry changed: ${key}`)
  const active = await store.readDashboardState()
  assert.equal(active.weeklyReport.reportingYear, 2027)
  assert.equal(active.ui.reportingYear, 2027)
  assert.equal(active.contracts[0].id, 'keep')
  const activePage = await selectAnnualReport(active, undefined)
  assert.equal(activePage.annual.selectedYear, 2027)
  assert.equal(activePage.ui.reportingYear, 2027)
  assert.deepEqual(activePage.contracts, active.contracts)
  const archivedPage = await selectAnnualReport(active, '2026')
  assert.equal(archivedPage.annual.selectedYear, 2026)
  assert(archivedPage.annual.closedAt)
  assert.equal(archivedPage.weeklyReport.manualSummary.cumulativeNetUnits, 254)
  assert.deepEqual(archivedPage.annual.years, ['2026', '2027'])
  await assert.rejects(selectAnnualReport(active, '2028'))
  const slice = await store.readDashboardStateSlices(['weeklyReport', 'ui'])
  assert.equal(slice.weeklyReport.manualSummary.totalContracts, 6358)
  await assert.rejects(store.writeDashboardState({ weeklyReport: previous.weeklyReport }, {}, ['weeklyReport']))
  const stale = await store.readAnnualReportsSnapshot()
  await store.writeDashboardState({ weeklyReport: { ...next.weeklyReport, manualSaveVersion: 'first', revenueUnitPrice: 7000000 } }, { expectedManualVersion: '' }, ['weeklyReport'])
  await assert.rejects(store.writeDashboardState({ weeklyReport: { ...next.weeklyReport, manualSaveVersion: 'stale' } }, { expectedManualVersion: '' }, ['weeklyReport']), /다른 사용자/)
  await assert.rejects(store.compareAndSetAnnualReports(stale.raw, stale.book))
  const saved = await store.readDashboardState()
  assert.equal(saved.weeklyReport.revenueUnitPrice, 7000000)
  const archived = (await store.readAnnualReportsSnapshot()).book.years['2026'].data
  assert.deepEqual(archived, previous)
  // Contract documents are operational records, not closed report snapshots.
  const collection = { integrated: [{ id: 'old-contract', year: 2026, status: '회수', receiptDate: '2027-01-05' }] }
  await store.writeDashboardState({ collection }, {}, ['collection'])
  assert.deepEqual((await store.readDashboardState()).collection, collection)
  assert.deepEqual((await store.readAnnualReportsSnapshot()).book.years['2026'].data, previous)
  console.log('PASS: rollover, zero initialization, carry-forward, targets, stale archive, active overlay, closed-year rejection, CAS conflict, archive preservation')
  console.log('Test store:', temporary)
}
run().catch((error) => { console.error(error); process.exitCode = 1 })
