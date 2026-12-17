const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
const root = path.resolve(__dirname, '..')
const api = {}
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(root, 'lib/dashboard-collaboration.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS },
}).outputText, { exports: api })

test('unsaved manual input does not block contract updates', () => {
  assert.equal(api.hasProtectedSlice(['contracts', 'currentYear', 'years', 'availableYears', 'ui'],
    ['weeklyReport', 'currentYear', 'years', 'availableYears', 'ui']), false)
})
test('shared contract slice is protected across different menus', () => {
  assert.equal(api.hasProtectedSlice(['contracts', 'ui'], ['contracts']), true)
})
test('contract change is detected even without menu timestamp change', () => {
  const current = { contracts: [{ id: 'one', includedInWeekly: false }], ui: {} }
  const latest = { contracts: [{ id: 'one', includedInWeekly: true }], ui: {} }
  assert.equal(api.dashboardSlicesDiffer(current, latest, ['contracts', 'ui']), true)
})
test('unchanged data avoids re-render and omitted slices are preserved', () => {
  assert.equal(api.dashboardSlicesDiffer({ contracts: [1], collection: [2] }, { contracts: [1] }, ['contracts', 'collection']), false)
})
test('explicit server removal is detected', () => {
  assert.equal(api.dashboardSlicesDiffer({ contracts: [1] }, { contracts: [] }, ['contracts']), true)
})
test('poller guards in-flight edits and reconnects; conditional reads remain authenticated', () => {
  const client = fs.readFileSync(path.join(root, 'components/dashboard-shell.tsx'), 'utf8')
  const server = fs.readFileSync(path.join(root, 'app/api/dashboard/route.ts'), 'utf8')
  assert.ok(client.includes('if (currentData !== baseData) return'))
  assert.ok(client.includes('etag && lastApplied === baseData'))
  assert.ok(client.includes('window.addEventListener("online", handleFocus)'))
  const get = server.slice(server.indexOf('export async function GET'))
  assert.ok(get.indexOf('resolveRequestSession()') < get.indexOf('url.searchParams.get("collaborative")'))
  assert.ok(get.includes('pickDashboardReturnData(state, keys, session, permissions)'))
})

test('conditional API returns 304, detects changes, filters contracts, and fails closed on DB errors', async () => {
  const output = {}
  let fail = false
  let signedIn = true
  let version = 1
  const mocks = {
    'next/server': { NextResponse: Response },
    '@/lib/auth/session': { resolveRequestSession: async () => signedIn ? { user: { id: 'one' }, state: {} } : null },
    '@/lib/auth/permissions': {
      buildPermissionIndex: () => ({}), hasPermission: () => true,
      filterContractsForUser: rows => rows.filter(row => row.owner === 'one'),
    },
    '@/lib/shared-db-store': { readDashboardStateSlices: async () => {
      if (fail) throw new Error('test outage')
      return { contracts: [{ id: version, owner: 'one' }, { id: 'hidden', owner: 'two' }], ui: {} }
    } },
  }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(root, 'app/api/dashboard/route.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true },
  }).outputText, {
    exports: output, require: name => mocks[name] || (name.startsWith('@/') ? {} : require(name)),
    process, URL, Response, console: { error() {} },
  })
  const url = 'https://test.invalid/api/dashboard?collaborative=1&keys=contracts,ui'
  const first = await output.GET(new Request(url))
  assert.equal(first.status, 200)
  assert.equal((await first.json()).contracts.length, 1)
  const request = () => new Request(url, { headers: { 'If-None-Match': first.headers.get('etag') } })
  assert.equal((await output.GET(request())).status, 304)
  version++
  assert.equal((await output.GET(request())).status, 200)
  fail = true
  assert.equal((await output.GET(request())).status, 503)
  signedIn = false
  assert.equal((await output.GET(request())).status, 401)
})

