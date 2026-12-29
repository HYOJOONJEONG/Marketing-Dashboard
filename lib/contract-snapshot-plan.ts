import { createHash } from "node:crypto"
import { auditList, issue, listNames, type AuditLine } from "./workbook-audit"
import { sheetLabels } from "./contract-snapshot-weeks"
import type { AnnualBook } from "./annual-report"
import { archiveKinds, contractCode, type ArchiveKind, type ArchiveRow, type ContractSnapshot, type ImportSheets } from "./contract-workbook"


// Movement appears twice in the audit, but only once in the review list.
export function workbookPreviewLists(lines: AuditLine[]) {
  return archiveKinds.flatMap(kind => {
    const name = listNames[kind]
    const rows = lines.filter(line => line.list === name)
    const counts = rows.find(line => line.counts)?.counts
    if (!counts) return []
    const incoming = rows.filter(line => line.action === "청구보류에서 이동").length
    const outgoing = rows.filter(line => line.action === "해지로 이동").length
    return [{
      kind, name, before: counts.before, after: counts.after, added: counts.added - incoming,
      updated: counts.updated, moved: incoming - outgoing, skipped: counts.skipped,
      details: contractChangeDetails(rows.filter(line => line.action !== "해지로 이동")),
    }]
  })
}
const str = (value: unknown) => String(value ?? "").trim()
const list = (value: unknown): any[] => Array.isArray(value) ? value : []
const dateInSeoul = (at: string) => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(at)).replace(/-/g, ".")

