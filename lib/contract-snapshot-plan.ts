import { createHash } from "node:crypto"
import type { AnnualBook } from "./annual-report"
import { archiveKinds, contractCode, type ArchiveKind, type ArchiveRow, type ContractSnapshot, type ImportSheets } from "./contract-workbook"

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
  let unchanged = 0
  let no = live.reduce((max, row) => Math.max(max, Number(row?.no) || 0), 0)
  for (const row of upload.contracts ?? []) {
    const matching = byCode.get(row.code) ?? []
    if (!matching.length && integrated.has(row.code)) { alreadyIntegrated++; continue }
    const current = matching[0]
    if (matching.length > 1 || (current && str(current.companyName).replace(/\s/g, "") !== row.company.replace(/\s/g, ""))) {
      conflicts.push(row.code)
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
  return { snapshot, contracts, summary: { added: additions.length, updated: updates.size, unchanged, alreadyIntegrated, conflicts } }
}

export function importRevision(raw: Record<string, string | null>) {
  return createHash("sha256").update(JSON.stringify(raw)).digest("hex")
}

export function replaceArchiveSnapshot(snapshot: ContractSnapshot, upload: ImportSheets, meta: { at: string; actor: string; filename: string }): ContractSnapshot {
  const sheets = { ...snapshot.sheets }
  const sources = { ...snapshot.sources }
  const counts = { ...snapshot.counts }
  for (const kind of archiveKinds) {
    const rows = upload[kind]
    if (!rows?.length) continue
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
