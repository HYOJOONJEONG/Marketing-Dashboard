import { useState, type ReactNode } from "react"

type Count = { label: string; count: number }

type Props = {
  total: number
  selected: number
  statuses: Count[]
  months: (Count & { sortKey: number })[]
  currentMonth: number
  recommenders: Count[]
  selectedRecommender: string | null
  onRecommenderChange: (name: string | null) => void
  children: ReactNode
}

const countText = (count: number) => count.toLocaleString("ko-KR") + "건"

export function ContractListOverview({
  total, selected, statuses, months, currentMonth, recommenders, selectedRecommender, onRecommenderChange, children,
}: Props) {
  const [includeEmpty, setIncludeEmpty] = useState(false)
  const visibleMonths = months.filter(month => includeEmpty || month.count > 0)

  return (
    <section aria-label="신규계약 현황" className="rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-[13px] text-slate-700 sm:px-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-semibold tabular-nums">
        <div className="flex items-center gap-2 whitespace-nowrap">
          전체 계약 <strong className="text-xl text-blue-700">{countText(total)}</strong>
        </div>
        <dl className="flex flex-wrap gap-x-4 gap-y-1 border-l border-slate-200 pl-4">
          {statuses.map(({ label, count }) => (
            <div key={label} className="flex items-center gap-1.5 whitespace-nowrap">
              <dt>{label}</dt>
              <dd className={label === "미회수" && count ? "text-amber-800" : "text-slate-950"}>{countText(count)}</dd>
            </div>
          ))}
        </dl>
        <span className="whitespace-nowrap rounded-md bg-slate-50 px-2 py-1 sm:ml-auto">주간 반영 선택 <strong className="ml-1 text-blue-700">{countText(selected)}</strong></span>
      </div>
      <div className="mt-2 flex flex-wrap items-baseline gap-x-3 gap-y-1 border-t border-slate-100 py-2">
        <span className="w-16 shrink-0 font-semibold">월별 실적</span>
        <dl className="flex min-w-0 flex-1 flex-wrap gap-x-4 gap-y-1 leading-5">
          {visibleMonths.map(({ label, count, sortKey }) => (
            <div key={sortKey} className={`flex items-baseline gap-1.5 whitespace-nowrap ${sortKey === currentMonth ? "font-semibold text-blue-700" : "text-slate-600"}`}>
              <dt>{label}</dt>
              <dd className={`font-semibold tabular-nums ${count === 0 ? "text-slate-500" : sortKey === currentMonth ? "" : "text-slate-950"}`}>{countText(count)}</dd>
            </div>
          ))}
          {!visibleMonths.length && <div><dt className="sr-only">실적</dt><dd>내역 없음</dd></div>}
        </dl>
        {months.some(month => !month.count) && (
          <label className="flex cursor-pointer items-center gap-1.5 whitespace-nowrap py-1 text-xs text-slate-600">
            <input type="checkbox" className="size-3.5 accent-blue-600" checked={includeEmpty}
              onChange={event => setIncludeEmpty(event.currentTarget.checked)} />
            0건 포함
          </label>
        )}
      </div>
      <div className="flex flex-col items-start gap-1.5 border-t border-slate-100 py-2 sm:flex-row sm:gap-3">
        <span className="w-16 shrink-0 font-semibold sm:py-1.5">권유자별</span>
        <div role="group" aria-label="권유자 필터" className="flex min-w-0 flex-wrap gap-1.5">
          {recommenders.map(({ label, count }) => (
            <button key={label} type="button" aria-pressed={selectedRecommender === label}
              onClick={() => onRecommenderChange(selectedRecommender === label ? null : label)}
              className="inline-flex min-h-10 max-w-full items-center gap-1.5 rounded-md border border-slate-200 px-2 text-slate-700 transition-colors hover:border-blue-300 hover:bg-slate-50 aria-pressed:border-blue-700 aria-pressed:bg-blue-700 aria-pressed:text-white sm:min-h-8">
              <span className="break-all">{label}</span>
              <strong className="shrink-0 font-semibold tabular-nums">{countText(count)}</strong>
            </button>
          ))}
          {!recommenders.length && <span className="py-1.5">내역 없음</span>}
        </div>
      </div>
      {children}
    </section>
  )
}
