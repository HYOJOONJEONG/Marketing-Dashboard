const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
const cache = new Map()
function load(name) {
  if (cache.has(name)) return cache.get(name)
  const outputs = {}
  cache.set(name, outputs)
  const input = fs.readFileSync(path.join(__dirname, '../lib', name + '.ts'), 'utf8')
  const compiled = ts.transpileModule(input, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    reportDiagnostics: true,
  })
  assert.equal(compiled.diagnostics.length, 0, ts.formatDiagnosticsWithColorAndContext(compiled.diagnostics, {
    getCanonicalFileName: name => name, getCurrentDirectory: () => process.cwd(), getNewLine: () => "\n",
  }))
  vm.runInNewContext(compiled.outputText, { exports: outputs, require: key => key.startsWith('./') ? load(key.slice(2)) : require(key), TextDecoder })
  return outputs
}
const { parseContractWorkbook } = load('contract-workbook')
const { planPendingLists, removeArchiveSheet } = load('contract-snapshot-plan')
const { missingWorkbookRows, matchesWorkbookCodes } = load('contract-snapshot-plan')
const { buildWorksheetsXlsx } = load('contract-activity-xlsx')
const { auditList, workbookViews, adminWorkbookViews, failedBatch } = load('workbook-audit')
const { buildContractSnapshotPlan, getCarryoverCandidates, appendCarryovers, replaceArchiveSnapshot, getCarryoverCorrections, buildCarryoverCorrection } = load('contract-snapshot-plan')
const { snapshotWeek, groupSnapshotsByWeek } = load('contract-snapshot-weeks')
const meta = { id: 'example', at: '2026-12-11T01:00:00Z', actor: '테스터', filename: 'example.xlsm' }
const user = { id: 'actor', teamId: 'team' }
const row = (code, fields = {}) => ({
  code, company: '테스트금융', department: '', industry: '', month: '', owner: '', status: '', replacement: '', note: '', ...fields,
})

const { inspectWorkbook, filterCrmCompanyFlags } = load('workbook-review')

test('Excel reconciliation requires the exact active customer IDs per supplied list', () => {
  const upload = {termination:[row('A1')],hold:[row('B1'),row('B2')]}
  const termination = [{customerId:'A1'}]
  const hold = [{customerId:'b2'},{customerId:'B1'}]
  assert.ok(matchesWorkbookCodes(upload,{termination,hold}))
  assert.ok(!matchesWorkbookCodes(upload,{termination,hold:[...hold,{customerId:'OLD'}]}))
  assert.ok(!matchesWorkbookCodes(upload,{termination,hold:[hold[0],hold[0]]}))
  assert.ok(!matchesWorkbookCodes(upload,{termination,hold:[hold[0],termination[0]]}))
  assert.ok(matchesWorkbookCodes({termination:upload.termination},{termination,hold}))
  assert.ok(matchesWorkbookCodes({contracts:[row('A1')]},{contracts:[{idCode:'a1'}]}))
  assert.ok(!matchesWorkbookCodes({contracts:[row('A1')]},{contracts:[{idCode:'A2'}]}))
})

test('CRM spellings clear only exact company alerts, preserving review coverage and other fields', () => {
  const rows = Array.from({length:32}, (_,i) => ({company:i < 4 ? '가상생명보험' : i < 9 ? 'ABC증권' : '가상생명보헙'}))
  const flags = rows.slice(0,10).map((_,index)=>({index,field:'company'}))
  flags.push({index:0,field:'department'},{index:5,field:'industry'})
  const result = {checked:32,flags}
  const verified = filterCrmCompanyFlags(result, rows, [{company:'㈜가상생명보험'}, {company:'ＡＢＣ 증권 주식회사'}])
  assert.equal(verified.checked,32)
  assert.equal(verified.crmCleared,9)
  assert.deepEqual(verified.flags,flags.slice(9))
  assert.equal(result.flags.length,12)
})

test('unavailable CRM, incomplete names and substrings cannot hide company warnings', () => {
  const rows = [{company:'가상'}, {company:' '}, {company:'가'.repeat(48)}]
  const result = {checked:3,flags:rows.map((_,index)=>({index,field:'company'}))}
  for (const records of [undefined,[]]) {
    const verified = filterCrmCompanyFlags(result,rows,records)
    assert.equal(verified.crmUnavailable,true)
    assert.deepEqual(verified.flags,result.flags)
  }
  const verified = filterCrmCompanyFlags(result,rows,[{company:'가상증권'},{company:'가'.repeat(48)}])
  assert.deepEqual(verified.flags,result.flags)
})

test('preview reviews the entire ledger, separates excluded IDs and limits the worker to changed business fields', () => {
  const old = { id:'old', idCode:'E1', companyName:'테스트금융', departmentName:'채권운용팀', recommender:'기존담당자', contractMonth:'27년 1월' }
  const state = {contracts:[old], collection:{integrated:[{idCode:'E3'}]}}
  const upload = { contracts:[row('E1',{owner:'바뀐담당자'}), row('E2',{company:'테스트금융사',owner:'권유자',note:'메모',month:'2027.02',department:'자금부'}),row('E3')] }
  const plan = buildContractSnapshotPlan(state,upload,meta,user,[])
  const lines = auditList('contracts', state.contracts, plan.contracts, plan.issues)
  const {review,input} = inspectWorkbook(upload,lines,[],state,[{at:meta.at,sources:{contracts:'excel'},sheets:{contracts:Array(12)}}])
  assert.equal(review.rows,3)
  assert.equal(review.counts[0].added,1)
  assert.equal(review.targets[0].code,'E2')
  assert.equal(input.length,1)
  assert.equal(input[0].priorCompany,'테스트금융')
  assert.doesNotMatch(JSON.stringify(input), /E[123]|담당자|권유자|메모/)
  assert.match(review.findings.find(f=>!f.code).message,/25%/)
  assert.match(review.findings.find(f=>f.code==='E1').message,/기존 담당자 유지/)
  assert.match(review.findings.find(f=>f.code==='E3').message,/통합관리/)
  assert.equal(old.recommender,'기존담당자')
})

