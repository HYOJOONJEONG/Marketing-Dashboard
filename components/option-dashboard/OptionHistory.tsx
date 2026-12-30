import { useEffect, useMemo, useState } from "react"
import { Download, ExternalLink, RefreshCw, Search } from "lucide-react"
import type { OptionHistoryEntry } from "../../lib/option-termination"

type Row = OptionHistoryEntry & { label: string }
const reasonLabel = (row: Row) => row.reason || "미기록"
const filterClass = "h-10 min-w-0 rounded-md border border-slate-200 bg-white px-1 text-[13px] sm:px-2 sm:text-sm"
const sourceLabel = {
  deleted: "직접 삭제", confirmed: "단말기 해지 확정", reported: "이전 삭제 · 사용자 확인", legacy: "이전 삭제",
}
const localTime = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
})
function displayDate(date: string) {
  if (!date) return "일자 미상"
  return (date.includes("T") ? localTime.format(new Date(date)) : date).replaceAll("-", ".")
}

function noteParts(note: string) {
  return note.split(/(https?:\/\/[^\s<>"']+)/gi).map((text, i) => {
    if (i % 2 === 0) return { text }
    const href = text.replace(/[.,;!?\]}〉】]+$/u, "").replace(/\)$/, end => text.includes("(") ? end : "")
    try {
      const url = new URL(href)
      if (url.username || url.password || !["http:", "https:"].includes(url.protocol)) return { text }
      return { text, href }
    } catch { return { text } }
  })
}

function historySheet(rows: Row[]) {
  const links = rows.map(row => noteParts(row.note || "").flatMap(part => part.href ? [part.href] : []))
  const columns = Array.from({ length: links.reduce((max, urls) => Math.max(max, urls.length), 1) }, (_, i) => i)
  const headers = ["처리일시 (한국시간)", "옵션", "회사명", "사용자 ID", "ID 구분", "해지 사유", "비고", "부서", "청구월", "처리 구분", "처리자"]
  return {
    name: "유료옵션 해지 이력",
    headers: [1],
    widths: [24, 18, 26, 19, 12, 18, 64, 24, 20, 28, 14, ...columns.map(() => 56)],
    wrap: true,
    urlColumns: columns.map(i => headers.length + i),
    values: [
      [...headers, ...columns.map(i => columns.length === 1 ? "비고 URL" : `비고 URL ${i + 1}`)],
      ...rows.map((row, index) => [
        displayDate(row.date), row.label, row.company, row.userId,
        row.kind === "contract" ? "계약" : row.kind === "free" ? "무료" : "시험",
        reasonLabel(row), row.note || "", row.department, row.billingMonth, sourceLabel[row.source], row.actor,
        ...columns.map(i => links[index][i] || ""),
      ]),
    ],
  }
}

function HistoryNote({ note }: { note?: string }) {
  if (!note?.trim()) return <span className="text-slate-500">-</span>
  return <div className="whitespace-pre-wrap leading-5 [overflow-wrap:anywhere] md:min-w-48 md:max-w-80">
    {noteParts(note).map(({ text, href }, i) => {
      if (!href) return text
      return <span key={i}><a href={href} target="_blank" rel="noopener noreferrer" className="text-blue-700 underline underline-offset-2">
        <ExternalLink className="mr-1 inline size-3.5" aria-hidden/>{href}
      </a>{text.slice(href.length)}</span>
    })}
  </div>
}