export function buildContractSnapshotPlan(state: Record<string, any>, upload: ImportSheets, meta: Pick<ContractSnapshot, "id" | "at" | "actor" | "filename">, user: { id: string; teamId: string }, owners: { id: string; name: string; teamId: string }[]) {
  const live = list(state.contracts)
  const byCode = new Map<string, any[]>()
  for (const row of live) {
    const code = contractCode(row.idCode || row.customerId)
    if (code) byCode.set(code, [...(byCode.get(code) ?? []), row])
  }
  const integrated = new Set([...list(state.collection?.integrated), ...list(state.collection?.longTerm)].map(row => contractCode(row?.idCode || row?.customerId)).filter(Boolean))
  const additions: any[] = []
  const updates = new Map<any, any>()
  const conflicts: string[] = []
  let alreadyIntegrated = 0
  const issues: AuditLine[] = []
  let unchanged = 0
  let no = live.reduce((max, row) => Math.max(max, Number(row?.no) || 0), 0)
  for (const row of upload.contracts ?? []) {
    const matching = byCode.get(row.code) ?? []
    if (!matching.length && integrated.has(row.code)) {
      issues.push(issue("contracts", row, "계약서 통합관리에 이미 등록"))
      alreadyIntegrated++
      continue
    }
    const current = matching[0]
    if (matching.length > 1 || (current && str(current.companyName).replace(/\s/g, "") !== row.company.replace(/\s/g, ""))) {
      conflicts.push(row.code)
      issues.push(issue("contracts", row, matching.length > 1 ? "고객번호 중복" : "기존 고객사와 불일치", "충돌"))
      continue
    }
    const owner = owners.filter(value => value.name === row.owner)
    const fields = {
      departmentName: row.department, industry: row.industry, contractMonth: row.month,
      documentStatus: ["회수", "미회수"].includes(row.status) ? row.status : "", replacementType: row.replacement, note: row.note,
    }
    const populated = Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== ""))
    if (current) {
      // Existing ownership, weekly selection, and fields left blank in Excel are preserved.
      if (Object.entries(populated).some(([key, value]) => str(current[key]) !== value)) {
        updates.set(current, { ...current, ...populated, updatedAt: meta.at })
      } else unchanged++
      continue
    }
    additions.push({
      id: `excel-${meta.id}-${row.code}`, no: ++no, registrationDate: dateInSeoul(meta.at),
      idCode: row.code, companyName: row.company, documentStatus: "미회수", replacementType: "신규",
      ...populated, recommender: row.owner || meta.actor, recommenderUserId: owner.length === 1 ? owner[0].id : "",
      teamId: owner.length === 1 ? owner[0].teamId : user.teamId, createdBy: user.id,
      includedInWeekly: false, createdAt: meta.at, updatedAt: meta.at,
    })
  }
  const contracts = [...additions, ...live.map(row => updates.get(row) ?? row)]
  const contractRow = (row: any): ArchiveRow => ({
    code: contractCode(row.idCode || row.customerId), company: str(row.companyName), department: str(row.departmentName),
    industry: str(row.industry), month: str(row.contractMonth), owner: str(row.recommender),
    status: str(row.documentStatus), replacement: str(row.replacementType), note: str(row.note),
  })
  const terminationRow = (row: any, status: string): ArchiveRow => ({
    code: contractCode(row.customerId || row.idCode), company: str(row.companyName), department: str(row.departmentName),
    industry: str(row.industry), month: str(status === "청구보류" ? row.startDate : row.terminationDate), owner: str(row.manager),
    status, replacement: "", note: [str(row.reason), str(row.note)].filter(Boolean).join(" / "),
    receivedDate: str(row.receivedDate), endDate: str(row.endDate), penalty: Number(row.penalty) ? str(row.penalty) : "",
  })
  const term = list(state.termination?.sheets)
  const dashboard: Record<ArchiveKind, ArchiveRow[]> = {
    contracts: contracts.map(contractRow),
    termination: term.flatMap(sheet => [
      ...list(sheet.items).map(row => terminationRow(row, "해지 진행")),
      ...list(sheet.confirmedItems).map(row => terminationRow(row, "해지 확정")),
    ]),
    hold: term.flatMap(sheet => list(sheet.holdItems).map(row => terminationRow(row, "청구보류"))),
  }
  const sheets = { ...dashboard }
  const sources: ContractSnapshot["sources"] = { contracts: "dashboard", termination: "dashboard", hold: "dashboard" }
  for (const key of archiveKinds) {
    const incoming = upload[key]
    if (incoming?.length) { sheets[key] = incoming; sources[key] = "excel" }
  }
  const counts = { contracts: sheets.contracts.length, termination: sheets.termination.length, hold: sheets.hold.length }
  const snapshot: ContractSnapshot = { ...meta, sheets, counts, sources }
  return { snapshot, contracts, issues, summary: { added: additions.length, updated: updates.size, unchanged, alreadyIntegrated, conflicts } }
}

export function dashboardDate(value = "", monthOnly = false) {
  if (!value.trim()) return ""
  const match = value.trim().match(/^(\d{4}|\d{2})[.년\/-]\s*(\d{1,2})(?:[.월\/-]\s*(\d{1,2}))?[일월.]?$/)
  if (!match || (!monthOnly && !match[3])) return null
  const year = match[1].length === 2 ? "20" + match[1] : match[1]
  const iso = [year, match[2].padStart(2, "0"), (match[3] || "1").padStart(2, "0")].join("-")
  const date = new Date(iso + "T00:00:00Z")
  if (!Number.isFinite(date.getTime()) || !date.toISOString().startsWith(iso)) return null
  return iso.slice(0, monthOnly ? 7 : 10).replace(/-/g, ".")
}

// Missing rows are suggestions only. Never infer cancellations from a missing or empty sheet.
export function missingWorkbookRows(state: Record<string, any>, upload: ImportSheets, pending: boolean) {
  return (pending ? ["termination", "hold"] as const : ["contracts"] as const).flatMap(kind =>
    missingSheetRows(state, upload, kind))
}

