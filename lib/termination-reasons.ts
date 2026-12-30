// Keep the first nine entries in the positional order of the saved weekly report.
export const terminationReasons = [
  { label: "계약만료", analysis: "계약만료", key: "contractEnd" },
  { label: "비용절감", analysis: "비용절감·예산삭감", key: "costCut" },
  { label: "퇴사/이직", analysis: "사용자퇴사·이직", key: "userMove" },
  { label: "조직개편", analysis: "조직개편·업무변경", key: "reorg" },
  { label: "휴직/출장", analysis: "휴직·장기출장", key: "leave" },
  { label: "합병매각", analysis: "회사합병매각", key: "merger" },
  { label: "활용저조", analysis: "활용도저조·불필요", key: "lowUsage" },
  { label: "타사대체", analysis: "콘텐츠불만·타사대체", key: "contentOrCompetitor" },
  { label: "미수", analysis: "구독료 미수", key: "unpaid" },
  { label: "기타", analysis: "기타", key: "other" },
] as const

type Reason = typeof terminationReasons[number]

// Option-only removals are separate from the positional weekly report categories.
export const optionRemovalReasons = [
  "단말기 해지", "옵션 변경", "시험 종료", "오등록·중복",
  ...terminationReasons.map(item => item.label),
] as const
export type OptionRemovalReason = typeof optionRemovalReasons[number]

const byKey = Object.fromEntries(terminationReasons.map(item => [item.key, item])) as Record<Reason["key"], Reason>

export const analysisReasons = [
  byKey.userMove, byKey.costCut, byKey.lowUsage, byKey.contentOrCompetitor, byKey.contractEnd,
  byKey.reorg, byKey.leave, byKey.merger, byKey.unpaid, byKey.other,
]

export function classifyTermination(value: unknown): Reason {
  const text = String(value ?? "").replace(/\s+/g, "")
  // A composite reason belongs to exactly one bucket; specific causes precede expiry.
  if (/미납|미수/.test(text)) return byKey.unpaid
  if (/퇴사|이직|사용자이동/.test(text)) return byKey.userMove
  if (/비용절감|예산삭감|비용감축|예산절감/.test(text)) return byKey.costCut
  if (/활용(?:도)?(?:저조|저하|지조)|불필요/.test(text)) return byKey.lowUsage
  if (/타사(?:대체|교체|전환)|콘텐츠불만/.test(text)) return byKey.contentOrCompetitor
  if (/조직개편|업무변경/.test(text)) return byKey.reorg
  if (/휴직|출장/.test(text)) return byKey.leave
  if (/합병|매각|폐업/.test(text)) return byKey.merger
  if (/계약만료|기간만료|^만료$/.test(text)) return byKey.contractEnd
  return byKey.other
}

export function terminationCounts(rows: readonly { reason?: unknown }[]) {
  const counts = Object.fromEntries(terminationReasons.map(({ key }) => [key, 0])) as Record<Reason["key"], number>
  for (const row of rows) counts[classifyTermination(row?.reason).key]++
  return counts
}

export function summarizeTerminationReasons(rows: readonly { reason?: unknown }[]): [string, number][] {
  const counts = terminationCounts(rows)
  return terminationReasons.filter(({ key }) => counts[key] > 0)
    .sort((a, b) => counts[b.key] - counts[a.key])
    .map(({ label, key }) => [label, counts[key]])
}

export function weeklyTerminationCounts(rows: readonly { reason?: unknown }[]) {
  const counts = terminationCounts(rows)
  // Preserve the original total at index 9, including when merging old manual drafts.
  const values = terminationReasons.slice(0, -1).map(({ key }) => String(counts[key]))
  return { values: [...values, String(rows.length)], otherCount: counts.other }
}

export function terminationWarning(label: string, total: number, parts: number[]) {
  const sum = parts.reduce((a, b) => a + b, 0)
  return sum === total ? "" : `${label} 합계 ${total}건과 사유별 합계 ${sum}건이 다릅니다. 해지 내역을 확인해 주세요.`
}
