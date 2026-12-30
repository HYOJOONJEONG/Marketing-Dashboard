import React, { useCallback, useEffect, useMemo, useState } from "react"
import { History, RefreshCw } from "lucide-react"
import type { OptionRemovalReason } from "../../lib/termination-reasons"
import { OptionHistory } from "./OptionHistory"
import { OptionDetailTable } from "./OptionDetailTable"
import { SummaryCards } from "./SummaryCards"
import { type OptionRecord, useOptionDashboardData } from "../../hooks/use-option-dashboard-data"

const idKindTabs = [
  { value: "contract", label: "계약 ID" },
  { value: "trial", label: "시험 ID" },
  { value: "free", label: "무료 ID" },
] as const

type OptionIdKind = (typeof idKindTabs)[number]["value"]

function normalizeOptionIdKind(value: unknown): OptionIdKind {
  const text = String(value ?? "").trim().toLowerCase()
  if (text === "trial" || text === "test" || text === "시험" || text === "테스트") return "trial"
  if (text === "free" || text === "무료" || text === "무상") return "free"
  return "contract"
}

export const OptionDashboardPage = React.memo(function OptionDashboardPage() {
  const [showHistory, setShowHistory] = useState(false)
  const [categoryFilter, setCategoryFilter] = useState("BOND")
  const [idKind, setIdKind] = useState<OptionIdKind>("contract")
  const [searchInput, setSearchInput] = useState("")
  const { data, loading, error, refresh } = useOptionDashboardData(categoryFilter)
  const cards = useMemo(() => {
    if (!data?.cards) return []
    return [...data.cards]
      .filter((card) => card.category_code !== "API")
      .sort((a, b) => (a.display_order || 0) - (b.display_order || 0))
  }, [data?.cards])
  const categories = useMemo(() => {
    if (!data?.categories) return []
    return data.categories.filter((cat) => cat.category_code !== "API")
  }, [data?.categories])
  const grouped = useMemo(() => {
    const groups: Record<OptionIdKind, OptionRecord[]> = {
      contract: [], trial: [], free: [],
    }
    for (const row of data?.records || []) {
      if (row.category_code === categoryFilter) groups[normalizeOptionIdKind(row.id_kind)].push(row)
    }
    return groups
  }, [categoryFilter, data?.records])
  const activeCategoryLabel = cards.find(card => card.category_code === categoryFilter)?.category_name_ko || "옵션"

  useEffect(() => {
    if (!categories.length) return
    const hasCurrent = categories.some((cat) => cat.category_code === categoryFilter)
    if (hasCurrent) return
    const fallback = categories.find((cat) => cat.category_code === "BOND")?.category_code || categories[0].category_code
    setCategoryFilter(fallback)
  }, [categories, categoryFilter])

  const handleSaveRecord = useCallback(async (record: OptionRecord) => {
    const response = await fetch("/api/options", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "upsert", record }),
    })
    const payload = await response.json().catch(() => null)
    if (!response.ok || !payload?.ok) {
      throw new Error(payload?.error || `옵션 저장 실패 (${response.status})`)
    }
    void refresh()
  }, [refresh])

  const handleDeleteRecord = useCallback(async (recordId: string, reason: OptionRemovalReason) => {
    const response = await fetch("/api/options", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "delete", record_id: recordId, reason }),
    })
    const payload = await response.json().catch(() => null)
    if (!response.ok || !payload?.ok) {
      throw new Error(payload?.error || `옵션 삭제 실패 (${response.status})`)
    }
    void refresh()
  }, [refresh])

  return (
    <section id="option-dashboard-section" aria-busy={!showHistory && loading} className="min-w-0 rounded-lg border border-slate-200 bg-white">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 pt-2 sm:px-4">
        <div role="group" aria-label="옵션 조회" className="flex gap-4">
          <button type="button" aria-pressed={!showHistory} onClick={() => setShowHistory(false)}
            className="min-h-11 border-b-2 border-transparent text-sm font-semibold text-slate-500 aria-pressed:border-blue-600 aria-pressed:text-slate-950 sm:text-base">
            유료 옵션별 현황
          </button>
          <button type="button" aria-pressed={showHistory} onClick={() => setShowHistory(true)}
            className="inline-flex min-h-11 items-center gap-1.5 border-b-2 border-transparent text-sm font-semibold text-slate-500 aria-pressed:border-blue-600 aria-pressed:text-slate-950 sm:text-base">
            <History size={16} aria-hidden/>해지 이력
          </button>
        </div>
        {!showHistory && <div className="flex items-center gap-2">
          {loading && <span role="status" className="text-xs text-slate-600">{data ? "목록 갱신 중" : "불러오는 중"}</span>}
          <button type="button" onClick={() => void refresh()} disabled={loading} title="옵션 새로고침" aria-label="옵션 새로고침"
            className="inline-flex size-9 items-center justify-center rounded-md text-slate-600 hover:bg-slate-100 hover:text-blue-700 disabled:text-slate-400">
            <RefreshCw className={`size-4 ${loading ? "motion-safe:animate-spin" : ""}`} />
          </button>
        </div>}
      </div>
      {showHistory && <OptionHistory />}
      <div hidden={showHistory}>
      {error && (
        <div role="alert" className="mx-3 my-2 flex flex-wrap items-center gap-2 rounded-md bg-rose-50 px-3 py-2 text-sm text-rose-800 sm:mx-4">
          {error} {data && "직전 조회 결과입니다."}
          <button type="button" className="font-semibold underline underline-offset-2" onClick={() => void refresh()}>다시 조회</button>
        </div>
      )}
      {!data && loading && (
        <div aria-hidden="true" className="space-y-3 p-4 motion-safe:animate-pulse">
          <div className="h-16 rounded-md bg-slate-100" />
          <div className="h-9 w-2/3 rounded-md bg-slate-100" />
          <div className="h-44 rounded-md bg-slate-50" />
        </div>
      )}
      {data && <>
        <div className="@container px-3 pb-4 pt-1 sm:px-4">
          <SummaryCards cards={cards} activeCode={categoryFilter} onSelect={setCategoryFilter} />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-y border-slate-200 bg-slate-50/60 px-3 py-2.5 sm:px-4">
          <h3 className="text-sm font-bold text-slate-900">{activeCategoryLabel}</h3>
          <div role="group" aria-label="ID 구분" className="grid w-full grid-cols-3 gap-1 rounded-lg bg-slate-200/70 p-1 sm:w-auto">
            {idKindTabs.map(tab => (
              <button key={tab.value} type="button" onClick={() => setIdKind(tab.value)}
                aria-pressed={idKind === tab.value}
                className="inline-flex min-h-10 flex-wrap items-center justify-center gap-x-2 rounded-md px-1 py-1 text-xs font-semibold text-slate-600 transition-colors hover:text-blue-700 aria-pressed:bg-white aria-pressed:text-blue-700 aria-pressed:shadow-sm sm:min-h-8 sm:px-4 sm:text-[13px]">
                <span className="whitespace-nowrap">{tab.label}</span>
                <span className="tabular-nums">{grouped[tab.value].length}</span>
              </button>
            ))}
          </div>
        </div>
        <fieldset disabled={loading || !!error} className="min-w-0 border-0 p-0">
          <OptionDetailTable
            records={grouped[idKind]}
            categories={categories}
            search={searchInput}
            selectedCategoryCode={categoryFilter}
            idKind={idKind}
            onSearchChange={setSearchInput}
            onSaveRecord={handleSaveRecord}
            onDeleteRecord={handleDeleteRecord}
          />
        </fieldset>
      </>}
      </div>
    </section>
  )
})
