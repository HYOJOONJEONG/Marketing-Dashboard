import type { ArchiveKind, ArchiveRow, ImportSheets } from "./contract-workbook"
import type { ActivityView } from "./daily-activity"

export const listNames = { contracts: "신규계약", termination: "해지", hold: "청구보류" }
export type AuditMeta = {
  sheetLabel?: string
  batch: string; filename: string; actorName: string; actorId: string; createdAt: string
  task: "엑셀 반영" | "시트 교체" | "시트 삭제" | "시트 이름 변경" | "미리보기"
}
export type AuditLine = {
  list: string; action: string; code?: string; company?: string; reason?: string
  changes?: [string, string, string][]
  counts?: { before: number; after: number; added: number; updated: number; removed: number; skipped: number }
}
export type AuditBatch = AuditMeta & { lines: AuditLine[]; error?: string; uncertain?: boolean }
type Row = Record<string, any>
const text = (value: unknown) => String(value ?? "").trim()
const code = (row: Row) => text(row.idCode || row.customerId || row.code).replace(/\s/g, "").toUpperCase()
const company = (row: Row) => text(row.companyName ?? row.company)

// Whitelist business fields: no internal ownership IDs, request metadata or raw Excel data.
function fields(kind: ArchiveKind, row?: Row): Record<string, string> {
  if (!row) return {}
  const common = { 고객사: company(row), 부서: text(row.departmentName ?? row.department) }
  if (kind === "contracts") return { ...common,
    등록일: text(row.registrationDate), 업종: text(row.industry), 계약월: text(row.contractMonth ?? row.month),
    권유자: text(row.recommender ?? row.owner), 계약서회수: text(row.documentStatus ?? row.status),
    대체여부: text(row.replacementType ?? row.replacement), 비고: text(row.note),
  }
  return { ...common, 접수일: text(row.receivedDate), 담당자: text(row.manager ?? row.owner),
    ...(kind === "hold" ? { 시작일: text(row.startDate ?? row.month), 종료일: text(row.endDate) }
      : { 해지일: text(row.terminationDate ?? row.month), 위약금: text(row.penalty) }),
    사유: text(row.reason), 비고: text(row.memo ?? row.note),
  }
}

export function issue(kind: ArchiveKind, row: ArchiveRow, reason: string, action = "제외"): AuditLine {
  return { list: listNames[kind], code: row.code, company: row.company, reason, action }
}

// Compare the actual pre/post lists, not the upload: blank cells and unapproved removals are preserved.
export function auditList(kind: ArchiveKind, before: Row[], after: Row[], issues: AuditLine[] = []): AuditLine[] {
  const list = listNames[kind]
  const counts = { before: before.length, after: after.length, added: 0, updated: 0, removed: 0, skipped: issues.length }
  const lines: AuditLine[] = [{ list, action: "집계", counts }]
  const key = (row: Row) => text(row.id) || code(row)
  const previous = new Map(before.map(r => [key(r), r]))
  const remaining = new Set(after.map(key))
  function compare(old?: Row, next?: Row) {
    if (old === next) return
    const a = fields(kind, old), b = fields(kind, next)
    const changes: [string, string, string][] = []
    for (const field of Object.keys(next ? b : a)) {
      const from = a[field] || "", to = b[field] || ""
      if (from !== to) changes.push([field, from, to])
    }
    if (old && next && !changes.length) return
    const row = (next || old)!
    counts[!old ? "added" : !next ? "removed" : "updated"]++
    lines.push({ list, code: code(row), company: company(row), action: !old ? "추가" : !next ? "삭제" : "수정", changes })
  }
  for (const next of after) compare(previous.get(key(next)), next)
  for (const old of before) if (!remaining.has(key(old))) compare(old)
  return lines.concat(issues)
}

export function failedBatch(meta: AuditMeta, error: string, upload: ImportSheets, planned: AuditLine[], uncertain = false): AuditBatch {
  const lines = planned.filter(line => !line.counts)
  if (!lines.length) {
    for (const kind of Object.keys(upload) as ArchiveKind[]) {
      for (const row of upload[kind] ?? []) lines.push(issue(kind, row, error, "반영 요청"))
    }
  }
  return { ...meta, error, uncertain, lines: [{ list: "", action: meta.task }, ...lines] }
}

export function workbookViews(batch: AuditBatch): ActivityView[] {
  return batch.lines.map((line, index) => {
    const { list, action, changes, counts: c } = line
    const archive = batch.task === "시트 교체" || batch.task === "시트 삭제"
    const operation = [batch.sheetLabel, list, archive && list ? batch.task : "", c ? (archive ? "집계" : batch.task) : action].filter(Boolean).join(" ")
    const title = [line.code, operation].filter(Boolean).join(" ")
    const outcome = batch.uncertain ? "저장 결과 미확인" : batch.error ? "실패" : action === "제외" ? "제외" : "성공"
    const summary = c ? `${c.before} → ${c.after}건 · 추가 ${c.added} · 수정 ${c.updated} · 삭제 ${c.removed} · 제외 ${c.skipped}` : ""
    const reason = [...new Set([line.reason, batch.error].filter(Boolean))].join(" · ")
    const diff = changes?.map(([name, a, b]) => `${name}: ${a || "없음"} → ${b || "없음"}`).join(" / ")
    const detail = [line.company, summary, diff, reason, batch.filename].filter(Boolean).join(" · ")
    return { id: batch.batch + ":" + index, actorName: batch.actorName, createdAt: batch.createdAt,
      success: !batch.error, operation, title, outcome, label: title + " · " + outcome,
      detail, reason: reason || summary, idCode: line.code || "", companyName: line.company || "",
      workbook: { batch: batch.batch, filename: batch.filename, task: batch.task, sheetLabel: batch.sheetLabel, ...line } }
  })
}

// Only fold a complete journal entry. The presence feed may contain a truncated batch.
export function adminWorkbookViews(batch: AuditBatch): ActivityView[] {
  const rows = workbookViews(batch)
  if (batch.task !== "시트 삭제") return rows
  const totals = batch.lines.filter(line => line.counts)
  const details = rows.filter(row => row.workbook?.action === "삭제")
  const requested = Boolean(batch.error || batch.uncertain)
  function count(list: string) {
    if (!requested) return totals.find(line => line.list === list)?.counts?.removed
    // Failed batches only contain planned customer changes, never committed counts.
    return details.filter(row => row.workbook?.list === list).length || undefined
  }
  const termination = count(listNames.termination)
  const hold = count(listNames.hold)
  if (termination === undefined || hold === undefined || totals.length !== (requested ? 0 : 2)) return rows
  const first = rows[0]
  const total = termination + hold
  const sheet = batch.sheetLabel || batch.filename || "시트명 미기록"
  const operation = `통합 시트 삭제 · ${sheet}`
  const summary = `${requested ? "요청 기준: " : ""}해지 ${termination}건 · 청구보류 ${hold}건`
  const reason = [summary, batch.error].filter(Boolean).join(" · ")
  return [{
    ...first, operation, title: operation, label: operation + " · " + first.outcome,
    reason, detail: reason, idCode: "", companyName: "",
    pairedDeletion: { termination, hold, details },
    workbook: {
      batch: batch.batch, filename: batch.filename, task: batch.task, sheetLabel: batch.sheetLabel,
      list: "해지·청구보류", action: "집계",
      counts: requested ? undefined : { before: total, after: 0, added: 0, updated: 0, removed: total, skipped: 0 },
    },
  }]
}
