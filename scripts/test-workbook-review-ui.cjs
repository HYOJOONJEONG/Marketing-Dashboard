const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')
const { JSDOM } = require('jsdom')

const dom = new JSDOM('<div id="root"></div>', { pretendToBeVisual: true })
for (const key of ['window', 'document', 'HTMLElement', 'HTMLInputElement', 'Node', 'NodeFilter', 'Element', 'CustomEvent', 'MutationObserver', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame']) {
  global[key] = dom.window[key]
}
global.IS_REACT_ACT_ENVIRONMENT = true
const { act, createElement } = require('react')
const { createRoot } = require('react-dom/client')
function component(name, deps = {}) {
  const source = fs.readFileSync(path.join(__dirname, '../components/', name + (name.startsWith('../lib/') ? '.ts' : '.tsx')), 'utf8')
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx:ts.JsxEmit.ReactJSX, target:ts.ScriptTarget.ES2022 }
  })
  const output = {}
  new Function('exports','require',compiled.outputText)(output, key => deps[key] || require(key))
  return output
}
const { WorkbookReviewPanel } = component('workbook-review-panel', {
  '@/components/ui/dialog': component('ui/dialog', { '@/lib/utils': {cn: (...values) => values.join(' ')} })
})
const preview = {
  lists: [
    {kind:'termination', name:'해지', after:81, before:60, added:20, moved:1, updated:1, skipped:0, details:[]},
    {kind:'hold', name:'청구보류', after:37, before:32, added:6, moved:-1, updated:0, skipped:0, details:[]}
  ],
  candidates: Array.from({length:5}, (_,i) => ({
    kind:i<3?'termination':'hold', id:String(i%3), code:'TEST'+i, company:'예시회사'
  })),
  summary:{ counts:{}, conflicts:[], adjustments:[{kind:'termination', code:'MOVE', move:true, company:'예시회사', previousCompany:'예시회사'}] },
  snapshot:{counts:{termination:78,hold:35}},
  carryovers:[], canRemove:true
}
const find = text => [...document.querySelectorAll('button')].find(btn=>btn.textContent.includes(text))
const click = async element => { assert.ok(element); await act(async()=>element.click()) }
const after = () => [...document.querySelectorAll('tbody tr td:last-child')].map(c=>Number(c.textContent))

