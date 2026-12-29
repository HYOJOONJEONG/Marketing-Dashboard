const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')
require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, filename)
const helpers = require('../lib/type-analysis-year.ts')
const template = require('../data/type-analysis-source.json')
const file = ts.createSourceFile('shell.tsx', fs.readFileSync(require.resolve('../components/dashboard-shell.tsx'), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
const names = ['normalizeTypeAnalysisState', 'normalizeTypeAnalysisAreaAssignments']
const source = file.statements.filter(node => ts.isFunctionDeclaration(node) && names.includes(node.name?.text)).map(node => node.getText(file)).join('\n')
const context = {
  ...helpers, ...require('../lib/termination-reasons.ts'), typeAnalysisSource: template, cloneData: structuredClone,
  normalizeTypeAnalysisNewPlacementRecords: rows => rows,
  normalizeTypeAnalysisTerminationPlacementRecords: rows => rows,
  reconcileTypeAnalysisTerminationsWithConfirmed: () => { throw new Error('New year must not auto-import operational confirmations') },
  buildTypeAnalysisNewReplacementState: (base, records) => ({ ...base, records, count: records.length }),
  buildTypeAnalysisTerminationState: (base, records) => ({ ...base, records, count: records.length }),
  buildTypeAnalysisAreaNetGrowthState: (base, newRows, terminated) => ({ ...base, count: newRows.length - terminated.length }),
  buildTypeAnalysisPersonalPerformanceState: (base, rows) => ({ ...base, count: rows.length }),
}
vm.createContext(context)
vm.runInContext(ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context)
const saved = { reportingYear: 2027, newReplacement: { records: Array.from({ length: 5 }, (_, i) => ({ idCode: `OLD-${i}`, date: '2026.09.16' })) }, terminationType: { records: [], reasonSummary: [{ label: '합계', value: 122 }] }, areaNetGrowth: { cumulativeNetLabel: '누적 : 6,391대' } }
const before = JSON.stringify(saved)
const normalized = context.normalizeTypeAnalysisState(saved, 6391, [{ terminationDate: '2026.12.31' }], 2027)
assert.equal(normalized.newReplacement.count, 0)
assert.equal(normalized.terminationType.count, 0)
assert.equal(normalized.areaNetGrowth.count, 0)
assert.equal(normalized.areaNetGrowth.cumulativeNetLabel, '누적 : 6,391대')
assert.equal(JSON.stringify(saved), before, 'Viewing must not mutate saved records')
const valid = { ...saved, newReplacement: { records: [{ date: '2027.01.07' }] }, terminationType: { records: [{ date: '2027.01.07' }] } }
assert.equal(context.normalizeTypeAnalysisState(valid, 6391, [], 2027).newReplacement.count, 1)
assert.equal(context.normalizeTypeAnalysisState(valid, 6391, [], 2027).terminationType.count, 1)
assert.equal(context.normalizeTypeAnalysisState(undefined, 6391, [], 2028).newReplacement.count, 0)
assert.equal(helpers.canApplyLegacyTypeAnalysisCorrection({ annual: { activeYear: 2027 } }), false)
assert.equal(helpers.canApplyLegacyTypeAnalysisCorrection({ typeAnalysis: { reportingYear: 2028 } }), false)
assert.equal(helpers.canApplyLegacyTypeAnalysisCorrection({}), true)
const route = ts.createSourceFile('route.ts', fs.readFileSync(require.resolve('../app/api/dashboard/route.ts'), 'utf8'), ts.ScriptTarget.Latest, true)
const correction = route.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'addRequestedMissingNewContractsToTypeAnalysis')
vm.runInContext(ts.transpileModule(correction.getText(route), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context)
assert.equal(context.addRequestedMissingNewContractsToTypeAnalysis({ annual: { activeYear: 2027 } }).changed, false)
const builders = ['buildTypeAnalysisNewReplacementState', 'buildTypeAnalysisWorkSummary', 'buildTypeAnalysisReplacementSummary', 'normalizeTypeAnalysisReplacementType', 'normalizeTypeAnalysisBusinessType', 'buildTypeAnalysisTerminationState', 'buildTypeAnalysisTerminationReasonSummary', 'buildTypeAnalysisCompetitorSummary', 'normalizeTypeAnalysisTerminationReason']
context.buildTypeAnalysisIndustrySummary = () => []
context.buildTypeAnalysisTerminationIndustrySummary = () => []
const actual = file.statements.filter(node => ts.isFunctionDeclaration(node) && builders.includes(node.name?.text)).map(node => node.getText(file)).join('\n')
vm.runInContext(ts.transpileModule(actual, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context)
const totals = context.normalizeTypeAnalysisState(saved, 6391, [], 2027)
assert.equal(totals.newReplacement.replacementSummary.at(-1).value, 0)
assert.equal(totals.terminationType.reasonSummary.at(-1).value, 0)
const withInput = context.normalizeTypeAnalysisState(valid, 6391, [], 2027)
assert.equal(withInput.newReplacement.replacementSummary.at(-1).value, 1)
assert.equal(withInput.terminationType.reasonSummary.at(-1).value, 1)
assert.equal(JSON.stringify(template), JSON.stringify(require('../data/type-analysis-source.json')))
console.log('PASS: empty 2027/2028; no legacy correction or implicit confirmation import; valid new-year rows preserved; no source/data mutation')
