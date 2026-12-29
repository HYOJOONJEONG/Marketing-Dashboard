"use client"

import { useEffect, useState, type ReactNode } from "react"
import { ArrowRight, ClipboardCheck, FileSpreadsheet, LoaderCircle } from "lucide-react"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import type { ArchiveKind } from "@/lib/contract-workbook"
import type { Preview } from "./contract-workbook-panel"
import type { PreviewReview, ReviewResult } from "@/lib/workbook-review"

export function useWorkbookReview(review?: PreviewReview) {
  const ticket = review?.ticket
  const [answer, setAnswer] = useState<{ ticket: string; result?: ReviewResult }>()
  useEffect(() => {
    if (!ticket) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    const deadline = setTimeout(() => {
      controller.abort()
      clearTimeout(timer)
      setAnswer({ ticket })
    }, 320000)
    async function poll(id: string) {
      try {
        const response = await fetch("/api/contract-workbooks?review=" + encodeURIComponent(id),
          { cache: "no-store", signal: controller.signal })
        const data = response.ok ? await response.json() : null
        if (controller.signal.aborted) return
        if (data?.state === "waiting") {
          timer = setTimeout(() => poll(id), 3500)
          return
        }
        clearTimeout(deadline)
        setAnswer({ ticket: id, result: data?.state === "done" ? data.result : undefined })
      } catch {
        if (controller.signal.aborted) return
        clearTimeout(deadline)
        setAnswer({ ticket: id })
      }
    }
    timer = setTimeout(() => poll(ticket), 2000)
    return () => { controller.abort(); clearTimeout(timer); clearTimeout(deadline) }
  }, [ticket])

  const waiting = !!ticket && ticket !== answer?.ticket
  const result = answer?.ticket === ticket ? answer?.result : undefined
  const checked = result?.checked ?? 0
  const flags = result?.flags ?? []
  const status = !review?.eligible ? "AI 검수 대상 없음"
    : !ticket ? "AI 미연결 · 기본 검수만 진행"
    : waiting ? "AI 검수 중"
    : !checked ? "AI 검수 불가 · 기본 검수만 진행"
    : (checked < review.eligible ? "AI 일부 검수 " : "AI 검수 완료 ") +
      checked + "/" + review.eligible + "건 · 확인 항목 " + flags.length + "개" +
      (result?.crmUnavailable ? " · CRM 대조 불가" : result?.crmCleared ? " · CRM 일치로 회사명 경고 " + result.crmCleared + "건 제외" : "")
  const warning = !review ? "사전 검수 결과를 불러오지 못했습니다."
    : [review.findings.length ? "기본 검수 확인 사항 " + review.findings.length + "건" : "",
      checked < review.eligible || flags.length ? status : ""].filter(Boolean).join("\n")
  return { waiting, status, flags, warning }
}

type Candidate = NonNullable<Preview["candidates"]>[number]
export type Approval = { removals: Candidate[]; carry: string[] }
const rowKey = (row: Candidate) => row.kind + ":" + row.id
const secondary = "inline-flex min-h-10 items-center justify-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
const primary = "inline-flex min-h-10 items-center justify-center gap-2 rounded-md bg-emerald-700 px-4 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
const check = "size-4 shrink-0 accent-emerald-700"
const names = { contracts: "신규계약", termination: "해지", hold: "청구보류" }

function toggle(values: string[], value: string) {
  return values.includes(value) ? values.filter(v => v !== value) : [...values, value]
}