export function OptionHistory() {
  const [items, setItems] = useState<Row[]>([])
  const [status, setStatus] = useState<"loading" | "error" | "ready">("loading")
  const [revision, setRevision] = useState(0)
  const [category, setCategory] = useState("")
  const [source, setSource] = useState("")
  const [reason, setReason] = useState("")
  const [query, setQuery] = useState("")
  const [limit, setLimit] = useState(60)
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 15000)
    let current = true
    setStatus("loading")
    fetch("/api/options?view=history&readOnly=1", { signal: controller.signal, cache: "no-store" })
      .then(async response => {
        if (!response.ok) throw new Error()
        const data = await response.json()
        if (!Array.isArray(data.history)) throw new Error()
        if (current) {
          setItems(data.history)
          setStatus("ready")
        }
      })
      .catch(() => { if (current) setStatus("error") })
      .finally(() => clearTimeout(timer))
    return () => { current = false; clearTimeout(timer); controller.abort() }
  }, [revision])

  const categories = useMemo(() => Array.from(new Map(items.map(row => [row.category, row.label])))
    .sort((a, b) => a[1].localeCompare(b[1], "ko")), [items])
  const reasons = useMemo(() => [...new Set(items.map(reasonLabel))].sort((a, b) => a.localeCompare(b, "ko")), [items])
  const rows = useMemo(() => {
    const term = query.trim().toLowerCase()
    return items.filter(row => (!category || category === row.category) &&
      (!source || (source === "confirmed" ? row.source === "confirmed" : row.source !== "confirmed")) &&
      (!reason || reasonLabel(row) === reason) &&
      (!term || [row.company, row.department, row.userId, row.actor, row.label, reasonLabel(row), row.note || "", displayDate(row.date)]
        .some(value => value.toLowerCase().includes(term))))
  }, [items, category, source, reason, query])

  async function downloadExcel() {
    if (exporting || status !== "ready" || !rows.length) return
    setExporting(true)
    setExportError(false)
    try {
      const { buildWorksheetsXlsx } = await import("../../lib/contract-activity-xlsx")
      const workbook = buildWorksheetsXlsx([historySheet(rows)])
      const url = URL.createObjectURL(new Blob([new Uint8Array(workbook)], {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      }))
      try {
        const link = document.createElement("a")
        link.href = url
        link.download = `유료옵션_해지이력_${displayDate(new Date().toISOString()).slice(0, 10)}_${rows.length}건.xlsx`
        link.click()
      } finally {
        window.setTimeout(() => URL.revokeObjectURL(url), 1000)
      }
    } catch {
      setExportError(true)
    } finally {
      setExporting(false)
    }
  }

  return <section aria-label="옵션 해지 이력" className="border-t border-slate-200">
    <div className="flex flex-wrap items-center gap-2 bg-slate-50/70 px-3 py-3 sm:px-4">
      <div className="grid w-full grid-cols-3 gap-1.5 md:flex md:w-auto md:gap-2">
        <select className={filterClass} aria-label="옵션 종류" value={category} onChange={e => { setCategory(e.target.value); setLimit(60) }}>
          <option value="">전체 옵션</option>
          {categories.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
        <select className={filterClass} aria-label="처리 구분" value={source} onChange={e => { setSource(e.target.value); setLimit(60) }}>
          <option value="">전체 구분</option>
          <option value="deleted">옵션 삭제</option>
          <option value="confirmed">단말기 해지 확정</option>
        </select>
        <select className={filterClass} aria-label="해지 사유" value={reason} onChange={e => { setReason(e.target.value); setLimit(60) }}>
          <option value="">전체 사유</option>
          {reasons.map(value => <option key={value} value={value}>{value}</option>)}
        </select>
      </div>
      <label className="flex h-10 min-w-40 flex-1 items-center gap-2 rounded-md border border-slate-200 bg-white px-3 sm:max-w-sm">
        <Search className="size-4 shrink-0 text-slate-500" aria-hidden/>
        <input aria-label="해지 이력 검색" type="search" placeholder="회사명, ID, 비고 검색" className="min-w-0 flex-1 bg-transparent text-sm"
          value={query} onChange={e => { setQuery(e.target.value); setLimit(60) }}/>
      </label>
      {status === "ready" && <span role="status" className="ml-auto text-sm font-semibold tabular-nums">{rows.length.toLocaleString()}건</span>}
      <button type="button" aria-label="해지 이력 새로고침" title="해지 이력 새로고침" disabled={status === "loading"}
        onClick={() => setRevision(v => v + 1)} className="grid size-10 place-items-center rounded-md text-slate-600 hover:bg-slate-100">
        <RefreshCw size={16} aria-hidden className={status === "loading" ? "motion-safe:animate-spin" : ""}/>
      </button>
      <button type="button" onClick={downloadExcel} disabled={exporting || status !== "ready" || !rows.length}
        className="inline-flex h-10 items-center justify-center gap-1.5 whitespace-nowrap rounded-md bg-emerald-700 px-3 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50 max-sm:w-full">
        <Download size={16} aria-hidden/>{exporting ? "파일 생성 중" : "엑셀 다운로드"}
      </button>
    </div>
    {exportError && <p role="alert" className="px-4 py-2 text-sm text-rose-700">엑셀 파일을 만들지 못했습니다. 다시 시도해 주세요.</p>}
    {status === "loading" ? <p className="p-6 text-center text-sm" role="status">이력 조회 중</p>
      : status === "error" ? <div role="alert" className="p-6 text-center text-sm text-rose-700">이력을 불러오지 못했습니다.
        <button type="button" className="ml-2 underline" onClick={() => setRevision(v => v + 1)}>다시 조회</button></div>
      : !rows.length ? <p className="p-6 text-center text-sm text-slate-600">해당하는 해지 이력이 없습니다.</p>
      : <>
        <div className="max-h-[65dvh] overflow-auto" data-mobile-table-skip="true">
          <table className="work-list block w-full text-left text-sm md:table md:whitespace-nowrap">
            <thead className="sr-only bg-slate-100 text-xs text-slate-600 md:not-sr-only md:sticky md:top-0">
              <tr>{["처리일", "옵션", "회사명", "사용자 ID", "해지 사유", "비고", "부서", "청구월", "구분", "처리자"].map(label =>
                <th scope="col" key={label} className="px-3 py-3">{label}</th>)}</tr>
            </thead>
            <tbody className="block divide-y divide-slate-100 md:table-row-group">
              {rows.slice(0, limit).map((row, i) => <tr key={i}
                className="grid grid-cols-2 items-start gap-2 p-3 [overflow-wrap:anywhere] md:table-row md:[&>td]:px-3 md:[&>td]:py-3">
                <td className="text-xs tabular-nums text-slate-600 md:text-sm">{displayDate(row.date)}</td>
                <td className="text-right font-semibold md:text-left">{row.label}</td>
                <td className="font-semibold md:font-normal">{row.company || "-"}</td>
                <td className="text-right font-medium tabular-nums text-blue-700 md:text-left">{row.userId || "-"}
                  {row.kind !== "contract" && <small className="ml-1 text-slate-500">{row.kind === "free" ? "무료" : "시험"}</small>}</td>
                <td className={row.reason ? "font-semibold" : "text-slate-500"}>
                  <span className="mr-1 text-xs font-normal text-slate-500 md:hidden">사유</span>{reasonLabel(row)}
                </td>
                <td className="col-span-2 min-w-0 max-md:rounded-md max-md:bg-slate-50 max-md:p-2">
                  <span className="mb-1 block text-xs font-medium text-slate-500 md:hidden">비고</span>
                  <HistoryNote note={row.note}/>
                </td>
                <td className="col-start-2 row-start-3 text-right md:text-left">{row.department || "-"}</td>
                <td className="col-span-2 whitespace-normal break-words md:max-w-64">
                  <span className="mr-1 text-xs text-slate-500 md:hidden">청구월</span>{row.billingMonth || "-"}
                </td>
                <td><span className={`rounded px-2 py-1 text-xs font-medium ${row.source === "confirmed" ? "bg-slate-100 text-slate-700" : "bg-amber-50 text-amber-900"}`}>{sourceLabel[row.source]}</span></td>
                <td className="text-right md:text-left"><span className="mr-1 text-xs text-slate-500 md:hidden">처리자</span>{row.actor || "-"}</td>
              </tr>)}
            </tbody>
          </table>
        </div>
        {rows.length > limit && <button type="button" onClick={() => setLimit(v => v + 60)}
          className="w-full border-t py-3 text-sm font-semibold text-blue-700">더 보기 ({limit} / {rows.length})</button>}
      </>}
  </section>
}
