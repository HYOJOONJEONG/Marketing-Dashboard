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

export function summarizeTerminationReasons(items: readonly { reason?: unknown }[]): [string, number][] {
  const groups = new Map<string, { label: string; count: number }>()
  for (const item of items) {
    const label = String(item.reason ?? "").trim() || "기타"
    const key = label.replace(/\s+/g, "")
    // Prefer an existing compact spelling without stripping spaces from free-text notes.
    const group = groups.get(key)
    if (group) {
      group.count++
      if (label === key) group.label = label
    } else {
      groups.set(key, { label, count: 1 })
    }
  }
  return [...groups.values()].sort((a, b) => b.count - a.count).map(({ label, count }) => [label, count])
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