// Only supplied ledgers are authoritative. Never infer a deletion from an absent sheet.
export function matchesWorkbookCodes(upload: ImportSheets, active: Partial<Record<ArchiveKind, unknown>>) {
  return archiveKinds.every(kind => {
    const incoming = upload[kind]
    if (!incoming?.length) return true
    const remaining = new Set(incoming.map(row => contractCode(row.code)))
    const rows = list(active[kind])
    return !remaining.has("") && rows.length === incoming.length && remaining.size === rows.length &&
      rows.every(row => remaining.delete(contractCode(kind === "contracts" ? row.idCode || row.customerId : row.customerId || row.idCode)))
  })
}

function missingSheetRows(state: Record<string, any>, upload: ImportSheets, kind: ArchiveKind) {
  const pending = kind !== "contracts"
  const incoming = upload[kind]
  if (!incoming?.length) return []
  const rows = list(pending ? state.termination?.sheets?.[0]?.[kind === "hold" ? "holdItems" : "items"] : state.contracts)
  const present = new Set(incoming.map(r => contractCode(r.code)))
  // Cross-list matches must never be offered as independent deletions.
  if (pending) for (const row of upload[kind === "hold" ? "termination" : "hold"] ?? []) present.add(contractCode(row.code))
  const codeOf = (row: any) => contractCode(pending ? row.customerId || row.idCode : row.idCode || row.customerId)
  const seen = new Set<string>()
  const ambiguous = new Set<string>()
  for (const row of rows) {
    for (const key of ["id:" + str(row.id), "code:" + codeOf(row)]) {
      if (seen.has(key)) ambiguous.add(key)
      seen.add(key)
    }
  }
  return rows.flatMap(row => {
    const id = str(row.id), code = codeOf(row)
    if (!id || !code || present.has(code) || ambiguous.has("id:" + id) || ambiguous.has("code:" + code)) return []
    return [{ kind, id, code, company: str(row.companyName), department: str(row.departmentName),
      owner: str(pending ? row.manager : row.recommender) }]
  })
}

export type PendingAdjustment = {
  kind: "termination" | "hold"; code: string; previousCompany: string; company: string
  department: string; move: boolean
}

