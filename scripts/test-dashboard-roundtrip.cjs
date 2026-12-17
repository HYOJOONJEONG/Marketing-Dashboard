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
