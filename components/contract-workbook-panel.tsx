"use client"

import { useEffect, useRef, useState } from "react"
import { useWorkbookReview, WorkbookReviewPanel } from "./workbook-review-panel"
import type { PreviewReview } from "@/lib/workbook-review"
import { ArrowRight, Minus, Pencil, Plus, Download, FileSpreadsheet, Sheet, Trash2, Upload } from "lucide-react"
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import type { ArchiveKind, ArchiveRow, ContractSnapshot, SnapshotSummary } from "@/lib/contract-workbook"
import type { WorkbookHistoryEntry } from "@/lib/contract-activity-xlsx"
import type { PendingAdjustment } from "@/lib/contract-snapshot-plan"
import { groupSnapshotsByWeek, sheetLabels } from "@/lib/contract-snapshot-weeks"

const endpoint = "/api/contract-workbooks"
const tabs = [
  ["contracts", "신규계약"], ["termination", "해지"], ["hold", "청구보류"],
] as const
const date = new Intl.DateTimeFormat("ko-KR", { dateStyle: "short", timeZone: "Asia/Seoul" })
const fields = ["고객번호", "회사명", "부서", "업종", "계약월·일자", "담당자", "상태", "대체여부", "비고"]
const extraFields = { contracts: [], termination: ["접수일", "위약금"], hold: ["접수일", "종료월"] }
const button = "inline-flex min-h-9 items-center gap-2 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium hover:bg-slate-50 disabled:opacity-50"
type FileComparison = NonNullable<WorkbookHistoryEntry["comparison"]>
type ContractChange = FileComparison["details"][number]
const changeText = ({ label, code, company, detail }: ContractChange) => [label, code, company, detail].filter(Boolean).join(" · ")

type ListRows = Partial<Record<ArchiveKind, Record<string, unknown>[]>>
const codeKey = (code: unknown) => String(code ?? "").replace(/\s/g, "").toUpperCase()

// File changes are historical. Presence refers to the unfiltered, visible dashboard at lookup time.
function withCurrentStatus(comparison: FileComparison | undefined, kind: ArchiveKind, lookup: ListRows) {
  const rows = lookup[kind]
  if (!rows || !comparison?.details.some(row => row.label === "파일에서 빠짐")) return comparison
  const codes = new Set(rows.map(row => codeKey(kind === "contracts" ? row.idCode : row.customerId)))
  return { ...comparison, details: comparison.details.map(row =>
    row.label === "파일에서 빠짐" && codeKey(row.code)
      ? { ...row, currentStatus: codes.has(codeKey(row.code)) ? "현재 목록에 있음" : "현재 목록에 없음" }
      : row) }
}

const changeTypes = [
  { label: "추가", icon: Plus, tone: "bg-emerald-50 text-emerald-800" },
  { label: "수정", icon: Pencil, tone: "bg-blue-50 text-blue-800" },
  { label: "파일에서 빠짐", icon: Minus, tone: "bg-rose-50 text-rose-800" },
] as const

function ComparisonPanel({ comparison, heading, kind = "contracts" }: { comparison: FileComparison; heading: string; kind?: ArchiveKind }) {
  const [filter, setFilter] = useState("")
  const { details, baseline } = comparison
  const selected = details.some(row => row.label === filter) ? filter : ""
  const visible = selected ? details.filter(row => row.label === selected) : details
  const name = listName(kind)
  return <section aria-label={name + " 파일 비교"} className="min-w-0 shrink-0 border-b border-slate-200 bg-white text-sm">
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-slate-100 px-4 py-2.5">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <h3 className="font-bold text-slate-950">{name} 변경 이력</h3>
        <span className="text-xs text-slate-600">{heading}{baseline && " · " + baseline}</span>
      </div>
      {details.length ? <div role="group" aria-label={name + " 변경 유형"} className="flex flex-wrap items-center gap-1.5">
        {[{ label: "", icon: null, tone: "bg-slate-100 text-slate-800" }, ...changeTypes].map(({ label, icon: Icon, tone }) => {
          const count = label ? details.filter(row => row.label === label).length : details.length
          return <button key={label} type="button" aria-pressed={selected === label} disabled={!count}
            onClick={() => setFilter(selected === label ? "" : label)}
            className={"inline-flex min-h-9 items-center gap-1 rounded-md px-2 text-xs font-semibold tabular-nums enabled:hover:underline aria-pressed:ring-1 aria-pressed:ring-inset aria-pressed:ring-current " + (count ? tone : "bg-slate-50 text-slate-500")}>
            {Icon && <Icon size={13} aria-hidden/>}{label || "전체"} <b className="text-sm">{count}</b>
          </button>
        })}
      </div> : <span className="text-sm font-semibold text-slate-600">{baseline ? "변경 없음" : comparison.title}</span>}
    </div>
    {!!details.length && <ul key={selected} aria-label={name + " " + (selected || "전체") + " 변경 내역"}
      className="max-h-44 divide-y divide-slate-100 overflow-y-auto overscroll-contain">
      {visible.map(({ label, code, company, detail, edits, currentStatus }, i) =>
        <li key={i} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-2 [overflow-wrap:anywhere] hover:bg-slate-50">
          <span className={"w-24 shrink-0 rounded py-1 text-center text-xs font-bold " + (changeTypes.find(t => t.label === label)?.tone ?? "bg-slate-100")}>{label}</span>
          <span className="font-mono text-[13px] font-semibold text-slate-600">{code}</span>
          <strong className="text-slate-900">{company}</strong>
          {edits?.length ? <div className="min-w-0 flex-[1_1_16rem] space-y-1">
            {edits.map(([field, before, after], j) => <div key={j} className="flex flex-wrap items-center gap-x-2 whitespace-pre-wrap">
              <span className="text-xs font-semibold text-slate-600">{field}</span>
              <span className="text-slate-500"><span className="sr-only">변경 전 </span>{before || "(빈칸)"}</span>
              <ArrowRight size={15} aria-hidden className="text-slate-400"/>
              <strong className="text-blue-800"><span className="sr-only">변경 후 </span>{after || "(빈칸)"}</strong>
            </div>)}
          </div> : detail && <span className="whitespace-pre-wrap text-slate-600">{detail}</span>}
          {currentStatus && <span className={"ml-auto whitespace-nowrap text-xs font-semibold " + (currentStatus === "현재 목록에 있음" ? "text-amber-800" : "text-slate-600")}>{currentStatus}</span>}
        </li>)}
    </ul>}
  </section>
}

const pendingKinds = ["termination", "hold"] as const
type PendingComparisons = Partial<Record<typeof pendingKinds[number], FileComparison>>

function PendingChanges({ comparisons, heading }: {
  comparisons: PendingComparisons
  heading: (kind: typeof pendingKinds[number]) => string
}) {
  if (!comparisons.termination && !comparisons.hold) return null
  return <div className="grid shrink-0 gap-px bg-slate-200 lg:grid-flow-col lg:auto-cols-fr">
    {pendingKinds.map(kind => {
      const comparison = comparisons[kind]
      return comparison && <ComparisonPanel key={kind + heading(kind)} kind={kind} heading={heading(kind)} comparison={comparison}/>
    })}
  </div>
}

type Preview = {
  review?: PreviewReview
  comparisons?: PendingComparisons
  comparison?: FileComparison
  dashboardChanges?: ContractChange[]
  revision: string
  candidates?: ContractSnapshot["cancellations"]
  canRemove?: boolean
  termination?: Record<string, unknown>
  summary: { added: number; updated: number; unchanged: number; alreadyIntegrated: number; conflicts: string[]
    adjustments?: PendingAdjustment[]
    skipped?: string[]; counts?: Record<"termination" | "hold", { added: number; updated: number; unchanged: number; total: number }> }
  snapshot: SnapshotSummary
  carryovers: { code: string; company: string; department: string }[]
  carryoverYear?: number
  carried?: number
}