test('registration audit records the verified actor, contract and outcome for both lists', async () => {
  const output = {}
  const events = []
  const session = { user: { id: 'one', name: 'Operator' }, sessionId: 'test', state: {} }
  let stored = { contracts: [], ui: {} }
  let termination = { sheets: [{ id: 'sheet', items: [], releasedHoldItems: [{ id: 'past', customerId: 'E3' }] }] }
  let terminationWrites = 0
  let allowTerminationEdits = false
  let rejectTerminationWrite = false
  const mocks = {
    'next/server': { NextResponse: Response },
    '@/lib/auth/session': { resolveRequestSession: async () => session },
    '@/lib/auth/server': { requireApiPermission: async () => ({ ok: true, context: session }), getRequestIp: () => 'test' },
    '@/lib/auth/permissions': { buildPermissionIndex: () => ({}), hasPermission: (_, menu) => allowTerminationEdits || menu !== 'terminationManagement' },
    '@/lib/auth/store': { updateAuthState: async fn => fn({}), appendActivityLog: (_, event) => events.push(event) },
    '@/lib/shared-db-store': {
      readDashboardState: async () => ({ ...stored, termination }),
      readDashboardStateSlices: async () => stored, writeDashboardState: async next => { stored = next },
      readTerminationWriteSnapshot: async () => ({ raw: JSON.stringify(termination), data: termination }),
      writeTerminationDashboardState: async (expected, next) => {
        assert.equal(expected, JSON.stringify(termination))
        if (rejectTerminationWrite) return false
        if (++terminationWrites === 1) {
          termination.sheets[0].items.push({ id: 'another', customerId: 'E4' })
          return false
        }
        termination = next.termination
        return true
      },
    },
  }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(root, 'app/api/dashboard/route.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true },
  }).outputText, {
    exports: output, require: name => mocks[name] || (name.startsWith('@/') ? {} : require(name)),
    process, URL, Response, console,
  })
  const send = (method, body) => output[method](new Request('https://test.invalid/api/dashboard', { method, body: JSON.stringify(body) }))
  assert.equal((await send('POST', { action: 'addContract', contract: { id: 'new', idCode: 'E1', companyName: 'Example' } })).status, 200)
  assert.equal((await send('POST', { action: 'addContract', contract: { id: 'dup', idCode: 'E1', companyName: 'Example' } })).status, 409)
  assert.equal((await send('PUT', { partial: true, terminationRegistrationId: 'term', changedKeys: ['termination'], data: {
    termination: { sheets: [{ items: [{ id: 'term', customerId: 'E2', companyName: 'Example' }] }] },
  } })).status, 403)
  assert.deepEqual(events.map(event => [event.actorName, event.actionType, event.success, JSON.parse(event.afterValue).idCode]), [
    ['Operator', 'contract_create', true, 'E1'],
    ['Operator', 'contract_create', false, 'E1'],
    ['Operator', 'termination_create', false, 'E2'],
  ])
  const request = { action: 'addTermination', sheetId: 'sheet', termination: { id: 'new-term', customerId: 'E3', companyName: 'Example', terminationDate: '2026-12-01' } }
  const first = await send('POST', request)
  assert.equal(first.status, 200)
  assert.equal((await first.json()).item.id, 'new-term')
  assert.equal((await send('POST', request)).status, 200)
  assert.equal((await send('POST', { ...request, termination: { ...request.termination, id: 'duplicate' } })).status, 409)
  assert.equal(terminationWrites, 2)
  assert.deepEqual(Array.from(termination.sheets[0].items, row => row.id), ['new-term', 'another'])
  assert.equal(termination.sheets[0].releasedHoldItems[0].id, 'past')
  allowTerminationEdits = true
  const deletion = { partial: true, changedKeys: ['termination'], data: {
    termination: {
      ...termination,
      deletedItemIds: { 'new-term': '2026-12-02T00:00:00Z' },
      sheets: termination.sheets.map(sheet => ({ ...sheet, items: sheet.items.filter(row => row.id !== 'new-term') })),
    },
  } }
  rejectTerminationWrite = true
  const rejected = await send('PUT', deletion)
  assert.equal(rejected.status, 409, JSON.stringify(await rejected.json()))
  rejectTerminationWrite = false
  const removed = await send('PUT', deletion)
  assert.equal(removed.status, 200, JSON.stringify(await removed.json()))
  assert.equal((await send('PUT', deletion)).status, 200)
  assert.deepEqual(Array.from(termination.sheets[0].items, row => row.id), ['another'])
  const deleteEvents = events.filter(event => event.actionType === 'termination_delete')
  assert.deepEqual(deleteEvents.map(event => [event.actorName, event.success, JSON.parse(event.afterValue).idCode]), [
    ['Operator', false, 'E3'], ['Operator', true, 'E3'],
  ])
  assert.match(JSON.parse(deleteEvents[0].afterValue).reason, /다른 사용자/)
})
