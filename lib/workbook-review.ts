import { archiveKinds, contractCode, type ArchiveDifference, type ContractSnapshot, type ImportSheets } from "./contract-workbook"
import { listNames, type AuditLine } from "./workbook-audit"
import { dashboardDate as dateKey } from "./contract-snapshot-plan"

export type ReviewFinding = { list: string; code: string; company: string; message: string }
export type ReviewInput = { list: string; company: string; department: string; industry: string; priorCompany?: string; priorDepartment?: string }
export type ReviewTarget = ReviewInput & { code: string }
export type ReviewResult = {
  checked: number
  flags: { index: number; field: "company" | "department" | "industry" }[]
  crmCleared?: number
  crmUnavailable?: boolean
}
export type PreviewReview = {
  rows: number
  findings: ReviewFinding[]
  counts: { list: string; moved: number; added: number; updated: number; missing: number }[]
  targets: ReviewTarget[]
  eligible: number
  ticket?: string
}

const clean = (value: unknown) => String(value ?? "").trim()
const normalize = (value: string) => value.replace(/\s+|㈜|\(주\)/g, "").toLowerCase()
const inputLimit = 48
const compact = (value: string) => clean(value).slice(0, inputLimit)

// Match registered spellings, never a fuzzy news alias or a truncated worker value.
function registeredName(value: string) {
  return value.normalize("NFKC").replace(/\s+/g, "").toLowerCase()
    .replace(/^(?:주식회사|\(주\))|(?:주식회사|\(주\))$/g, "")
}

export function filterCrmCompanyFlags(result: ReviewResult, rows: Pick<ReviewInput, "company">[],
  records: readonly { company: string }[] | undefined): ReviewResult {
  const registered = new Set<string>()
  for (const record of records ?? []) {
    const name = registeredName(record.company)
    if (name) registered.add(name)
  }
  if (!registered.size) return { ...result, crmUnavailable: true }
  const cleared = new Set<number>()
  const flags = result.flags.filter(({ index, field }) => {
    const company = rows[index]?.company
    if (field !== "company" || !company || company.length >= inputLimit || !registered.has(registeredName(company))) return true
    cleared.add(index)
    return false
  })
  return { checked: result.checked, flags, crmCleared: cleared.size }
}

// Propose a reference spelling only for a single edit in a reasonably distinctive name.
function similar(name: string, known: Map<string, string>) {
  const key = normalize(name)
  if (key.length < 4 || known.has(key)) return ""
  for (const [ref, display] of known) {
    if (Math.abs(ref.length - key.length) > 1 || ref[0] !== key[0]) continue
    let i = 0
    while (i < key.length && key[i] === ref[i]) i++
    if (key.slice(i + Number(key.length >= ref.length)) === ref.slice(i + Number(ref.length >= key.length))) return display
  }
  return ""
}