function changesFor(kind: ArchiveKind, sheet: Pick<SnapshotSummary, "cancellations" | "differences"> & { comparison?: FileComparison }) {
  const label = kind === "contracts" ? "신규취소" : kind === "termination" ? "해지취소" : "청구보류 해제"
  const section = (title: string, rows: SnapshotSummary["differences"]) => {
    const matches = rows?.filter(row => row.kind === kind) ?? []
    return matches.length ? [`변경사항 (${title}) · ${matches.length}건`,
      ...matches.map(r => [r.code, r.company, r.department].filter(Boolean).join(" · "))] : []
  }
  const { comparison } = sheet
  if (comparison) {
    const title = kind === "contracts" ? comparison.title : `[${listName(kind)}] ${comparison.title}`
    return [title, ...comparison.details.map(changeText), ...section(listName(kind) + " 대시보드에서 제거", sheet.cancellations)]
  }
  return [...section(label + "건", sheet.cancellations), ...section(label + " 후보", sheet.differences)]
}
async function responseData<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => null)
  if (!response.ok || !body) throw new Error(body?.error || "엑셀 요청을 처리하지 못했습니다.")
  return body
}
const values = (row: ContractSnapshot["sheets"]["contracts"][number], kind: ArchiveKind) =>
  [row.code, row.company, row.department, row.industry, row.month, row.owner, row.status, row.replacement, row.note,
    ...(kind === "contracts" ? [] : [row.receivedDate || "", (kind === "termination" ? row.penalty : row.endDate) || ""])]

const asText = (value: unknown) => String(value ?? "")
function liveExportRow(row: Record<string, unknown>, kind: ArchiveKind): ArchiveRow {
  const contract = kind === "contracts"
  return {
    code: asText(contract ? row.idCode : row.customerId), company: asText(row.companyName),
    department: asText(row.departmentName), industry: asText(row.industry),
    month: asText(contract ? row.contractMonth : kind === "hold" ? row.startDate : row.terminationDate),
    owner: asText(contract ? row.recommender : row.manager),
    status: contract ? asText(row.documentStatus) : kind === "hold" ? "청구보류" : "해지 진행",
    replacement: contract ? asText(row.replacementType) : "",
    note: [contract ? "" : asText(row.reason), asText(row.note)].filter(Boolean).join(" · "),
    reason: asText(row.reason), memo: asText(row.note),
    receivedDate: asText(row.receivedDate), endDate: asText(row.endDate), penalty: asText(row.penalty),
  }
}

const rowKey = (row: { kind: ArchiveKind; id: string }) => row.kind + ":" + row.id
const listName = (kind: ArchiveKind) => tabs.find(([key]) => key === kind)![1]
type HistorySheet = Pick<SnapshotSummary, "id" | "at" | "updatedAt" | "cancellations" | "differences"> & { comparison?: FileComparison; paired: boolean; label: string; count: number; rows?: ArchiveRow[] }
type GridSheet = HistorySheet & { hold?: HistorySheet; holdOnly?: boolean }

function combineHistory(terminations: HistorySheet[], holds: HistorySheet[]): GridSheet[] {
  const byId = new Map<string, GridSheet>(terminations.map(sheet => [sheet.id, { ...sheet }]))
  for (const hold of holds) {
    const sheet = byId.get(hold.id)
    if (sheet) {
      if (sheet.updatedAt !== hold.updatedAt || sheet.label !== hold.label || !sheet.paired || !hold.paired)
        throw new Error("시트가 변경되었습니다. 다시 조회해주세요.")
      sheet.hold = hold
    } else {
      byId.set(hold.id, { ...hold, holdOnly: true, rows: [], count: 0, hold })
    }
  }
  const result = [...byId.values()]
  if (result.some(sheet => sheet.paired && (!sheet.hold || sheet.holdOnly)))
    throw new Error("시트가 변경되었습니다. 다시 조회해주세요.")
  return result.sort((a,b) => Date.parse(b.at) - Date.parse(a.at))
}
const sheetColumns: Record<ArchiveKind, [keyof ArchiveRow, string][]> = {
  contracts: [["company","회사명"],["department","부서"],["code","ID"],["industry","업종"],["month","계약월"],["status","계약서 회수"],["owner","권유자"],["replacement","대체여부"],["note","비고"]],
  termination: [["receivedDate","접수일"],["owner","담당자"],["code","고객번호"],["company","고객사"],["department","고객 부서"],["month","해지일"],["penalty","위약금"],["note","해지 사유 · 비고"]],
  hold: [["receivedDate","접수일"],["owner","담당자"],["code","고객번호"],["company","고객사"],["department","고객 부서"],["month","시작일"],["endDate","종료일"],["note","보류 사유 · 비고"]],
}

function saveWorkbook(data: Uint8Array, filename: string) {
  const url = URL.createObjectURL(new Blob([new Uint8Array(data)], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }))
  const link = document.createElement("a")
  link.href = url
  link.download = filename
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function matchesRow(row: ArchiveRow, kind: ArchiveKind, owner: string, term: string) {
  return (!owner || owner === row.owner) && (!term || sheetColumns[kind].some(([key]) => asText(row[key]).toLowerCase().includes(term)))
}

async function pendingDownload(current: Partial<Record<ArchiveKind, Record<string, unknown>[]>>, ids?: string[], single = false, owner = "", term = "", lookup: ListRows = {}) {
  const { pendingSheet } = await import("@/lib/contract-workbook")
  const { buildWorksheetsXlsx, buildArchiveWorkbook } = await import("@/lib/contract-activity-xlsx")
  const log: WorkbookHistoryEntry[] = []
  const live = (key: ArchiveKind) => (current[key] ?? []).map(row => liveExportRow(row, key)).filter(row => matchesRow(row, key, owner, term))
  const sheets = single && ids?.length ? [] : [pendingSheet("해지·청구보류", live("termination"), live("hold"))]
  if (!single || ids?.length) {
    const get = async (kind: ArchiveKind, id?: string) => {
      const params = new URLSearchParams({ sheet: kind, bundle: "1" })
      if (id) params.set("id", id)
      const body = await responseData<{ sheets: HistorySheet[] }>(await fetch(endpoint + "?" + params, { cache: "no-store" }))
      return body.sheets
    }
    const [top, bottom] = await Promise.all([get("termination", single ? ids?.[0] : undefined), get("hold", single ? ids?.[0] : undefined)])
    const byId = (rows: HistorySheet[]) => new Map(rows.map(s => [s.id,s]))
    const a = byId(top), b = byId(bottom)
    const items = combineHistory(top, bottom)
    const chosen = ids?.length ? items.filter(s => ids.includes(s.id)) : items
    if (ids?.length && chosen.length !== ids.length) throw new Error("선택한 시트가 변경됐습니다. 다시 확인해주세요.")
    const read = async (kind: ArchiveKind, s?: HistorySheet) => {
      if (!s || s.rows) return s
      const full = (await get(kind, s.id))[0]
      if (!full?.rows || full.updatedAt !== s.updatedAt || full.label !== s.label) throw new Error("시트가 변경됐습니다. 다시 확인해주세요.")
      return full
    }
    for (const item of chosen) {
      const t = await read("termination", a.get(item.id))
      const h = await read("hold", b.get(item.id))
      if (t && h && (t.updatedAt !== h.updatedAt || t.label !== h.label)) throw new Error("시트가 변경됐습니다. 다시 확인해주세요.")
      if (t) log.push({ list: listName("termination"), ...t, comparison: withCurrentStatus(t.comparison, "termination", lookup) })
      if (h) log.push({ list: listName("hold"), ...h, comparison: withCurrentStatus(h.comparison, "hold", lookup) })
      sheets.push(pendingSheet(single ? "해지·청구보류" : item.label,
        t?.rows?.filter(row => matchesRow(row, "termination", owner, term)),
        h?.rows?.filter(row => matchesRow(row, "hold", owner, term)),
        [...(t ? changesFor("termination", t) : []), ...(h ? changesFor("hold", h) : [])]))
    }
    if (single) return saveWorkbook(buildWorksheetsXlsx(sheets), "해지_청구보류_" + chosen[0].label + ".xlsx")
  }
  saveWorkbook(buildArchiveWorkbook(sheets, log), single ? "해지_청구보류_현재목록.xlsx" : "해지_청구보류_통합.xlsx")
}

