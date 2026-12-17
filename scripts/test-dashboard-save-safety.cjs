const assert = require('node:assert/strict')
const { test } = require('node:test')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const ts = require('typescript')
const vm = require('node:vm')

const source = readFileSync(join(__dirname, '../components/dashboard-shell.tsx'), 'utf8')
const file = ts.createSourceFile('shell.tsx', source, ts.ScriptTarget.Latest, true)
const functions = new Map()
function collect(node) {
  if (ts.isFunctionDeclaration(node) && node.name) functions.set(node.name.text, node.getText(file))
  ts.forEachChild(node, collect)
}
collect(file)
function shell(names, mocks) {
  const code = names.map(name => {
    assert.ok(functions.has(name), name)
    return functions.get(name)
  }).join('\n')
  const { outputText } = ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ES2022 } })
  return vm.runInNewContext(outputText + '\n({' + names.join(',') + '})', {
    window: { setTimeout, clearTimeout }, AbortSignal, AbortController, initialData: { annual: { selectedYear: 2027 } },
    ...mocks,
  })
}

test('additional sales beyond 200 and paid option totals survive a large manual save', async () => {
  let sent
  const api = shell(['compactAdditionalSalesForSave', 'normalizeAdditionalSalesRows', 'sendManualInputUpdate'], {
    sanitizeCellValue: (v, fallback) => v ?? fallback,
    normalizeAdditionalSaleAmount: String, normalizeAdditionalSaleBilling: String,
    fetch: async (_, options) => {
      sent = JSON.parse(options.body)
      return Response.json({ ok: true })
    },
  })
  const rows = Array.from({ length: 250 }, (_, i) => ({ idCode: 'C' + i, amount: i, note: 'x'.repeat(1000) }))
  const columns = [{ title: 'M365', total: '18건' }]
  const weeklyReport = { additionalSales: api.compactAdditionalSalesForSave(rows), paidOptionInfoColumns: columns }
  await api.sendManualInputUpdate(JSON.stringify({ weeklyReport, paidOptionSourceColumns: columns, baseVersion: 'v1' }))
  assert.equal(sent.reportYear, 2027)
  assert.equal(sent.baseVersion, 'v1')
  assert.deepEqual(sent.weeklyReport.additionalSales.map(row => row.idCode), rows.map(row => row.idCode))
  assert.deepEqual(sent.weeklyReport.paidOptionInfoColumns, columns)
  assert.deepEqual(sent.paidOptionSourceColumns, columns)
})

test('413 never retries a partial payload; a 200 without a receipt is not success', async () => {
  for (const method of ['sendDashboardUpdate', 'sendManualInputUpdate']) {
    for (const status of [413, 200]) {
      let attempts = 0
      const api = shell([method], { fetch: async () => { attempts++; return new Response('not JSON', { status }) } })
      await assert.rejects(api[method](JSON.stringify({ sourceViews: ['manual-input'], data: { weeklyReport: {} } })))
      assert.equal(attempts, 1)
    }
  }
})

test('a different save version with the same timestamp is not a receipt', () => {
  const { manualPersistMatches } = shell(['manualPersistMatches'])
  const report = { manualLastSavedAt: '2026-12-17', manualSaveVersion: 'v1' }
  assert.equal(manualPersistMatches(report, { ...report, manualSaveVersion: 'v2' }), false)
  assert.equal(manualPersistMatches(report, report), true)
})

test('edits during a delayed manual read stay dirty and a double click cannot submit twice', async () => {
  let work, status, reads = 0
  const manualSaveRequestIdRef = { current: 0 }, manualSaveInFlightRef = { current: false }
  const manualPreviewDraftRef = { current: { title: 'first', additionalContractCount: 0 } }, manualDraftRef = { current: {} }
  const dirtyViewsRef = { current: {} }
  const posts = []
  const pendingDataRef = { current: { contracts: [], ui: {} } }
  const identity = value => value
  const api = shell(['runManualUpdate', 'updateManualLiveDraft', 'markManualInputDirty', 'markViewsDirty'], {
    manualSaveRequestIdRef, manualSaveInFlightRef, manualPreviewDraftRef, manualDraftRef, dirtyViewsRef,
    pendingDataRef, manualBaseDraftRef: { current: {} }, manualQueuedSaveRef: { current: null },
    paidOptionSourceColumns: [], buildManualDraftFromWeekly: identity,
    mergeManualDraftForSave: (_, __, draft) => draft, buildRevenueRowsWithComputedTotal: identity,
    applyWeeklyAutoSummary: identity, buildRevenueDisplaySet: identity, currentYear: 2027,
    weeklyNetAutoCount: 0, buildTerminationOverviewRowsWithComputedTotals: identity,
    buildGoalRows: identity, normalizeAdditionalSalesRows: identity, cloneData: structuredClone,
    toNumber: Number, currentUser: { name: 'Test' }, crypto: require('node:crypto'),
    buildManualSaveSnapshot: identity, manualValueChanged: () => false, buildManualWeeklySavePatch: identity,
    manualPersistMatches: (expected, actual) => expected.manualSaveVersion === actual.manualSaveVersion,
    queueManualInputUpdate: async body => {
      const payload = JSON.parse(body)
      posts.push(payload)
      return { ok: true, data: payload }
    },
    setData() {},
    startTransition: fn => { work = fn() }, setManualSaveStatus: value => { status = value.phase },
    setDirtyViews() {}, setManualDraft() {}, setManualPreviewDraft() {},
    fetchNoStoreWithTimeout: async () => { reads++; return Response.json({ weeklyReport: {} }) },
  })
  api.runManualUpdate()
  api.runManualUpdate()
  api.updateManualLiveDraft(prev => ({ ...prev, additionalContractCount: 1234 }))
  await work
  assert.equal(reads, 1)
  assert.equal(posts.length, 1)
  assert.equal(posts[0].weeklyReport.additionalContractCount, 0)
  assert.equal(manualSaveInFlightRef.current, false)
  assert.equal(dirtyViewsRef.current['manual-input'], true)
  assert.equal(status, 'dirty')
  assert.equal(manualDraftRef.current, manualPreviewDraftRef.current)
  assert.equal(manualDraftRef.current.additionalContractCount, 1234)
  assert.equal(manualDraftRef.current.title, 'first')
  api.runManualUpdate()
  api.updateManualLiveDraft(prev => ({ ...prev, additionalContractCount: 2345 }))
  api.runManualUpdate()
  api.updateManualLiveDraft(prev => ({ ...prev, additionalContractCount: 3456 }))
  await work
  await work
  assert.deepEqual(posts.map(p => p.weeklyReport.additionalContractCount), [0, 1234, 2345])
  assert.equal(manualDraftRef.current.additionalContractCount, 3456)
  assert.equal(status, 'dirty')
  assert.equal(dirtyViewsRef.current['manual-input'], true)
})

test('timeout retries use the same registration ID for contracts and terminations', async () => {
  for (const key of ['contract', 'item']) {
    const requests = []
    const { sendRegistration } = shell(['sendRegistration'], {
      window: { setTimeout: fn => fn() },
      fetch: async (_, options) => {
        requests.push(options.body)
        if (requests.length === 1) throw new Error('timeout after save')
        return Response.json({ ok: true, [key]: { id: 'request-id' } })
      },
    })
    const row = await sendRegistration({ [key]: { id: 'request-id' } }, 'request-id', key)
    assert.equal(row.id, 'request-id')
    assert.equal(requests.length, 2)
    assert.equal(requests[0], requests[1])
  }
})
