"use client"

import { useEffect, useState } from "react"
import { ClipboardCheck, LoaderCircle } from "lucide-react"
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
    }, 105000)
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
      checked + "/" + review.eligible + "건 · 확인 항목 " + flags.length + "개"
  const warning = !review ? "사전 검수 결과를 불러오지 못했습니다."
    : [review.findings.length ? "기본 검수 확인 사항 " + review.findings.length + "건" : "",
      checked < review.eligible || flags.length ? status : ""].filter(Boolean).join("\n")
  return { waiting, status, flags, warning }
}

export function WorkbookReviewPanel({ review, ai }: {
  review: PreviewReview
  ai: ReturnType<typeof useWorkbookReview>
}) {
  const flagged = ai.flags.flatMap(({ index, field }) => {
    const row = review.targets[index]
    if (!row) return []
    const label = { company: "회사명 표기", department: "부서명 표기", industry: "업종과 회사명 일치 여부" }[field]
    const reference = field === "company" ? row.priorCompany : field === "department" ? row.priorDepartment : ""
    return [{ ...row, message: label + " 확인: " + row[field] + (reference ? " (비교: " + reference + ")" : "") }]
  })
  return <section aria-label="반영 전 검수" className="overflow-hidden rounded-lg border border-slate-200 text-sm">
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 bg-slate-50 px-4 py-2.5">
      <h3 className="flex items-center gap-2 font-bold"><ClipboardCheck size={17} aria-hidden="true"/>반영 전 검수</h3>
      <span>기본 검수 {review.rows}건 · 확인 사항 {review.findings.length}건</span>
      <span role="status" className="flex items-center gap-1.5 font-medium text-slate-700">
        {ai.waiting && <LoaderCircle size={15} className="animate-spin" aria-hidden="true"/>}{ai.status}
      </span>
    </div>
    <div className="flex flex-wrap gap-x-6 gap-y-1 px-4 py-2 tabular-nums">
      {review.counts.map(c => <span key={c.list}><b>{c.list}</b> · 추가 {c.added} · 수정 {c.updated}
        {c.moved > 0 && " · 보류에서 이동 " + c.moved} · 원장에 없음 {c.missing}</span>)}
    </div>
    {review.eligible > review.targets.length && <p className="px-4 pb-2 text-slate-600">AI 검수 범위: 변경 {review.eligible}건 중 표기 차이 등 우선 {review.targets.length}건</p>}
    {(!!flagged.length || !!review.findings.length) && <ul className="max-h-48 divide-y divide-slate-100 overflow-y-auto border-t">
      {[...flagged, ...review.findings].map((item, i) => <li key={i} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 break-words px-4 py-2">
        <span className="font-semibold text-amber-800">{i < flagged.length ? "AI 확인 요청" : "기본 확인"}</span>
        <span>{item.list} <b>{item.code}</b> {item.company}</span>
        <span className="min-w-0 text-slate-700">{item.message}</span>
      </li>)}
    </ul>}
  </section>
}
