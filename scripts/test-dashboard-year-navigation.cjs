const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')
const Module = require('node:module')
const React = require('react')
const { renderToString } = require('react-dom/server')
let props
const load = Module._load
Module._load = function (request, ...args) {
  if (request === '@/components/dashboard-shell') return { DashboardShell: (value) => { props = value; return null } }
  return load.call(this, request, ...args)
}
require.extensions['.tsx'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
}).outputText, filename)
const { DashboardWorkspace } = require('../components/auth/dashboard-workspace.tsx')
const navigations = []
global.window = { location: { href: 'https://example.test/?view=manual-input&reportYear=2026', assign: (url) => navigations.push(url) } }
function mount(closedAt) {
  renderToString(React.createElement(DashboardWorkspace, { initialData: { annual: { closedAt } }, initialView: 'manual-input', initialCollectionTab: 'integrated', currentUser: {}, directoryUsers: [], permissions: {} }))
}
mount(null)
for (const view of ['weekly-report', 'contracts', 'weekly-selection', 'termination', 'collection', 'type-analysis', 'manual-input']) props.onViewChange(view)
assert.equal(navigations.length, 0, 'Normal menu changes must not unload pending input')
mount('2026-12-31T15:00:00.000Z')
props.onViewChange('type-analysis')
assert.equal(navigations.length, 0)
props.onViewChange('collection')
assert.equal(navigations.length, 1)
assert(!new URL(navigations[0]).searchParams.has('reportYear'))
assert.equal(new URL(navigations[0]).searchParams.get('view'), 'collection')
console.log('PASS: ordinary navigation keeps drafts; archived reports exit to live editable collection')
