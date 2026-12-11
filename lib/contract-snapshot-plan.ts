import { createHash } from "node:crypto"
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
