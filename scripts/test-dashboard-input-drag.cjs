const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')
const { JSDOM } = require('jsdom')
const dom = new JSDOM('<main><input value="100"><textarea>original</textarea><table><tbody><tr><td><span>200</span></td></tr></tbody></table><button>ordinary button</button></main>')
global.Element = dom.window.Element
require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText, filename)
const { preventDashboardInputDrag } = require('../lib/dashboard-input-drag.ts')
const root = dom.window.document.querySelector('main')
root.addEventListener('dragstart', preventDashboardInputDrag, true)
root.addEventListener('drop', preventDashboardInputDrag, true)
for (const selector of ['input', 'textarea', 'td span']) {
  for (const type of ['dragstart', 'drop']) {
    const event = new dom.window.Event(type, { bubbles: true, cancelable: true })
    dom.window.document.querySelector(selector).dispatchEvent(event)
    assert(event.defaultPrevented, `${selector} ${type} must not move or insert data`)
  }
}
for (const type of ['mousedown', 'input', 'copy', 'paste']) {
  const event = new dom.window.Event(type, { bubbles: true, cancelable: true })
  dom.window.document.querySelector('input').dispatchEvent(event)
  assert.equal(event.defaultPrevented, false, `Normal ${type} must remain available`)
}
const unrelated = new dom.window.Event('dragstart', { bubbles: true, cancelable: true })
dom.window.document.querySelector('button').dispatchEvent(unrelated)
assert.equal(unrelated.defaultPrevented, false)
assert.equal(dom.window.document.querySelector('input').value, '100')
assert.equal(dom.window.document.querySelector('textarea').value, 'original')
const shell = fs.readFileSync(require.resolve('../components/dashboard-shell.tsx'), 'utf8')
for (const event of ['onDragStartCapture', 'onDropCapture']) assert(shell.includes(`${event}={view === "documents" ? undefined : preventDashboardInputDrag}`), 'Keep document editor outside the input guard')
console.log('PASS: input/table drag-and-drop blocked; selection, typing, copy/paste remain; document editor excluded; values unchanged')