function HistoryGrid({ kind, currentRows, lookupRows, onDelete, busy, onDownloadAll }: {
  kind: ArchiveKind; currentRows: ListRows; lookupRows: ListRows
  onDelete?: (sheet: HistorySheet, list: ArchiveKind) => Promise<void>; busy: boolean
  onDownloadAll: () => Promise<void>
}) {
  const [history, setHistory] = useState<GridSheet[]>([])
  const [id, setId] = useState("")
  const cache = useRef(new Map<string, GridSheet>())
  const [active, setActive] = useState<GridSheet>()
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState(false)
  const [scope, setScope] = useState("")
  const [query, setQuery] = useState("")
  const [owner, setOwner] = useState("")
  const [error, setError] = useState("")
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    if (id ? cache.current.has(id) : scope) return
    const controller = new AbortController()
    setError("")
    const read = async (list: ArchiveKind) => {
      const url = endpoint + "?sheet=" + list + (id ? "&id=" + encodeURIComponent(id) : "")
      return responseData<{ sheets: HistorySheet[]; scope: string }>(
        await fetch(url, { cache: "no-store", signal: controller.signal }))
    }
    Promise.all([read(kind), kind === "termination" ? read("hold") : undefined])
      .then(([main, holds]) => {
        if (controller.signal.aborted) return
        const sheets: GridSheet[] = holds ? combineHistory(main.sheets, holds.sheets) : main.sheets
        setScope(main.scope)
        const sheet = sheets[0]
        if (id && !sheet?.rows) throw new Error("시트가 삭제되었습니다. 창을 다시 열어주세요.")
        if (sheet?.rows && (!sheet.hold || sheet.hold.rows)) {
          cache.current.set(sheet.id, sheet)
          setActive(sheet)
          if (cache.current.size > 8) cache.current.delete(cache.current.keys().next().value!)
        }
        const summary = (item: GridSheet) => ({ ...item, rows: undefined, hold: item.hold && { ...item.hold, rows: undefined } })
        setHistory(prev => id ? prev.map(item => item.id === id ? summary(sheet) : item) : sheets.map(summary))
      })
      .catch(reason => { if (!controller.signal.aborted) setError(reason.message) })
    return () => controller.abort()
  }, [kind, id, retry, scope])
  const rows = !id ? (currentRows[kind] ?? []).map(row => liveExportRow(row, kind)) : active?.id === id ? active.rows ?? [] : []
  const columns = sheetColumns[kind]
  const term = query.trim().toLowerCase()
  const visible = rows.map((row,i) => ({row, no:i+1})).filter(({row}) => matchesRow(row, kind, owner, term))
  const holds = kind !== "termination" ? [] : !id ? (currentRows.hold ?? []).map(row => liveExportRow(row, "hold"))
    : active?.id === id ? active.hold?.rows ?? [] : []
  const holdVisible = holds.map((row,i) => ({row, no:i+1})).filter(({row}) => matchesRow(row, "hold", owner, term))
  async function exportSheet() {
    if (!visible.length && kind === "contracts") return
    setExporting(true)
    setExportError(false)
    try {
      if (kind !== "contracts") return await pendingDownload(currentRows, id ? [id] : [], true, owner, term)
      const { buildWorksheetsXlsx } = await import("@/lib/contract-activity-xlsx")
      const title = tabs.find(([key]) => key === kind)![1]
      const stamp = id && active ? active.label : date.format(new Date())
      const data = buildWorksheetsXlsx([{
        changes: id && active?.id === id ? changesFor(kind, active) : [],
        name: title,
        values: [["No.", ...columns.map(([,label]) => label)], ...visible.map(({no,row}) =>
          [String(no), ...columns.map(([key]) => asText(row[key]))])],
        widths: [8, ...columns.map(([key]) => key === "note" ? 42 : key === "company" || key === "department" ? 28 : 16)],
      }])
      saveWorkbook(data, `${title}_${id ? "과거시트" : "현재목록"}_${stamp}${term || owner ? "_필터" : ""}.xlsx`)
    } catch { setExportError(true) }
    finally { setExporting(false) }
  }
  function section(list: ArchiveKind, total: number, visible: typeof holdVisible, sheet?: HistorySheet) {
    const columns = sheetColumns[list]
    const missing = !!id && !sheet
    const changes = sheet ? changesFor(list, sheet.comparison ? { cancellations: sheet.cancellations } : sheet) : []
    return <section aria-label={listName(list)} className={missing ? "shrink-0" : "flex min-h-40 flex-1 flex-col"}>
      <div className="flex shrink-0 items-center gap-3 border-y bg-slate-50 px-4 py-2 text-sm">
        <strong>{listName(list)}</strong>
        <span className="text-slate-600">{id && (scope === "own" ? "본인 담당 · " : scope === "team" ? "팀 담당 · " : "")}
          {missing ? "저장된 시트 없음" : `${visible.length} / ${total}건`}</span>
        <div className="ml-auto max-h-24 min-w-0 overflow-auto whitespace-pre-wrap break-words text-right font-semibold text-red-700">
          {changes.map((line,i) => <div key={i}>{line}</div>)}
        </div>
        {sheet && onDelete && <button type="button" aria-label={listName(list)+" 시트 삭제"}
          className="inline-flex shrink-0 items-center gap-1 rounded-md border border-rose-200 bg-white px-2 py-1 text-rose-700 hover:bg-rose-50"
          disabled={busy || exporting} onClick={() => void onDelete(sheet, list)}>
          <Trash2 size={15}/>시트 삭제
        </button>}
      </div>
      {!missing && <div className="min-h-0 flex-1 overflow-auto overscroll-contain">
        {!visible.length ? <p className="p-5">조회 조건에 해당하는 행이 없습니다.</p>
      : <table className="w-full border-separate border-spacing-0 whitespace-nowrap text-left text-sm">
        <thead className="sticky top-0 z-10 bg-slate-100"><tr>{["No.",...columns.map(c=>c[1])].map((label,i)=>
          <th scope="col" key={label} className={`border-b border-r bg-slate-100 px-3 py-2 ${i===0?"sticky left-0":""}`}>{label}</th>)}</tr></thead>
        <tbody>{visible.map(({row,no})=><tr key={no} className="text-slate-800 hover:bg-emerald-50">
          <th scope="row" className="sticky left-0 border-b border-r bg-slate-50 px-3 text-right font-normal tabular-nums text-slate-500">{no}</th>
          {columns.map(([key])=><td key={key} className={`border-b border-r border-slate-200 px-3 py-2 ${key==="code"?"font-medium tabular-nums text-blue-800":key==="penalty"?"text-right tabular-nums":""}`}>{row[key]}</td>)}
        </tr>)}</tbody>
      </table>}
      </div>}
    </section>
  }
  const compared = kind === "contracts" ? (id ? active : history[0]) : undefined
  const contractComparison = withCurrentStatus(compared?.comparison, "contracts", lookupRows)
  // The most recent saved sheet can differ by list after a partial upload or sheet removal.
  const pendingSheets = kind === "termination" ? {
    termination: id ? (active?.holdOnly ? undefined : active) : history.find(s => !s.holdOnly),
    hold: id ? active?.hold : history.find(s => s.hold)?.hold,
  } : undefined
  return <div className="flex min-h-0 flex-1 flex-col">
    <div className="flex flex-wrap items-center gap-2 border-b px-4 py-3 text-sm">
      <strong>{!id ? "현재 목록" : active?.id === id && active.label}</strong>
      <span className="text-xs text-slate-500">읽기 전용</span>
      {id && active?.id === id && active.updatedAt && <span>교체 {date.format(new Date(active.updatedAt))}</span>}
      <select aria-label="담당자" className="ml-auto h-9 rounded border px-2" value={owner} onChange={e=>setOwner(e.target.value)}>
        <option value="">담당자 전체</option>
        {Array.from(new Set([...rows,...holds].map(r=>r.owner).filter(Boolean))).sort().map(name=><option key={name}>{name}</option>)}
      </select>
      <input type="search" aria-label="시트 검색" placeholder="고객번호, 회사명, 부서 검색" className="h-9 min-w-0 max-w-full rounded border px-3" value={query} onChange={e=>setQuery(e.target.value)} />
      <button type="button" className={button} disabled={busy || exporting || !!(id && active?.id !== id) || (!visible.length && !holdVisible.length)} onClick={exportSheet}>
        <Download size={15} aria-hidden="true"/>{exporting ? "준비 중" : term || owner ? "검색 결과만" : "현재 시트만"}
      </button>
      <button type="button" className="inline-flex min-h-10 items-center gap-2 rounded-md bg-emerald-700 px-3 font-semibold text-white hover:bg-emerald-800 disabled:opacity-50" disabled={busy || exporting} onClick={() => void onDownloadAll()}>
        <FileSpreadsheet size={16} aria-hidden="true"/>전체 시트 다운로드
      </button>
      {exportError && <span role="alert" className="text-rose-700">엑셀 생성 실패 · 다시 시도해주세요.</span>}
    </div>
    <div key={id} className="flex min-h-0 flex-1 flex-col overflow-auto overscroll-contain">
      {error && <p role="alert" className="p-3 text-sm text-rose-700">{error} <button className={button} onClick={()=>setRetry(v=>v+1)}>다시 시도</button></p>}
      {id && active?.id !== id ? !error && <p role="status" className="p-5">시트 불러오는 중…</p>
      : <>
        {compared && contractComparison && <ComparisonPanel key={compared.id} comparison={contractComparison}
          heading={`${id ? "선택한 시트" : "최근 업로드"} ${compared.label}`}/>}
        {pendingSheets && <PendingChanges comparisons={{
          termination: withCurrentStatus(pendingSheets.termination?.comparison, "termination", lookupRows),
          hold: withCurrentStatus(pendingSheets.hold?.comparison, "hold", lookupRows),
        }} heading={key => `${id ? "선택한 시트" : "최근 업로드"} ${pendingSheets[key]?.label}`}/>}
        {section(kind, rows.length, visible, id && !active?.holdOnly ? active : undefined)}
        {kind === "termination" && section("hold", holds.length, holdVisible, id ? active?.hold : undefined)}
      </>}
    </div>
    <div className="flex shrink-0 overflow-x-auto border-t bg-slate-100" role="group" aria-label="시트 선택">
      <button type="button" aria-pressed={!id} onClick={() => {
        if (id) { setId(""); setOwner(""); setQuery(""); setError(""); setExportError(false) }
      }} className="sticky left-0 inline-flex shrink-0 items-center gap-2 border-r border-b-2 border-b-transparent bg-slate-100 px-4 py-3 text-sm hover:bg-white aria-pressed:border-b-emerald-600 aria-pressed:bg-white aria-pressed:font-semibold aria-pressed:text-emerald-800">
        <Sheet size={15}/>현재 목록{kind === "contracts" && ` · ${currentRows[kind]?.length ?? 0}건`}
      </button>
      {!scope && !error && <span className="self-center whitespace-nowrap px-4 text-sm text-slate-500">과거 시트 조회 중…</span>}
      {scope && !history.length && <span className="self-center whitespace-nowrap px-4 text-sm text-slate-500">저장된 과거 시트 없음</span>}
      {history.map(item=><button type="button" key={item.id} aria-pressed={item.id===id}
        onClick={event=>{if(item.id!==id){
          event.currentTarget.scrollIntoView({block:"nearest",inline:"nearest"})
          const cached = cache.current.get(item.id)
          if (cached) {
            cache.current.delete(item.id)
            cache.current.set(item.id, cached)
          }
          setError("");setExportError(false);setActive(cached);setId(item.id);setOwner("");setQuery("")
        }}}
        className="shrink-0 border-r border-b-2 border-b-transparent px-4 py-3 text-sm hover:bg-white aria-pressed:border-b-emerald-600 aria-pressed:bg-white aria-pressed:font-semibold aria-pressed:text-emerald-800">
        {item.label}{kind === "contracts" && ` · ${item.count}건`}
      </button>)}
    </div>
  </div>
}

