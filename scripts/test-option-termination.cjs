const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const test = require('node:test')
const ts = require('typescript')
const code = ts.transpileModule(fs.readFileSync(require('node:path').join(__dirname, '../lib/option-termination.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText
const moduleObject = { exports: {} }
vm.runInNewContext(code, { exports: moduleObject.exports, module: moduleObject })
const { filterConfirmedOptions, buildOptionLabels } = moduleObject.exports

test('M365 counts active paid IDs only and rejects duplicate entries', async () => {
  let db = { categories: [], optionRecords: [] }
  let termination = state()
  const mocks = {
    'next/server': { NextResponse: { json: (body, init) => ({ ...body, http: init?.status ?? 200 }) } },
    '@/lib/auth/server': { requireAnyApiPermission: () => ({ ok: true }), requireApiPermission: () => ({ ok: true }) },
    '@/lib/shared-db-store': {
      readOptionsMock: () => structuredClone(db),
      readOptionDashboardSnapshot: () => ({ mock: structuredClone(db), termination }),
      writeOptionsMock: value => { db = structuredClone(value) },
      readDashboardStateSlices: () => ({ termination }),
    },
    '@/lib/option-termination': moduleObject.exports,
    '@/data/options-dashboard.mock.json': { optionRecords: [] },
    '@/data/lme-free-options.seed.json': [],
    'fs/promises': {},
    path: require('node:path'),
  }
  const route = {}
  const source = fs.readFileSync(require('node:path').join(__dirname, '../app/api/options/route.ts'), 'utf8')
  vm.runInNewContext(ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText, { exports: route, require: key => mocks[key], process: { cwd: () => '.', env: {} }, URL, console })
  const count = async () => {
    const result = await route.GET({ url: 'https://example.test/api/options?category=M365' })
    assert.equal(result.http, 200, result.error)
    return result.cards.find(card => card.category_code === 'M365').count_value
  }
  const save = (record_id, id_kind, user_id, is_active = 1) => route.POST({
    json: () => ({ action: 'upsert', record: { record_id, id_kind, user_id, is_active, category_code: 'M365', company_name: 'Test' } }),
  })
  assert.equal(await count(), 0)
  for (const row of [['1','contract','E160279'], ['2','trial','E160280'], ['3','free','E160281'], ['4','contract','E160282',0]]) {
    const result = await save(...row)
    assert.equal(result.http, 200, result.error)
  }
  assert.equal((await save('5','contract','e160279')).http, 409)
  assert.equal(await count(), 1)
  const readOnly = async () => route.GET({ url: 'https://example.test/api/options?readOnly=1&view=options' })
  const before = structuredClone(db)
  const all = await readOnly()
  assert.equal(all.http, 200)
  assert.equal(all.cards.find(card => card.category_code === 'M365').count_value, 1)
  assert.equal(all.records.filter(row => row.category_code === 'M365').length, 3)
  assert.deepEqual(db, before)
  termination = state([{ customerId: 'E160279' }])
  assert.equal((await readOnly()).cards.find(card => card.category_code === 'M365').count_value, 0)
  assert.equal(await count(), 0)
})
const clean = (value) => JSON.parse(JSON.stringify(value))
const bond = { user_id: 'E160279', company_name: 'Example', category_code: 'BOND', is_active: 1 }
const state = (confirmedItems = []) => ({ currentSheetId: 'current', sheets: [{ id: 'current', items: [{ customerId: 'E160279', selected: true }], confirmedItems }] })

test('pending termination does not remove options; confirmation removes only matching ID', () => {
  const records = [bond, { ...bond, user_id: 'E160280' }]
  assert.equal(filterConfirmedOptions(records, state()).length, 2)
  assert.deepEqual(clean(filterConfirmedOptions(records, state([{ customerId: ' e160279 ' }]))), [records[1]])
  assert.equal(filterConfirmedOptions(records, state()).length, 2)
  assert.equal(records.length, 2)
})

test('grouped option keeps remaining users without mutating original records', () => {
  const row = { ...bond, user_id: 'E160279, E160280', apply_ids: 'E160279 E160280', apply_count: '2' }
  const [remaining] = filterConfirmedOptions([row], state([{ customerId: 'E160279' }]))
  assert.equal(remaining.user_id, 'E160280')
  assert.equal(remaining.apply_count, '1')
  assert.equal(row.apply_count, '2')
})

test('new option requests after termination remain visible', () => {
  const result = filterConfirmedOptions([{ ...bond, request_date: '2026-09-10' }], state([{ customerId: 'E160279', terminationDate: '2026.09.09' }]))
  assert.equal(result.length, 1)
})

test('labels are deduplicated and match IDs, not company names', () => {
  const labels = buildOptionLabels([bond, bond, { ...bond, category_code: 'LME' }], { BOND: 'Bond', LME: 'LME' })
  assert.deepEqual(clean(labels.E160279), ['Bond', 'LME'])
  assert.equal(labels.E160280, undefined)
})

test('older archived sheet does not override restored current sheet', () => {
  const termination = state()
  termination.sheets.push({ id: 'old', confirmedItems: [{ customerId: 'E160279' }] })
  assert.equal(filterConfirmedOptions([bond], termination).length, 1)
})

test('confirmed list includes inactive option history without changing active labels', () => {
  const records = [bond, { ...bond, category_code: 'LME', is_active: 0 }, { ...bond, category_code: 'API', is_active: 0 }]
  const names = { BOND: 'Bond', LME: 'LME', API: 'API' }
  assert.deepEqual(clean(buildOptionLabels(records, names).E160279), ['Bond'])
  assert.deepEqual(clean(buildOptionLabels(records, names, true).E160279), ['Bond', 'LME'])
  assert.equal(buildOptionLabels(records, names, true).E160280, undefined)
})
