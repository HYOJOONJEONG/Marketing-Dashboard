const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const crypto = require('node:crypto')
const { execFileSync } = require('node:child_process')
const Module = require('node:module')
const ts = require('typescript')

const root = path.resolve(__dirname, '..')
const checking = process.argv[2] === '--verify'
const temporary = checking ? process.argv[3] : fs.mkdtempSync(path.join(os.tmpdir(), 'infobiz-annual-close-local-'))
for (const key of ['CENTRAL_DB_API_URL', 'KV_REST_API_URL', 'UPSTASH_REDIS_REST_URL', 'REDIS_URL']) process.env[key] = ''
Object.assign(process.env, {
  NODE_ENV: 'test', VERCEL: '0', SHARED_DB_PATH: path.join(temporary, 'store.json'),
  SHARED_DB_READ_ONLY: '0', SHARED_DB_REQUIRE_CENTRAL: '0', SHARED_DB_ALLOW_SEED: '0',
  SHARED_DB_ALLOW_REMOTE_WRITE_FROM_LOCAL: '0', ANNUAL_CLOSE_PASSWORD: 'infomax4953',
})
// A mistaken remote configuration must fail, never contact an operational service.
const blockNetwork = () => { throw new Error('External network is forbidden in this local test') }
global.fetch = blockNetwork
require('node:net').connect = blockNetwork
require('node:net').createConnection = blockNetwork
require('node:tls').connect = blockNetwork

let authorized = true
const audit = []
const permission = async () => authorized
  ? { ok: true, context: { user: { id: 'local-test', name: 'Local Test', role: 'admin' }, permissionIndex: {}, sessionId: 'local-test' } }
  : { ok: false, response: new Response(null, { status: 403 }) }
const originalLoad = Module._load
Module._load = function (request, ...args) {
  if (request === 'server-only') return {}
  if (request === '@/lib/auth/server') return { requireApiPermission: permission, requireAnyApiPermission: permission, getRequestIp: () => '127.0.0.1' }
  if (request === '@/lib/auth/store') return { updateAuthState: async (update) => update({}), appendActivityLog: (_state, row) => audit.push(row) }
  return originalLoad.call(this, request, ...args)
}
const originalResolve = Module._resolveFilename
Module._resolveFilename = function (request, ...args) {
  return originalResolve.call(this, request.startsWith('@/') ? path.join(root, request.slice(2)) : request, ...args)
}
require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText, filename)

