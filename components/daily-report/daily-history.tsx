import { useEffect, useState } from "react"
import { History, RotateCcw } from "lucide-react"
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog"
import type { DailyEvent } from "@/lib/daily-save"
import type { DailyReportEntry } from "@/lib/daily-report"
import type { DailyRequest } from "./use-daily-records"

type HistoryResult = { events: DailyEvent[]; version: string; current: DailyReportEntry | null }
const label = { draft: "임시저장", submit: "제출", cancel: "제출취소", restore: "복구" }

function Preview({ row }: { row?: DailyReportEntry | null }) {
  return <div className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-md border bg-slate-50 p-3 text-sm">
    {row ? <><p>{row.reportBody || "본문 없음"}</p><p className="mt-2 text-slate-600">예정사항: {row.plannedTasks || "없음"}</p>
      <p className="mt-2 text-xs text-slate-500">{row.submittedAt ? "제출 완료" : "미제출"}</p></> : "저장된 내용 없음"}
  </div>
}

export function DailyHistory({ user, today, save, disabled }: {
  user: DailyReportEntry; today: string; save: (input: DailyRequest) => Promise<void>; disabled: boolean
}) {
  const [open, setOpen] = useState(false)
  const [date, setDate] = useState(today)
  const [data, setData] = useState<HistoryResult>()
  const [selection, setSelection] = useState(0)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState("")
  const [reload, setReload] = useState(0)
  useEffect(() => {
    if (!open || !date) return
    const controller = new AbortController()
    setData(undefined)
    setSelection(0)
    setMessage("")
    const params = new URLSearchParams({ history: "1", userId: user.userId, date })
    void fetch("/api/daily-report?" + params, { cache: "no-store", signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]) })
      .then(async response => {
        if (!response.ok) throw Error()
        const result = await response.json()
        if (!controller.signal.aborted) setData(result)
      }).catch(() => { if (!controller.signal.aborted) setMessage("백업을 불러오지 못했습니다.") })
    return () => controller.abort()
  }, [date, user.userId, open, reload])
  const options = (data?.events ?? []).flatMap(event => (["after", "before"] as const).flatMap(side => {
    const row = event[side]
    return row && (row.reportBody || row.plannedTasks) ? [{ event, side, row }] : []
  }))
  const selected = options[selection]
  async function restore() {
    if (!data || !selected || busy || disabled || !date) return
    if (!window.confirm(date + " " + user.userName + " 님의 일지를 선택한 내용으로 복구할까요? 현재 내용도 백업됩니다.")) return
    setBusy(true)
    try {
      await save({ action: "restore", date, userId: user.userId, version: data.version,
        backupId: selected.event.id, side: selected.side })
      setData(undefined)
      setMessage("복구가 완료됐습니다.")
    } catch (error) {
      setData(undefined)
      setMessage(error instanceof Error ? error.message : "복구에 실패했습니다.")
    } finally { setBusy(false) }
  }
  return <Dialog open={open} onOpenChange={value => {
    if (!busy) { setOpen(value); setData(undefined); setMessage("") }
  }}>
    <button type="button" disabled={disabled} onClick={() => setOpen(true)}
      className="inline-flex items-center gap-1.5 rounded-md border bg-white px-3 py-2 text-xs font-semibold disabled:opacity-50">
      <History className="h-4 w-4" />백업·복구
    </button>
    <DialogContent className="max-h-[90dvh] overflow-auto sm:max-w-xl">
      <DialogTitle>{user.userName} · 업무일지 백업</DialogTitle>
      <DialogDescription>선택한 작성자의 해당 날짜 일지만 복구됩니다.</DialogDescription>
      <input type="date" aria-label="백업 날짜" className="rounded-md border px-3 py-2 text-sm" max={today}
        value={date} disabled={busy} onChange={e => { setDate(e.target.value); setData(undefined) }} />
      {message ? <div role="status">{message} <button type="button" className="text-blue-700" onClick={() => setReload(n => n + 1)}>다시 조회</button></div>
        : !date ? "날짜를 선택하세요." : !data ? "백업 조회 중" : !options.length ? "해당 날짜에 저장된 백업이 없습니다." : <>
          <select aria-label="백업 시점" className="w-full min-w-0 rounded-md border p-2 text-sm" disabled={busy} value={selection}
            onChange={e => setSelection(Number(e.target.value))}>
            {options.map(({ event, side }, i) => <option key={event.id + side} value={i}>
              {new Date(event.createdAt).toLocaleString("ko-KR", { timeZone: "Asia/Seoul" })} · {event.actorName} · {label[event.action]} {side === "before" ? "전" : "후"}
            </option>)}
          </select>
          <strong className="text-sm">현재 내용</strong><Preview row={data.current} />
          <strong className="text-sm">복구할 내용</strong><Preview row={selected?.row} />
          <button type="button" className="inline-flex items-center justify-center gap-2 rounded-md bg-blue-600 p-3 text-sm font-semibold text-white disabled:opacity-50"
            disabled={disabled || busy || !selected} onClick={restore}><RotateCcw className="h-4 w-4" />{busy ? "복구 중" : "선택한 백업 복구"}</button>
        </>}
    </DialogContent>
  </Dialog>
}