test('preflight checks dates, fees, moves and missing candidates without changing the ledger', () => {
  const sheet = {items:[{id:'t',customerId:'E1',companyName:'테스트금융',penalty:10000}],
    holdItems:[{id:'h',customerId:'E2',companyName:'이전금융'}]}
  const state = {termination:{sheets:[sheet]}}
  const original = JSON.stringify(state)
  const upload = {termination:[row('E1',{month:'2027.01.02',receivedDate:'2027.01.03',penalty:'100,000'}),
    row('E2',{month:'2027.02.01',receivedDate:'2027.01.01'})],hold:[row('E3',{month:'27년 2월',endDate:'27년 1월'})]}
  const changes = planPendingLists(state.termination, upload, 'preview')
  const next = changes.termination.sheets[0]
  const lines = [...auditList('termination',sheet.items,next.items),...auditList('hold',sheet.holdItems,next.holdItems)]
  lines.find(l=>l.code==='E2' && l.action==='추가').action = '청구보류에서 이동'
  lines.find(l=>l.code==='E2' && l.action==='삭제').action = '해지로 이동'
  const plans = load('contract-snapshot-plan').workbookPreviewLists(lines)
  assert.deepEqual(Array.from(plans,l=>[l.kind,l.before,l.added,l.updated,l.moved,l.after]),[
    ['termination',1,0,1,1,2],['hold',1,1,0,-1,1]
  ])
  assert.equal(plans.flatMap(l=>l.details).filter(d=>d.code==='E2').length,1)
  const {review,input} = inspectWorkbook(upload,lines,[{kind:'hold',code:'E4'}],state,[])
  assert.equal(review.counts[0].moved,1)
  assert.equal(review.counts[0].added,0)
  assert.equal(review.counts[1].missing,1)
  assert.equal(input[0].priorCompany,'이전금융')
  assert.match(review.findings.find(f=>f.code==='E1').message,/해지일이 접수일보다.*10배/)
  assert.match(review.findings.find(f=>f.code==='E3').message,/종료월이 시작월보다/)
  assert.equal(JSON.stringify(state), original)
})

test('only the AI queue is capped; deterministic checks never truncate', () => {
  const contracts = Array.from({length:50},(_,i)=>row('E'+i))
  const {review,input} = inspectWorkbook({contracts},auditList('contracts',[],contracts),[],{},[])
  assert.equal(review.eligible,50)
  assert.equal(review.findings.length,50)
  assert.equal(input.length,48)
  assert.equal(inspectWorkbook({contracts},[],[],{},[]).input.length,0)
})

test('audit reflects committed fields, counts customers once and distinguishes skips across lists', () => {
  const old = {id:'old',companyName:'테스트금융',departmentName:'전략팀',note:'보존'}
  const state = {contracts:[{...old,idCode:'E1',industry:'증권'}, {...old,id:'remove',idCode:'E2'}],
    collection:{integrated:[{idCode:'E3'}]}}
  const plan = buildContractSnapshotPlan(state, {contracts:[
    row('E1',{department:'자금팀', industry:'은행'}),row('E3'),row('E4'),
  ]}, meta, user, [])
  const lines = auditList('contracts',state.contracts,plan.contracts.filter(r=>r.id!=='remove'),plan.issues)
  assert.deepEqual({...lines[0].counts},{before:2,after:2,added:1,updated:1,removed:1,skipped:1})
  assert.deepEqual(JSON.parse(JSON.stringify(lines.find(r=>r.code==='E1').changes)),[['부서','전략팀','자금팀'],['업종','증권','은행']])
  assert.match(lines.find(r=>r.code==='E3').reason,/통합관리/)
  const sheet = {items:[{...old,customerId:'E5',terminationDate:'2027.01.31',penalty:1000}],
    holdItems:[{...old,customerId:'E6',endDate:'2027.02'}],confirmedItems:[{customerId:'E7'}]}
  const pending = planPendingLists({sheets:[sheet]}, {termination:[row('E5',{month:'2027-02-28',penalty:'0'}),row('E7')],
    hold:[row('E6',{endDate:'2027-03'})]}, 'snapshot')
  const next = pending.termination.sheets[0]
  const term = auditList('termination',sheet.items,next.items,pending.issues.termination)
  const hold = auditList('hold',sheet.holdItems,next.holdItems)
  assert.equal(term[0].counts.updated,1)
  assert.equal(term[1].changes[1].join(','),'위약금,1000,0')
  assert.match(term[2].reason,/해지확정/)
  assert.equal(hold[1].changes[0].join(','),'종료일,2027.02,2027.03')
  const info = {batch:'upload1',actorId:'u',actorName:'담당자',filename:'업로드.xlsx',createdAt:meta.at,task:'엑셀 반영'}
  const views = workbookViews({...info,lines:[...lines,...term,...hold]})
  const failed = workbookViews(failedBatch({...info,batch:'upload2'},'동시 수정',{},hold))
  assert.ok(failed.every(v=>!v.success && !v.workbook.counts))
  const {unzipSync,strFromU8}=require('fflate')
  const file = unzipSync(load('contract-activity-xlsx').buildContractActivityWorkbook([...views,...failed]))
  const summary = strFromU8(file['xl/worksheets/sheet2.xml'])
  const details = strFromU8(file['xl/worksheets/sheet3.xml'])
  assert.match(summary,/A1:N5/)
  for (const value of ['E1','E2','E3','E4','E5','E6','E7','업로드.xlsx','담당자','전략팀','자금팀','위약금','종료일','동시 수정','upload2','해지확정']) assert.ok(details.includes(value),value)
  assert.doesNotMatch(details,/createdBy|actorId|teamId/)
})

test('paired archive deletion: one admin row, one summary, unchanged per-field customer export', () => {
  const make = (kind, n) => auditList(kind, Array.from({length:n}, (_,i) =>
    row(kind+i, {department:'테스트부'})), [])
  const term = make('termination',79), hold = make('hold',35)
  const batch = {batch:'test-pair',task:'시트 삭제',createdAt:meta.at,actorName:meta.actor,
    sheetLabel:'연말 마감',filename:meta.filename,lines:[...term,...hold]}
  const grouped = adminWorkbookViews(batch)
  assert.equal(grouped.length,1)
  assert.equal(grouped[0].pairedDeletion.details.length,114)
  assert.equal(grouped[0].workbook.counts.removed,114)
  const {unzipSync,strFromU8} = require('fflate')
  const workbook = entries => unzipSync(load('contract-activity-xlsx').buildContractActivityWorkbook(entries))
  const sheet = (book,n) => strFromU8(book['xl/worksheets/sheet'+n+'.xml'])
  const book = workbook(grouped)
  for (const n of [1,2]) {
    const xml = sheet(book,n)
    assert.equal(xml.match(/<row /g).length,2)
    for (const value of ['통합 시트 삭제','연말 마감','테스터','2026-12-11 10:00:00','해지 79건','청구보류 35건','성공']) assert.ok(xml.includes(value),value)
  }
  assert.equal(sheet(book,3),sheet(workbook(workbookViews(batch)),3))
  for (const value of ['TERMINATION78','HOLD34','테스트부','test-pair']) assert.ok(sheet(book,3).includes(value))
  assert.equal(adminWorkbookViews({...batch,lines:term}).length,term.length)
  assert.equal(adminWorkbookViews({...batch,task:'엑셀 반영'}).length,batch.lines.length)
  assert.match(adminWorkbookViews({...batch,lines:[...term,...make('hold',0)]})[0].detail,/청구보류 0건/)
  const failed = adminWorkbookViews(failedBatch(batch,'저장 실패',{},batch.lines))
  assert.equal(failed.length,1)
  assert.equal(failed[0].outcome,'실패')
  assert.equal(failed[0].workbook.counts,undefined)
  assert.match(sheet(workbook(failed),2),/요청 기준.*저장 실패/)
})