test('history menus rename paired sheets and require explicit deletion confirmation', async () => {
  const helpers = { '@/lib/utils': {cn: (...values) => values.join(' ')} }
  const { ContractWorkbookPanel } = component('contract-workbook-panel', {
    '@/components/ui/dialog': component('ui/dialog',helpers),
    '@/components/ui/dropdown-menu': component('ui/dropdown-menu',helpers),
    './workbook-review-panel': {WorkbookReviewPanel},
    '@/lib/contract-snapshot-weeks': component('../lib/contract-snapshot-weeks')
  })
  const originalFetch = global.fetch
  const currentRows = {contracts:[{idCode:'NEW'}],termination:[{customerId:'END'}],hold:[{customerId:'HOLD'}]}
  const root = createRoot(document.querySelector('#root'))
  const writes = []
  const render = async (initialKind,canUpload) => {
    await act(async()=>root.render(createElement(ContractWorkbookPanel, {
      key:initialKind+canUpload, initialKind, canUpload, canViewArchives:true, currentRows, lookupRows:currentRows
    })))
    await click(find('엑셀'))
    const page = document.querySelector('main[aria-labelledby="workbook-title"]')
    assert.ok(page)
    assert.equal(document.querySelector('[role=dialog]'),null)
    assert.equal(page.querySelector('h1').textContent, initialKind==='contracts'?'신규계약 엑셀':'해지·청구보류 엑셀')
    assert.equal(document.activeElement.getAttribute('aria-label'),'목록으로 돌아가기')
    assert.equal(window.history.state.workbookView,initialKind)
    const codes=[...page.querySelectorAll('tbody')].map(body=>body.textContent.match(/NEW|END|HOLD/)?.[0])
    assert.deepEqual(codes,initialKind==='contracts'?['NEW']:['END','HOLD'])
    assert.ok(page.querySelector('[aria-label="시트 선택"]'))
  }
  const rightClick = async el => act(async()=>{
    el.dispatchEvent(new window.MouseEvent('contextmenu',{bubbles:true,cancelable:true,button:2}))
  })
  const menuItems = () => [...document.querySelectorAll('[role=menuitem]')]
  const renameRequests = []
  const inputName = async value => act(async()=>{
    const el = document.querySelector('input[aria-label="새 이름"]')
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el,value)
    el.dispatchEvent(new window.Event('input',{bubbles:true}))
  })
  try {
    global.fetch = async (url,opts) => {
      const query = new URL(url,'https://test.invalid').searchParams
      const list = query.get('sheet')
      if (opts?.method==='PUT') {
        const request = JSON.parse(opts.body)
        renameRequests.push(request)
        return {ok:true,json:async()=>({name:request.name})}
      }
      if (opts?.method) writes.push([opts.method,Object.fromEntries(query)])
      const sheets = [2,1].map(n=>({
        id:'sheet'+n, label:renameRequests.find(r=>r.id==='sheet'+n && list!=='contracts')?.name || '2026.12.29 ('+n+')', at:'2026-12-29T0'+n+':00:00Z',
        paired:list!=='contracts', count:list==='hold'?4:7, rows:[]
      }))
      return {ok:true,json:async()=>({sheets,snapshots:[],scope:'all',remaining:null})}
    }
    await render('termination',true)
    await click(find('내리기'))
    assert.ok(find('전체 시트 다운로드'))
    await click(find('올리기'))
    assert.ok(document.querySelector('[aria-label="파일 선택"]'))
    await act(async()=>{
      const closed = new Promise(resolve=>window.addEventListener('popstate',resolve,{once:true}))
      document.querySelector('[aria-label="목록으로 돌아가기"]').click()
      await closed
    })
    assert.equal(document.querySelector('.workbook-page'),null)
    assert.equal(document.activeElement,find('엑셀'))
    await click(find('엑셀'))
    await rightClick(find('현재 목록'))
    assert.equal(menuItems().length,0)
    await rightClick(find('2026.12.29 (1)'))
    assert.deepEqual(menuItems().map(i=>i.textContent),['이름 바꾸기','통합 시트 삭제'])
    await click(menuItems()[1])
    assert.ok(document.body.textContent.includes('통합 시트 전체를 삭제할까요?'))
    assert.ok(document.body.textContent.includes('해지 7건 · 청구보류 4건'))
    assert.equal(document.activeElement.textContent,'취소')
    await click(find('취소'))
    await rightClick(find('2026.12.29 (1)'))
    await click(menuItems()[0])
    await inputName('금지/문자')
    assert.ok(find('이름 변경').disabled)
    assert.equal(renameRequests.length,0)
    await inputName('12월 마감')
    await click(find('이름 변경'))
    assert.deepEqual(renameRequests,[{id:'sheet1',sheet:'termination',version:'2026-12-29T01:00:00Z',label:'2026.12.29 (1)',name:'12월 마감'}])
    assert.ok(find('12월 마감'))
    await act(async()=>document.querySelector('[aria-label="2026.12.29 (2) 시트 메뉴"]')
      .dispatchEvent(new window.MouseEvent('pointerdown',{bubbles:true,button:0})))
    await click(menuItems()[1])
    assert.ok(document.body.textContent.includes('2026.12.29 (2)해지 7건 · 청구보류 4건'))
    assert.equal(document.querySelector('input[name=archiveScope]'),null)
    assert.deepEqual(writes,[])
    await click(find('통합 시트 삭제'))
    assert.deepEqual(writes,[['DELETE',{id:'sheet2',sheet:'termination',version:'2026-12-29T02:00:00Z',label:'2026.12.29 (2)',together:'1'}]])
    await render('contracts',false)
    await rightClick(find('2026.12.29 (1)'))
    assert.equal(menuItems().length,0)
    assert.equal(document.querySelector('[aria-label$="시트 메뉴"]'),null)
    await render('contracts',true)
    await rightClick(find('2026.12.29 (1)'))
    assert.deepEqual(menuItems().map(i=>i.textContent),['이름 바꾸기','시트 삭제'])
    await click(menuItems()[1])
    assert.equal(document.querySelector('input[name=archiveScope]'),null)
    await click(find('취소'))
    assert.equal(writes.length,1)
  } finally {
    await act(async()=>root.unmount())
    global.fetch = originalFetch
  }
})

