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
  const source = fs.readFileSync(path.join(__dirname, '../components/', name + '.tsx'), 'utf8')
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