test('new holds come only from the workbook; ordinary saves may edit and restore', () => {
  const source = fs.readFileSync(path.join(__dirname, '../app/api/dashboard/route.ts'), 'utf8')
  const guard = source.slice(source.indexOf('function hasDirectHoldAddition('), source.indexOf('type RegistrationAudit'))
  const check = vm.runInNewContext(ts.transpileModule(guard, {compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText + '\nhasDirectHoldAddition')
  const sheet = {id:'s',items:[],holdItems:[{id:'old', customerId:'E100'}],releasedHoldItems:[{id:'r',customerId:'E200'}]}
  const state = {sheets:[sheet]}
  const upload = {hold:[row('E300', {month:'2027-01'})]}
  const plan = planPendingLists(state,upload,'test')
  assert.equal(plan.addedHolds.length,1)
  assert.equal(plan.addedRows.length,0)
  assert.equal(check(state,plan.termination),true)
  assert.equal(check(state,{sheets:[{...sheet,holdItems:[{...sheet.holdItems[0],note:'edited'}, ...sheet.releasedHoldItems],releasedHoldItems:[]}]}),false)
  assert.equal(planPendingLists(plan.termination,upload,'again').addedHolds.length,0)
})

test('billing hold removal requires an explicit choice in the correct list', () => {
  const first = { items:[{id:'same', customerId:'E1'}], holdItems:[{id:'same',customerId:'E130743'}],
    weeklyBillingHoldCount:1, confirmedItems:[{id:'done'}], releasedHoldItems:[{id:'released'}] }
  const state = {sheets:[first]}
  const upload = {hold:[row('E3',{month:'2026.12',endDate:'2026.12'})]}
  assert.equal(missingWorkbookRows({termination:state}, {hold:[]}, true).length,0)
  const missing = missingWorkbookRows({termination:state}, upload, true)
  assert.equal(missing[0].kind,'hold')
  assert.equal(missing[0].code,'E130743')
  assert.ok(planPendingLists(state,upload,'x').termination.sheets[0].holdItems.some(r=>r.id==='same'))
  const result = planPendingLists(state,upload,'x',new Set(),new Set(['same']))
  const after = result.termination.sheets[0]
  assert.ok(result.termination.deletedHoldIds.same)
  assert.equal(result.termination.deletedItemIds,undefined)
  assert.equal(after.holdItems.some(r=>r.id==='same'),false)
  assert.equal(after.items,first.items)
  assert.equal(after.confirmedItems,first.confirmedItems)
  assert.equal(after.releasedHoldItems,first.releasedHoldItems)
  assert.equal(after.weeklyBillingHoldCount,after.holdItems.length)
  assert.throws(()=>planPendingLists(state,{},'x',new Set(),new Set(['same'])))
})

test('only an explicit cancellation removes an active row and preserves history', () => {
  const items = ['E1','E2','E3'].map(code => ({ id: code, customerId: code, companyName: '테스트금융', departmentName: '기획', terminationDate: '2027.01.31' }))
  const first = { items, holdItems: [{id:'held'}], confirmedItems: [{id:'done'}], weeklyTerminationCount: 3 }
  const state = { contracts: items, termination: { sheets: [first, {items:[{id:'past'}]}] } }
  const upload = { termination: [row('E1')], contracts: [row('E2')] }
  assert.deepEqual(Array.from(missingWorkbookRows(state, upload, false), r => r.code), ['E1','E3'])
  assert.deepEqual(Array.from(missingWorkbookRows(state, upload, true), r => r.code), ['E2','E3'])
  assert.equal(missingWorkbookRows(state, {hold:[row('H')]}, true).length, 0)
  assert.equal(planPendingLists(state.termination, upload, 'test').counts.termination.total, 3)
  const result = planPendingLists(state.termination, upload, 'test', new Set(['E2']))
  const sheet = result.termination.sheets[0]
  assert.deepEqual(Array.from(sheet.items, r => r.id), ['E1','E3'])
  assert.ok(result.termination.deletedItemIds.E2)
  assert.equal(sheet.weeklyTerminationCount, 2)
  assert.equal(sheet.holdItems, first.holdItems)
  assert.equal(sheet.confirmedItems, first.confirmedItems)
  assert.equal(result.termination.sheets[1], state.termination.sheets[1])
})

test('multi-sheet download keeps red notices outside the current import range', () => {
  const sheet = {name:'해지', values:[['고객번호','회사명'], ['E001','테스트']], widths:[15,25]}
  const data = buildWorksheetsXlsx([sheet, {...sheet,name:'해지 2026-12-18',changes:['변경사항 (해지취소건)','E002 · 회사 · 부서']}])
  const files = require('fflate').unzipSync(data)
  assert.match(Buffer.from(files['xl/styles.xml']).toString(), /FFCB1534/)
  assert.match(Buffer.from(files['xl/worksheets/sheet2.xml']).toString(), /D1" s="1".*해지취소건.*E002/)
  assert.equal(parseContractWorkbook(data).termination.length, 1)
})

test('archive export keeps a filterable change log, dated sheets and a clean current import', () => {
  const { buildArchiveWorkbook } = load('contract-activity-xlsx')
  const { pendingSheet } = load('contract-workbook')
  const { pendingComparisons } = load('contract-snapshot-plan')
  const previous = buildContractSnapshotPlan({}, {
    termination:[row('E1'),row('E2')],hold:[row('H1',{endDate:'2027-01'})],
  },meta,user,[]).snapshot
  const current = {termination:[row('E2'),row('E3')],hold:[row('H1',{endDate:'2027-02'})]}
  const comparison = pendingComparisons([previous],current)
  const label = '2026.12.18 (2)'
  comparison.termination.details.find(r => r.code === 'E1').currentStatus = '현재 목록에 있음'
  const file = buildArchiveWorkbook([
    pendingSheet('해지·청구보류',current.termination,current.hold),
    pendingSheet(label,current.termination,current.hold,['추가 · E3','파일에서 빠짐 · E1']),
    pendingSheet('2026.12.18 (1)',previous.sheets.termination,previous.sheets.hold),
  ],[
    {list:'해지',label,comparison:comparison.termination,cancellations:[row('E1')]},
    {list:'청구보류',label,comparison:comparison.hold},
    {list:'해지',label:'2026.12.18 (1)',comparison:{title:'첫 파일',details:[]}},
  ])
  const files = require('fflate').unzipSync(file)
  const xml = key => Buffer.from(files['xl/'+key+'.xml']).toString()
  assert.match(xml('workbook'),/해지·청구보류.*변경 이력.*2026\.12\.18 \(2\).*2026\.12\.18 \(1\)/)
  const log = xml('worksheets/sheet2')
  assert.match(log,/추가.*E3.*파일에서 빠짐.*E1.*대시보드에서 제거.*E1/)
  assert.match(log,/청구보류.*수정.*H1.*종료일: 2027-01 → 2027-02.*첫 파일.*autoFilter/)
  assert.match(log,/C2" s="3".*비교 요약/)
  assert.match(log,/C3" s="4".*추가/)
  assert.match(log,/C4" s="6".*파일에서 빠짐.*G4" s="7".*현재 목록에 있음/)
  assert.match(log,/C5" s="8".*대시보드에서 제거/)
  assert.match(log,/C7" s="5".*수정/)
  assert.match(log,/autoFilter ref="A1:G8"/)
  assert.match(xml('worksheets/sheet3'),/추가 · E3.*파일에서 빠짐 · E1/)
  const parsed = parseContractWorkbook(file)
  assert.deepEqual(Array.from(parsed.termination,r=>r.code),['E2','E3'])
  assert.deepEqual(Array.from(parsed.hold,r=>r.code),['H1'])
})

test('renamed tabs survive reload, stay scoped, and leave the live workbook import unchanged', () => {
  const {sheetNameError} = load('contract-snapshot-weeks')
  const {archiveSheetLabels, contractComparisons} = load('contract-snapshot-plan')
  const {buildArchiveWorkbook} = load('contract-activity-xlsx')
  for (const bad of ['', '2026.12.01 (2)', '해지 리스트','신규 계약','변경 이력','History','x'.repeat(32),"'a","b'", ...'[]:/?*\\']) {
    assert.ok(sheetNameError(bad,[]), bad)
  }
  assert.ok(sheetNameError('weekly',['WEEKLY']))
  const name = '1주차 & 최종'
  assert.equal(sheetNameError(name,[]),'')
  const source = buildContractSnapshotPlan({}, {contracts:[row('ARCHIVE')],termination:[row('T')],hold:[row('H')]},meta,user,[]).snapshot
  const original = {...source,tabNames:{contracts:name,pending:'통합본'}}
  const saved = JSON.parse(JSON.stringify([original,{...source,id:'later',at:'2026-12-11T03:00:00Z'}]))
  const labels = archiveSheetLabels(saved,'contracts')
  assert.equal(labels.get('later'),'2026.12.11 (2)')
  for (const list of ['hold','termination']) assert.equal(archiveSheetLabels(saved,list).get(meta.id),'통합본')
  const comparison = contractComparisons(saved,'contracts')(source.sheets.contracts,saved[1])
  assert.ok(comparison.baseline.includes(name))
  const template = {widths:[20,20], values:[['회사명','ID'],['예시','LIVE']]}
  const data = buildArchiveWorkbook([{...template,name:'신규계약'},
    {...template,name:labels.get(meta.id),values:[template.values[0],['예시','ARCHIVE']]}],
    [{label:labels.get(meta.id),list:'신규계약',comparison}])
  const files = require('fflate').unzipSync(data)
  for (const filename of ['xl/workbook.xml','xl/worksheets/sheet2.xml'])
    assert.match(Buffer.from(files[filename]).toString(),/1주차 &amp; 최종/)
  assert.deepEqual(Array.from(parseContractWorkbook(data).contracts,r=>r.code),['LIVE'])
})

test('archive endpoints guard access, version and whole-tab scope without writing current lists', async () => {
  const snapshot = buildContractSnapshotPlan({}, {termination:[row('A')],hold:[row('B')]},meta,user,[]).snapshot
  const current = {snapshots:[snapshot]}
  let allowPending = false
  const commits = []
  const deps = {
    'node:crypto':require('node:crypto'),
    'next/server':{NextResponse:{json:(body,{status})=>({body,status})}},
    '@/lib/auth/server':{requireApiPermission:async (menu,access)=>{
      assert.equal(menu,'newContractsList')
      assert.equal(access,'edit')
      return {ok:true,context:{user:{...user,name:'검증'},permissionIndex:{}}}
    }},
    '@/lib/auth/permissions':{getContractAccessScope:()=>'all',hasPermission:(_,menu,access)=>access==='view'||allowPending},
    '@/lib/shared-db-store':{readContractUploadState:async()=>current,recordWorkbookFailure:async()=>{},
      commitContractUpload:async(...args)=>{ commits.push(args);return true }},
    '@/lib/contract-snapshot-weeks':load('contract-snapshot-weeks'),
    '@/lib/contract-workbook':load('contract-workbook'),
    '@/lib/contract-snapshot-plan':load('contract-snapshot-plan'),
    '@/lib/workbook-audit':load('workbook-audit')
  }
  const route = {}
  const source = fs.readFileSync(path.join(__dirname,'../app/api/contract-workbooks/route.ts'),'utf8')
  vm.runInNewContext(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,
    {exports:route,URL,require:key=>deps[key]||{}})
  const put = async patch => (await route.PUT({json:async()=>({id:meta.id,sheet:'hold',label:'2026.12.11',version:meta.at,name:'마감',...patch})})).status
  assert.equal(await put(),403)
  allowPending = true
  assert.equal(await put({version:'stale'}),409)
  assert.equal(await put({name:'해지'}),400)
  assert.equal(commits.length,0)
  assert.equal(await put(),200)
  assert.equal(commits.length,1)
  const [guard,next,contracts,annual,replace,termination,audit] = commits[0]
  assert.equal(guard,current)
  assert.equal(replace,true)
  assert.deepEqual([contracts,annual,termination],[undefined,undefined,undefined])
  assert.equal(next.sheets,snapshot.sheets)
  assert.equal(next.at,snapshot.at)
  assert.equal(next.tabNames.pending,'마감')
  assert.equal(audit.lines[0].changes[0].join('|'),'시트명|2026.12.11|마감')
  current.snapshots = [next]
  const remove = async patch => (await route.DELETE({url:'https://test.invalid/?'+new URLSearchParams({
    id:meta.id, sheet:'termination', version:next.updatedAt, label:'마감', ...patch
  })})).status
  assert.equal(await remove({}),409)
  assert.equal(await remove({together:'1',label:'예전 이름'}),409)
  assert.equal(commits.length,1)
  assert.equal(await remove({together:'1'}),200)
  assert.equal(commits.length,2)
  const [,removed,newContracts,year,replaced,pending,log] = commits[1]
  assert.equal(replaced,true)
  assert.deepEqual([newContracts,year,pending],[undefined,undefined,undefined])
  assert.equal(removed.sources.termination,'deleted')
  assert.equal(removed.sources.hold,'deleted')
  assert.equal(log.sheetLabel,'마감')
  assert.equal(log.lines.filter(line=>line.counts).length,2)
  const entries = workbookViews(log)
  assert.ok(entries.every(entry=>entry.operation.includes('마감') && entry.workbook.batch===log.batch))
  const file = load('contract-activity-xlsx').buildContractActivityWorkbook(entries)
  const sheets = require('fflate').unzipSync(file)
  for (const n of [1,2,3]) assert.match(Buffer.from(sheets['xl/worksheets/sheet'+n+'.xml']).toString(),/마감/)
  current.snapshots = [{...next,sources:{...next.sources,termination:'deleted'}}]
  assert.equal(await remove({sheet:'hold',together:'1'}),409)
  assert.equal(await remove({sheet:'hold'}),200)
})

test('snapshot weeks use Korean Monday boundaries and the correct week-year', () => {
  assert.equal(snapshotWeek('2026-12-06T14:59:59Z').key, '2026-11-30')
  assert.equal(snapshotWeek('2026-12-06T15:00:00Z').label, '2026년 50주차 (12.7 ~ 12.13)')
  assert.equal(snapshotWeek('2027-01-01T05:00:00Z').label, '2026년 53주차 (12.28 ~ 1.3)')
  assert.equal(snapshotWeek('2027-01-03T15:00:00Z').label, '2027년 1주차 (1.4 ~ 1.10)')
  const weeks = groupSnapshotsByWeek([
    { id: 'old', at: '2026-12-06T14:00:00Z' },
    { id: 'early', at: '2026-12-06T16:00:00Z' },
    { id: 'latest', at: '2026-12-11T05:00:00Z' },
  ])
  assert.equal(weeks.map(week => week.snapshots.map(item => item.id).join(',')).join('/'), 'latest,early/old')
})

test('named workbook tabs round-trip and preserve a text customer ID', () => {
  const headers = ['회사명', '부서', 'ID', '계약월', '계약서 회수', '계약서 미회수']
  const bytes = buildWorksheetsXlsx([
    { name: '신규계약 리스트', values: [headers, ['테스트 & 금융', '채권', '00123', '27년 1월', 'o', '']], widths: [20, 20, 20, 20, 20, 20] },
    { name: '해지', values: [headers], widths: [20, 20, 20, 20, 20, 20] },
    { name: '청구보류', values: [headers], widths: [20, 20, 20, 20, 20, 20] },
  ])
  const tabs = parseContractWorkbook(bytes)
  assert.equal(tabs.contracts[0].code, '00123')
  assert.equal(tabs.contracts[0].company, '테스트 & 금융')
  assert.equal(tabs.contracts[0].status, '회수')
  assert.equal(tabs.hold.length, 0)
})

test('duplicated identifiers and conflicting status flags never enter an import plan', () => {
  const header = ['회사명', 'ID', '계약서 회수', '계약서 미회수']
  const book = rows => buildWorksheetsXlsx([{ name: '신규계약리스트', widths: [20, 20, 20, 20], values: [header, ...rows] }])
  assert.throws(() => parseContractWorkbook(book([['A', 'E1'], ['A', 'e1']])), /두 번/)
  assert.throws(() => parseContractWorkbook(book([['A', 'E1', 'o', 'o']])), /모두 표시/)
})

test('upsert preserves unrelated rows, weekly flags and ownership; empty archive sheets keep current lists', () => {
  const state = {
    contracts: [
      { id: 'stable', idCode: 'E1', companyName: '테스트금융', includedInWeekly: true, recommender: '기존 권유자', note: '기존 메모' },
      { id: 'unrelated', idCode: 'E2', companyName: '별도 업체' },
    ],
    collection: { integrated: [{ idCode: 'E5' }] },
    termination: { sheets: [{ items: [{ customerId: 'E4', companyName: '해지사' }], holdItems: [{ customerId: 'E6', companyName: '보류사' }] }] },
  }
  const plan = buildContractSnapshotPlan(state, {
    contracts: [row('E1', { department: '채권' }), row('E3'), row('E5'), row('E2')],
    termination: [],
  }, meta, user, [])
  assert.equal(plan.summary.added, 1)
  assert.equal(plan.summary.updated, 1)
  assert.equal(plan.summary.alreadyIntegrated, 1)
  assert.equal(plan.summary.conflicts.join(','), 'E2')
  assert.equal(plan.contracts[1].id, 'stable')
  assert.equal(plan.contracts[1].includedInWeekly, true)
  assert.equal(plan.contracts[1].recommender, '기존 권유자')
  assert.equal(plan.contracts[1].note, '기존 메모')
  assert.equal(plan.contracts[2], state.contracts[1])
  assert.equal(plan.snapshot.sheets.termination[0].code, 'E4')
  assert.equal(plan.snapshot.sheets.hold[0].code, 'E6')
  assert.equal(plan.snapshot.sources.termination, 'dashboard')
})

test('only unreported previous-year integrated contracts are eligible and only active analysis is updated', () => {
  const prior = { closedAt: '2026-12-03', data: { typeAnalysis: { newReplacement: { records: [{ idCode: 'E1' }] } } } }
  const weekly = { total: 123 }
  const book = { activeYear: 2027, revision: 7, years: {
    2026: prior, 2027: { data: { weeklyReport: weekly, typeAnalysis: { newReplacement: { records: [{ idCode: 'E2' }] } } } },
  } }
  const codes = ['E1', 'E2', 'E3', 'E4', 'E5']
  const state = { collection: { integrated: codes.map(idCode => ({ idCode, companyName: '테스트금융' })) }, contracts: [{ idCode: 'E4' }] }
  const upload = { contracts: codes.map(code => row(code, { month: code === 'E5' ? '27년 1월' : '26년 4월' })) }
  const candidates = getCarryoverCandidates(book, state, upload)
  assert.equal(candidates.map(item => item.code).join(), 'E3')
  const next = appendCarryovers(book, candidates, meta.at)
  assert.equal(next.years[2026], prior)
  assert.equal(next.years[2027].data.weeklyReport, weekly)
  assert.equal(next.years[2027].data.typeAnalysis.newReplacement.records[1].idCode, 'E3')
  assert.equal(getCarryoverCandidates(next, state, upload).length, 0)
})

test('Seoul dates number repeated uploads and stacked tables import only current rows', () => {
  const { sheetLabels } = load('contract-snapshot-weeks')
  const labels = sheetLabels([{ id:'b', at:'2026-12-16T02:00:00Z' }, { id:'a', at:'2026-12-15T15:00:00Z' }, { id:'c', at:'2026-12-16T15:00:00Z' }])
  assert.equal(labels.get('a'), '2026.12.16 (1)')
  assert.equal(labels.get('b'), '2026.12.16 (2)')
  assert.equal(labels.get('c'), '2026.12.17')
  const { pendingSheet } = load('contract-workbook')
  const file = buildWorksheetsXlsx([
    pendingSheet('해지·청구보류', [row('E1',{reason:'만료',penalty:'500'})], [row('E2',{endDate:'2027-02-28'})]),
    pendingSheet(labels.get('c'), [row('E3')], [row('E4')])
  ])
  const parsed = parseContractWorkbook(file)
  assert.equal(parsed.termination.length, 1)
  assert.equal(parsed.hold.length, 1)
  assert.equal(parsed.termination[0].code, 'E1')
  assert.equal(parsed.termination[0].reason, '만료')
  assert.equal(parsed.hold[0].code, 'E2')
  assert.equal(parsed.hold[0].endDate, '2027-02-28')
})

test('new contract file comparison uses the preceding Excel sheet and distinguishes actual dashboard changes', () => {
  const { contractComparisons, contractChangeDetails } = load('contract-snapshot-plan')
  const make = (id, hour, contracts) => buildContractSnapshotPlan({}, { contracts },
    { ...meta, id, at: '2026-12-11T0'+hour+':00:00Z' }, user, []).snapshot
  const old = make('old', 1, [row('E1',{status:'미회수',note:'메모'}), row('E2',{department:'채권팀'}), row('E4')])
  const incoming = [row('E4'), row('E1',{status:'회수'}), row('E3',{department:'전략팀'})]
  const next = make('new', 4, incoming)
  const history = [old, { ...make('deleted', 3, [row('X')]), deletedAt:meta.at }, next,
    buildContractSnapshotPlan({}, {hold:[row('Y')]}, { ...meta, at:'2026-12-11T02:00:00Z' }, user, []).snapshot]
  const before = JSON.stringify(history)
  const compare = contractComparisons(history)
  const report = compare(incoming, next)
  assert.match(report.title,/2026\.12\.11 \(1\).*추가 1건 · 수정 1건 · 파일에서 빠짐 1건/)
  assert.deepEqual(Array.from(report.details,r=>[r.label,r.code]),[['수정','E1'],['추가','E3'],['파일에서 빠짐','E2']])
  assert.equal(report.details[0].company,'테스트금융')
  assert.equal(report.details[0].detail,'계약서회수: 미회수 → 회수 / 비고: 메모 → (빈칸)')
  assert.deepEqual(Array.from(report.details[0].edits, change => Array.from(change)),
    [['계약서회수','미회수','회수'],['비고','메모','']])
  const exported = load('contract-activity-xlsx').buildArchiveWorkbook(
    [{name:'신규계약',values:[['고객번호']],widths:[16]}],
    [{label:'2026.12.12',list:'신규계약',comparison:report}])
  const historyXml = Buffer.from(require('fflate').unzipSync(exported)['xl/worksheets/sheet2.xml']).toString()
  assert.match(historyXml, /계약서회수: 미회수 → 회수\n비고: 메모 → \(빈칸\)/)
  assert.equal(report.details[1].detail,'전략팀')
  assert.equal(report.details[2].detail,'채권팀')
  assert.match(compare(old.sheets.contracts, old).title,/첫 파일/)
  assert.match(compare([row(' e 3 ',{department:'전략팀'}), incoming[1], incoming[0]]).title,/\(2\).*변경 없음/)
  assert.match(compare(incoming, old, true).title,/교체 전/)
  const live = [{id:'1',idCode:'E1',companyName:'테스트금융',documentStatus:'미회수',note:'메모'}]
  const plan = buildContractSnapshotPlan({contracts:live}, {contracts:incoming}, meta, user, [])
  const applied = contractChangeDetails(auditList('contracts',live,plan.contracts))
  assert.ok(applied.some(s=>s.detail?.includes('미회수 → 회수')))
  assert.ok(!applied.some(s=>s.detail?.includes('비고')))
  assert.equal(JSON.stringify(history),before)
  const {unzipSync,strFromU8}=require('fflate')
  const data = buildWorksheetsXlsx([{name:'신규',widths:[18],values:[['ID']],changes:[report.title,...report.details.map(r=>[r.label,r.code,r.company,r.detail].join(" · "))]}])
  const xml = strFromU8(unzipSync(data)['xl/worksheets/sheet1.xml'])
  assert.match(xml,/r="C2"[^>]*s="1"[^>]*>.*미회수 → 회수/)
})

test('new contract comparison restricts both versions to visible owners', () => {
  const { contractComparisons } = load('contract-snapshot-plan')
  const contracts = [row('E1',{owner:'가'}),row('E2',{owner:'나',note:'비공개'})]
  const old = buildContractSnapshotPlan({}, {contracts}, meta, user, []).snapshot
  const compare = contractComparisons([old],'contracts',new Set(['가']))
  const result = compare([row('E1',{owner:'가',note:'공개'}),row('E3',{owner:'나'})])
  assert.equal(result.details.length,1)
  assert.equal(result.details[0].code,'E1')
  assert.equal(result.details[0].detail,'비고: (빈칸) → 공개')
  assert.doesNotMatch(JSON.stringify(result),/비공개|E2|E3/)
  const transfer = compare([row('E1',{owner:'나'}),row('E2',{owner:'가'})])
  assert.equal(transfer.details.length,0)
  assert.match(transfer.title,/변경 없음/)
})

test('pending files compare by list with shared date labels, even across single-list and deleted sheets', () => {
  const { contractComparisons, pendingComparisons } = load('contract-snapshot-plan')
  const make = (hour, upload) => buildContractSnapshotPlan({}, upload,
    {...meta,id:'s'+hour,at:'2026-12-11T0'+hour+':00:00Z'},user,[]).snapshot
  const t = row('E1',{owner:'가',month:'2027-01-31',penalty:'1000',reason:'만료',memo:'확인'})
  const h = row('E2',{month:'2027-01',endDate:'2027-02',memo:'메모'})
  const base = make(1,{termination:[t,row('E3')],hold:[row('E8')]})
  const onlyHold = make(2,{hold:[h,row('E4')]})
  const removed = removeArchiveSheet(make(3,{termination:[row('E7')]}),'termination',meta.at,meta.actor)
  const history = [removed,onlyHold,base,make(4,{contracts:[row('E9')]})]
  const incoming = {
    termination:[{...t,month:'2027-02-28',penalty:'0',reason:'퇴사',memo:''},row('E5')],
    hold:[{...h,month:'2027-02',endDate:'2027-03',memo:'연장'},row('E6')],
  }
  const before = JSON.stringify(history)
  const changes = pendingComparisons(history,incoming)
  assert.match(changes.termination.title,/2026\.12\.11 \(1\).*추가 1건 · 수정 1건 · 파일에서 빠짐 1건/)
  assert.match(changes.hold.title,/2026\.12\.11 \(2\).*추가 1건 · 수정 1건 · 파일에서 빠짐 1건/)
  assert.deepEqual(Array.from(changes.termination.details,v=>v.code),['E1','E5','E3'])
  assert.deepEqual(Array.from(changes.hold.details,v=>v.code),['E2','E6','E4'])
  assert.match(changes.termination.details[0].detail,/해지일: 2027-01-31 → 2027-02-28.*위약금: 1000 → 0.*사유: 만료 → 퇴사.*비고: 확인 → \(빈칸\)/)
  assert.match(changes.hold.details[0].detail,/시작일: 2027-01 → 2027-02.*종료일: 2027-02 → 2027-03.*비고: 메모 → 연장/)
  const next = make(5,incoming)
  for (const kind of ['termination','hold']) {
    const compare = contractComparisons([next,...history],kind)
    assert.deepEqual(compare(next.sheets[kind],next),changes[kind])
    assert.match(compare([...incoming[kind]].reverse()).title,/변경 없음/)
    assert.match(compare(base.sheets[kind],base).title,/첫 파일/)
  }
  const partial = pendingComparisons(history,{termination:[t]},base)
  assert.equal(partial.hold,undefined)
  assert.match(partial.termination.title,/교체 전/)
  assert.equal(JSON.stringify(history),before)
})

test('compare adjacent visible sheets once, excluding approvals and owner transfers', () => {
  const { archiveDifferences } = load('contract-snapshot-plan')
  const make = (day, codes) => buildContractSnapshotPlan({}, { termination: codes.map(code => row(code, { owner: day })) },
    { ...meta, id: day, at: '2026-12-' + day + 'T08:00:00Z' }, user, []).snapshot
  const prior = make('15', ['E250574','E190651','E2','E3'])
  const skipped = removeArchiveSheet(make('16', ['E4']), 'termination', meta.at, meta.actor)
  const next = make('17', ['E2'])
  next.cancellations = [{kind:'termination', code:'E3'}]
  const changes = archiveDifferences([next, prior, skipped, make('18', ['E2'])], 'termination')
  assert.deepEqual([...changes.keys()], ['17'])
  assert.deepEqual(Array.from(changes.get('17'), r => r.code), ['E250574','E190651'])
  assert.equal(next.cancellations.length, 1)
})

test('sheet removal isolates bundled lists, preserves history and survives replacement', () => {
  const original = buildContractSnapshotPlan({}, { termination: [row('E2')], hold: [row('E3')] }, meta, user, []).snapshot
  const next = removeArchiveSheet(original, 'termination', meta.at, meta.actor)
  const both = removeArchiveSheet(original, 'hold', meta.at, meta.actor, true)
  assert.equal(both.deletedAt,meta.at)
  assert.equal(both.sources.hold,'deleted')
  assert.equal(both.sources.termination,'deleted')
  assert.throws(()=>removeArchiveSheet(next, 'hold', meta.at, meta.actor, true))
  assert.throws(()=>removeArchiveSheet(original, 'contracts', meta.at, meta.actor, true))
  assert.equal(original.sources.termination, 'excel')
  assert.equal(next.sources.hold, 'excel')
  assert.equal(next.sheets.hold, original.sheets.hold)
  assert.equal(next.deletedAt, undefined)
  assert.throws(() => removeArchiveSheet(next, 'termination', meta.at, meta.actor))
  assert.throws(() => removeArchiveSheet(next, 'contracts', meta.at, meta.actor))
  const replaced = replaceArchiveSnapshot(next, { termination: [row('E4')], hold: [row('E5')] }, meta)
  assert.equal(replaced.sources.termination, 'deleted')
  assert.equal(replaced.sheets.hold[0].code, 'E5')
  assert.equal(removeArchiveSheet(replaced, 'hold', meta.at, meta.actor).deletedAt, meta.at)
  const single = buildContractSnapshotPlan({}, { contracts: [row('E1')] }, meta, user, []).snapshot
  assert.equal(removeArchiveSheet(single, 'contracts', meta.at, meta.actor).deletedBy, meta.actor)
})

test('an archive-only replacement preserves its original week, exact ID and untouched sheets', () => {
  const old = buildContractSnapshotPlan({}, { contracts: [row('E1')], termination: [row('E2')], hold: [row('E3')] }, meta, user, []).snapshot
  const updated = replaceArchiveSnapshot(old, { contracts: [row('E4')], termination: [] }, {
    actor: 'Other', filename: 'updated.xlsx', at: '2026-12-21T00:00:00Z',
  })
  assert.equal(updated.id, old.id)
  assert.equal(updated.at, old.at)
  assert.equal(updated.updatedBy, 'Other')
  assert.equal(updated.sheets.contracts[0].code, 'E4')
  assert.equal(updated.sheets.termination, old.sheets.termination)
  assert.equal(updated.sheets.hold, old.sheets.hold)
})

test('a correction adds the original contract and removes only its own carryover record', () => {
  const original = row('E1', { owner: '담당', department: '채권', month: '26년 4월' })
  const prior = { closedAt: '2026-12-03', data: {} }
  const other = { idCode: 'E2', sourceId: 'weekly-E2' }
  const book = { activeYear: 2027, revision: 1, years: { 2026: prior, 2027: { data: {
    typeAnalysis: { newReplacement: { records: [other] } },
  } } } }
  const imported = appendCarryovers(book, [original], meta.at)
  const state = { contracts: [], collection: { integrated: [{ idCode: 'E1' }] } }
  const snapshot = buildContractSnapshotPlan(state, { contracts: [original] }, meta, user, []).snapshot
  const candidates = getCarryoverCorrections(imported, state, [snapshot])
  const corrected = buildCarryoverCorrection(imported, state, candidates, meta, user, [{ id: 'owner', name: '담당', teamId: 'team-2' }])
  assert.equal(corrected.contracts.length, 1)
  assert.equal(corrected.contracts[0].recommenderUserId, 'owner')
  assert.equal(corrected.contracts[0].includedInWeekly, false)
  assert.equal(corrected.annual.years[2026], prior)
  assert.equal(corrected.annual.years[2027].data.typeAnalysis.newReplacement.records[0], other)
  assert.equal(getCarryoverCorrections(corrected.annual, { contracts: corrected.contracts }, [snapshot]).length, 0)
})

test('the supplied production template can be parsed without opening Excel', { skip: !process.env.TEST_CONTRACT_WORKBOOK }, () => {
  const parsed = parseContractWorkbook(fs.readFileSync(process.env.TEST_CONTRACT_WORKBOOK))
  assert.ok(parsed.contracts.length > 0)
  assert.ok(Array.isArray(parsed.termination))
  assert.equal(parsed.hold, undefined)
  console.log('Workbook row counts:', Object.fromEntries(Object.entries(parsed).map(([key, rows]) => [key, rows.length])))
})

test('dated tabs split the two lists and convert serial dates without merging previous weeks', () => {
  const old = { name: '26.12.31', widths: [12, 12, 12], values: [['고객번호', '고객사', '해지일'], ['E1', 'Old', '2026-12-31']] }
  const latest = { name: '27.01.07', widths: [12, 12, 12, 12, 12], values: [
    ['해지 확정 리스트'],
    ['고객번호', '고객사', '해지일', '접수일', '해지 사유'],
    ['E2', 'Current', '2027-01-07', '46203', '계약만료'],
    ['청구보류 고객 리스트'],
    ['고객번호', '시작일', '종료일', '고객사', '보류 사유'],
    ['E3', '2027-01-07', '2027-02-07', 'Held', '점검'],
  ] }
  const parsed = parseContractWorkbook(buildWorksheetsXlsx([old, latest]))
  assert.equal(parsed.termination.map(row => row.code).join(), 'E2')
  assert.match(parsed.termination[0].receivedDate, /^2026-\d{2}-\d{2}$/)
  assert.equal(parsed.hold[0].code, 'E3')
  assert.equal(parsed.hold[0].endDate, '2027-02-07')
})

test('combined ledger corrects names and moves one hold atomically, with separate optional removals', () => {
  const first = {
    items:[{id:'existing', customerId:'E1', companyName:'약칭', terminationDate:'2027.01.31', note:'keep'}],
    holdItems:[{id:'move', customerId:' e 2 ', companyName:'테스트금융'}, {id:'rename',customerId:'E3',companyName:'오타'}, {id:'keep',customerId:'E4'}],
    weeklyBillingHoldCount:3, weeklyTerminationCount:1, confirmedItems:[{id:'done',customerId:'E9'}],
  }
  const state={sheets:[first],deletedHoldIds:{previous:'date'}}
  const original=JSON.stringify(state)
  const upload={termination:[row('E1'),row('E2',{month:'2027-01-31'})],hold:[row('E3'),row('E5')]}
  const missing=missingWorkbookRows({termination:state},upload,true)
  assert.deepEqual(Array.from(missing,r=>r.code),['E4'])
  const preview=planPendingLists(state,upload,'test')
  assert.equal(preview.conflicts.length+preview.skipped.length,0)
  assert.deepEqual(Array.from(preview.adjustments,r=>[r.code,r.move]),[['E1',false],['E2',true],['E3',false]])
  assert.equal(preview.counts.hold.total,3)
  assert.equal(preview.counts.termination.total,2)
  const saved=planPendingLists(state,upload,'test',new Set(),new Set(['keep']))
  const out=saved.termination.sheets[0]
  assert.deepEqual(Array.from(out.holdItems,r=>r.customerId),['E5','E3'])
  assert.deepEqual(Array.from(out.items,r=>r.customerId),['E2','E1'])
  assert.equal(out.items[1].note,'keep')
  assert.equal(out.items[1].companyName,'테스트금융')
  assert.equal(out.holdItems[1].companyName,'테스트금융')
  assert.equal(out.confirmedItems,first.confirmedItems)
  assert.equal(out.weeklyBillingHoldCount,2)
  assert.equal(out.weeklyTerminationCount,2)
  assert.deepEqual(Object.keys(saved.termination.deletedHoldIds).sort(),['keep','move','previous'])
  assert.throws(()=>planPendingLists(state,upload,'test',new Set(),new Set(['move'])))
  const again=planPendingLists(saved.termination,upload,'repeat')
  assert.equal(again.adjustments.length,0)
  assert.equal(again.counts.termination.unchanged,2)
  assert.equal(again.counts.hold.unchanged,2)
  assert.equal(JSON.stringify(state),original)
})

test('ambiguous, invalid, partial or blocked transfers never remove a hold',()=>{
  const held={id:'held',customerId:'E1',companyName:'테스트금융'}
  const first={items:[],holdItems:[held]}
  const upload={termination:[row('E1',{month:'2027-01-31'})],hold:[row('E2')]}
  for(const [sheet,input] of [
    [first,{...upload,hold:[]}],
    [first,{...upload,hold:[row('E1')]}],
    [first,{...upload,termination:[row('E1',{month:'2027-02-30'})]}],
    [{...first,holdItems:[held,{...held,id:'other'}]},upload],
    [{...first,holdItems:[held,{...held,customerId:'E3'}]},upload],
    [{...first,confirmedItems:[held]},upload],
  ]){
    const p=planPendingLists({sheets:[sheet]},input,'test')
    assert.ok(p.conflicts.length+p.skipped.length)
    assert.equal(p.adjustments.length,0)
    assert.equal(p.termination.sheets[0].items.length,0)
    assert.ok(p.termination.sheets[0].holdItems.includes(held))
    assert.equal(p.termination.deletedHoldIds,undefined)
  }
})

test('pending list import keeps unrelated and confirmed records, skips cross-list IDs and preserves blank fields', () => {
  const keep = {customerId:'K'}
  const sheet = {items:[keep, {customerId:'e1',companyName:'테스트금융',id:'old',penalty:300,note:'memo'}],
    confirmedItems:[{customerId:'E2'}],holdItems:[{customerId:'H'}],releasedHoldItems:[{customerId:'E3'}]}
  const upload = {termination:['E1','E2','E3','H'].map(code=>row(code,{month:'2027-01-31'}))}
  const p = planPendingLists({sheets:[sheet]},upload,'test')
  assert.equal(p.skipped.join(), 'E2,H')
  const out = p.termination.sheets[0]
  assert.equal(out.items[1],keep)
  assert.equal(out.confirmedItems,sheet.confirmedItems)
  assert.equal(out.items[2].penalty,300)
  assert.equal(out.items[2].note,'memo')
  assert.equal(out.items[2].id,'old')
  assert.equal(out.items[2].terminationDate,'2027.01.31')
  assert.equal(out.weeklyTerminationCount,1)
  assert.equal(sheet.items.length,2)
  assert.equal(planPendingLists({sheets:[sheet]}, {termination:[row('X')]},'bad').conflicts.length,1)
})

test('the supplied dated termination report imports both sections', { skip: !process.env.TEST_DATED_CONTRACT_WORKBOOK }, () => {
  const parsed = parseContractWorkbook(fs.readFileSync(process.env.TEST_DATED_CONTRACT_WORKBOOK))
  const seed = {items:[],holdItems:[],confirmedItems:[]}
  const initial = planPendingLists({sheets:[seed]},parsed,'first')
  assert.equal(initial.conflicts.join(), '')
  const sheet = initial.termination.sheets[0]
  assert.equal(sheet.items.length,57)
  assert.equal(sheet.holdItems.length,34)
  assert.equal(sheet.confirmedItems.length,0)
  const partial = {...sheet,items:sheet.items.slice(0,33)}
  const applied = planPendingLists({sheets:[partial]},parsed,'second')
  assert.equal(applied.counts.termination.added,24)
  const repeat = planPendingLists(applied.termination,parsed,'third')
  assert.equal(repeat.counts.termination.unchanged,57)
  assert.equal(repeat.counts.hold.unchanged,34)
  console.log('Simulated import',applied.counts,'repeat',repeat.counts)
  console.log('Dated workbook row counts:', Object.fromEntries(Object.entries(parsed).map(([key, rows]) => [key, rows.length])))
})
