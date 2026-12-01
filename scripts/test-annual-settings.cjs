const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')
const { JSDOM } = require('jsdom')
const dom = new JSDOM('<div id="root"></div>', { url: 'https://example.test/?view=manual-input' })
for (const key of ['window', 'document', 'HTMLElement', 'HTMLDialogElement', 'Event', 'MouseEvent']) global[key] = dom.window[key]
global.IS_REACT_ACT_ENVIRONMENT = true
HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); this.dispatchEvent(new Event('close')) }
require.extensions['.tsx'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
}).outputText, filename)
const React = require('react')
const { createRoot } = require('react-dom/client')
const { AnnualReportSettings } = require('../components/annual-report-settings.tsx')
let reads = 0
global.fetch = async (url, options) => {
  assert(!options?.method || options.method === 'GET', 'Opening settings must never write')
  assert.equal(url, '/api/annual-reports?year=2026')
  reads++
  return { ok: true, json: async () => ({ annual: { activeYear: 2026, years: ['2026'], revision: 0 }, weeklyReport: { manualSummary: { totalContracts: 6391 }, goalRows: [] } }) }
}
async function click(label) {
  const button = [...document.querySelectorAll('button')].find((el) => el.getAttribute('aria-label') === label || el.textContent === label)
  assert(button, label)
  await React.act(async () => button.click())
}
async function run() {
  const root = createRoot(document.getElementById('root'))
  await React.act(async () => root.render(React.createElement(React.StrictMode, null, React.createElement(AnnualReportSettings, { year: 2026, beforeAction: () => true }))))
  for (let i = 0; i < 5; i++) {
    await click('연간 실적 설정')
    assert(document.querySelector('dialog').open)
    assert(document.body.textContent.includes('작성 가능'))
    for (const label of ['판매목표 설정', '마감 비밀번호 변경', '연간 마감']) {
      await click(label)
      assert(document.querySelector('form'))
      if (label !== '판매목표 설정') {
        const input = document.querySelector('form input')
        assert.equal(input.type, 'password')
        const eye = document.querySelector('button[aria-label$="보기"]')
        assert(eye)
        await React.act(async () => eye.click())
        assert.equal(input.type, 'text')
        assert.equal(eye.getAttribute('aria-pressed'), 'true')
        await React.act(async () => eye.click())
        assert.equal(input.type, 'password')
      }
      await click('뒤로')
    }
    await click('연간 설정 닫기')
    assert(!document.querySelector('dialog').open)
  }
  assert.equal(reads, 5)
  await React.act(async () => root.unmount())
  console.log('PASS: settings repeated open/close and all panels under StrictMode; GET only, no writes')
}
run().catch((error) => { console.error(error); process.exitCode = 1 })