export function planPendingLists(state: Record<string, any>, upload: ImportSheets, id: string, cancelled = new Set<string>(), cancelledHolds = new Set<string>()) {
  const sheets = list(state?.sheets)
  const first = sheets[0]
  if (!first || !Array.isArray(first.items) || (first.holdItems != null && !Array.isArray(first.holdItems))) {
    throw new Error("현재 해지 목록을 읽을 수 없습니다.")
  }
  const next = { ...first }
  const conflicts: string[] = []
  const skipped: string[] = []
  const addedRows: any[] = []
  const addedHolds: any[] = []
  const issues: Record<"termination" | "hold", AuditLine[]> = { termination: [], hold: [] }
  const stats = () => ({ added: 0, updated: 0, unchanged: 0, total: 0 })
  const counts = { termination: stats(), hold: stats() }
  const codeOf = (item: any) => contractCode(item.customerId || item.idCode)
  const termCodes = new Set(upload.termination?.map(row => row.code))
  const holdCodes = new Set(upload.hold?.map(row => row.code))
  const adjustments: PendingAdjustment[] = []
  const movedIds = new Set<string>()
  const activeHolds = list(first.holdItems)
  for (const kind of ["termination", "hold"] as const) {
    const hold = kind === "hold"
    const key = hold ? "holdItems" : "items"
    const counter = hold ? "weeklyBillingHoldCount" : "weeklyTerminationCount"
    const current = list(first[key])
    const blocked = new Set(sheets.flatMap((sheet, index) => [
      ...list(sheet.confirmedItems), ...(hold || index ? list(sheet[hold ? "items" : "holdItems"]) : []),
      ...list(index ? sheet[key] : []), ...list(hold ? sheet.releasedHoldItems : []),
    ]).map(codeOf))
    const additions: any[] = []
    const updates = new Map()
    const count = counts[kind]
    for (const row of upload[kind] ?? []) {
      const { code } = row
      if (termCodes.has(code) && holdCodes.has(code)) {
        if (!hold) continue
        issues[kind].push(issue(kind, row, "해지·청구보류 두 목록 중복", "충돌"))
        conflicts.push(code + " 두 목록 중복"); continue
      }
      if (blocked.has(code)) {
        const reason = sheets.some(sheet => list(sheet.confirmedItems).some(r => codeOf(r) === code)) ? "해지확정 이력"
          : sheets.some(sheet => list(sheet[hold ? "items" : "holdItems"]).some(r => codeOf(r) === code)) ? (hold ? "해지 진행 중" : "청구보류 중")
          : hold && sheets.some(sheet => list(sheet.releasedHoldItems).some(r => codeOf(r) === code)) ? "청구보류 해제 이력" : "다른 시트에 이미 등록"
        issues[kind].push(issue(kind, row, reason))
        skipped.push(code); continue
      }
      const matches = current.filter(item => codeOf(item) === code)
      const old = matches[0]
      const held = hold ? [] : activeHolds.filter(item => codeOf(item) === code)
      if (held.length && !upload.hold?.length) {
        issues[kind].push(issue(kind, row, "청구보류 중 · 두 목록이 있는 원장 필요"))
        skipped.push(code); continue
      }
      const moving = held[0]
      const moveId = str(moving?.id)
      if (matches.length > 1 || held.length > 1 || (moving && (old || !moveId ||
          activeHolds.filter(item => str(item.id) === moveId).length !== 1))) {
        issues[kind].push(issue(kind, row, "고객번호 중복 또는 이동 대상 불명확", "충돌"))
        conflicts.push(code + " 고객번호 또는 이동 대상 확인"); continue
      }
      const receivedDate = dashboardDate(row.receivedDate)
      const start = dashboardDate(row.month, hold)
      const endDate = dashboardDate(row.endDate, true)
      const fee = row.penalty?.replace(/[,원\s]/g, "")
      if (receivedDate === null || start === null || (!hold && !start && !old?.terminationDate) ||
          (hold && endDate === null) || (!hold && fee && !/^\d+$/.test(fee))) {
        issues[kind].push(issue(kind, row, receivedDate === null ? "접수일 형식 오류" : hold ? "보류 기간 형식 오류"
          : start === null || (!start && !old?.terminationDate) ? "해지일 누락 또는 형식 오류" : "위약금 형식 오류", "충돌"))
        conflicts.push(code + " 날짜 또는 위약금 확인"); continue
      }
      // Approve the transfer only after validating the destination, never on a skip or conflict.
      const previous = moving ?? old
      if (previous && (moving || str(previous.companyName) !== row.company)) {
        adjustments.push({ kind, code, previousCompany: str(previous.companyName), company: row.company,
          department: row.department || str(previous.departmentName), move: !!moving })
        if (moving) movedIds.add(moveId)
      }
      const fields = {
        companyName: row.company, receivedDate, manager: row.owner, departmentName: row.department, reason: row.reason, note: row.memo,
        ...(hold ? { startDate: start, endDate } : { terminationDate: start, penalty: fee ? Number(fee) : undefined }),
      }
      const populated = Object.fromEntries(Object.entries(fields).filter(([, v]) => v != null && v !== ""))
      if (old) {
        if (Object.entries(populated).some(([k, v]) => old[k] !== v)) updates.set(old, { ...old, ...populated })
        else count.unchanged++
      } else {
        additions.push({ id: kind + "-" + id + "-" + code, no: "0", customerId: code,
          ...fields, ...(hold ? {} : { selected: false, penalty: Number(fee || 0) }) })
      }
    }
    count.added = additions.length
    count.updated = updates.size
    count.total = current.length + additions.length
    if (hold) addedHolds.push(...additions)
    else addedRows.push(...additions)
    if (count.added || count.updated) next[key] = [...additions, ...current.map(item => updates.get(item) ?? item)]
    if (count.added) next[counter] = (Number(first[counter]) || 0) + count.added
  }
  const termination: Record<string, any> = { ...state, sheets: [next, ...sheets.slice(1)] }
  for (const [kind, ids, key, counter, deleted] of [
    ["termination", cancelled, "items", "weeklyTerminationCount", "deletedItemIds"],
    ["hold", cancelledHolds, "holdItems", "weeklyBillingHoldCount", "deletedHoldIds"],
  ] as const) {
    const moves = kind === "hold" ? movedIds : new Set<string>()
    if (!ids.size && !moves.size) continue
    const removed = missingSheetRows({ termination: state }, upload, kind).filter(row => ids.has(row.id))
    if (removed.length !== ids.size) throw new Error("삭제 대상이 변경됐습니다.")
    const removedIds = new Set([...ids, ...moves])
    next[key] = next[key].filter((row: any) => !removedIds.has(str(row.id)))
    counts[kind].total = next[key].length
    next[counter] = Math.max(0, Number(next[counter] ?? counts[kind].total + removedIds.size) - removedIds.size)
    termination[deleted] = { ...state[deleted], ...Object.fromEntries([...removedIds].map(key => [key, new Date().toISOString()])) }
  }
  return { termination, counts, skipped, conflicts, addedRows, addedHolds, issues, adjustments }
}

