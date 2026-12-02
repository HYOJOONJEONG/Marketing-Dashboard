"use client"

import { useRef } from "react"
import { Calculator, X } from "lucide-react"
import { ADDITIONAL_SALE_BILLING_OPTIONS, cumulativeRevenueBreakdown } from "@/lib/additional-sales"

type Props = { year: number; value: string; totalContracts: unknown; unitPrice: unknown; additionalContractAmount: unknown; rows: any[] }
const money = (value: number) => `${value.toLocaleString("ko-KR")}원`

export function RevenueCalculationDialog(props: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const calculation = cumulativeRevenueBreakdown(props.totalContracts, props.unitPrice, props.additionalContractAmount, props.rows, props.year)
  return <>
    <button type="button" aria-label="연간 누적 매출 계산내역" onClick={() => dialog.current?.showModal()} className="flex min-h-10 w-full items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-left text-[14px]">
      <span>{props.value}</span><Calculator size={16} className="shrink-0 text-amber-700" aria-hidden="true" />
    </button>
    <dialog ref={dialog} aria-label="연간 누적 매출 계산내역" onClick={event => { if (event.target === event.currentTarget) dialog.current?.close() }} className="m-auto max-h-[85dvh] w-[calc(100%_-_2rem)] max-w-3xl overflow-y-auto rounded-lg border border-slate-200 bg-white p-0 text-slate-900 shadow-xl backdrop:bg-slate-950/40">
      <header className="sticky top-0 flex items-center justify-between gap-3 border-b bg-white px-5 py-4">
        <h2 className="text-base font-bold">{props.year}년 연간 누적 매출 계산내역</h2>
        <button type="button" aria-label="계산내역 닫기" title="닫기" onClick={() => dialog.current?.close()} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md hover:bg-slate-100"><X size={18} /></button>
      </header>
      <div className="space-y-5 p-5 text-sm">
        <dl className="space-y-3">
          <div className="flex flex-wrap justify-between gap-2"><dt className="font-semibold">단말 계약 매출</dt><dd className="text-right tabular-nums">{calculation.contracts.toLocaleString("ko-KR")}대 × {money(calculation.price)} = <strong>{money(calculation.terminalRevenue)}</strong></dd></div>
          <div className="flex flex-wrap justify-between gap-2"><dt>추가 계약 금액</dt><dd className="tabular-nums">{money(calculation.additionalContract)}</dd></div>
        </dl>
        <h3 className="font-semibold">추가매출 연간 환산 내역</h3>
        <div className="overflow-x-auto">
          <table aria-label="추가매출 연간 환산 내역" className="w-full min-w-[540px] border-collapse text-sm">
            <thead className="bg-sky-50 text-slate-700"><tr>{["회사 / ID", "납부 구분", "입력금액", "산식", "연간 반영액"].map(label => <th key={label} className="border-y border-slate-200 px-3 py-2 text-left font-semibold">{label}</th>)}</tr></thead>
            <tbody>{calculation.items.length ? calculation.items.map((item, index) => <tr key={index} className="border-b border-slate-100">
              <td className="max-w-52 break-words px-3 py-3">{item.company || item.content || "추가매출"}{item.idCode && <span className="block text-xs text-slate-500">{item.idCode}</span>}</td>
              <td className="whitespace-nowrap px-3 py-3">{item.billingType === "multi-year" ? `${item.prepaidYears}년 연선납` : ADDITIONAL_SALE_BILLING_OPTIONS.find(option => option.value === item.billingType)?.label}{item.billingType === "multi-year" && <span className="block text-xs text-slate-500">{item.paymentYear}~{item.paymentYear + item.prepaidYears - 1}년</span>}</td>
              <td className="whitespace-nowrap px-3 py-3 text-right tabular-nums">{money(item.enteredAmount)}</td>
              <td className="whitespace-nowrap px-3 py-3">{item.billingType === "multi-year" ? (item.paymentYear === props.year ? "결제연도 전액 반영" : "결제연도 외 0원") : `× ${item.multiplier}${item.billingType === "monthly" ? "개월" : "회"}`}</td>
              <td className="whitespace-nowrap px-3 py-3 text-right font-semibold tabular-nums">{money(item.annualAmount)}</td>
            </tr>) : <tr><td colSpan={5} className="py-5 text-center text-slate-500">등록된 추가매출 없음</td></tr>}</tbody>
          </table>
        </div>
        <dl className="space-y-3 border-t border-slate-200 pt-4">
          <div className="flex flex-wrap justify-between gap-2"><dt>추가매출 합계</dt><dd className="tabular-nums">{money(calculation.additionalSales)}</dd></div>
          <div className="flex flex-wrap justify-between gap-2 text-base font-bold"><dt>연간 누적 매출</dt><dd className="tabular-nums text-blue-700">{money(calculation.total)}</dd></div>
        </dl>
      </div>
    </dialog>
  </>
}