const workbookActions = [
  { mode: "history", label: "시트 보기", icon: Sheet },
  { mode: "download", label: "내리기", icon: Download },
  { mode: "upload", label: "올리기", icon: Upload },
] as const


export function ContractWorkbookPanel({ canUpload, canViewArchives, initialKind, currentRows, lookupRows, onPendingSaved, saving }: {
  onPendingSaved: (termination: Record<string, unknown>) => void
  saving: boolean
  canUpload: boolean
  canViewArchives: boolean
  initialKind: "contracts" | "termination"
  currentRows: ListRows
  lookupRows: ListRows
}) {
  const contextTabs = tabs.filter(([key]) => initialKind === "contracts" ? key === "contracts" : key !== "contracts")
  const input = useRef<HTMLInputElement>(null)
  const [open, setOpen] = useState(false)
  const [mode, setMode] = useState<(typeof workbookActions)[number]["mode"]>("history")
  const [kind, setKind] = useState<ArchiveKind>(initialKind)
  const [snapshots, setSnapshots] = useState<SnapshotSummary[]>([])
  const [selected, setSelected] = useState<Record<string, ContractSnapshot>>({})
  const [loadingId, setLoadingId] = useState("")
  const [historyLoading, setHistoryLoading] = useState(false)
  const [file, setFile] = useState<File | null>(null)
  const [preview, setPreview] = useState<Preview | null>(null)
  const aiReview = useWorkbookReview(open && mode === "upload" ? preview?.review : undefined)
  const [cancelIds, setCancelIds] = useState<string[]>([])
  const [reviewed, setReviewed] = useState(false)
  const adjustments = preview?.summary?.adjustments ?? []
  const moves = adjustments.filter(row => row.move).length
  const correctionsCount = adjustments.filter(row => row.previousCompany !== row.company).length
  const moveBlocked = moves > 0 && !preview?.canRemove
  const [deleting, setDeleting] = useState<{ kind: ArchiveKind; snapshot: HistorySheet | SnapshotSummary; title: string; paired: boolean } | null>(null)
  const [together, setTogether] = useState(false)
  const [carrySelection, setCarrySelection] = useState<string[]>([])
  const [replacement, setReplacement] = useState<SnapshotSummary | null>(null)
  const [dragging, setDragging] = useState(false)
  const [corrections, setCorrections] = useState<Preview["carryovers"]>([])
  const [correctionCodes, setCorrectionCodes] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")

  useEffect(() => {
    if (!open || mode !== "download" || !canViewArchives) return
    const controller = new AbortController()
    setHistoryLoading(true)
    fetch(endpoint, { cache: "no-store", signal: controller.signal })
      .then(responseData<{ snapshots: SnapshotSummary[] }>)
      .then(body => setSnapshots(body.snapshots))
      .catch(reason => { if (!controller.signal.aborted) setError(reason.message) })
      .finally(() => { if (!controller.signal.aborted) setHistoryLoading(false) })
    if (canUpload && initialKind === "contracts") fetch(`${endpoint}?id=carryover-corrections`, { cache: "no-store", signal: controller.signal })
      .then(responseData<{ candidates: Preview["carryovers"] }>)
      .then(body => setCorrections(body.candidates))
      .catch(() => {})
    return () => controller.abort()
  }, [open, mode, canUpload, canViewArchives, initialKind])

  async function correctCarryovers() {
    if (!window.confirm(`선택한 ${correctionCodes.length}건을 신규계약 리스트에 추가하고, 올해 유형분석의 기존 이월 행만 취소할까요?`)) return
    setBusy(true); setError(""); setNotice("")
    try {
      const result = await responseData<{ count: number }>(await fetch(endpoint, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ codes: correctionCodes }),
      }))
      setNotice(`신규계약 리스트로 ${result.count}건 정정했습니다.`)
      setCorrections(prev => prev.filter(row => !correctionCodes.includes(row.code)))
      setCorrectionCodes([])
    } catch (reason) { setError(reason instanceof Error ? reason.message : "이월 정정에 실패했습니다.") }
    finally { setBusy(false) }
  }

  const target = open && mode === "upload" ? replacement : null
  function selectWorkbook(files: File[]) {
    if (!canUpload || busy) return
    setOpen(true)
    setMode("upload")
    setReplacement(target)
    setNotice("")
    setPreview(null)
    setFile(null)
    setCarrySelection([])
    if (files.length !== 1) return setError("엑셀 파일을 한 번에 하나만 선택해주세요.")
    const source = files[0]
    if (!/\.xls[mx]$/i.test(source.name)) return setError(".xlsx 또는 .xlsm 파일만 올릴 수 있습니다.")
    if (!source.size || source.size > 3 * 1024 * 1024) return setError("빈 파일이 아닌 3MB 이하의 엑셀 파일을 선택해주세요.")
    void upload("preview", source)
  }

  const dropEvents = {
    onDragOver(event: React.DragEvent<HTMLElement>) {
      if (!event.dataTransfer.types.includes("Files")) return
      event.preventDefault()
      event.stopPropagation()
      event.dataTransfer.dropEffect = canUpload && !busy ? "copy" : "none"
      setDragging(canUpload && !busy)
    },
    onDragLeave(event: React.DragEvent<HTMLElement>) {
      if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) setDragging(false)
    },
    onDrop(event: React.DragEvent<HTMLElement>) {
      if (!event.dataTransfer.types.includes("Files")) return
      event.preventDefault()
      event.stopPropagation()
      setDragging(false)
      selectWorkbook(Array.from(event.dataTransfer.files))
    },
  }

  async function upload(mode: "preview" | "commit", source: File) {
    if (mode === "preview") { setCancelIds([]); setPreview(null); setReviewed(false) }
    if (mode === "commit" && preview && !target && (preview.candidates?.length || adjustments.length || aiReview.warning)) {
      if ((adjustments.length && !reviewed) || moveBlocked) return
      const candidates = preview.candidates ?? []
      const removing = candidates.filter(row => cancelIds.includes(rowKey(row)))
      const names = removing.map(row => [listName(row.kind), row.code, row.company, row.department].join(" · "))
      const confirmation = [
        aiReview.warning,
        adjustments.length ? `회사명 정정 ${correctionsCount}건 · 청구보류 → 해지 이동 ${moves}건` : "",
        candidates.length ? `원장에 없는 ${candidates.length}건 중 ${removing.length}건 제거 · ${candidates.length - removing.length}건 유지` : "",
        ...names,
        "반영하고 스냅샷을 저장할까요?",
      ]
      if (!window.confirm(confirmation.filter(Boolean).join("\n"))) return
    }
    setBusy(true)
    setError("")
    setNotice("")
    if (mode === "preview") setFile(source)
    const form = new FormData()
    form.set("file", source)
    form.set("scope", initialKind)
    form.set("mode", target ? `replace-${mode}` : mode)
    if (target) form.set("snapshotId", target.id)
    if (mode === "commit" && preview) {
      form.set("revision", preview.revision)
      if (adjustments.length && reviewed) form.set("reviewedAdjustments", preview.revision)
      for (const row of preview.candidates ?? []) {
        if (cancelIds.includes(rowKey(row))) form.append(row.kind === "hold" ? "cancelHoldId" : "cancelId", row.id)
      }
      for (const code of carrySelection) form.append("carryover", code)
    }
    try {
      const result = await responseData<Preview>(await fetch(endpoint, { method: "POST", body: form }))
      setPreview(result)
      if (mode === "commit") {
        setSnapshots(prev => [result.snapshot, ...prev.filter(item => item.id !== result.snapshot.id)])
        setSelected(prev => Object.fromEntries(Object.entries(prev).filter(([id]) => id !== result.snapshot.id)))
        setFile(null)
        if (result.termination) onPendingSaved(result.termination)
        setNotice(result.summary?.counts ? `반영 완료 · 해지 ${result.summary.counts.termination.total}건 · 청구보류 ${result.summary.counts.hold.total}건 · 제외 ${result.summary.skipped?.length ?? 0}건`
          : replacement ? "스냅샷을 교체했습니다. 기존 계약과 유형분석은 변경되지 않았습니다."
          : `대시보드 반영 완료 · 추가 ${result.summary.added}건 · 수정 ${result.summary.updated}건 · 제거 ${result.snapshot.cancellations?.length ?? 0}건 · 유형분석 이월 ${result.carried ?? 0}건 · 스냅샷 저장 완료`)
        setReplacement(null)
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "파일을 처리하지 못했습니다.")
    } finally { setBusy(false) }
  }

  const [historyVersion, setHistoryVersion] = useState(0)
  const labels = sheetLabels(snapshots.filter(s => contextTabs.some(([key]) => s.sources[key] === "excel")))
  async function deleteSnapshot(snapshot: HistorySheet | SnapshotSummary, target = kind) {
    const kind = target
    const label = tabs.find(([key]) => key === kind)?.[1]
    const count = "counts" in snapshot ? snapshot.counts[kind] : snapshot.count
    const title = `${label} · ${"label" in snapshot ? snapshot.label : labels.get(snapshot.id)} · ${count}건`
    if (busy || !canUpload) return
    const paired = kind !== "contracts" && ("paired" in snapshot ? snapshot.paired :
      snapshot.sources.termination === "excel" && snapshot.sources.hold === "excel")
    setTogether(false)
    setDeleting({ kind, snapshot, title, paired })
  }

  async function confirmDelete() {
    if (!deleting || busy || !canUpload) return
    const { kind, snapshot, title, paired } = deleting
    setDeleting(null)
    setBusy(true)
    setError("")
    setNotice("")
    try {
      const params = new URLSearchParams({ id: snapshot.id, sheet: kind, version: snapshot.updatedAt || snapshot.at })
      if (paired && together) params.set("together", "1")
      const { remaining } = await responseData<{ remaining: SnapshotSummary | null }>(
        await fetch(`${endpoint}?${params}`, { method: "DELETE" }))
      setSnapshots(prev => prev.flatMap(item => item.id !== snapshot.id ? [item] : remaining ? [remaining] : []))
      setHistoryVersion(v => v + 1)
      setNotice(title + (paired && together ? " · 해지와 청구보류 시트를 함께 삭제했습니다." : " 시트를 삭제했습니다."))
      if (replacement?.id === snapshot.id) { setReplacement(null); setFile(null); setPreview(null) }
      setSelected(prev => Object.fromEntries(Object.entries(prev).filter(([id]) => id !== snapshot.id)))
    } catch (reason) { setError(reason instanceof Error ? reason.message : "스냅샷을 삭제하지 못했습니다.") }
    finally { setBusy(false) }
  }

  async function toggle(id: string) {
    if (selected[id]) {
      setSelected(prev => Object.fromEntries(Object.entries(prev).filter(([key]) => key !== id)))
      return
    }
    setError("")
    setLoadingId(id)
    try {
      const { snapshot } = await responseData<{ snapshot: ContractSnapshot }>(await fetch(`${endpoint}?id=${encodeURIComponent(id)}`, { cache: "no-store" }))
      setSelected(prev => ({ ...prev, [id]: snapshot }))
    } catch (reason) { setError(reason instanceof Error ? reason.message : "스냅샷을 불러오지 못했습니다.") }
    finally { setLoadingId("") }
  }

  async function download(list: ArchiveKind, ids: string[] = []) {
    setBusy(true)
    setError("")
    try {
      if (list !== "contracts") return await pendingDownload(currentRows, ids, false, "", "", lookupRows)
      const { buildArchiveWorkbook } = await import("@/lib/contract-activity-xlsx")
      const log: WorkbookHistoryEntry[] = []
      const title = tabs.find(([key]) => key === list)![1]
      const makeSheet = (name: string, rows: ArchiveRow[], changes: string[] = []) => ({
        name, changes, values: [[...fields, ...extraFields[list]], ...rows.map(row => values(row, list))],
        widths: [16, 27, 28, 16, 18, 15, 15, 14, 40, ...extraFields[list].map(() => 17)],
      })
      const sheets = [makeSheet(title, (currentRows[list] ?? []).map(row => liveExportRow(row, list)))]
      const get = async (id = "") => responseData<{ sheets: HistorySheet[] }>(await fetch(
        endpoint + "?sheet=" + list + (id ? "&id=" + encodeURIComponent(id) : "&bundle=1"), { cache: "no-store" }))
      const history = (await get()).sheets
      const chosen = ids.length ? history.filter(item => ids.includes(item.id)) : history
      if (chosen.length !== (ids.length || history.length)) throw new Error("선택한 시트가 변경됐습니다. 창을 다시 열어주세요.")
      for (const item of chosen) {
        const sheet = item.rows ? item : (await get(item.id)).sheets[0]
        if (!sheet?.rows || sheet.updatedAt !== item.updatedAt || sheet.label !== item.label) throw new Error("시트가 변경됐습니다. 다시 확인해주세요.")
        log.push({ list: title, ...sheet, comparison: withCurrentStatus(sheet.comparison, list, lookupRows) })
        sheets.push(makeSheet(sheet.label, sheet.rows, changesFor(list, sheet)))
      }
      saveWorkbook(buildArchiveWorkbook(sheets, log), title + "_통합.xlsx")
    } catch (err) { setError(err instanceof Error ? err.message : "엑셀을 만들지 못했습니다.") }
    finally { setBusy(false) }
  }

  return <Dialog open={open} onOpenChange={next => {
    setDragging(false)
    if (next && !busy) setMode("history")
    setOpen(next)
  }}>
    <div className="mb-3 flex justify-end gap-2">
      <DialogTrigger asChild>
        <button type="button" {...dropEvents} className={button + " border-emerald-200 text-emerald-800 hover:bg-emerald-50" + (dragging && !open ? " ring-2 ring-emerald-600" : "")}>
          <FileSpreadsheet size={16} aria-hidden="true" /> 엑셀
        </button>
      </DialogTrigger>
    </div>
    <DialogContent {...dropEvents} className="flex h-[92dvh] w-[96vw] max-w-[96vw] min-w-0 flex-col gap-0 overflow-hidden bg-white p-0 sm:max-w-[96vw]">
      {dragging && <div className="pointer-events-none absolute inset-2 z-50 flex flex-col items-center justify-center gap-3 rounded-lg border-2 border-dashed border-emerald-600 bg-emerald-50/95 font-semibold text-emerald-900">
        <Upload size={30}/>{target ? "스냅샷 교체 미리보기" : "엑셀 파일을 놓아 미리보기"}
      </div>}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-2 sm:pr-14">
        <DialogTitle className="flex items-center gap-2 pr-9"><FileSpreadsheet size={20} className="text-emerald-700"/>{initialKind === "contracts" ? "신규계약" : "해지 진행사항"} 엑셀</DialogTitle>
        <DialogDescription className="sr-only">현재 목록 다운로드, 엑셀 등록 및 과거 시트 조회</DialogDescription>
        <div role="group" aria-label="엑셀 작업" className="flex w-full rounded-lg bg-slate-100 p-1 sm:w-fit">
          {workbookActions.map(({mode: action, label, icon: Icon}) => {
            if (action === "upload" && !canUpload) return null
            return <button key={action} type="button" aria-pressed={mode === action} disabled={busy}
              className="inline-flex min-h-10 flex-1 items-center justify-center gap-1 whitespace-nowrap rounded-md px-1 text-sm font-medium text-slate-600 hover:text-slate-950 disabled:opacity-50 aria-pressed:bg-white aria-pressed:text-emerald-800 aria-pressed:shadow-sm sm:flex-none sm:gap-2 sm:px-5"
              onClick={() => {
                if (mode === action) return
                if (action === "upload") { setNotice(""); setReplacement(null); setPreview(null); setFile(null) }
                setError("")
                setMode(action)
              }}>
              <Icon size={16} aria-hidden="true"/>{label}
            </button>
          })}
        </div>
      </header>
      {mode === "history" ? <>
        {error && <p role="alert" className="px-4 py-2 text-sm text-rose-700">{error}</p>}
        {notice && <p role="status" className="px-4 py-2 text-sm text-emerald-800">{notice}</p>}
        <HistoryGrid kind={initialKind} key={initialKind + historyVersion} currentRows={currentRows} lookupRows={lookupRows}
            busy={busy} onDownloadAll={() => download(initialKind)} onDelete={canUpload ? deleteSnapshot : undefined}/>
      </> : <div className="min-h-0 min-w-0 overflow-y-auto overscroll-contain px-5 py-4">
        {error && <p role="alert" className="mb-3 text-sm text-rose-700">{error}</p>}
        {mode === "upload" ? <div className="space-y-3">
          {replacement && <p className="break-all text-sm font-medium">스냅샷 교체: {replacement.filename}</p>}
          <div className={preview?.comparison ? "grid gap-3 text-sm lg:grid-cols-[minmax(16rem,1fr)_2fr]" : "text-sm"}>
            <input ref={input} type="file" accept=".xlsx,.xlsm" className="hidden" onChange={event => {
              const files = Array.from(event.target.files ?? [])
              event.target.value = ""
              if (files.length) selectWorkbook(files)
            }} />
            <button type="button" aria-label="파일 선택" className="flex w-full flex-col items-center gap-2 rounded-lg border border-dashed border-emerald-400 bg-emerald-50/40 px-4 py-6 text-emerald-900 hover:bg-emerald-50 disabled:opacity-50" disabled={busy} onClick={() => input.current?.click()}>
              <Upload size={22} aria-hidden="true"/>
              <strong>엑셀 파일을 끌어 놓거나 클릭하여 선택</strong>
              <span className="break-all text-slate-600">{file?.name ?? ".xlsx, .xlsm · 최대 3MB · 1개"}</span>
            </button>
            {preview?.comparison && <ComparisonPanel comparison={preview.comparison} heading={file ? "업로드 미리보기" : "저장한 파일"}/>}
          </div>
          {preview && file && !replacement && (preview.review
            ? <WorkbookReviewPanel review={preview.review} ai={aiReview}/>
            : <p role="alert" className="text-sm text-amber-800">{aiReview.warning}</p>)}
          {preview?.summary?.counts && <section aria-label="엑셀 원장 대조" className="space-y-2 border-y border-slate-200 py-3 text-sm">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <h3 className="font-bold">엑셀 원장</h3>
              {pendingKinds.map(key => <span key={key}>{listName(key)} <b className="text-base tabular-nums text-emerald-800">
                {preview.snapshot.sources[key] === "excel" ? preview.snapshot.counts[key] + "건" : "미포함"}</b></span>)}
            </div>
            {!!adjustments.length && <>
              <p className="font-semibold text-slate-800">회사명 정정 {correctionsCount}건 · 청구보류 → 해지 이동 {moves}건</p>
              <ul className="max-h-44 divide-y divide-slate-100 overflow-y-auto">
                {adjustments.map(row => <li key={row.kind + row.code} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                  <span className="rounded bg-blue-50 px-2 py-1 text-xs font-bold text-blue-800">{row.move ? "청구보류 → 해지" : listName(row.kind) + " · 회사명 정정"}</span>
                  <b>{row.code}</b>
                  {row.previousCompany !== row.company && <span className="text-slate-600">{row.previousCompany || "(빈칸)"} →</span>}
                  <strong>{row.company}</strong><span className="text-slate-600">{row.department}</span>
                </li>)}
              </ul>
              {file && (moveBlocked ? <p role="alert" className="text-rose-700">해지 이동에는 청구보류 삭제 권한이 필요합니다.</p>
                : <label className="flex min-h-10 cursor-pointer items-center gap-2 bg-blue-50 px-3 font-medium text-blue-900">
                  <input type="checkbox" checked={reviewed} disabled={busy} onChange={e => setReviewed(e.target.checked)} />
                  위 {adjustments.length}건을 확인했습니다. 저장 시 원장 기준으로 반영합니다.
                </label>)}
            </>}
          </section>}
          {preview?.comparisons && <PendingChanges comparisons={preview.comparisons}
            heading={() => file ? "업로드 미리보기" : "저장한 파일"}/>}
          {notice && <p role="status" className="text-sm text-emerald-800">{notice}</p>}
          {busy && <p role="status" className="text-sm text-slate-700">엑셀 처리 중…</p>}
          {preview?.dashboardChanges && <section className="border-t border-slate-200 pt-3 text-sm">
            <h3 className="font-bold">{file ? "대시보드 반영 예정" : "대시보드 반영 결과"} · 추가 {preview.summary.added}건 · 수정 {preview.summary.updated}건 · 유지 {preview.summary.unchanged}건 · 통합관리 중복 제외 {preview.summary.alreadyIntegrated}건</h3>
            {!!preview.dashboardChanges.length && <ul className="mt-1 max-h-36 divide-y divide-slate-100 overflow-y-auto overscroll-contain text-slate-700">
              {preview.dashboardChanges.map((detail, i) => <li className="whitespace-pre-wrap break-words py-1" key={i}>{changeText(detail)}</li>)}
            </ul>}
            {file && <p className="mt-1 text-slate-600">기존 계약의 권유자와 엑셀에서 비운 항목은 대시보드에서 그대로 유지됩니다.</p>}
          </section>}
          {preview && file && <div className="space-y-2 border-t border-slate-200 pt-3 text-sm">
            {!!preview.candidates?.length && <fieldset className="rounded-md border border-rose-200 bg-rose-50 p-3" disabled={busy || !preview.canRemove}>
              <legend className="font-bold text-rose-800">현재 목록에만 있는 {preview.candidates.length}건 · 대시보드에서도 제거할까요?</legend>
              <p>{preview.canRemove ? "선택한 건만 제거합니다. 수동으로 등록한 건도 포함될 수 있습니다." : "삭제 권한이 없어 모두 유지됩니다."}</p>
              <div className="mt-2 max-h-52 overflow-y-auto">
                {preview.candidates.map(row => <label key={rowKey(row)} className="flex min-h-9 items-center gap-2 border-t border-rose-100">
                  <input type="checkbox" checked={cancelIds.includes(rowKey(row))} onChange={event => {
                    const checked = event.target.checked
                    setCancelIds(prev => checked ? [...prev, rowKey(row)] : prev.filter(id => id !== rowKey(row)))
                  }}/>
                  <span className="rounded bg-white px-2 py-1 text-xs font-bold">{listName(row.kind)}</span><b>{row.code}</b> {row.company} · {row.department || "부서 미기재"} · {row.owner}
                </label>)}
              </div>
              <strong className="text-rose-700">제거 {cancelIds.length}건 · 유지 {preview.candidates.length - cancelIds.length}건</strong>
            </fieldset>}
            {!preview.summary?.counts && <p>{contextTabs.map(([key, title]) => `${title} ${preview.snapshot.counts[key]}건 (${preview.snapshot.sources[key] === "excel" ? "엑셀" : "현재 목록"})`).join(" · ")}</p>}
            {replacement && <p>스냅샷만 교체합니다. 현재 목록은 유지됩니다.</p>}
            {preview.summary?.counts && <>
              <h3 className="font-bold">{file ? "대시보드 반영 예정" : "대시보드 반영 결과"}</h3>
              {pendingKinds.map(key => {
                const count = preview.summary.counts![key]
                const removed = file ? preview.candidates?.filter(row => row.kind === key && cancelIds.includes(rowKey(row))).length ?? 0
                  : preview.snapshot.cancellations?.filter(row => row.kind === key).length ?? 0
                const total = count.total - (file ? removed : 0)
                return <p key={key}>{listName(key)} · 추가 {count.added - (key === "termination" ? moves : 0)}
                  {moves > 0 && (key === "termination" ? ` · 보류에서 이동 ${moves}` : ` · 해지로 이동 ${moves}`)}
                  {" · "}수정 {count.updated} · 동일 {count.unchanged} · 제거 {removed} · <b>반영 후 총 {total}건</b></p>
              })}
              {file && <p>이동 건은 청구보류에서 빠지고 해지에 등록됩니다. 그 외 원장에 없는 건은 선택한 경우에만 제거됩니다. 해지확정은 유지됩니다.</p>}
              {!!preview.summary.skipped?.length && <p className="text-amber-800">타 목록·확정·보류 해제 이력으로 제외: {preview.summary.skipped.join(", ")}</p>}
              {saving && <p>현재 입력 내용을 먼저 저장해주세요.</p>}
            </>}
            {!!preview.carryovers?.length && <fieldset className="space-y-1 border-y border-slate-200 py-2">
              <legend className="font-semibold">{preview.carryoverYear}년 유형분석에 이월할 계약</legend>
              <p className="text-slate-600">계약서통합관리에는 있지만 전년도 최종본과 올해 유형분석에 없는 계약입니다. 체크한 건만 유형분석에 반영됩니다.</p>
              {preview.carryovers.map(row => <label key={row.code} className="flex min-h-8 items-center gap-2">
                <input type="checkbox" disabled={busy} checked={carrySelection.includes(row.code)} onChange={event => {
                  const checked = event.target.checked
                  setCarrySelection(prev => checked ? [...prev, row.code] : prev.filter(code => code !== row.code))
                }} />
                <span>{row.code} · {row.company}{row.department && ` · ${row.department}`}</span>
              </label>)}
            </fieldset>}
            {!!preview.summary?.conflicts.length && <p className="break-all text-rose-700">반영 전 확인 필요: {preview.summary.conflicts.join(", ")}</p>}
            <div className="flex flex-wrap gap-2">
              <button className={button} type="button" disabled={busy || moveBlocked || (!!adjustments.length && !reviewed) || !!preview.summary?.conflicts.length || (!replacement && saving)} onClick={() => void upload("commit", file)}>{replacement ? "스냅샷 교체 저장" : cancelIds.length ? `${cancelIds.length}건 제거 및 스냅샷 저장` : "반영 및 스냅샷 저장"}</button>
              <button className={button} type="button" disabled={busy} onClick={() => { setPreview(null); setFile(null); setError("") }}>선택 취소</button>
            </div>
          </div>}
        </div> : <div className="space-y-3">
          {notice && <p role="status" className="text-sm text-emerald-800">{notice}</p>}
          <div className="space-y-2 border-b border-slate-200 pb-3">
            <h3 className="text-sm font-semibold text-slate-900">현재 목록 + 변경 이력 + 날짜별 시트</h3>
            <p className="text-xs text-slate-600">날짜를 선택하면 해당 기록만, 선택하지 않으면 전체 업로드 기록을 포함합니다.</p>
            <div className="flex flex-wrap gap-2">
              <button className={button} disabled={busy || !!loadingId} type="button" onClick={() => void download(initialKind, Object.keys(selected))}>
                <Download size={15} aria-hidden="true" /> {Object.keys(selected).length ? "선택 시트 통합 다운로드" : "전체 시트 다운로드"}
              </button>
            </div>
          </div>
          {canUpload && corrections.length > 0 && <fieldset className="space-y-1 border-b border-slate-200 pb-3 text-sm">
            <legend className="font-semibold">신규계약 리스트로 이월 정정</legend>
            {corrections.map(row => <label key={row.code} className="flex min-h-8 items-center gap-2">
              <input type="checkbox" disabled={busy} checked={correctionCodes.includes(row.code)} onChange={event => {
                const checked = event.target.checked
                setCorrectionCodes(prev => checked ? [...prev, row.code] : prev.filter(code => code !== row.code))
              }} />{row.code} · {row.company} · {row.department}
            </label>)}
            <button type="button" className={button} disabled={busy || !correctionCodes.length} onClick={() => void correctCarryovers()}>선택 건 정정</button>
          </fieldset>}
          {canViewArchives && <>
          <h3 className="text-sm font-semibold text-slate-900">과거 스냅샷</h3>
          {contextTabs.length > 1 && <div className="flex flex-wrap gap-2" aria-label="과거 스냅샷 목록">
            {contextTabs.map(([key, title]) => <button type="button" key={key} aria-pressed={kind === key} className={`${button} ${kind === key ? "border-blue-600 text-blue-700" : ""}`} onClick={() => setKind(key)}>{title}</button>)}
          </div>}
          {historyLoading && <p role="status" className="text-sm">주차별 목록 불러오는 중…</p>}
          {!historyLoading && snapshots.length === 0 && !error && <p className="py-2 text-sm text-slate-500">저장된 스냅샷이 없습니다.</p>}
          {groupSnapshotsByWeek(snapshots.filter(s => s.sources[kind] === "excel")).map(week => <section key={week.key} className="border-t border-slate-200 pt-3" aria-label={week.label}>
            <h3 className="mb-1 text-sm font-bold text-slate-800">{week.label}</h3>
            <ul className="divide-y divide-slate-100">
              {week.snapshots.map(item => {
                const snapshot = selected[item.id]
                return <li key={item.id} className="py-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2"><label className="flex min-h-9 cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                    <input type="checkbox" checked={Boolean(snapshot)} disabled={!!loadingId} onChange={() => void toggle(item.id)} />
                    <time dateTime={item.at} className="font-medium">{labels.get(item.id)}</time>
                    <span className="min-w-0 break-all text-slate-600">{item.filename}</span>
                    <span className="text-rose-700">{changesFor(kind, item).join(" / ")}</span>
                    <span className="text-slate-600">{item.actor} · {item.counts[kind]}건</span>
                  </label>{canUpload && <div className="flex gap-2">
                    <button type="button" className={button} disabled={busy} onClick={() => { setError(""); setNotice(""); setPreview(null); setFile(null); setReplacement(item); setMode("upload") }}>교체</button>
                    <button type="button" className={button} title="선택한 목록의 과거 시트만 삭제" disabled={busy || !!loadingId} onClick={() => void deleteSnapshot(item)}><Trash2 size={15} aria-hidden="true" />시트 삭제</button>
                  </div>}</div>
                  {snapshot && <div className="mb-2 mt-1 space-y-2 border-l-2 border-slate-200 pl-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                      <span className="text-slate-600">{snapshot.sources[kind] === "excel" ? "업로드한 엑셀" : "저장 당시 목록"}</span>
                      <div className="flex flex-wrap gap-2">
                        <span className="text-xs text-slate-600">통합 다운로드에 포함</span>
                      </div>
                    </div>
                    {snapshot.sheets[kind].length ? <div className="max-h-56 overflow-auto rounded-md border border-slate-200">
                      <table className="w-full min-w-[760px] text-left text-xs">
                        <thead className="sticky top-0 bg-slate-100"><tr>{[...fields, ...extraFields[kind]].map(field => <th key={field} scope="col" className="px-2 py-2">{field}</th>)}</tr></thead>
                        <tbody>{snapshot.sheets[kind].map((row, i) => <tr key={`${row.code}-${i}`} className="border-b border-slate-100">{values(row, kind).map((value, j) => <td key={j} className="px-2 py-2">{value || "-"}</td>)}</tr>)}</tbody>
                      </table>
                    </div> : <p className="text-sm text-slate-500">이 스냅샷에 해당 목록의 기록이 없습니다.</p>}
                  </div>}
                </li>
              })}
            </ul>
          </section>)}
          </>}
        </div>}
      </div>}
      <Dialog open={!!deleting} onOpenChange={value => { if (!value) setDeleting(null) }}>
        <DialogContent className="max-w-md bg-white">
          <DialogTitle>과거 시트 삭제</DialogTitle>
          <DialogDescription>{deleting?.title}</DialogDescription>
          {deleting?.paired && <fieldset className="space-y-2 text-sm">
            <legend className="mb-2 font-semibold">삭제 범위</legend>
            <label className="flex items-center gap-2"><input type="radio" name="archiveScope" checked={!together} onChange={() => setTogether(false)} />{listName(deleting.kind)} 시트만 삭제</label>
            <label className="flex items-center gap-2"><input type="radio" name="archiveScope" checked={together} onChange={() => setTogether(true)} />같은 업로드의 해지·청구보류 함께 삭제</label>
          </fieldset>}
          <p className="text-sm text-slate-600">현재 목록과 해지확정, 실적 보고는 변경되지 않습니다.</p>
          <div className="flex justify-end gap-2">
            <button type="button" className={button} onClick={() => setDeleting(null)}>취소</button>
            <button type="button" className="rounded-md bg-red-700 px-4 py-2 text-sm font-semibold text-white" disabled={busy} onClick={() => void confirmDelete()}>
              {deleting?.paired && together ? "두 시트 삭제" : "선택한 시트 삭제"}
            </button>
          </div>
        </DialogContent>
      </Dialog>
    </DialogContent>
  </Dialog>
}
