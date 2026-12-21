const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
const api = {}
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../lib/daily-activity.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS },
}).outputText, { exports: api })
const now = new Date('2026-09-16T00:00:00Z')
const rows = [
  { id: 'yesterday', createdAt: '2026-09-15T14:59:59Z', actorUserId: 'one', actionType: 'contract_create' },
  { id: 'midnight', createdAt: '2026-09-15T15:00:00Z', actorUserId: 'one', actionType: 'contract_create', success: true, ipAddress: 'private', sessionId: 'private' },
  { id: 'other', createdAt: '2026-09-16T00:00:00Z', actorUserId: 'two', actionType: 'termination_create' },
  { id: 'invalid', createdAt: 'bad-date', actorUserId: 'one', actionType: 'contract_create' },
  ...['login', 'logout', 'dashboard_put', 'contract_update'].map(actionType => ({
    id: actionType, createdAt: '2026-09-16T00:00:00Z', actorUserId: 'one', actionType,
  })),
]
test('Korean midnight boundary and own-record permissions', () => {
  const result = api.dailyActivityRows(rows, 'one', false, now)
  assert.equal(result.length, 5)
  assert.equal(result.at(-1).id, 'midnight')
  assert.equal(result.at(-1).label, '신규계약 등록 · 성공')
  assert.ok(result.every(row => row.id !== 'other'))
  assert.equal(result[0].ipAddress, undefined)
  assert.equal(result[0].sessionId, undefined)
})
test('authorized daily records are newest first', () => {
  const result = api.dailyActivityRows(rows, 'one', true, now)
  assert.equal(result.length, 6)
  assert.equal(result[0].id, 'other')
})
test('activity shows non-contract actions without exposing the stored payload', () => {
  const view = (actionType, data) => api.activityView({...rows[1], actionType, afterValue: JSON.stringify(data)})
  assert.equal(view('billing_hold_create', {idCode:'E123'}).title, 'E123 청구보류 등록')
  assert.equal(view('billing_hold_delete', {customerId:'E123'}).title, 'E123 청구보류 삭제')
  assert.equal(view('workbook_import', {detail:'해지 추가 3건'}).detail, '해지 추가 3건')
  assert.equal(view('dashboard_put', {detail:'업무일지 저장'}).detail, '업무일지 저장')
  assert.equal(view('user_update', {twoFactorReset:true}).title, '2FA 초기화')
  for (const action of ['password_change','login_failure','profile_update','user_update','unknown']) {
    assert.doesNotMatch(JSON.stringify(view(action, {detail:'private', password:'secret'})), /secret|private|afterValue|sessionId/)
  }
})
test('admin resolves legacy new contract IDs only from an exact, unambiguous match', () => {
  const legacy = { actionType: 'contract_create', targetType: 'contract', success: true, afterValue: '{"recommender":"담당자"}' }
  const records = [
    { ...legacy, targetId: 'current' },
    { ...legacy, targetId: 'reflected' },
    { ...legacy, targetId: 'conflict' },
    { ...legacy, targetId: 'missing' },
    { ...legacy, targetId: 'current', success: false },
    { ...legacy, targetId: 'current', afterValue: '{"idCode":"E230557"}' },
  ]
  const result = api.registrationActivitiesForAdmin(records, [
    { id: 'current', idCode: 'E260001', companyName: 'Example' },
    { id: 'conflict', idCode: 'E260003' },
  ], [
    { sourceId: 'reflected', idCode: 'E260002' },
    { sourceId: 'conflict', idCode: 'E260004' },
  ])
  assert.equal(api.contractActivityDisplay(result[0]).title, 'E260001 신규계약 등록')
  assert.equal(api.contractActivityDisplay(result[1]).title, 'E260002 신규계약 등록')
  for (const index of [2, 3, 4]) {
    assert.equal(api.contractActivityDisplay(result[index]).detail, '고객번호 기록 없음')
  }
  assert.equal(api.contractActivityDisplay(result[5]).title, 'E230557 신규계약 등록')
  assert.equal(records[0].afterValue, legacy.afterValue)
})
test('panel payload is bounded to 100 rows', () => {
  assert.equal(api.dailyActivityRows(Array.from({ length: 120 }, (_, id) => ({ ...rows[1], id: String(id) })), 'one', true, now).length, 100)
})

test('activity retention keeps more than 500 records through the 365-day boundary', () => {
  const retention = {}
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../lib/activity-log-retention.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText, { exports: retention })
  const cutoff = now.getTime() - 365 * 24 * 60 * 60 * 1000
  const recent = Array.from({ length: 750 }, (_, index) => ({ createdAt: new Date(cutoff + index).toISOString() }))
  const older = { createdAt: new Date(cutoff - 1).toISOString() }
  assert.equal(retention.retainActivityLogs([...recent, older], now.getTime()).length, 750)
})

test('contract activity shows the customer ID, outcome and reason without leaking session details', () => {
  const row = {
    ...rows[1], actionType: 'termination_create', success: false,
    afterValue: JSON.stringify({ idCode: 'E230557', companyName: '흥국증권', reason: '중복 고객번호' }),
  }
  const [result] = api.dailyActivityRows([row], 'one', false, now)
  assert.equal(result.label, 'E230557 해지 등록 · 실패')
  assert.equal(result.title, 'E230557 해지 등록')
  assert.equal(result.outcome, '실패')
  assert.equal(result.detail, '흥국증권 · 중복 고객번호')
  assert.equal(result.sessionId, undefined)
  assert.equal(api.contractActivityDisplay({ ...row, success: true }).label, 'E230557 해지 등록 · 성공')
  assert.equal(api.contractActivityDisplay({ ...row, afterValue: '{"outcome":"저장 결과 미확인"}' }).outcome, '저장 결과 미확인')
})

test('Excel includes every page of contract actions and treats IDs and formula-like text as strings', () => {
  const xlsx = {}
  const { unzipSync, strFromU8 } = require('fflate')
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../lib/contract-activity-xlsx.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText, { exports: xlsx, require: name => name === './daily-activity' ? api : require(name) })
  const row = {
    ...rows[1], success: false, actorName: '홍길동', actionType: 'termination_delete',
    afterValue: JSON.stringify({ idCode: '00123', companyName: '=A1&B1', reason: '경합으로 저장 실패' }),
  }
  const records = api.registrationActivitiesForAdmin([rows[4], ...Array(120).fill(row)], [], [])
  assert.equal(records.length, 121)
  const archive = unzipSync(xlsx.buildContractActivityWorkbook(records.map(api.activityView)))
  const worksheet = strFromU8(archive['xl/worksheets/sheet1.xml'])
  assert.match(worksheet, /A1:G122/)
  assert.match(worksheet, /로그인/)
  assert.match(worksheet, /r="C122"[^>]* t="inlineStr"><is><t xml:space="preserve">00123<\/t>/)
  assert.match(worksheet, /해지 삭제/)
  assert.match(worksheet, /=A1&amp;B1/)
  assert.match(worksheet, /경합으로 저장 실패/)
  assert.doesNotMatch(worksheet, /<f[ >]|sessionId|ipAddress/)
})
