import { useEffect, useMemo, useState } from "react"
import { RefreshCw, Search } from "lucide-react"
import type { OptionHistoryEntry } from "../../lib/option-termination"

type Row = OptionHistoryEntry & { label: string }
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

export function OptionHistory() {
  const [items, setItems] = useState<Row[]>([])
  const [status, setStatus] = useState<"loading" | "error" | "ready">("loading")
  const [revision, setRevision] = useState(0)
  const [category, setCategory] = useState("")
  const [source, setSource] = useState("")
  const [query, setQuery] = useState("")
  const [limit, setLimit] = useState(60)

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
  const rows = useMemo(() => {
    const term = query.trim().toLowerCase()
    return items.filter(row => (!category || category === row.category) &&
      (!source || (source === "confirmed" ? row.source === "confirmed" : row.source !== "confirmed")) &&
      (!term || [row.company, row.department, row.userId, row.actor, row.label, displayDate(row.date)]
        .some(value => value.toLowerCase().includes(term))))
  }, [items, category, source, query])

  return <section aria-label="옵션 해지 이력" className="border-t border-slate-200">
    <div className="flex flex-wrap items-center gap-2 bg-slate-50/70 px-3 py-3 sm:px-4">
      <select aria-label="옵션 종류" value={category} onChange={e => { setCategory(e.target.value); setLimit(60) }}
        className="h-10 rounded-md border border-slate-200 bg-white px-2 text-sm">
        <option value="">전체 옵션</option>
        {categories.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select>
      <select aria-label="처리 구분" value={source} onChange={e => { setSource(e.target.value); setLimit(60) }}
        className="h-10 rounded-md border border-slate-200 bg-white px-2 text-sm">
        <option value="">전체 구분</option>
        <option value="deleted">옵션 삭제</option>
        <option value="confirmed">단말기 해지 확정</option>
      </select>
      <label className="flex h-10 min-w-0 flex-auto items-center gap-2 rounded-md border border-slate-200 bg-white px-3 sm:max-w-sm">
        <Search className="size-4 shrink-0 text-slate-500" aria-hidden/>
        <input aria-label="해지 이력 검색" type="search" placeholder="회사명, 사용자 ID, 부서, 처리자" className="min-w-0 flex-1 bg-transparent text-sm"
          value={query} onChange={e => { setQuery(e.target.value); setLimit(60) }}/>
      </label>
      {status === "ready" && <span role="status" className="ml-auto text-sm font-semibold tabular-nums">{rows.length.toLocaleString()}건</span>}
      <button type="button" aria-label="해지 이력 새로고침" title="해지 이력 새로고침" disabled={status === "loading"}
        onClick={() => setRevision(v => v + 1)} className="grid size-10 place-items-center rounded-md text-slate-600 hover:bg-slate-100">
        <RefreshCw size={16} aria-hidden className={status === "loading" ? "motion-safe:animate-spin" : ""}/>
      </button>
    </div>
    {status === "loading" ? <p className="p-6 text-center text-sm" role="status">이력 조회 중</p>
      : status === "error" ? <div role="alert" className="p-6 text-center text-sm text-rose-700">이력을 불러오지 못했습니다.
        <button type="button" className="ml-2 underline" onClick={() => setRevision(v => v + 1)}>다시 조회</button></div>
      : !rows.length ? <p className="p-6 text-center text-sm text-slate-600">해당하는 해지 이력이 없습니다.</p>
      : <>
        <div className="max-h-[65dvh] overflow-auto" data-mobile-table-skip="true">
          <table className="w-full whitespace-nowrap text-left text-sm">
            <thead className="sticky top-0 bg-slate-100 text-xs text-slate-600">
              <tr>{["처리일", "옵션", "회사명", "사용자 ID", "부서", "청구월", "구분", "처리자"].map(label =>
                <th scope="col" key={label} className="px-3 py-3">{label}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.slice(0, limit).map((row, i) => <tr key={i} className="hover:bg-slate-50 [&>td]:px-3 [&>td]:py-3">
                <td className="tabular-nums text-slate-600">{displayDate(row.date)}</td>
                <td className="font-semibold">{row.label}</td>
                <td>{row.company || "-"}</td>
                <td className="font-medium tabular-nums text-blue-700">{row.userId || "-"}
                  {row.kind !== "contract" && <small className="ml-1 text-slate-500">{row.kind === "free" ? "무료" : "시험"}</small>}</td>
                <td>{row.department || "-"}</td>
                <td className="max-w-64 whitespace-normal break-words">{row.billingMonth || "-"}</td>
                <td><span className={`rounded px-2 py-1 text-xs font-medium ${row.source === "confirmed" ? "bg-slate-100 text-slate-700" : "bg-amber-50 text-amber-900"}`}>{sourceLabel[row.source]}</span></td>
                <td>{row.actor || "-"}</td>
              </tr>)}
            </tbody>
          </table>
        </div>
        {rows.length > limit && <button type="button" onClick={() => setLimit(v => v + 60)}
          className="w-full border-t py-3 text-sm font-semibold text-blue-700">더 보기 ({limit} / {rows.length})</button>}
      </>}
  </section>
}
