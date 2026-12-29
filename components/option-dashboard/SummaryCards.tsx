import React from "react"
import { OptionCategory } from "../../hooks/use-option-dashboard-data"

type Props = {
  cards: OptionCategory[]
  activeCode?: string
  onSelect?: (code: string) => void
}

export const SummaryCards = React.memo(function SummaryCards({ cards, activeCode, onSelect }: Props) {
  return (
    <div role="group" aria-label="옵션 종류" className="flex flex-wrap gap-px overflow-hidden rounded-lg border border-slate-200 bg-slate-200">
      {cards.map((card) => {
        const isActive = activeCode === card.category_code
        return (
          <button
            type="button"
            key={card.category_code}
            onClick={() => onSelect?.(card.category_code)}
            aria-pressed={isActive}
            className={`flex min-h-16 min-w-0 grow basis-[48%] flex-col items-start justify-between gap-1 px-3 py-2 text-left transition-colors focus-visible:-outline-offset-2 @sm:basis-[24%] @4xl:basis-0 ${
              isActive
                ? "bg-blue-50 text-blue-800 shadow-[inset_0_-3px_0_#2563eb]"
                : "bg-white text-slate-700 hover:bg-slate-50"
            }`}
          >
            <span className="break-keep text-[13px] font-semibold [overflow-wrap:anywhere]">
              {card.category_name_ko}
            </span>
            <span className="flex shrink-0 items-baseline gap-1 tabular-nums">
              <span className="text-xl font-bold leading-tight">
                {card.count_value ?? 0}
              </span>
              <span className="text-xs font-medium">{card.category_code === "M365" ? "대" : "건"}</span>
            </span>
          </button>
        )
      })}
    </div>
  )
})