export function importRevision(raw: Record<string, string | null>) {
  return createHash("sha256").update(JSON.stringify(raw)).digest("hex")
}

export function contractChangeDetails(lines: AuditLine[], file = false) {
  return lines.filter(line => !line.counts).map(({ action, code, company, changes = [], reason }) => {
    const label = file && action === "삭제" ? "파일에서 빠짐" : action
    const detail = action === "수정"
      ? changes.map(([name, from, to]) => `${name}: ${from || "(빈칸)"} → ${to || "(빈칸)"}`).join(" / ")
      : reason || changes.find(([name]) => name === "부서")?.slice(1).find(Boolean)
    return { label, code, company, detail, edits: action === "수정" ? changes : undefined }
  })
}

// Termination and hold share tab numbers, even when only one list was uploaded.
export function archiveSheetLabels(items: ContractSnapshot[], kind: ArchiveKind) {
  return sheetLabels(items.filter(s => !s.deletedAt && (kind === "contracts"
    ? s.sources.contracts === "excel" : s.sources.termination === "excel" || s.sources.hold === "excel")),
    kind === "contracts" ? "contracts" : "pending")
}

// Compare uploaded rows, not the merged dashboard (which retains blanks and unapproved removals).
export function contractComparisons(items: ContractSnapshot[], kind: ArchiveKind = "contracts", allowed?: Set<string>, labels = archiveSheetLabels(items, kind)) {
  const history = items.filter(s => !s.deletedAt && s.sources[kind] === "excel")
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
  const prior = new Map(history.map((s, i) => [s.id, history[i + 1]]))
  return (rows: ArchiveRow[], sheet?: ContractSnapshot, replacing = false) => {
    const previous = replacing ? sheet : sheet ? prior.get(sheet.id) : history[0]
    if (!previous || previous.sources[kind] !== "excel") return { title: "첫 파일 · 비교할 이전 시트 없음", details: [] }
    // A transfer across the viewer's scope is neither a file addition nor a removal.
    const before = previous.sheets[kind]
    const hidden = allowed ? new Set([...before, ...rows].filter(r => !allowed.has(r.owner.trim())).map(r => contractCode(r.code))) : null
    const visible = (items: ArchiveRow[]) => hidden ? items.filter(r => !hidden.has(contractCode(r.code))) : items
    const lines = auditList(kind, visible(before), visible(rows))
    const { added, updated, removed } = lines[0].counts!
    const summary = added || updated || removed
      ? `추가 ${added}건 · 수정 ${updated}건 · 파일에서 빠짐 ${removed}건` : "변경 없음"
    const base = replacing ? "교체 전" : "직전 파일"
    const baseline = `${base} ${labels.get(previous.id)} 대비${allowed ? " (조회 범위 내)" : ""}`
    return { title: `${baseline} · ${summary}`, baseline, details: contractChangeDetails(lines, true) }
  }
}

