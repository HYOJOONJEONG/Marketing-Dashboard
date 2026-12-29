"use client"

import { useEffect, useId, useState } from "react"
import { BriefcaseBusiness, ChartNoAxesCombined, ChevronDown, ClipboardList, FileMinus2, ShieldCheck, type LucideIcon } from "lucide-react"

export const viewTitles = {
  documents: "보고서 작성",
  "daily-report": "업무일지",
  "weekly-report": "주간실적보고",
  contracts: "신규계약 리스트",
  "weekly-selection": "주간 반영 리스트",
  "type-analysis": "신규/대체/해지 유형 분석",
  "sales-watch": "AI 세일즈 워치",
  "manual-input": "수동 입력 리스트",
  collection: "계약서통합관리",
  "option-dashboard": "유료 옵션 정보 현황",
  termination: "해지 진행사항",
  "admin-page": "관리자페이지",
  "my-page": "내 페이지",
} as const

export type ViewKey = keyof typeof viewTitles
type DailyFocus = "today" | "status"
type MenuItem = { view: ViewKey; focus?: DailyFocus; label?: string }
type MenuGroup = { title: string; icon: LucideIcon; items: MenuItem[] }

const groups: MenuGroup[] = [
  {
    title: "업무일지", icon: ClipboardList,
    items: [
      { view: "daily-report", focus: "today", label: "데일리 업무일지" },
      { view: "daily-report", focus: "status", label: "제출 현황" },
    ],
  },
  {
    title: "실적 관리", icon: ChartNoAxesCombined,
    items: [
      { view: "weekly-report" }, { view: "manual-input" }, { view: "contracts" },
      { view: "weekly-selection" }, { view: "type-analysis" }, { view: "collection" },
      { view: "option-dashboard" },
    ],
  },
  { title: "해지 관리", icon: FileMinus2, items: [{ view: "termination" }] },
  { title: "영업지원", icon: BriefcaseBusiness, items: [{ view: "sales-watch" }, { view: "documents" }] },
]

type NavigationProps = {
  view: ViewKey
  dailyFocus: DailyFocus
  visibleViews: ViewKey[]
  onSelect: (view: ViewKey, focus?: DailyFocus) => void
}

const focusStyle = "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-blue-500"
const activeStyle = "bg-blue-50 font-bold text-blue-700"
const idleStyle = "font-medium text-slate-700 hover:bg-slate-50 hover:text-slate-950"

function NavigationGroup({ group, view, dailyFocus, visibleViews, onSelect }: NavigationProps & { group: MenuGroup }) {
  const listId = useId()
  const [expanded, setExpanded] = useState(true)
  const items = group.items.filter(item => visibleViews.includes(item.view))
  const current = items.find(item => item.view === view && (!item.focus || item.focus === dailyFocus))
  const Icon = group.icon

  // A link elsewhere in the dashboard may open a page inside a closed group.
  useEffect(() => {
    if (current) setExpanded(true)
  }, [current])

  if (!items.length) return null
  return (
    <div>
      <button type="button" aria-expanded={expanded} aria-controls={listId}
        onClick={() => setExpanded(open => !open)}
        className={`flex min-h-11 w-full items-center gap-2.5 rounded-md px-2.5 text-sm font-bold hover:bg-slate-50 lg:min-h-9 ${focusStyle} ${current ? "text-blue-700" : "text-slate-900"}`}>
        <Icon className={`size-[18px] shrink-0 ${current ? "text-blue-600" : "text-slate-500"}`} strokeWidth={1.8} aria-hidden="true" />
        {group.title}
        <ChevronDown aria-hidden="true" className={`ml-auto size-4 text-slate-500 motion-safe:transition-transform ${expanded ? "" : "-rotate-90"}`} />
      </button>
      <ul id={listId} hidden={!expanded} className="ml-[18px] space-y-0.5 border-l border-slate-200 pl-2">
        {items.map(item => (
          <li key={item.focus || item.view}>
            <button type="button" aria-current={item === current ? "page" : undefined}
              onClick={() => onSelect(item.view, item.focus)}
              className={`relative flex min-h-11 w-full items-center rounded-md px-3 py-1.5 text-left text-sm leading-5 break-keep lg:min-h-9 ${focusStyle} ${item === current ? activeStyle : idleStyle}`}>
              {item === current && <span aria-hidden="true" className="absolute -left-[10px] h-5 w-[3px] rounded-full bg-blue-600" />}
              {item.label || viewTitles[item.view]}
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}

export function DashboardNavigation(props: NavigationProps) {
  const adminActive = props.view === "admin-page"
  return (
    <nav aria-label="업무 메뉴" className="flex-1 space-y-2 py-3">
      {groups.map(group => <NavigationGroup key={group.title} group={group} {...props} />)}
      {props.visibleViews.includes("admin-page") && (
        <div className="border-t border-slate-100 pt-2">
          <button type="button" aria-current={adminActive ? "page" : undefined} onClick={() => props.onSelect("admin-page")}
            className={`flex min-h-11 w-full items-center gap-2.5 rounded-md px-2.5 text-sm lg:min-h-9 ${focusStyle} ${adminActive ? activeStyle : idleStyle}`}>
            <ShieldCheck className="size-[18px]" aria-hidden="true" strokeWidth={1.8} />
            {viewTitles["admin-page"]}
          </button>
        </div>
      )}
    </nav>
  )
}
