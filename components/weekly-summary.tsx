"use client"

import { useEffect, useState } from "react"

type OptionColumn = { title: string; total: string }

// Older open reports may predate the M365 column. Never backfill a closed report.
export function useWeeklyM365(year: number | null, saved: OptionColumn[], source: OptionColumn[]) {
  const [live, setLive] = useState<{ year: number; total: string }>()
  const hasColumn = saved.some(column => column.title === "M365")
  const imported = source.find(column => column.title === "M365")
  const fallbackYear = hasColumn || imported ? null : year
  useEffect(() => {
    if (fallbackYear === null) {
      setLive(undefined)
      return
    }
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 10000)
    let disposed = false
    fetch("/api/options?category=M365&includeRecords=0&readOnly=1", {
      cache: "no-store", signal: controller.signal,
    }).then(async response => {
      if (!response.ok) throw new Error()
      const payload = await response.json()
      const count = payload.cards?.find((card: { category_code: string }) => card.category_code === "M365")?.count_value
      if (!Number.isSafeInteger(count) || count < 0) throw new Error()
      if (!disposed) setLive({ year: fallbackYear, total: count.toLocaleString("ko-KR") + "건" })
    }).catch(() => {
      if (!disposed) setLive({ year: fallbackYear, total: "조회 불가" })
    }).finally(() => clearTimeout(timer))
    return () => { disposed = true; clearTimeout(timer); controller.abort() }
  }, [fallbackYear])

  if (year === null || hasColumn) return null
  return imported?.total ?? (live?.year === year ? live.total : "조회 중")
}

export function WeeklyRevenueBasis({ price, mmdd }: { price: string; mmdd: string }) {
  return (
    <div className="revenue-basis" role="group" aria-label="매출 산정 기준">
      <div className="revenue-basis-price">
        <span>대당 연 단가</span>
        <strong>{price}원</strong>
        {mmdd && <span>{mmdd} 기준</span>}
      </div>
      <dl className="revenue-basis-formulas">
        <dt>주간 순증 매출</dt>
        <dd><span>금주 순증 대수 × 단가</span> <span>+ 추가 계약 금액</span></dd>
        <dt>연간 순증 매출</dt>
        <dd><span>누적순증 합계 × 단가</span> <span>+ (합계 − 매출순증) × 1,000,000</span> <span>+ 추가매출</span></dd>
        <dt>연간 누적 매출</dt>
        <dd><span>총 계약대수 × 단가</span> <span>+ 추가매출</span></dd>
      </dl>
      <dl className="revenue-basis-units">
        <div><dt>위약금·이전비</dt><dd>월별 집계</dd></div>
        <div><dt>월별 매출표 단위</dt><dd>백만 원</dd></div>
      </dl>
    </div>
  )
}

export function BillingHoldCount({ total, future }: { total: number; future: number }) {
  const [showAll, setShowAll] = useState(false)
  const weekly = total - future
  const count = (n: number) => n.toLocaleString("ko-KR") + "건"
  return (
    <div className="order-last flex w-full flex-wrap items-center gap-x-2 gap-y-0.5 @min-[760px]:order-none @min-[760px]:w-auto @min-[760px]:border-l @min-[760px]:border-slate-200 @min-[760px]:pl-4">
      <span className="whitespace-nowrap text-[13px] font-semibold text-slate-700">청구보류</span>
      <div aria-live="polite" aria-atomic="true" className="contents tabular-nums">
        <strong className="min-w-[4ch] whitespace-nowrap text-lg text-blue-700">{count(showAll ? total : weekly)}</strong>
        <div className="order-last break-keep text-xs text-slate-600 @max-[500px]:w-full">
          {showAll ? "금주 " + count(weekly) + " + 다음 달 이후 " + count(future)
            : "전체 " + count(total) + " 중 다음 달 이후 " + count(future) + " 제외"}
        </div>
      </div>
      <div role="group" aria-label="청구보류 집계 기준" className="inline-flex rounded-lg bg-slate-100 p-0.5 @max-[500px]:ml-auto">
        {["금주", "전체"].map(label => (
          <button key={label} type="button" aria-pressed={showAll === (label === "전체")}
            onClick={() => setShowAll(label === "전체")}
            className="min-h-9 min-w-11 rounded-md px-2 text-xs font-semibold text-slate-600 hover:text-blue-700 aria-pressed:bg-white aria-pressed:text-blue-700 aria-pressed:shadow-sm sm:min-h-7">
            {label}
          </button>
        ))}
      </div>
    </div>
  )
}