export function pendingComparisons(items: ContractSnapshot[], upload: ImportSheets, replacing?: ContractSnapshot) {
  const labels = archiveSheetLabels(items, "termination")
  const compare = (kind: "termination" | "hold") => {
    const rows = upload[kind]
    if (!rows?.length || replacing?.sources[kind] === "deleted") return undefined
    return contractComparisons(items, kind, undefined, labels)(rows, replacing, !!replacing)
  }
  return { termination: compare("termination"), hold: compare("hold") }
}

// Compare the full sheets before restricting results by owner. A reassignment isn't a removal.
export function archiveDifferences(items: ContractSnapshot[], kind: ArchiveKind) {
  const result = new Map<string, import("./contract-workbook").ArchiveDifference[]>()
  const history = items.filter(s => !s.deletedAt && s.sources[kind] === "excel")
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
  for (const [i, sheet] of history.entries()) {
    const previous = history[i + 1]
    if (!previous || !sheet.sheets[kind].length) continue
    const seen = new Set(sheet.sheets[kind].map(row => contractCode(row.code)))
    for (const row of sheet.cancellations ?? []) if (row.kind === kind) seen.add(contractCode(row.code))
    const removed = []
    for (const row of previous.sheets[kind]) {
      const code = contractCode(row.code)
      if (!code || seen.has(code)) continue
      seen.add(code)
      removed.push({ kind, code, company: row.company, department: row.department, owner: row.owner })
    }
    if (removed.length) result.set(sheet.id, removed)
  }
  return result
}

export function removeArchiveSheet(snapshot: ContractSnapshot, kind: ArchiveKind, at: string, actor: string, together = false): ContractSnapshot {
  if (together) {
    if (kind === "contracts") throw new Error("신규계약은 함께 삭제할 수 없습니다.")
    return removeArchiveSheet(removeArchiveSheet(snapshot, kind, at, actor), kind === "hold" ? "termination" : "hold", at, actor)
  }
  if (snapshot.deletedAt || snapshot.sources[kind] !== "excel") throw new Error("삭제할 과거 시트가 없습니다.")
  const sources = { ...snapshot.sources, [kind]: "deleted" as const }
  return {
    ...snapshot, sources, updatedAt: at, updatedBy: actor,
    sheetDeletions: { ...snapshot.sheetDeletions, [kind]: { at, actor } },
    ...(!Object.values(sources).includes("excel") ? { deletedAt: at, deletedBy: actor } : {}),
  }
}

export function replaceArchiveSnapshot(snapshot: ContractSnapshot, upload: ImportSheets, meta: { at: string; actor: string; filename: string }): ContractSnapshot {
  const sheets = { ...snapshot.sheets }
  const sources = { ...snapshot.sources }
  const counts = { ...snapshot.counts }
  for (const kind of archiveKinds) {
    const rows = upload[kind]
    if (!rows?.length || sources[kind] === "deleted") continue
    sheets[kind] = rows
    sources[kind] = "excel"
    counts[kind] = rows.length
  }
  return { ...snapshot, sheets, sources, counts, filename: meta.filename, updatedAt: meta.at, updatedBy: meta.actor }
}

export function getCarryoverCandidates(book: AnnualBook | null, state: Record<string, any>, upload: ImportSheets) {
  if (!book) return []
  const year = book.activeYear
  const prior = book.years[String(year - 1)]
  const active = book.years[String(year)]
  if (!prior?.closedAt || !active || active.closedAt) return []
  const previous = prior.data?.typeAnalysis?.newReplacement?.records
  const current = active.data?.typeAnalysis?.newReplacement?.records
  if (!Array.isArray(previous) || !previous.length || !Array.isArray(current)) return []
  const reported = new Set([...previous, ...current].map(row => contractCode(row.idCode || row.customerId)))
  const liveIds = new Set(list(state.contracts).map(row => contractCode(row.idCode || row.customerId)))
  const integrated = [...list(state.collection?.integrated), ...list(state.collection?.longTerm)]
  return (upload.contracts ?? []).filter(row => {
    if (reported.has(row.code) || liveIds.has(row.code) || !new RegExp(`^(?:${year - 1}|${String(year - 1).slice(-2)})년\\s*(?:0?[1-9]|1[0-2])월$`).test(row.month)) return false
    return integrated.some(existing => contractCode(existing.idCode || existing.customerId) === row.code &&
      str(existing.companyName).replace(/\s/g, "") === row.company.replace(/\s/g, ""))
  })
}