export function inspectWorkbook(upload: ImportSheets, lines: AuditLine[], candidates: ArchiveDifference[],
  state: Record<string, any>, snapshots: ContractSnapshot[]) {
  const review: PreviewReview = { rows: 0, findings: [], counts: [], targets: [], eligible: 0 }
  const tasks: { priority: number; target: ReviewTarget; input: ReviewInput }[] = []
  const sheet = state.termination?.sheets?.[0]
  for (const kind of archiveKinds) {
    const rows = upload[kind]
    if (!rows?.length) continue
    const list = listNames[kind]
    const live: Record<string, any>[] = (kind === "contracts" ? state.contracts : kind === "hold" ? sheet?.holdItems : sheet?.items) ?? []
    const byCode = new Map(live.map(r => [contractCode(r.idCode || r.customerId), r]))
    const held = new Map<string, Record<string, any>>()
    if (kind === "termination") for (const r of sheet?.holdItems ?? []) held.set(contractCode(r.customerId), r)
    const known = new Map<string, string>()
    const departments = new Map<string, Map<string, string>>()
    for (const r of live) {
      const key = normalize(clean(r.companyName))
      if (!key) continue
      known.set(key, clean(r.companyName))
      if (!departments.has(key)) departments.set(key, new Map())
      if (r.departmentName) departments.get(key)!.set(normalize(clean(r.departmentName)), clean(r.departmentName))
    }
    const relevant = lines.filter(line => line.list === list)
    const changes = new Map(relevant.filter(l => l.code).map(l => [l.code, l]))
    const counts = relevant.find(l => l.counts)?.counts
    review.rows += rows.length
    const moved = relevant.filter(l => l.action === "청구보류에서 이동").length
    review.counts.push({ list, moved, added: (counts?.added ?? 0) - moved, updated: counts?.updated ?? 0,
      missing: candidates.filter(c => c.kind === kind).length })
    const previous = snapshots.filter(s => !s.deletedAt && s.sources[kind] === "excel")
      .sort((a,b) => b.at.localeCompare(a.at))[0]?.sheets[kind]
    if (previous?.length && Math.abs(rows.length - previous.length) >= Math.max(5, previous.length * 0.25)) {
      review.findings.push({ list, code: "", company: "", message:
        "직전 파일 대비 25% 이상 증감 (" + previous.length + " → " + rows.length + "건). 파일 범위를 확인하세요." })
    }
    for (const row of rows) {
      const { code, company, department } = row
      const action = changes.get(code)
      const moving = action?.action === "청구보류에서 이동"
      const old = moving ? held.get(code) : byCode.get(code)
      const messages: string[] = []
      if (action?.reason) messages.push(action.reason)
      if (moving) messages.push("청구보류 → 해지 이동")
      if (!department && !old?.departmentName) messages.push("부서 미기재")
      if (!row.owner && !(old?.manager || old?.recommender)) messages.push("담당자 미기재")
      const owner = clean(old?.manager || old?.recommender)
      if (owner && row.owner && owner !== row.owner) messages.push("담당자 상이: " + owner + " → " + row.owner + (kind === "contracts" ? " (기존 담당자 유지)" : ""))
      const hold = kind === "hold"
      const start = row.month || clean(hold ? old?.startDate : kind === "contracts" ? old?.contractMonth : old?.terminationDate)
      const when = dateKey(start, kind !== "termination")
      if (kind === "contracts") {
        if (!when) messages.push("계약월 확인 필요")
      } else if (hold) {
        const end = dateKey(row.endDate || clean(old?.endDate), true)
        if (!when || !end) messages.push("보류 시작월·종료월 확인 필요")
        else if (end < when) messages.push("보류 종료월이 시작월보다 빠릅니다.")
      } else {
        const received = dateKey(row.receivedDate || clean(old?.receivedDate), false)
        if (!received || !when) messages.push("접수일·해지일 확인 필요")
        else if (when < received) messages.push("해지일이 접수일보다 빠릅니다.")
        const fee = Number(row.penalty?.replace(/[,원\s]/g, ""))
        const prior = Number(old?.penalty)
        if (fee > 0 && prior > 0 && Math.max(fee / prior, prior / fee) >= 10) messages.push("위약금이 기존 금액과 10배 이상 차이 납니다.")
      }
      const before = clean(old?.companyName)
      const priorCompany = before && before !== company ? before : !old ? similar(company, known) : ""
      const dept = clean(old?.departmentName)
      const priorDepartment = department && dept && dept !== department ? dept : !old ? similar(department, departments.get(normalize(company)) ?? new Map()) : ""
      if (priorCompany) messages.push((before ? "기존 회사명: " : "유사 회사명: ") + priorCompany)
      if (priorDepartment && department) messages.push((dept ? "부서 변경: " : "유사 부서: ") + priorDepartment + " → " + department)
      if (messages.length) review.findings.push({ list, code, company, message: messages.join(" · ") })
      if (!action || action.action === "제외") continue
      const target = { list, code, company, department, industry: row.industry, priorCompany, priorDepartment }
      // No internal keys, customer numbers, names of employees, notes or raw workbook in the worker payload.
      tasks.push({ priority: priorCompany || priorDepartment ? 2 : messages.length ? 1 : 0, target,
        input: { list, company: compact(company), department: compact(department), industry: compact(row.industry),
          priorCompany: compact(priorCompany), priorDepartment: compact(priorDepartment) } })
    }
  }
  review.eligible = tasks.length
  const selected = tasks.sort((a, b) => b.priority - a.priority).slice(0, 48)
  review.targets = selected.map(t => t.target)
  return { review, input: selected.map(t => t.input) }
}