export function WorkbookReviewPanel({ preview, filename, busy, saving, onCancel, onConfirm, children }: {
  preview: Preview; filename: string; busy: boolean; saving: boolean
  onCancel: () => void; onConfirm: (approval: Approval) => void; children: ReactNode
}) {
  const { lists = [], review, candidates = [], summary, snapshot, carryovers } = preview
  const { adjustments = [], conflicts } = summary
  const ai = useWorkbookReview(review)
  const [tab, setTab] = useState(conflicts.length ? "checks" : "changes")
  const [filter, setFilter] = useState("")
  const [selected, setSelected] = useState<string[]>([])
  const [carry, setCarry] = useState<string[]>([])
  const [confirm, setConfirm] = useState<"all" | "manual" | null>(null)
  const [accepted, setAccepted] = useState(false)
  const bulk = confirm === "all"
  const removals = candidates.filter(row => bulk || selected.includes(rowKey(row)))
  const total = (kind: ArchiveKind, after: number) => after - removals.filter(r => r.kind === kind).length
  const changes = lists.flatMap(l => l.details.map(d => ({ ...d, list: l.name })))
  const visible = filter ? changes.filter(row => row.label === filter) : changes
  const skipped = lists.reduce((n, l) => n + l.skipped, 0)
  const blocked = !lists.length ? "파일을 다시 선택해 주세요."
    : conflicts.length ? "충돌 " + conflicts.length + "건 · 원장 수정 필요"
    : !preview.canRemove && adjustments.some(r => r.move) ? "해지 이동 권한이 없습니다."
    : saving ? "저장 완료 후 반영할 수 있습니다." : ""
  const bulkReason = !preview.canRemove && candidates.length ? "전체 제거 권한 없음"
    : skipped || lists.some(l => l.after - candidates.filter(c => c.kind === l.kind).length !== snapshot.counts[l.kind])
      ? "원장과 일치하지 않는 항목이 있어 개별 검토가 필요합니다." : ""
  const flagged = ai.flags.flatMap(({ index, field }) => {
    const row = review?.targets[index]
    if (!row) return []
    const label = { company: "회사명", department: "부서", industry: "업종" }[field]
    const ref = field === "company" ? row.priorCompany : field === "department" ? row.priorDepartment : ""
    return [{ ...row, message: label + " 확인: " + row[field] + (ref ? " (비교: " + ref + ")" : "") }]
  })
  const findings = [...flagged, ...review?.findings ?? []]
  const tabs = [
    ["changes", "변경 내역", changes.length],
    ["missing", "엑셀에서 빠짐", candidates.length],
    ["checks", "검수", findings.length],
    ...(carryovers.length ? [["carry", "유형분석 이월", carryovers.length]] : []),
    ["history", "직전 파일 비교", null],
  ] as const
  const critical = !!(removals.length || adjustments.length)
  const resultLabel = !candidates.length ? "반영 후" : bulk || selected.length === candidates.length ? "일괄 반영 후" : "개별 반영 후"
  const preserved = !summary.counts ? "기존 권유자·빈칸 유지" : lists.length === 1
    ? (lists[0].kind === "hold" ? "해지" : "청구보류") + " 미포함 · 기존 목록 유지" : "해지확정 유지"
  const disabled = busy || !!blocked
  const status = review ? ai.status : "검수 결과 없음"
  return <div className="flex min-h-0 flex-1 flex-col text-sm text-slate-900">
    <div className="min-h-0 flex-1 overflow-auto overscroll-contain">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 sm:px-6">
        <div className="flex min-w-0 items-center gap-2">
          <FileSpreadsheet size={18} className="shrink-0 text-emerald-700"/>
          <strong className="truncate" title={filename}>{filename}</strong>
        </div>
        <button type="button" disabled={busy} onClick={onCancel} className="min-h-9 text-slate-600 underline underline-offset-4">파일 변경</button>
        <span role="status" className="flex flex-wrap items-center gap-2 text-xs font-medium text-slate-600 sm:ml-auto">
          {ai.waiting ? <LoaderCircle size={15} className="animate-spin"/> : <ClipboardCheck size={15}/>}
          {review && "기본 검수 " + review.rows + "건 · "}{status}
        </span>
      </div>
      <div className="mx-4 overflow-x-auto rounded-md border border-slate-200 sm:mx-6">
        <table aria-label="대시보드 예상 건수" className="w-full min-w-[550px] text-center tabular-nums">
          <thead className="bg-slate-50 text-xs text-slate-600">
            <tr>{["목록","현재","엑셀","추가","수정","이동","제거",resultLabel].map(label =>
              <th key={label} className="px-2 py-2 font-medium">{label}</th>)}</tr>
          </thead>
          <tbody>{lists.map(l => {
            const after = total(l.kind, l.after)
            return <tr key={l.kind} className="border-t border-slate-100 font-semibold [&>td]:px-2 [&>td]:py-2">
              <th scope="row">{l.name}</th>
              <td>{l.before}</td><td>{snapshot.counts[l.kind]}</td>
              <td className="text-emerald-700">{l.added || "-"}</td>
              <td className="text-blue-700">{l.updated || "-"}</td>
              <td>{l.moved > 0 ? "+" + l.moved : l.moved || "-"}</td>
              <td className="text-rose-700">{l.after - after || "-"}</td>
              <td className="bg-emerald-50 text-lg font-bold text-emerald-900">{after}</td>
            </tr>
          })}</tbody>
        </table>
      </div>
      <div role="group" aria-label="검토 항목" className="sticky top-0 z-10 mt-3 flex gap-4 overflow-x-auto border-b border-slate-200 bg-white px-4 sm:gap-6 sm:px-6">
        {tabs.map(([id, label, count]) => <button key={id} type="button" aria-pressed={tab === id}
          className="flex min-h-11 shrink-0 items-center gap-1.5 border-b-2 border-transparent font-semibold text-slate-500 hover:text-slate-900 aria-pressed:border-emerald-700 aria-pressed:text-emerald-800"
          onClick={() => setTab(String(id))}>
          {label}{count !== null && <span className={count && id === "missing" ? "text-rose-700" : count && id === "checks" ? "text-amber-700" : ""}>{count}</span>}
        </button>)}
      </div>
      <div className="px-4 py-3 [overflow-wrap:anywhere] sm:px-6">
        {tab === "changes" && <>
          <div className="mb-2 flex flex-wrap gap-2">
            {["", ...new Set(changes.map(d => d.label))].map(label =>
              <button key={label} type="button" aria-pressed={label === filter} onClick={() => setFilter(label)}
                className="min-h-9 rounded-md bg-slate-50 px-3 text-xs font-semibold text-slate-700 aria-pressed:bg-slate-900 aria-pressed:text-white">
                {label || "전체"} {label ? changes.filter(r => r.label === label).length : changes.length}
              </button>)}
          </div>
          {!visible.length && <p className="py-4 text-slate-600">추가·수정·이동 내역이 없습니다.</p>}
          <ul className="divide-y divide-slate-100">{visible.map((d, i) =>
            <li key={i} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 hover:bg-slate-50">
              <span className={"rounded px-2 py-1 text-xs font-semibold " + (d.label === "추가" ? "bg-emerald-50 text-emerald-800" : d.label === "수정" ? "bg-blue-50 text-blue-800" : "bg-amber-50 text-amber-900")}>{d.label}</span>
              <span className="text-slate-500">{d.list}</span><b className="font-mono">{d.code}</b><strong>{d.company}</strong>
              <div className="min-w-0 flex-[1_1_16rem] text-slate-600">{d.edits?.length ? d.edits.map(([field, from, to]) =>
                <div key={field} className="flex flex-wrap items-center gap-2">
                  <span className="text-xs">{field}</span>{from || "빈칸"}<ArrowRight size={14}/><b className="text-blue-800">{to || "빈칸"}</b>
                </div>) : d.detail}</div>
            </li>)}</ul>
        </>}
        {tab === "missing" && <fieldset disabled={busy || !preview.canRemove}>
          {!candidates.length ? <p>엑셀에서 빠진 건이 없습니다.</p> : <>
            <label className="flex min-h-11 items-center gap-3 bg-rose-50 px-3 font-semibold text-rose-900">
              <input className={check} type="checkbox" checked={selected.length === candidates.length}
                ref={el => { if (el) el.indeterminate = selected.length > 0 && selected.length < candidates.length }}
                onChange={event => setSelected(event.target.checked ? candidates.map(rowKey) : [])}/>
              {preview.canRemove ? "전체 제거 선택" : "삭제 권한 없음"} · 선택 {selected.length} / {candidates.length}
            </label>
            {candidates.map(row => <label key={rowKey(row)} className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 border-b border-slate-100 px-3 py-2 hover:bg-slate-50">
              <input className={check} type="checkbox" checked={selected.includes(rowKey(row))}
                onChange={() => setSelected(prev => toggle(prev, rowKey(row)))}/>
              {names[row.kind]} <b className="font-mono">{row.code}</b> <strong>{row.company}</strong>
              <span className="text-slate-600">{row.department} · {row.owner}</span>
              {selected.includes(rowKey(row)) && <b className="ml-auto text-rose-700">제거 예정</b>}
            </label>)}
          </>}
        </fieldset>}
        {tab === "checks" && <>
          {!!conflicts.length && <p className="py-2 font-semibold text-rose-800">충돌 · {conflicts.join(", ")}</p>}
          {review && review.eligible > review.targets.length && <p className="py-2">AI 우선 검수 {review.targets.length} / {review.eligible}건</p>}
          {!findings.length && <p className="py-2">{review ? "기본 검수 이상 없음 · " : ""}{status}</p>}
          <ul className="divide-y divide-slate-100">{findings.map((item, i) =>
            <li key={i} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2.5">
              <span className="font-semibold text-amber-800">{i < flagged.length ? "AI" : "기본"}</span>
              <span>{item.list} <b>{item.code}</b> {item.company}</span>
              <span className="text-slate-700">{item.message}</span>
            </li>)}</ul>
        </>}
        {tab === "carry" && <fieldset disabled={busy}>
          <legend className="pb-2 font-semibold">{preview.carryoverYear}년 유형분석에만 이월 · 통합관리 유지</legend>
          {carryovers.map(row => <label key={row.code} className="flex min-h-11 items-center gap-3 border-t">
            <input className={check} type="checkbox" checked={carry.includes(row.code)}
              onChange={() => setCarry(prev => toggle(prev, row.code))}/>
            <b>{row.code}</b> {row.company} {row.department}
          </label>)}
        </fieldset>}
        {tab === "history" && children}
      </div>
    </div>
    <footer className="flex shrink-0 flex-wrap items-center gap-2 border-t border-slate-200 bg-white px-4 py-3 sm:px-6">
      <div className="mr-auto text-xs font-medium text-slate-600 sm:text-sm">
        {blocked || bulkReason ? <span role="alert" className="text-rose-800">{blocked || bulkReason}</span>
          : candidates.length ? <button type="button" className="min-h-9 text-rose-800 underline underline-offset-4" onClick={() => setTab("missing")}>
            엑셀에서 빠진 {candidates.length}건 · 일괄 반영 시 모두 제거</button>
          : preserved}
      </div>
      <button type="button" className={secondary} disabled={busy} onClick={onCancel}>취소</button>
      {(!!candidates.length || !!bulkReason) && <button type="button" className={secondary} disabled={disabled} onClick={() => setConfirm("manual")}>
        {selected.length ? "선택 " + selected.length + "건 제거 후 반영" : candidates.length ? "빠진 건 유지하고 반영" : "반영 가능 건 검토"}
      </button>}
      <button type="button" className={primary} disabled={disabled || !!bulkReason} onClick={() => setConfirm("all")}>
        <FileSpreadsheet size={16}/>엑셀 기준 일괄 반영
      </button>
    </footer>
    <Dialog open={!!confirm} onOpenChange={open => { if (!open) { setConfirm(null); setAccepted(false) } }}>
      <DialogContent className="flex max-h-[90dvh] flex-col bg-white sm:max-w-xl">
        <DialogTitle>{bulk ? "엑셀 기준 일괄 반영" : "변경 사항 반영"}</DialogTitle>
        <DialogDescription className="break-all">{filename}</DialogDescription>
        <div className="min-h-0 space-y-3 overflow-auto text-sm [overflow-wrap:anywhere]">
          {lists.map(l => <div key={l.kind} className="flex flex-wrap items-center gap-2 border-b pb-2">
            <strong>{l.name}</strong><span>{l.before}건</span><ArrowRight size={14}/>
            <strong className="text-base text-emerald-800">{total(l.kind, l.after)}건</strong>
            <span className="ml-auto text-slate-600">추가 {l.added} · 수정 {l.updated} · 제외 {l.skipped}</span>
          </div>)}
          {!!adjustments.length && <ul>{adjustments.map(row => <li key={row.kind + row.code} className="py-1">
            <b className="text-blue-800">{row.move ? "청구보류 → 해지" : "회사명 정정"}</b> {row.code} · {row.previousCompany !== row.company && row.previousCompany + " → "}{row.company}
          </li>)}</ul>}
          {!!candidates.length && <div className="rounded-md bg-rose-50 p-3 text-rose-900">
            <b>엑셀에 없는 {candidates.length}건 중 제거 {removals.length} · 유지 {candidates.length - removals.length}</b>
            {removals.map(row => <div key={rowKey(row)} className="mt-1">{names[row.kind]} · {row.code} · {row.company} {row.department}</div>)}
          </div>}
          {!!carry.length && <p>유형분석 별도 이월 {carry.length}건 · {carry.join(", ")}</p>}
          <p className="text-slate-600">{preserved}</p>
          {ai.warning && <p role="status" className="whitespace-pre-line text-amber-800">{ai.warning}</p>}
        </div>
        {critical && <label className="flex min-h-10 items-center gap-2 text-sm font-semibold">
          <input type="checkbox" className={check} checked={accepted} onChange={e => setAccepted(e.target.checked)}/>
          {removals.length ? "제거 " + removals.length + "건을 포함한 " : ""}변경 내역을 확인했습니다.
        </label>}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className={secondary} disabled={busy} onClick={() => { setConfirm(null); setAccepted(false) }}>돌아가기</button>
          <button type="button" className={primary} disabled={disabled || (critical && !accepted) || (bulk && !!bulkReason)}
            onClick={() => onConfirm({ removals, carry })}>
            {busy ? "저장 중…" : "반영 및 스냅샷 저장"}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  </div>
}