const store = require('../lib/shared-db-store.ts')
const { annualReportSnapshot, selectAnnualReport } = require('../lib/annual-report-server.ts')
const annual = require('../app/api/annual-reports/route.ts')
const manual = require('../app/api/dashboard/manual-input/route.ts')
const annualView = require('../app/api/annual-reports/view/route.ts')
const hash = (value) => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex')
const readRaw = () => JSON.parse(fs.readFileSync(process.env.SHARED_DB_PATH, 'utf8')).kv_store
const request = (endpoint, body) => new Request(`http://localhost/${endpoint}`, { method: 'POST', headers: { origin: 'http://localhost', 'content-type': 'application/json' }, body: JSON.stringify(body) })
async function checkPersisted() {
  const expected = JSON.parse(fs.readFileSync(path.join(temporary, 'expected.json'), 'utf8'))
  const state = await store.readDashboardState()
  const old = await selectAnnualReport(state, 2026)
  assert(old.annual.closedAt)
  assert.equal(hash((await store.readAnnualReportsSnapshot()).book.years['2026'].data), expected.archiveHash)
  assert.equal(state.weeklyReport.reportingYear, 2027)
  assert.equal(state.weeklyReport.revenueRows[0].months[0], 12.34)
  assert.deepEqual(state.weeklyReport.additionalSales.map(row => row.billingType), ['one-time', 'annual', 'monthly', 'multi-year'])
  assert.equal(state.weeklyReport.additionalSales[3].prepaidYears, '3')
  assert.equal(state.weeklyReport.additionalSales[3].paymentYear, '2027')
  assert.equal(state.weeklyReport.goalRows[11].targetContracts, expected.opening + 120)
  assert(state.typeAnalysis.newReplacement.records.some((row) => row.id === 'LOCAL-2027-NEW'))
  assert.equal(hash(state.contracts), expected.contractHash)
  assert.equal(hash(state.termination), expected.terminationHash)
  assert.equal(state.collection.integrated.find((row) => row.id === expected.contractId).status, '회수')
  assert.equal(state.collection.integrated.find((row) => row.id === expected.contractId).receiptDate, '2027-01-05')
  console.log('PASS: fresh process reloaded 2027 input, preserved 2026 final report and past contract receipt edit')
}
async function run() {
  if (checking) return checkPersisted()
  const protectedFiles = ['data/app-state.json', 'data/shared-kv-store.json'].map((name) => path.join(root, name))
  const protectedHashes = protectedFiles.map((file) => hash(fs.readFileSync(file, 'utf8')))
  const fixture = JSON.parse(fs.readFileSync(protectedFiles[0], 'utf8'))
  fixture.ui ||= {}
  fixture.typeAnalysis ||= JSON.parse(fs.readFileSync(path.join(root, 'data/type-analysis-source.json'), 'utf8'))
  assert(fixture.collection.integrated.some((row) => Number(row.year) === 2026), 'Need an existing past-year contract')
  const keys = ['ui', 'currentYear', 'years', 'availableYears', 'weeklyReport', 'typeAnalysis', 'contracts', 'termination', 'collection']
  await store.writeDashboardState(fixture, {}, keys)
  const initial = await store.readDashboardState()
  const expectedArchive = annualReportSnapshot(initial, 2026)
  const original = readRaw()
  const close = { action: 'close', year: 2026, revision: 0, password: 'infomax4953' }
  authorized = false
  assert.equal((await annual.POST(request('api/annual-reports', close))).status, 403)
  authorized = true
  assert.equal((await annual.POST(request('api/annual-reports', { ...close, password: 'wrong-password' }))).status, 403)
  assert.deepEqual(readRaw(), original, 'Rejected requests must not change anything')

  const result = await annual.POST(request('api/annual-reports', close))
  assert.equal(result.status, 200, await result.clone().text())
  assert.equal((await result.json()).activeYear, 2027)
  for (const [key, value] of Object.entries(original)) assert.deepEqual(readRaw()[key], value, `Original DB entry changed: ${key}`)
  let current = await store.readDashboardState()
  let snapshot = await store.readAnnualReportsSnapshot()
  assert.equal(hash(snapshot.book.years['2026'].data), hash(expectedArchive))
  assert(current.weeklyReport.revenueRows.every((row) => row.months.every((value) => value === 0)))
  assert.equal(current.typeAnalysis.newReplacement.records.length, 0)
  assert.deepEqual(current.contracts, initial.contracts)
  assert.deepEqual(current.termination, initial.termination)
  assert.deepEqual(current.collection, initial.collection)
  console.log('PASS: actual close handler archived 2026 unchanged and opened empty 2027; operational lists unchanged')
  const beforeViewHash = hash(readRaw())
  const archivedResponse = await annualView.GET(new Request('http://localhost/api/annual-reports/view?year=2026'))
  assert.equal(archivedResponse.status, 200)
  const archiveText = await archivedResponse.text()
  const archiveView = JSON.parse(archiveText).data
  assert.equal(archiveView.annual.selectedYear, 2026)
  assert(archiveView.annual.closedAt)
  assert.deepEqual(archiveView.weeklyReport, expectedArchive.weeklyReport)
  assert(!Object.hasOwn(archiveView, 'collection'))
  assert(!Object.hasOwn(archiveView, 'dailyReport'))
  assert(!archiveText.includes('closePassword'))
  const liveResponse = await annualView.GET(new Request('http://localhost/api/annual-reports/view?year=2027'))
  assert.equal(liveResponse.status, 200)
  assert.equal((await liveResponse.json()).data.weeklyReport.reportingYear, 2027)
  assert.equal(hash(readRaw()), beforeViewHash, 'Year reads must never write')
  console.log(`PASS: read-only year endpoint; archived response ${Buffer.byteLength(archiveText)} bytes vs full dashboard ${Buffer.byteLength(JSON.stringify(initial))} bytes`)

  const closedStateHash = hash(readRaw())
  assert.equal((await manual.POST(request('api/dashboard/manual-input', { reportYear: 2026, weeklyReport: { revenueUnitPrice: 1 } }))).status, 409)
  assert.equal((await annual.POST(request('api/annual-reports', close))).status, 409)
  assert.equal(hash(readRaw()), closedStateHash, 'Closed-year writes must not change data')

  const opening = current.weeklyReport.openingContracts
  const targetResult = await annual.POST(request('api/annual-reports', { action: 'targets', year: 2027, revision: snapshot.book.revision, opening, targets: Array(12).fill(10) }))
  assert.equal(targetResult.status, 200, await targetResult.clone().text())
  current = await store.readDashboardState()
  const revenueRows = structuredClone(current.weeklyReport.revenueRows)
  revenueRows[0].months[0] = 12.34
  const additionalSales = [{ idCode: 'ONCE', amount: '10000', billingType: 'one-time' }, { idCode: 'ANNUAL', amount: '240000', billingType: 'annual' }, { idCode: 'MONTHLY', amount: '10000', billingType: 'monthly' }, { idCode: 'PREPAID', amount: '3000000', billingType: 'multi-year', prepaidYears: '3', paymentYear: '2027' }]
  const manualResult = await manual.POST(request('api/dashboard/manual-input', { reportYear: 2027, weeklyReport: { revenueRows, additionalSales, manualLastSavedAt: new Date().toISOString(), manualSaveVersion: 'local-2027-save' } }))
  assert.equal(manualResult.status, 200, await manualResult.clone().text())
  current = await store.readDashboardState()
  const analysis = structuredClone(current.typeAnalysis)
  analysis.newReplacement.records.push({ id: 'LOCAL-2027-NEW', idCode: 'LOCAL-2027-NEW', companyName: 'Local test', reflectedDate: '2027-01-05' })
  await store.writeDashboardState({ typeAnalysis: analysis }, {}, ['typeAnalysis'])
  const collection = structuredClone(current.collection)
  const contract = collection.integrated.find((row) => Number(row.year) === 2026)
  contract.status = '회수'
  contract.receiptDate = '2027-01-05'
  await store.writeDashboardState({ collection }, {}, ['collection'])
  fs.writeFileSync(path.join(temporary, 'expected.json'), JSON.stringify({ archiveHash: hash(expectedArchive), opening, contractId: contract.id, contractHash: hash(initial.contracts), terminationHash: hash(initial.termination) }))
  execFileSync(process.execPath, [__filename, '--verify', temporary], { cwd: root, stdio: 'inherit' })
  const before2028 = await store.readDashboardState()
  const final2027 = annualReportSnapshot(before2028, 2027)
  const latestBook = await store.readAnnualReportsSnapshot()
  const close2027 = await annual.POST(request('api/annual-reports', { action: 'close', year: 2027, revision: latestBook.book.revision, password: 'infomax4953' }))
  assert.equal(close2027.status, 200, await close2027.clone().text())
  assert.equal((await close2027.json()).activeYear, 2028)
  const after2028 = await store.readDashboardState()
  const finalBook = (await store.readAnnualReportsSnapshot()).book
  assert.equal(hash(finalBook.years['2026'].data), hash(expectedArchive))
  assert.equal(hash(finalBook.years['2027'].data), hash(final2027))
  assert.equal(after2028.weeklyReport.reportingYear, 2028)
  assert.deepEqual(after2028.weeklyReport.additionalSales.map(row => row.idCode), ['ANNUAL', 'MONTHLY', 'PREPAID'])
  assert(after2028.weeklyReport.subtitleTwo.includes((after2028.weeklyReport.openingContracts * after2028.weeklyReport.revenueUnitPrice + 360000).toLocaleString('ko-KR')))
  assert(after2028.weeklyReport.revenueRows.every((row) => row.months.every((value) => value === 0)))
  assert.equal(after2028.typeAnalysis.newReplacement.records.length, 0)
  assert.equal(after2028.typeAnalysis.year, 2028)
  assert.equal(after2028.typeAnalysis.baseDate, '2028-01-01')
  assert.deepEqual(after2028.collection, before2028.collection)
  assert.deepEqual(after2028.contracts, before2028.contracts)
  assert.deepEqual(after2028.termination, before2028.termination)
  console.log('PASS: 2027 close opened 2028; 2026 and 2027 finals and operational records all preserved')
  protectedFiles.forEach((file, index) => assert.equal(hash(fs.readFileSync(file, 'utf8')), protectedHashes[index], `Workspace data changed: ${file}`))
  console.log('PASS: original workspace data files unchanged; all external network calls blocked')
  console.log('Local test evidence:', temporary)
}
run().catch((error) => { console.error(error); process.exitCode = 1 })
