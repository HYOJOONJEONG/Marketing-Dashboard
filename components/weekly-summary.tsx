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

export function annualRevenueExtrasLabel(year: number) {
  return year >= 2027 ? "추가 계약 금액 + 신사업 매출" : "추가매출"
}

export function WeeklyRevenueBasis({ price, mmdd, year }: { price: string; mmdd: string; year: number }) {
  const annualExtras = annualRevenueExtrasLabel(year)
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
        <dd><span>누적순증 합계 × 단가</span> <span>+ (합계 − 매출순증) × 1,000,000</span> <span>+ {annualExtras}</span></dd>
        <dt>연간 누적 매출</dt>
        <dd><span>총 계약대수 × 단가</span> <span>+ {annualExtras}</span></dd>
      </dl>
      <dl className="revenue-basis-units">
        <div><dt>위약금·이전비</dt><dd>월별 집계</dd></div>
        <div><dt>월별 매출표 단위</dt><dd>백만 원</dd></div>
      </dl>
    </div>
  )
}

type BusinessSale = {
  kind: string
  company: string
  idCode: string
  content: string
  note: string
  billingLabel: string
  billingType: string
  paymentYear: number
  enteredAmount: number
  annualAmount: number
}

export function WeeklyBusinessSales({ items }: { items: BusinessSale[] }) {
  const total = items.reduce((sum, item) => sum + item.annualAmount, 0)
  const money = (amount: number) => amount.toLocaleString("ko-KR") + "원"
  return (
    <>
      <div className="report-section-title business-sales-heading flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-[18px] font-bold print:break-after-avoid">
        <h2>신사업 매출 <span className="ml-1 text-sm font-medium text-slate-500 print:text-[10px]">{items.length}건</span></h2>
        <div className="flex items-baseline gap-2">
          <span className="text-[13px] font-medium text-slate-600 print:text-[10px]">연간 반영액 합계</span>
          <strong className="tabular-nums text-blue-700">{money(total)}</strong>
        </div>
      </div>
      <div className="overflow-x-auto rounded-md border border-slate-200 print:overflow-visible print:border-0">
        <table aria-label="신사업 매출" className="weekly-report-table print-business-sales w-full min-w-[850px] table-fixed text-sm print:min-w-0">
          <colgroup>
            <col style={{ width: "21%" }} /><col style={{ width: "20%" }} /><col style={{ width: "13%" }} />
            <col style={{ width: "15%" }} /><col style={{ width: "16%" }} /><col style={{ width: "15%" }} />
          </colgroup>
          <thead className="bg-slate-100 text-[13px] text-slate-700">
            <tr>{["회사 / ID", "내용", "납부 구분", "입력 금액", "연간 반영액", "비고"].map(label => (
              <th key={label} scope="col" className="px-3 py-2 font-semibold">{label}</th>
            ))}</tr>
          </thead>
          <tbody className="text-slate-800">
            {items.length ? items.map((item, index) => (
              <tr key={index} className="border-t border-slate-200 print:break-inside-avoid">
                <td className="px-3 py-2 text-left font-medium">{item.company || item.idCode || "-"}
                  {item.company && item.idCode && <span className="ml-1.5 text-[12px] font-normal text-slate-500 print:text-[9px]">{item.idCode}</span>}
                </td>
                <td className="px-3 py-2 text-left">{item.content || (item.kind === "additional-contract" ? "추가 계약 금액" : "-")}</td>
                <td className="px-2 py-2 text-center">{item.billingLabel}
                  {item.billingType === "multi-year" && <span className="block text-[12px] text-slate-500 print:text-[9px]">{item.paymentYear}년 결제</span>}
                </td>
                <td className="px-3 py-2 text-right">{money(item.enteredAmount)}</td>
                <td className="bg-sky-50/50 px-3 py-2 text-right font-semibold text-blue-700">{money(item.annualAmount)}</td>
                <td className="px-3 py-2 text-left text-slate-600">{item.note || "-"}</td>
              </tr>
            )) : <tr><td colSpan={6} className="py-3 text-center text-slate-500">등록된 신사업 매출이 없습니다.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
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
