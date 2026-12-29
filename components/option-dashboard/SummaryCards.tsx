import React from "react"
import { OptionCategory } from "../../hooks/use-option-dashboard-data"

type Props = {
  cards: OptionCategory[]
  activeCode?: string
  onSelect?: (code: string) => void
}

const accentByCode: Record<string, string> = {
  BOND: "bg-sky-500",
  INDEX: "bg-indigo-500",
  STOCK: "bg-emerald-500",
  LME: "bg-amber-500",
  SIGNAGE: "bg-cyan-500",
  SOFR: "bg-violet-500",
  M365: "bg-green-600",
}

export const SummaryCards = React.memo(function SummaryCards({ cards, activeCode, onSelect }: Props) {
  return (
    <div role="group" aria-label="옵션 종류" className="grid grid-cols-3 gap-1.5 sm:grid-cols-4 xl:grid-cols-7">
      {cards.map((card) => {
        const isActive = activeCode === card.category_code
        const accentClass = accentByCode[card.category_code] || "bg-slate-400"
        return (
          <button
            type="button"
            key={card.category_code}
            onClick={() => onSelect?.(card.category_code)}
            aria-pressed={isActive}
            className={`flex min-h-16 min-w-0 flex-col items-start justify-center gap-1 rounded-lg border px-2 py-2 text-left transition-colors sm:px-3 ${
              isActive
                ? "border-blue-500 bg-blue-50 text-blue-800 ring-1 ring-inset ring-blue-500"
                : "border-slate-200 text-slate-700 hover:border-blue-300 hover:bg-slate-50"
            }`}
          >
            <span className="flex items-center gap-1.5">
              <span className={`h-2 w-2 shrink-0 rounded-full ${accentClass}`} />
              <span className="break-keep text-xs font-semibold sm:text-[13px]">
                {card.category_name_ko}
              </span>
            </span>
            <span className="flex shrink-0 items-baseline gap-1 tabular-nums">
              <span className="text-lg font-bold leading-tight">
                {card.count_value ?? 0}
              </span>
              <span className="text-[11px] font-bold text-slate-500">{card.category_code === "M365" ? "대" : "건"}</span>
            </span>
          </button>
        )
      })}
    </div>
  )
})