test('wait for AI, preview only Excel totals, confirm all removals and block incomplete uploads', async () => {
  const originalFetch = global.fetch
  const root = createRoot(document.querySelector('#root'))
  const approvals = []
  const show = async (data, key) => act(async()=>root.render(createElement(WorkbookReviewPanel, {
    preview:data, key, filename:'테스트.xlsx', saving:false, busy:false, onConfirm:v=>approvals.push(v)
  })))
  try {
    global.fetch = async () => ({ok:true,json:async()=>({state:'done',result:{checked:1,flags:[{index:0,field:'company'}]}})})
    const review = {ticket:'ticket',rows:113,eligible:1,targets:[{company:'테스트'}],findings:[]}
    await show({...preview,review},1)
    assert.ok(document.querySelector('[role=status]').textContent.includes('AI 검수 중'))
    assert.ok(find('미리보기 취소'))
    assert.equal(find('엑셀 기준 일괄 반영'),undefined)
    assert.deepEqual(after(),[])
    await act(async()=>new Promise(resolve=>setTimeout(resolve,2100)))
    assert.ok(document.body.textContent.includes('회사명 확인: 테스트'))
    assert.deepEqual(after(),[78,35])
    assert.equal(find('빠진 건 유지'),undefined)
    await click(find('엑셀 기준 일괄 반영'))
    assert.deepEqual(after(),[78,35])
    assert.ok(find('반영 및 스냅샷 저장').disabled)
    assert.equal(approvals.length,0)
    await click(find('돌아가기'))
    await click(find('엑셀에서 빠짐'))
    assert.equal(document.querySelectorAll('input').length,0)
    assert.equal(document.body.textContent.match(/제거 예정/g).length,5)
    assert.deepEqual(after(),[78,35])
    await click(find('엑셀 기준 일괄 반영'))
    await click(document.querySelector('[role=dialog] input'))
    await click(find('반영 및 스냅샷 저장'))
    assert.deepEqual(approvals[0].removals,preview.candidates)
    const current = {...preview,lists:[
      {...preview.lists[0],after:79,added:18,updated:0},
      {...preview.lists[1],after:40,added:9,updated:5}
    ],snapshot:{counts:{termination:79,hold:35}},
      candidates:preview.candidates.map((c,i)=>({...c,kind:'hold',id:String(i)}))}
    await show(current,6)
    assert.deepEqual(after(),[79,35])
    assert.ok(!find('엑셀 기준 일괄 반영').disabled)
    await show({...preview, snapshot:{counts:{termination:78,hold:36}}},2)
    assert.ok(find('엑셀 기준 일괄 반영').disabled)
    await show({...preview,canRemove:false},3)
    assert.ok(find('엑셀 기준 일괄 반영').disabled)
    assert.equal(find('빠진 건 유지'),undefined)
    await show({...preview,summary:{...preview.summary,conflicts:['X']}},4)
    assert.ok(find('엑셀 기준 일괄 반영').disabled)
    await show({...preview,lists:[{kind:'contracts',name:'신규계약',after:3,before:2,skipped:0,details:[]}],
      summary:{conflicts:[]},snapshot:{counts:{contracts:2}},candidates:[{...preview.candidates[0],kind:'contracts'}]},5)
    await click(find('엑셀 기준 일괄 반영'))
    assert.deepEqual(after(),[2])
    assert.equal(approvals.length,1)
  } finally {
    global.fetch = originalFetch
    await act(async()=>root.unmount())
    dom.window.close()
  }
})
