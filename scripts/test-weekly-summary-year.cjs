const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')
const source = ts.createSourceFile('shell.tsx', fs.readFileSync(require.resolve('../components/dashboard-shell.tsx'), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
const normalize = source.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'normalizeSummaryStatus')
let summary
const visit = node => {
  if (ts.isVariableDeclaration(node) && node.name.getText(source) === 'reportSummary') summary = node.initializer.getText(source)
  ts.forEachChild(node, visit)
}
visit(source)
const evaluate = (year, saved) => {
  const context = { currentYear: year, weeklyReport: { manualSummary: saved }, autoWeeklyReportSummary: { totalContracts: 6391, cumulativeNetUnits: 0 } }
  const before = JSON.stringify(saved)
  vm.createContext(context)
  vm.runInContext(ts.transpileModule(`${normalize.getText(source)}\nresult = ${summary}`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context)
  assert.equal(JSON.stringify(saved), before, 'Rendering must not modify saved input')
  assert.equal(context.result.totalContracts, 6391, 'Opening contracts must stay unchanged')
  return context.result
}
for (const year of [2027, 2028, 2029]) {
  const result = evaluate(year, { competitorStatus: '', holdStatus: ' ', competitorTerminationStatus: 0 })
  for (const key of ['competitorStatus', 'holdStatus', 'competitorTerminationStatus']) assert.equal(result[key], '')
  const saved = { competitorStatus: '체크 2대', holdStatus: '방어 진행 1대', competitorTerminationStatus: '로이터 1대' }
  const retained = evaluate(year, saved)
  for (const key of Object.keys(saved)) assert.equal(retained[key], saved[key])
}
const legacy = evaluate(2026, {})
assert.equal(legacy.competitorStatus, '체크19대, 마켓포인트2대, 블룸버그0대, 로이터1대, 기타0대, 신규155대')
assert.equal(legacy.holdStatus, '방어불가 18대, 방어 진행 0대')
const final = evaluate(2026, { holdStatus: '방어불가 14대 , 방어 진행 0대' })
assert.equal(final.holdStatus, '방어불가 14대 , 방어 진행 0대')
console.log('PASS: new-year empty descriptions stay blank; entered text, 2026 display and carried contracts preserved; no input mutation')