export function appendCarryovers(book: AnnualBook, rows: ArchiveRow[], at: string): AnnualBook {
  const key = String(book.activeYear)
  const active = book.years[key]
  const data = active.data
  const analysis = data.typeAnalysis
  const records = analysis.newReplacement.records
  const date = `${key}.01.01`
  const additions = rows.map((row, i) => ({
    no: records.length + i + 1, date, idCode: row.code, companyName: row.company,
    departmentName: row.department, industry: row.industry, group: row.industry || "기타",
    recommender: row.owner, businessType: "기타", replacementType: row.replacement || "신규",
    note: [`${book.activeYear - 1}년 미반영 이월`, row.note].filter(Boolean).join(" · "),
    sourceId: `excel-carryover-${key}-${row.code}`,
  }))
  return { ...book, revision: book.revision + 1, years: { ...book.years, [key]: {
    ...active, data: { ...data, typeAnalysis: { ...analysis, sourceUpdatedAt: at, newReplacement: {
      ...analysis.newReplacement, records: [...records, ...additions],
    } } },
  } } }
}

export function getCarryoverCorrections(book: AnnualBook | null, state: Record<string, any>, snapshots: ContractSnapshot[]) {
  if (!book) return []
  const active = book.years[String(book.activeYear)]
  if (!active || active.closedAt) return []
  const records = list(active.data?.typeAnalysis?.newReplacement?.records)
  const live = new Set(list(state.contracts).map(row => contractCode(row.idCode || row.customerId)))
  const candidates: ArchiveRow[] = []
  for (const record of records) {
    const code = contractCode(record.idCode)
    if (!code || live.has(code) || record.sourceId !== `excel-carryover-${book.activeYear}-${code}`) continue
    if (records.filter(row => contractCode(row.idCode) === code).length !== 1) continue
    const original = snapshots.filter(item => !item.deletedAt && item.sources.contracts === "excel")
      .flatMap(item => item.sheets.contracts).find(row => row.code === code &&
        row.company === record.companyName && row.department === record.departmentName && row.owner === record.recommender)
    if (original) candidates.push(original)
  }
  return candidates
}

export function buildCarryoverCorrection(book: AnnualBook, state: Record<string, any>, rows: ArchiveRow[],
  meta: Pick<ContractSnapshot, "id" | "at" | "actor" | "filename">, user: { id: string; teamId: string },
  owners: { id: string; name: string; teamId: string }[]) {
  const plan = buildContractSnapshotPlan({ ...state, collection: {} }, { contracts: rows }, meta, user, owners)
  if (plan.summary.added !== rows.length) throw new Error("신규계약 목록이 변경되었습니다.")
  const key = String(book.activeYear)
  const active = book.years[key]
  const analysis = active.data.typeAnalysis
  const sourceIds = new Set(rows.map(row => `excel-carryover-${key}-${row.code}`))
  const records = analysis.newReplacement.records.filter((row: { sourceId?: string }) => !sourceIds.has(row.sourceId ?? ""))
  return { contracts: plan.contracts, annual: { ...book, revision: book.revision + 1, years: {
    ...book.years, [key]: { ...active, data: { ...active.data, typeAnalysis: {
      ...analysis, sourceUpdatedAt: meta.at, newReplacement: { ...analysis.newReplacement, records },
    } } },
  } } }
}
