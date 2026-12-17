"use client"

import React, { useEffect, useMemo, useRef, useState, useTransition } from "react"
import { InputActivityNotice, isEditingDashboardInput } from "./input-activity-notice"
import { AnnualReportSettings } from "./annual-report-settings"
import { hasUnsavedManualInput } from "@/lib/manual-input-unsaved"
import { preventDashboardInputDrag } from "@/lib/dashboard-input-drag"
import { ADDITIONAL_SALE_BILLING_OPTIONS, normalizeAdditionalSaleBilling, annualAdditionalSalesAmount, prepaidContractYears, prepaidPaymentYear } from "@/lib/additional-sales"
import { RevenueCalculationDialog } from "./revenue-calculation-dialog"
import { ReportReadonlyBoundary } from "./report-readonly-boundary"
import { useRouter } from "next/navigation"
import { ChevronDown, Clock3, KeyRound, LogOut, Menu, UserRound, X } from "lucide-react"
import { OptionDashboardPage } from "./option-dashboard/OptionDashboardPage"
import { OptionBadges } from "./option-dashboard/OptionBadges"
import { DailyReportPage } from "./daily-report/daily-report-page"
import { PersonalDashboard } from "./me/personal-dashboard"
import { AdminConsole } from "./admin/admin-console"
import { ContractWorkbookPanel } from "./contract-workbook-panel"
import { TypeAnalysisDashboard } from "./type-analysis/type-analysis-dashboard"
import { SalesWatchPreview } from "./sales-watch-preview"
import dynamic from "next/dynamic"

import { getIndustryGroupLabel } from "@/lib/industry-groups"
import { dashboardSlicesDiffer, hasProtectedSlice } from "@/lib/dashboard-collaboration"
import { buildPersonalDashboardData } from "@/lib/personal-dashboard"
import {
  DailyDirectoryUser,
  createEmptyDailyReportState,
  normalizeDailyReportState,
} from "@/lib/daily-report"
import type { UserTestIdEntry } from "@/lib/auth/model"
import typeAnalysisSource from "@/data/type-analysis-source.json"
import { typeAnalysisForYear, analysisRecordBelongsToYear } from "@/lib/type-analysis-year"

const DocumentWorkspace = dynamic(() => import("./documents/document-workspace").then(module => module.DocumentWorkspace), { ssr: false })

type ViewKey =
  | "documents"
  | "daily-report"
  | "weekly-report"
  | "contracts"
  | "weekly-selection"
  | "type-analysis"
  | "sales-watch"
  | "manual-input"
  | "collection"
  | "option-dashboard"
  | "termination"
  | "admin-page"
  | "my-page"

const VIEW_STATE_KEYS: Record<ViewKey, string[]> = {
  documents: [],
  "daily-report": ["dailyReport", "ui"],
  "weekly-report": ["weeklyReport", "currentYear", "years", "availableYears", "paidOptionSourceColumns", "ui"],
  "contracts": ["contracts", "currentYear", "years", "availableYears", "ui"],
  "weekly-selection": ["contracts", "ui"],
  "type-analysis": ["typeAnalysis", "ui"],
  "sales-watch": [],
  "manual-input": ["weeklyReport", "currentYear", "years", "availableYears", "paidOptionSourceColumns", "ui"],
  "collection": ["collection", "currentYear", "years", "availableYears", "ui"],
  "option-dashboard": ["ui"],
  "termination": ["termination", "ui"],
  "admin-page": ["ui"],
  "my-page": ["ui"],
}

const DASHBOARD_COLLAB_STATE_KEYS = new Set([
  "ui",
  "currentYear",
  "years",
  "availableYears",
  "dailyReport",
  "weeklyReport",
  "contracts",
  "typeAnalysis",
  "collection",
  "termination",
  "paidOptionSourceColumns",
])

function pickTopLevelState(source: any, keys: string[]) {
  return Object.fromEntries(keys.map((key) => [key, source?.[key]]))
}

function collectStateKeysForViews(views: ViewKey[]) {
  return Array.from(new Set(views.flatMap((viewKey) => VIEW_STATE_KEYS[viewKey] || [])))
}

function safeDailyText(value: unknown) {
  return String(value ?? "").trim()
}

function parseDailyTimestamp(value: unknown) {
  const time = Date.parse(String(value || ""))
  return Number.isFinite(time) ? time : 0
}

function dailyEntryKey(entry: any) {
  const date = safeDailyText(entry?.date)
  const teamName = safeDailyText(entry?.teamName)
  const userName = safeDailyText(entry?.userName)
  const userId = safeDailyText(entry?.userId)
  const id = safeDailyText(entry?.id)
  if (date && userId) return `${date}::${userId}`
  if (date && teamName && userName) return `${date}::${teamName}::${userName}`
  return id || `${Date.now()}::${Math.random()}`
}

function pickLatestDailyEntry(current: any, incoming: any) {
  if (!current) return incoming
  const currentTime = parseDailyTimestamp(current?.updatedAt || current?.submittedAt)
  const incomingTime = parseDailyTimestamp(incoming?.updatedAt || incoming?.submittedAt)
  return incomingTime >= currentTime ? { ...current, ...incoming } : current
}

function mergeDailyReportClientState(currentDailyReport: any, incomingDailyReport: any) {
  if (!incomingDailyReport || typeof incomingDailyReport !== "object" || Array.isArray(incomingDailyReport)) {
    return currentDailyReport
  }
  const merged = new Map<string, any>()
  ;(Array.isArray(currentDailyReport?.reports) ? currentDailyReport.reports : []).forEach((entry: any) => {
    merged.set(dailyEntryKey(entry), entry)
  })
  ;(Array.isArray(incomingDailyReport?.reports) ? incomingDailyReport.reports : []).forEach((entry: any) => {
    const key = dailyEntryKey(entry)
    merged.set(key, pickLatestDailyEntry(merged.get(key), entry))
  })
  return {
    ...currentDailyReport,
    ...incomingDailyReport,
    reports: Array.from(merged.values()),
    aiSummaries: Array.isArray(incomingDailyReport?.aiSummaries)
      ? incomingDailyReport.aiSummaries
      : Array.isArray(currentDailyReport?.aiSummaries)
        ? currentDailyReport.aiSummaries
        : [],
  }
}

function mergeDashboardUiClientState(currentUi: any, incomingUi: any) {
  if (!incomingUi || typeof incomingUi !== "object" || Array.isArray(incomingUi)) return currentUi
  const currentMenuUpdatedAt =
    currentUi?.menuUpdatedAt && typeof currentUi.menuUpdatedAt === "object" && !Array.isArray(currentUi.menuUpdatedAt)
      ? currentUi.menuUpdatedAt
      : {}
  const incomingMenuUpdatedAt =
    incomingUi?.menuUpdatedAt && typeof incomingUi.menuUpdatedAt === "object" && !Array.isArray(incomingUi.menuUpdatedAt)
      ? incomingUi.menuUpdatedAt
      : {}
  return {
    ...(currentUi || {}),
    ...incomingUi,
    menuUpdatedAt: {
      ...currentMenuUpdatedAt,
      ...incomingMenuUpdatedAt,
    },
  }
}

type CollectionTabKey = "integrated" | "long-term" | "delivery"
type SectionKey = "dailyReport" | "performance" | "termination"

const LAST_VIEW_SESSION_KEY = "infobiz-last-dashboard-view"
const PRESENCE_HEARTBEAT_RUSH_INTERVAL_MS = 15 * 1000
const PRESENCE_HEARTBEAT_DEFAULT_INTERVAL_MS = 45 * 1000
const PRESENCE_SNAPSHOT_RUSH_INTERVAL_MS = 15 * 1000
const PRESENCE_SNAPSHOT_DEFAULT_INTERVAL_MS = 45 * 1000
const DAILY_REPORT_POLL_RUSH_INTERVAL_MS = 5 * 1000
const DAILY_REPORT_POLL_DEFAULT_INTERVAL_MS = 20 * 1000
const DASHBOARD_COLLAB_POLL_RUSH_INTERVAL_MS = 6 * 1000
const DASHBOARD_COLLAB_POLL_DEFAULT_INTERVAL_MS = 12 * 1000

function getKstHour() {
  const formattedHour = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Seoul",
    hour: "2-digit",
    hour12: false,
  }).format(new Date())
  return Number(formattedHour) % 24
}

function isDailyReportRushHourKst() {
  const hour = getKstHour()
  return hour >= 16 && hour < 18
}

function getPresenceHeartbeatIntervalMs() {
  return isDailyReportRushHourKst() ? PRESENCE_HEARTBEAT_RUSH_INTERVAL_MS : PRESENCE_HEARTBEAT_DEFAULT_INTERVAL_MS
}

function getPresenceSnapshotIntervalMs() {
  return isDailyReportRushHourKst() ? PRESENCE_SNAPSHOT_RUSH_INTERVAL_MS : PRESENCE_SNAPSHOT_DEFAULT_INTERVAL_MS
}

function getDailyReportPollIntervalMs() {
  return isDailyReportRushHourKst() ? DAILY_REPORT_POLL_RUSH_INTERVAL_MS : DAILY_REPORT_POLL_DEFAULT_INTERVAL_MS
}

function getDashboardCollaborativePollIntervalMs() {
  return isDailyReportRushHourKst() ? DASHBOARD_COLLAB_POLL_RUSH_INTERVAL_MS : DASHBOARD_COLLAB_POLL_DEFAULT_INTERVAL_MS
}

function isViewKey(value: unknown): value is ViewKey {
  return (
    value === "documents" ||
    value === "daily-report" ||
    value === "weekly-report" ||
    value === "contracts" ||
    value === "weekly-selection" ||
    value === "type-analysis" ||
    value === "sales-watch" ||
    value === "manual-input" ||
    value === "collection" ||
    value === "option-dashboard" ||
    value === "termination" ||
    value === "admin-page" ||
    value === "my-page"
  )
}

const viewTitles: Record<ViewKey, string> = {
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
}

const manualSummaryAutoFields = new Set([
  "weeklyNetUnits",
  "weeklyNewContracts",
  "weeklyTerminationContracts",
  "newContractTotal",
  "holdTotal",
  "terminationTypeTotal",
])

const manualSummaryMatrixRows = [
  {
    title: "단말기 순증 및 해지",
    cells: [
      ["주간순증 합계", "weeklyNetUnits"],
      ["신규계약", "weeklyNewContracts"],
      ["해지계약", "weeklyTerminationContracts"],
      ["누적순증 합계", "cumulativeNetUnits"],
      ["누적신규 계약", "cumulativeNewContracts"],
      ["누적해지계약", "cumulativeTerminationContracts"],
      ["총 계약대수", "totalContracts"],
    ],
  },
  {
    title: "경쟁사 단말기 교체 현황",
    cells: [
      ["신규계약 합계", "newContractTotal"],
      ["타사교체", "competitorReplacement"],
      ["신규계약", "newReplacement"],
      ["단말 교체 현황", "competitorStatus"],
    ],
  },
  {
    title: "해지대기 및 청구보류",
    cells: [
      ["해지보류 합계", "holdTotal"],
      ["해지대기", "holdPending"],
      ["청구보류", "billingHold"],
      ["해지 진행 현황", "holdStatus"],
    ],
  },
  {
    title: "단말기 해지 유형",
    cells: [
      ["단말해지 합계", "terminationTypeTotal"],
      ["계약해지", "contractTermination"],
      ["타사교체", "competitorTermination"],
      ["타사 교체 현황", "competitorTerminationStatus"],
    ],
  },
]

type PresenceStatus = "online" | "away" | "offline"
type CreateStatus = "idle" | "saving" | "success"
type ManualSavePhase = "idle" | "dirty" | "saving" | "success" | "error"
type ContractSortKey =
  | "createdAt"
  | "registrationDate"
  | "companyName"
  | "departmentName"
  | "idCode"
  | "industry"
  | "contractMonth"
  | "recommender"
  | "documentStatus"
  | "replacementType"
  | "note"

type PresenceUser = {
  userId: string
  userName: string
  teamName: string
  title?: string | null
  avatarEmoji?: string | null
  currentPage: string
  currentSection: string
  status: PresenceStatus
  color: { bg: string; text: string; border: string; hex: string }
}

function getPresenceDotClass(status: PresenceStatus) {
  if (status === "online") return "bg-emerald-500"
  if (status === "away") return "bg-amber-400"
  return "bg-slate-300"
}

function getPresenceLabel(status: PresenceStatus) {
  if (status === "online") return "온라인"
  if (status === "away") return "자리비움"
  return "오프라인"
}

  const cardClass = "rounded-[24px] border border-slate-200 bg-white shadow-sm"
const tableClass = "w-full text-[14px]"
const thClass = "border-b border-slate-200 bg-slate-50 px-3 py-2.5 text-center text-[13px] font-semibold text-slate-600"
const tdClass = "border-t border-slate-200 px-3 py-2.5 align-middle text-center text-[14px] text-slate-800"
const weeklyReportTableClass = "weekly-report-table w-full table-fixed text-[14px]"
const weeklyThClass = "border-b border-slate-200 bg-slate-100 px-2.5 py-2 text-center text-[13px] font-semibold text-slate-700"
const weeklyTdClass = "border-t border-slate-200 px-2.5 py-2 text-center align-middle text-[14px] text-slate-800"
const manualTableInputClass =
  "h-9 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-center text-[13px] font-medium text-slate-800 outline-none transition focus:border-blue-300 focus:bg-white focus:ring-2 focus:ring-blue-100"
const manualTableTextInputClass =
  "h-9 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-[13px] font-medium text-slate-800 outline-none transition focus:border-blue-300 focus:bg-white focus:ring-2 focus:ring-blue-100"
const manualSectionTitleClass = "text-[15px] font-bold text-slate-900"
const manualHeaderCellClass = "border-b border-slate-200 bg-slate-50 px-3 py-2.5 text-center text-[13px] font-semibold text-slate-700"
const manualLabelCellClass = "w-[132px] bg-slate-50 px-3 py-2.5 text-center text-[13px] font-semibold text-slate-700"
const manualTableTitleRowClass = "border-b border-slate-200 bg-slate-50 px-4 py-2.5 text-left text-[16px] font-bold text-slate-900"
function toNumber(value: unknown) {
  const num = Number(String(value ?? "").replace(/,/g, ""))
  return Number.isNaN(num) ? 0 : num
}

function formatNumber(value: unknown) {
  return toNumber(value).toLocaleString("ko-KR")
}

function roundDecimal(value: unknown, digits = 2) {
  const factor = 10 ** digits
  const number = toNumber(value)
  return Math.round((number + Number.EPSILON) * factor) / factor
}

function formatRoundedDecimal(value: unknown, digits = 2) {
  const rounded = roundDecimal(value, digits)
  if (!Number.isFinite(rounded)) return ""
  return rounded.toFixed(digits).replace(/\.?0+$/, "")
}

function normalizeCustomerIdentifier(value: unknown) {
  return String(value ?? "").trim().toUpperCase()
}

function normalizeSearchIdentifier(value: unknown) {
  return String(value ?? "").replace(/[^a-zA-Z0-9]/g, "").toUpperCase()
}

function normalizeMergeIdentifierText(value: unknown) {
  return String(value ?? "").replace(/[^a-zA-Z0-9가-힣]/g, "").toUpperCase()
}

function normalizeTypeAnalysisIdCorrection(record: any) {
  const companyName = String(record?.companyName ?? "").replace(/\s+/g, "")
  const departmentName = String(record?.departmentName ?? "").replace(/\s+/g, "")
  const idCode = normalizeCustomerIdentifier(record?.idCode || record?.customerId)
  if (companyName.includes("대한소방공제회") && departmentName.includes("투자사업부") && idCode === "E250695") {
    return { ...record, idCode: "E250634" }
  }
  return record
}

function buildTypeAnalysisNewReflectionSourceMap(typeAnalysis: any) {
  const sourceMap = new Map<string, Set<string>>()
  const records = Array.isArray(typeAnalysis?.newReplacement?.records) ? typeAnalysis.newReplacement.records : []
  records.forEach((record: any) => {
    const idCode = normalizeCustomerIdentifier(record?.idCode || record?.customerId)
    if (!idCode) return
    const sourceId = normalizeCustomerIdentifier(record?.sourceId)
    const sourceIds = sourceMap.get(idCode) || new Set<string>()
    if (sourceId) sourceIds.add(sourceId)
    sourceMap.set(idCode, sourceIds)
  })
  return sourceMap
}

function buildReflectedContractDuplicateRowIds(contracts: any[], typeAnalysis: any) {
  const rowIds = new Set<string>()
  const idBuckets = new Map<string, string[]>()
  const reflectedSourceMap = buildTypeAnalysisNewReflectionSourceMap(typeAnalysis)

  ;(Array.isArray(contracts) ? contracts : []).forEach((row: any) => {
    const idCode = normalizeCustomerIdentifier(row?.idCode || row?.customerId)
    const rowId = normalizeCustomerIdentifier(row?.id)
    if (!idCode || !rowId) return
    const bucket = idBuckets.get(idCode) || []
    bucket.push(rowId)
    idBuckets.set(idCode, bucket)
  })

  idBuckets.forEach((bucket) => {
    if (bucket.length > 1) bucket.forEach((rowId) => rowIds.add(rowId))
  })

  ;(Array.isArray(contracts) ? contracts : []).forEach((row: any) => {
    const idCode = normalizeCustomerIdentifier(row?.idCode || row?.customerId)
    const rowId = normalizeCustomerIdentifier(row?.id)
    if (!idCode || !rowId) return
    const reflectedSourceIds = reflectedSourceMap.get(idCode)
    if (!reflectedSourceIds) return
    if (reflectedSourceIds.size === 0 || !reflectedSourceIds.has(rowId)) {
      rowIds.add(rowId)
    }
  })

  return rowIds
}

function matchesSearchQuery(value: unknown, query: string, identifierQuery: string) {
  const text = String(value ?? "").toLowerCase()
  if (query && text.includes(query)) return true
  if (identifierQuery && normalizeSearchIdentifier(value).includes(identifierQuery)) return true
  return false
}

function getContractSearchText(row: Record<string, unknown>) {
  return [
    row.registrationDate,
    row.createdAt,
    row.companyName,
    row.departmentName,
    row.idCode,
    row.industry,
    row.contractMonth,
    toContractMonthInputValue(row.contractMonth),
    row.recommender,
    row.documentStatus,
    row.replacementType,
    row.note,
  ]
}

function getTerminationSearchText(row: Record<string, unknown>) {
  return [
    row.companyName,
    row.departmentName,
    row.customerId,
    row.idCode,
    row.id,
    row.manager,
    row.reason,
    row.note,
  ]
}

function compareContractValue(rowA: Record<string, unknown>, rowB: Record<string, unknown>, key: string) {
  if (key === "createdAt" || key === "registrationDate") {
    return parseDateKey(rowA.registrationDate || rowA.createdAt) - parseDateKey(rowB.registrationDate || rowB.createdAt)
  }
  if (key === "contractMonth") {
    return parseContractMonthKey(rowA.contractMonth) - parseContractMonthKey(rowB.contractMonth)
  }
  if (key === "idCode") {
    return normalizeSearchIdentifier(rowA.idCode).localeCompare(normalizeSearchIdentifier(rowB.idCode), "ko", {
      numeric: true,
      sensitivity: "base",
    })
  }
  return String(rowA[key] ?? "").localeCompare(String(rowB[key] ?? ""), "ko", {
    numeric: true,
    sensitivity: "base",
  })
}

function sortContractsByKey<T extends Record<string, unknown>>(items: T[], key: string, dir: "asc" | "desc") {
  const factor = dir === "asc" ? 1 : -1
  return [...items].sort((a, b) => compareContractValue(a, b, key) * factor)
}

function formatMoney(value: unknown) {
  return `${formatNumber(value)}원`
}

function formatLastUpdated(value: unknown) {
  if (!value) return ""
  const date = new Date(String(value))
  if (Number.isNaN(date.getTime())) return ""
  const seoulDate = new Date(date.getTime() + 9 * 60 * 60 * 1000)
  const year = seoulDate.getUTCFullYear()
  const month = String(seoulDate.getUTCMonth() + 1).padStart(2, "0")
  const day = String(seoulDate.getUTCDate()).padStart(2, "0")
  const hour24 = seoulDate.getUTCHours()
  const period = hour24 >= 12 ? "오후" : "오전"
  const hour12 = hour24 % 12 || 12
  const minute = String(seoulDate.getUTCMinutes()).padStart(2, "0")
  return `${year}. ${month}. ${day}. ${period} ${String(hour12).padStart(2, "0")}:${minute}`
}

function UpdateTimestampBadge({ value }: { value: unknown }) {
  const label = formatLastUpdated(value)

  return (
    <div
      className={`inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 text-[12px] font-semibold text-slate-500 ${label ? "px-3" : "w-9 px-0"}`}
      title={label ? `최근 업데이트: ${label}` : "업데이트 기록 없음"}
      aria-label={label ? `최근 업데이트 ${label}` : "업데이트 기록 없음"}
      suppressHydrationWarning
    >
      <Clock3 className="h-3.5 w-3.5 text-slate-400" />
      {label ? (
        <>
          <span className="hidden text-slate-400 sm:inline">업데이트</span>
          <span className="whitespace-nowrap">{label}</span>
        </>
      ) : null}
    </div>
  )
}

function getSeoulTodayKey() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date())
}

function getTerminationManagerFallback(row: any) {
  const manager = String(row?.manager || "").trim()
  if (manager) return manager
  return ""
}

function backfillTerminationManagerRows(rows: any[] = []) {
  let changed = false
  const nextRows = rows.map((row) => {
    const manager = getTerminationManagerFallback(row)
    if (!manager || String(row?.manager || "").trim() === manager) return row
    changed = true
    return { ...row, manager }
  })
  return { rows: changed ? nextRows : rows, changed }
}

function backfillTerminationSheetManagers(sheet: any) {
  const nextSheet = { ...sheet }
  let changed = false

  ;(["items", "holdItems", "confirmedItems", "releasedHoldItems"] as const).forEach((key) => {
    const result = backfillTerminationManagerRows(nextSheet[key] || [])
    if (result.changed) {
      nextSheet[key] = result.rows
      changed = true
    }
  })

  return { sheet: changed ? nextSheet : sheet, changed }
}

function replaceDivisionName(text: unknown) {
  return String(text ?? "")
    .replace(/정보사업본부/g, "인포Biz본부")
    .replace(/정보사업1팀/g, "인포Biz1팀")
}

function sanitizeTerminationTitle(text: unknown) {
  return String(text ?? "").replace(/\(새시트\)/g, "").trim()
}

function isBrokenKoreanText(text: unknown) {
  const value = String(text ?? "")
  if (!value.trim()) return false
  return value.includes("�") || value.includes("?") || /[ÃÂÌÍÑÕØ]/.test(value)
}

function getSafeTerminationTeamLabel(value: unknown) {
  return isBrokenKoreanText(value) ? "인포Biz본부 인포Biz1팀" : String(value ?? "")
}

function getSafeTerminationGuidelines(value: unknown) {
  const fallback = ["1. 해지 발생 시 선보고 진행", "2. CRM 및 해지 리스트 등록"]
  if (!Array.isArray(value) || value.length === 0) return fallback
  const mapped = value
    .map((item) => String(item ?? "").trim())
    .filter(Boolean)
    .map((item, idx) =>
      isBrokenKoreanText(item)
        ? fallback[idx] || fallback[fallback.length - 1]
        : item.replace("해지 발생 시 본부장님 보고 진행", "해지 발생 시 선보고 진행"),
    )
  return mapped.length ? mapped : fallback
}

function escapeHtml(value: unknown) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

function formatNumericInputDisplay(value: unknown) {
  const digits = String(value ?? "").replace(/[^\d]/g, "")
  if (!digits) return ""
  return Number(digits).toLocaleString("ko-KR")
}

function normalizeDate(value: unknown) {
  const digits = String(value ?? "").replace(/[^\d]/g, "")
  if (digits.length > 8) return `${digits.slice(0, 4)}.${digits.slice(4, 6)}.${digits.slice(6, 8)}`
  if (digits.length === 8) return `${digits.slice(0, 4)}.${digits.slice(4, 6)}.${digits.slice(6, 8)}`
  if (digits.length === 6) return `20${digits.slice(0, 2)}.${digits.slice(2, 4)}.${digits.slice(4, 6)}`
  return String(value ?? "")
}

function formatDateOnlyDotted(value: unknown) {
  const digits = String(value ?? "").replace(/[^\d]/g, "")
  if (digits.length >= 8) return `${digits.slice(0, 4)}.${digits.slice(4, 6)}.${digits.slice(6, 8)}`
  return normalizeDate(value)
}

function normalizeMonth(value: unknown) {
  const digits = String(value ?? "").replace(/[^\d]/g, "")
  if (digits.length === 4) return `20${digits.slice(0, 2)}.${digits.slice(2, 4)}`
  if (digits.length === 6 && digits.startsWith("20")) return `${digits.slice(0, 4)}.${digits.slice(4, 6)}`
  if (digits.length === 8 && digits.startsWith("20")) return `${digits.slice(0, 4)}.${digits.slice(4, 6)}`
  return String(value ?? "")
}

function formatMonthLabel(value: unknown) {
  const normalized = normalizeMonth(value)
  const digits = normalized.replace(/[^\d]/g, "")
  if (digits.length === 6) return `${digits.slice(2, 4)}년 ${digits.slice(4, 6)}월`
  if (digits.length === 8) return `${digits.slice(2, 4)}년 ${digits.slice(4, 6)}월`
  return normalized
}

function toInputDate(value: unknown) {
  const digits = String(value ?? "").replace(/[^\d]/g, "")
  if (digits.length > 8) return `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`
  if (digits.length === 8) return `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`
  return ""
}

function toInputMonth(value: unknown) {
  const digits = String(value ?? "").replace(/[^\d]/g, "")
  if (digits.length === 4) return `20${digits.slice(0, 2)}-${digits.slice(2, 4)}`
  if (digits.length === 6 && digits.startsWith("20")) return `${digits.slice(0, 4)}-${digits.slice(4, 6)}`
  if (digits.length === 8 && digits.startsWith("20")) return `${digits.slice(0, 4)}-${digits.slice(4, 6)}`
  return ""
}

function parseDateKey(value: unknown) {
  const digits = String(value ?? "").replace(/[^\d]/g, "")
  if (digits.length === 6) {
    if (digits.startsWith("20")) return Number(`${digits}01`)
    return Number(`20${digits}`)
  }
  if (digits.length === 8) return Number(digits)
  return 0
}

function parseContractMonthParts(value: unknown) {
  const text = String(value ?? "").trim()
  if (!text) return null

  const yearMonthMatch = text.match(/(\d{2,4})\D+(\d{1,2})/)
  if (yearMonthMatch) {
    const rawYear = yearMonthMatch[1]
    const rawMonth = yearMonthMatch[2]
    const year = rawYear.length === 2 ? Number(`20${rawYear}`) : Number(rawYear)
    const month = Number(rawMonth)
    if (year && month >= 1 && month <= 12) return { year, month }
  }

  const digits = text.replace(/[^\d]/g, "")
  if (digits.length === 6) {
    const year = Number(digits.slice(0, 4))
    const month = Number(digits.slice(4, 6))
    if (year && month >= 1 && month <= 12) return { year, month }
  }
  if (digits.length === 4) {
    const year = Number(`20${digits.slice(0, 2)}`)
    const month = Number(digits.slice(2, 4))
    if (year && month >= 1 && month <= 12) return { year, month }
  }
  return null
}

function parseContractMonthKey(value: unknown) {
  const parts = parseContractMonthParts(value)
  if (parts) return parts.year * 100 + parts.month
  return 0
}

function getCurrentSeoulMonthKey() {
  return parseContractMonthKey(getSeoulTodayKey())
}

function isFutureBillingHold(row: any, currentMonthKey = getCurrentSeoulMonthKey()) {
  const startMonthKey = parseContractMonthKey(row?.startDate)
  return Boolean(startMonthKey && currentMonthKey && startMonthKey > currentMonthKey)
}

const monthSortKeys = new Set(["startDate", "endDate", "contractMonth", "claimMonth", "billingMonth", "billing_month"])

function getTemporalSortKey(key: unknown, value: unknown) {
  const keyName = String(key)
  if (monthSortKeys.has(keyName)) {
    const monthKey = parseContractMonthKey(value)
    return monthKey ? monthKey * 100 + 1 : 0
  }
  if (keyName.endsWith("Date")) return parseDateKey(value)
  return 0
}

function toContractMonthInputValue(value: unknown) {
  const parts = parseContractMonthParts(value)
  if (!parts) return ""
  return `${String(parts.year).padStart(4, "0")}-${String(parts.month).padStart(2, "0")}`
}

function fromContractMonthInputValue(value: unknown) {
  const text = String(value ?? "").trim()
  const match = text.match(/^(\d{4})-(\d{2})$/)
  if (!match) return text
  const year = match[1].slice(-2)
  const month = String(Number(match[2]))
  return `${year}년 ${month}월`
}

function sortByDateDesc<T extends Record<string, unknown>>(items: T[], key: keyof T) {
  return [...items].sort((a, b) => parseDateKey(b[key]) - parseDateKey(a[key]))
}

function sortByKey<T extends Record<string, unknown>>(items: T[], key: keyof T, dir: "asc" | "desc") {
  const factor = dir === "asc" ? 1 : -1
  return [...items].sort((a, b) => {
    const left = a[key]
    const right = b[key]
    const leftTemporal = getTemporalSortKey(key, left)
    const rightTemporal = getTemporalSortKey(key, right)
    if (leftTemporal || rightTemporal) {
      if (!leftTemporal) return 1
      if (!rightTemporal) return -1
      return (leftTemporal - rightTemporal) * factor
    }
    return String(left ?? "").localeCompare(String(right ?? ""), "ko", {
      numeric: true,
      sensitivity: "base",
    }) * factor
  })
}

function sanitizeText(text: unknown, fallback: string) {
  const value = String(text ?? "").trim()
  if (!value) return fallback
  if (/[가-힣]/.test(value)) return value
  if (/원/.test(value)) return value
  return fallback
}

function sanitizeSummaryText(text: unknown, fallback: string) {
  const value = String(text ?? "").trim()
  if (!value) return fallback
  if (/[가-힣]/.test(value)) return value
  return fallback
}

function sanitizeCellValue(value: unknown, fallback = "") {
  if (value == null) return fallback
  const text = String(value ?? "").trim()
  return text
}

function buildRevenueRows(rows: any[]) {
  const fallbackLabels = ["매출순증", "위약금", "이전비", "합계"]
  const fallbackKeys = ["sales", "penalty", "move", "total"]
  return (Array.isArray(rows) ? rows : []).map((row, index) => ({
    ...row,
    key: row?.key || fallbackKeys[index] || `row-${index}`,
    label: sanitizeSummaryText(row?.label, fallbackLabels[index] || `항목 ${index + 1}`),
    months: Array.from({ length: 12 }, (_, monthIndex) => toNumber(row?.months?.[monthIndex])),
  }))
}

function isSalesRevenueRow(row: any) {
  return String(row?.key || "").trim() === "sales" || String(row?.label || "").trim() === "매출순증"
}

function getRevenueCellPrecision(row: any) {
  return isSalesRevenueRow(row) ? 1 : 2
}

function toRevenueCellNumber(row: any, value: unknown) {
  const text = String(value ?? "").trim()
  if (!text) return 0
  return roundDecimal(text, getRevenueCellPrecision(row))
}

function formatRevenueCellDisplay(row: any, value: unknown) {
  const text = sanitizeCellValue(value, "")
  if (!text) return ""
  if (!/[0-9]/.test(text)) return text
  return formatRoundedDecimal(text, getRevenueCellPrecision(row))
}

function sumRevenueMonths(row: any, months = row?.months || []) {
  return roundDecimal((months || []).reduce((sum: number, value: unknown) => sum + toRevenueCellNumber(row, value), 0), 2)
}

function sumRevenueMonth(rows: any[], monthIndex: number) {
  return roundDecimal((rows || []).reduce((sum, row) => sum + toRevenueCellNumber(row, row?.months?.[monthIndex]), 0), 2)
}

function buildRevenueRowsWithComputedTotal(rows: any[]) {
  const fallbackLabels = ["매출순증", "위약금", "이전비", "합계"]
  const fallbackKeys = ["sales", "penalty", "move", "total"]
  const normalizedRows = (Array.isArray(rows) ? rows : []).map((row, index) => ({
    ...row,
    key: row?.key || fallbackKeys[index] || `row-${index}`,
    label: sanitizeSummaryText(row?.label, fallbackLabels[index] || `항목 ${index + 1}`),
    months: Array.from({ length: 12 }, (_, monthIndex) => sanitizeCellValue(row?.months?.[monthIndex], "")),
  }))
  const baseRows = normalizedRows.filter((row) => String(row?.label || "").trim() !== "합계")
  if (!baseRows.length) return normalizedRows

  const lastActiveMonthIndex = baseRows.reduce((lastIndex, row) => {
    const rowLastIndex = (row.months || []).reduce((latest: number, value: unknown, monthIndex: number) => {
      const text = String(value ?? "").trim()
      if (!text) return latest
      return parseLooseNumber(text) !== 0 ? monthIndex : latest
    }, -1)
    return Math.max(lastIndex, rowLastIndex)
  }, -1)
  const displayBaseRows = baseRows.map((row) => ({
    ...row,
    months: (row.months || []).map((value: unknown, monthIndex: number) => {
      const text = sanitizeCellValue(value, "")
      if (monthIndex > lastActiveMonthIndex && parseLooseNumber(text) === 0) return ""
      return formatRevenueCellDisplay(row, text)
    }),
  }))

  const totalMonths = Array.from({ length: 12 }, (_, monthIndex) =>
    displayBaseRows.some((row) => String(row?.months?.[monthIndex] ?? "").trim() !== "")
      ? sumRevenueMonth(displayBaseRows, monthIndex)
      : "",
  )
  const totalRow =
    normalizedRows.find((row) => String(row?.label || "").trim() === "합계") || {
      key: "total",
      label: "합계",
      months: Array(12).fill(0),
    }

  return [
    ...displayBaseRows,
    {
      ...totalRow,
      key: totalRow.key || "total",
      label: "합계",
      months: totalMonths,
    },
  ]
}

const goalRowTemplate2026 = [
  { month: "1월", netTarget: 45, targetContracts: 6149, quarterNetTarget: 105, monthlyActual: 47, quarterActual: 106, gap: 1 },
  { month: "2월", netTarget: 30, targetContracts: 6179, quarterNetTarget: "", monthlyActual: 24, quarterActual: "", gap: "" },
  { month: "3월", netTarget: 30, targetContracts: 6209, quarterNetTarget: "", monthlyActual: 35, quarterActual: "", gap: "" },
  { month: "4월", netTarget: 30, targetContracts: 6239, quarterNetTarget: 70, monthlyActual: 7, quarterActual: 7, gap: "" },
  { month: "5월", netTarget: 20, targetContracts: 6259, quarterNetTarget: "", monthlyActual: "", quarterActual: "", gap: "" },
  { month: "6월", netTarget: 20, targetContracts: 6279, quarterNetTarget: "", monthlyActual: "", quarterActual: "", gap: "" },
  { month: "7월", netTarget: 20, targetContracts: 6299, quarterNetTarget: 55, monthlyActual: "", quarterActual: "", gap: "" },
  { month: "8월", netTarget: 20, targetContracts: 6319, quarterNetTarget: "", monthlyActual: "", quarterActual: "", gap: "" },
  { month: "9월", netTarget: 15, targetContracts: 6334, quarterNetTarget: "", monthlyActual: "", quarterActual: "", gap: "" },
  { month: "10월", netTarget: 15, targetContracts: 6349, quarterNetTarget: 30, monthlyActual: "", quarterActual: "", gap: "" },
  { month: "11월", netTarget: 15, targetContracts: 6364, quarterNetTarget: "", monthlyActual: "", quarterActual: "", gap: "" },
  { month: "12월", netTarget: 0, targetContracts: 6364, quarterNetTarget: "", monthlyActual: "", quarterActual: "", gap: "" },
  { month: "합계", netTarget: 260, targetContracts: 6364, quarterNetTarget: 260, monthlyActual: 113, quarterActual: 113, gap: -147 },
] as const

const paidOptionInfoColumns = [
  {
    title: "해외채권",
    total: "122건",
    rows: [
      ["국내은행", "14건"],
      ["국내증권", "43건"],
      ["보험사", "33건"],
      ["자산운용", "8건"],
      ["중개사", "3건"],
      ["공제회", "3건"],
      ["연기금/공사", "11건"],
      ["평가사", "2건"],
      ["외국계은행", "1건"],
      ["일반기업", "1건"],
      ["기타금융", "3건"],
    ],
  },
  {
    title: "해외지수",
    total: "152건",
    rows: [
      ["국내은행", "19건"],
      ["국내증권", "70건"],
      ["보험사", "15건"],
      ["자산운용", "0건"],
      ["연기금/공사", "2건"],
      ["외국계은행", "30건"],
      ["선물중개사", "6건"],
      ["일반기업", "6건"],
      ["공제회", "4건"],
    ],
  },
  {
    title: "해외종목",
    total: "10건",
    rows: [
      ["국내은행", "2건"],
      ["자산운용", "3건"],
      ["일반기업", "2건"],
      ["보험사", "3건"],
    ],
  },
  {
    title: "LME",
    total: "27건",
    rows: [
      ["국내은행", "1건"],
      ["외국계은행", "6건"],
      ["일반기업", "19건"],
    ],
  },
  {
    title: "전광판",
    total: "16건",
    rows: [
      ["국내은행", "8건"],
      ["국내증권", "1건"],
      ["일반기업", "3건"],
      ["기타금융", "1건"],
      ["연기금/공사", "1건"],
      ["정부기관", "1건"],
    ],
  },
  {
    title: "SOFR",
    total: "171건",
    rows: [
      ["국내은행", "37건"],
      ["국내증권", "4건"],
      ["기타금융", "2건"],
      ["외국계은행", "22건"],
      ["일반기업", "91건"],
      ["공사", "7건"],
      ["보험", "6건"],
      ["연기금", "1건"],
      ["자산운용", "1건"],
    ],
  },
] as const

const paidOptionOrderedTitles = ["해외채권", "해외지수", "해외종목", "LME", "전광판", "SOFR", "M365"] as const
const paidOptionTitleByCode: Record<string, string> = {
  BOND: "해외채권",
  INDEX: "해외지수",
  STOCK: "해외종목",
  LME: "LME",
  SIGNAGE: "전광판",
  API: "API",
  SOFR: "SOFR",
  M365: "M365",
}

function normalizePaidOptionTitle(text: unknown, fallback = "") {
  const value = String(text ?? "").trim()
  if (paidOptionOrderedTitles.includes(value as any)) return value
  return sanitizeSummaryText(value, fallback)
}

function getPaidOptionColumnTitle(column: any, index = 0) {
  const code = String(column?.category_code || "").trim().toUpperCase()
  const fallbackByCode = paidOptionTitleByCode[code] || ""
  const fallbackByIndex = normalizePaidOptionTitle(paidOptionInfoColumns[index]?.title, "")
  return normalizePaidOptionTitle(column?.title, fallbackByCode || fallbackByIndex)
}

const weeklyTerminationOverviewRows = [
  { label: "주간", values: ["3", "1", "3", "", "1", "1", "", "", "1", "9"] },
  { label: "누적", values: ["40", "5", "36", "6", "1", "1", "5", "", "1", "95"] },
  { label: "비율", values: ["42%", "5%", "38%", "6%", "1%", "1%", "5%", "0%", "1%", "100%"] },
] as const

const weeklyIndustryOverviewRows = [
  { label: "신규", values: ["88", "7", "6", "32", "9", "24", "6", "6", "30", "208"] },
  { label: "순증", values: ["37", "5", "1", "25", "2", "9", "5", "5", "24", "113"] },
] as const

function buildPaidOptionInfoColumns(columns: any[]) {
  const source = Array.isArray(columns) && columns.length ? columns : paidOptionInfoColumns
  const baseByTitle = new Map<string, any>(
    paidOptionInfoColumns
      .filter((column) => String(column.title) !== "API")
      .map((column) => [column.title, column]),
  )
  const sourceByTitle = new Map<string, any>()
  source.forEach((column: any, idx: number) => {
    const title = getPaidOptionColumnTitle(column, idx)
    if (!paidOptionOrderedTitles.includes(title as any)) return
    sourceByTitle.set(title, column)
  })

  return paidOptionOrderedTitles.filter(title => title !== "M365" || sourceByTitle.has(title)).map((title, index) => {
    const fromSource = sourceByTitle.get(title) || {}
    const fromBase = baseByTitle.get(title) || {}
    const sourceRows = title === "해외지수" ? fromBase?.rows : fromSource?.rows
    const rows = Array.isArray(sourceRows)
      ? sourceRows.map((row: any) => [
          sanitizeSummaryText(Array.isArray(row) ? row[0] : row?.[0], ""),
          sanitizeCellValue(Array.isArray(row) ? row[1] : row?.[1], ""),
        ])
      : Array.isArray(fromBase?.rows)
        ? [...fromBase.rows]
        : []
    const rowTotal = rows.reduce((sum: number, row: any[]) => sum + parseLooseNumber(row?.[1]), 0)
    const sourceTotal = formatCountToKoreanUnit(fromSource?.total ?? fromSource?.count_value, "")
    const computedTotal = rowTotal > 0 ? `${rowTotal}건` : ""
    return {
      id: fromSource?.id || fromBase?.id || `paid-option-${index}`,
      title,
      total:
        sourceTotal ||
        (title === "해외지수" && computedTotal
          ? computedTotal
          : formatCountToKoreanUnit(fromBase?.total, "0건")),
      rows,
    }
  })
}

function buildManualPaidOptionSummaryColumns(columns: any[]) {
  return buildPaidOptionInfoColumns(columns).map((column: any, index: number) => ({
    id: String(column?.id || `paid-option-${index}`),
    title: normalizePaidOptionTitle(column?.title, paidOptionOrderedTitles[index] || ""),
    total: formatCountToKoreanUnit(column?.total ?? column?.count_value, "0건"),
    rows: [],
  }))
}

function formatCountToKoreanUnit(value: unknown, fallback = "0건") {
  const text = String(value ?? "").trim()
  if (!text) return fallback
  if (text.endsWith("건")) return text
  const parsed = parseLooseNumber(text)
  if (!Number.isFinite(parsed)) return fallback
  return `${parsed}건`
}

function applySeedTotalsToPaidOptionColumns(columns: any[], cards: any[]) {
  const normalizedColumns = buildPaidOptionInfoColumns(columns)
  const titleByCode = new Map<string, string>(
    Object.entries(paidOptionTitleByCode).map(([code, title]) => [String(code).trim(), String(title).trim()]),
  )
  const countByTitle = new Map<string, string>()
  ;(Array.isArray(cards) ? cards : []).forEach((card: any) => {
    const code = String(card?.category_code || "").trim()
    if (code === "API") return
    const title = titleByCode.get(code) || sanitizeSummaryText(card?.category_name_ko, "")
    if (!title) return
    countByTitle.set(title, formatCountToKoreanUnit(card?.count_value))
  })
  return normalizedColumns.map((column: any) => {
    const rowTotal = (column.rows || []).reduce((sum: number, row: any[]) => sum + parseLooseNumber(row?.[1]), 0)
    const importedTotal = countByTitle.get(column.title)
    return {
      ...column,
      total:
        importedTotal ||
        (column.title === "해외지수" && rowTotal > 0
          ? `${rowTotal}건`
          : formatCountToKoreanUnit(column.total, "0건")),
    }
  })
}

function mergePaidOptionImportedTotals(columns: any[], importedColumns: any[] | null) {
  const source = buildPaidOptionInfoColumns(columns)
  if (!Array.isArray(importedColumns) || !importedColumns.length) return source
  const importedByTitle = new Map<string, string>()
  importedColumns.forEach((column: any, index: number) => {
    const title = getPaidOptionColumnTitle(column, index)
    if (!paidOptionOrderedTitles.includes(title as any)) return
    const total = formatCountToKoreanUnit(column?.total ?? column?.count_value, "")
    if (total) importedByTitle.set(title, total)
  })
  return source.map((column: any) => {
    const importedTotal = importedByTitle.get(normalizePaidOptionTitle(column?.title, ""))
    return importedTotal ? { ...column, total: importedTotal } : column
  })
}

function parsePaidOptionImportStatusTotals(status: string) {
  const totals = new Map<string, string>()
  const text = String(status || "").trim()
  if (!text.startsWith("반영 완료:")) return totals
  text
    .replace(/^반영 완료:\s*/, "")
    .split("·")
    .forEach((part) => {
      const value = part.trim()
      const matched = value.match(/^(.+?)\s+([0-9,]+건)$/)
      if (!matched) return
      const title = normalizePaidOptionTitle(matched[1], "")
      if (!paidOptionOrderedTitles.includes(title as any)) return
      totals.set(title, formatCountToKoreanUnit(matched[2], ""))
    })
  return totals
}

function applyPaidOptionTotalOverrides(columns: any[], totalsByTitle: Map<string, string>) {
  const source = buildPaidOptionInfoColumns(columns)
  if (!totalsByTitle.size) return source
  return source.map((column: any) => {
    const title = normalizePaidOptionTitle(column?.title, "")
    const total = totalsByTitle.get(title)
    return total ? { ...column, total } : column
  })
}

function buildPaidOptionImportStatus(columns: any[]) {
  const normalizedColumns = buildPaidOptionInfoColumns(columns)
  return `반영 완료: ${normalizedColumns.map((column: any) => `${column.title} ${column.total}`).join(" · ")}`
}

function normalizePaidOptionIdKind(value: unknown): "contract" | "trial" | "free" {
  const raw = String(value ?? "").trim().toLowerCase()
  if (raw === "trial" || raw === "test" || raw === "시험" || raw === "테스트") return "trial"
  if (raw === "free" || raw === "무료" || raw === "무상") return "free"
  return "contract"
}

function isContractPaidOptionRecord(record: any) {
  return normalizePaidOptionIdKind(record?.id_kind ?? record?.id_type ?? record?.idGroup ?? record?.option_id_type) === "contract"
}

function getPaidOptionRecordCountByCode(records: any[]) {
  const byCode = new Map<string, any[]>()
  ;(Array.isArray(records) ? records : []).forEach((record: any) => {
    if (!isContractPaidOptionRecord(record)) return
    const code = String(record?.category_code || "").trim().toUpperCase()
    if (!code || code === "API") return
    if (code === "M365") return // Use the server's unique active paid ID count.
    if (!byCode.has(code)) byCode.set(code, [])
    byCode.get(code)!.push(record)
  })

  const countByCode = new Map<string, number>()
  paidOptionOrderedTitles.forEach((title) => {
    const code = Object.entries(paidOptionTitleByCode).find(([, mappedTitle]) => mappedTitle === title)?.[0] || ""
    const rows = byCode.get(code) || []
    if (!rows.length) return
    if (code === "INDEX" || code === "LME") {
      countByCode.set(code, new Set(rows.map((row) => String(row?.user_id || "").trim()).filter(Boolean)).size)
      return
    }
    if (code === "SOFR") {
      const total = rows.reduce((sum, row) => {
        const applyCount = parseLooseNumber(row?.apply_count)
        return sum + (applyCount > 0 ? applyCount : 0)
      }, 0)
      countByCode.set(code, total)
      return
    }
    countByCode.set(code, rows.length)
  })
  return countByCode
}

function applyOptionDashboardPayloadToPaidOptionColumns(columns: any[], payload: any) {
  const cards = Array.isArray(payload?.cards) ? payload.cards : []
  const records = Array.isArray(payload?.records) ? payload.records : []
  const recordCounts = getPaidOptionRecordCountByCode(records)
  const cardsWithRecordCounts = cards.map((card: any) => {
    const code = String(card?.category_code || "").trim().toUpperCase()
    const recordCount = recordCounts.get(code)
    return recordCount == null ? card : { ...card, count_value: recordCount }
  })
  const existingCodes = new Set(cardsWithRecordCounts.map((card: any) => String(card?.category_code || "").trim().toUpperCase()))
  recordCounts.forEach((count, code) => {
    if (existingCodes.has(code)) return
    cardsWithRecordCounts.push({
      category_code: code,
      category_name_ko: paidOptionTitleByCode[code] || code,
      count_value: count,
    })
  })
  const source = buildPaidOptionInfoColumns(columns)
  if (existingCodes.has("M365") && !source.some(column => column.title === "M365")) {
    source.push({ id: "paid-option-m365", title: "M365", total: "0건", rows: [] })
  }
  return applySeedTotalsToPaidOptionColumns(source, cardsWithRecordCounts)
}

function buildTerminationOverviewRows(rows: any[]) {
  return (Array.isArray(rows) && rows.length ? rows : weeklyTerminationOverviewRows).map((row: any, index: number) => ({
    label: sanitizeSummaryText(row?.label, weeklyTerminationOverviewRows[index]?.label || `행 ${index + 1}`),
    values: Array.from({ length: reportTerminationColumnsStatic.length }, (_, valueIndex) =>
      sanitizeCellValue(row?.values?.[valueIndex], weeklyTerminationOverviewRows[index]?.values?.[valueIndex] || ""),
    ),
  }))
}

function buildWeeklyIndustryOverviewRows(rows: any[]) {
  return (Array.isArray(rows) && rows.length ? rows : weeklyIndustryOverviewRows).map((row: any, index: number) => ({
    label: sanitizeSummaryText(row?.label, weeklyIndustryOverviewRows[index]?.label || `행 ${index + 1}`),
    values: buildIndustryRowValuesWithTotal(
      Array.from({ length: reportIndustryColumnsStatic.length }, (_, valueIndex) =>
        sanitizeCellValue(row?.values?.[valueIndex], weeklyIndustryOverviewRows[index]?.values?.[valueIndex] || ""),
      ),
    ),
  }))
}

const reportTerminationColumnsStatic = ["계약만료", "비용절감", "퇴사", "조직개편", "휴직,장기출장", "합병매각", "활용도 저조", "타사대체", "비용미납", "합계"] as const
const reportIndustryColumnsStatic = ["국내증권", "국내은행", "외국계", "자산운용", "보험사", "일반기업", "공사/정부", "연기금", "기타금융", "합계"] as const

const terminationReasonAlias: Record<string, string> = {
  "사용자퇴사": "퇴사",
  "사용자이동퇴사": "퇴사",
  "휴직/장기출장": "휴직,장기출장",
  "휴직·장기출장": "휴직,장기출장",
  "휴직,장기출장": "휴직,장기출장",
  "활용지조": "활용도 저조",
  "활용저조": "활용도 저조",
  "활용저하": "활용도 저조",
  "타사교체": "타사대체",
  "타사대체": "타사대체",
  "타사 대체": "타사대체",
}

function parseLooseNumber(value: unknown) {
  const cleaned = String(value ?? "").replace(/[^\d.-]/g, "")
  if (!cleaned) return 0
  const num = Number(cleaned)
  return Number.isNaN(num) ? 0 : num
}

async function fetchNoStoreWithTimeout(url: string, timeoutMs = 12000) {
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null
  const timeout = controller ? window.setTimeout(() => controller.abort(), timeoutMs) : null
  try {
    return await fetch(url, { cache: "no-store", signal: controller?.signal })
  } finally {
    if (timeout) window.clearTimeout(timeout)
  }
}

function normalizeTerminationReason(reason: unknown) {
  const raw = String(reason ?? "").trim()
  if (!raw) return ""
  const withoutDetail = raw.replace(/^기타\((.+)\)$/g, "기타")
  const compact = withoutDetail.replace(/\s+/g, "").replace(/\//g, ",")
  if (terminationReasonAlias[compact]) return terminationReasonAlias[compact]
  if ((reportTerminationColumnsStatic as readonly string[]).includes(compact as any)) return compact
  if (compact.includes("휴직") && compact.includes("장기출장")) return "휴직,장기출장"
  if (compact.includes("타사")) return "타사대체"
  if (compact.includes("활용")) return "활용도 저조"
  return ""
}

function buildTerminationWeeklyCounts(items: any[]) {
  const sourceItems = Array.isArray(items) ? items : []
  const columns = reportTerminationColumnsStatic.slice(0, -1)
  const indexMap = new Map<string, number>(columns.map((column, index) => [column, index]))
  const counts = Array.from({ length: columns.length }, () => 0)
  sourceItems.forEach((item: any) => {
    const reason = normalizeTerminationReason(item?.reason)
    const index = reason ? indexMap.get(reason) : undefined
    if (index == null) return
    counts[index] += 1
  })
  const total = sourceItems.length
  return [...counts.map((value) => String(value)), String(total)]
}

function buildTerminationRatioValues(values: string[]) {
  const baseValues = Array.isArray(values) ? values : []
  const total = parseLooseNumber(baseValues[reportTerminationColumnsStatic.length - 1])
  const columns = reportTerminationColumnsStatic.slice(0, -1)
  if (!total) return [...columns.map(() => "0%"), "0%"]
  return [
    ...columns.map((_, index) => `${Math.round((parseLooseNumber(baseValues[index]) / total) * 100)}%`),
    "100%",
  ]
}

function computeTerminationRowTotal(values: any[]) {
  const hasValue = values.some((value) => String(value ?? "").trim() !== "")
  if (!hasValue) return ""
  const hasPercent = values.some((value) => String(value ?? "").includes("%"))
  const sum = values.reduce((total, value) => total + parseLooseNumber(value), 0)
  const percentTotal = hasPercent && sum > 0 && Math.abs(sum - 100) <= 1 ? 100 : sum
  return hasPercent ? `${formatNumber(percentTotal)}%` : formatNumber(sum)
}

function buildTerminationOverviewRowsWithComputedTotals(rows: any[]) {
  const normalizedRows = buildTerminationOverviewRows(rows || []).map((row) => {
    if (row.label === "비율") return row
    const values = Array.from({ length: reportTerminationColumnsStatic.length }, (_, index) =>
      sanitizeCellValue(row.values?.[index], ""),
    )
    if (!String(values[reportTerminationColumnsStatic.length - 1] ?? "").trim()) {
      values[reportTerminationColumnsStatic.length - 1] = computeTerminationRowTotal(
        values.slice(0, reportTerminationColumnsStatic.length - 1),
      )
    }
    return { ...row, values }
  })
  const cumulativeRow = normalizedRows.find((row) => row.label === "누적")
  const ratioIndex = normalizedRows.findIndex((row) => row.label === "비율")
  if (cumulativeRow && ratioIndex !== -1) {
    normalizedRows[ratioIndex] = {
      ...normalizedRows[ratioIndex],
      values: buildTerminationRatioValues(cumulativeRow.values),
    }
  }
  return normalizedRows
}

function computeIndustryRowTotal(values: any[]) {
  const hasValue = values.some((value) => String(value ?? "").trim() !== "")
  if (!hasValue) return ""
  const sum = values.reduce((total, value) => total + parseLooseNumber(value), 0)
  return formatNumber(sum)
}

function normalizeIndustryRowValues(values: any[]) {
  const source = Array.isArray(values) ? values : []
  return Array.from({ length: reportIndustryColumnsStatic.length }, (_, index) =>
    sanitizeCellValue(source[index], ""),
  )
}

function buildIndustryRowValuesWithTotal(values: any[]) {
  const normalized = normalizeIndustryRowValues(values)
  const editableValues = normalized.slice(0, reportIndustryColumnsStatic.length - 1)
  const hasValue = editableValues.some((value) => String(value ?? "").trim() !== "")
  const total = hasValue
    ? String(editableValues.reduce((sum, value) => sum + parseLooseNumber(value), 0))
    : ""
  return [...editableValues, total]
}

function parseGoalMonthOrder(value: unknown) {
  const text = String(value ?? "").trim()
  if (!text) return null
  if (text.includes("합")) return 13
  const digits = text.replace(/[^\d]/g, "")
  if (!digits) return null
  const month = Number(digits.slice(-2).replace(/^0/, "") || digits.slice(-1) || digits)
  if (month >= 1 && month <= 12) return month
  return null
}

function buildGoalRows(rows: any[]) {
  const mergedByMonth = new Map<number, any>()
  ;(Array.isArray(rows) ? rows : []).forEach((row) => {
    const parsedOrder = parseGoalMonthOrder(row?.month)
    if (!parsedOrder) return
    mergedByMonth.set(parsedOrder, {
      month: parsedOrder === 13 ? "합계" : `${parsedOrder}월`,
      netTarget: row?.netTarget ?? row?.monthlyNetTarget ?? "",
      targetContracts: row?.targetContracts ?? row?.contractTarget ?? "",
      quarterNetTarget: row?.quarterNetTarget ?? row?.quarterTarget ?? "",
      monthlyActual: row?.monthlyActual ?? row?.actual ?? "",
      quarterActual: row?.quarterActual ?? row?.quarterlyActual ?? "",
      gap: row?.gap ?? row?.achievementGap ?? "",
    })
  })

  const hasCompleteGoalTemplate =
    mergedByMonth.has(1) &&
    mergedByMonth.has(2) &&
    mergedByMonth.has(3) &&
    mergedByMonth.has(4) &&
    mergedByMonth.has(5) &&
    mergedByMonth.has(6) &&
    mergedByMonth.has(7) &&
    mergedByMonth.has(8) &&
    mergedByMonth.has(9) &&
    mergedByMonth.has(10) &&
    mergedByMonth.has(11) &&
    mergedByMonth.has(12)

  if (!hasCompleteGoalTemplate) {
    mergedByMonth.clear()
  }

  const normalizedRows = goalRowTemplate2026.map((templateRow, index) => {
    const order = index + 1 <= 12 ? index + 1 : 13
    const savedRow = mergedByMonth.get(order)
    return {
      month: templateRow.month,
      netTarget: savedRow && savedRow.netTarget != null ? savedRow.netTarget : templateRow.netTarget,
      targetContracts:
        savedRow && savedRow.targetContracts != null ? savedRow.targetContracts : templateRow.targetContracts,
      quarterNetTarget:
        savedRow && savedRow.quarterNetTarget != null ? savedRow.quarterNetTarget : templateRow.quarterNetTarget,
      monthlyActual:
        savedRow && savedRow.monthlyActual != null ? savedRow.monthlyActual : templateRow.monthlyActual,
      quarterActual:
        savedRow && savedRow.quarterActual != null ? savedRow.quarterActual : templateRow.quarterActual,
      gap: savedRow && savedRow.gap != null ? savedRow.gap : templateRow.gap,
    }
  })

  for (let quarterStart = 0; quarterStart < 12; quarterStart += 3) {
    const quarterRows = normalizedRows.slice(quarterStart, quarterStart + 3)
    const quarterMonthlyActual = quarterRows.reduce((sum, row) => sum + toNumber(row.monthlyActual), 0)
    const quarterNetTarget = toNumber(normalizedRows[quarterStart]?.quarterNetTarget)
    normalizedRows[quarterStart] = {
      ...normalizedRows[quarterStart],
      quarterActual: quarterMonthlyActual,
      gap: quarterMonthlyActual - quarterNetTarget,
    }
    for (let index = quarterStart + 1; index < quarterStart + 3; index += 1) {
      normalizedRows[index] = {
        ...normalizedRows[index],
        quarterActual: "",
        gap: "",
      }
    }
  }

  const monthlyRows = normalizedRows.slice(0, 12)
  const totalNetTarget = monthlyRows.reduce((sum, row) => sum + toNumber(row.netTarget), 0)
  const totalTargetContracts = monthlyRows.reduce((latest, row) => {
    const value = toNumber(row.targetContracts)
    return value > 0 ? value : latest
  }, 0)
  const totalQuarterNetTarget = monthlyRows.reduce((sum, row) => sum + toNumber(row.quarterNetTarget), 0)
  const totalMonthlyActual = monthlyRows.reduce((sum, row) => sum + toNumber(row.monthlyActual), 0)
  const totalQuarterActual = monthlyRows.reduce((sum, row) => sum + toNumber(row.quarterActual), 0)
  const totalGap = totalMonthlyActual - totalQuarterNetTarget

  normalizedRows[12] = {
    month: "합계",
    netTarget: totalNetTarget,
    targetContracts: totalTargetContracts,
    quarterNetTarget: totalQuarterNetTarget,
    monthlyActual: totalMonthlyActual,
    quarterActual: totalQuarterActual,
    gap: totalGap,
  }

  return normalizedRows
}

type EditableGoalField = "netTarget" | "targetContracts" | "quarterNetTarget" | "monthlyActual"
const editableGoalFields = new Set<EditableGoalField>(["netTarget", "targetContracts", "quarterNetTarget", "monthlyActual"])

function isEditableGoalField(field: string): field is EditableGoalField {
  return editableGoalFields.has(field as EditableGoalField)
}

function buildEditableGoalRows(rows: any[]) {
  const mergedByMonth = new Map<number, any>()
  ;(Array.isArray(rows) ? rows : []).forEach((row) => {
    const parsedOrder = parseGoalMonthOrder(row?.month)
    if (!parsedOrder) return
    mergedByMonth.set(parsedOrder, row)
  })
  const hasCompleteGoalTemplate = Array.from({ length: 12 }, (_, index) => index + 1).every((month) =>
    mergedByMonth.has(month),
  )
  if (!hasCompleteGoalTemplate) return goalRowTemplate2026.map((row) => ({ ...row }))
  return goalRowTemplate2026.map((templateRow, index) => {
    const order = index + 1 <= 12 ? index + 1 : 13
    const savedRow = mergedByMonth.get(order)
    return {
      month: templateRow.month,
      netTarget: savedRow && savedRow.netTarget != null ? savedRow.netTarget : templateRow.netTarget,
      targetContracts: savedRow && savedRow.targetContracts != null ? savedRow.targetContracts : templateRow.targetContracts,
      quarterNetTarget: savedRow && savedRow.quarterNetTarget != null ? savedRow.quarterNetTarget : templateRow.quarterNetTarget,
      monthlyActual: savedRow && savedRow.monthlyActual != null ? savedRow.monthlyActual : templateRow.monthlyActual,
      quarterActual: savedRow && savedRow.quarterActual != null ? savedRow.quarterActual : templateRow.quarterActual,
      gap: savedRow && savedRow.gap != null ? savedRow.gap : templateRow.gap,
    }
  })
}

function buildIndustryStats(rows: any[]) {
  const fallbackCategories = ["국내증권", "국내은행", "외국계", "자산운용", "보험사", "일반기업", "공사/정부", "연기금", "기타금융", "합계"]
  return (Array.isArray(rows) ? rows : []).map((row, index) => ({
    ...row,
    category: sanitizeSummaryText(row?.category, fallbackCategories[index] || `업종 ${index + 1}`),
    newCount: toNumber(row?.newCount),
    netCount: toNumber(row?.netCount),
  }))
}

function BufferedManualInput({
  value,
  onCommit,
  onLiveChange,
  onDirty,
  className,
  style,
  placeholder,
  inputMode,
  readOnly,
}: {
  value: unknown
  onCommit?: (value: string) => void
  onLiveChange?: (value: string) => void
  onDirty?: () => void
  className: string
  style?: React.CSSProperties
  placeholder?: string
  inputMode?: React.HTMLAttributes<HTMLInputElement>["inputMode"]
  readOnly?: boolean
}) {
  const externalValue = String(value ?? "")
  const [draftValue, setDraftValue] = useState(externalValue)
  const latestDraftRef = useRef(externalValue)
  const isEditingRef = useRef(false)

  useEffect(() => {
    if (isEditingRef.current && !readOnly) return
    latestDraftRef.current = externalValue
    setDraftValue(externalValue)
  }, [externalValue, readOnly])

  function commit(nextValue = latestDraftRef.current) {
    isEditingRef.current = false
    latestDraftRef.current = nextValue
    setDraftValue(nextValue)
    if (readOnly) return
    if (nextValue === externalValue) return
    onCommit?.(nextValue)
  }

  return (
    <input
      className={className}
      style={style}
      placeholder={placeholder}
      inputMode={inputMode}
      value={draftValue}
      readOnly={readOnly}
      tabIndex={readOnly ? -1 : undefined}
      aria-readonly={readOnly || undefined}
      onMouseDown={(event) => {
        if (readOnly) event.preventDefault()
      }}
      onFocus={(event) => {
        if (readOnly) {
          isEditingRef.current = false
          latestDraftRef.current = externalValue
          setDraftValue(externalValue)
          event.currentTarget.blur()
          return
        }
        isEditingRef.current = true
        onDirty?.()
        event.currentTarget.select()
      }}
      onChange={(event) => {
        const nextValue = event.target.value
        latestDraftRef.current = nextValue
        setDraftValue(nextValue)
        if (!readOnly) onDirty?.()
        if (!readOnly) onLiveChange?.(nextValue)
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.currentTarget.blur()
        }
      }}
      onBlur={(event) => commit(event.currentTarget.value)}
    />
  )
}

function ManualGoalInputTable({
  currentYear,
  rows,
  onCommitCell,
  onDirty,
}: {
  currentYear: number | string
  rows?: any[]
  onCommitCell: (rowIndex: number, field: EditableGoalField, value: string) => void
  onDirty?: () => void
}) {
  const [draftRows, setDraftRows] = useState<any[]>(() => buildEditableGoalRows(rows || []))
  const [calculatedRows, setCalculatedRows] = useState<any[]>(() => buildGoalRows(rows || []))
  const draftRowsRef = useRef<any[]>(draftRows)
  const isEditingRef = useRef(false)
  const rowsSignature = useMemo(() => JSON.stringify(rows || []), [rows])

  function setGoalDraftRows(nextDraftRows: any[]) {
    draftRowsRef.current = nextDraftRows
    setDraftRows(nextDraftRows)
    setCalculatedRows(buildGoalRows(nextDraftRows))
  }

  useEffect(() => {
    if (isEditingRef.current) return
    const nextDraftRows = buildEditableGoalRows(rows || [])
    setGoalDraftRows(nextDraftRows)
  }, [rowsSignature])

  function buildNextDraftRows(rowIndex: number, field: EditableGoalField, value: string, baseRows = draftRowsRef.current) {
    const next = buildEditableGoalRows(baseRows)
    if (!next[rowIndex]) return next
    next[rowIndex][field] = value
    return next
  }

  function updateDraftCell(rowIndex: number, field: EditableGoalField, value: string) {
    const nextDraftRows = buildNextDraftRows(rowIndex, field, value)
    setGoalDraftRows(nextDraftRows)
    onDirty?.()
  }

  function commitDraftCell(rowIndex: number, field: EditableGoalField, value: string) {
    isEditingRef.current = false
    const nextDraftRows = buildNextDraftRows(rowIndex, field, value)
    setGoalDraftRows(nextDraftRows)
    const currentValue = nextDraftRows[rowIndex]?.[field]
    if (
      String(currentValue ?? "") === String(value ?? "") &&
      String(rows?.[rowIndex]?.[field] ?? "") === String(value ?? "")
    ) {
      return
    }
    onCommitCell(rowIndex, field, value)
  }

  function handleFocus(event: React.FocusEvent<HTMLInputElement>, readOnly?: boolean) {
    isEditingRef.current = true
    if (!readOnly) onDirty?.()
    event.currentTarget.select()
  }

  function renderEditableInput(row: any, rowIndex: number, field: EditableGoalField, isTotalRow: boolean) {
    const inputValue = isTotalRow ? row[field] : draftRows[rowIndex]?.[field]
    return (
      <input
        className={`${manualTableInputClass} ${isTotalRow ? "font-bold text-slate-900" : ""}`}
        style={
          isTotalRow
            ? {
                backgroundColor: "#fffbeb",
                borderColor: "#fcd34d",
              }
            : undefined
        }
        value={String(inputValue ?? "")}
        onFocus={(event) => handleFocus(event, isTotalRow)}
        onChange={(event) => updateDraftCell(rowIndex, field, event.target.value)}
        onBlur={(event) => commitDraftCell(rowIndex, field, event.target.value)}
        readOnly={isTotalRow}
      />
    )
  }

  return (
    <div className="overflow-hidden rounded-2xl border border-slate-200">
      <table className={tableClass}>
        <thead>
          <tr>
            <th colSpan={7} className={manualTableTitleRowClass}>
              {currentYear}년 판매 목표 (단말기 목표 {toNumber(calculatedRows[12]?.targetContracts).toLocaleString("ko-KR")}대, 순증 {toNumber(calculatedRows[12]?.netTarget).toLocaleString("ko-KR")}대)
            </th>
          </tr>
          <tr>
            {["구분(월)", "순증", "목표계약대수", "분기순증목표", "월간실적", "분기실적", "목표대비 달성현황"].map((head) => (
              <th key={head} className={manualHeaderCellClass}>{head}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {calculatedRows.map((row: any, rowIndex: number) => {
            const isTotalRow = row.month === "합계"
            const isQuarterGroupStart = rowIndex < 12 && rowIndex % 3 === 0
            const shouldRenderQuarterValue = isTotalRow || rowIndex >= 12 || isQuarterGroupStart
            const quarterRowSpan = !isTotalRow && rowIndex < 12 ? 3 : undefined
            return (
              <tr key={`${row.month}-${rowIndex}`}>
                <td className={`${manualLabelCellClass} ${isTotalRow ? "font-bold text-slate-900" : ""}`}>{row.month}</td>
                {(["netTarget", "targetContracts"] as EditableGoalField[]).map((field) => (
                  <td key={field} className={`${tdClass} p-1`}>
                    {renderEditableInput(row, rowIndex, field, isTotalRow)}
                  </td>
                ))}
                {shouldRenderQuarterValue ? (
                  <td rowSpan={quarterRowSpan} className={`${tdClass} p-1 align-middle`}>
                    {renderEditableInput(row, rowIndex, "quarterNetTarget", isTotalRow)}
                  </td>
                ) : null}
                <td className={`${tdClass} p-1`}>
                  {renderEditableInput(row, rowIndex, "monthlyActual", isTotalRow)}
                </td>
                {shouldRenderQuarterValue ? (
                  <td rowSpan={quarterRowSpan} className={`${tdClass} p-1 align-middle`}>
                    <input
                      className={`${manualTableInputClass} ${isTotalRow ? "font-bold text-slate-900" : ""}`}
                      style={{
                        backgroundColor: "#fffbeb",
                        borderColor: "#fcd34d",
                        ...(isTotalRow ? { fontWeight: 700, color: "#0f172a" } : {}),
                      }}
                      value={String(row.quarterActual ?? "")}
                      readOnly
                    />
                  </td>
                ) : null}
                {shouldRenderQuarterValue ? (
                  <td rowSpan={quarterRowSpan} className={`${tdClass} p-1 align-middle`}>
                    <input
                      className={`${manualTableInputClass} ${isTotalRow ? "font-bold text-slate-900" : ""}`}
                      style={{
                        backgroundColor: "#fffbeb",
                        borderColor: "#fcd34d",
                        ...(isTotalRow ? { fontWeight: 700, color: "#0f172a" } : {}),
                      }}
                      value={String(row.gap ?? "")}
                      readOnly
                    />
                  </td>
                ) : null}
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

function normalizeSummaryStatus(text: unknown, fallback: string, reportYear = 2026) {
  const value = String(text ?? "").trim()
  const emptyStatus = reportYear >= 2027 ? "" : fallback
  if (!value) return emptyStatus
  if (/[가-힣]/.test(value)) return value
  return emptyStatus
}

function cloneData<T>(value: T): T {
  return JSON.parse(JSON.stringify(value))
}

function normalizeTypeAnalysisNewPlacementRecords(records: any[]) {
  return (Array.isArray(records) ? records : []).map((record: any) => {
    const correctedRecord = normalizeTypeAnalysisIdCorrection(record)
    const group = normalizeTypeAnalysisIndustryGroup(correctedRecord?.group || correctedRecord?.industry || correctedRecord?.businessType, correctedRecord?.companyName)
    const areaGroup = normalizeTypeAnalysisRecordAreaGroup({ ...correctedRecord, group }, "new", group)
    return { ...correctedRecord, group, areaGroup }
  })
}

function normalizeTypeAnalysisTerminationPlacementRecords(records: any[]) {
  return (Array.isArray(records) ? records : []).map((record: any) => {
    const correctedRecord = normalizeTypeAnalysisIdCorrection(record)
    const group = normalizeTypeAnalysisIndustryGroup(correctedRecord?.group || correctedRecord?.industry, correctedRecord?.companyName)
    const areaGroup = normalizeTypeAnalysisRecordAreaGroup({ ...correctedRecord, group }, "termination", group)
    return { ...correctedRecord, group, areaGroup }
  })
}

function getTypeAnalysisTerminationCompareKey(record: any) {
  const idCode = normalizeCustomerIdentifier(record?.idCode || record?.customerId)
  const company = normalizeMergeIdentifierText(record?.companyName)
  const department = normalizeMergeIdentifierText(record?.departmentName)
  if (!idCode && !company) return ""
  return `${idCode}|${company}|${department}`
}

function buildTypeAnalysisTerminationRecordFromConfirmed(item: any, sourceRecord: any, index: number) {
  const base = sourceRecord ? { ...sourceRecord } : {}
  const companyName = String(base.companyName || item?.companyName || "").trim()
  const reason = normalizeTypeAnalysisTerminationReason(base.reason || item?.reason)
  const group = normalizeTypeAnalysisIndustryGroup(base.group || base.industry || item?.industry, companyName)
  const areaGroup = normalizeTypeAnalysisRecordAreaGroup(
    {
      ...base,
      group,
      idCode: base.idCode || item?.customerId || item?.idCode,
      companyName,
      departmentName: base.departmentName || item?.departmentName,
    },
    "termination",
    group,
  )
  return {
    ...base,
    no: index + 1,
    date: normalizeDate(base.date || item?.receivedDate || item?.terminationDate || item?.reflectedDate || ""),
    sourceDate: normalizeDate(base.sourceDate || item?.receivedDate || ""),
    idCode: String(base.idCode || item?.customerId || item?.idCode || "").trim(),
    companyName,
    departmentName: String(base.departmentName || item?.departmentName || "").trim(),
    recommender: String(base.recommender || item?.manager || "").trim(),
    reason,
    reasonFlags: createTypeAnalysisTerminationReasonFlags(reason),
    competitorType: base.competitorType || "아웃",
    competitorFlags: base.competitorFlags || createTypeAnalysisCompetitorFlags(),
    terminationDate: normalizeDate(base.terminationDate || item?.terminationDate || ""),
    penalty: toNumber(base.penalty || item?.penalty),
    note: String(base.note || item?.note || "").trim(),
    group,
    areaGroup,
    sourceId: String(base.sourceId || item?.id || ""),
  }
}

function reconcileTypeAnalysisTerminationsWithConfirmed(records: any[], confirmedItems: any[]) {
  const normalizedRecords = normalizeTypeAnalysisTerminationPlacementRecords(records)
  const confirmedRows = (Array.isArray(confirmedItems) ? confirmedItems : []).filter((item: any) => item?.selected !== false)
  if (!confirmedRows.length) return normalizedRecords

  const byKey = new Map<string, any>()
  normalizedRecords.forEach((record: any) => {
    const key = getTypeAnalysisTerminationCompareKey(record)
    if (key) byKey.set(key, record)
  })

  const sourceRecords = normalizeTypeAnalysisTerminationPlacementRecords((typeAnalysisSource as any)?.terminationType?.records || [])
  const sourceByKey = new Map<string, any>()
  sourceRecords.forEach((record: any) => {
    const key = getTypeAnalysisTerminationCompareKey(record)
    if (key && !sourceByKey.has(key)) sourceByKey.set(key, record)
  })

  const merged = [...normalizedRecords]
  confirmedRows.forEach((item: any) => {
    const key = getTypeAnalysisTerminationCompareKey(item)
    if (!key || byKey.has(key)) return
    const record = buildTypeAnalysisTerminationRecordFromConfirmed(item, sourceByKey.get(key), merged.length)
    merged.push(record)
    byKey.set(key, record)
  })

  return merged.map((record: any, index: number) => ({ ...record, no: index + 1 }))
}

function normalizeTypeAnalysisAreaAssignments(state: any, totalContractsOverride?: unknown, confirmedItems?: any[], annual = false) {
  const rawNewRecords = Array.isArray(state?.newReplacement?.records) ? state.newReplacement.records : []
  const rawTerminationRecords = Array.isArray(state?.terminationType?.records) ? state.terminationType.records : []
  const newRecords = normalizeTypeAnalysisNewPlacementRecords(rawNewRecords)
  const terminationRecords = annual ? normalizeTypeAnalysisTerminationPlacementRecords(rawTerminationRecords) : reconcileTypeAnalysisTerminationsWithConfirmed(rawTerminationRecords, confirmedItems || [])
  if (!annual && !newRecords.length && !terminationRecords.length) return state
  const asOf =
    state?.areaNetGrowth?.asOf ||
    state?.newReplacement?.asOf ||
    state?.terminationType?.asOf ||
    `${getTypeAnalysisReflectionDateLabel()} 기준`
  return {
    ...state,
    newReplacement: annual || newRecords.length
      ? buildTypeAnalysisNewReplacementState(state?.newReplacement || {}, newRecords, state?.newReplacement?.asOf || asOf)
      : state?.newReplacement,
    terminationType: annual || terminationRecords.length
      ? buildTypeAnalysisTerminationState(state?.terminationType || {}, terminationRecords, state?.terminationType?.asOf || asOf)
      : state?.terminationType,
    areaNetGrowth: buildTypeAnalysisAreaNetGrowthState(
      state?.areaNetGrowth || {},
      newRecords,
      terminationRecords,
      asOf,
      totalContractsOverride,
    ),
    personalPerformance: buildTypeAnalysisPersonalPerformanceState(
      state?.personalPerformance || {},
      newRecords,
      state?.personalPerformance?.asOf || state?.newReplacement?.asOf || asOf,
    ),
  }
}

function normalizeTypeAnalysisState(value: any, totalContractsOverride?: unknown, confirmedItems?: any[], reportYear?: number) {
  const year = Number(reportYear || value?.reportingYear || value?.year || 2026)
  if (year !== 2026) {
    return normalizeTypeAnalysisAreaAssignments(typeAnalysisForYear(value, year, typeAnalysisSource), totalContractsOverride, [], true)
  }
  const source = cloneData(typeAnalysisSource as any)
  if (!value || typeof value !== "object" || Array.isArray(value)) return normalizeTypeAnalysisAreaAssignments(source, totalContractsOverride, confirmedItems)
  const sourceUpdatedAt = Date.parse(String(source?.sourceUpdatedAt || ""))
  const savedUpdatedAt = Date.parse(String(value?.sourceUpdatedAt || ""))
  const shouldUseSourceCore =
    Number.isFinite(sourceUpdatedAt) &&
    (!Number.isFinite(savedUpdatedAt) || savedUpdatedAt < sourceUpdatedAt)
  if (shouldUseSourceCore) {
    return normalizeTypeAnalysisAreaAssignments({
      ...source,
      weeklySnapshots: Array.isArray(value.weeklySnapshots) ? value.weeklySnapshots : [],
    }, totalContractsOverride, confirmedItems)
  }
  return normalizeTypeAnalysisAreaAssignments({
    ...source,
    ...value,
    newReplacement: {
      ...source.newReplacement,
      ...(value.newReplacement || {}),
      records: Array.isArray(value?.newReplacement?.records)
        ? value.newReplacement.records
        : source.newReplacement.records,
    },
    terminationType: {
      ...source.terminationType,
      ...(value.terminationType || {}),
      records: Array.isArray(value?.terminationType?.records)
        ? value.terminationType.records
        : source.terminationType.records,
    },
    areaNetGrowth: {
      ...source.areaNetGrowth,
      ...(value.areaNetGrowth || {}),
      records: Array.isArray(value?.areaNetGrowth?.records)
        ? value.areaNetGrowth.records
        : source.areaNetGrowth.records,
    },
    personalPerformance: {
      ...source.personalPerformance,
      ...(value.personalPerformance || {}),
      rows: Array.isArray(value?.personalPerformance?.rows)
        ? value.personalPerformance.rows
        : source.personalPerformance.rows,
    },
    weeklySnapshots: Array.isArray(value.weeklySnapshots) ? value.weeklySnapshots : [],
  }, totalContractsOverride, confirmedItems)
}

function normalizeTypeAnalysisReplacementType(value: unknown) {
  const text = String(value || "").trim()
  if (text.includes("체크")) return "체크"
  if (text.includes("마켓")) return "마켓포인트"
  if (text.includes("블룸")) return "블룸버그"
  if (text.includes("로이터") || text.includes("레피니티브")) return "로이터"
  if (text.includes("기타")) return "한경머니·기타"
  return "신규"
}

const TYPE_ANALYSIS_INDUSTRY_LABELS = [
  "국내은행",
  "국내증권",
  "외국계은행·증권 외",
  "자산운용",
  "보험사",
  "선물사·투자자문 외",
  "정부기관·금감원 외",
  "대학교·기업체",
] as const

const TYPE_ANALYSIS_PERSONAL_MANAGER_NAMES = ["이상철", "신무길", "이홍민", "정효준", "조홍희", "정진영", "박혜리", "기타"] as const

const TYPE_ANALYSIS_FOREIGN_LABEL = TYPE_ANALYSIS_INDUSTRY_LABELS[2]
const TYPE_ANALYSIS_ASSET_LABEL = TYPE_ANALYSIS_INDUSTRY_LABELS[3]
const TYPE_ANALYSIS_INSURANCE_LABEL = TYPE_ANALYSIS_INDUSTRY_LABELS[4]
const TYPE_ANALYSIS_OTHER_FINANCE_LABEL = TYPE_ANALYSIS_INDUSTRY_LABELS[5]
const TYPE_ANALYSIS_PUBLIC_EARLY_LABEL = TYPE_ANALYSIS_INDUSTRY_LABELS[6]
const TYPE_ANALYSIS_UNIVERSITY_LATE_LABEL = TYPE_ANALYSIS_INDUSTRY_LABELS[7]

const TYPE_ANALYSIS_AREA_ROWS = [
  { no: "1", area: "증권1(ㄱ~ㅅ), 공기업", manager: "이상철 본부장" },
  { no: "2", area: "기업", manager: "이홍민 부장" },
  { no: "3", area: "증권2(ㅇ~ㅎ), 정부기관", manager: "신무길 팀장" },
  { no: "4", area: "은행, 공사(전광판)", manager: "정효준 차장" },
  { no: "5", area: "자산운용, 연기금", manager: "조홍희 대리" },
  { no: "6", area: "기타금융, 외국계", manager: "정진영 사원" },
  { no: "7", area: "보험", manager: "박혜리 사원" },
] as const

const TYPE_ANALYSIS_AREA_LABELS = TYPE_ANALYSIS_AREA_ROWS.map((row) => row.area)
const TYPE_ANALYSIS_SECURITIES_PUBLIC_AREA_LABEL = TYPE_ANALYSIS_AREA_ROWS[0].area
const TYPE_ANALYSIS_GENERAL_AREA_LABEL = TYPE_ANALYSIS_AREA_ROWS[1].area
const TYPE_ANALYSIS_SECURITIES_GOVERNMENT_AREA_LABEL = TYPE_ANALYSIS_AREA_ROWS[2].area
const TYPE_ANALYSIS_BANK_PUBLIC_AREA_LABEL = TYPE_ANALYSIS_AREA_ROWS[3].area
const TYPE_ANALYSIS_ASSET_PENSION_AREA_LABEL = TYPE_ANALYSIS_AREA_ROWS[4].area
const TYPE_ANALYSIS_OTHER_FOREIGN_AREA_LABEL = TYPE_ANALYSIS_AREA_ROWS[5].area
const TYPE_ANALYSIS_INSURANCE_AREA_LABEL = TYPE_ANALYSIS_AREA_ROWS[6].area
const TYPE_ANALYSIS_OTHER_AREA_LABEL = TYPE_ANALYSIS_OTHER_FOREIGN_AREA_LABEL
const TYPE_ANALYSIS_OTHER_FINANCE_KEYWORDS = [
  "선물",
  "중개사",
  "중앙회",
  "공제회",
  "투자자문",
  "연구소",
  "재단",
  "카드",
  "캐피탈",
  "협회",
  "평가사",
  "기타",
  "개인",
] as const

function firstHangulCharacter(value: unknown) {
  return [...String(value || "").trim()].find((char) => /[가-힣]/.test(char)) || ""
}

function normalizeTypeAnalysisAreaGroup(value: unknown, companyName?: unknown) {
  const text = String(value || "").replace(/해지/g, "").trim()
  const compact = text.replace(/\s+/g, "")
  const companyText = String(companyName || "")
  const companyCompact = companyText.replace(/\s+/g, "")
  const combined = `${compact} ${companyCompact}`
  if (!compact && !companyCompact) return TYPE_ANALYSIS_OTHER_AREA_LABEL
  if (TYPE_ANALYSIS_AREA_LABELS.includes(text as any)) return text
  if (
    (compact.includes("연기금") || compact.includes("연금")) &&
    (
      compact.includes("정부") ||
      compact.includes("공기업") ||
      compact.includes("공공") ||
      compact.includes("협회") ||
      compact.includes("공사") ||
      compact.includes("금감") ||
      compact.includes("대통령실")
    )
  ) {
    if (companyCompact.includes("공사")) return TYPE_ANALYSIS_BANK_PUBLIC_AREA_LABEL
    if (companyCompact.includes("공기업") || companyCompact.includes("공공")) return TYPE_ANALYSIS_SECURITIES_PUBLIC_AREA_LABEL
    if (companyCompact.includes("연금") || companyCompact.includes("연기금")) return TYPE_ANALYSIS_ASSET_PENSION_AREA_LABEL
    if (companyCompact.includes("협회") || companyCompact.includes("금투협")) return TYPE_ANALYSIS_OTHER_FOREIGN_AREA_LABEL
    return TYPE_ANALYSIS_SECURITIES_GOVERNMENT_AREA_LABEL
  }
  if (compact.includes("공제회") && compact.includes("기타금융")) {
    if (companyCompact.includes("공사")) return TYPE_ANALYSIS_BANK_PUBLIC_AREA_LABEL
    if (companyCompact.includes("보험")) return TYPE_ANALYSIS_INSURANCE_AREA_LABEL
    return TYPE_ANALYSIS_OTHER_FOREIGN_AREA_LABEL
  }
  if (compact.includes("외국계") || compact.includes("외국")) return TYPE_ANALYSIS_OTHER_FOREIGN_AREA_LABEL
  if (compact.includes("국내은행") || compact.includes("지주") || compact.includes("은행")) return TYPE_ANALYSIS_BANK_PUBLIC_AREA_LABEL
  if (compact.includes("국내증권") || compact.includes("증권1") || compact.includes("증권2")) {
    if (compact.includes("증권2")) return TYPE_ANALYSIS_SECURITIES_GOVERNMENT_AREA_LABEL
    if (compact.includes("증권1")) return TYPE_ANALYSIS_SECURITIES_PUBLIC_AREA_LABEL
    const firstHangul = firstHangulCharacter(companyName)
    return firstHangul && firstHangul >= "아"
      ? TYPE_ANALYSIS_SECURITIES_GOVERNMENT_AREA_LABEL
      : TYPE_ANALYSIS_SECURITIES_PUBLIC_AREA_LABEL
  }
  if (compact.includes("자산운용") || compact.includes("운용") || compact.includes("연기금")) {
    return TYPE_ANALYSIS_ASSET_PENSION_AREA_LABEL
  }
  if (combined.includes("보험")) return TYPE_ANALYSIS_INSURANCE_AREA_LABEL
  if (combined.includes("공사") || compact.includes("전광판")) return TYPE_ANALYSIS_BANK_PUBLIC_AREA_LABEL
  if (combined.includes("공기업")) return TYPE_ANALYSIS_SECURITIES_PUBLIC_AREA_LABEL
  if (
    compact.includes("기타금융") ||
    compact.includes("저축은행") ||
    compact.includes("금고") ||
    compact.includes("거래소") ||
    compact.includes("증권금융") ||
    compact.includes("예탁") ||
    compact.includes("금투협") ||
    TYPE_ANALYSIS_OTHER_FINANCE_KEYWORDS.some((keyword) => combined.includes(keyword))
  ) {
    return TYPE_ANALYSIS_OTHER_FOREIGN_AREA_LABEL
  }
  if (
    compact.includes("정부") ||
    compact.includes("공공") ||
    compact.includes("금감") ||
    compact.includes("대통령실")
  ) {
    return TYPE_ANALYSIS_SECURITIES_GOVERNMENT_AREA_LABEL
  }
  if (compact.includes("대학") || compact.includes("학교") || compact.includes("일반기업")) {
    return TYPE_ANALYSIS_GENERAL_AREA_LABEL
  }
  if (compact.includes("기업체") || compact.includes("기업")) {
    return TYPE_ANALYSIS_GENERAL_AREA_LABEL
  }
  return TYPE_ANALYSIS_OTHER_AREA_LABEL
}

function getTypeAnalysisAreaHintKey(kind: unknown, idCode: unknown, companyName?: unknown, departmentName?: unknown) {
  const id = normalizeCustomerIdentifier(idCode)
  if (!id) return ""
  const company = normalizeMergeIdentifierText(companyName)
  const department = normalizeMergeIdentifierText(departmentName)
  return [String(kind || "").trim() || "new", id, company, department].join("|")
}

function buildTypeAnalysisSourceAreaHints() {
  const exact = new Map<string, string>()
  const byPair = new Map<string, string>()
  const byIdBuckets = new Map<string, Set<string>>()
  const sourceRecords = (typeAnalysisSource as any)?.areaNetGrowth?.records

  ;(Array.isArray(sourceRecords) ? sourceRecords : []).forEach((record: any) => {
    const kind = record?.kind === "termination" ? "termination" : "new"
    const id = normalizeCustomerIdentifier(record?.idCode || record?.customerId)
    const company = normalizeMergeIdentifierText(record?.companyName)
    const department = normalizeMergeIdentifierText(record?.departmentName)
    const area = String(record?.areaGroup || record?.group || "").trim()
    if (!id || !area) return

    const exactKey = getTypeAnalysisAreaHintKey(kind, id, company, department)
    const pairKey = getTypeAnalysisAreaHintKey(kind, id, company)
    const idKey = getTypeAnalysisAreaHintKey(kind, id)
    if (exactKey && !exact.has(exactKey)) exact.set(exactKey, area)
    if (pairKey && !byPair.has(pairKey)) byPair.set(pairKey, area)
    if (idKey) {
      const bucket = byIdBuckets.get(idKey) || new Set<string>()
      bucket.add(area)
      byIdBuckets.set(idKey, bucket)
    }
  })

  const byId = new Map<string, string>()
  byIdBuckets.forEach((bucket, key) => {
    if (bucket.size === 1) byId.set(key, Array.from(bucket)[0])
  })
  return { exact, byPair, byId }
}

const TYPE_ANALYSIS_SOURCE_AREA_HINTS = buildTypeAnalysisSourceAreaHints()

function getTypeAnalysisSourceAreaHint(record: any, kind: "new" | "termination") {
  const id = record?.idCode || record?.customerId
  const company = record?.companyName
  const department = record?.departmentName
  const exactKey = getTypeAnalysisAreaHintKey(kind, id, company, department)
  const pairKey = getTypeAnalysisAreaHintKey(kind, id, company)
  const idKey = getTypeAnalysisAreaHintKey(kind, id)
  return (
    TYPE_ANALYSIS_SOURCE_AREA_HINTS.exact.get(exactKey) ||
    TYPE_ANALYSIS_SOURCE_AREA_HINTS.byPair.get(pairKey) ||
    TYPE_ANALYSIS_SOURCE_AREA_HINTS.byId.get(idKey) ||
    ""
  )
}

function normalizeTypeAnalysisRecordAreaGroup(record: any, kind: "new" | "termination", fallback?: unknown) {
  const explicitArea = String(record?.areaGroup || "").trim()
  if (TYPE_ANALYSIS_AREA_LABELS.includes(explicitArea as any)) return explicitArea

  const sourceArea = getTypeAnalysisSourceAreaHint(record, kind)
  if (sourceArea) return normalizeTypeAnalysisAreaGroup(sourceArea, record?.companyName)

  return normalizeTypeAnalysisAreaGroup(
    fallback ?? record?.areaGroup ?? record?.group ?? record?.industry ?? record?.businessType,
    record?.companyName,
  )
}

function normalizeTypeAnalysisIndustryGroup(industry: unknown, companyName: unknown) {
  const text = String(industry || "").trim()
  const compact = text.replace(/\s+/g, "")
  const companyCompact = String(companyName || "").replace(/\s+/g, "")
  const combined = `${compact} ${companyCompact}`
  if (!text) return TYPE_ANALYSIS_OTHER_FINANCE_LABEL
  if (TYPE_ANALYSIS_INDUSTRY_LABELS.includes(text as any)) return text
  if (compact.includes("국내은행")) return "국내은행"
  if (compact.includes("국내증권")) return "국내증권"
  if (compact.includes("외국계") || compact.includes("외국") || compact.includes("연기금")) return TYPE_ANALYSIS_FOREIGN_LABEL
  if (compact.includes("자산") || compact.includes("운용")) return TYPE_ANALYSIS_ASSET_LABEL
  if (compact.includes("보험")) return TYPE_ANALYSIS_INSURANCE_LABEL
  if (
    compact.includes("공사") ||
    compact.includes("정부") ||
    compact.includes("공공") ||
    compact.includes("금감") ||
    compact.includes("대통령실")
  ) {
    return TYPE_ANALYSIS_PUBLIC_EARLY_LABEL
  }
  if (compact.includes("대학") || compact.includes("학교") || compact.includes("대학교")) return TYPE_ANALYSIS_UNIVERSITY_LATE_LABEL
  if (compact.includes("기업체") || compact.includes("일반기업") || compact.includes("기업")) return TYPE_ANALYSIS_UNIVERSITY_LATE_LABEL
  if (
    compact.includes("저축은행") ||
    compact.includes("금고") ||
    compact.includes("거래소") ||
    compact.includes("증권금융") ||
    compact.includes("예탁") ||
    compact.includes("금투협") ||
    TYPE_ANALYSIS_OTHER_FINANCE_KEYWORDS.some((keyword) => combined.includes(keyword))
  ) {
    return TYPE_ANALYSIS_OTHER_FINANCE_LABEL
  }
  return TYPE_ANALYSIS_OTHER_FINANCE_LABEL
}

function deriveTypeAnalysisIndustryGroupFromArea(areaGroup: unknown, fallbackIndustry: unknown, companyName: unknown) {
  const area = normalizeTypeAnalysisAreaGroup(areaGroup, companyName)
  const fallbackText = String(fallbackIndustry || "")
  const companyText = String(companyName || "")
  if (area === TYPE_ANALYSIS_BANK_PUBLIC_AREA_LABEL) {
    if (fallbackText.includes("공사") || companyText.includes("공사") || fallbackText.includes("전광판")) return TYPE_ANALYSIS_PUBLIC_EARLY_LABEL
    return "국내은행"
  }
  if (area === TYPE_ANALYSIS_SECURITIES_PUBLIC_AREA_LABEL || area === TYPE_ANALYSIS_SECURITIES_GOVERNMENT_AREA_LABEL) {
    if (fallbackText.includes("증권") || companyText.includes("증권")) return "국내증권"
    return TYPE_ANALYSIS_PUBLIC_EARLY_LABEL
  }
  if (area === TYPE_ANALYSIS_OTHER_FOREIGN_AREA_LABEL) {
    if (fallbackText.includes("외국") || companyText.includes("외국")) return TYPE_ANALYSIS_FOREIGN_LABEL
    return TYPE_ANALYSIS_OTHER_FINANCE_LABEL
  }
  if (area === TYPE_ANALYSIS_ASSET_PENSION_AREA_LABEL) {
    if (fallbackText.includes("연기금") || companyText.includes("연기금")) return TYPE_ANALYSIS_FOREIGN_LABEL
    return TYPE_ANALYSIS_ASSET_LABEL
  }
  if (area === TYPE_ANALYSIS_INSURANCE_AREA_LABEL) {
    if (fallbackText.includes("중개사") || companyText.includes("중개사")) return TYPE_ANALYSIS_OTHER_FINANCE_LABEL
    return "보험사"
  }
  if (area === TYPE_ANALYSIS_GENERAL_AREA_LABEL) {
    if (fallbackText.includes("국내은행") || fallbackText.includes("국내증권") || fallbackText.includes("외국") || fallbackText.includes("자산") || fallbackText.includes("보험")) {
      return normalizeTypeAnalysisIndustryGroup(fallbackText, companyName)
    }
    if (companyText.includes("대학") || companyText.includes("학교")) return TYPE_ANALYSIS_UNIVERSITY_LATE_LABEL
    return TYPE_ANALYSIS_UNIVERSITY_LATE_LABEL
  }
  if (area === TYPE_ANALYSIS_OTHER_AREA_LABEL) return TYPE_ANALYSIS_OTHER_FINANCE_LABEL
  return normalizeTypeAnalysisIndustryGroup(fallbackIndustry, companyName)
}

function deriveTypeAnalysisAreaGroupFromIndustryGroup(industryGroup: unknown, companyName: unknown) {
  return normalizeTypeAnalysisAreaGroup(normalizeTypeAnalysisIndustryGroup(industryGroup, companyName), companyName)
}

function buildTypeAnalysisNewDetailIndustryOptions() {
  return [...TYPE_ANALYSIS_INDUSTRY_LABELS]
}

function createTypeAnalysisReplacementFlags(replacementType: string) {
  return {
    "체크": replacementType === "체크" ? 1 : 0,
    "마켓포인트": replacementType === "마켓포인트" ? 1 : 0,
    "블룸버그": replacementType === "블룸버그" ? 1 : 0,
    "로이터": replacementType === "로이터" ? 1 : 0,
    "한경머니·기타": replacementType === "한경머니·기타" ? 1 : 0,
    "신규": replacementType === "신규" ? 1 : 0,
  }
}

const TYPE_ANALYSIS_BUSINESS_TYPE_OPTIONS = ["외환", "주식", "채권", "기타"] as const

function normalizeTypeAnalysisBusinessType(value: unknown) {
  const text = String(value || "").trim()
  if (text.includes("외") || text.includes("환")) return "외환"
  if (text.includes("주") || text.includes("선물") || text.includes("옵션")) return "주식"
  if (text.includes("채")) return "채권"
  return "기타"
}

function buildTypeAnalysisReplacementSummary(records: any[]) {
  const counts = {
    check: 0,
    marketPoint: 0,
    bloomberg: 0,
    reuters: 0,
    hankyungEtc: 0,
    new: 0,
  }
  ;(Array.isArray(records) ? records : []).forEach((record: any) => {
    const type = normalizeTypeAnalysisReplacementType(record?.replacementType)
    if (type === "체크") counts.check += 1
    else if (type === "마켓포인트") counts.marketPoint += 1
    else if (type === "블룸버그") counts.bloomberg += 1
    else if (type === "로이터") counts.reuters += 1
    else if (type === "한경머니·기타") counts.hankyungEtc += 1
    else counts.new += 1
  })
  const total = counts.check + counts.marketPoint + counts.bloomberg + counts.reuters + counts.hankyungEtc + counts.new
  return [
    { label: "체크( C )", value: counts.check },
    { label: "마켓포인트( M )", value: counts.marketPoint },
    { label: "블룸버그( B )", value: counts.bloomberg },
    { label: "로이터( R )", value: counts.reuters },
    { label: "기타( H )", value: counts.hankyungEtc },
    { label: "신규(N)", value: counts.new },
    { label: "합 계", value: total },
  ]
}

function buildTypeAnalysisWorkSummary(records: any[]) {
  const counts = { forex: 0, stock: 0, bond: 0, other: 0 }
  ;(Array.isArray(records) ? records : []).forEach((record: any) => {
    const businessType = normalizeTypeAnalysisBusinessType(record?.businessType)
    if (businessType === "외환") counts.forex += 1
    else if (businessType === "주식") counts.stock += 1
    else if (businessType === "채권") counts.bond += 1
    else counts.other += 1
  })
  const total = counts.forex + counts.stock + counts.bond + counts.other
  return [
    { label: "외환", value: counts.forex },
    { label: "주식", value: counts.stock },
    { label: "채권", value: counts.bond },
    { label: "기타", value: counts.other },
    { label: "합 계", value: total },
  ]
}

function buildTypeAnalysisIndustrySummary(records: any[]) {
  const buckets = new Map(
    TYPE_ANALYSIS_INDUSTRY_LABELS.map((label) => [
      label,
      {
        label,
        check: 0,
        marketPoint: 0,
        bloomberg: 0,
        reuters: 0,
        hankyungEtc: 0,
        new: 0,
        total: 0,
      },
    ]),
  )
  ;(Array.isArray(records) ? records : []).forEach((record: any) => {
    const group = normalizeTypeAnalysisIndustryGroup(record?.group || record?.industry || record?.businessType, record?.companyName)
    const bucket = buckets.get(group as any) || buckets.get(TYPE_ANALYSIS_OTHER_FINANCE_LABEL)
    if (!bucket) return
    const type = normalizeTypeAnalysisReplacementType(record?.replacementType)
    if (type === "체크") bucket.check += 1
    else if (type === "마켓포인트") bucket.marketPoint += 1
    else if (type === "블룸버그") bucket.bloomberg += 1
    else if (type === "로이터") bucket.reuters += 1
    else if (type === "한경머니·기타") bucket.hankyungEtc += 1
    else bucket.new += 1
    bucket.total += 1
  })
  const rows = TYPE_ANALYSIS_INDUSTRY_LABELS.map((label) => buckets.get(label)!).filter((row) => row.total > 0)
  const totals = rows.reduce(
    (acc, row) => {
      acc.check += row.check
      acc.marketPoint += row.marketPoint
      acc.bloomberg += row.bloomberg
      acc.reuters += row.reuters
      acc.hankyungEtc += row.hankyungEtc
      acc.new += row.new
      acc.total += row.total
      return acc
    },
    { label: "계", check: 0, marketPoint: 0, bloomberg: 0, reuters: 0, hankyungEtc: 0, new: 0, total: 0 },
  )
  return [...rows, totals]
}

function buildTypeAnalysisNewReplacementState(baseNewReplacement: any, records: any[], asOf: string) {
  return {
    ...baseNewReplacement,
    asOf,
    workSummary: buildTypeAnalysisWorkSummary(records),
    replacementSummary: buildTypeAnalysisReplacementSummary(records),
    industrySummary: buildTypeAnalysisIndustrySummary(records),
    records,
  }
}

function normalizeTypeAnalysisTerminationReason(value: unknown) {
  const compact = String(value || "").replace(/\s+/g, "")
  if (compact.includes("퇴사") || compact.includes("이직") || compact.includes("사용자이동")) return "사용자퇴사·이직"
  if (compact.includes("비용") || compact.includes("예산")) return "비용절감·예산삭감"
  if (compact.includes("활용") || compact.includes("불필요") || compact.includes("저조")) return "활용도저조·불필요"
  if (compact.includes("타사") || compact.includes("콘텐츠") || compact.includes("불만")) return "콘텐츠불만·타사대체"
  if (compact.includes("조직") || compact.includes("업무변경")) return "조직개편·업무변경"
  if (compact.includes("휴직") || compact.includes("출장")) return "휴직·장기출장"
  if (compact.includes("합병") || compact.includes("매각") || compact.includes("폐업")) return "회사합병매각"
  if (compact.includes("미수") || compact.includes("미납")) return "구독료 미수"
  return "계약만료"
}

function createTypeAnalysisTerminationReasonFlags(reason: string) {
  return {
    "사용자퇴사·이직": reason === "사용자퇴사·이직" ? 1 : 0,
    "비용절감·예산삭감": reason === "비용절감·예산삭감" ? 1 : 0,
    "활용도저조·불필요": reason === "활용도저조·불필요" ? 1 : 0,
    "콘텐츠불만·타사대체": reason === "콘텐츠불만·타사대체" ? 1 : 0,
    "조직개편·업무변경": reason === "조직개편·업무변경" ? 1 : 0,
    "휴직·장기출장": reason === "휴직·장기출장" ? 1 : 0,
    "회사합병매각": reason === "회사합병매각" ? 1 : 0,
    "계약만료": reason === "계약만료" ? 1 : 0,
    "구독료 미수": reason === "구독료 미수" ? 1 : 0,
  }
}

function createTypeAnalysisCompetitorFlags() {
  return { "체크": 0, "마켓포인트": 0, "블룸버그": 0, "로이터": 0, "한경·기타": 0, "아웃": 1 }
}

function buildTypeAnalysisTerminationReasonSummary(records: any[]) {
  const counts = {
    userMove: 0,
    costCut: 0,
    lowUsage: 0,
    contentOrCompetitor: 0,
    contractEnd: 0,
    reorg: 0,
    leave: 0,
    merger: 0,
    unpaid: 0,
  }
  ;(Array.isArray(records) ? records : []).forEach((record: any) => {
    const reason = normalizeTypeAnalysisTerminationReason(record?.reason)
    if (reason === "사용자퇴사·이직") counts.userMove += 1
    else if (reason === "비용절감·예산삭감") counts.costCut += 1
    else if (reason === "활용도저조·불필요") counts.lowUsage += 1
    else if (reason === "콘텐츠불만·타사대체") counts.contentOrCompetitor += 1
    else if (reason === "조직개편·업무변경") counts.reorg += 1
    else if (reason === "휴직·장기출장") counts.leave += 1
    else if (reason === "회사합병매각") counts.merger += 1
    else if (reason === "구독료 미수") counts.unpaid += 1
    else counts.contractEnd += 1
  })
  const total = Object.values(counts).reduce((sum, value) => sum + value, 0)
  return [
    { label: "사용자퇴사·이직", value: counts.userMove },
    { label: "비용절감·예산삭감", value: counts.costCut },
    { label: "활용도저조·불필요", value: counts.lowUsage },
    { label: "콘텐츠불만·타사대체", value: counts.contentOrCompetitor },
    { label: "계약만료", value: counts.contractEnd },
    { label: "조직개편·업무변경", value: counts.reorg },
    { label: "휴직·장기출장", value: counts.leave },
    { label: "회사합병매각", value: counts.merger },
    { label: "구독료 미수", value: counts.unpaid },
    { label: "합 계", value: total },
  ]
}

function buildTypeAnalysisCompetitorSummary(records: any[]) {
  const total = Array.isArray(records) ? records.length : 0
  return [
    { label: "체크", value: 0 },
    { label: "마켓포인트", value: 0 },
    { label: "블룸버그", value: 0 },
    { label: "로이터", value: 0 },
    { label: "한경·기타", value: 0 },
    { label: "아웃", value: total },
    { label: "합 계", value: total },
  ]
}

function buildTypeAnalysisTerminationIndustrySummary(records: any[]) {
  const buckets = new Map(
    TYPE_ANALYSIS_INDUSTRY_LABELS.map((label) => [
      label,
      {
        label,
        userMove: 0,
        costCut: 0,
        lowUsage: 0,
        contentOrCompetitor: 0,
        contractEnd: 0,
        reorg: 0,
        leave: 0,
        merger: 0,
        unpaid: 0,
        total: 0,
      },
    ]),
  )
  ;(Array.isArray(records) ? records : []).forEach((record: any) => {
    const group = normalizeTypeAnalysisIndustryGroup(record?.group || record?.industry, record?.companyName)
    const bucket = buckets.get(group as any) || buckets.get(TYPE_ANALYSIS_OTHER_FINANCE_LABEL)
    if (!bucket) return
    const reason = normalizeTypeAnalysisTerminationReason(record?.reason)
    if (reason === "사용자퇴사·이직") bucket.userMove += 1
    else if (reason === "비용절감·예산삭감") bucket.costCut += 1
    else if (reason === "활용도저조·불필요") bucket.lowUsage += 1
    else if (reason === "콘텐츠불만·타사대체") bucket.contentOrCompetitor += 1
    else if (reason === "조직개편·업무변경") bucket.reorg += 1
    else if (reason === "휴직·장기출장") bucket.leave += 1
    else if (reason === "회사합병매각") bucket.merger += 1
    else if (reason === "구독료 미수") bucket.unpaid += 1
    else bucket.contractEnd += 1
    bucket.total += 1
  })
  const rows = TYPE_ANALYSIS_INDUSTRY_LABELS.map((label) => buckets.get(label)!).filter((row) => row.total > 0)
  const totals = rows.reduce(
    (acc, row) => {
      acc.userMove += row.userMove
      acc.costCut += row.costCut
      acc.lowUsage += row.lowUsage
      acc.contentOrCompetitor += row.contentOrCompetitor
      acc.contractEnd += row.contractEnd
      acc.reorg += row.reorg
      acc.leave += row.leave
      acc.merger += row.merger
      acc.unpaid += row.unpaid
      acc.total += row.total
      return acc
    },
    {
      label: "계",
      userMove: 0,
      costCut: 0,
      lowUsage: 0,
      contentOrCompetitor: 0,
      contractEnd: 0,
      reorg: 0,
      leave: 0,
      merger: 0,
      unpaid: 0,
      total: 0,
    },
  )
  return [...rows, totals]
}

function buildTypeAnalysisTerminationState(baseTerminationType: any, records: any[], asOf: string) {
  return {
    ...baseTerminationType,
    asOf,
    reasonSummary: buildTypeAnalysisTerminationReasonSummary(records),
    competitorSummary: buildTypeAnalysisCompetitorSummary(records),
    industrySummary: buildTypeAnalysisTerminationIndustrySummary(records),
    records,
  }
}

function getTypeAnalysisTotalRow(rows: any[]) {
  return (Array.isArray(rows) ? rows : []).find((row: any) => {
    const markers = [row?.no, row?.label, row?.area, row?.manager]
      .map((value) => String(value ?? "").replace(/\s+/g, ""))
      .filter(Boolean)
    return markers.some((marker) => marker === "계" || marker === "총계" || marker.includes("합계"))
  })
}

function parseTypeAnalysisCumulativeNetUnits(value: unknown) {
  const number = Number(String(value ?? "").replace(/[^\d.-]/g, ""))
  return Number.isFinite(number) ? number : 0
}

function buildTypeAnalysisCumulativeNetLabel(baseAreaNetGrowth: any, currentNetCount: number, totalContractsOverride?: unknown) {
  const weeklyTotalContracts = toNumber(totalContractsOverride)
  if (weeklyTotalContracts > 0) return `누적 : ${formatNumber(weeklyTotalContracts)}대`

  const sourceAreaNetGrowth = (typeAnalysisSource as any)?.areaNetGrowth || {}
  const sourceTotal = getTypeAnalysisTotalRow(sourceAreaNetGrowth?.summaryRows || [])
  const sourceCumulative = parseTypeAnalysisCumulativeNetUnits(sourceAreaNetGrowth?.cumulativeNetLabel)
  const sourceNet = toNumber(sourceTotal?.netCount)
  const fallbackCumulative = parseTypeAnalysisCumulativeNetUnits(baseAreaNetGrowth?.cumulativeNetLabel)
  const fallbackTotal = getTypeAnalysisTotalRow(baseAreaNetGrowth?.summaryRows || [])
  const fallbackNet = toNumber(fallbackTotal?.netCount)

  const baseCumulative = sourceCumulative || fallbackCumulative
  if (!baseCumulative) return baseAreaNetGrowth?.cumulativeNetLabel

  const baseNet = sourceNet || fallbackNet || 0
  return `누적 : ${formatNumber(baseCumulative + currentNetCount - baseNet)}대`
}

function buildTypeAnalysisAreaNetGrowthState(
  baseAreaNetGrowth: any,
  newRecords: any[],
  terminationRecords: any[],
  asOf: string,
  totalContractsOverride?: unknown,
) {
  const buckets = new Map<string, { no: string; area: string; manager: string; newCount: number; terminationCount: number; netCount: number }>(
    TYPE_ANALYSIS_AREA_ROWS.map((row) => [
      row.area,
      {
        no: row.no,
        area: row.area,
        manager: row.manager,
        newCount: 0,
        terminationCount: 0,
        netCount: 0,
      },
    ]),
  )

  ;(Array.isArray(newRecords) ? newRecords : []).forEach((record: any) => {
    const area = normalizeTypeAnalysisRecordAreaGroup(record, "new")
    const bucket = buckets.get(area) || buckets.get(TYPE_ANALYSIS_OTHER_AREA_LABEL)
    if (bucket) bucket.newCount += 1
  })
  ;(Array.isArray(terminationRecords) ? terminationRecords : []).forEach((record: any) => {
    const area = normalizeTypeAnalysisRecordAreaGroup(record, "termination")
    const bucket = buckets.get(area) || buckets.get(TYPE_ANALYSIS_OTHER_AREA_LABEL)
    if (bucket) bucket.terminationCount += 1
  })

  const summaryRows = TYPE_ANALYSIS_AREA_ROWS.map((row) => {
    const bucket = buckets.get(row.area)!
    return {
      ...bucket,
      netCount: bucket.newCount - bucket.terminationCount,
    }
  })
  const totals = summaryRows.reduce(
    (acc, row) => {
      acc.newCount += row.newCount
      acc.terminationCount += row.terminationCount
      acc.netCount += row.netCount
      return acc
    },
    { no: "계", area: "", manager: "", newCount: 0, terminationCount: 0, netCount: 0 },
  )

  const areaOrder = new Map(TYPE_ANALYSIS_AREA_ROWS.map((row, index) => [row.area, index]))
  const areaRecords = [
    ...(Array.isArray(newRecords) ? newRecords : []).map((record: any) => {
      const area = normalizeTypeAnalysisRecordAreaGroup(record, "new")
      const replacementType = normalizeTypeAnalysisReplacementType(record?.replacementType)
      return {
        ...record,
        kind: "new",
        transactionType: "신규/대체",
        group: area,
        areaGroup: area,
        replacementType,
        replacementFlags: createTypeAnalysisReplacementFlags(replacementType),
      }
    }),
    ...(Array.isArray(terminationRecords) ? terminationRecords : []).map((record: any) => {
      const area = normalizeTypeAnalysisRecordAreaGroup(record, "termination")
      const reason = normalizeTypeAnalysisTerminationReason(record?.reason)
      return {
        ...record,
        kind: "termination",
        transactionType: "해지",
        group: area,
        areaGroup: area,
        reason,
        reasonFlags: createTypeAnalysisTerminationReasonFlags(reason),
      }
    }),
  ]
    .sort((a: any, b: any) => {
      const areaCompare = (areaOrder.get(a.areaGroup) ?? 99) - (areaOrder.get(b.areaGroup) ?? 99)
      if (areaCompare) return areaCompare
      const kindCompare = String(a.kind || "").localeCompare(String(b.kind || ""))
      if (kindCompare) return kindCompare
      return String(a.date || "").localeCompare(String(b.date || ""))
    })
    .map((record: any, index: number) => ({ ...record, no: index + 1 }))

  return {
    ...baseAreaNetGrowth,
    asOf,
    cumulativeNetLabel: buildTypeAnalysisCumulativeNetLabel(baseAreaNetGrowth, totals.netCount, totalContractsOverride),
    summaryRows: [...summaryRows, totals],
    records: areaRecords,
  }
}

function normalizeTypeAnalysisPersonalManagerName(value: unknown) {
  const text = String(value || "").trim()
  if (!text) return "기타"
  const manager = TYPE_ANALYSIS_PERSONAL_MANAGER_NAMES.find((name) => name !== "기타" && text.includes(name))
  return manager || "기타"
}

function createTypeAnalysisPersonalBucket(manager: string, index: number) {
  return {
    no: index + 1,
    manager,
    totalNew: 0,
    new: 0,
    check: 0,
    marketPoint: 0,
    reutersBloomberg: 0,
  }
}

function buildTypeAnalysisPersonalPerformanceState(basePersonalPerformance: any, newRecords: any[], asOf: string) {
  const buckets = new Map(
    TYPE_ANALYSIS_PERSONAL_MANAGER_NAMES.map((manager, index) => [
      manager,
      createTypeAnalysisPersonalBucket(manager, index),
    ]),
  )

  ;(Array.isArray(newRecords) ? newRecords : []).forEach((record: any) => {
    const manager = normalizeTypeAnalysisPersonalManagerName(record?.recommender)
    const bucket = buckets.get(manager) || buckets.get("기타")
    if (!bucket) return

    const replacementType = normalizeTypeAnalysisReplacementType(record?.replacementType)
    bucket.totalNew += 1
    if (replacementType === "체크") {
      bucket.check += 1
    } else if (replacementType === "마켓포인트") {
      bucket.marketPoint += 1
    } else if (replacementType === "로이터" || replacementType === "블룸버그") {
      bucket.reutersBloomberg += 1
    } else {
      bucket.new += 1
    }
  })

  return {
    ...basePersonalPerformance,
    asOf,
    rows: TYPE_ANALYSIS_PERSONAL_MANAGER_NAMES.map((manager, index) => ({
      ...(buckets.get(manager) || createTypeAnalysisPersonalBucket(manager, index)),
      no: index + 1,
    })),
  }
}

function buildTypeAnalysisWeeklyReview(newContracts: any[], terminationRows: any[]) {
  const createdAt = new Date().toISOString()
  const reflectedDate = getTypeAnalysisReflectionDateLabel()
  const newRows = (Array.isArray(newContracts) ? newContracts : []).map((row: any, index: number) => {
    const replacementType = normalizeTypeAnalysisReplacementType(row?.replacementType)
    const group = normalizeTypeAnalysisIndustryGroup(row?.industry, row?.companyName)
    const reviewRow = {
      tempId: `new-${row?.id || row?.idCode || index}`,
      include: true,
      no: index + 1,
      date: reflectedDate,
      sourceDate: normalizeDate(row?.registrationDate || row?.createdAt || createdAt),
      idCode: String(row?.idCode || "").trim(),
      companyName: String(row?.companyName || "").trim(),
      departmentName: String(row?.departmentName || "").trim(),
      recommender: String(row?.recommender || "").trim(),
      industry: String(row?.industry || "").trim(),
      businessType: normalizeTypeAnalysisBusinessType(row?.businessType || row?.workType || row?.note || "기타"),
      replacementType,
      replacementFlags: createTypeAnalysisReplacementFlags(replacementType),
      note: String(row?.note || "").trim(),
      group,
      areaGroup: "",
      sourceId: String(row?.id || ""),
    }
    return {
      ...reviewRow,
      areaGroup: normalizeTypeAnalysisRecordAreaGroup(reviewRow, "new", group),
    }
  })
  const terminationRowsForReview = (Array.isArray(terminationRows) ? terminationRows : []).map((row: any, index: number) => {
    const reason = normalizeTypeAnalysisTerminationReason(row?.reason)
    const group = normalizeTypeAnalysisIndustryGroup(row?.industry || row?.group, row?.companyName)
    const reviewRow = {
      tempId: `termination-${row?.id || row?.customerId || index}`,
      include: true,
      no: index + 1,
      date: reflectedDate,
      sourceDate: normalizeDate(row?.receivedDate || row?.terminationDate || createdAt),
      idCode: String(row?.customerId || row?.idCode || "").trim(),
      companyName: String(row?.companyName || "").trim(),
      departmentName: String(row?.departmentName || "").trim(),
      recommender: String(row?.manager || row?.recommender || "").trim(),
      reason,
      reasonFlags: createTypeAnalysisTerminationReasonFlags(reason),
      competitorType: "아웃",
      competitorFlags: createTypeAnalysisCompetitorFlags(),
      terminationDate: normalizeDate(row?.terminationDate || ""),
      penalty: toNumber(row?.penalty),
      note: String(row?.note || "").trim(),
      group,
      areaGroup: "",
      sourceId: String(row?.id || ""),
    }
    return {
      ...reviewRow,
      areaGroup: normalizeTypeAnalysisRecordAreaGroup(reviewRow, "termination", group),
    }
  })
  return {
    id: `type-analysis-review-${Date.now()}`,
    createdAt,
    newRows,
    terminationRows: terminationRowsForReview,
  }
}

function buildTypeAnalysisWeeklySnapshotFromReview(review: any) {
  const createdAt = new Date().toISOString()
  const reflectedDate = getTypeAnalysisReflectionDateLabel()
  const newRecords = (Array.isArray(review?.newRows) ? review.newRows : [])
    .filter((row: any) => row?.include !== false)
    .map((row: any, index: number) => {
      const replacementType = normalizeTypeAnalysisReplacementType(row?.replacementType)
      const group = normalizeTypeAnalysisIndustryGroup(row?.group || row?.industry, row?.companyName)
      const areaGroup = normalizeTypeAnalysisRecordAreaGroup({ ...row, group }, "new", group)
      return {
        no: index + 1,
        date: normalizeDate(row?.date || reflectedDate),
        sourceDate: normalizeDate(row?.sourceDate || ""),
        idCode: String(row?.idCode || "").trim(),
        companyName: String(row?.companyName || "").trim(),
        departmentName: String(row?.departmentName || "").trim(),
        recommender: String(row?.recommender || "").trim(),
        industry: String(row?.industry || "").trim(),
        businessType: normalizeTypeAnalysisBusinessType(row?.businessType || "기타"),
        replacementType,
        replacementFlags: createTypeAnalysisReplacementFlags(replacementType),
        note: String(row?.note || "").trim(),
        group,
        areaGroup,
        sourceId: String(row?.sourceId || ""),
      }
    })
  const terminationRecords = (Array.isArray(review?.terminationRows) ? review.terminationRows : [])
    .filter((row: any) => row?.include !== false)
    .map((row: any, index: number) => {
      const reason = normalizeTypeAnalysisTerminationReason(row?.reason)
      const group = normalizeTypeAnalysisIndustryGroup(row?.group || row?.industry, row?.companyName)
      const areaGroup = normalizeTypeAnalysisRecordAreaGroup({ ...row, group }, "termination", group)
      return {
        no: index + 1,
        date: normalizeDate(row?.date || reflectedDate),
        sourceDate: normalizeDate(row?.sourceDate || ""),
        idCode: String(row?.idCode || "").trim(),
        companyName: String(row?.companyName || "").trim(),
        departmentName: String(row?.departmentName || "").trim(),
        recommender: String(row?.recommender || "").trim(),
        reason,
        reasonFlags: createTypeAnalysisTerminationReasonFlags(reason),
        competitorType: "아웃",
        competitorFlags: createTypeAnalysisCompetitorFlags(),
        terminationDate: normalizeDate(row?.terminationDate || ""),
        penalty: toNumber(row?.penalty),
        note: String(row?.note || "").trim(),
        group,
        areaGroup,
        sourceId: String(row?.sourceId || ""),
      }
    })
  return {
    id: `type-analysis-weekly-${Date.now()}`,
    label: `${reflectedDate} 주간 반영`,
    createdAt,
    reflectedDate,
    newCount: newRecords.length,
    terminationCount: terminationRecords.length,
    netCount: newRecords.length - terminationRecords.length,
    newRecords,
    terminationRecords,
  }
}

function buildTypeAnalysisWeeklySnapshot(newContracts: any[], terminationRows: any[]) {
  return buildTypeAnalysisWeeklySnapshotFromReview(buildTypeAnalysisWeeklyReview(newContracts, terminationRows))
}

function getTypeAnalysisRecordMergeKey(kind: "new" | "termination", record: any) {
  const idCode = normalizeCustomerIdentifier(record?.idCode || record?.customerId)
  const date = normalizeDate(record?.date || record?.registrationDate || record?.receivedDate || record?.terminationDate || "")
  const company = normalizeMergeIdentifierText(record?.companyName)
  const department = normalizeMergeIdentifierText(record?.departmentName)
  const sourceId = normalizeCustomerIdentifier(record?.sourceId)

  if (sourceId) return `${kind}:source:${sourceId}`
  if (idCode) return `${kind}:id:${idCode}:${company}:${department}:${date}`
  return `${kind}:fallback:${date}:${company}:${department}`
}

function mergeTypeAnalysisRecords(existingRecords: any[], incomingRecords: any[], kind: "new" | "termination") {
  const order: string[] = []
  const byKey = new Map<string, any>()

  const put = (record: any) => {
    const key = getTypeAnalysisRecordMergeKey(kind, record)
    if (!byKey.has(key)) order.push(key)
    byKey.set(key, {
      ...(byKey.get(key) || {}),
      ...record,
    })
  }

  ;(Array.isArray(existingRecords) ? existingRecords : []).forEach(put)
  ;(Array.isArray(incomingRecords) ? incomingRecords : []).forEach(put)

  return order.map((key, index) => ({
    ...byKey.get(key),
    no: index + 1,
  }))
}

function getTypeAnalysisAuditLabel(record: any) {
  return normalizeCustomerIdentifier(record?.idCode || record?.customerId) ||
    String(record?.companyName || record?.id || record?.sourceId || "").trim() ||
    "ID없음"
}

function buildTypeAnalysisTerminationAudit(confirmedItems: any[], terminationRecords: any[]) {
  const confirmedRows = Array.isArray(confirmedItems) ? confirmedItems : []
  const typeRows = Array.isArray(terminationRecords) ? terminationRecords : []
  const confirmedCounts = new Map<string, number>()
  const confirmedIdCounts = new Map<string, number>()
  const typeCounts = new Map<string, number>()
  const labelByKey = new Map<string, string>()

  confirmedRows.forEach((row: any) => {
    const key = getTypeAnalysisTerminationCompareKey(row)
    if (!key) return
    confirmedCounts.set(key, (confirmedCounts.get(key) || 0) + 1)
    if (!labelByKey.has(key)) labelByKey.set(key, getTypeAnalysisAuditLabel(row))
    const idCode = normalizeCustomerIdentifier(row?.customerId || row?.idCode)
    if (idCode) confirmedIdCounts.set(idCode, (confirmedIdCounts.get(idCode) || 0) + 1)
  })
  typeRows.forEach((row: any) => {
    const key = getTypeAnalysisTerminationCompareKey(row)
    if (!key) return
    typeCounts.set(key, (typeCounts.get(key) || 0) + 1)
    if (!labelByKey.has(key)) labelByKey.set(key, getTypeAnalysisAuditLabel(row))
  })

  const keys = new Set([...confirmedCounts.keys(), ...typeCounts.keys()])
  const extraIds: string[] = []
  const missingIds: string[] = []
  const duplicateIds: string[] = []
  const confirmedDuplicateIds: string[] = []
  let extraCount = 0
  let missingCount = 0
  let duplicateCount = 0
  let confirmedDuplicateCount = 0

  keys.forEach((key) => {
    const confirmedCount = confirmedCounts.get(key) || 0
    const typeCount = typeCounts.get(key) || 0
    const label = labelByKey.get(key) || key
    if (typeCount > confirmedCount) {
      extraCount += typeCount - confirmedCount
      extraIds.push(label)
    }
    if (confirmedCount > typeCount) {
      missingCount += confirmedCount - typeCount
      missingIds.push(label)
    }
    if (typeCount > 1) {
      duplicateCount += typeCount - 1
      duplicateIds.push(label)
    }
  })

  confirmedIdCounts.forEach((count, idCode) => {
    if (count <= 1) return
    confirmedDuplicateCount += count - 1
    confirmedDuplicateIds.push(idCode)
  })

  return {
    confirmedCount: confirmedRows.length,
    typeCount: typeRows.length,
    extraCount,
    missingCount,
    duplicateCount,
    confirmedDuplicateCount,
    sampleExtraIds: extraIds.slice(0, 6),
    sampleMissingIds: missingIds.slice(0, 6),
    sampleDuplicateIds: duplicateIds.slice(0, 6),
    sampleConfirmedDuplicateIds: confirmedDuplicateIds.slice(0, 8),
  }
}

function getConfirmedTerminationDuplicateIdSet(rows: any[]) {
  const idCounts = new Map<string, number>()
  ;(Array.isArray(rows) ? rows : []).forEach((row: any) => {
    const idCode = normalizeCustomerIdentifier(row?.customerId || row?.idCode)
    if (!idCode) return
    idCounts.set(idCode, (idCounts.get(idCode) || 0) + 1)
  })

  return new Set(
    Array.from(idCounts.entries())
      .filter(([, count]) => count > 1)
      .map(([idCode]) => idCode),
  )
}

function pickConfirmedTerminationItemsForAudit(sheets: any[], selectedSheet: any) {
  const selectedRows = Array.isArray(selectedSheet?.confirmedItems) ? selectedSheet.confirmedItems : []
  const largestRows = (Array.isArray(sheets) ? sheets : [])
    .map((sheet: any) => (Array.isArray(sheet?.confirmedItems) ? sheet.confirmedItems : []))
    .filter((rows: any[]) => rows.length > 0)
    .sort((a: any[], b: any[]) => b.length - a.length)[0]
  return largestRows && largestRows.length > selectedRows.length ? largestRows : selectedRows
}

function buildConfirmedTerminationFromTypeAnalysisRecord(record: any, index: number) {
  return {
    id: `confirmed-from-type-${record?.id || record?.sourceId || record?.idCode || index}-${Date.now()}`,
    no: index + 1,
    selected: true,
    receivedDate: normalizeDate(record?.sourceDate || record?.receivedDate || record?.date || ""),
    manager: String(record?.recommender || record?.manager || "").trim(),
    customerId: normalizeCustomerIdentifier(record?.idCode || record?.customerId),
    companyName: String(record?.companyName || "").trim(),
    departmentName: String(record?.departmentName || "").trim(),
    reason: String(record?.reason || "").trim(),
    terminationDate: normalizeDate(record?.terminationDate || record?.date || ""),
    penalty: toNumber(record?.penalty),
    note: String(record?.note || "").trim(),
    reflectedDate: normalizeDate(record?.reflectedDate || record?.date || getTypeAnalysisReflectionDateLabel()),
    restoredFrom: "type-analysis",
    restoredAt: new Date().toISOString(),
  }
}

function normalizeAdditionalSalesRows(rows: any[]) {
  const list = Array.isArray(rows) ? rows : []
  if (!list.length) return [{ idCode: "", company: "", amount: "", content: "", note: "", kind: "manual", billingType: "one-time" }]
  return list.map((row) => {
    const legacyLabel = String(row?.label ?? "")
    const content = String(row?.content ?? legacyLabel)
    const note = String(row?.note ?? "")
    const kind = String(row?.kind ?? "")
    return {
      idCode: String(row?.idCode ?? row?.id ?? ""),
      company: String(row?.company ?? ""),
      amount: normalizeAdditionalSaleAmount(row?.amount),
      billingType: normalizeAdditionalSaleBilling(row?.billingType),
      ...(row?.billingType === "multi-year" ? { prepaidYears: String(prepaidContractYears(row.prepaidYears)), paymentYear: String(row.paymentYear || "") } : {}),
      content,
      note,
      kind: kind || (legacyLabel.includes("추가계약") || note.includes("추가계약") ? "additional-contract" : "manual"),
    }
  })
}

function normalizeAdditionalSaleAmount(value: unknown) {
  const text = String(value ?? "").trim()
  if (!text) return ""
  const digits = text.replace(/[^\d]/g, "")
  return digits ? String(Number(digits)) : ""
}

function getWeeklyAdditionalContractAmount(currentAmount: unknown) {
  return Math.max(0, toNumber(currentAmount))
}

function getAdditionalSalesAmount(rows: any[], reportYear = 2026) {
  return annualAdditionalSalesAmount(normalizeAdditionalSalesRows(rows || []), reportYear)
}

function getAnnualAdditionalRevenueAmount(currentAmount: unknown, rows: any[], reportYear = 2026) {
  return Math.max(0, parseLooseNumber(currentAmount)) + getAdditionalSalesAmount(rows, reportYear)
}

function buildAutoRevenueHeader(unitPrice: unknown, selectedCount: number, additionalContractCount: unknown) {
  const baseUnitPrice = toNumber(unitPrice) || 6160000
  const bonusRevenue = Math.max(0, toNumber(additionalContractCount))
  const computedRevenue = baseUnitPrice * selectedCount + bonusRevenue
  return `주간 순증 매출 (약 ${formatMoney(computedRevenue)})`
}

function normalizeRevenueHeaderText(value: unknown, fallback: string) {
  const text = sanitizeText(value, fallback).trim()
  const matched = text.match(/^주간\s*순증\s*매출\s*\(약\s*([\d,]+)\s*원?\)$/)
  if (matched) {
    return `주간 순증 매출 (약 ${matched[1]}원)`
  }
  return text
}

function sumRevenueRowTotals(rows: any[]) {
  return buildRevenueRows(rows || []).reduce((sum, row) => {
    const rowTotal = sumRevenueMonths(row)
    return sum + rowTotal
  }, 0)
}

function getRevenueTotalMillions(rows: any[]) {
  const normalizedRows = buildRevenueRows(rows || [])
  const baseRows = normalizedRows.filter((row) => String(row?.label || "").trim() !== "합계")
  if (baseRows.length) {
    return baseRows.reduce((sum, row) => {
      const rowTotal = sumRevenueMonths(row)
      return sum + rowTotal
    }, 0)
  }
  const totalRow =
    normalizedRows.find((row) => String(row?.label || "").trim() === "합계") ||
    normalizedRows[normalizedRows.length - 1]
  return sumRevenueMonths(totalRow)
}

function getRevenueRowMillionsByLabel(rows: any[], label: string) {
  const normalizedRows = buildRevenueRows(rows || [])
  const targetRow = normalizedRows.find((row) => String(row?.label || "").trim() === label)
  return sumRevenueMonths(targetRow)
}

function buildAnnualNetRevenueSubtitle(rows: any[], summary: any, unitPrice: unknown, additionalRevenueAmount: unknown = 0) {
  const totalMillions = getRevenueTotalMillions(rows)
  const salesMillions = getRevenueRowMillionsByLabel(rows, "매출순증")
  const nonSalesRevenue = (totalMillions - salesMillions) * 1000000
  const cumulativeNetUnits = toNumber(summary?.cumulativeNetUnits)
  const baseUnitPrice = toNumber(unitPrice) || 6160000
  const cumulativeNetRevenue = cumulativeNetUnits * baseUnitPrice
  const additionalRevenue = Math.max(0, parseLooseNumber(additionalRevenueAmount))
  return `26년 순증 매출 (약 ${formatMoney(Math.round(nonSalesRevenue + cumulativeNetRevenue + additionalRevenue))})`
}

function buildAnnualCumulativeRevenueSubtitle(totalContracts: unknown, unitPrice: unknown, additionalRevenueAmount: unknown = 0) {
  const contractCount = Math.max(0, toNumber(totalContracts))
  const baseUnitPrice = toNumber(unitPrice) || 6160000
  const additionalRevenue = Math.max(0, parseLooseNumber(additionalRevenueAmount))
  return `연간 누적 매출 (약 ${formatMoney(contractCount * baseUnitPrice + additionalRevenue)})`
}

function buildRevenueNoteText(baseDate: unknown, unitPrice: unknown) {
  const normalized = normalizeDate(baseDate)
  const mmdd = normalized && normalized.length >= 10 ? normalized.slice(5, 10).replace(".", "/") : ""
  const baseUnitPrice = toNumber(unitPrice) || 6160000
  const dateLabel = mmdd ? ` (${mmdd} 기준)` : ""
  return `※대당 연 ${formatNumber(baseUnitPrice)}원으로 매출을 산정${dateLabel} / 주간 순증 매출은 추가계약금액을 포함하며, 연간 순증 매출은 (누적순증 합계 × 단가) + ((합계 - 매출순증) × 1,000,000) + 추가매출 기준입니다. 연간 누적 매출은 (총 계약대수 × 단가) + 추가매출 기준이며 위약금 및 이전비는 월 단위로 계산하되 모든 금액 단위는 백만 원으로 표기.`
}

function getUpcomingThursday(baseDate = new Date()) {
  const next = new Date(baseDate)
  const day = next.getDay()
  const diff = (4 - day + 7) % 7 || 7
  next.setDate(next.getDate() + diff)
  return next
}

function formatDateDashed(date: Date) {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, "0")
  const day = String(date.getDate()).padStart(2, "0")
  return `${year}-${month}-${day}`
}

function getTypeAnalysisReflectionDateKey(baseDate = new Date()) {
  const seoulToday = getSeoulTodayKey()
  const [year, month, day] = seoulToday.split("-").map((part) => Number(part))
  const base = Number.isFinite(year) && Number.isFinite(month) && Number.isFinite(day)
    ? new Date(year, month - 1, day)
    : baseDate
  return formatDateDashed(getUpcomingThursday(base))
}

function getTypeAnalysisReflectionDateLabel(baseDate = new Date()) {
  return normalizeDate(getTypeAnalysisReflectionDateKey(baseDate))
}

function shiftDashedDate(value: unknown, diffDays: number) {
  const text = String(value ?? "")
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (!match) return text
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
  if (Number.isNaN(date.getTime())) return text
  date.setDate(date.getDate() + diffDays)
  return formatDateDashed(date)
}

function formatDateDotted(value: unknown) {
  const text = String(value ?? "")
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (!match) return text
  return `${match[1]}.${match[2]}.${match[3]}`
}

function formatDateDottedWithWeekday(value: unknown) {
  const text = String(value ?? "")
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (!match) return text
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
  if (Number.isNaN(date.getTime())) return text
  const weekdays = ["일", "월", "화", "수", "목", "금", "토"]
  return `${match[1]}.${match[2]}.${match[3]}(${weekdays[date.getDay()]})`
}

function calcHint(text: string) {
  return (
    <span
      title={text}
      className="ml-1 inline-flex h-4 w-4 items-center justify-center rounded-full border border-slate-300 bg-white text-[10px] font-bold text-slate-500 align-middle cursor-help"
      aria-label={text}
    >
      i
    </span>
  )
}

function buildRevenueDisplaySet(params: {
  reportingYear?: number
  revenueHeaderText?: unknown
  subtitleOne?: unknown
  subtitleTwo?: unknown
  revenueUnitPrice?: unknown
  additionalContractCount?: unknown
  additionalSales?: any[]
  manualSummary?: any
  revenueRows?: any[]
  fallbackSelectedCount?: number
}) {
  const selectedContractCount = Number(params.fallbackSelectedCount || 0)
  const weeklyAdditionalContractAmount = getWeeklyAdditionalContractAmount(params.additionalContractCount)
  const annualAdditionalRevenueAmount = getAnnualAdditionalRevenueAmount(
    params.additionalContractCount,
    params.additionalSales || [],
    params.reportingYear,
  )
  const computedHeader = buildAutoRevenueHeader(
    params.revenueUnitPrice,
    selectedContractCount,
    weeklyAdditionalContractAmount,
  )
  const computedSubtitleOne = buildAnnualNetRevenueSubtitle(
    params.revenueRows || [],
    params.manualSummary,
    params.revenueUnitPrice,
    annualAdditionalRevenueAmount,
  )
  const computedSubtitleTwo = buildAnnualCumulativeRevenueSubtitle(
    params?.manualSummary?.totalContracts,
    params.revenueUnitPrice,
    annualAdditionalRevenueAmount,
  )
  return {
    // Always use the current computed values so the weekly report behaves like
    // a direct Excel-style cell reference to the manual input screen.
    header: normalizeRevenueHeaderText(computedHeader, computedHeader),
    subtitleOne: normalizeRevenueSubtitleOne(computedSubtitleOne),
    subtitleTwo: sanitizeText(computedSubtitleTwo, "연간 누적 매출"),
  }
}

function splitRevenueMetric(text: string, fallbackLabel: string) {
  const safeText = sanitizeText(text, "")
  const matched = safeText.match(/^(.*?)\s*(\(.+\))$/)
  if (matched) {
    const rawLabel = matched[1].trim()
    const label = fallbackLabel.includes("추정") ? fallbackLabel : (rawLabel || fallbackLabel)
    return {
      label,
      value: matched[2].trim().replace(/^\((.*)\)$/, "$1"),
    }
  }
  return {
    label: fallbackLabel,
    value: safeText,
  }
}

function splitRevenueNoteText(text: string) {
  const safeText = sanitizeText(text, "")
  const parts = safeText.split(" / ").map((part) => part.trim()).filter(Boolean)
  return {
    primary: parts[0] || safeText,
    secondary: parts[1] || "",
  }
}

function buildManualDraftFromWeekly(weekly: any, contracts: any[], paidOptionSourceColumns?: any[]) {
  const safeWeekly = weekly || {}
  const summary = safeWeekly.manualSummary || {}
  const includedContractCount = (contracts || []).filter((row: any) => row.includedInWeekly).length
  const revenueUnitPrice = toNumber(safeWeekly.revenueUnitPrice) || 6160000
  const additionalContractCount = toNumber(safeWeekly.additionalContractCount)
  const dynamicBaseDate = formatDateDashed(getUpcomingThursday())
  const revenueDisplay = buildRevenueDisplaySet({
    reportingYear: Number(safeWeekly.reportingYear || 2026),
    revenueHeaderText: safeWeekly.revenueHeaderText,
    subtitleOne: safeWeekly.subtitleOne,
    subtitleTwo: safeWeekly.subtitleTwo,
    revenueUnitPrice,
    additionalContractCount,
    additionalSales: safeWeekly.additionalSales || [],
    manualSummary: summary,
    revenueRows: safeWeekly.revenueRows || [],
    fallbackSelectedCount: includedContractCount,
  })
  const revenueNoteText = buildRevenueNoteText(dynamicBaseDate, revenueUnitPrice)

  return {
    revenueHeaderText: revenueDisplay.header,
    revenueUnitPrice: String(revenueUnitPrice),
    additionalContractCount: String(additionalContractCount || 0),
    subtitleOne: revenueDisplay.subtitleOne,
    subtitleTwo: revenueDisplay.subtitleTwo,
    manualSummary: { ...summary },
    revenueNoteText,
    revenueRows: cloneData(safeWeekly.revenueRows || []),
    goalRows: cloneData(safeWeekly.goalRows || []),
    industryStats: cloneData(safeWeekly.industryStats || []),
    paidOptionInfoColumns: cloneData(
      buildPaidOptionInfoColumns(
        Array.isArray(paidOptionSourceColumns) && paidOptionSourceColumns.length
          ? paidOptionSourceColumns
          : safeWeekly.paidOptionInfoColumns || [],
      ),
    ),
    terminationOverviewRows: cloneData(buildTerminationOverviewRows(safeWeekly.terminationOverviewRows || [])),
    weeklyIndustryOverviewRows: cloneData(buildWeeklyIndustryOverviewRows(safeWeekly.weeklyIndustryOverviewRows || [])),
    additionalSales: normalizeAdditionalSalesRows(cloneData(safeWeekly.additionalSales || [])),
  }
}

function stableManualValue(value: unknown) {
  return JSON.stringify(value ?? null)
}

function manualValueChanged(baseValue: unknown, draftValue: unknown) {
  return stableManualValue(baseValue) !== stableManualValue(draftValue)
}

function pickChangedManualValue(serverValue: unknown, baseValue: unknown, draftValue: unknown) {
  return manualValueChanged(baseValue, draftValue) ? draftValue : serverValue
}

function findManualRow(rows: any[] = [], row: any, index: number) {
  const key = String(row?.key || row?.month || row?.label || row?.category || "").trim()
  if (key) {
    const found = rows.find((item: any) => String(item?.key || item?.month || item?.label || item?.category || "").trim() === key)
    if (found) return found
  }
  return rows[index]
}

function mergeManualCellArray(serverValues: any[] = [], baseValues: any[] = [], draftValues: any[] = []) {
  const length = Math.max(serverValues.length, baseValues.length, draftValues.length)
  return Array.from({ length }, (_, index) =>
    manualValueChanged(baseValues[index], draftValues[index])
      ? draftValues[index]
      : serverValues[index],
  )
}

function mergeManualRows(serverRows: any[] = [], baseRows: any[] = [], draftRows: any[] = [], cellKey: "months" | "values" | null = null) {
  const usedServerRows = new Set<any>()
  const mergedRows = draftRows.map((draftRow: any, index: number) => {
    const serverRow = findManualRow(serverRows, draftRow, index) || {}
    const baseRow = findManualRow(baseRows, draftRow, index) || {}
    usedServerRows.add(serverRow)
    const keys = new Set([...Object.keys(serverRow), ...Object.keys(baseRow), ...Object.keys(draftRow)])
    const nextRow: any = { ...serverRow }
    keys.forEach((key) => {
      if (cellKey && key === cellKey) {
        nextRow[key] = mergeManualCellArray(serverRow?.[key] || [], baseRow?.[key] || [], draftRow?.[key] || [])
        return
      }
      nextRow[key] = pickChangedManualValue(serverRow?.[key], baseRow?.[key], draftRow?.[key])
    })
    return nextRow
  })

  serverRows.forEach((serverRow: any) => {
    if (!usedServerRows.has(serverRow)) mergedRows.push(serverRow)
  })
  return mergedRows
}

function mergeManualObjectFields(serverObject: any = {}, baseObject: any = {}, draftObject: any = {}) {
  const keys = new Set([...Object.keys(serverObject || {}), ...Object.keys(baseObject || {}), ...Object.keys(draftObject || {})])
  const next: any = { ...(serverObject || {}) }
  keys.forEach((key) => {
    next[key] = pickChangedManualValue(serverObject?.[key], baseObject?.[key], draftObject?.[key])
  })
  return next
}

function mergeManualDraftForSave(serverDraft: any, baseDraft: any, draft: any) {
  return {
    ...serverDraft,
    revenueHeaderText: pickChangedManualValue(serverDraft?.revenueHeaderText, baseDraft?.revenueHeaderText, draft?.revenueHeaderText),
    revenueUnitPrice: pickChangedManualValue(serverDraft?.revenueUnitPrice, baseDraft?.revenueUnitPrice, draft?.revenueUnitPrice),
    additionalContractCount: pickChangedManualValue(
      serverDraft?.additionalContractCount,
      baseDraft?.additionalContractCount,
      draft?.additionalContractCount,
    ),
    subtitleOne: pickChangedManualValue(serverDraft?.subtitleOne, baseDraft?.subtitleOne, draft?.subtitleOne),
    subtitleTwo: pickChangedManualValue(serverDraft?.subtitleTwo, baseDraft?.subtitleTwo, draft?.subtitleTwo),
    revenueNoteText: pickChangedManualValue(serverDraft?.revenueNoteText, baseDraft?.revenueNoteText, draft?.revenueNoteText),
    manualSummary: mergeManualObjectFields(serverDraft?.manualSummary || {}, baseDraft?.manualSummary || {}, draft?.manualSummary || {}),
    revenueRows: mergeManualRows(serverDraft?.revenueRows || [], baseDraft?.revenueRows || [], draft?.revenueRows || [], "months"),
    goalRows: mergeManualRows(serverDraft?.goalRows || [], baseDraft?.goalRows || [], draft?.goalRows || [], null),
    industryStats: mergeManualRows(serverDraft?.industryStats || [], baseDraft?.industryStats || [], draft?.industryStats || [], null),
    terminationOverviewRows: mergeManualRows(
      serverDraft?.terminationOverviewRows || [],
      baseDraft?.terminationOverviewRows || [],
      draft?.terminationOverviewRows || [],
      "values",
    ),
    weeklyIndustryOverviewRows: mergeManualRows(
      serverDraft?.weeklyIndustryOverviewRows || [],
      baseDraft?.weeklyIndustryOverviewRows || [],
      draft?.weeklyIndustryOverviewRows || [],
      "values",
    ),
    paidOptionInfoColumns: manualValueChanged(baseDraft?.paidOptionInfoColumns, draft?.paidOptionInfoColumns)
      ? cloneData(draft?.paidOptionInfoColumns || [])
      : cloneData(serverDraft?.paidOptionInfoColumns || []),
    additionalSales: manualValueChanged(baseDraft?.additionalSales, draft?.additionalSales)
      ? normalizeAdditionalSalesRows(cloneData(draft?.additionalSales || []))
      : normalizeAdditionalSalesRows(cloneData(serverDraft?.additionalSales || [])),
  }
}

function buildManualSaveSnapshot(weeklyReport: any, user: any) {
  const savedAt = new Date().toISOString()
  return {
    id: `manual-${Date.now()}`,
    savedAt,
    savedBy: user?.name || "",
    revenueRows: cloneData(weeklyReport?.revenueRows || []),
    goalRows: cloneData(weeklyReport?.goalRows || []),
    manualSummary: cloneData(weeklyReport?.manualSummary || {}),
    terminationOverviewRows: cloneData(weeklyReport?.terminationOverviewRows || []),
    weeklyIndustryOverviewRows: cloneData(weeklyReport?.weeklyIndustryOverviewRows || []),
    additionalSales: cloneData(weeklyReport?.additionalSales || []),
  }
}

function buildManualPersistFingerprint(weeklyReport: any) {
  return {
    revenueHeaderText: weeklyReport?.revenueHeaderText,
    revenueUnitPrice: weeklyReport?.revenueUnitPrice,
    additionalContractCount: weeklyReport?.additionalContractCount,
    subtitleOne: weeklyReport?.subtitleOne,
    subtitleTwo: weeklyReport?.subtitleTwo,
    revenueNoteText: weeklyReport?.revenueNoteText,
    manualSummary: weeklyReport?.manualSummary || {},
    revenueRows: weeklyReport?.revenueRows || [],
    goalRows: weeklyReport?.goalRows || [],
    industryStats: weeklyReport?.industryStats || [],
    paidOptionInfoColumns: weeklyReport?.paidOptionInfoColumns || [],
    terminationOverviewRows: weeklyReport?.terminationOverviewRows || [],
    weeklyIndustryOverviewRows: weeklyReport?.weeklyIndustryOverviewRows || [],
    additionalSales: normalizeAdditionalSalesRows(weeklyReport?.additionalSales || []),
  }
}

function compactManualSummary(summary: any) {
  const fields = new Set<string>()
  manualSummaryMatrixRows.forEach((section) => {
    section.cells.forEach(([, field]) => fields.add(field))
  })
  const next: Record<string, string> = {}
  fields.forEach((field) => {
    if (summary && Object.prototype.hasOwnProperty.call(summary, field)) {
      next[field] = sanitizeCellValue(summary?.[field], "")
    }
  })
  return next
}

function compactRevenueRowsForSave(rows: any[]) {
  return buildRevenueRowsWithComputedTotal(rows || []).slice(0, 4).map((row: any, index: number) => ({
    key: sanitizeCellValue(row?.key, ["sales", "penalty", "move", "total"][index] || `row-${index}`),
    label: sanitizeSummaryText(row?.label, ["매출순증", "위약금", "이전비", "합계"][index] || `항목 ${index + 1}`),
    months: Array.from({ length: 12 }, (_, monthIndex) => sanitizeCellValue(row?.months?.[monthIndex], "")),
  }))
}

function compactGoalRowsForSave(rows: any[]) {
  return buildGoalRows(rows || []).slice(0, 13).map((row: any) => ({
    month: sanitizeCellValue(row?.month, ""),
    netTarget: sanitizeCellValue(row?.netTarget, ""),
    targetContracts: sanitizeCellValue(row?.targetContracts, ""),
    quarterNetTarget: sanitizeCellValue(row?.quarterNetTarget, ""),
    monthlyActual: sanitizeCellValue(row?.monthlyActual, ""),
    quarterActual: sanitizeCellValue(row?.quarterActual, ""),
    gap: sanitizeCellValue(row?.gap, ""),
  }))
}

function compactIndustryStatsForSave(rows: any[]) {
  return buildIndustryStats(rows || []).slice(0, 10).map((row: any, index: number) => ({
    category: sanitizeSummaryText(row?.category, `업종 ${index + 1}`),
    newCount: toNumber(row?.newCount),
    netCount: toNumber(row?.netCount),
  }))
}

function compactAdditionalSalesForSave(rows: any[]) {
  return normalizeAdditionalSalesRows(rows || []).map((row: any) => ({
    idCode: sanitizeCellValue(row?.idCode, ""),
    company: sanitizeCellValue(row?.company, ""),
    amount: normalizeAdditionalSaleAmount(row?.amount),
    content: sanitizeCellValue(row?.content, ""),
    note: sanitizeCellValue(row?.note, ""),
    kind: sanitizeCellValue(row?.kind, "manual"),
    billingType: normalizeAdditionalSaleBilling(row?.billingType),
    ...(row?.billingType === "multi-year" ? { prepaidYears: String(prepaidContractYears(row.prepaidYears)), paymentYear: String(row.paymentYear || "") } : {}),
  }))
}

function buildManualWeeklySavePatch(weeklyReport: any, includePaidOptionColumns: boolean) {
  const compactPaidOptionColumns = includePaidOptionColumns
    ? buildManualPaidOptionSummaryColumns(weeklyReport?.paidOptionInfoColumns || [])
    : []
  return {
    revenueHeaderText: weeklyReport?.revenueHeaderText,
    revenueUnitPrice: weeklyReport?.revenueUnitPrice,
    additionalContractCount: weeklyReport?.additionalContractCount,
    manualLastSavedAt: weeklyReport?.manualLastSavedAt,
    manualLastSavedBy: weeklyReport?.manualLastSavedBy,
    manualSaveVersion: weeklyReport?.manualSaveVersion,
    subtitleOne: weeklyReport?.subtitleOne,
    subtitleTwo: weeklyReport?.subtitleTwo,
    revenueNoteText: weeklyReport?.revenueNoteText,
    manualSummary: compactManualSummary(weeklyReport?.manualSummary || {}),
    revenueRows: compactRevenueRowsForSave(weeklyReport?.revenueRows || []),
    goalRows: compactGoalRowsForSave(weeklyReport?.goalRows || []),
    industryStats: compactIndustryStatsForSave(weeklyReport?.industryStats || []),
    ...(includePaidOptionColumns ? { paidOptionInfoColumns: compactPaidOptionColumns } : {}),
    terminationOverviewRows: buildTerminationOverviewRowsWithComputedTotals(weeklyReport?.terminationOverviewRows || []).slice(0, 3),
    weeklyIndustryOverviewRows: buildWeeklyIndustryOverviewRows(weeklyReport?.weeklyIndustryOverviewRows || []).slice(0, 2),
    additionalSales: compactAdditionalSalesForSave(weeklyReport?.additionalSales || []),
  }
}

function manualPersistMatches(expectedWeeklyReport: any, actualWeeklyReport: any) {
  if (!actualWeeklyReport || typeof actualWeeklyReport !== "object" || Array.isArray(actualWeeklyReport)) return false
  const expectedSaveVersion = String(expectedWeeklyReport?.manualSaveVersion || "").trim()
  const actualSaveVersion = String(actualWeeklyReport?.manualSaveVersion || "").trim()
  if (expectedSaveVersion) return actualSaveVersion === expectedSaveVersion

  const expectedSavedAt = String(expectedWeeklyReport?.manualLastSavedAt || "").trim()
  const actualSavedAt = String(actualWeeklyReport?.manualLastSavedAt || "").trim()
  if (expectedSavedAt && actualSavedAt === expectedSavedAt) return true

  return stableManualValue(buildManualPersistFingerprint(expectedWeeklyReport)) ===
    stableManualValue(buildManualPersistFingerprint(actualWeeklyReport))
}

function normalizeRevenueSubtitleOne(value: unknown) {
  const text = sanitizeText(value, "26년 순증 매출")
  return text
    .replace(/^2025년\s*순증\s*매출/, "26년 순증 매출")
    .replace(/^25년\s*순증\s*매출/, "26년 순증 매출")
}

function getWeeklyNetUnitsValue(summary: any, fallback: number) {
  const value = toNumber(summary?.weeklyNetUnits)
  return value > 0 ? value : fallback
}

function chunkArray<T>(items: T[], size: number) {
  const chunks: T[][] = []
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size))
  }
  return chunks
}

function chunkIntoRows<T>(items: T[], targetRows: number) {
  if (!items.length) return []
  const safeRows = Math.max(1, targetRows)
  const chunkSize = Math.max(1, Math.ceil(items.length / safeRows))
  return chunkArray(items, chunkSize)
}

function buildFixedRowMatrix<T>(items: T[], rowCount: number, columnCount: number) {
  const safeRows = Math.max(1, rowCount)
  const safeColumns = Math.max(1, columnCount)
  const matrix = Array.from({ length: safeRows }, (_, rowIndex) =>
    items.slice(rowIndex * safeColumns, rowIndex * safeColumns + safeColumns),
  )
  return matrix
}

function renderChip(text: string, tone: "blue" | "green" | "red" | "gray" = "blue") {
  const className =
    tone === "green"
      ? "bg-emerald-50 text-emerald-700"
      : tone === "red"
        ? "bg-rose-50 text-rose-700"
        : tone === "gray"
          ? "bg-slate-100 text-slate-600"
          : "bg-blue-50 text-blue-700"
  return <span className={`inline-flex items-center rounded-full px-3 py-1 text-[13px] font-semibold ${className}`}>{text}</span>
}

function renderStatusBadge(status: string) {
  const normalized = status || "미정"
  const className =
    normalized === "회수"
      ? "bg-emerald-50 text-emerald-700 border-emerald-100"
      : normalized === "미회수"
        ? "bg-rose-50 text-rose-700 border-rose-100"
        : "bg-slate-100 text-slate-600 border-slate-200"
  return (
    <span className={`inline-flex min-w-[56px] justify-center rounded-full border px-3 py-1 text-[12px] font-semibold ${className}`}>
      {normalized}
    </span>
  )
}

function SaveIcon({ className = "h-5 w-5" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <path d="M6.75 20.25h10.5A2.25 2.25 0 0 0 19.5 18V9.2a2.25 2.25 0 0 0-.66-1.59l-2.45-2.45a2.25 2.25 0 0 0-1.59-.66H6.75A2.25 2.25 0 0 0 4.5 6.75V18a2.25 2.25 0 0 0 2.25 2.25Z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
      <path d="M8 4.5v5h7.25M8.25 16.25l2.25 2.25 5.25-5.75" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

function PdfIcon({ className = "h-5 w-5" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <path d="M7 3.75h6.1L18 8.65v11.6H7A1.75 1.75 0 0 1 5.25 18.5v-13A1.75 1.75 0 0 1 7 3.75Z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
      <path d="M13 4v4.75h4.75" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M8 13.25h8v4.5H8v-4.5Z" fill="currentColor" />
      <path d="M9.05 16.65v-2.3h.9c.58 0 .96.32.96.82 0 .51-.38.84-.96.84h-.32v.64h-.58Zm.58-1.1h.25c.27 0 .42-.14.42-.37 0-.22-.15-.35-.42-.35h-.25v.72Zm1.62 1.1v-2.3h.84c.7 0 1.16.45 1.16 1.15 0 .7-.46 1.15-1.16 1.15h-.84Zm.58-.49h.2c.38 0 .62-.25.62-.66 0-.4-.24-.66-.62-.66h-.2v1.32Zm1.77.49v-2.3h1.6v.49h-1.02v.48h.9v.49h-.9v.84h-.58Z" fill="white" />
    </svg>
  )
}

function summaryPairs(summary: any) {
  return [
    ["주간순증 합계", `${formatNumber(summary?.weeklyNetUnits)}대`],
    ["신규계약", `${formatNumber(summary?.weeklyNewContracts)}대`],
    ["해지계약", `${formatNumber(summary?.weeklyTerminationContracts)}대`],
    ["누적순증 합계", `${formatNumber(summary?.cumulativeNetUnits)}대`],
    ["누적신규 계약", `${formatNumber(summary?.cumulativeNewContracts)}대`],
    ["누적해지계약", `${formatNumber(summary?.cumulativeTerminationContracts)}대`],
    ["총 계약대수", `${formatNumber(summary?.totalContracts)}대`],
  ]
}

export function DashboardShell({
  initialData,
  initialView = "weekly-report",
  initialCollectionTab = "integrated",
  currentUser,
  directoryUsers,
  permissions,
  onViewChange,
  onReportYearChange,
  headerActions,
  readOnly: readOnlyProp = false,
}: {
  initialData: any
  initialView?: ViewKey
  initialCollectionTab?: CollectionTabKey
  currentUser?: {
    id: string
    name: string
    role: string
    permissionRole?: string
    teamName: string
    avatarEmoji?: string | null
    color?: { bg: string; text: string; border: string; hex: string }
    assignedIndustries?: string[]
    testIdEntries?: UserTestIdEntry[]
  } | null
  directoryUsers: DailyDirectoryUser[]
  permissions?: Record<string, Record<string, boolean>> | null
  onViewChange?: (view: ViewKey) => void
  onReportYearChange?: (year: number) => void | Promise<void>
  headerActions?: React.ReactNode
  readOnly?: boolean
}) {
  const router = useRouter()
  const isAnnualReportView = ["manual-input", "weekly-report", "type-analysis"].includes(initialView)
  const readOnly = readOnlyProp || (isAnnualReportView && Boolean(initialData?.annual?.closedAt))
  const [data, setData] = useState<any>(initialData)
  const [view, setView] = useState<ViewKey>(initialView)
  const isContractsView = view === "contracts"
  const isWeeklySelectionView = view === "weekly-selection"
  const isCollectionView = view === "collection"
  const isTerminationView = view === "termination"
  const [terminationOptionLabels, setTerminationOptionLabels] = useState<Record<string, string[]>>({})
  const [confirmedOptionLabels, setConfirmedOptionLabels] = useState<Record<string, string[]>>({})
  const [terminationOptionError, setTerminationOptionError] = useState("")
  useEffect(() => {
    if (!isTerminationView) return
    setTerminationOptionError("")
    const controller = new AbortController()
    fetch("/api/options?labelsOnly=1", { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("옵션 라벨 조회 실패")
        return response.json()
      })
      .then((payload) => {
        setTerminationOptionLabels(payload.labels || {})
        setConfirmedOptionLabels(payload.historicalLabels || payload.labels || {})
      })
      .catch((error) => {
        if (error.name !== "AbortError") setTerminationOptionError("옵션 라벨을 불러오지 못했습니다. 화면을 다시 열어주세요.")
      })
    return () => controller.abort()
  }, [isTerminationView])
  function renderTerminationOptionLabel(row: any, confirmed = false) {
    const id = String(row.customerId || row.idCode || "").trim().toUpperCase()
    const labels = (confirmed ? confirmedOptionLabels : terminationOptionLabels)[id] || []
    return <OptionBadges labels={labels} />
  }
  const [collectionTab, setCollectionTab] = useState<CollectionTabKey>(initialCollectionTab)
  const [sections, setSections] = useState<Record<SectionKey, boolean>>({ dailyReport: true, performance: true, termination: true })
  const [isPending, startTransition] = useTransition()
  const [isAccountPending, startAccountTransition] = useTransition()
  const [dirtyViews, setDirtyViews] = useState<Partial<Record<ViewKey, boolean>>>({})
  const [isSavingDashboard, setIsSavingDashboard] = useState(false)
  const [isUserMenuOpen, setIsUserMenuOpen] = useState(false)
  const [isPasswordOpen, setIsPasswordOpen] = useState(false)
  const [isPresenceListOpen, setIsPresenceListOpen] = useState(false)
  const [isSidebarOpen, setIsSidebarOpen] = useState(false)
  const [passwordMessage, setPasswordMessage] = useState("")
  const [currentPassword, setCurrentPassword] = useState("")
  const [nextPassword, setNextPassword] = useState("")
  const [confirmPassword, setConfirmPassword] = useState("")
  const [presenceUsers, setPresenceUsers] = useState<PresenceUser[]>([])
  const [presencePanelTab, setPresencePanelTab] = useState<"people" | "activity">("people")
  const [dailyActivities, setDailyActivities] = useState<Array<{ id: string; actorName: string; createdAt: string; success: boolean; label: string; detail?: string }>>([])
  const [activityScope, setActivityScope] = useState("own")
  const [manualPresenceStatus, setManualPresenceStatus] = useState<"away" | null>(null)
  const [manualDraft, setManualDraft] = useState<any>(() =>
    buildManualDraftFromWeekly(
      initialData?.weeklyReport || {},
      initialData?.contracts || [],
      initialData?.paidOptionSourceColumns || initialData?.weeklyReport?.paidOptionInfoColumns || [],
    ),
  )
  const [manualPreviewDraft, setManualPreviewDraft] = useState<any | null>(null)
  const [paidOptionImportStatus, setPaidOptionImportStatus] = useState("")
  const [paidOptionImportedColumns, setPaidOptionImportedColumns] = useState<any[] | null>(null)
  const [manualRevenueHeaderEdited, setManualRevenueHeaderEdited] = useState(false)
  const [manualSaveStatus, setManualSaveStatus] = useState<{
    phase: ManualSavePhase
    message: string
  }>({ phase: "idle", message: "" })
  const [typeAnalysisSaveMessage, setTypeAnalysisSaveMessage] = useState("")
  const [typeAnalysisImportReview, setTypeAnalysisImportReview] = useState<any | null>(null)
  const [contractDraft, setContractDraft] = useState<any>({
    registrationDate: getSeoulTodayKey(),
    companyName: "",
    departmentName: "",
    idCode: "",
    industry: "국내증권",
    contractMonth: "",
    recommender: currentUser?.name || "",
    note: "",
    documentStatus: "미회수",
    replacementType: "신규",
  })
  const [contractCreateStatus, setContractCreateStatus] = useState<CreateStatus>("idle")
  const expiredSessionRef = useRef(false)
  const registrationRequestsRef = useRef<Record<string, { signature: string; id: string }>>({})
  const [terminationCreateStatus, setTerminationCreateStatus] = useState<CreateStatus>("idle")
  const [holdCreateStatus, setHoldCreateStatus] = useState<CreateStatus>("idle")
  const [editingContractId, setEditingContractId] = useState<string | null>(null)
  const [editingContractDraft, setEditingContractDraft] = useState<any>({})
  const [contractQuery, setContractQuery] = useState("")
  const [contractStatusFilter, setContractStatusFilter] = useState("all")
  const [contractReplacementFilter, setContractReplacementFilter] = useState("all")
  const [contractMonthFilter, setContractMonthFilter] = useState("all")
  const [contractSort, setContractSort] = useState<{
    key: ContractSortKey
    dir: "asc" | "desc"
  }>({
    key: "contractMonth",
    dir: "desc",
  })
  const [recentContractId, setRecentContractId] = useState<string | null>(null)
  const [recentTerminationId, setRecentTerminationId] = useState<string | null>(null)
  const [recentHoldId, setRecentHoldId] = useState<string | null>(null)
  const [weeklySelectionSort, setWeeklySelectionSort] = useState<{
    key:
      | "includedInWeekly"
      | "no"
      | "companyName"
      | "departmentName"
      | "idCode"
      | "industry"
      | "contractMonth"
      | "recommender"
      | "documentStatus"
      | "replacementType"
    dir: "asc" | "desc"
  }>({
    key: "no",
    dir: "asc",
  })
  const [editingCollectionId, setEditingCollectionId] = useState<string | null>(null)
  const [editingCollectionDraft, setEditingCollectionDraft] = useState<any>({})
  const [collectionYearFilter, setCollectionYearFilter] = useState<number | "all">(initialData?.annual?.activeYear || initialData?.ui?.reportingYear || 2026)
  const [collectionStatusFilter, setCollectionStatusFilter] = useState<string>(initialData?.collection?.statusFilter || "all")
  const [collectionSort, setCollectionSort] = useState<{
    key: "year" | "companyName" | "departmentName" | "idCode" | "industry" | "claimMonth" | "receiptDate" | "reflectedDate" | "status"
    dir: "asc" | "desc"
  }>(initialData?.collection?.sort || { key: "year", dir: "desc" })
  const [dailyReportFocus, setDailyReportFocus] = useState<"today" | "status">("today")
  const [selectedDeliveryHistoryDate, setSelectedDeliveryHistoryDate] = useState<string>("")
  const [deliveryDraft, setDeliveryDraft] = useState<any>(null)
  const [historyStack, setHistoryStack] = useState<any[]>([])
  const pendingSaveRef = useRef<number | null>(null)
  const pendingDeliveryDraftSaveRef = useRef<number | null>(null)
  const deliveryDraftRef = useRef<any>(null)
  const isSyncingDeliveryDraftRef = useRef(false)
  const pendingPayloadRef = useRef<string | null>(null)
  const pendingDataRef = useRef<any | null>(null)
  const latestDataRef = useRef<any>(initialData)
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve())
  const dailyReportSaveInFlightRef = useRef(false)
  const manualSaveTimerRef = useRef<number | null>(null)
  const lastHistoryAtRef = useRef<number>(0)
  const dirtyViewsRef = useRef<Partial<Record<ViewKey, boolean>>>({})
  const manualDraftRef = useRef<any>(manualDraft)
  const manualPreviewDraftRef = useRef<any | null>(manualPreviewDraft)
  const manualBaseDraftRef = useRef<any>(null)
  if (manualBaseDraftRef.current === null) manualBaseDraftRef.current = cloneData(manualDraft)
  const manualSaveInFlightRef = useRef(false)
  const manualQueuedSaveRef = useRef<{ id: number; draft: any } | null>(null)
  const manualSaveRequestIdRef = useRef(0)
  const manualSaveScrollRef = useRef<{ x: number; y: number } | null>(null)
  const manualPreviewClearTimerRef = useRef<number | null>(null)
  const flushPendingSave = useRef<() => void>(() => {})
  const heartbeatIdRef = useRef(`conn-${Math.random().toString(36).slice(2, 10)}`)
  const lastActivityAtRef = useRef(Date.now())
  useEffect(() => {
    latestDataRef.current = data
  }, [data])

  const hasAccess = (menuKey: string, action: string = "view") =>
    Boolean(permissions?.[menuKey]?.admin || permissions?.[menuKey]?.[action])
  const avatarLabel = String(currentUser?.avatarEmoji || "").trim() || String(currentUser?.name || "").slice(0, 1) || "사"
  const canViewDailyReport = hasAccess("dailyReport", "view")
  const canViewWeeklyReport = hasAccess("weeklyReport", "view")
  const canViewManualInput = hasAccess("manualInput", "view")
  const canEditManualInput = hasAccess("manualInput", "edit")
  const canViewContracts = hasAccess("newContractsList", "view")
  const canCreateContracts = hasAccess("newContractsList", "edit")
  const canEditContracts = hasAccess("newContractsList", "edit")
  const canDeleteContracts = hasAccess("newContractsList", "edit")
  const canViewCollections = hasAccess("collectionManagement", "view")
  const canViewTermination = hasAccess("terminationManagement", "view")
  const canViewContractSnapshots = canViewContracts && canViewTermination &&
    (hasAccess("contractManagement", "admin") || currentUser?.role === "admin" || currentUser?.role === "director")
  const canViewWeeklySelection = hasAccess("weeklySelection", "view")
  const canViewTypeAnalysis = hasAccess("typeAnalysis", "view")
  const canViewSalesWatch = hasAccess("salesWatch", "view")
  const canViewOptionDashboard = hasAccess("optionDashboard", "view")
  const canViewAdminPage =
    hasAccess("adminPage", "view") ||
    hasAccess("storageManagement", "view") ||
    hasAccess("userManagement", "view") ||
    hasAccess("teamManagement", "view") ||
    hasAccess("permissionManagement", "view") ||
    hasAccess("permissionAuditLog", "view") ||
    hasAccess("activityLog", "view")
  const currentPresenceStatus = useMemo<PresenceStatus>(() => {
    if (!currentUser?.id) return "offline"
    return presenceUsers.find((user) => user.userId === currentUser.id)?.status || "offline"
  }, [currentUser?.id, presenceUsers])
  const activePresenceUsers = useMemo(
    () => presenceUsers.filter((user) => user.status !== "offline"),
    [presenceUsers],
  )
  const visiblePresenceUsers = useMemo(() => activePresenceUsers.slice(0, 5), [activePresenceUsers])
  const hiddenPresenceCount = Math.max(0, activePresenceUsers.length - visiblePresenceUsers.length)
  const visibleViews = [
    canViewDailyReport ? "daily-report" : null,
    canViewWeeklyReport ? "weekly-report" : null,
    canViewManualInput ? "manual-input" : null,
    canViewContracts ? "contracts" : null,
    canViewWeeklySelection ? "weekly-selection" : null,
    canViewTypeAnalysis ? "type-analysis" : null,
    canViewSalesWatch ? "sales-watch" : null,
    canViewCollections ? "collection" : null,
    canViewOptionDashboard ? "option-dashboard" : null,
    canViewTermination ? "termination" : null,
    currentUser ? "documents" : null,
    canViewAdminPage ? "admin-page" : null,
    currentUser ? "my-page" : null,
  ].filter(Boolean) as ViewKey[]

  function updateManualDraft(updater: any) {
    // Keep the ref current at each write; an effect copying an older render
    // here can alternate two draft versions during derived calculations.
    const previous = manualDraftRef.current || manualDraft
    const next = typeof updater === "function" ? updater(previous) : updater
    manualDraftRef.current = next
    setManualDraft(next)
  }

  function updateManualPreviewDraft(updater: any) {
    markManualInputDirty()
    const source = manualPreviewDraftRef.current || manualDraftRef.current || manualDraft
    const next = typeof updater === "function" ? updater(source) : updater
    manualPreviewDraftRef.current = next
    setManualPreviewDraft(next)
  }

  function updateManualLiveDraft(updater: any) {
    markManualInputDirty()
    const source = manualPreviewDraftRef.current || manualDraftRef.current || manualDraft
    const next = typeof updater === "function" ? updater(source) : updater
    manualDraftRef.current = next
    setManualDraft(next)
    manualPreviewDraftRef.current = next
    setManualPreviewDraft(next)
  }

  function previewManualField(field: string, value: string) {
    if (field === "revenueUnitPrice" || field === "additionalContractCount") {
      const digitsOnly = String(value ?? "").replace(/[^\d]/g, "")
      updateManualPreviewDraft((prev: any) => ({ ...prev, [field]: digitsOnly }))
      return
    }
    updateManualPreviewDraft((prev: any) => ({ ...prev, [field]: value }))
  }

  function previewManualSummaryField(field: string, value: string) {
    updateManualPreviewDraft((prev: any) => ({
      ...prev,
      manualSummary: { ...prev.manualSummary, [field]: value },
    }))
  }

  function previewManualRevenueCell(rowIndex: number, monthIndex: number, value: string) {
    updateManualLiveDraft((prev: any) => {
      const revenueRows = [...(prev.revenueRows || [])]
      if (!revenueRows[rowIndex]) return prev
      revenueRows[rowIndex] = {
        ...revenueRows[rowIndex],
        months: Array.isArray(revenueRows[rowIndex].months) ? [...revenueRows[rowIndex].months] : Array(12).fill(0),
      }
      revenueRows[rowIndex].months[monthIndex] = value
      return { ...prev, revenueRows }
    })
  }

  function previewManualTerminationOverviewCell(rowIndex: number, valueIndex: number, value: string) {
    updateManualPreviewDraft((prev: any) => {
      const terminationOverviewRows = cloneData(prev.terminationOverviewRows || [])
      if (!terminationOverviewRows[rowIndex]) return prev
      if (!Array.isArray(terminationOverviewRows[rowIndex].values)) terminationOverviewRows[rowIndex].values = []
      terminationOverviewRows[rowIndex].values[valueIndex] = value
      return { ...prev, terminationOverviewRows }
    })
  }

  function previewManualWeeklyIndustryOverviewCell(rowIndex: number, valueIndex: number, value: string) {
    if (valueIndex >= reportIndustryColumnsStatic.length - 1) return
    updateManualLiveDraft((prev: any) => {
      const weeklyIndustryOverviewRows = cloneData(prev.weeklyIndustryOverviewRows || [])
      if (!weeklyIndustryOverviewRows[rowIndex]) return prev
      weeklyIndustryOverviewRows[rowIndex].values = normalizeIndustryRowValues(weeklyIndustryOverviewRows[rowIndex].values)
      weeklyIndustryOverviewRows[rowIndex].values[valueIndex] = value
      weeklyIndustryOverviewRows[rowIndex].values = buildIndustryRowValuesWithTotal(weeklyIndustryOverviewRows[rowIndex].values)
      return { ...prev, weeklyIndustryOverviewRows }
    })
  }

  function previewAdditionalSaleRow(rowIndex: number, field: string, value: string) {
    updateManualPreviewDraft((prev: any) => {
      const additionalSales = normalizeAdditionalSalesRows(cloneData(prev.additionalSales || [])) as Array<Record<string, string>>
      additionalSales[rowIndex][field] = field === "amount" ? normalizeAdditionalSaleAmount(value) : value
      return { ...prev, additionalSales }
    })
  }

  function applyAdditionalSalesDraft(
    updater: (
      rows: Array<Record<string, string>>,
      sourceDraft: any,
    ) => Array<Record<string, string>> | { rows: any[]; draftPatch?: Record<string, unknown> },
  ) {
    markManualInputDirty()
    const sourceDraft = manualPreviewDraftRef.current || manualDraftRef.current || manualDraft
    const sourceRows = normalizeAdditionalSalesRows(cloneData(sourceDraft.additionalSales || [])) as Array<Record<string, string>>
    const result = updater(sourceRows, sourceDraft)
    const nextRows = normalizeAdditionalSalesRows(Array.isArray(result) ? result : result.rows)
    const nextDraft = {
      ...sourceDraft,
      ...(!Array.isArray(result) ? result.draftPatch || {} : {}),
      additionalSales: nextRows,
    }
    manualDraftRef.current = nextDraft
    setManualDraft(nextDraft)
    manualPreviewDraftRef.current = nextDraft
    setManualPreviewDraft(nextDraft)
  }

  const [terminationEntryMode, setTerminationEntryMode] = useState<"termination" | "hold">("termination")
  const [terminationDraft, setTerminationDraft] = useState<any>({
    receivedDate: toInputDate(getSeoulTodayKey()),
    manager: currentUser?.name || "",
    customerId: "",
    companyName: "",
    departmentName: "",
    reason: "계약만료",
    reasonDetail: "",
    terminationDate: "",
    penalty: "",
  })
  const [holdDraft, setHoldDraft] = useState<any>({
    receivedDate: toInputDate(getSeoulTodayKey()),
    manager: currentUser?.name || "",
    customerId: "",
    companyName: "",
    departmentName: "",
    reason: "사용자퇴사",
    reasonDetail: "",
    startDate: "",
    endDate: "",
    note: "",
  })
  const [terminationSort, setTerminationSort] = useState<{
    key:
      | "receivedDate"
      | "terminationDate"
      | "manager"
      | "customerId"
      | "companyName"
      | "departmentName"
      | "reason"
      | "penalty"
    dir: "asc" | "desc"
  }>({
    key: "receivedDate",
    dir: "desc",
  })
  const [confirmedTerminationSort, setConfirmedTerminationSort] = useState<{
    key: "receivedDate" | "terminationDate" | "reflectedDate"
    dir: "asc" | "desc"
  }>({
    key: "reflectedDate",
    dir: "desc",
  })
  const [terminationQuery, setTerminationQuery] = useState("")
  const [terminationReasonFilter, setTerminationReasonFilter] = useState("all")
  const [terminationDateFilter, setTerminationDateFilter] = useState("all")
  const [holdSort, setHoldSort] = useState<{ key: "receivedDate" | "startDate" | "endDate"; dir: "asc" | "desc" }>({
    key: "receivedDate",
    dir: "desc",
  })
  const [editingTerminationId, setEditingTerminationId] = useState<string | null>(null)
  const [editingTerminationDraft, setEditingTerminationDraft] = useState<any>({})
  const [editingHoldId, setEditingHoldId] = useState<string | null>(null)
  const [editingHoldDraft, setEditingHoldDraft] = useState<any>({})
  const [showTerminationArchive, setShowTerminationArchive] = useState(false)
  const [selectedConfirmedIds, setSelectedConfirmedIds] = useState<string[]>([])
  const [selectedHoldIds, setSelectedHoldIds] = useState<string[]>([])
  const [selectedReleasedIds, setSelectedReleasedIds] = useState<string[]>([])
  const [holdReceivedDateFilter, setHoldReceivedDateFilter] = useState("all")
  const [holdEndDateFilter, setHoldEndDateFilter] = useState("all")
  const [holdQuery, setHoldQuery] = useState("")

  const weeklyReport = useMemo(() => data.weeklyReport || {}, [data.weeklyReport])
  const dailyReportDate = getSeoulTodayKey()
  const normalizedDailyReport = useMemo(
    () => normalizeDailyReportState(data.dailyReport || createEmptyDailyReportState(), directoryUsers || [], dailyReportDate),
    [data.dailyReport, directoryUsers, dailyReportDate],
  )
  const contracts = useMemo(() => data.contracts || [], [data.contracts])
  const collection = useMemo(() => data.collection || { integrated: [], longTerm: [] }, [data.collection])
  const termination = useMemo(() => data.termination || { sheets: [], currentSheetId: undefined }, [data.termination])
  const currentYear = (["manual-input", "weekly-report", "type-analysis"].includes(view) ? initialData?.annual?.selectedYear : initialData?.annual?.activeYear) || data.ui?.reportingYear || getUpcomingThursday().getFullYear() || data.currentYear || new Date().getFullYear()
  const availableYears = Array.from(new Set<number>([
    ...(data.availableYears || data.years || []).map(Number),
    ...(data.annual?.years || initialData?.annual?.years || []).map(Number),
    Number(data.annual?.activeYear || initialData?.annual?.activeYear || currentYear),
  ])).filter(Number.isFinite).sort((a, b) => b - a)
  const paidOptionSourceColumns = useMemo(
    () => buildPaidOptionInfoColumns(data.paidOptionSourceColumns || weeklyReport.paidOptionInfoColumns || []),
    [data.paidOptionSourceColumns, weeklyReport.paidOptionInfoColumns],
  )
  const personalDashboardData = useMemo(() => {
    if (!currentUser || view !== "my-page") return null
    const industryOptions = Array.from(
      new Set(
        [
          ...(Array.isArray(data?.contracts)
            ? data.contracts.map((row: any) => getIndustryGroupLabel(row?.industry, row?.companyName))
            : []),
          ...(Array.isArray(data?.collection?.integrated)
            ? data.collection.integrated.map((row: any) => getIndustryGroupLabel(row?.industry, row?.companyName))
            : []),
          ...(Array.isArray(data?.collection?.longTerm)
            ? data.collection.longTerm.map((row: any) => getIndustryGroupLabel(row?.industry, row?.companyName))
            : []),
        ]
          .map((value) => String(value || "").trim())
          .filter(Boolean),
      ),
    ).sort((a, b) => a.localeCompare(b, "ko"))

    return {
      ...buildPersonalDashboardData(
        {
          ...(currentUser as any),
          assignedIndustries: currentUser.assignedIndustries || [],
          testIdEntries: currentUser.testIdEntries || [],
        },
        data,
      ),
      industryOptions,
    }
  }, [currentUser, data, view])

  const selectedSheet = useMemo(
    () => termination.sheets?.[0] || null,
    [termination.sheets],
  )
  const previousViewRef = useRef<ViewKey | null>(null)
  const lastViewRestoredRef = useRef(false)

  function syncViewLocation(nextView: ViewKey, nextCollectionTab = collectionTab) {
    if (typeof window === "undefined") return
    const url = new URL(window.location.href)
    url.searchParams.set("view", nextView)
    if (nextView === "collection") {
      url.searchParams.set("tab", nextCollectionTab)
    } else {
      url.searchParams.delete("tab")
    }
    window.sessionStorage.setItem(LAST_VIEW_SESSION_KEY, nextView)
    window.history.replaceState({}, "", url.toString())
  }

  function navigateToView(nextView: ViewKey) {
    syncViewLocation(nextView)
    setView(nextView)
  }

  useEffect(() => {
    router.prefetch("/me")
  }, [router])

  useEffect(() => {
    if (typeof window === "undefined") return
    if (lastViewRestoredRef.current) return
    lastViewRestoredRef.current = true
    const urlView = new URL(window.location.href).searchParams.get("view")
    if (urlView) return
    const savedView = window.sessionStorage.getItem(LAST_VIEW_SESSION_KEY)
    if (isViewKey(savedView) && visibleViews.includes(savedView) && savedView !== view) {
      setView(savedView)
    }
  }, [view, visibleViews])

  useEffect(() => {
    const previousView = previousViewRef.current
    if (view === "collection" && previousView !== "collection" && collectionTab === "integrated") {
      setCollectionYearFilter(initialData?.annual?.activeYear || 2026)
      setCollectionStatusFilter("all")
    }
    previousViewRef.current = view
  }, [view, collectionTab, initialData?.annual?.activeYear])
  const includedContracts = useMemo(() => contracts.filter((row: any) => row.includedInWeekly), [contracts])
  const typeAnalysisTotalContracts = data?.weeklyReport?.manualSummary?.totalContracts
  const typeAnalysisConfirmedItems = useMemo(
    () => pickConfirmedTerminationItemsForAudit(termination.sheets || [], selectedSheet).filter((row: any) => currentYear === 2026 || analysisRecordBelongsToYear({ date: row.reflectedDate || row.terminationDate }, Number(currentYear))),
    [termination.sheets, selectedSheet, currentYear],
  )
  const typeAnalysis = useMemo(
    () => normalizeTypeAnalysisState(data?.typeAnalysis, typeAnalysisTotalContracts, typeAnalysisConfirmedItems, Number(currentYear)),
    [data?.typeAnalysis, typeAnalysisTotalContracts, typeAnalysisConfirmedItems, currentYear],
  )
  const reflectedContractDuplicateRowIds = useMemo(
    () => buildReflectedContractDuplicateRowIds(contracts, typeAnalysis),
    [contracts, typeAnalysis],
  )
  const typeAnalysisTerminationAudit = useMemo(
    () => buildTypeAnalysisTerminationAudit(typeAnalysisConfirmedItems, typeAnalysis?.terminationType?.records || []),
    [typeAnalysisConfirmedItems, typeAnalysis?.terminationType?.records],
  )
  const typeAnalysisNewDetailIndustryOptions = useMemo(
    () => buildTypeAnalysisNewDetailIndustryOptions(),
    [],
  )
  const typeAnalysisWeeklyTerminationRows = useMemo(
    () => (selectedSheet?.items || []).filter((row: any) => Boolean(row?.selected)),
    [selectedSheet],
  )
  const typeAnalysisWeeklyImportSummary = useMemo(
    () => ({
      newCount: includedContracts.length,
      terminationCount: typeAnalysisWeeklyTerminationRows.length,
      netCount: includedContracts.length - typeAnalysisWeeklyTerminationRows.length,
    }),
    [includedContracts.length, typeAnalysisWeeklyTerminationRows.length],
  )
  const typeAnalysisReviewCounts = useMemo(
    () => {
      const selectedNewRows = (typeAnalysisImportReview?.newRows || []).filter((row: any) => row?.include !== false)
      const workCounts = { forex: 0, stock: 0, bond: 0, other: 0 }
      selectedNewRows.forEach((row: any) => {
        const businessType = normalizeTypeAnalysisBusinessType(row?.businessType)
        if (businessType === "외환") workCounts.forex += 1
        else if (businessType === "주식") workCounts.stock += 1
        else if (businessType === "채권") workCounts.bond += 1
        else workCounts.other += 1
      })
      return {
        newCount: selectedNewRows.length,
        terminationCount: (typeAnalysisImportReview?.terminationRows || []).filter((row: any) => row?.include !== false).length,
        workCounts,
      }
    },
    [typeAnalysisImportReview],
  )
  useEffect(() => {
    if (!currentUser?.name) return
    let draft = {}
    try {
      const raw = window.sessionStorage.getItem(`infobiz:contract-draft:${currentUser.id}`)
      if (raw) draft = JSON.parse(raw)
    } catch {}
    setContractDraft((prev: any) => ({ ...prev, ...draft, recommender: currentUser.name }))
  }, [currentUser?.id, currentUser?.name])
  useEffect(() => {
    if (!currentUser?.name) return
    let savedDraft = {}
    try { savedDraft = JSON.parse(window.sessionStorage.getItem(`infobiz:termination-draft:${currentUser.id}`) || "{}") } catch {}
    setTerminationDraft((prev: any) => ({ ...prev, manager: currentUser.name, ...savedDraft }))
    setHoldDraft((prev: any) => (prev.manager ? prev : { ...prev, manager: currentUser.name }))
  }, [currentUser?.name])
  useEffect(() => {
    if (visibleViews.includes(view)) return
    if (visibleViews.length) setView(visibleViews[0])
  }, [view, visibleViews])
  useEffect(() => {
    onViewChange?.(view)
  }, [onViewChange, view])
  useEffect(() => {
    setIsSidebarOpen(false)
  }, [view])
  useEffect(() => {
    if (!currentUser?.id) return
    let alive = true
    let heartbeatTimer: ReturnType<typeof setTimeout> | null = null
    let snapshotTimer: ReturnType<typeof setTimeout> | null = null

    const markActivity = () => {
      if (manualPresenceStatus === "away") return
      lastActivityAtRef.current = Date.now()
    }

    const sendHeartbeat = async () => {
      if (document.visibilityState === "hidden") return
      try {
        const response = await fetch("/api/presence/heartbeat", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            currentPage: viewTitles[view],
            currentSection: view,
            connectionId: heartbeatIdRef.current,
            manualStatus: manualPresenceStatus,
            lastActivityAt: new Date(lastActivityAtRef.current).toISOString(),
          }),
        })
        if (alive && response.status === 401) logoutExpiredSession()
      } catch {
        // Ignore transient heartbeat issues in sidebar presence UI.
      }
    }

    const fetchPresenceSnapshot = async () => {
      if (document.visibilityState === "hidden") return
      try {
        const response = await fetch("/api/presence/snapshot", { cache: "no-store" })
        if (alive && response.status === 401) {
          logoutExpiredSession()
          return
        }
        const payload = await response.json().catch(() => null)
        if (!alive || !response.ok) return
        setPresenceUsers(Array.isArray(payload?.presenceUsers) ? payload.presenceUsers : [])
        setDailyActivities(Array.isArray(payload?.dailyActivities) ? payload.dailyActivities : [])
        setActivityScope(payload?.activityScope === "all" ? "all" : "own")
      } catch {
        // Keep the last known presence state when a short polling request fails.
      }
    }

    const handleActivity = () => {
      markActivity()
    }

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        markActivity()
        void sendHeartbeat()
        void fetchPresenceSnapshot()
      }
    }

    if (manualPresenceStatus !== "away") {
      lastActivityAtRef.current = Date.now()
    }

    const scheduleHeartbeat = () => {
      if (!alive) return
      heartbeatTimer = setTimeout(() => {
        if (!alive) return
        if (document.visibilityState !== "hidden") void sendHeartbeat()
        scheduleHeartbeat()
      }, getPresenceHeartbeatIntervalMs())
    }

    const scheduleSnapshot = () => {
      if (!alive) return
      snapshotTimer = setTimeout(() => {
        if (!alive) return
        if (document.visibilityState !== "hidden") void fetchPresenceSnapshot()
        scheduleSnapshot()
      }, getPresenceSnapshotIntervalMs())
    }

    const activityEvents: Array<keyof WindowEventMap> = ["mousemove", "mousedown", "keydown", "scroll", "touchstart"]
    activityEvents.forEach((eventName) => window.addEventListener(eventName, handleActivity, { passive: true }))
    document.addEventListener("visibilitychange", handleVisibilityChange)

    void sendHeartbeat()
    void fetchPresenceSnapshot()
    scheduleHeartbeat()
    scheduleSnapshot()

    return () => {
      alive = false
      activityEvents.forEach((eventName) => window.removeEventListener(eventName, handleActivity))
      document.removeEventListener("visibilitychange", handleVisibilityChange)
      if (heartbeatTimer) clearTimeout(heartbeatTimer)
      if (snapshotTimer) clearTimeout(snapshotTimer)
    }
  }, [currentUser?.id, manualPresenceStatus, view])

  function logoutExpiredSession() {
    if (expiredSessionRef.current) return
    expiredSessionRef.current = true
    void fetch("/api/auth/logout", { method: "POST", keepalive: true, signal: AbortSignal.timeout(3000) })
      .catch(() => null)
      .finally(() => window.location.replace("/"))
  }

  function registrationRequestId(kind: "contract" | "termination", fields: object) {
    const key = `infobiz:registration:${currentUser?.id || ""}:${kind}`
    const signature = JSON.stringify(fields)
    let previous = registrationRequestsRef.current[key]
    if (!previous) {
      try { previous = JSON.parse(window.sessionStorage.getItem(key) || "null") } catch {}
    }
    if (previous?.signature === signature) return previous.id
    const entry = { signature, id: `${kind}-${crypto.randomUUID()}` }
    registrationRequestsRef.current[key] = entry
    try { window.sessionStorage.setItem(key, JSON.stringify(entry)) } catch {}
    return entry.id
  }

  function clearRegistrationRequest(kind: "contract" | "termination") {
    const key = `infobiz:registration:${currentUser?.id || ""}:${kind}`
    delete registrationRequestsRef.current[key]
    try { window.sessionStorage.removeItem(key) } catch {}
  }

  async function sendRegistration(payload: object, id: string, receiptKey: "contract" | "item") {
    const body = JSON.stringify(payload)
    let failure = new Error("저장 결과를 확인하지 못했습니다. 입력을 유지했습니다. 다시 저장해 주세요.")
    for (let attempt = 0; attempt < 2; attempt++) {
      let response: Response | undefined
      try {
        response = await fetch("/api/dashboard", {
          method: "POST", headers: { "Content-Type": "application/json" }, body,
          signal: AbortSignal.timeout(12000),
        })
        if (response.status === 401) { logoutExpiredSession(); return null }
        const result = await response.json().catch(() => null)
        if (response.ok && result?.ok && result[receiptKey]?.id === id) return result[receiptKey]
        if (typeof result?.error === "string") failure = new Error(result.error)
      } catch {
        // A timeout can occur after the write. Retry with the same request ID.
      }
      if (response && response.status >= 400 && response.status < 500 && response.status !== 429) break
      if (attempt === 0) await new Promise(resolve => window.setTimeout(resolve, 350))
    }
    throw failure
  }

  const handleLogout = () => {
    startAccountTransition(async () => {
      await fetch("/api/auth/logout", { method: "POST" }).catch(() => null)
      window.location.replace("/")
    })
  }
  const handlePasswordChange = () => {
    setPasswordMessage("")
    if (!currentPassword || !nextPassword || !confirmPassword) {
      setPasswordMessage("비밀번호 항목을 모두 입력해주세요.")
      return
    }
    if (nextPassword !== confirmPassword) {
      setPasswordMessage("새 비밀번호 확인이 일치하지 않습니다.")
      return
    }

    startAccountTransition(async () => {
      const response = await fetch("/api/auth/password", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ currentPassword, nextPassword }),
      })
      const payload = await response.json().catch(() => null)
      if (!response.ok || !payload?.ok) {
        setPasswordMessage(payload?.error || "비밀번호 변경에 실패했습니다.")
        return
      }
      setCurrentPassword("")
      setNextPassword("")
      setConfirmPassword("")
      setPasswordMessage("비밀번호가 변경되었습니다.")
      setTimeout(() => setIsPasswordOpen(false), 700)
    })
  }
  const weeklyTerminationAutoCount = useMemo(
    () => (selectedSheet?.items || []).filter((row: any) => Boolean(row?.selected)).length,
    [selectedSheet],
  )
  const weeklyNewContractAutoCount = includedContracts.length
  const weeklyNetAutoCount = weeklyNewContractAutoCount - weeklyTerminationAutoCount
  const applyWeeklyAutoSummary = (summary: any = {}) => {
    const nextSummary = {
      ...summary,
      weeklyNetUnits: weeklyNetAutoCount,
      weeklyNewContracts: weeklyNewContractAutoCount,
      weeklyTerminationContracts: weeklyTerminationAutoCount,
    }
    nextSummary.newContractTotal = toNumber(nextSummary.competitorReplacement) + toNumber(nextSummary.newReplacement)
    nextSummary.holdTotal = toNumber(nextSummary.holdPending) + toNumber(nextSummary.billingHold)
    nextSummary.terminationTypeTotal = toNumber(nextSummary.contractTermination) + toNumber(nextSummary.competitorTermination)
    return nextSummary
  }
  const contractStatusOptions = useMemo(() => {
    const values = new Set<string>()
    contracts.forEach((row: any) => {
      if (row?.documentStatus) values.add(String(row.documentStatus))
    })
    return ["all", ...Array.from(values)]
  }, [contracts])
  const contractReplacementOptions = useMemo(() => {
    const values = new Set<string>()
    contracts.forEach((row: any) => {
      if (row?.replacementType) values.add(String(row.replacementType))
    })
    return ["all", ...Array.from(values)]
  }, [contracts])
  const contractMonthOptions = useMemo(() => {
    const values = new Set<string>()
    contracts.forEach((row: any) => {
      if (row?.contractMonth) values.add(String(row.contractMonth))
    })
    return ["all", ...Array.from(values).sort((a, b) => parseContractMonthKey(b) - parseContractMonthKey(a))]
  }, [contracts])
  const filteredContracts = useMemo(() => {
    const rawQuery = contractQuery.trim()
    const query = rawQuery.toLowerCase()
    const identifierQuery = normalizeSearchIdentifier(rawQuery)
    return contracts.filter((row: any) => {
      if (contractStatusFilter !== "all" && row.documentStatus !== contractStatusFilter) return false
      if (contractReplacementFilter !== "all" && (row.replacementType || "신규") !== contractReplacementFilter) return false
      if (contractMonthFilter !== "all" && row.contractMonth !== contractMonthFilter) return false
      if (!query && !identifierQuery) return true
      return getContractSearchText(row)
        .filter(Boolean)
        .some((value) => matchesSearchQuery(value, query, identifierQuery))
    })
  }, [contracts, contractQuery, contractStatusFilter, contractReplacementFilter, contractMonthFilter])
  const sortedContracts = useMemo(
    () => sortContractsByKey(filteredContracts, contractSort.key, contractSort.dir),
    [filteredContracts, contractSort],
  )
  const sortedWeeklySelectionContracts = useMemo(
    () => (isWeeklySelectionView ? sortByKey(contracts, weeklySelectionSort.key, weeklySelectionSort.dir) : []),
    [contracts, weeklySelectionSort, isWeeklySelectionView],
  )

  useEffect(() => {
    if (manualRevenueHeaderEdited) return
    const nextHeader = buildAutoRevenueHeader(
      manualDraft.revenueUnitPrice,
      weeklyNetAutoCount,
      getWeeklyAdditionalContractAmount(manualDraft.additionalContractCount),
    )
    updateManualDraft((prev: any) => (
      prev.revenueHeaderText === nextHeader
        ? prev
        : { ...prev, revenueHeaderText: nextHeader }
    ))
  }, [manualDraft.additionalContractCount, manualDraft.revenueUnitPrice, manualRevenueHeaderEdited, weeklyNetAutoCount])

  useEffect(() => {
    const annualAdditionalRevenueAmount = getAnnualAdditionalRevenueAmount(
      manualDraft.additionalContractCount,
      manualDraft.additionalSales || [],
      Number(currentYear),
    )
    const nextSubtitleOne = buildAnnualNetRevenueSubtitle(
      manualDraft.revenueRows || [],
      manualDraft.manualSummary,
      manualDraft.revenueUnitPrice,
      annualAdditionalRevenueAmount,
    )
    const nextSubtitleTwo = buildAnnualCumulativeRevenueSubtitle(
      manualDraft?.manualSummary?.totalContracts,
      manualDraft.revenueUnitPrice,
      annualAdditionalRevenueAmount,
    )
    updateManualDraft((prev: any) => {
      if (prev.subtitleOne === nextSubtitleOne && prev.subtitleTwo === nextSubtitleTwo) return prev
      return {
        ...prev,
        subtitleOne: nextSubtitleOne,
        subtitleTwo: nextSubtitleTwo,
      }
    })
  }, [
    manualDraft.revenueRows,
    manualDraft.manualSummary?.cumulativeNetUnits,
    manualDraft.manualSummary?.totalContracts,
    manualDraft.revenueUnitPrice,
    manualDraft.additionalContractCount,
    manualDraft.additionalSales,
    currentYear,
  ])

  useEffect(() => {
    if (dirtyViewsRef.current["manual-input"] || manualSaveInFlightRef.current || manualPreviewDraftRef.current) return
    const nextDraft = buildManualDraftFromWeekly(weeklyReport, contracts, paidOptionSourceColumns)
    manualBaseDraftRef.current = cloneData(nextDraft)
    updateManualDraft(nextDraft)
    setManualRevenueHeaderEdited(false)
  }, [weeklyReport, contracts, paidOptionSourceColumns])

  const currentMonthKey = getCurrentSeoulMonthKey()
  const contractMonthStats = useMemo(() => {
    if (!isContractsView) return []
    const currentYearNumber = Number(currentYear) || 2026
    const monthCounts = new Map<number, number>()
    const priorYearCounts = new Map<number, number>()
    const years = new Set<number>([currentYearNumber])
    contracts.forEach((row: any) => {
      const month = String(row.contractMonth || "").trim() || "미입력"
      const parsed = parseContractMonthParts(month)
      if (parsed && parsed.year < currentYearNumber) {
        priorYearCounts.set(parsed.year, (priorYearCounts.get(parsed.year) || 0) + 1)
      } else if (parsed) {
        years.add(parsed.year)
        const key = parsed.year * 100 + parsed.month
        monthCounts.set(key, (monthCounts.get(key) || 0) + 1)
      }
    })
    const priorYears = [...priorYearCounts].sort(([a], [b]) => a - b).map(([year, count]) => ({
      label: `${String(year).slice(-2)}년`, count, sortKey: year * 100,
    }))
    const currentMonths = [...years]
      .sort((a, b) => a - b)
      .flatMap((year) =>
        Array.from({ length: 12 }, (_, index) => {
          const month = index + 1
          const key = year * 100 + month
          return {
            label: `${String(year).slice(-2)}년 ${month}월`,
            count: monthCounts.get(key) || 0,
            sortKey: key,
          }
        }),
      )
      .filter((row) => row.count > 0 || row.sortKey >= currentMonthKey)
    return [...priorYears, ...currentMonths]
  }, [contracts, currentYear, currentMonthKey, isContractsView])
  const contractRecommenderStats = useMemo(() => {
    if (!isContractsView) return []
    const map = new Map<string, number>()
    contracts.forEach((row: any) => {
      const name = String(row.recommender || "").trim() || "미입력"
      map.set(name, (map.get(name) || 0) + 1)
    })
    const preferredOrder = [
      "이상철",
      "신무길",
      "이홍민",
      "정효준",
      "조홍희",
      "정진영",
      "박혜리",
      "기타",
    ]
    return [...map.entries()]
      .map(([label, count]) => ({ label, count }))
      .sort((a, b) => {
        const ai = preferredOrder.indexOf(a.label)
        const bi = preferredOrder.indexOf(b.label)
        if (ai >= 0 || bi >= 0) {
          return (ai >= 0 ? ai : 999) - (bi >= 0 ? bi : 999)
        }
        return a.label.localeCompare(b.label, "ko")
      })
  }, [contracts, isContractsView])
  const contractMonthColumns = contractMonthStats.length > 12 ? 8 : 6
  const contractStatsRowCount = Math.max(1, Math.ceil(contractMonthStats.length / contractMonthColumns))
  const contractRecommenderColumns = contractStatsRowCount >= 3 ? 3 : 4
  const contractMonthRows = useMemo(
    () => buildFixedRowMatrix(contractMonthStats, contractStatsRowCount, contractMonthColumns),
    [contractMonthStats, contractStatsRowCount, contractMonthColumns],
  )
  const contractRecommenderRows = useMemo(
    () => buildFixedRowMatrix(
      contractRecommenderStats,
      Math.max(contractStatsRowCount, Math.ceil(contractRecommenderStats.length / contractRecommenderColumns)),
      contractRecommenderColumns,
    ),
    [contractRecommenderStats, contractStatsRowCount, contractRecommenderColumns],
  )
  const collectionRows = useMemo(
    () => (collectionTab === "long-term" ? collection.longTerm || [] : collectionTab === "delivery" ? [] : collection.integrated || []),
    [collection, collectionTab],
  )
  const collectionDelivery = useMemo(() => {
    const raw = collection?.delivery || {}
    const normalizeDeliveryRow = (row: any, index: number, prefix = "delivery-row-seed") => ({
      id: row?.id || `${prefix}-${index + 1}`,
      companyName: String(row?.companyName || ""),
      departmentName: String(row?.departmentName || ""),
      idCode: String(row?.idCode || ""),
      recommender: String(row?.recommender || ""),
      contractMonth: String(row?.contractMonth || ""),
      recoveredCount: String(row?.recoveredCount || ""),
      note: String(row?.note || ""),
    })
    const rows = Array.isArray(raw.rows) ? raw.rows : []
    const normalizedRows = rows.map((row: any, index: number) => normalizeDeliveryRow(row, index))
    const rawHistory = Array.isArray(raw.history) ? raw.history : []
    const normalizedHistory = rawHistory
      .map((entry: any, entryIndex: number) => {
        const historyRows = Array.isArray(entry?.rows) ? entry.rows : []
        const deliveredDate = normalizeDate(entry?.deliveredDate || entry?.date || "")
        return {
          id: String(entry?.id || `delivery-history-${entryIndex + 1}`),
          deliveredDate,
          title: String(entry?.title || raw?.title || `${currentYear}년 고객업무팀 계약서 전달 리스트`),
          managerConfirm: String(entry?.managerConfirm || ""),
          senderConfirm: String(entry?.senderConfirm || ""),
          savedAt: String(entry?.savedAt || entry?.updatedAt || ""),
          rows: historyRows.map((row: any, rowIndex: number) =>
            normalizeDeliveryRow(row, rowIndex, `delivery-history-${entryIndex + 1}-row`),
          ),
        }
      })
      .filter((entry: any) => Boolean(entry.deliveredDate))
      .sort((a: any, b: any) => {
        const dateDiff = parseDateKey(b.deliveredDate) - parseDateKey(a.deliveredDate)
        if (dateDiff !== 0) return dateDiff
        return String(b.savedAt || "").localeCompare(String(a.savedAt || ""), "ko")
      })
    const fallbackDate = normalizeDate(weeklyReport?.baseDate || getSeoulTodayKey())
    return {
      title: String(raw.title || `${currentYear}년 고객업무팀 계약서 전달 리스트`),
      deliveredDate: String(raw.deliveredDate || fallbackDate),
      managerConfirm: String(raw.managerConfirm || ""),
      senderConfirm: String(raw.senderConfirm || ""),
      rows: normalizedRows,
      history: normalizedHistory,
    }
  }, [collection?.delivery, currentYear, weeklyReport?.baseDate])
  const cloneCollectionDeliveryState = (source: any) => ({
    title: String(source?.title || `${currentYear}년 고객업무팀 계약서 전달 리스트`),
    deliveredDate: String(source?.deliveredDate || ""),
    managerConfirm: String(source?.managerConfirm || ""),
    senderConfirm: String(source?.senderConfirm || ""),
    rows: Array.isArray(source?.rows)
      ? source.rows.map((row: any, index: number) => ({
          id: row?.id || `delivery-row-${index + 1}`,
          companyName: String(row?.companyName || ""),
          departmentName: String(row?.departmentName || ""),
          idCode: String(row?.idCode || ""),
          recommender: String(row?.recommender || ""),
          contractMonth: String(row?.contractMonth || ""),
          recoveredCount: String(row?.recoveredCount || ""),
          note: String(row?.note || ""),
        }))
      : [],
    history: Array.isArray(source?.history) ? source.history.map((entry: any) => ({ ...entry })) : [],
  })
  const collectionDeliverySignature = useMemo(() => JSON.stringify(collectionDelivery), [collectionDelivery])
  useEffect(() => {
    deliveryDraftRef.current = deliveryDraft
  }, [deliveryDraft])
  useEffect(() => {
    if (collectionTab === "delivery" && deliveryDraftRef.current) return
    isSyncingDeliveryDraftRef.current = true
    setDeliveryDraft(cloneCollectionDeliveryState(collectionDelivery))
  }, [collectionDeliverySignature, collectionTab])
  useEffect(() => {
    if (collectionTab !== "delivery" || !deliveryDraft) return
    if (isSyncingDeliveryDraftRef.current) {
      isSyncingDeliveryDraftRef.current = false
      return
    }
    if (pendingDeliveryDraftSaveRef.current) {
      window.clearTimeout(pendingDeliveryDraftSaveRef.current)
    }
    pendingDeliveryDraftSaveRef.current = window.setTimeout(() => {
      void persistCollectionDelivery(cloneCollectionDeliveryState(deliveryDraft))
    }, 500)
    return () => {
      if (pendingDeliveryDraftSaveRef.current) {
        window.clearTimeout(pendingDeliveryDraftSaveRef.current)
      }
    }
  }, [collectionTab, deliveryDraft])
  const activeCollectionDelivery = deliveryDraft || collectionDelivery
  const deliveryHistoryOptions = useMemo(() => {
    const byDate = new Map<string, any>()
    ;(collectionDelivery.history || []).forEach((entry: any) => {
      const dateKey = normalizeDate(entry.deliveredDate)
      if (!dateKey) return
      const existing = byDate.get(dateKey)
      if (!existing) {
        byDate.set(dateKey, entry)
        return
      }
      const existingSavedAt = String(existing.savedAt || "")
      const nextSavedAt = String(entry.savedAt || "")
      if (nextSavedAt.localeCompare(existingSavedAt, "ko") > 0) byDate.set(dateKey, entry)
    })
    return [...byDate.entries()]
      .sort((a, b) => parseDateKey(b[0]) - parseDateKey(a[0]))
      .map(([date, entry]) => ({ value: date, label: date, entry }))
  }, [collectionDelivery.history])
  useEffect(() => {
    if (!deliveryHistoryOptions.length) {
      setSelectedDeliveryHistoryDate("")
      return
    }
    setSelectedDeliveryHistoryDate((prev) =>
      prev && deliveryHistoryOptions.some((item) => item.value === prev)
        ? prev
        : deliveryHistoryOptions[0].value,
    )
  }, [deliveryHistoryOptions])
  const filteredCollectionRows = useMemo(() => {
    if (!isCollectionView) return []
    return collectionRows.filter((row: any) => {
      const yearOk = collectionYearFilter === "all" ? true : Number(row.year) === Number(collectionYearFilter)
      const statusOk = collectionStatusFilter === "all" ? true : (row.status || "미정") === collectionStatusFilter
      return yearOk && statusOk
    })
  }, [collectionRows, collectionStatusFilter, collectionYearFilter, isCollectionView])
  const sortedCollectionRows = useMemo(
    () => (isCollectionView ? sortByKey(filteredCollectionRows, collectionSort.key, collectionSort.dir) : []),
    [filteredCollectionRows, collectionSort, isCollectionView],
  )
  const collectionIndustrySummary = useMemo(() => {
    if (!isCollectionView) return []
    const sourceRows = collectionRows.filter((row: any) => (
      collectionYearFilter === "all" ? true : Number(row.year) === Number(collectionYearFilter)
    ))
    const order = ["국내증권", "국내은행", "외국계", "자산운용", "보험", "일반기업", "연기금", "정부기관", "공기업", "공제회", "기타"]
    const map = new Map<string, { industry: string; total: number; recovered: number; missing: number }>()
    sourceRows.forEach((row: any) => {
      const industry = String(row.industry || "기타").trim() || "기타"
      const bucket = map.get(industry) || { industry, total: 0, recovered: 0, missing: 0 }
      bucket.total += 1
      if (row.status === "회수") bucket.recovered += 1
      if (row.status === "미회수") bucket.missing += 1
      map.set(industry, bucket)
    })
    const rows = [...map.values()].sort((a, b) => {
      const ai = order.indexOf(a.industry)
      const bi = order.indexOf(b.industry)
      if (ai >= 0 || bi >= 0) return (ai >= 0 ? ai : 999) - (bi >= 0 ? bi : 999)
      return a.industry.localeCompare(b.industry, "ko")
    })
    const totals = rows.reduce(
      (acc, row) => ({ total: acc.total + row.total, recovered: acc.recovered + row.recovered, missing: acc.missing + row.missing }),
      { total: 0, recovered: 0, missing: 0 },
    )
    return [...rows, { industry: "합계", total: totals.total, recovered: totals.recovered, missing: totals.missing }]
  }, [collectionRows, collectionYearFilter, isCollectionView])
  const collectionIndustryMatrix = useMemo(() => {
    if (!isCollectionView) {
      return {
        headers: [],
        rows: [],
      }
    }
    const rows = collectionIndustrySummary || []
    const headers = rows.map((row: any) => row.industry)
    return {
      headers,
      rows: [
        { label: "계약수", values: rows.map((row: any) => row.total) },
        { label: "회수", values: rows.map((row: any) => row.recovered) },
        { label: "미회수", values: rows.map((row: any) => row.missing) },
      ],
    }
  }, [collectionIndustrySummary, isCollectionView])
  const collectionTableColumns = [
    { label: "No." },
    { label: "연도", key: "year" as const },
    { label: "회사명", key: "companyName" as const },
    { label: "부서명", key: "departmentName" as const },
    { label: "ID", key: "idCode" as const },
    { label: "업종", key: "industry" as const },
    { label: "청구월", key: "claimMonth" as const },
    { label: "회수일", key: "receiptDate" as const },
    { label: "반영일", key: "reflectedDate" as const },
    { label: "상태", key: "status" as const },
    { label: "작업" },
  ]
  const getCollectionSortMark = (
    key: "year" | "companyName" | "departmentName" | "idCode" | "industry" | "claimMonth" | "receiptDate" | "reflectedDate" | "status",
  ) => {
    if (collectionSort.key !== key) return ""
    return collectionSort.dir === "asc" ? " ▲" : " ▼"
  }
  const filteredTerminationItemsBase = useMemo(() => {
    if (!isTerminationView) return []
    const rawQuery = terminationQuery.trim()
    const query = rawQuery.toLowerCase()
    const identifierQuery = normalizeSearchIdentifier(rawQuery)
    const rows = selectedSheet?.items || []
    return rows.filter((row: any) => {
      if (terminationDateFilter !== "all" && normalizeDate(row.terminationDate) !== terminationDateFilter) {
        return false
      }
      if (terminationReasonFilter !== "all") {
        if (terminationReasonFilter === "기타") {
          if (!String(row.reason || "").includes("기타")) return false
        } else {
          const normalized = normalizeTerminationReason(row.reason)
          if (normalized !== terminationReasonFilter) return false
        }
      }
      if (!query && !identifierQuery) return true
      return getTerminationSearchText(row)
        .filter(Boolean)
        .some((value) => matchesSearchQuery(value, query, identifierQuery))
      })
    }, [selectedSheet, terminationQuery, terminationReasonFilter, terminationDateFilter, isTerminationView])
  const terminationReasonOptions = useMemo(() => {
    const base = reportTerminationColumnsStatic.slice(0, -1)
    return ["all", ...base, "기타"]
  }, [])
    const terminationDateOptions = useMemo(() => {
      if (!isTerminationView) return ["all"]
      const dates = new Set<string>()
      ;(selectedSheet?.items || []).forEach((row: any) => {
        const value = normalizeDate(row.terminationDate)
        if (value) dates.add(value)
      })
      return ["all", ...Array.from(dates).sort().reverse()]
    }, [selectedSheet, isTerminationView])
    const terminationItems = useMemo(
      () => (isTerminationView ? sortByKey(filteredTerminationItemsBase, terminationSort.key, terminationSort.dir) : []),
      [filteredTerminationItemsBase, terminationSort, isTerminationView],
    )
    const holdItems = useMemo(
      () => (isTerminationView ? sortByKey(selectedSheet?.holdItems || [], holdSort.key, holdSort.dir) : []),
      [selectedSheet, holdSort, isTerminationView],
    )
    const currentBillingHoldMonthKey = getCurrentSeoulMonthKey()
    const activeBillingHoldItems = useMemo(
      () => (isTerminationView ? holdItems.filter((row: any) => !isFutureBillingHold(row, currentBillingHoldMonthKey)) : []),
      [holdItems, currentBillingHoldMonthKey, isTerminationView],
    )
    const futureBillingHoldItems = useMemo(
      () => (isTerminationView ? holdItems.filter((row: any) => isFutureBillingHold(row, currentBillingHoldMonthKey)) : []),
      [holdItems, currentBillingHoldMonthKey, isTerminationView],
    )
    const filteredHoldItems = useMemo(() => {
      if (!isTerminationView) return []
      const rawQuery = holdQuery.trim()
      const query = rawQuery.toLowerCase()
      const identifierQuery = normalizeSearchIdentifier(rawQuery)
      return holdItems.filter((row: any) => {
        if (holdReceivedDateFilter !== "all" && normalizeDate(row.receivedDate) !== holdReceivedDateFilter) return false
        if (holdEndDateFilter !== "all" && normalizeMonth(row.endDate) !== holdEndDateFilter) return false
        if (!query && !identifierQuery) return true
        return [row.companyName, row.departmentName, row.customerId, row.idCode, row.id, row.manager, row.reason, row.note]
          .filter(Boolean)
          .some((value) => matchesSearchQuery(value, query, identifierQuery))
      })
    }, [holdItems, holdReceivedDateFilter, holdEndDateFilter, holdQuery, isTerminationView])
    const holdReceivedDateOptions = useMemo(() => {
      if (!isTerminationView) return ["all"]
      const dates = new Set<string>()
      holdItems.forEach((row: any) => {
        const value = normalizeDate(row.receivedDate)
        if (value) dates.add(value)
      })
      return ["all", ...Array.from(dates).sort().reverse()]
    }, [holdItems, isTerminationView])
    const holdEndDateOptions = useMemo(() => {
      if (!isTerminationView) return ["all"]
      const dates = new Set<string>()
      holdItems.forEach((row: any) => {
        const value = normalizeMonth(row.endDate)
        if (value) dates.add(value)
      })
      return ["all", ...Array.from(dates).sort((a, b) => parseContractMonthKey(b) - parseContractMonthKey(a))]
    }, [holdItems, isTerminationView])
    const confirmedTerminationItems = useMemo(
      () =>
        isTerminationView
          ? sortByKey(selectedSheet?.confirmedItems || [], confirmedTerminationSort.key, confirmedTerminationSort.dir)
          : [],
      [selectedSheet, confirmedTerminationSort, isTerminationView],
    )
    const confirmedTerminationDuplicateIds = useMemo(
      () => getConfirmedTerminationDuplicateIdSet(confirmedTerminationItems),
      [confirmedTerminationItems],
    )
    const releasedHoldItems = useMemo(
      () => (isTerminationView ? sortByKey(selectedSheet?.releasedHoldItems || [], holdSort.key, holdSort.dir) : []),
      [selectedSheet, holdSort, isTerminationView],
    )
  useEffect(() => {
    setSelectedConfirmedIds((prev) => prev.filter((id) => confirmedTerminationItems.some((row: any) => row.id === id)))
  }, [confirmedTerminationItems])

  useEffect(() => {
    setSelectedHoldIds((prev) => prev.filter((id) => filteredHoldItems.some((row: any) => row.id === id)))
  }, [filteredHoldItems])

  useEffect(() => {
    setSelectedReleasedIds((prev) => prev.filter((id) => releasedHoldItems.some((row: any) => row.id === id)))
  }, [releasedHoldItems])
  const visibleWeeklyTerminationCount = useMemo(
    () => (selectedSheet?.items || []).length,
    [selectedSheet],
  )
  const visibleWeeklyBillingHoldCount = useMemo(
    () => activeBillingHoldItems.length,
    [activeBillingHoldItems],
  )
  const reasonSummary = useMemo(() => {
    const map = new Map<string, number>()
    ;(selectedSheet?.items || []).forEach((row: any) => {
      map.set(row.reason || "기타", (map.get(row.reason || "기타") || 0) + 1)
    })
    return [...map.entries()]
  }, [selectedSheet])

  async function sendDashboardUpdate(body: string, keepalive = false) {
    const controller = keepalive ? null : new AbortController()
    const timeout = controller ? window.setTimeout(() => controller.abort(), 15000) : null
    try {
      const response = await fetch("/api/dashboard", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body,
        signal: controller?.signal,
        ...(keepalive ? { keepalive: true } : {}),
      })
      const payload = await response.json().catch(() => null)
      if (response.status === 401) logoutExpiredSession()
      if (!response.ok || payload?.ok !== true) {
        if (response.status === 413) {
          throw new Error("저장 요청이 너무 커서 반영하지 못했습니다. 입력한 내용을 보관한 뒤 다시 시도해주세요.")
        }
        throw new Error(payload?.error || `서버의 저장 확인을 받지 못했습니다. (${response.status})`)
      }
      return payload
    } finally {
      if (timeout) window.clearTimeout(timeout)
    }
  }

  async function sendManualInputUpdate(body: string) {
    const requestBody = JSON.stringify({ ...JSON.parse(body), reportYear: initialData?.annual?.selectedYear || initialData?.ui?.reportingYear || 2026 })
    const controller = new AbortController()
    const timeout = window.setTimeout(() => controller.abort(), 15000)
    try {
      const response = await fetch("/api/dashboard/manual-input", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: requestBody,
        signal: controller.signal,
      })
      const payload = await response.json().catch(() => null)
      if (response.status === 401) logoutExpiredSession()
      if (!response.ok || payload?.ok !== true) {
        if (response.status === 413) throw new Error("저장 용량을 초과했습니다. 옵션정보를 포함한 전체 입력을 유지했습니다.")
        throw new Error(payload?.error || `수동입력 저장 실패 (${response.status})`)
      }
      return payload
    } finally {
      window.clearTimeout(timeout)
    }
  }

  function queueDashboardUpdate(body: string, keepalive = false) {
    const nextSave = saveQueueRef.current
      .catch(() => undefined)
      .then(() => sendDashboardUpdate(body, keepalive))
    saveQueueRef.current = nextSave.catch(() => undefined)
    return nextSave
  }

  function queueManualInputUpdate(body: string) {
    const nextSave = saveQueueRef.current
      .catch(() => undefined)
      .then(() => sendManualInputUpdate(body))
    saveQueueRef.current = nextSave.catch(() => undefined)
    return nextSave
  }

  function scheduleLocalDashboardCache(nextData: any) {
    // The dashboard now uses the shared server store as the source of truth.
    // Serializing the full dashboard into localStorage on every edit was a
    // major main-thread cost and the cached value was not read anywhere.
    void nextData
  }

  function markViewsDirty(views: ViewKey[] = [view]) {
    const nextDirtyViews = {
      ...dirtyViewsRef.current,
      ...Object.fromEntries(views.map((key) => [key, true])),
    }
    dirtyViewsRef.current = nextDirtyViews
    setDirtyViews(nextDirtyViews)
  }

  function clearDirtyViews(views: ViewKey[]) {
    const nextDirtyViews = { ...dirtyViewsRef.current }
    views.forEach((key) => {
      delete nextDirtyViews[key]
    })
    dirtyViewsRef.current = nextDirtyViews
    setDirtyViews(nextDirtyViews)
  }

  function canChangeAnnualReport() {
    if (manualSaveInFlightRef.current || manualSaveStatus.phase === "saving") {
      window.alert("수동입력 저장이 끝난 뒤 다시 시도해주세요.")
      return false
    }
    const changed = hasUnsavedManualInput(manualBaseDraftRef.current, manualPreviewDraftRef.current || manualDraftRef.current)
    if (changed || manualSaveStatus.phase === "error") {
      window.alert("수동입력리스트에 저장되지 않은 입력값이 있습니다. 수동입력리스트의 저장 버튼으로 저장한 뒤 다시 시도해주세요.")
      return false
    }
    const otherViews = Object.entries(dirtyViewsRef.current).filter(([key, dirty]) => dirty && key !== "manual-input" && key !== "weekly-report")
    if (otherViews.length) {
      window.alert(`${otherViews.map(([key]) => viewTitles[key as ViewKey] || key).join(", ")}에 저장되지 않은 변경이 있습니다. 해당 화면을 저장한 뒤 다시 시도해주세요.`)
      return false
    }
    if (dirtyViewsRef.current["manual-input"] || dirtyViewsRef.current["weekly-report"]) clearDirtyViews(["manual-input", "weekly-report"])
    return true
  }

  function getDirtyViewKeys(extraViews: ViewKey[] = []) {
    return Array.from(
      new Set([
        ...Object.entries(dirtyViewsRef.current)
          .filter(([, dirty]) => dirty)
          .map(([key]) => key as ViewKey),
        ...extraViews,
      ]),
    )
  }

  async function commitDashboardData(
    sourceData: any = pendingDataRef.current || data,
    updatedViews: ViewKey[] = [view],
    options: { stateKeys?: string[]; returnKeys?: string[]; returnMode?: string; payloadData?: Record<string, any>; compactUi?: boolean; deletedContractIds?: string[]; deletedTypeAnalysisRecordKeys?: string[]; terminationRegistrationId?: string } = {},
  ) {
    // Saving one menu must not flush unrelated dirty views. A stale dirty
    // marker from another menu can otherwise expand changedKeys and make a
    // manual-input save look successful without actually persisting weeklyReport.
    const viewsToCommit = Array.from(new Set(updatedViews.length ? updatedViews : [view]))
    const updatedAt = new Date().toISOString()
    const menuUpdatedAt = {
      ...(sourceData?.ui?.menuUpdatedAt || {}),
      ...Object.fromEntries(viewsToCommit.map((key) => [key, updatedAt])),
    }
    const nextDataWithMeta = {
      ...sourceData,
      ui: {
        ...(sourceData?.ui || {}),
        menuUpdatedAt,
      },
    }
    const changedKeys = options.stateKeys?.length
      ? Array.from(new Set(options.stateKeys))
      : collectStateKeysForViews(viewsToCommit)
    const payloadSource = {
      ...nextDataWithMeta,
      ...(options.payloadData || {}),
      ...(options.compactUi && changedKeys.includes("ui") ? { ui: { menuUpdatedAt } } : {}),
    }
    const payload = JSON.stringify({
      partial: true,
      reportYear: initialData?.annual?.selectedYear || initialData?.ui?.reportingYear || 2026,
      sourceViews: viewsToCommit,
      deletedContractIds: options.deletedContractIds,
      deletedTypeAnalysisRecordKeys: options.deletedTypeAnalysisRecordKeys,
      terminationRegistrationId: options.terminationRegistrationId,
      changedKeys,
      ...(options.returnKeys?.length ? { returnKeys: Array.from(new Set(options.returnKeys)) } : {}),
      ...(options.returnMode ? { returnMode: options.returnMode } : {}),
      data: pickTopLevelState(payloadSource, changedKeys),
    })
    const savePayload = await queueDashboardUpdate(payload)
    if ((pendingDataRef.current || latestDataRef.current) !== sourceData) return savePayload
    setData(nextDataWithMeta)
    pendingDataRef.current = nextDataWithMeta
    scheduleLocalDashboardCache(nextDataWithMeta)
    clearDirtyViews(viewsToCommit)
    return savePayload
  }

  function persist(
    nextData: any,
    options: {
      immediate?: boolean
      updatedViews?: ViewKey[]
      suppressFailureAlert?: boolean
      rollbackOnFailure?: boolean
      stateKeys?: string[]
      returnKeys?: string[]
      returnMode?: string
      payloadData?: Record<string, any>
      compactUi?: boolean
      deletedContractIds?: string[]
      deletedTypeAnalysisRecordKeys?: string[]
      terminationRegistrationId?: string
    } = {},
  ) {
    const now = Date.now()
    const updatedViews = options.updatedViews?.length ? options.updatedViews : [view]
    const previousData = pendingDataRef.current || data
    setData(nextData)
    pendingDataRef.current = nextData
    markViewsDirty(updatedViews)
    scheduleLocalDashboardCache(nextData)
    if (pendingSaveRef.current) {
      window.clearTimeout(pendingSaveRef.current)
    }
    let savePromise: Promise<any> = Promise.resolve()
    if (options.immediate) {
      pendingPayloadRef.current = null
      pendingSaveRef.current = null
      savePromise = commitDashboardData(nextData, updatedViews, {
        stateKeys: options.stateKeys,
        returnKeys: options.returnKeys,
        returnMode: options.returnMode,
        payloadData: options.payloadData,
        compactUi: options.compactUi,
        deletedContractIds: options.deletedContractIds,
        deletedTypeAnalysisRecordKeys: options.deletedTypeAnalysisRecordKeys,
        terminationRegistrationId: options.terminationRegistrationId,
      }).catch((error) => {
        const isLatestPending = pendingDataRef.current === nextData
        const shouldRollback = options.rollbackOnFailure !== false
        if (isLatestPending && shouldRollback) {
          setData(previousData)
          pendingDataRef.current = previousData
          scheduleLocalDashboardCache(previousData)
          clearDirtyViews(updatedViews)
        }
        if (isLatestPending && shouldRollback && !options.suppressFailureAlert) {
          window.alert("저장에 실패해서 이전 상태로 되돌렸습니다. 잠시 후 다시 시도해주세요.")
        }
        throw error
      })
    }
    if (!options.immediate && now - lastHistoryAtRef.current > 2000) {
      const snapshot = () => {
        setHistoryStack((prev) => [cloneData(data), ...prev].slice(0, 5))
      }
      lastHistoryAtRef.current = now
      if ("requestIdleCallback" in window) {
        ;(window as any).requestIdleCallback(snapshot, { timeout: 800 })
      } else {
        snapshot()
      }
    }
    return savePromise
  }

  const collaborativeEditingRef = useRef<string[]>([])
  collaborativeEditingRef.current = [
    ...(editingContractId ? ["contracts"] : []),
    ...(editingCollectionId ? ["collection"] : []),
    ...(editingTerminationId || editingHoldId ? ["termination"] : []),
  ]

  function hasDirtyDashboardWork(stateKeys: string[]) {
    if (readOnly && stateKeys.some((key) => key === "weeklyReport" || key === "typeAnalysis")) return true
    if (isEditingDashboardInput()) return true
    const dirtyKeys = collectStateKeysForViews(Object.entries(dirtyViewsRef.current)
      .filter(([, dirty]) => dirty).map(([key]) => key as ViewKey))
    return hasProtectedSlice(stateKeys, [
      ...dirtyKeys, ...collaborativeEditingRef.current,
      ...(manualSaveInFlightRef.current ? ["weeklyReport"] : []),
      ...(dailyReportSaveInFlightRef.current ? ["dailyReport"] : []),
    ])
  }

  function mergeCollaborativeDashboardSlice(currentData: any, latest: any, stateKeys: string[]) {
    const nextData = { ...currentData }
    stateKeys.forEach((key) => {
      if (key === "ui") return
      if (Object.prototype.hasOwnProperty.call(latest, key)) {
        nextData[key] = latest[key]
      }
    })
    if (latest?.ui) {
      nextData.ui = mergeDashboardUiClientState(currentData?.ui, latest.ui)
    }
    return nextData
  }

  async function persistDailyReportState(nextDailyReportState: any) {
    dailyReportSaveInFlightRef.current = true
    try {
      await persist(
        {
          ...(pendingDataRef.current || data),
          dailyReport: nextDailyReportState,
        },
        { immediate: true, updatedViews: ["daily-report"], suppressFailureAlert: true },
      )
    } finally {
      dailyReportSaveInFlightRef.current = false
    }
  }

  flushPendingSave.current = () => {
    // Saves are intentionally manual now. This function remains as a no-op
    // so older call sites cannot push half-finished edits on page unload.
  }

  useEffect(() => {
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!Object.values(dirtyViewsRef.current).some(Boolean)) return
      event.preventDefault()
      event.returnValue = ""
    }
    window.addEventListener("beforeunload", handleBeforeUnload)
    return () => {
      window.removeEventListener("beforeunload", handleBeforeUnload)
    }
  }, [])

  useEffect(() => {
    return () => {
      if (manualSaveTimerRef.current) window.clearTimeout(manualSaveTimerRef.current)
      if (manualPreviewClearTimerRef.current) window.clearTimeout(manualPreviewClearTimerRef.current)
    }
  }, [])

  function markManualInputDirty() {
    manualSaveRequestIdRef.current += 1
    setManualSaveStatus({
      phase: "dirty",
      message: "변경사항이 있습니다. 저장을 눌러 반영해주세요.",
    })
    if (dirtyViewsRef.current["manual-input"]) return
    dirtyViewsRef.current = {
      ...dirtyViewsRef.current,
      "manual-input": true,
    }
    markViewsDirty(["manual-input"])
  }

  function captureManualScrollPosition() {
    if (typeof window === "undefined") return
    manualSaveScrollRef.current = {
      x: window.scrollX,
      y: window.scrollY,
    }
  }

  function restoreManualScrollPosition() {
    if (typeof window === "undefined") return
    const snapshot = manualSaveScrollRef.current
    if (!snapshot) return
    const restore = () => window.scrollTo({ left: snapshot.x, top: snapshot.y, behavior: "auto" })
    window.requestAnimationFrame(() => {
      restore()
      window.requestAnimationFrame(restore)
    })
  }

  function scheduleManualPreviewClear(saveRequestId: number, savedDraft: any) {
    if (typeof window === "undefined") return
    if (manualPreviewClearTimerRef.current) window.clearTimeout(manualPreviewClearTimerRef.current)
    manualPreviewClearTimerRef.current = window.setTimeout(() => {
      manualPreviewClearTimerRef.current = null
      if (manualSaveRequestIdRef.current !== saveRequestId) return
      if (dirtyViewsRef.current["manual-input"] || manualSaveInFlightRef.current) return
      if (stableManualValue(manualDraftRef.current) !== stableManualValue(savedDraft)) return
      manualPreviewDraftRef.current = null
      setManualPreviewDraft(null)
    }, 900)
  }

  useEffect(() => {
    const serverCollection = data?.collection || {}
    setCollectionYearFilter(initialData?.annual?.activeYear || 2026)
    setCollectionStatusFilter(serverCollection?.statusFilter || "all")
    setCollectionSort(serverCollection?.sort || { key: "year", dir: "desc" })
  }, [])

  useEffect(() => {
    if (view !== "daily-report") return
    let cancelled = false
    let timer: number | null = null
    let controller: AbortController | null = null

    const refreshDailyReport = async () => {
      if (cancelled || controller || document.visibilityState === "hidden") return
      if (isEditingDashboardInput()) return
      if (dailyReportSaveInFlightRef.current || dirtyViewsRef.current["daily-report"]) return
      const base = pendingDataRef.current || latestDataRef.current
      const request = new AbortController()
      controller = request
      const timeout = window.setTimeout(() => request.abort(), 15000)
      try {
        const response = await fetch("/api/dashboard?slice=dailyReport", { cache: "no-store", signal: request.signal })
        if (response.status === 401 && !cancelled) { logoutExpiredSession(); return }
        if (!response.ok) return
        const latest = await response.json()
        if (cancelled || !latest?.dailyReport || isEditingDashboardInput()) return
        if (dailyReportSaveInFlightRef.current || dirtyViewsRef.current["daily-report"]) return
        const current = pendingDataRef.current || latestDataRef.current
        if (current !== base || !dashboardSlicesDiffer(current, latest, ["dailyReport", "ui"])) return
        const dailyReport = mergeDailyReportClientState(current?.dailyReport, latest.dailyReport)
        const nextData = { ...current, dailyReport, ui: mergeDashboardUiClientState(current.ui, latest.ui) }
        pendingDataRef.current = nextData
        setData(nextData)
        scheduleLocalDashboardCache(nextData)
      } catch {
        // Ignore transient polling issues for collaborative daily reports.
      } finally {
        window.clearTimeout(timeout)
        controller = null
      }
    }

    const scheduleRefresh = () => {
      if (cancelled) return
      timer = window.setTimeout(() => {
        if (cancelled) return
        void refreshDailyReport().finally(scheduleRefresh)
      }, getDailyReportPollIntervalMs())
    }

    const handleVisibilityChange = () => {
      if (document.visibilityState !== "visible") return
      void refreshDailyReport()
    }

    document.addEventListener("visibilitychange", handleVisibilityChange)
    void refreshDailyReport().finally(scheduleRefresh)
    return () => {
      cancelled = true
      controller?.abort()
      if (timer) window.clearTimeout(timer)
      document.removeEventListener("visibilitychange", handleVisibilityChange)
    }
  }, [view])

  useEffect(() => {
    if (typeof window === "undefined") return
    if (readOnly || view === "documents" || view === "daily-report" || view === "admin-page" || view === "my-page" || view === "option-dashboard") return

    const stateKeys = collectStateKeysForViews([view])
      .filter((key) => DASHBOARD_COLLAB_STATE_KEYS.has(key))
    if (!stateKeys.length) return

    let cancelled = false
    let timer: number | null = null
    let inFlight = false
    let etag: string | null = null
    let lastApplied: any = null
    let controller: AbortController | null = null

    const refreshCurrentView = async () => {
      if (cancelled || inFlight) return
      if (document.visibilityState === "hidden") return
      if (hasDirtyDashboardWork(stateKeys) || !navigator.onLine) return
      inFlight = true
      controller = new AbortController()
      const timeout = window.setTimeout(() => controller?.abort(), 15000)
      const baseData = pendingDataRef.current || latestDataRef.current
      try {
        const uniqueKeys = Array.from(new Set([...stateKeys, "ui"]))
        const response = await fetch(`/api/dashboard?collaborative=1&keys=${encodeURIComponent(uniqueKeys.join(","))}`, {
          cache: "no-store", signal: controller.signal,
          headers: etag && lastApplied === baseData ? { "If-None-Match": etag } : {},
        })
        if (response.status === 304) return
        if (response.status === 401 && !cancelled) { logoutExpiredSession(); return }
        if (!response.ok) return
        const latest = await response.json()
        if (cancelled || hasDirtyDashboardWork(stateKeys)) return
        const currentData = pendingDataRef.current || latestDataRef.current
        // A save or edit that began during the request always wins over this response.
        if (currentData !== baseData) return
        etag = response.headers.get("etag")
        lastApplied = currentData
        if (!dashboardSlicesDiffer(currentData, latest, uniqueKeys)) return
        const nextData = mergeCollaborativeDashboardSlice(currentData, latest, uniqueKeys)
        lastApplied = nextData
        setData(nextData)
        pendingDataRef.current = nextData
        scheduleLocalDashboardCache(nextData)
      } catch {
        // Other users' updates are refreshed opportunistically; transient network
        // errors should not interrupt the user's current work.
      } finally {
        window.clearTimeout(timeout)
        inFlight = false
      }
    }

    const scheduleRefresh = () => {
      if (cancelled) return
      timer = window.setTimeout(() => {
        void refreshCurrentView().finally(scheduleRefresh)
      }, getDashboardCollaborativePollIntervalMs())
    }

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") void refreshCurrentView()
    }
    const handleFocus = () => {
      void refreshCurrentView()
    }

    document.addEventListener("visibilitychange", handleVisibilityChange)
    window.addEventListener("focus", handleFocus)
    window.addEventListener("online", handleFocus)
    void refreshCurrentView().finally(scheduleRefresh)
    return () => {
      cancelled = true
      controller?.abort()
      if (timer) window.clearTimeout(timer)
      document.removeEventListener("visibilitychange", handleVisibilityChange)
      window.removeEventListener("focus", handleFocus)
      window.removeEventListener("online", handleFocus)
    }
  }, [view, readOnly])

  useEffect(() => {
    if (typeof window === "undefined") return
    syncViewLocation(view, collectionTab)
  }, [view, collectionTab])

  function handleUndoLastAction() {
    if (!historyStack.length) {
      window.alert("되돌릴 작업이 없습니다.")
      return
    }
    const [previous, ...rest] = historyStack
    setHistoryStack(rest)
    setData(previous)
    pendingDataRef.current = previous
    markViewsDirty([view])
  }

  function handleWeeklyReportPrint() {
    const previousTitle = document.title
    const baseDateDigits = String(displayBaseDate || "")
      .replace(/[^\d]/g, "")
      .slice(2, 8)
    document.title = `주간실적보고 ${baseDateDigits || "보고서"}`
    window.print()
    window.setTimeout(() => {
      document.title = previousTitle
    }, 300)
  }

  function handleYearChange(nextYear: number) {
    setData((prev: any) => ({ ...prev, currentYear: nextYear }))
  }

  function handleCreateYear() {
    const now = new Date()
    const isOpen = now.getFullYear() > 2026 || (now.getFullYear() === 2026 && now.getMonth() >= 11)
    if (!isOpen) {
      window.alert("26년 12월에 기능이 열립니다.")
      return
    }
    const nextYear = Math.max(...(availableYears || [Number(currentYear)]).map((year: number) => Number(year))) + 1
    if ((availableYears || []).includes(nextYear)) {
      window.alert(`${nextYear}년은 이미 있습니다.`)
      setData((prev: any) => ({ ...prev, currentYear: nextYear }))
      return
    }
    startTransition(async () => {
      const nextData = {
        ...data,
        currentYear: nextYear,
        availableYears: [nextYear, ...availableYears],
        years: [nextYear, ...(data.years || [])],
      }
      await persist(nextData)
    })
  }

  function updateManualField(field: string, value: string) {
    if (field === "revenueHeaderText") {
      setManualRevenueHeaderEdited(true)
    }
    if (field === "revenueUnitPrice" || field === "additionalContractCount") {
      const digitsOnly = String(value ?? "").replace(/[^\d]/g, "")
      updateManualLiveDraft((prev: any) => ({ ...prev, [field]: digitsOnly }))
      return
    }
    updateManualLiveDraft((prev: any) => ({ ...prev, [field]: value }))
  }

  function getCreateButtonLabel(status: CreateStatus, idleLabel = "등록") {
    const isSaveCreate = idleLabel.includes("저장")
    if (status === "saving") return isSaveCreate ? "등록&저장 중..." : "저장 중..."
    if (status === "success") return isSaveCreate ? "등록&저장 완료" : "등록완료"
    return idleLabel
  }

  function getCreateButtonClass(status: CreateStatus) {
    const colorClass =
      status === "success"
        ? "bg-emerald-600 text-white"
        : status === "saving"
          ? "bg-slate-400 text-white"
          : "bg-blue-600 text-white hover:bg-blue-700"
    return `h-10 rounded-2xl px-4 text-[14px] font-semibold whitespace-nowrap transition ${colorClass}`
  }

  function flashRecentRow(setter: React.Dispatch<React.SetStateAction<string | null>>, rowId: string) {
    setter(rowId)
    window.setTimeout(() => {
      setter((current) => (current === rowId ? null : current))
    }, 2800)
  }

  function hasDuplicateContractId(idCode: unknown) {
    const normalizedId = normalizeCustomerIdentifier(idCode)
    if (!normalizedId) return false
    const latestContracts = (pendingDataRef.current || data)?.contracts || contracts
    return latestContracts.some((row: any) => normalizeCustomerIdentifier(row?.idCode) === normalizedId)
  }

  function hasDuplicateTerminationCustomerId(customerId: unknown, sourceTermination?: any, includeReleased = true) {
    const normalizedId = normalizeCustomerIdentifier(customerId)
    if (!normalizedId) return false
    const latestTermination = sourceTermination || (pendingDataRef.current || data)?.termination || termination
    return (latestTermination?.sheets || []).some((sheet: any) =>
      [
        ...(sheet?.items || []),
        ...(sheet?.holdItems || []),
        ...(sheet?.confirmedItems || []),
        ...(includeReleased ? sheet?.releasedHoldItems || [] : []),
      ].some((row: any) => normalizeCustomerIdentifier(row?.customerId) === normalizedId),
    )
  }

  function updateContractDraft(field: string, value: string) {
    if (contractCreateStatus === "saving") return
    if (contractCreateStatus !== "idle") setContractCreateStatus("idle")
    const next = { ...contractDraft, [field]: value }
    setContractDraft(next)
    if (currentUser?.id) {
      try { window.sessionStorage.setItem(`infobiz:contract-draft:${currentUser.id}`, JSON.stringify(next)) } catch {}
    }
  }

  function startContractEdit(row: any) {
    setEditingContractId(row.id)
    setEditingContractDraft({
      registrationDate: toInputDate(row.registrationDate || row.createdAt),
      companyName: row.companyName || "",
      departmentName: row.departmentName || "",
      idCode: row.idCode || "",
      industry: row.industry || "국내증권",
      contractMonth: row.contractMonth || "",
      recommender: row.recommender || "",
      note: row.note || "",
      documentStatus: row.documentStatus || "미회수",
      replacementType: row.replacementType || "신규",
    })
  }

  function updateEditingContractDraft(field: string, value: string) {
    setEditingContractDraft((prev: any) => ({ ...prev, [field]: value }))
  }

  function updateManualSummaryField(field: string, value: string) {
    updateManualLiveDraft((prev: any) => ({
      ...prev,
      manualSummary: { ...prev.manualSummary, [field]: value },
    }))
  }

  function updateManualRevenueCell(rowIndex: number, monthIndex: number, value: string) {
    updateManualLiveDraft((prev: any) => {
      const revenueRows = cloneData(prev.revenueRows || [])
      if (!revenueRows[rowIndex]) return prev
      if (!Array.isArray(revenueRows[rowIndex].months)) revenueRows[rowIndex].months = Array(12).fill(0)
      revenueRows[rowIndex].months[monthIndex] = value
      return { ...prev, revenueRows }
    })
  }

  function updateManualGoalRow(rowIndex: number, field: string, value: string) {
    if (!isEditableGoalField(field)) return
    if (rowIndex >= 12) return
    if (field === "quarterNetTarget" && rowIndex % 3 !== 0) return
    markManualInputDirty()
    const sourceDraft = manualPreviewDraftRef.current || manualDraftRef.current || manualDraft
    const goalRows = buildEditableGoalRows(sourceDraft.goalRows || [])
    if (!goalRows[rowIndex]) return
    goalRows[rowIndex][field] = value
    const nextDraft = { ...sourceDraft, goalRows }
    manualDraftRef.current = nextDraft
    setManualDraft(nextDraft)
    manualPreviewDraftRef.current = nextDraft
    setManualPreviewDraft(nextDraft)
  }

  function updateManualIndustryRow(rowIndex: number, field: string, value: string) {
    updateManualLiveDraft((prev: any) => {
      const industryStats = cloneData(prev.industryStats || [])
      if (!industryStats[rowIndex]) return prev
      industryStats[rowIndex][field] = value
      return { ...prev, industryStats }
    })
  }

  function updateManualPaidOptionColumn(columnIndex: number, field: string, value: string) {
    updateManualLiveDraft((prev: any) => {
      const paidOptionInfoColumns = cloneData(prev.paidOptionInfoColumns || [])
      if (!paidOptionInfoColumns[columnIndex]) return prev
      paidOptionInfoColumns[columnIndex][field] = value
      return { ...prev, paidOptionInfoColumns }
    })
  }

  function updateManualPaidOptionItem(columnIndex: number, itemIndex: number, value: string) {
    updateManualLiveDraft((prev: any) => {
      const paidOptionInfoColumns = cloneData(prev.paidOptionInfoColumns || [])
      if (!paidOptionInfoColumns[columnIndex]) return prev
      if (!Array.isArray(paidOptionInfoColumns[columnIndex].rows)) paidOptionInfoColumns[columnIndex].rows = []
      if (!Array.isArray(paidOptionInfoColumns[columnIndex].rows[itemIndex])) paidOptionInfoColumns[columnIndex].rows[itemIndex] = ["", ""]
      paidOptionInfoColumns[columnIndex].rows[itemIndex][0] = value
      const rowText = paidOptionInfoColumns[columnIndex].rows[itemIndex][0] || ""
      if (!paidOptionInfoColumns[columnIndex].rows[itemIndex][1]) {
        const matched = String(rowText).match(/(.+?)\s+(\d+건)$/)
        if (matched) {
          paidOptionInfoColumns[columnIndex].rows[itemIndex][0] = matched[1]
          paidOptionInfoColumns[columnIndex].rows[itemIndex][1] = matched[2]
        }
      }
      return { ...prev, paidOptionInfoColumns }
    })
  }

  function updateManualPaidOptionRowCell(columnIndex: number, rowIndex: number, cellIndex: number, value: string) {
    updateManualLiveDraft((prev: any) => {
      const paidOptionInfoColumns = cloneData(prev.paidOptionInfoColumns || [])
      if (!paidOptionInfoColumns[columnIndex]) return prev
      if (!Array.isArray(paidOptionInfoColumns[columnIndex].rows)) paidOptionInfoColumns[columnIndex].rows = []
      if (!Array.isArray(paidOptionInfoColumns[columnIndex].rows[rowIndex])) paidOptionInfoColumns[columnIndex].rows[rowIndex] = ["", ""]
      paidOptionInfoColumns[columnIndex].rows[rowIndex][cellIndex] = value
      return { ...prev, paidOptionInfoColumns }
    })
  }

  async function reloadPaidOptionInfo() {
    setPaidOptionImportStatus("불러오는 중...")
    try {
      const response = await fetch(`/api/options?basis=seed&category=all&activeOnly=1&includeRecords=1&refresh=1&readOnly=1&t=${Date.now()}`, {
        cache: "no-store",
      })
      if (!response.ok) {
        throw new Error(`옵션정보 API 오류 (${response.status})`)
      }
      const payload = await response.json()
      const sourceDraft = manualPreviewDraftRef.current || manualDraftRef.current || manualDraft
      const sourceColumns = Array.isArray(sourceDraft?.paidOptionInfoColumns) && sourceDraft.paidOptionInfoColumns.length
        ? sourceDraft.paidOptionInfoColumns
        : paidOptionSourceColumns
      const nextColumns = cloneData(applyOptionDashboardPayloadToPaidOptionColumns(sourceColumns, payload))
      setPaidOptionImportedColumns(nextColumns)
      markManualInputDirty()
      const nextDraft = {
        ...sourceDraft,
        paidOptionInfoColumns: nextColumns,
      }
      manualDraftRef.current = nextDraft
      setManualDraft(nextDraft)
      manualPreviewDraftRef.current = nextDraft
      setManualPreviewDraft(nextDraft)
      const latestData = pendingDataRef.current || data
      const nextData = {
        ...latestData,
        weeklyReport: {
          ...(latestData?.weeklyReport || {}),
          paidOptionInfoColumns: cloneData(nextColumns),
        },
        paidOptionSourceColumns: cloneData(nextColumns),
      }
      setData(nextData)
      pendingDataRef.current = nextData
      scheduleLocalDashboardCache(nextData)
      markViewsDirty(["manual-input", "weekly-report"])
      setPaidOptionImportStatus(buildPaidOptionImportStatus(nextColumns))
    } catch (error: any) {
      const message = String(error?.message || "옵션정보를 불러오지 못했습니다.")
      setPaidOptionImportedColumns(null)
      setPaidOptionImportStatus("불러오기 실패")
      window.alert(message)
    }
  }

  function loadTerminationOverviewFromWeeklyList() {
    const latestData = pendingDataRef.current || data
    const latestTermination = latestData?.termination || termination
    const latestSheet = Array.isArray(latestTermination?.sheets) && latestTermination.sheets.length
      ? latestTermination.sheets[0]
      : selectedSheet
    const confirmedItems = Array.isArray(latestSheet?.confirmedItems) ? latestSheet.confirmedItems : []
    const weeklySelected = Array.isArray(latestSheet?.items)
      ? latestSheet.items.filter((row: any) => row?.selected)
      : []
    const weeklyValues = buildTerminationWeeklyCounts(weeklySelected)
    const confirmedValues = buildTerminationWeeklyCounts(confirmedItems)
    const combineValues = (base: string[], extra: string[]) => {
      const totalIndex = base.length - 1
      const combined = base.map((value, index) =>
        String(parseLooseNumber(value) + parseLooseNumber(extra[index])),
      )
      return combined
    }
    const cumulativeValues = combineValues(confirmedValues, weeklyValues)
    markManualInputDirty()
    const sourceDraft = manualPreviewDraftRef.current || manualDraftRef.current || manualDraft
    const nextDraft = (() => {
      const prev = sourceDraft
      const terminationOverviewRows = cloneData(prev.terminationOverviewRows || [])
      const weeklyIndex = terminationOverviewRows.findIndex((row: any) => row.label === "주간")
      const cumulativeIndex = terminationOverviewRows.findIndex((row: any) => row.label === "누적")
      const ratioIndex = terminationOverviewRows.findIndex((row: any) => row.label === "비율")
      if (weeklyIndex === -1 && cumulativeIndex === -1) return prev
      if (weeklyIndex !== -1) terminationOverviewRows[weeklyIndex].values = weeklyValues
      if (cumulativeIndex !== -1) terminationOverviewRows[cumulativeIndex].values = cumulativeValues
      if (ratioIndex !== -1) terminationOverviewRows[ratioIndex].values = buildTerminationRatioValues(cumulativeValues)
      return { ...prev, terminationOverviewRows }
    })()
    manualDraftRef.current = nextDraft
    setManualDraft(nextDraft)
    manualPreviewDraftRef.current = nextDraft
    setManualPreviewDraft(nextDraft)
    window.alert("해지확정현황을 불러왔습니다.")
  }

  function updateManualTerminationOverviewCell(rowIndex: number, valueIndex: number, value: string) {
    updateManualLiveDraft((prev: any) => {
      const terminationOverviewRows = cloneData(prev.terminationOverviewRows || [])
      if (!terminationOverviewRows[rowIndex]) return prev
      if (!Array.isArray(terminationOverviewRows[rowIndex].values)) terminationOverviewRows[rowIndex].values = []
      terminationOverviewRows[rowIndex].values[valueIndex] = value
      return { ...prev, terminationOverviewRows }
    })
  }

  function updateManualWeeklyIndustryOverviewCell(rowIndex: number, valueIndex: number, value: string) {
    if (valueIndex >= reportIndustryColumnsStatic.length - 1) return
    updateManualLiveDraft((prev: any) => {
      const weeklyIndustryOverviewRows = cloneData(prev.weeklyIndustryOverviewRows || [])
      if (!weeklyIndustryOverviewRows[rowIndex]) return prev
      weeklyIndustryOverviewRows[rowIndex].values = normalizeIndustryRowValues(weeklyIndustryOverviewRows[rowIndex].values)
      weeklyIndustryOverviewRows[rowIndex].values[valueIndex] = value
      weeklyIndustryOverviewRows[rowIndex].values = buildIndustryRowValuesWithTotal(weeklyIndustryOverviewRows[rowIndex].values)
      return { ...prev, weeklyIndustryOverviewRows }
    })
  }

  function updateAdditionalSaleRow(rowIndex: number, field: string, value: string) {
    applyAdditionalSalesDraft((rows) => {
      if (!rows[rowIndex]) return rows
      rows[rowIndex][field] = field === "amount" ? normalizeAdditionalSaleAmount(value) : value
      if (field === "billingType" && value === "multi-year") {
        rows[rowIndex].prepaidYears = String(prepaidContractYears(rows[rowIndex].prepaidYears))
        rows[rowIndex].paymentYear = String(prepaidPaymentYear(rows[rowIndex].paymentYear, Number(currentYear)))
      }
      if (field === "prepaidYears") rows[rowIndex].prepaidYears = String(prepaidContractYears(value))
      if (field === "paymentYear") rows[rowIndex].paymentYear = String(prepaidPaymentYear(value, Number(currentYear)))
      return rows
    })
  }

  function appendAdditionalContractAmountToSales() {
    const sourceDraft = manualPreviewDraftRef.current || manualDraftRef.current || manualDraft
    const amount = parseLooseNumber(sourceDraft.additionalContractCount)
    if (!amount) {
      window.alert("추가 계약 금액을 입력해주세요.")
      return
    }
    applyAdditionalSalesDraft((rows) => ({
      draftPatch: { additionalContractCount: "" },
      rows: normalizeAdditionalSalesRows([
        ...rows,
        {
          idCode: "",
          company: "",
          amount: String(amount),
          content: "",
          note: "",
          kind: "additional-contract",
        },
      ]),
    }))
    setManualSaveStatus({
      phase: "dirty",
      message: "추가매출에 반영했습니다. 저장을 눌러 확정해주세요.",
    })
  }

  function addAdditionalSaleRow() {
    applyAdditionalSalesDraft((rows) =>
      normalizeAdditionalSalesRows([
        ...rows,
        { idCode: "", company: "", amount: "", content: "", note: "", kind: "manual" },
      ]),
    )
  }

  function deleteAdditionalSaleRow(rowIndex: number) {
    applyAdditionalSalesDraft((rows) => rows.filter((_: any, index: number) => index !== rowIndex))
  }

  function toggleWeeklySelection(contractId: string) {
    const latestData = pendingDataRef.current || data
    const latestContracts = Array.isArray(latestData?.contracts) ? latestData.contracts : contracts
    const includedInWeeklyUpdatedAt = new Date().toISOString()
    const nextContracts = latestContracts.map((row: any) =>
      row.id === contractId ? { ...row, includedInWeekly: !row.includedInWeekly, includedInWeeklyUpdatedAt } : row,
    )
    void persist(
      { ...latestData, contracts: nextContracts },
      { immediate: true, updatedViews: ["weekly-selection", "weekly-report"] },
    ).catch(() => {
      // persist already reports a failed save and restores the previous selection.
    })
  }

  function handleMoveWeeklySelectionToCollection() {
    if (!includedContracts.length) {
      window.alert("선택된 계약이 없습니다.")
      return
    }
    if (!window.confirm("신규 계약 리스트에서 삭제가 됩니다.\n계약서통합관리로 이동할까요?")) return

    startTransition(async () => {
      try {
        const latestResponse = await fetch("/api/dashboard", { cache: "no-store" }).catch(() => null)
        const latestData = latestResponse?.ok ? await latestResponse.json().catch(() => null) : null
        const sourceData = latestData && typeof latestData === "object" ? latestData : data
        const sourceCollection = sourceData?.collection || collection
        const sourceContracts = Array.isArray(sourceData?.contracts) ? sourceData.contracts : contracts
        const baseDate = normalizeDate(weeklyReport?.baseDate || getSeoulTodayKey())
        const reflectedDate = normalizeDate(getSeoulTodayKey())
        const existingRows = sourceCollection.integrated || []
        const existingKeys = new Set(
          existingRows.map((row: any) => `${row.idCode || ""}|${row.claimMonth || ""}|${row.companyName || ""}`),
        )

        const movedRows = includedContracts
          .filter((row: any) => !existingKeys.has(`${row.idCode || ""}|${row.contractMonth || ""}|${row.companyName || ""}`))
          .map((row: any, index: number) => ({
            id: `collection-${Date.now()}-${index}`,
            year: currentYear,
            companyName: row.companyName || "",
            departmentName: row.departmentName || "",
            idCode: row.idCode || "",
            industry: row.industry || "",
            claimMonth: row.contractMonth || "",
            receiptDate: row.documentStatus === "회수" ? baseDate : "",
            reflectedDate,
            status: row.documentStatus || "미회수",
          }))

        const selectedIds = new Set(includedContracts.map((row: any) => row.id))
        const nextContracts = sourceContracts.filter((row: any) => !selectedIds.has(row.id))
        const nextData = {
          ...sourceData,
          contracts: nextContracts,
          collection: {
            ...sourceCollection,
            integrated: [...movedRows, ...existingRows],
            yearFilter: currentYear,
            statusFilter: "all",
            sort: collectionSort,
          },
        }

        await persist(nextData, {
          immediate: true,
          updatedViews: ["weekly-selection", "contracts", "collection"],
          deletedContractIds: Array.from(selectedIds) as string[],
        })
        setCollectionTab("integrated")
        setCollectionYearFilter(currentYear)
        setCollectionStatusFilter("all")
        setView("collection")
      } catch (error) {
        console.error("Failed to move weekly selection to collection.", error)
      }
    })
  }

  function handleContractCreate() {
    if (contractCreateStatus === "saving") return
    if (!canCreateContracts) {
      window.alert("신규계약 등록 권한이 없습니다.")
      return
    }
    if (!contractDraft.companyName.trim() || !contractDraft.idCode.trim()) {
      window.alert("회사명과 아이디는 필수입니다.")
      return
    }
    setContractCreateStatus("saving")
    startTransition(async () => {
      try {
        const fields = {
          registrationDate: normalizeDate(contractDraft.registrationDate || getSeoulTodayKey()),
          companyName: contractDraft.companyName.trim(),
          departmentName: contractDraft.departmentName.trim(),
          idCode: contractDraft.idCode.trim(),
          industry: contractDraft.industry,
          contractMonth: contractDraft.contractMonth.trim(),
          documentStatus: contractDraft.documentStatus,
          replacementType: contractDraft.replacementType || "신규",
          includedInWeekly: false,
          recommender: contractDraft.recommender.trim(),
          note: contractDraft.note.trim(),
        }
        const createdId = registrationRequestId("contract", fields)
        const saved = await sendRegistration({ action: "addContract", compact: true, contract: { ...fields, id: createdId } }, createdId, "contract")
        if (!saved) return
        clearRegistrationRequest("contract")
        const latest = pendingDataRef.current || data
        const mergedData = { ...latest, contracts: (latest.contracts || []).some((row: any) => row.id === createdId)
          ? latest.contracts : [saved, ...(latest.contracts || [])] }
        setData(mergedData)
        pendingDataRef.current = mergedData
        scheduleLocalDashboardCache(mergedData)
        if (currentUser?.id) {
          try { window.sessionStorage.removeItem(`infobiz:contract-draft:${currentUser.id}`) } catch {}
        }
        setContractDraft({
          registrationDate: getSeoulTodayKey(),
          companyName: "",
          departmentName: "",
          idCode: "",
          industry: "국내증권",
          contractMonth: "",
          recommender: currentUser?.name || "",
          note: "",
          documentStatus: "미회수",
          replacementType: "신규",
        })
        setContractQuery("")
        setContractStatusFilter("all")
        setContractReplacementFilter("all")
        setContractMonthFilter("all")
        setContractSort({ key: "registrationDate", dir: "desc" })
        flashRecentRow(setRecentContractId, createdId)
        setContractCreateStatus("success")
      } catch (error: any) {
        setContractCreateStatus("idle")
        window.alert(String(error?.message || "계약 등록 저장에 실패했습니다."))
      }
    })
  }

  function handleContractUpdate(contractId: string) {
    if (!canEditContracts) {
      window.alert("계약 수정 권한이 없습니다.")
      return
    }
    if (!editingContractDraft.companyName?.trim() || !editingContractDraft.idCode?.trim()) {
      window.alert("회사명과 아이디는 필수입니다.")
      return
    }
    startTransition(async () => {
      const nextContracts = contracts.map((row: any) =>
        row.id === contractId
          ? {
              ...row,
              registrationDate: normalizeDate(editingContractDraft.registrationDate || row.registrationDate || row.createdAt),
              companyName: editingContractDraft.companyName.trim(),
              departmentName: editingContractDraft.departmentName.trim(),
              idCode: editingContractDraft.idCode.trim(),
              industry: editingContractDraft.industry,
              contractMonth: editingContractDraft.contractMonth.trim(),
              recommender: editingContractDraft.recommender.trim(),
              note: editingContractDraft.note.trim(),
              documentStatus: editingContractDraft.documentStatus,
              replacementType: editingContractDraft.replacementType || "신규",
            }
          : row,
      )
      await persist({ ...data, contracts: nextContracts }, { immediate: true, updatedViews: ["contracts"] })
      setEditingContractId(null)
      setEditingContractDraft({})
    })
  }

  function handleContractDelete(contractId: string) {
    if (!canDeleteContracts) {
      window.alert("계약 삭제 권한이 없습니다.")
      return
    }
    if (!window.confirm("이 계약을 삭제할까요?")) return
    startTransition(async () => {
      const nextContracts = contracts.filter((row: any) => row.id !== contractId)
      await persist({ ...data, contracts: nextContracts }, { immediate: true, updatedViews: ["contracts"], deletedContractIds: [contractId] })
      if (editingContractId === contractId) {
        setEditingContractId(null)
        setEditingContractDraft({})
      }
    })
  }

  function handleCollectionDelete(rowId: string) {
    if (!window.confirm("이 항목을 삭제할까요?")) return
    startTransition(async () => {
      const key = collectionTab === "long-term" ? "longTerm" : "integrated"
      const nextCollectionRows = (collection[key] || []).filter((row: any) => row.id !== rowId)
      await persist({
        ...data,
        collection: {
          ...collection,
          [key]: nextCollectionRows,
          yearFilter: collectionYearFilter,
          statusFilter: collectionStatusFilter,
          sort: collectionSort,
        },
      }, { immediate: true, updatedViews: ["collection"] })
    })
  }

  function handleRestoreCollectionToContract(rowId: string) {
    if (collectionTab !== "integrated") return
    if (!canCreateContracts) {
      window.alert("신규계약 등록 권한이 없습니다.")
      return
    }
    const sourceRow = (collection.integrated || []).find((row: any) => row.id === rowId)
    if (!sourceRow) return
    if (!String(sourceRow.companyName || "").trim() || !String(sourceRow.idCode || "").trim()) {
      window.alert("회사명과 ID가 있어야 신규계약 리스트로 복원할 수 있습니다.")
      return
    }
    if (!window.confirm("이 항목을 계약서통합관리에서 제거하고 신규계약 리스트로 복원할까요?")) return

    startTransition(async () => {
      try {
        const latestResponse = await fetch("/api/dashboard", { cache: "no-store" }).catch(() => null)
        const latestData = latestResponse?.ok ? await latestResponse.json().catch(() => null) : null
        const sourceData = latestData && typeof latestData === "object" ? latestData : pendingDataRef.current || data
        const sourceCollection = sourceData?.collection || collection
        const sourceContracts = Array.isArray(sourceData?.contracts) ? sourceData.contracts : contracts
        const normalizedId = normalizeCustomerIdentifier(sourceRow.idCode)
        const duplicate = normalizedId
          ? sourceContracts.some((row: any) => normalizeCustomerIdentifier(row?.idCode) === normalizedId)
          : false
        if (duplicate) {
          window.alert("중복된 ID가 존재합니다.")
          return
        }
        const restoredContract = {
          id: `c${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          registrationDate: getSeoulTodayKey(),
          companyName: String(sourceRow.companyName || "").trim(),
          departmentName: String(sourceRow.departmentName || "").trim(),
          idCode: String(sourceRow.idCode || "").trim(),
          industry: String(sourceRow.industry || "국내증권").trim() || "국내증권",
          contractMonth: String(sourceRow.claimMonth || "").trim(),
          documentStatus: String(sourceRow.status || "미회수").trim() || "미회수",
          replacementType: "신규",
          includedInWeekly: false,
          recommender: currentUser?.name || "",
          note: "계약서통합관리에서 복원",
          restoredFromCollectionId: rowId,
        }
        const nextCollectionRows = (sourceCollection.integrated || []).filter((row: any) => row.id !== rowId)
        const nextData = {
          ...sourceData,
          contracts: [restoredContract, ...sourceContracts],
          collection: {
            ...sourceCollection,
            integrated: nextCollectionRows,
            yearFilter: collectionYearFilter,
            statusFilter: collectionStatusFilter,
            sort: collectionSort,
          },
        }
        await persist(nextData, {
          immediate: true,
          updatedViews: ["contracts", "weekly-selection", "collection"],
        })
        setEditingCollectionId(null)
        setEditingCollectionDraft({})
        setContractSort({ key: "registrationDate", dir: "desc" })
        flashRecentRow(setRecentContractId, restoredContract.id)
        window.alert("신규계약 리스트로 복원했습니다.")
      } catch (error) {
        console.error("Failed to restore collection row to contracts.", error)
        window.alert("신규계약 리스트 복원에 실패했습니다. 잠시 후 다시 시도해주세요.")
      }
    })
  }

  function startCollectionEdit(row: any) {
    setEditingCollectionId(row.id)
    setEditingCollectionDraft({
      year: row.year || "",
      companyName: row.companyName || "",
      departmentName: row.departmentName || "",
      idCode: row.idCode || "",
      industry: row.industry || "",
      claimMonth: row.claimMonth || "",
      receiptDate: row.receiptDate || "",
      reflectedDate: row.reflectedDate || "",
      status: row.status || "미정",
    })
  }

  function updateEditingCollectionDraft(field: string, value: string) {
    setEditingCollectionDraft((prev: any) => ({ ...prev, [field]: value }))
  }

  function handleCollectionUpdate(rowId: string) {
    startTransition(async () => {
      const key = collectionTab === "long-term" ? "longTerm" : "integrated"
      const nextCollectionRows = (collection[key] || []).map((row: any) =>
        row.id === rowId
          ? {
              ...row,
              year: editingCollectionDraft.year,
              companyName: editingCollectionDraft.companyName,
              departmentName: editingCollectionDraft.departmentName,
              idCode: editingCollectionDraft.idCode,
              industry: editingCollectionDraft.industry,
              claimMonth: editingCollectionDraft.claimMonth,
              receiptDate: editingCollectionDraft.receiptDate,
              reflectedDate: editingCollectionDraft.reflectedDate,
              status: editingCollectionDraft.status,
            }
          : row,
      )
      await persist({
        ...data,
        collection: {
          ...collection,
          [key]: nextCollectionRows,
          yearFilter: collectionYearFilter,
          statusFilter: collectionStatusFilter,
          sort: collectionSort,
        },
      }, { immediate: true, updatedViews: ["collection"] })
      setEditingCollectionId(null)
      setEditingCollectionDraft({})
    })
  }

  function handleCollectionStatusToggle(rowId: string, nextStatus: string) {
    const key = collectionTab === "long-term" ? "longTerm" : "integrated"
    const nextCollectionRows = (collection[key] || []).map((row: any) =>
      row.id === rowId
        ? {
            ...row,
            status: nextStatus,
            receiptDate:
              nextStatus === "회수"
                ? row.receiptDate || normalizeDate(getSeoulTodayKey())
                : "",
          }
        : row,
    )
    void persist({
      ...data,
      collection: {
        ...collection,
        [key]: nextCollectionRows,
        yearFilter: collectionYearFilter,
        statusFilter: collectionStatusFilter,
        sort: collectionSort,
      },
    }, { immediate: true, updatedViews: ["collection"] })
  }

  function handleCollectionReceiptDateChange(rowId: string, nextValue: string) {
    startTransition(async () => {
      const key = collectionTab === "long-term" ? "longTerm" : "integrated"
      const nextCollectionRows = (collection[key] || []).map((row: any) =>
        row.id === rowId
          ? {
              ...row,
              receiptDate: nextValue,
            }
          : row,
      )
      await persist({
        ...data,
        collection: {
          ...collection,
          [key]: nextCollectionRows,
          yearFilter: collectionYearFilter,
          statusFilter: collectionStatusFilter,
          sort: collectionSort,
        },
      }, { immediate: true, updatedViews: ["collection"] })
    })
  }

  function handleCollectionSortChange(
    nextKey: "year" | "companyName" | "departmentName" | "idCode" | "industry" | "claimMonth" | "receiptDate" | "reflectedDate" | "status",
  ) {
    setCollectionSort((prev) =>
      prev.key === nextKey
        ? { key: nextKey, dir: prev.dir === "asc" ? "desc" : "asc" }
        : { key: nextKey, dir: "asc" },
    )
  }

  function persistCollectionDelivery(nextDelivery: any) {
    return persist(
      {
        ...data,
        collection: {
          ...collection,
          delivery: nextDelivery,
          tab: collectionTab,
          yearFilter: collectionYearFilter,
          statusFilter: collectionStatusFilter,
          sort: collectionSort,
        },
      },
      { immediate: true, updatedViews: ["collection"] },
    )
  }

  async function flushCollectionDeliveryDraft(nextDraft?: any) {
    const source = cloneCollectionDeliveryState(nextDraft || activeCollectionDelivery || collectionDelivery)
    if (pendingDeliveryDraftSaveRef.current) {
      window.clearTimeout(pendingDeliveryDraftSaveRef.current)
      pendingDeliveryDraftSaveRef.current = null
    }
    await persistCollectionDelivery(source)
    return source
  }

  function buildCollectionDeliverySnapshot(source: any = activeCollectionDelivery || collectionDelivery) {
    const deliveredDate = normalizeDate(source?.deliveredDate)
    if (!deliveredDate) return null
    return {
      id: `delivery-history-${Date.now()}`,
      deliveredDate,
      title: String(source?.title || ""),
      managerConfirm: String(source?.managerConfirm || ""),
      senderConfirm: String(source?.senderConfirm || ""),
      savedAt: new Date().toISOString(),
      rows: (source?.rows || []).map((row: any, index: number) => ({
        id: row?.id || `delivery-history-row-${index + 1}`,
        companyName: String(row?.companyName || ""),
        departmentName: String(row?.departmentName || ""),
        idCode: String(row?.idCode || ""),
        recommender: String(row?.recommender || ""),
        contractMonth: String(row?.contractMonth || ""),
        recoveredCount: String(row?.recoveredCount || ""),
        note: String(row?.note || ""),
      })),
    }
  }

  async function handleCollectionDeliverySaveHistory() {
    const workingDelivery = cloneCollectionDeliveryState(activeCollectionDelivery || collectionDelivery)
    const snapshot = buildCollectionDeliverySnapshot(workingDelivery)
    if (!snapshot) {
      window.alert("전달 일자를 먼저 입력해 주세요.")
      return
    }
    const nextHistory = [
      snapshot,
      ...(workingDelivery.history || []).filter(
        (entry: any) => normalizeDate(entry.deliveredDate) !== snapshot.deliveredDate,
      ),
    ]
    const nextDelivery = {
      ...workingDelivery,
      deliveredDate: snapshot.deliveredDate,
      rows: snapshot.rows,
      history: nextHistory,
    }
    isSyncingDeliveryDraftRef.current = true
    setDeliveryDraft(cloneCollectionDeliveryState(nextDelivery))
    await flushCollectionDeliveryDraft(nextDelivery)
    setSelectedDeliveryHistoryDate(snapshot.deliveredDate)
    window.alert(`${snapshot.deliveredDate} 리스트로 저장되었습니다.`)
  }

  async function applyCollectionDeliveryHistory(target: any, selectedDate: string) {
    const baseDelivery = cloneCollectionDeliveryState(activeCollectionDelivery || collectionDelivery)
    const nextDelivery = {
      ...baseDelivery,
      title: String(target.title || baseDelivery.title),
      deliveredDate: normalizeDate(target.deliveredDate || selectedDate),
      managerConfirm: String(target.managerConfirm || ""),
      senderConfirm: String(target.senderConfirm || ""),
      rows: (target.rows || []).map((row: any, index: number) => ({
        id: row?.id || `delivery-row-loaded-${Date.now()}-${index + 1}`,
        companyName: String(row?.companyName || ""),
        departmentName: String(row?.departmentName || ""),
        idCode: String(row?.idCode || ""),
        recommender: String(row?.recommender || ""),
        contractMonth: String(row?.contractMonth || ""),
        recoveredCount: String(row?.recoveredCount || ""),
        note: String(row?.note || ""),
      })),
      history: baseDelivery.history || [],
    }
    isSyncingDeliveryDraftRef.current = true
    setDeliveryDraft(cloneCollectionDeliveryState(nextDelivery))
    await flushCollectionDeliveryDraft(nextDelivery)
  }

  async function handleCollectionDeliveryLoadHistory(dateKey?: string, skipConfirm = false) {
    const selectedDate = normalizeDate(dateKey || selectedDeliveryHistoryDate)
    if (!selectedDate) {
      window.alert("불러올 전달일자 히스토리를 선택해 주세요.")
      return
    }
    const target = ((activeCollectionDelivery || collectionDelivery)?.history || []).find(
      (entry: any) => normalizeDate(entry.deliveredDate) === selectedDate,
    )
    if (!target) {
      window.alert("선택한 전달일자 히스토리를 찾을 수 없습니다.")
      return
    }
    if (!skipConfirm && !window.confirm(`${selectedDate} 리스트를 불러올까요?`)) return
    await applyCollectionDeliveryHistory(target, selectedDate)
  }

  function handleCollectionDeliveryHistorySelect(nextDate: string) {
    setSelectedDeliveryHistoryDate(nextDate)
    if (!nextDate) return
    void handleCollectionDeliveryLoadHistory(nextDate, true)
  }

  async function handleCollectionDeliveryDeleteHistory(dateKey?: string) {
    const selectedDate = normalizeDate(dateKey || selectedDeliveryHistoryDate)
    if (!selectedDate) {
      window.alert("삭제할 저장 일자를 선택해 주세요.")
      return
    }
    const workingDelivery = cloneCollectionDeliveryState(activeCollectionDelivery || collectionDelivery)
    const target = (workingDelivery.history || []).find(
      (entry: any) => normalizeDate(entry.deliveredDate) === selectedDate,
    )
    if (!target) {
      window.alert("선택한 저장 일자를 찾을 수 없습니다.")
      return
    }
    if (!window.confirm(`${selectedDate} 저장본을 삭제할까요? 현재 화면 내용은 유지됩니다.`)) return
    const nextHistory = (workingDelivery.history || []).filter(
      (entry: any) => normalizeDate(entry.deliveredDate) !== selectedDate,
    )
    const nextDelivery = {
      ...workingDelivery,
      history: nextHistory,
    }
    isSyncingDeliveryDraftRef.current = true
    setDeliveryDraft(cloneCollectionDeliveryState(nextDelivery))
    await flushCollectionDeliveryDraft(nextDelivery)
    setSelectedDeliveryHistoryDate(normalizeDate(nextHistory[0]?.deliveredDate || ""))
    window.alert(`${selectedDate} 저장본을 삭제했습니다.`)
  }

  function handleCollectionDeliveryMetaChange(field: "title" | "deliveredDate" | "managerConfirm" | "senderConfirm", value: string) {
    setDeliveryDraft((prev: any) => ({
      ...cloneCollectionDeliveryState(prev || activeCollectionDelivery || collectionDelivery),
      [field]: field === "deliveredDate" ? normalizeDate(value) : value,
    }))
  }

  function handleCollectionDeliveryRowChange(
    rowId: string,
    field: "companyName" | "departmentName" | "idCode" | "recommender" | "contractMonth" | "recoveredCount" | "note",
    value: string,
  ) {
    setDeliveryDraft((prev: any) => {
      const baseDelivery = cloneCollectionDeliveryState(prev || activeCollectionDelivery || collectionDelivery)
      return {
        ...baseDelivery,
        rows: baseDelivery.rows.map((row: any) =>
          row.id === rowId
            ? { ...row, [field]: value }
            : row,
        ),
      }
    })
  }

  function handleCollectionDeliveryAddRow() {
    setDeliveryDraft((prev: any) => {
      const baseDelivery = cloneCollectionDeliveryState(prev || activeCollectionDelivery || collectionDelivery)
      return {
        ...baseDelivery,
        rows: [
          ...baseDelivery.rows,
          {
            id: `delivery-row-${Date.now()}`,
            companyName: "",
            departmentName: "",
            idCode: "",
            recommender: "",
            contractMonth: "",
            recoveredCount: "",
            note: "",
          },
        ],
      }
    })
  }

  function handleCollectionDeliveryDeleteRow(rowId: string) {
    if (!window.confirm("이 전달 항목을 삭제할까요?")) return
    setDeliveryDraft((prev: any) => {
      const baseDelivery = cloneCollectionDeliveryState(prev || activeCollectionDelivery || collectionDelivery)
      return {
        ...baseDelivery,
        rows: baseDelivery.rows.filter((row: any) => row.id !== rowId),
      }
    })
  }

  async function handleCollectionDeliveryOpenNewPage() {
    const today = normalizeDate(getSeoulTodayKey())
    const workingDelivery = cloneCollectionDeliveryState(activeCollectionDelivery || collectionDelivery)
    const hasCurrentContent =
      workingDelivery.rows.some((row: any) =>
        [
          row.companyName,
          row.departmentName,
          row.idCode,
          row.recommender,
          row.contractMonth,
          row.recoveredCount,
          row.note,
        ].some((value) => String(value || "").trim()),
      ) ||
      String(workingDelivery.managerConfirm || "").trim() ||
      String(workingDelivery.senderConfirm || "").trim()

    const shouldSaveCurrent = hasCurrentContent
      ? window.confirm(
          `현재 페이지를 일단 저장할까요?\n\n확인: ${today} 일자 리스트로 저장 후 새 페이지 열기\n취소: 저장하지 않고 새 페이지 열기`,
        )
      : false
    const currentSnapshot = shouldSaveCurrent
      ? buildCollectionDeliverySnapshot({
          ...workingDelivery,
          deliveredDate: today,
        })
      : null
    const nextHistory = currentSnapshot
      ? [
          currentSnapshot,
          ...(workingDelivery.history || []).filter(
            (entry: any) => normalizeDate(entry.deliveredDate) !== currentSnapshot.deliveredDate,
          ),
        ]
      : workingDelivery.history || []

    const nextDelivery = {
      ...workingDelivery,
      deliveredDate: today,
      managerConfirm: "",
      senderConfirm: "",
      rows: [],
      history: nextHistory,
    }
    isSyncingDeliveryDraftRef.current = true
    setDeliveryDraft(cloneCollectionDeliveryState(nextDelivery))
    await flushCollectionDeliveryDraft(nextDelivery)
    setSelectedDeliveryHistoryDate("")
  }

  function handleCollectionDeliveryPrint() {
    const popup = window.open("", "_blank", "width=980,height=1200")
    if (!popup) {
      window.alert("팝업이 차단되었습니다. 팝업 허용 후 다시 시도해주세요.")
      return
    }
    const printSource = activeCollectionDelivery || collectionDelivery
    const rowsHtml = printSource.rows
      .map((row: any, index: number) => `
        <tr>
          <td>${index + 1}</td>
          <td>${escapeHtml(row.companyName)}</td>
          <td>${escapeHtml(row.departmentName)}</td>
          <td>${escapeHtml(row.idCode)}</td>
          <td>${escapeHtml(row.note)}</td>
        </tr>
      `)
      .join("")
    popup.document.open()
    popup.document.write(`
      <!doctype html>
      <html lang="ko">
      <head>
        <meta charset="utf-8" />
        <title>${escapeHtml(printSource.title)}</title>
        <style>
          @page { size: A4 portrait; margin: 12mm 10mm; }
          html, body {
            margin: 0;
            padding: 0;
            font-family: "Malgun Gothic", "Apple SD Gothic Neo", sans-serif;
            color: #0b1f44;
            background: #ffffff;
            -webkit-print-color-adjust: exact;
            print-color-adjust: exact;
          }
          .wrapper { padding: 1mm 0; }
          .sheet {
            border: 1px solid #d6e0ea;
            border-radius: 10px;
            overflow: hidden;
            background: #ffffff;
          }
          .header {
            display: grid;
            grid-template-columns: minmax(0, 1fr) 270px;
            align-items: start;
            gap: 10px;
            padding: 8px 10px;
            border-bottom: 1px solid #d8e2ef;
            background: #ffffff;
          }
          .title-wrap {
            display: flex;
            flex-direction: column;
            gap: 4px;
            min-width: 0;
          }
          .title {
            font-size: 17px;
            font-weight: 800;
            margin: 0;
            letter-spacing: -0.1px;
            word-break: keep-all;
            line-break: strict;
            white-space: nowrap;
          }
          .subtitle { font-size: 10px; color: #526683; }
          .meta {
            min-width: 270px;
            width: 270px;
            font-size: 11px;
            color: #0b1f44;
            border: 1px solid #d5dfeb;
            border-radius: 9px;
            background: #ffffff;
            padding: 7px 9px;
            box-sizing: border-box;
          }
          .meta-row {
            display: grid;
            grid-template-columns: auto 1fr;
            align-items: center;
            column-gap: 6px;
            margin-bottom: 4px;
          }
          .meta-row:last-child { margin-bottom: 0; }
          .meta-label { white-space: nowrap; font-weight: 700; }
          .meta-value { text-align: right; font-weight: 600; }
          .meta-sign-line {
            min-width: 0;
            width: 100%;
            height: 20px;
            border-bottom: 1px solid #213a63;
            padding: 0 4px;
            text-align: left;
            font-weight: 600;
            box-sizing: border-box;
            display: block;
          }
          .table-wrap { padding: 0 8px 8px; }
          table { width: 100%; border-collapse: collapse; table-layout: fixed; font-size: 11px; color: #0b1f44; }
          th, td { border: 1px solid #c3cfdf; padding: 4px 6px; vertical-align: middle; text-align: center; word-break: break-word; }
          thead th {
            background: #f6ddd1;
            color: #0b1f44;
            font-weight: 800;
          }
          tbody td { background: #ffffff; }
          td:nth-child(2), td:nth-child(3), td:nth-child(5) { text-align: left; }
          .footer-note {
            padding: 0 10px 8px;
            font-size: 10px;
            color: #5f7492;
            text-align: right;
          }
        </style>
      </head>
      <body>
        <div class="wrapper">
          <div class="sheet">
            <div class="header">
              <div class="title-wrap">
                <h1 class="title">${escapeHtml(printSource.title)}</h1>
                <div class="subtitle">계약서 전달 확인용 문서</div>
              </div>
              <div class="meta">
                <div class="meta-row">
                  <span class="meta-label">전달 일자 :</span>
                    <span class="meta-value">${escapeHtml(printSource.deliveredDate)}</span>
                </div>
                <div class="meta-row">
                  <span class="meta-label">담당자 확인 :</span>
                    <span class="meta-sign-line">${escapeHtml(printSource.managerConfirm)}</span>
                </div>
                <div class="meta-row">
                  <span class="meta-label">전달자 확인 :</span>
                  <span class="meta-sign-line">${escapeHtml(printSource.senderConfirm)}</span>
                </div>
              </div>
            </div>
            <div class="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th style="width:6%">구분</th>
                    <th style="width:27%">회사명</th>
                    <th style="width:18%">부서명</th>
                    <th style="width:12%">ID</th>
                    <th style="width:37%">비고</th>
                  </tr>
                </thead>
                <tbody>${rowsHtml}</tbody>
              </table>
            </div>
            <div class="footer-note">인포Biz본부 계약서 전달 기록</div>
          </div>
        </div>
      </body>
      </html>
    `)
    popup.document.close()
    popup.onload = () => {
      popup.focus()
      popup.setTimeout(() => {
        popup.print()
      }, 250)
    }
  }

  function handleCollectionIntegratedPrint() {
    const integratedRows = Array.isArray(collection?.integrated) ? collection.integrated : []
    const longTermRows = Array.isArray(collection?.longTerm) ? collection.longTerm : []
    const currentYearNumber = Number(currentYear) || new Date().getFullYear()
    const reportDate = String(displayBaseDate || formatDateDashed(getUpcomingThursday()))
    const previousDate = shiftDashedDate(reportDate, -1)
    const fileDate = reportDate.replace(/[^\d]/g, "")
    const fileTitle = `계약서_회수현황_${fileDate || "report"}`
    const summaryBuckets = [
      { key: "26", label: "26년", match: (year: number) => year === 2026 },
      { key: "25", label: "25년", match: (year: number) => year === 2025 },
      { key: "24", label: "24년", match: (year: number) => year === 2024 },
      { key: "22", label: "22년", match: (year: number) => year === 2022 },
      { key: "legacy", label: "14년 이전", match: (year: number) => year > 0 && year <= 2014 },
    ]

    const summary = summaryBuckets.map((bucket) => {
      const sourceRows =
        bucket.key === "legacy"
          ? longTermRows.filter((row: any) => String(row?.status || "미정") === "미회수")
          : integratedRows.filter((row: any) => bucket.match(Number(row?.year)))
      const collected =
        bucket.key === "legacy"
          ? 0
          : sourceRows.filter((row: any) => String(row?.status || "미정") === "회수").length
      const uncollected = sourceRows.filter((row: any) => String(row?.status || "미정") === "미회수").length
      return {
        year: bucket.label,
        total: bucket.key === "legacy" ? uncollected : sourceRows.length,
        collected,
        uncollected,
      }
    })

    const summaryHtml = summary
      .map(
        (item) => `
          <tr>
            <td>${escapeHtml(item.year)}</td>
            <td>${formatNumber(item.total)}건</td>
            <td>${formatNumber(item.collected)}건</td>
            <td>${formatNumber(item.uncollected)}건</td>
          </tr>
        `,
      )
      .join("")

    const buildYearDetailTable = (year: number, compact = false) => {
        const yearRows = integratedRows
          .filter((row: any) => Number(row?.year) === year && String(row?.status || "미정") === "미회수")
          .sort((a: any, b: any) => {
            const monthDiff = parseContractMonthKey(a?.claimMonth) - parseContractMonthKey(b?.claimMonth)
            if (monthDiff !== 0) return monthDiff
            return String(a?.companyName || "").localeCompare(String(b?.companyName || ""), "ko")
          })
          .map((row: any, index: number) => ({
            no: index + 1,
            company: String(row?.companyName || ""),
            department: String(row?.departmentName || ""),
            id: String(row?.idCode || ""),
            industry: String(row?.industry || ""),
            billingMonth: String(row?.claimMonth || ""),
            status: String(row?.status || "미정"),
          }))

        const rowsHtml =
          yearRows.length > 0
            ? yearRows
                .map(
                  (row: any) => `
                    <tr>
                      <td>${formatNumber(row.no)}</td>
                      <td>${escapeHtml(row.company)}</td>
                      <td>${escapeHtml(row.department)}</td>
                      <td>${escapeHtml(row.id)}</td>
                      <td>${escapeHtml(row.industry)}</td>
                      <td>${escapeHtml(row.billingMonth)}</td>
                      <td>${escapeHtml(row.status)}</td>
                    </tr>
                  `,
                )
                .join("")
            : `
              <tr>
                <td colspan="7" class="empty-cell">${year}년 미회수 계약서가 없습니다.</td>
              </tr>
            `

        return `
          <div class="${compact ? "detail-year-mini" : "detail-section detail-year-block"}">
            <h2 class="${compact ? "mini-section-title" : "section-title"}">${year}년 미회수 계약서 목록</h2>
            <table class="detail-table ${compact ? "compact-table" : "semi-compact-table"}" aria-label="${year}년 미회수 계약서 목록">
              <thead>
                <tr>
                  <th style="width: 7%">NO</th>
                  <th style="width: 22%">회사명</th>
                  <th style="width: 18%">부서명</th>
                  <th style="width: 12%">ID</th>
                  <th style="width: 14%">업종</th>
                  <th style="width: 15%">청구일</th>
                  <th style="width: 12%">상태</th>
                </tr>
              </thead>
              <tbody>${rowsHtml}</tbody>
            </table>
          </div>
        `
      }

    const detailedSectionsHtml = [2026, 2025, 2024, 2022]
      .map((year) => buildYearDetailTable(year, false))
      .join("")

    const longTermUncollectedRows = longTermRows
      .filter((row: any) => String(row?.status || "미정") === "미회수")
      .sort((a: any, b: any) => {
        const yearDiff = Number(b?.year || 0) - Number(a?.year || 0)
        if (yearDiff !== 0) return yearDiff
        const monthDiff = parseContractMonthKey(a?.claimMonth) - parseContractMonthKey(b?.claimMonth)
        if (monthDiff !== 0) return monthDiff
        return String(a?.companyName || "").localeCompare(String(b?.companyName || ""), "ko")
      })
      .map((row: any, index: number) => ({
        no: index + 1,
        company: String(row?.companyName || ""),
        department: String(row?.departmentName || ""),
        id: String(row?.idCode || ""),
        industry: String(row?.industry || ""),
        billingMonth: String(row?.claimMonth || ""),
        collected: String(row?.status || "") === "회수" ? "회수" : "",
        uncollected: String(row?.status || "") === "회수" ? "" : "미회수",
        note: String(row?.note || row?.specialNote || ""),
        managerNote: String(row?.managerNote || row?.reviewNote || ""),
      }))

    const longTermRowsHtml =
      longTermUncollectedRows.length > 0
        ? longTermUncollectedRows
            .map(
              (row: any) => `
                <tr>
                  <td>${formatNumber(row.no)}</td>
                  <td>${escapeHtml(row.company)}</td>
                  <td>${escapeHtml(row.department)}</td>
                  <td>${escapeHtml(row.id)}</td>
                  <td>${escapeHtml(row.industry)}</td>
                  <td>${escapeHtml(row.billingMonth)}</td>
                  <td>${escapeHtml(row.collected)}</td>
                  <td>${escapeHtml(row.uncollected)}</td>
                  <td>${escapeHtml(row.note)}</td>
                  <td>${escapeHtml(row.managerNote)}</td>
                </tr>
              `,
            )
            .join("")
        : `
          <tr>
            <td colspan="10" class="empty-cell">14년도 이전 장기 미회수 계약서가 없습니다.</td>
          </tr>
        `

    const printHtml = `
      <!doctype html>
      <html lang="ko">
      <head>
        <meta charset="utf-8" />
        <title>${escapeHtml(fileTitle)}</title>
        <style>
          @page {
            size: A4 portrait;
            margin: 10mm 9mm 10mm;
          }
          html, body {
            margin: 0;
            padding: 0;
            background: #ffffff;
            color: #0f172a;
            font-family: "Malgun Gothic", "Apple SD Gothic Neo", "Noto Sans KR", sans-serif;
            -webkit-print-color-adjust: exact;
            print-color-adjust: exact;
          }
          body {
            padding: 0;
          }
          .sheet {
            width: 100%;
            box-sizing: border-box;
          }
          .page-one {
            min-height: 268mm;
            display: flex;
            flex-direction: column;
          }
          .header {
            display: flex;
            justify-content: space-between;
            align-items: flex-start;
            gap: 10px;
            margin-bottom: 5px;
          }
          .title-block {
            min-width: 0;
          }
          .title {
            margin: 0;
            font-size: 20px;
            line-height: 1.15;
            font-weight: 800;
            color: #0b1f44;
          }
          .meta {
            text-align: right;
            white-space: nowrap;
          }
          .meta .dept {
            font-size: 11px;
            font-weight: 700;
            color: #0b1f44;
          }
          .meta .date {
            margin-top: 2px;
            font-size: 10px;
            color: #475569;
            font-weight: 600;
          }
          .summary-section,
          .detail-section {
            margin-top: 5px;
          }
          .section-title {
            margin: 0 0 3px;
            font-size: 12px;
            font-weight: 800;
            color: #0b1f44;
          }
          .detail-year-block {
            margin-top: 5px;
          }
          .detail-year-mini {
            min-width: 0;
          }
          .mini-section-title {
            margin: 0 0 2px;
            font-size: 10px;
            font-weight: 800;
            color: #0b1f44;
          }
          .summary-table,
          .detail-table {
            width: 100%;
            border-collapse: collapse;
            table-layout: fixed;
            font-size: 8.6px;
          }
          .summary-table th,
          .summary-table td,
          .detail-table th,
          .detail-table td {
            border: 1px solid #cfd8e3;
            padding: 2px 2px;
            vertical-align: middle;
            text-align: center;
            word-break: keep-all;
            line-height: 1.12;
          }
          .summary-table th,
          .detail-table th {
            background: #eef4ff;
            color: #0b1f44;
            font-weight: 800;
          }
          .summary-table td:first-child,
          .detail-table td:nth-child(2),
          .detail-table td:nth-child(3),
          .detail-table td:nth-child(5) {
            text-align: left;
          }
          .semi-compact-table {
            font-size: 8.2px;
          }
          .semi-compact-table th,
          .semi-compact-table td {
            padding: 2px 2px;
          }
          .compact-table {
            font-size: 7.8px;
          }
          .compact-table th,
          .compact-table td {
            padding: 1.5px 1.5px;
          }
          .empty-cell {
            height: 24px;
            color: #64748b;
            text-align: center !important;
          }
          .footer-note {
            margin-top: 4px;
            text-align: right;
            font-size: 8px;
            color: #64748b;
          }
          .page-one .summary-section,
          .page-one .detail-section {
            margin-top: 7px;
          }
          .page-one .section-title {
            margin: 0 0 4px;
            font-size: 13px;
          }
          .page-one .summary-table,
          .page-one .detail-table {
            font-size: 9.2px;
          }
          .page-one .summary-table th,
          .page-one .summary-table td,
          .page-one .detail-table th,
          .page-one .detail-table td {
            padding: 3px 3px;
            line-height: 1.2;
          }
          .page-one .semi-compact-table {
            font-size: 9px;
          }
          .page-one .semi-compact-table th,
          .page-one .semi-compact-table td {
            padding: 3px 3px;
          }
          .page-one .footer-note {
            margin-top: auto;
            padding-top: 8px;
          }
          .page-break {
            break-before: page;
            page-break-before: always;
            margin-top: 0;
            padding-top: 0;
          }
        </style>
      </head>
      <body>
        <div class="sheet">
          <div class="page-one">
            <div class="header">
              <div class="title-block">
                <h1 class="title">주간 계약서 회수현황</h1>
              </div>
              <div class="meta">
                <div class="dept">인포Biz본부</div>
                <div class="date">${escapeHtml(formatDateDottedWithWeekday(reportDate))}</div>
              </div>
            </div>

            <div class="summary-section">
              <h2 class="section-title">연도별 회수 요약</h2>
              <table class="summary-table" aria-label="연도별 회수 요약">
                <thead>
                  <tr>
                    <th style="width: 25%">연도</th>
                    <th style="width: 25%">총건수</th>
                    <th style="width: 25%">회수</th>
                    <th style="width: 25%">미회수</th>
                  </tr>
                </thead>
                <tbody>${summaryHtml}</tbody>
              </table>
            </div>

            ${detailedSectionsHtml}

            <div class="footer-note">인포Biz본부 주간 계약서 회수 보고서</div>
          </div>

          <div class="detail-section page-break">
            <h2 class="section-title">장기미회수 계약서 현황 (${formatNumber(longTermUncollectedRows.length)}건)</h2>
            <table class="detail-table compact-table" aria-label="장기미회수 계약서 현황">
              <thead>
                <tr>
                  <th style="width: 6%">구분</th>
                  <th style="width: 15%">회사명</th>
                  <th style="width: 15%">부서명</th>
                  <th style="width: 10%">ID</th>
                  <th style="width: 10%">업종</th>
                  <th style="width: 10%">청구일</th>
                  <th style="width: 6%">회수</th>
                  <th style="width: 8%">미회수</th>
                  <th style="width: 10%">특이사항</th>
                  <th style="width: 10%">담당자 확인 후 특이사항</th>
                </tr>
              </thead>
              <tbody>${longTermRowsHtml}</tbody>
            </table>
          </div>
        </div>
        <script>
          window.addEventListener("load", function () {
            setTimeout(function () {
              window.focus();
              window.print();
            }, 250);
          });
        </script>
      </body>
      </html>
    `

    const blob = new Blob([printHtml], { type: "text/html;charset=utf-8" })
    const objectUrl = URL.createObjectURL(blob)
    const popup = window.open(objectUrl, "_blank", "noopener,noreferrer,width=960,height=1280")
    if (!popup) {
      URL.revokeObjectURL(objectUrl)
      return
    }

    const revoke = () => {
      try {
        URL.revokeObjectURL(objectUrl)
      } catch {}
    }

    popup.addEventListener("beforeunload", revoke, { once: true })
    popup.onload = () => {
      popup.focus()
      popup.setTimeout(() => {
        popup.print()
        popup.setTimeout(revoke, 1500)
      }, 300)
    }
  }


  function handleCollectionTabChange(nextTab: CollectionTabKey) {
    setCollectionTab(nextTab)
    if (nextTab === "long-term") {
      setCollectionYearFilter("all")
      setCollectionStatusFilter("미회수")
    } else if (nextTab === "delivery") {
      setCollectionStatusFilter("all")
    } else {
      setCollectionYearFilter(initialData?.annual?.activeYear || 2026)
      setCollectionStatusFilter("all")
    }
  }

  function persistTerminationData(nextData: any, options: { throwOnError?: boolean; registrationId?: string } = {}) {
    const savePromise = persist(nextData, { immediate: true, updatedViews: ["termination"], terminationRegistrationId: options.registrationId })
    if (!options.throwOnError) {
      void savePromise.catch(() => {
        // persist() already restores the previous state and alerts the user on immediate save failures.
      })
    }
    return savePromise
  }

  function toggleTerminationSelected(itemId: string) {
    if (!selectedSheet) return
    const { latestData, latestTermination, latestSheet } = getLatestTerminationContext()
    if (!latestSheet) return
    const selectedUpdatedAt = new Date().toISOString()
    const nextSheets = (latestTermination.sheets || []).map((sheet: any) =>
      sheet.id === latestSheet.id
        ? {
            ...sheet,
            items: (sheet.items || []).map((row: any) =>
              row.id === itemId ? { ...row, selected: !row.selected, selectedUpdatedAt } : row,
            ),
          }
        : sheet,
    )
    persistTerminationData({ ...latestData, termination: { ...latestTermination, currentSheetId: latestSheet.id, sheets: nextSheets } })
  }

  function handleConfirmSelectedTerminations() {
    const { latestData, latestTermination, latestSheet } = getLatestTerminationContext()
    if (!latestSheet) return
    const activeItems = latestSheet.items || []
    const selectedItems = activeItems
      .filter((row: any) => row.selected)
      .map((row: any) => {
        const mergedRow = mergeEditingTerminationRow(row)
        const manager = getTerminationManagerFallback(mergedRow)
        return manager ? { ...mergedRow, manager } : mergedRow
      })
    if (!selectedItems.length) return
    const reflectedDate = normalizeDate(getSeoulTodayKey())
    const selectedSet = new Set(selectedItems.map((row: any) => row.id))
    const nextSheets = (latestTermination.sheets || []).map((sheet: any) =>
      sheet.id === latestSheet.id
        ? {
            ...sheet,
            items: (sheet.items || []).filter((row: any) => !selectedSet.has(row.id)),
            confirmedItems: [
              ...selectedItems.map((row: any) => ({ ...row, selected: false, reflectedDate })),
              ...(sheet.confirmedItems || []),
            ],
          }
        : sheet,
    )
    persistTerminationData({ ...latestData, termination: { ...latestTermination, currentSheetId: latestSheet.id, sheets: nextSheets } })
    if (selectedItems.some((row: any) => row.id === editingTerminationId)) {
      setEditingTerminationId(null)
      setEditingTerminationDraft({})
    }
  }

  function restoreTerminationConfirmed(itemId: string) {
    const { latestData, latestTermination, latestSheet } = getLatestTerminationContext()
    if (!latestSheet) return
    const confirmedItems = latestSheet.confirmedItems || []
    const targetItem = confirmedItems.find((row: any) => row.id === itemId)
    if (!targetItem) return
    const nextSheets = (latestTermination.sheets || []).map((sheet: any) =>
      sheet.id === latestSheet.id
        ? {
            ...sheet,
            items: [{ ...targetItem, selected: false }, ...(sheet.items || [])],
            confirmedItems: (sheet.confirmedItems || []).filter((row: any) => row.id !== itemId),
          }
        : sheet,
    )
    persistTerminationData({ ...latestData, termination: { ...latestTermination, currentSheetId: latestSheet.id, sheets: nextSheets } })
  }

  async function handleDeleteConfirmedTerminationRow(rowId: string) {
    if (!selectedSheet) return
    if (!window.confirm("이 해지확정 건을 확정리스트에서 삭제할까요? 해지리스트로 복구하지 않고 확정리스트에서만 제거됩니다.")) return
    const { latestData, latestTermination, latestSheet } = getLatestTerminationContext()
    if (!latestSheet) return
    const deletedConfirmedItemIds = {
      ...(latestTermination.deletedConfirmedItemIds || {}),
      [rowId]: new Date().toISOString(),
    }
    const targetRow = (latestSheet.confirmedItems || []).find((row: any) => row.id === rowId)
    const targetKey = getTypeAnalysisTerminationCompareKey(targetRow)
    const deletedConfirmedItemKeys = {
      ...(latestTermination.deletedConfirmedItemKeys || {}),
      ...(targetKey ? { [targetKey]: deletedConfirmedItemIds[rowId] } : {}),
    }
    const nextSheets = (latestTermination.sheets || []).map((sheet: any) =>
      sheet.id === latestSheet.id
        ? {
            ...sheet,
            confirmedItems: (sheet.confirmedItems || [])
              .filter((row: any) => row.id !== rowId)
              .map((row: any, index: number) => ({ ...row, no: index + 1 })),
          }
        : sheet,
    )
    try {
      await persistTerminationData(
        {
          ...latestData,
          termination: {
            ...latestTermination,
            deletedConfirmedItemIds,
            deletedConfirmedItemKeys,
            currentSheetId: latestSheet.id,
            sheets: nextSheets,
          },
        },
        { throwOnError: true },
      )
      setSelectedConfirmedIds((prev) => prev.filter((id) => id !== rowId))
    } catch {
      // persist() already restores the previous state and alerts the user on immediate save failures.
    }
  }

  function updateTerminationDraft(field: string, value: string) {
    if (terminationCreateStatus === "saving") return
    if (terminationCreateStatus !== "idle") setTerminationCreateStatus("idle")
    const next = { ...terminationDraft, [field]: field === "customerId" ? String(value || "").trim().toUpperCase() : value }
    setTerminationDraft(next)
    if (currentUser?.id) {
      try { window.sessionStorage.setItem(`infobiz:termination-draft:${currentUser.id}`, JSON.stringify(next)) } catch {}
    }
  }

  function updateHoldDraft(field: string, value: string) {
    if (holdCreateStatus !== "idle") setHoldCreateStatus("idle")
    setHoldDraft((prev: any) => ({ ...prev, [field]: field === "customerId" ? String(value || "").trim().toUpperCase() : value }))
  }

  function resetTerminationDraft() {
    setTerminationDraft({
      receivedDate: toInputDate(getSeoulTodayKey()),
      manager: currentUser?.name || "",
      customerId: "",
      companyName: "",
      departmentName: "",
      reason: "계약만료",
      reasonDetail: "",
      terminationDate: "",
      penalty: "",
    })
  }

  function resetHoldDraft() {
    setHoldDraft({
      receivedDate: toInputDate(getSeoulTodayKey()),
      manager: currentUser?.name || "",
      customerId: "",
      companyName: "",
      departmentName: "",
      reason: "사용자퇴사",
      reasonDetail: "",
      startDate: "",
      endDate: "",
      note: "",
    })
  }

  async function handleTerminationCreate() {
    if (!selectedSheet || terminationCreateStatus === "saving") return
    if (!terminationDraft.terminationDate?.trim()) {
      window.alert("해지일은 필수입니다. 해지일을 입력해주세요.")
      return
    }
    if (!terminationDraft.customerId.trim() || !terminationDraft.companyName.trim()) {
      window.alert("고객번호와 고객사는 필수입니다.")
      return
    }
    const { latestSheet } = getLatestTerminationContext()
    if (!latestSheet) return
    setTerminationCreateStatus("saving")
    const fields = {
      no: "0",
      selected: false,
      receivedDate: normalizeDate(terminationDraft.receivedDate),
      manager: terminationDraft.manager.trim(),
      customerId: terminationDraft.customerId.trim().toUpperCase(),
      companyName: terminationDraft.companyName.trim(),
      departmentName: terminationDraft.departmentName.trim(),
      reason: terminationDraft.reason === "기타" && terminationDraft.reasonDetail.trim()
        ? `기타(${terminationDraft.reasonDetail.trim()})`
        : terminationDraft.reason,
      terminationDate: normalizeDate(terminationDraft.terminationDate),
      penalty: toNumber(terminationDraft.penalty),
    }
    try {
      const sheetId = String(latestSheet.id)
      const id = registrationRequestId("termination", { ...fields, sheetId })
      const saved = await sendRegistration({ action: "addTermination", sheetId, termination: { ...fields, id } }, id, "item")
      if (!saved) return
      clearRegistrationRequest("termination")
      const latest = pendingDataRef.current || data
      const state = latest.termination || termination
      const next = { ...latest, termination: { ...state, sheets: (state.sheets || []).map((sheet: any) =>
        String(sheet.id) !== sheetId || (sheet.items || []).some((item: any) => item.id === id) ? sheet : {
          ...sheet, items: [saved, ...(sheet.items || [])], weeklyTerminationCount: (Number(sheet.weeklyTerminationCount) || 0) + 1,
        }) } }
      setData(next)
      pendingDataRef.current = next
      if (currentUser?.id) {
        try { window.sessionStorage.removeItem(`infobiz:termination-draft:${currentUser.id}`) } catch {}
      }
      resetTerminationDraft()
      setTerminationQuery("")
      setTerminationReasonFilter("all")
      setTerminationDateFilter("all")
      setTerminationSort({ key: "receivedDate", dir: "desc" })
      flashRecentRow(setRecentTerminationId, id)
      setTerminationCreateStatus("success")
    } catch (error) {
      setTerminationCreateStatus("idle")
      window.alert(error instanceof Error ? error.message : "해지 등록 결과를 확인하지 못했습니다.")
    }
  }

  async function handleHoldCreate() {
    if (!selectedSheet) return
    if (!holdDraft.customerId.trim() || !holdDraft.companyName.trim()) {
      window.alert("고객번호와 고객사는 필수입니다.")
      return
    }
    const { latestData, latestTermination, latestSheet } = getLatestTerminationContext()
    if (!latestSheet) return
    if (hasDuplicateTerminationCustomerId(holdDraft.customerId, latestTermination)) {
      window.alert("중복된 ID가 존재합니다.")
      return
    }
    setHoldCreateStatus("saving")
    const nextItem = {
      id: `hold-${Date.now()}`,
      no: "0",
      receivedDate: normalizeDate(holdDraft.receivedDate),
      manager: holdDraft.manager.trim(),
      customerId: holdDraft.customerId.trim().toUpperCase(),
      companyName: holdDraft.companyName.trim(),
      departmentName: holdDraft.departmentName.trim(),
      reason: holdDraft.reason === "기타" && holdDraft.reasonDetail?.trim()
        ? `기타(${holdDraft.reasonDetail.trim()})`
        : holdDraft.reason,
      startDate: normalizeMonth(holdDraft.startDate),
      endDate: normalizeMonth(holdDraft.endDate),
      note: holdDraft.note?.trim() || "",
    }
    const nextSheets = (latestTermination.sheets || []).map((sheet: any) =>
      sheet.id === latestSheet.id
        ? {
            ...sheet,
            holdItems: [nextItem, ...(sheet.holdItems || [])],
            weeklyBillingHoldCount: (sheet.weeklyBillingHoldCount || 0) + 1,
          }
        : sheet,
    )
    try {
      await persistTerminationData(
        { ...latestData, termination: { ...latestTermination, currentSheetId: latestSheet.id, sheets: nextSheets } },
        { throwOnError: true },
      )
      resetHoldDraft()
      setHoldQuery("")
      setHoldReceivedDateFilter("all")
      setHoldEndDateFilter("all")
      setHoldSort({ key: "receivedDate", dir: "desc" })
      flashRecentRow(setRecentHoldId, nextItem.id)
      setHoldCreateStatus("success")
    } catch {
      setHoldCreateStatus("idle")
    }
  }

  function toggleTerminationSort(
    key:
      | "receivedDate"
      | "terminationDate"
      | "manager"
      | "customerId"
      | "companyName"
      | "departmentName"
      | "reason"
      | "penalty",
  ) {
    setTerminationSort((prev) =>
      prev.key === key
        ? { key, dir: prev.dir === "asc" ? "desc" : "asc" }
        : { key, dir: "desc" },
    )
  }

  function toggleConfirmedTerminationSort(key: "receivedDate" | "terminationDate" | "reflectedDate") {
    setConfirmedTerminationSort((prev) =>
      prev.key === key
        ? { key, dir: prev.dir === "asc" ? "desc" : "asc" }
        : { key, dir: "desc" },
    )
  }

  function toggleContractSort(key: ContractSortKey) {
    setContractSort((prev) =>
      prev.key === key
        ? { key, dir: prev.dir === "asc" ? "desc" : "asc" }
        : { key, dir: "desc" },
    )
  }

  function toggleWeeklySelectionSort(
    key:
      | "includedInWeekly"
      | "no"
      | "companyName"
      | "departmentName"
      | "idCode"
      | "industry"
      | "contractMonth"
      | "recommender"
      | "documentStatus"
      | "replacementType",
  ) {
    setWeeklySelectionSort((prev) =>
      prev.key === key
        ? { key, dir: prev.dir === "asc" ? "desc" : "asc" }
        : { key, dir: "desc" },
    )
  }

  function toggleHoldSort(key: "receivedDate" | "startDate" | "endDate") {
    setHoldSort((prev) =>
      prev.key === key
        ? { key, dir: prev.dir === "asc" ? "desc" : "asc" }
        : { key, dir: "desc" },
    )
  }

  function toggleSelectAllConfirmed(checked: boolean) {
    if (checked) {
      setSelectedConfirmedIds(confirmedTerminationItems.map((row: any) => row.id))
      return
    }
    setSelectedConfirmedIds([])
  }

  function toggleSelectAllHoldItems(checked: boolean) {
    if (checked) {
      setSelectedHoldIds(filteredHoldItems.map((row: any) => row.id))
      return
    }
    setSelectedHoldIds([])
  }

  function toggleSelectAllReleased(checked: boolean) {
    if (checked) {
      setSelectedReleasedIds(releasedHoldItems.map((row: any) => row.id))
      return
    }
    setSelectedReleasedIds([])
  }

  function handleBulkRestoreConfirmed() {
    const { latestData, latestTermination, latestSheet } = getLatestTerminationContext()
    if (!latestSheet || selectedConfirmedIds.length === 0) return
    const confirmedItems = latestSheet.confirmedItems || []
    const restoreTargets = confirmedItems.filter((row: any) => selectedConfirmedIds.includes(row.id))
    if (!restoreTargets.length) return
    const selectedSet = new Set(selectedConfirmedIds)
    const nextSheets = (latestTermination.sheets || []).map((sheet: any) =>
      sheet.id === latestSheet.id
        ? {
            ...sheet,
            items: [...restoreTargets.map((row: any) => ({ ...row, selected: false })), ...(sheet.items || [])],
            confirmedItems: (sheet.confirmedItems || []).filter((row: any) => !selectedSet.has(row.id)),
          }
        : sheet,
    )
    persistTerminationData({ ...latestData, termination: { ...latestTermination, currentSheetId: latestSheet.id, sheets: nextSheets } })
    setSelectedConfirmedIds([])
  }

  async function handleBulkDeleteConfirmed() {
    const { latestData, latestTermination, latestSheet } = getLatestTerminationContext()
    if (!latestSheet || selectedConfirmedIds.length === 0) return
    if (!window.confirm(`선택한 해지확정 ${selectedConfirmedIds.length}건을 확정리스트에서 삭제할까요? 해지리스트로 복구하지 않고 확정리스트에서만 제거됩니다.`)) return
    const selectedSet = new Set(selectedConfirmedIds)
    const deletedAt = new Date().toISOString()
    const deletedConfirmedItemIds = {
      ...(latestTermination.deletedConfirmedItemIds || {}),
      ...selectedConfirmedIds.reduce((acc: Record<string, string>, id) => {
        acc[id] = deletedAt
        return acc
      }, {}),
    }
    const deletedConfirmedItemKeys = {
      ...(latestTermination.deletedConfirmedItemKeys || {}),
      ...(latestSheet.confirmedItems || []).reduce((acc: Record<string, string>, row: any) => {
        if (!selectedSet.has(row.id)) return acc
        const key = getTypeAnalysisTerminationCompareKey(row)
        if (key) acc[key] = deletedAt
        return acc
      }, {}),
    }
    const nextSheets = (latestTermination.sheets || []).map((sheet: any) =>
      sheet.id === latestSheet.id
        ? {
            ...sheet,
            confirmedItems: (sheet.confirmedItems || [])
              .filter((row: any) => !selectedSet.has(row.id))
              .map((row: any, index: number) => ({ ...row, no: index + 1 })),
          }
        : sheet,
    )
    try {
      await persistTerminationData(
        {
          ...latestData,
          termination: {
            ...latestTermination,
            deletedConfirmedItemIds,
            deletedConfirmedItemKeys,
            currentSheetId: latestSheet.id,
            sheets: nextSheets,
          },
        },
        { throwOnError: true },
      )
      setSelectedConfirmedIds([])
    } catch {
      // persist() already restores the previous state and alerts the user on immediate save failures.
    }
  }

  function handleBulkRestoreReleased() {
    const { latestData, latestTermination, latestSheet } = getLatestTerminationContext()
    if (!latestSheet || selectedReleasedIds.length === 0) return
    const releasedItems = latestSheet.releasedHoldItems || []
    const restoreTargets = releasedItems.filter((row: any) => selectedReleasedIds.includes(row.id))
    if (!restoreTargets.length) return
    const selectedSet = new Set(selectedReleasedIds)
    const nextSheets = (latestTermination.sheets || []).map((sheet: any) =>
      sheet.id === latestSheet.id
        ? {
            ...sheet,
            holdItems: [...restoreTargets, ...(sheet.holdItems || [])],
            releasedHoldItems: (sheet.releasedHoldItems || []).filter((row: any) => !selectedSet.has(row.id)),
          }
        : sheet,
    )
    persistTerminationData({ ...latestData, termination: { ...latestTermination, currentSheetId: latestSheet.id, sheets: nextSheets } })
    setSelectedReleasedIds([])
  }

  function startTerminationEdit(row: any) {
    setEditingTerminationId(row.id)
    setEditingTerminationDraft({
      receivedDate: toInputDate(row.receivedDate),
      manager: row.manager || "",
      customerId: row.customerId || "",
      companyName: row.companyName || "",
      departmentName: row.departmentName || "",
      reason: row.reason === "기타" || String(row.reason || "").startsWith("기타(") ? "기타" : row.reason || "계약만료",
      reasonDetail: String(row.reason || "").startsWith("기타(") ? String(row.reason).replace(/^기타\((.*)\)$/, "$1") : "",
      terminationDate: toInputDate(row.terminationDate),
      penalty: row.penalty ? String(row.penalty) : "",
    })
  }

  function updateEditingTerminationDraft(field: string, value: string) {
    setEditingTerminationDraft((prev: any) => ({ ...prev, [field]: field === "customerId" ? String(value || "").trim().toUpperCase() : value }))
  }

  function mergeEditingTerminationRow(row: any) {
    if (editingTerminationId !== row?.id) return row
    return {
      ...row,
      receivedDate: normalizeDate(editingTerminationDraft.receivedDate),
      manager: editingTerminationDraft.manager?.trim() || "",
      customerId: editingTerminationDraft.customerId?.trim().toUpperCase() || "",
      companyName: editingTerminationDraft.companyName?.trim() || "",
      departmentName: editingTerminationDraft.departmentName?.trim() || "",
      reason:
        editingTerminationDraft.reason === "기타" && editingTerminationDraft.reasonDetail?.trim()
          ? `기타(${editingTerminationDraft.reasonDetail.trim()})`
          : editingTerminationDraft.reason,
      terminationDate: normalizeDate(editingTerminationDraft.terminationDate),
      penalty: toNumber(editingTerminationDraft.penalty),
    }
  }

  async function handleTerminationUpdate(rowId: string) {
    const { latestData, latestTermination, latestSheet } = getLatestTerminationContext()
    if (!latestSheet) return
    const nextSheets = (latestTermination.sheets || []).map((sheet: any) =>
      sheet.id === latestSheet.id
        ? {
            ...sheet,
            items: (sheet.items || []).map((row: any) =>
              row.id === rowId
                ? {
                    ...row,
                    receivedDate: normalizeDate(editingTerminationDraft.receivedDate),
                    manager: editingTerminationDraft.manager?.trim() || "",
                    customerId: editingTerminationDraft.customerId?.trim().toUpperCase() || "",
                    companyName: editingTerminationDraft.companyName?.trim() || "",
                    departmentName: editingTerminationDraft.departmentName?.trim() || "",
                    reason:
                      editingTerminationDraft.reason === "기타" && editingTerminationDraft.reasonDetail?.trim()
                        ? `기타(${editingTerminationDraft.reasonDetail.trim()})`
                        : editingTerminationDraft.reason,
                    terminationDate: normalizeDate(editingTerminationDraft.terminationDate),
                    penalty: toNumber(editingTerminationDraft.penalty),
                  }
                : row,
            ),
          }
        : sheet,
    )
    try {
      await persistTerminationData(
        { ...latestData, termination: { ...latestTermination, currentSheetId: latestSheet.id, sheets: nextSheets } },
        { throwOnError: true },
      )
      setEditingTerminationId(null)
      setEditingTerminationDraft({})
    } catch {
      // persist() already restores the previous state and alerts the user on immediate save failures.
    }
  }

  async function handleDeleteTerminationRow(rowId: string) {
    if (!selectedSheet) return
    if (!window.confirm("이 해지 건을 삭제할까요?")) return
    const { latestData, latestTermination, latestSheet } = getLatestTerminationContext()
    if (!latestSheet) return
    const deletedItemIds = {
      ...(latestTermination.deletedItemIds || {}),
      [rowId]: new Date().toISOString(),
    }
    const nextSheets = (latestTermination.sheets || []).map((sheet: any) =>
      sheet.id === latestSheet.id
        ? {
            ...sheet,
            items: (sheet.items || []).filter((row: any) => row.id !== rowId),
            weeklyTerminationCount: Math.max(0, (sheet.weeklyTerminationCount || 0) - 1),
          }
        : sheet,
    )
    try {
      await persistTerminationData(
        {
          ...latestData,
          termination: { ...latestTermination, deletedItemIds, currentSheetId: latestSheet.id, sheets: nextSheets },
        },
        { throwOnError: true },
      )
      if (editingTerminationId === rowId) {
        setEditingTerminationId(null)
        setEditingTerminationDraft({})
      }
    } catch {
      // persist() already restores the previous state and alerts the user on immediate save failures.
    }
  }

  function startHoldEdit(row: any) {
    const reasonText = String(row.reason || "")
    const parsedReasonDetail = reasonText.startsWith("기타(")
      ? reasonText.replace(/^기타\((.*)\)$/, "$1")
      : ""
    setEditingHoldId(row.id)
    setEditingHoldDraft({
      receivedDate: toInputDate(row.receivedDate),
      manager: row.manager || "",
      customerId: row.customerId || "",
      companyName: row.companyName || "",
      departmentName: row.departmentName || "",
      reason: reasonText.startsWith("기타(") ? "기타" : (row.reason || "사용자퇴사"),
      reasonDetail: parsedReasonDetail,
      startDate: toInputMonth(row.startDate),
      endDate: toInputMonth(row.endDate),
      note: row.note || "",
    })
  }

  function updateEditingHoldDraft(field: string, value: string) {
    setEditingHoldDraft((prev: any) => ({ ...prev, [field]: field === "customerId" ? String(value || "").trim().toUpperCase() : value }))
  }

  function mergeEditingHoldRow(row: any) {
    if (editingHoldId !== row?.id) return row
    return {
      ...row,
      receivedDate: normalizeDate(editingHoldDraft.receivedDate),
      manager: editingHoldDraft.manager?.trim() || "",
      customerId: editingHoldDraft.customerId?.trim().toUpperCase() || "",
      companyName: editingHoldDraft.companyName?.trim() || "",
      departmentName: editingHoldDraft.departmentName?.trim() || "",
      reason: editingHoldDraft.reason === "기타" && editingHoldDraft.reasonDetail?.trim()
        ? `기타(${editingHoldDraft.reasonDetail.trim()})`
        : editingHoldDraft.reason,
      startDate: normalizeMonth(editingHoldDraft.startDate),
      endDate: normalizeMonth(editingHoldDraft.endDate),
      note: editingHoldDraft.note?.trim() || "",
    }
  }

  function getLatestTerminationContext() {
    const latestData = pendingDataRef.current || data
    const latestTermination = latestData?.termination || termination
    const latestSheet = (latestTermination.sheets || []).find((sheet: any) => sheet.id === selectedSheet?.id) || selectedSheet
    return { latestData, latestTermination, latestSheet }
  }

  async function handleHoldUpdate(rowId: string) {
    const { latestData, latestTermination, latestSheet } = getLatestTerminationContext()
    if (!latestSheet) return
    const nextSheets = (latestTermination.sheets || []).map((sheet: any) =>
      sheet.id === latestSheet.id
        ? {
            ...sheet,
            holdItems: (sheet.holdItems || []).map((row: any) =>
              row.id === rowId
                ? {
                    ...row,
                    receivedDate: normalizeDate(editingHoldDraft.receivedDate),
                    manager: editingHoldDraft.manager?.trim() || "",
                    customerId: editingHoldDraft.customerId?.trim().toUpperCase() || "",
                    companyName: editingHoldDraft.companyName?.trim() || "",
                    departmentName: editingHoldDraft.departmentName?.trim() || "",
                    reason: editingHoldDraft.reason === "기타" && editingHoldDraft.reasonDetail?.trim()
                      ? `기타(${editingHoldDraft.reasonDetail.trim()})`
                      : editingHoldDraft.reason,
                    startDate: normalizeMonth(editingHoldDraft.startDate),
                    endDate: normalizeMonth(editingHoldDraft.endDate),
                    note: editingHoldDraft.note?.trim() || "",
                  }
                : row,
            ),
          }
        : sheet,
    )
    try {
      await persistTerminationData(
        { ...latestData, termination: { ...latestTermination, currentSheetId: latestSheet.id, sheets: nextSheets } },
        { throwOnError: true },
      )
      setEditingHoldId(null)
      setEditingHoldDraft({})
    } catch {
      // persist() already restores the previous state and alerts the user on immediate save failures.
    }
  }

  async function handleDeleteHoldRow(rowId: string) {
    if (!selectedSheet) return
    if (!window.confirm("이 청구보류 건을 삭제할까요?")) return
    const { latestData, latestTermination, latestSheet } = getLatestTerminationContext()
    if (!latestSheet) return
    const deletedHoldIds = {
      ...(latestTermination.deletedHoldIds || {}),
      [rowId]: new Date().toISOString(),
    }
    const nextSheets = (latestTermination.sheets || []).map((sheet: any) =>
      sheet.id === latestSheet.id
        ? {
            ...sheet,
            holdItems: (sheet.holdItems || []).filter((row: any) => row.id !== rowId),
            weeklyBillingHoldCount: Math.max(0, (sheet.weeklyBillingHoldCount || 0) - 1),
          }
        : sheet,
    )
    try {
      await persistTerminationData(
        {
          ...latestData,
          termination: { ...latestTermination, deletedHoldIds, currentSheetId: latestSheet.id, sheets: nextSheets },
        },
        { throwOnError: true },
      )
      if (editingHoldId === rowId) {
        setEditingHoldId(null)
        setEditingHoldDraft({})
      }
    } catch {
      // persist() already restores the previous state and alerts the user on immediate save failures.
    }
  }

  function handleReleaseHoldRow(rowId: string) {
    const { latestData, latestTermination, latestSheet } = getLatestTerminationContext()
    if (!latestSheet) return
    const row = mergeEditingHoldRow((latestSheet.holdItems || []).find((item: any) => item.id === rowId))
    if (!row) return
    const nextSheets = (latestTermination.sheets || []).map((sheet: any) =>
      sheet.id === latestSheet.id
        ? {
            ...sheet,
            holdItems: (sheet.holdItems || []).filter((item: any) => item.id !== rowId),
            releasedHoldItems: [
              { ...row, reflectedDate: normalizeDate(getSeoulTodayKey()) },
              ...(sheet.releasedHoldItems || []),
            ],
          }
        : sheet,
    )
    persistTerminationData({ ...latestData, termination: { ...latestTermination, currentSheetId: latestSheet.id, sheets: nextSheets } })
    if (editingHoldId === rowId) {
      setEditingHoldId(null)
      setEditingHoldDraft({})
    }
  }

  function handleReleaseSelectedHoldRows() {
    const { latestData, latestTermination, latestSheet } = getLatestTerminationContext()
    if (!latestSheet || selectedHoldIds.length === 0) return
    const selectedSet = new Set(selectedHoldIds)
    const releaseTargets = (latestSheet.holdItems || [])
      .filter((item: any) => selectedSet.has(item.id))
      .map((item: any) => mergeEditingHoldRow(item))
    if (!releaseTargets.length) return
    const reflectedDate = normalizeDate(getSeoulTodayKey())
    const nextSheets = (latestTermination.sheets || []).map((sheet: any) =>
      sheet.id === latestSheet.id
        ? {
            ...sheet,
            holdItems: (sheet.holdItems || []).filter((item: any) => !selectedSet.has(item.id)),
            releasedHoldItems: [
              ...releaseTargets.map((row: any) => ({ ...row, reflectedDate })),
              ...(sheet.releasedHoldItems || []),
            ],
          }
        : sheet,
    )
    persistTerminationData({ ...latestData, termination: { ...latestTermination, currentSheetId: latestSheet.id, sheets: nextSheets } })
    if (editingHoldId && selectedSet.has(editingHoldId)) {
      setEditingHoldId(null)
      setEditingHoldDraft({})
    }
    setSelectedHoldIds([])
  }

  function restoreReleasedHoldRow(rowId: string) {
    const { latestData, latestTermination, latestSheet } = getLatestTerminationContext()
    if (!latestSheet) return
    const row = (latestSheet.releasedHoldItems || []).find((item: any) => item.id === rowId)
    if (!row) return
    const nextSheets = (latestTermination.sheets || []).map((sheet: any) =>
      sheet.id === latestSheet.id
        ? {
            ...sheet,
            holdItems: [{ ...row }, ...(sheet.holdItems || [])],
            releasedHoldItems: (sheet.releasedHoldItems || []).filter((item: any) => item.id !== rowId),
          }
        : sheet,
    )
    persistTerminationData({ ...latestData, termination: { ...latestTermination, currentSheetId: latestSheet.id, sheets: nextSheets } })
  }

  function handleMoveHoldToTermination(rowId: string) {
    const { latestData, latestTermination, latestSheet } = getLatestTerminationContext()
    if (!latestSheet) return
    const row = mergeEditingHoldRow((latestSheet.holdItems || []).find((item: any) => item.id === rowId))
    if (!row) return
    const movedItem = {
      id: `term-${Date.now()}`,
      no: "0",
      selected: false,
      receivedDate: row.receivedDate,
      manager: row.manager,
      customerId: row.customerId,
      companyName: row.companyName,
      departmentName: row.departmentName,
      reason: row.reason,
      terminationDate: row.endDate || "",
      penalty: 0,
    }
    const nextSheets = (latestTermination.sheets || []).map((sheet: any) =>
      sheet.id === latestSheet.id
        ? {
            ...sheet,
            items: [movedItem, ...(sheet.items || [])],
            holdItems: (sheet.holdItems || []).filter((item: any) => item.id !== rowId),
            weeklyTerminationCount: (sheet.weeklyTerminationCount || 0) + 1,
            weeklyBillingHoldCount: Math.max(0, (sheet.weeklyBillingHoldCount || 0) - 1),
          }
        : sheet,
    )
    persistTerminationData({ ...latestData, termination: { ...latestTermination, currentSheetId: latestSheet.id, sheets: nextSheets } })
    if (editingHoldId === rowId) {
      setEditingHoldId(null)
      setEditingHoldDraft({})
    }
  }

  function renderSortLabel(
    label: string,
    active: boolean,
    dir: "asc" | "desc",
    onClick: () => void,
  ) {
    return (
      <button
        type="button"
        onClick={onClick}
        className={`inline-flex items-center gap-1 text-[13px] font-semibold ${active ? "text-blue-700" : "text-slate-600 hover:text-slate-900"}`}
      >
        <span>{label}</span>
        <span className="text-[11px]">{active ? (dir === "asc" ? "ASC" : "DESC") : "↕"}</span>
      </button>
    )
  }

  const receivedDatePickerOnlyProps = {
    onKeyDown: (event: React.KeyboardEvent<HTMLInputElement>) => {
      if (event.key === "Tab" || event.key === "Escape") return
      event.preventDefault()
    },
    onPaste: (event: React.ClipboardEvent<HTMLInputElement>) => event.preventDefault(),
    onDrop: (event: React.DragEvent<HTMLInputElement>) => event.preventDefault(),
    onClick: (event: React.MouseEvent<HTMLInputElement>) => {
      try {
        ;(event.currentTarget as HTMLInputElement & { showPicker?: () => void }).showPicker?.()
      } catch {}
    },
  }

  function formatManualSaveTime(date = new Date()) {
    return date.toLocaleTimeString("ko-KR", {
      timeZone: "Asia/Seoul",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    })
  }

  function handleManualInputKeyDownCapture(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "Enter") return
    if ((event.nativeEvent as KeyboardEvent).isComposing) return
    const target = event.target
    if (!(target instanceof HTMLInputElement)) return
    event.preventDefault()
    target.blur()
  }

  function handleManualUpdate() {
    captureManualScrollPosition()
    if (typeof document !== "undefined" && document.activeElement instanceof HTMLInputElement) {
      document.activeElement.blur()
    }
    if (typeof window !== "undefined") {
      if (manualSaveTimerRef.current) window.clearTimeout(manualSaveTimerRef.current)
      manualSaveTimerRef.current = window.setTimeout(() => {
        manualSaveTimerRef.current = null
        runManualUpdate()
      }, 0)
      return
    }
    runManualUpdate()
  }

  function runManualUpdate(queued?: { id: number; draft: any }) {
    const draftRaw = queued?.draft || manualPreviewDraftRef.current || manualDraftRef.current || manualDraft
    if (manualSaveInFlightRef.current) {
      manualQueuedSaveRef.current = { id: manualSaveRequestIdRef.current, draft: draftRaw }
      return
    }
    const saveRequestId = queued?.id ?? ++manualSaveRequestIdRef.current
    manualSaveInFlightRef.current = true
    setManualSaveStatus({
      phase: "saving",
      message: "수동입력 값을 저장하고 있습니다...",
    })
    startTransition(async () => {
      try {
        const latestSliceResponse = await fetchNoStoreWithTimeout("/api/dashboard?slice=weeklyReport").catch(() => null)
        if (latestSliceResponse?.status === 401) logoutExpiredSession()
        if (!latestSliceResponse?.ok) {
          throw new Error("최신 서버 저장본을 확인하지 못했습니다. 새로고침 후 다시 저장해주세요.")
        }
        const latestSlice = await latestSliceResponse.json().catch(() => null)
        const latestData = pendingDataRef.current || latestDataRef.current
        if (!latestSlice?.weeklyReport) {
          throw new Error("최신 수동입력 저장본을 불러오지 못했습니다. 새로고침 후 다시 저장해주세요.")
        }
        const latestWeeklyReport = latestSlice.weeklyReport
        const latestPaidOptionSourceColumns =
          latestSlice?.paidOptionSourceColumns ||
          latestData?.paidOptionSourceColumns ||
          paidOptionSourceColumns ||
          []
        const serverDraft = buildManualDraftFromWeekly(latestWeeklyReport, latestData.contracts || [], latestPaidOptionSourceColumns)
        const baseDraft = manualBaseDraftRef.current || serverDraft
        const draft = mergeManualDraftForSave(serverDraft, baseDraft, draftRaw)
        const normalizedRevenueRows = buildRevenueRowsWithComputedTotal(draft.revenueRows || [])
        const draftSummary = applyWeeklyAutoSummary(draft.manualSummary || {})
        const draftRevenueDisplay = buildRevenueDisplaySet({
          reportingYear: Number(currentYear),
          revenueHeaderText: draft.revenueHeaderText,
          subtitleOne: draft.subtitleOne,
          subtitleTwo: draft.subtitleTwo,
          revenueUnitPrice: draft.revenueUnitPrice,
          additionalContractCount: draft.additionalContractCount,
          additionalSales: draft.additionalSales || [],
          manualSummary: draftSummary,
          revenueRows: normalizedRevenueRows,
          fallbackSelectedCount: weeklyNetAutoCount,
        })
        const normalizedTerminationOverviewRows = buildTerminationOverviewRowsWithComputedTotals(draft.terminationOverviewRows || [])
        const normalizedGoalRows = buildGoalRows(draft.goalRows || [])
        const normalizedAdditionalSales = normalizeAdditionalSalesRows(cloneData(draft.additionalSales || []))
        const nextManualDraft = {
          ...draft,
          revenueHeaderText: draftRevenueDisplay.header,
          revenueUnitPrice: String(toNumber(draft.revenueUnitPrice)),
          additionalContractCount: String(toNumber(draft.additionalContractCount) || 0),
          manualLastSavedAt: new Date().toISOString(),
          subtitleOne: draftRevenueDisplay.subtitleOne,
          subtitleTwo: draftRevenueDisplay.subtitleTwo,
          manualSummary: draftSummary,
          revenueRows: cloneData(normalizedRevenueRows),
          goalRows: cloneData(normalizedGoalRows),
          terminationOverviewRows: cloneData(normalizedTerminationOverviewRows),
          additionalSales: cloneData(normalizedAdditionalSales),
        }
        const manualSavedAt = nextManualDraft.manualLastSavedAt
        const nextWeekly = {
          ...latestWeeklyReport,
          // Persist the exact values currently shown in the manual input view so
          // weekly report behaves like an Excel cell reference. The save first
          // merges against the latest server copy so stale tabs cannot roll back
          // unrelated manual-input cells.
          revenueHeaderText: draftRevenueDisplay.header,
          revenueUnitPrice: toNumber(draft.revenueUnitPrice),
          additionalContractCount: toNumber(draft.additionalContractCount),
          manualLastSavedAt: manualSavedAt,
          manualLastSavedBy: currentUser?.name || "",
          manualSaveVersion: `${manualSavedAt}-${crypto.randomUUID()}`,
          subtitleOne: draftRevenueDisplay.subtitleOne,
          subtitleTwo: draftRevenueDisplay.subtitleTwo,
          revenueNoteText: draft.revenueNoteText,
          manualSummary: draftSummary,
          revenueRows: cloneData(normalizedRevenueRows),
          goalRows: cloneData(normalizedGoalRows),
          industryStats: cloneData(draft.industryStats || []),
          paidOptionInfoColumns: cloneData(draft.paidOptionInfoColumns || []),
          terminationOverviewRows: cloneData(normalizedTerminationOverviewRows),
          weeklyIndustryOverviewRows: cloneData(draft.weeklyIndustryOverviewRows || []),
          additionalSales: cloneData(normalizedAdditionalSales),
          manualSaveHistory: [
            buildManualSaveSnapshot(latestWeeklyReport, currentUser),
            ...(Array.isArray(latestWeeklyReport?.manualSaveHistory) ? latestWeeklyReport.manualSaveHistory : []),
          ].slice(0, 10),
        }
        const paidOptionSourceChanged = manualValueChanged(baseDraft?.paidOptionInfoColumns, draftRaw?.paidOptionInfoColumns)
        const compactPaidOptionSourceColumns = paidOptionSourceChanged
          ? buildManualPaidOptionSummaryColumns(nextWeekly.paidOptionInfoColumns || [])
          : []
        const nextPaidOptionSourceColumns = paidOptionSourceChanged
          ? cloneData(compactPaidOptionSourceColumns)
          : cloneData(latestPaidOptionSourceColumns || latestData?.paidOptionSourceColumns || [])
        const manualWeeklySavePatch = buildManualWeeklySavePatch(nextWeekly, paidOptionSourceChanged)
        const savePayload = await queueManualInputUpdate(JSON.stringify({
          baseVersion: String(latestWeeklyReport.manualSaveVersion || latestWeeklyReport.manualLastSavedAt || ""),
          weeklyReport: manualWeeklySavePatch,
          ...(paidOptionSourceChanged ? { paidOptionSourceColumns: compactPaidOptionSourceColumns } : {}),
        }))
        let verifyPayload = savePayload?.data || null
        if (!verifyPayload?.weeklyReport) {
          const verifyResponse = await fetchNoStoreWithTimeout(`/api/dashboard?slice=weeklyReport&verify=${Date.now()}`).catch(() => null)
          if (!verifyResponse?.ok) {
            throw new Error("저장 확인 응답이 지연되었습니다. 잠시 후 다시 저장해주세요.")
          }
          verifyPayload = verifyResponse?.ok ? await verifyResponse.json().catch(() => null) : null
        }
        if (!manualPersistMatches(nextWeekly, verifyPayload?.weeklyReport)) {
          throw new Error("저장 확인값이 일치하지 않습니다. 다시 저장해주세요.")
        }
        const current = pendingDataRef.current || latestDataRef.current
        const nextLocalData = {
          ...current,
          paidOptionSourceColumns: nextPaidOptionSourceColumns,
          weeklyReport: nextWeekly,
          ui: {
            ...current.ui,
            menuUpdatedAt: { ...current.ui?.menuUpdatedAt, "manual-input": manualSavedAt, "weekly-report": manualSavedAt },
          },
        }
        pendingDataRef.current = nextLocalData
        setData(nextLocalData)
        // A newer local draft is based on the submitted form, not the server's
        // merged values. Keep those unrelated server edits out of the next diff.
        manualBaseDraftRef.current = cloneData(manualSaveRequestIdRef.current === saveRequestId ? nextManualDraft : draftRaw)
        if (manualSaveRequestIdRef.current === saveRequestId) {
          manualDraftRef.current = nextManualDraft
          setManualDraft(nextManualDraft)
          manualPreviewDraftRef.current = nextManualDraft
          setManualPreviewDraft(nextManualDraft)
          clearDirtyViews(["manual-input", "weekly-report"])
          scheduleManualPreviewClear(saveRequestId, nextManualDraft)
          setManualSaveStatus({
            phase: "success",
            message: `${formatManualSaveTime()} 저장 완료`,
          })
        } else {
          setManualSaveStatus({ phase: "dirty", message: "저장 후 추가 입력이 있습니다. 다시 저장해주세요." })
        }
      } catch (error) {
        manualQueuedSaveRef.current = null
        if (manualSaveRequestIdRef.current === saveRequestId) {
          markViewsDirty(["manual-input"])
          const message = error instanceof Error && error.message
            ? error.message
            : "저장 확인에 실패했습니다. 다시 저장해주세요."
          setManualSaveStatus({
            phase: "error",
            message,
          })
        } else {
          setManualSaveStatus({ phase: "error", message: "이전 저장을 확인하지 못했습니다. 새 입력을 유지했습니다. 다시 저장해주세요." })
        }
      } finally {
        manualSaveInFlightRef.current = false
        const resave = manualQueuedSaveRef.current
        manualQueuedSaveRef.current = null
        if (manualSaveRequestIdRef.current === saveRequestId) restoreManualScrollPosition()
        else if (resave && resave.id !== saveRequestId) runManualUpdate(resave)
      }
    })
  }

  async function handleSaveCurrentView() {
    if (view === "manual-input") {
      handleManualUpdate()
      return
    }
    if (isSavingDashboard) return
    setIsSavingDashboard(true)
    try {
      await commitDashboardData(pendingDataRef.current || data, [view])
    } catch {
      window.alert("저장에 실패했습니다. 잠시 후 다시 시도해주세요.")
    } finally {
      setIsSavingDashboard(false)
    }
  }

  function handleTypeAnalysisImportWeekly() {
    const review = buildTypeAnalysisWeeklyReview(includedContracts, typeAnalysisWeeklyTerminationRows)
    if (!review.newRows.length && !review.terminationRows.length) {
      window.alert("주간 반영 리스트에 체크된 신규/대체 계약이나 해지 진행사항에 체크된 해지 건이 없습니다.")
      return
    }
    setTypeAnalysisImportReview(review)
  }

  function updateTypeAnalysisReviewNewRow(tempId: string, patch: Record<string, any>) {
    setTypeAnalysisImportReview((prev: any) => {
      if (!prev) return prev
      return {
        ...prev,
        newRows: (prev.newRows || []).map((row: any) => (row.tempId === tempId ? { ...row, ...patch } : row)),
      }
    })
  }

  function updateTypeAnalysisReviewTerminationRow(tempId: string, patch: Record<string, any>) {
    setTypeAnalysisImportReview((prev: any) => {
      if (!prev) return prev
      return {
        ...prev,
        terminationRows: (prev.terminationRows || []).map((row: any) => (row.tempId === tempId ? { ...row, ...patch } : row)),
      }
    })
  }

  function confirmTypeAnalysisImportWeekly() {
    if (!typeAnalysisImportReview) return
    const latestData = pendingDataRef.current || data
    const totalContractsOverride = latestData?.weeklyReport?.manualSummary?.totalContracts
    const latestConfirmedItems =
      (latestData?.termination?.sheets || []).find((sheet: any) => sheet.id === latestData?.termination?.currentSheetId)?.confirmedItems ||
      latestData?.termination?.sheets?.[0]?.confirmedItems ||
      []
    const baseTypeAnalysis = normalizeTypeAnalysisState(latestData?.typeAnalysis, totalContractsOverride, latestConfirmedItems)
    const snapshot = buildTypeAnalysisWeeklySnapshotFromReview(typeAnalysisImportReview)
    if (!snapshot.newCount && !snapshot.terminationCount) {
      window.alert("반영할 항목을 1건 이상 선택해주세요.")
      return
    }
    const mergedNewRecords = mergeTypeAnalysisRecords(
      baseTypeAnalysis.newReplacement?.records || [],
      snapshot.newRecords,
      "new",
    )
    const mergedTerminationRecords = mergeTypeAnalysisRecords(
      baseTypeAnalysis.terminationType?.records || [],
      snapshot.terminationRecords,
      "termination",
    )
    const reflectedAsOf = `${snapshot.reflectedDate || getTypeAnalysisReflectionDateLabel()} 기준`
    const nextTypeAnalysis = {
      ...baseTypeAnalysis,
      currentSnapshotId: snapshot.id,
      updatedAt: snapshot.createdAt,
      newReplacement: buildTypeAnalysisNewReplacementState(
        baseTypeAnalysis.newReplacement,
        mergedNewRecords,
        reflectedAsOf,
      ),
      terminationType: buildTypeAnalysisTerminationState(
        baseTypeAnalysis.terminationType,
        mergedTerminationRecords,
        reflectedAsOf,
      ),
      areaNetGrowth: buildTypeAnalysisAreaNetGrowthState(
        baseTypeAnalysis.areaNetGrowth,
        mergedNewRecords,
        mergedTerminationRecords,
        reflectedAsOf,
        totalContractsOverride,
      ),
      personalPerformance: buildTypeAnalysisPersonalPerformanceState(
        baseTypeAnalysis.personalPerformance,
        mergedNewRecords,
        reflectedAsOf,
      ),
      weeklySnapshots: [
        snapshot,
        ...(baseTypeAnalysis.weeklySnapshots || []).filter((item: any) => item?.id !== snapshot.id),
      ].slice(0, 20),
    }
    persist(
      {
        ...latestData,
        typeAnalysis: nextTypeAnalysis,
      },
      { updatedViews: ["type-analysis"] },
    )
    setTypeAnalysisImportReview(null)
    setTypeAnalysisSaveMessage(
      `주간 반영 완료: 신규/대체 ${snapshot.newCount}건, 해지 ${snapshot.terminationCount}건을 누적했습니다. 저장을 눌러 확정해주세요.`,
    )
  }

  function handleTypeAnalysisMoveRecord(
    kind: "new" | "termination",
    record: any,
    target: string,
    targetKind: "industry" | "area",
  ) {
    const latestData = pendingDataRef.current || data
    const totalContractsOverride = latestData?.weeklyReport?.manualSummary?.totalContracts
    const latestConfirmedItems =
      (latestData?.termination?.sheets || []).find((sheet: any) => sheet.id === latestData?.termination?.currentSheetId)?.confirmedItems ||
      latestData?.termination?.sheets?.[0]?.confirmedItems ||
      []
    const baseTypeAnalysis = normalizeTypeAnalysisState(latestData?.typeAnalysis, totalContractsOverride, latestConfirmedItems)
    const recordKey = getTypeAnalysisRecordMergeKey(kind, record)
    const updateRecordPlacement = (row: any) => {
      const companyName = row?.companyName
      if (targetKind === "area") {
        const areaGroup = normalizeTypeAnalysisAreaGroup(target, companyName)
        const group = deriveTypeAnalysisIndustryGroupFromArea(areaGroup, row?.industry || row?.group, companyName)
        return { ...row, group, areaGroup }
      }
      const group = normalizeTypeAnalysisIndustryGroup(target, companyName)
      const areaGroup = normalizeTypeAnalysisAreaGroup(group, companyName)
      return { ...row, group, areaGroup }
    }
    const updateRows = (rows: any[]) =>
      (Array.isArray(rows) ? rows : []).map((row: any) =>
        getTypeAnalysisRecordMergeKey(kind, row) === recordKey ? updateRecordPlacement(row) : row,
      )

    const nextNewRecords = kind === "new"
      ? updateRows(baseTypeAnalysis.newReplacement?.records || [])
      : [...(baseTypeAnalysis.newReplacement?.records || [])]
    const nextTerminationRecords = kind === "termination"
      ? updateRows(baseTypeAnalysis.terminationType?.records || [])
      : [...(baseTypeAnalysis.terminationType?.records || [])]
    const nextWeeklySnapshots = (baseTypeAnalysis.weeklySnapshots || []).map((snapshot: any) => ({
      ...snapshot,
      newRecords: kind === "new" ? updateRows(snapshot?.newRecords || []) : snapshot?.newRecords || [],
      terminationRecords: kind === "termination" ? updateRows(snapshot?.terminationRecords || []) : snapshot?.terminationRecords || [],
    }))
    const reflectedAsOf = `${getTypeAnalysisReflectionDateLabel()} 기준`
    const nextTypeAnalysis = {
      ...baseTypeAnalysis,
      updatedAt: new Date().toISOString(),
      newReplacement: buildTypeAnalysisNewReplacementState(
        baseTypeAnalysis.newReplacement,
        nextNewRecords,
        reflectedAsOf,
      ),
      terminationType: buildTypeAnalysisTerminationState(
        baseTypeAnalysis.terminationType,
        nextTerminationRecords,
        reflectedAsOf,
      ),
      areaNetGrowth: buildTypeAnalysisAreaNetGrowthState(
        baseTypeAnalysis.areaNetGrowth,
        nextNewRecords,
        nextTerminationRecords,
        reflectedAsOf,
        totalContractsOverride,
      ),
      personalPerformance: buildTypeAnalysisPersonalPerformanceState(
        baseTypeAnalysis.personalPerformance,
        nextNewRecords,
        reflectedAsOf,
      ),
      weeklySnapshots: nextWeeklySnapshots,
    }
    persist(
      {
        ...latestData,
        typeAnalysis: nextTypeAnalysis,
      },
      { updatedViews: ["type-analysis"] },
    )
    setTypeAnalysisSaveMessage("분류 이동 반영 완료. 저장을 눌러 확정해주세요.")
  }

  async function handleTypeAnalysisUpdateRecord(
    kind: "new" | "termination",
    record: any,
    patch: Record<string, any>,
  ) {
    if (isSavingDashboard) return
    setIsSavingDashboard(true)
    setTypeAnalysisSaveMessage("수정 저장 중...")
    try {
      const latestData = pendingDataRef.current || data
      const totalContractsOverride = latestData?.weeklyReport?.manualSummary?.totalContracts
      const latestConfirmedItems =
        (latestData?.termination?.sheets || []).find((sheet: any) => sheet.id === latestData?.termination?.currentSheetId)?.confirmedItems ||
        latestData?.termination?.sheets?.[0]?.confirmedItems ||
        []
      const baseTypeAnalysis = normalizeTypeAnalysisState(latestData?.typeAnalysis, totalContractsOverride, latestConfirmedItems)
      const recordKey = getTypeAnalysisRecordMergeKey(kind, record)
      const hasPatchField = (field: string) => Object.prototype.hasOwnProperty.call(patch || {}, field)
      const groupChanged = hasPatchField("group") || hasPatchField("industry")

      const updateRecord = (row: any) => {
        if (getTypeAnalysisRecordMergeKey(kind, row) !== recordKey) return row
        const companyName = String(hasPatchField("companyName") ? patch.companyName : row?.companyName || "").trim()
        const group = normalizeTypeAnalysisIndustryGroup(
          hasPatchField("group") || hasPatchField("industry")
            ? patch.group || patch.industry
            : row?.group || row?.industry,
          companyName,
        )
        const areaGroup = hasPatchField("areaGroup")
          ? normalizeTypeAnalysisAreaGroup(patch.areaGroup, companyName)
          : groupChanged
            ? normalizeTypeAnalysisAreaGroup(group, companyName)
            : normalizeTypeAnalysisRecordAreaGroup({ ...row, ...patch, companyName, group }, kind, group)

        if (kind === "new") {
          const replacementType = normalizeTypeAnalysisReplacementType(
            hasPatchField("replacementType") ? patch.replacementType : row?.replacementType,
          )
          const businessType = normalizeTypeAnalysisBusinessType(
            hasPatchField("businessType") ? patch.businessType : row?.businessType,
          )
          return {
            ...row,
            date: normalizeDate(hasPatchField("date") ? patch.date : row?.date),
            idCode: String(hasPatchField("idCode") ? patch.idCode : row?.idCode || "").trim(),
            companyName,
            departmentName: String(hasPatchField("departmentName") ? patch.departmentName : row?.departmentName || "").trim(),
            recommender: String(hasPatchField("recommender") ? patch.recommender : row?.recommender || "").trim(),
            industry: group,
            replacementType,
            replacementFlags: createTypeAnalysisReplacementFlags(replacementType),
            businessType,
            note: String(hasPatchField("note") ? patch.note : row?.note || "").trim(),
            group,
            areaGroup,
          }
        }

        const reason = normalizeTypeAnalysisTerminationReason(hasPatchField("reason") ? patch.reason : row?.reason)
        return {
          ...row,
          date: normalizeDate(hasPatchField("date") ? patch.date : row?.date),
          idCode: String(hasPatchField("idCode") ? patch.idCode : row?.idCode || "").trim(),
          companyName,
          departmentName: String(hasPatchField("departmentName") ? patch.departmentName : row?.departmentName || "").trim(),
          recommender: String(hasPatchField("recommender") ? patch.recommender : row?.recommender || "").trim(),
          industry: group,
          reason,
          reasonFlags: createTypeAnalysisTerminationReasonFlags(reason),
          penalty: toNumber(hasPatchField("penalty") ? patch.penalty : row?.penalty),
          note: String(hasPatchField("note") ? patch.note : row?.note || "").trim(),
          group,
          areaGroup,
        }
      }

      const updateRows = (rows: any[]) => (Array.isArray(rows) ? rows : []).map(updateRecord)
      const nextNewRecords = kind === "new"
        ? updateRows(baseTypeAnalysis.newReplacement?.records || [])
        : [...(baseTypeAnalysis.newReplacement?.records || [])]
      const nextTerminationRecords = kind === "termination"
        ? updateRows(baseTypeAnalysis.terminationType?.records || [])
        : [...(baseTypeAnalysis.terminationType?.records || [])]
      const nextWeeklySnapshots = (baseTypeAnalysis.weeklySnapshots || []).map((snapshot: any) => ({
        ...snapshot,
        newRecords: kind === "new" ? updateRows(snapshot?.newRecords || []) : snapshot?.newRecords || [],
        terminationRecords: kind === "termination" ? updateRows(snapshot?.terminationRecords || []) : snapshot?.terminationRecords || [],
      }))
      const reflectedAsOf =
        baseTypeAnalysis.newReplacement?.asOf ||
        baseTypeAnalysis.terminationType?.asOf ||
        `${getTypeAnalysisReflectionDateLabel()} 기준`
      const nextTypeAnalysis = {
        ...baseTypeAnalysis,
        updatedAt: new Date().toISOString(),
        newReplacement: buildTypeAnalysisNewReplacementState(
          baseTypeAnalysis.newReplacement,
          nextNewRecords,
          reflectedAsOf,
        ),
        terminationType: buildTypeAnalysisTerminationState(
          baseTypeAnalysis.terminationType,
          nextTerminationRecords,
          reflectedAsOf,
        ),
        areaNetGrowth: buildTypeAnalysisAreaNetGrowthState(
          baseTypeAnalysis.areaNetGrowth,
          nextNewRecords,
          nextTerminationRecords,
          reflectedAsOf,
          totalContractsOverride,
        ),
        personalPerformance: buildTypeAnalysisPersonalPerformanceState(
          baseTypeAnalysis.personalPerformance,
          nextNewRecords,
          reflectedAsOf,
        ),
        weeklySnapshots: nextWeeklySnapshots,
      }
      await persist(
        {
          ...latestData,
          typeAnalysis: nextTypeAnalysis,
        },
        { immediate: true, updatedViews: ["type-analysis"] },
      )
      setTypeAnalysisSaveMessage(`${formatManualSaveTime()} 수정 저장 완료`)
    } catch {
      setTypeAnalysisSaveMessage("수정 저장 실패. 잠시 후 다시 시도해주세요.")
    } finally {
      setIsSavingDashboard(false)
    }
  }

  async function handleTypeAnalysisDeleteRecord(
    kind: "new" | "termination",
    record: any,
  ) {
    if (isSavingDashboard) return
    setIsSavingDashboard(true)
    setTypeAnalysisSaveMessage("삭제 저장 중...")
    try {
      const latestData = pendingDataRef.current || data
      const totalContractsOverride = latestData?.weeklyReport?.manualSummary?.totalContracts
      const latestConfirmedItems =
        (latestData?.termination?.sheets || []).find((sheet: any) => sheet.id === latestData?.termination?.currentSheetId)?.confirmedItems ||
        latestData?.termination?.sheets?.[0]?.confirmedItems ||
        []
      const baseTypeAnalysis = normalizeTypeAnalysisState(latestData?.typeAnalysis, totalContractsOverride, latestConfirmedItems)
      const recordKey = getTypeAnalysisRecordMergeKey(kind, record)
      const recordNo = Number(record?.no)

      const removeOneRecord = (rows: any[]) => {
        let removed = false
        const sourceRows = Array.isArray(rows) ? rows : []
        const filtered = sourceRows.filter((row: any) => {
          if (removed) return true
          if (getTypeAnalysisRecordMergeKey(kind, row) !== recordKey) return true
          if (Number.isFinite(recordNo) && recordNo > 0 && Number(row?.no) !== recordNo) return true
          removed = true
          return false
        })
        if (removed) return filtered
        return sourceRows.filter((row: any, index: number) => {
          if (removed) return true
          if (getTypeAnalysisRecordMergeKey(kind, row) !== recordKey) return true
          removed = true
          return false
        })
      }

      const nextNewRecords = kind === "new"
        ? removeOneRecord(baseTypeAnalysis.newReplacement?.records || [])
        : [...(baseTypeAnalysis.newReplacement?.records || [])]
      const nextTerminationRecords = kind === "termination"
        ? removeOneRecord(baseTypeAnalysis.terminationType?.records || [])
        : [...(baseTypeAnalysis.terminationType?.records || [])]
      const nextWeeklySnapshots = (baseTypeAnalysis.weeklySnapshots || []).map((snapshot: any) => ({
        ...snapshot,
        newRecords: kind === "new" ? removeOneRecord(snapshot?.newRecords || []) : snapshot?.newRecords || [],
        terminationRecords: kind === "termination" ? removeOneRecord(snapshot?.terminationRecords || []) : snapshot?.terminationRecords || [],
      }))
      const reflectedAsOf =
        baseTypeAnalysis.newReplacement?.asOf ||
        baseTypeAnalysis.terminationType?.asOf ||
        `${getTypeAnalysisReflectionDateLabel()} 기준`
      const nextTypeAnalysis = {
        ...baseTypeAnalysis,
        updatedAt: new Date().toISOString(),
        newReplacement: buildTypeAnalysisNewReplacementState(
          baseTypeAnalysis.newReplacement,
          nextNewRecords,
          reflectedAsOf,
        ),
        terminationType: buildTypeAnalysisTerminationState(
          baseTypeAnalysis.terminationType,
          nextTerminationRecords,
          reflectedAsOf,
        ),
        areaNetGrowth: buildTypeAnalysisAreaNetGrowthState(
          baseTypeAnalysis.areaNetGrowth,
          nextNewRecords,
          nextTerminationRecords,
          reflectedAsOf,
          totalContractsOverride,
        ),
        personalPerformance: buildTypeAnalysisPersonalPerformanceState(
          baseTypeAnalysis.personalPerformance,
          nextNewRecords,
          reflectedAsOf,
        ),
        weeklySnapshots: nextWeeklySnapshots,
      }
      await persist(
        {
          ...latestData,
          typeAnalysis: nextTypeAnalysis,
        },
        {
          immediate: true,
          updatedViews: ["type-analysis"],
          deletedTypeAnalysisRecordKeys: [recordKey],
        },
      )
      setTypeAnalysisSaveMessage(`${formatManualSaveTime()} 삭제 저장 완료`)
    } catch {
      setTypeAnalysisSaveMessage("삭제 저장 실패. 잠시 후 다시 시도해주세요.")
    } finally {
      setIsSavingDashboard(false)
    }
  }

  async function handleRestoreMissingConfirmedTerminations() {
    if (isSavingDashboard) return
    const confirmed = typeAnalysisTerminationAudit.confirmedCount
    const typeCount = typeAnalysisTerminationAudit.typeCount
    const extra = typeAnalysisTerminationAudit.extraCount
    if (extra <= 0) {
      setTypeAnalysisSaveMessage("복원할 해지확정 누락 항목이 없습니다.")
      return
    }
    const ok = window.confirm(
      `유형분석 해지 ${typeCount}건 중 해지확정리스트에 없는 후보 ${extra}건을 복원합니다.\n현재 해지확정 ${confirmed}건입니다. 진행할까요?`,
    )
    if (!ok) return

    setIsSavingDashboard(true)
    setTypeAnalysisSaveMessage("해지확정 누락 복원 중...")
    try {
      const latestData = pendingDataRef.current || data
      const sheets = Array.isArray(latestData?.termination?.sheets) ? latestData.termination.sheets : []
      if (!sheets.length) throw new Error("termination sheet missing")
      const currentSheetIndex = sheets.findIndex((sheet: any) => sheet.id === latestData?.termination?.currentSheetId)
      const largestConfirmedSheetIndex = sheets.reduce((bestIndex: number, sheet: any, index: number) => {
        const bestCount = Array.isArray(sheets[bestIndex]?.confirmedItems) ? sheets[bestIndex].confirmedItems.length : 0
        const count = Array.isArray(sheet?.confirmedItems) ? sheet.confirmedItems.length : 0
        return count > bestCount ? index : bestIndex
      }, Math.max(0, currentSheetIndex))
      const targetSheetIndex = largestConfirmedSheetIndex >= 0 ? largestConfirmedSheetIndex : Math.max(0, currentSheetIndex)
      const targetSheet = sheets[targetSheetIndex] || sheets[0]
      const confirmedItems = Array.isArray(targetSheet?.confirmedItems) ? targetSheet.confirmedItems : []
      const deletedConfirmedKeys = { ...(latestData?.termination?.deletedConfirmedItemKeys || {}) }
      const baseTypeAnalysis = normalizeTypeAnalysisState(
        latestData?.typeAnalysis,
        latestData?.weeklyReport?.manualSummary?.totalContracts,
        confirmedItems,
      )
      const typeRows = Array.isArray(baseTypeAnalysis?.terminationType?.records)
        ? baseTypeAnalysis.terminationType.records
        : []
      const existingKeys = new Set(
        confirmedItems
          .map((row: any) => getTypeAnalysisTerminationCompareKey(row))
          .filter(Boolean),
      )
      const additions: any[] = []
      const restoredKeys: string[] = []
      typeRows.forEach((row: any) => {
        const key = getTypeAnalysisTerminationCompareKey(row)
        if (!key || existingKeys.has(key)) return
        existingKeys.add(key)
        restoredKeys.push(key)
        additions.push(buildConfirmedTerminationFromTypeAnalysisRecord(row, confirmedItems.length + additions.length))
      })
      if (!additions.length) {
        setTypeAnalysisSaveMessage("복원할 해지확정 누락 항목이 없습니다.")
        return
      }
      const nextSheets = sheets.map((sheet: any, index: number) => {
        if (index !== targetSheetIndex) return sheet
        return {
          ...sheet,
          confirmedItems: [...confirmedItems, ...additions].map((row: any, rowIndex: number) => ({ ...row, no: rowIndex + 1 })),
        }
      })
      const nextData = {
        ...latestData,
        termination: {
          ...(latestData?.termination || {}),
          currentSheetId: targetSheet?.id || latestData?.termination?.currentSheetId,
          deletedConfirmedItemKeys: restoredKeys.reduce((next: Record<string, any>, key) => {
            delete next[key]
            return next
          }, deletedConfirmedKeys),
          sheets: nextSheets,
        },
      }
      await persist(nextData, { immediate: true, updatedViews: ["termination", "type-analysis"] })
      setTypeAnalysisSaveMessage(`${formatManualSaveTime()} 해지확정 ${additions.length}건 복원 완료`)
    } catch {
      setTypeAnalysisSaveMessage("해지확정 누락 복원 실패. 잠시 후 다시 시도해주세요.")
    } finally {
      setIsSavingDashboard(false)
    }
  }

  async function handleTypeAnalysisSave() {
    if (isSavingDashboard) return
    setIsSavingDashboard(true)
    setTypeAnalysisSaveMessage("저장 중...")
    try {
      const latestData = pendingDataRef.current || data
      const sourceData = latestData?.typeAnalysis
        ? latestData
        : {
            ...latestData,
            typeAnalysis: normalizeTypeAnalysisState(
              latestData?.typeAnalysis,
              latestData?.weeklyReport?.manualSummary?.totalContracts,
              (latestData?.termination?.sheets || []).find((sheet: any) => sheet.id === latestData?.termination?.currentSheetId)?.confirmedItems ||
                latestData?.termination?.sheets?.[0]?.confirmedItems ||
                [],
            ),
          }
      if (sourceData !== latestData) {
        setData(sourceData)
        pendingDataRef.current = sourceData
        markViewsDirty(["type-analysis"])
      }
      await commitDashboardData(sourceData, ["type-analysis"], { compactUi: true })
      setTypeAnalysisSaveMessage(dirtyViewsRef.current["type-analysis"]
        ? "저장 후 추가 변경사항이 있습니다. 다시 저장해주세요."
        : `${formatManualSaveTime()} 저장 완료`)
    } catch (error) {
      const message = error instanceof Error && error.name === "AbortError"
        ? "저장 응답 시간이 초과되었습니다. 저장 여부를 확인하지 못했습니다. 잠시 후 다시 저장해주세요."
        : error instanceof Error
          ? error.message
          : "잠시 후 다시 저장해주세요."
      setTypeAnalysisSaveMessage(`저장 확인 실패: ${message}`)
      window.alert(`신규/대체/해지 유형 분석 저장을 확인하지 못했습니다.\n${message}`)
    } finally {
      setIsSavingDashboard(false)
    }
  }

  const reportGoalRows = buildGoalRows(weeklyReport.goalRows || [])
  const reportIndustryStats = buildIndustryStats(weeklyReport.industryStats || [])
  const manualDisplayDraft = manualPreviewDraft || manualDraft
  const autoManualSummary = useMemo(
    () => applyWeeklyAutoSummary(manualDisplayDraft.manualSummary || {}),
    [
      manualDisplayDraft.manualSummary,
      weeklyNetAutoCount,
      weeklyNewContractAutoCount,
      weeklyTerminationAutoCount,
    ],
  )
  const autoWeeklyReportSummary = useMemo(
    () => applyWeeklyAutoSummary(weeklyReport.manualSummary || {}),
    [
      weeklyReport.manualSummary,
      weeklyNetAutoCount,
      weeklyNewContractAutoCount,
      weeklyTerminationAutoCount,
    ],
  )
  const reportSummary = {
    ...autoWeeklyReportSummary,
    competitorStatus: normalizeSummaryStatus(
      weeklyReport?.manualSummary?.competitorStatus,
      "체크19대, 마켓포인트2대, 블룸버그0대, 로이터1대, 기타0대, 신규155대",
      Number(currentYear),
    ),
    holdStatus: normalizeSummaryStatus(
      weeklyReport?.manualSummary?.holdStatus,
      "방어불가 18대, 방어 진행 0대",
      Number(currentYear),
    ),
    competitorTerminationStatus: normalizeSummaryStatus(
      weeklyReport?.manualSummary?.competitorTerminationStatus,
      "체크0대, 마켓포인트0대, 블룸버그0대, 로이터0대, 기타0대",
      Number(currentYear),
    ),
  }
  const manualRevenueDisplay = useMemo(
    () =>
      buildRevenueDisplaySet({
        reportingYear: Number(currentYear),
        revenueHeaderText: manualDisplayDraft.revenueHeaderText,
        subtitleOne: manualDisplayDraft.subtitleOne,
        subtitleTwo: manualDisplayDraft.subtitleTwo,
        revenueUnitPrice: manualDisplayDraft.revenueUnitPrice,
        additionalContractCount: manualDisplayDraft.additionalContractCount,
        additionalSales: manualDisplayDraft.additionalSales || [],
        manualSummary: autoManualSummary,
        revenueRows: manualDisplayDraft.revenueRows || [],
        fallbackSelectedCount: weeklyNetAutoCount,
      }),
    [
      manualDisplayDraft.revenueHeaderText,
      manualDisplayDraft.subtitleOne,
      manualDisplayDraft.subtitleTwo,
      manualDisplayDraft.revenueUnitPrice,
      manualDisplayDraft.additionalContractCount,
      manualDisplayDraft.additionalSales,
      autoManualSummary,
      manualDisplayDraft.revenueRows,
      weeklyNetAutoCount,
      currentYear,
    ],
  )
  const manualRevenueHeaderText = manualRevenueDisplay.header
  const manualRevenueSubtitleOne = manualRevenueDisplay.subtitleOne.replace(/^\d{2}년/, `${String(currentYear).slice(-2)}년`)
  const manualRevenueSubtitleTwo = manualRevenueDisplay.subtitleTwo
  const manualRevenueRows = useMemo(
    () => buildRevenueRowsWithComputedTotal(manualDisplayDraft.revenueRows || []),
    [manualDisplayDraft.revenueRows],
  )
  const reportRevenueDisplay = useMemo(() => buildRevenueDisplaySet({
    reportingYear: Number(currentYear),
    revenueHeaderText: weeklyReport.revenueHeaderText,
    subtitleOne: weeklyReport.subtitleOne,
    subtitleTwo: weeklyReport.subtitleTwo,
    revenueUnitPrice: weeklyReport.revenueUnitPrice,
    additionalContractCount: weeklyReport.additionalContractCount,
    additionalSales: weeklyReport.additionalSales || [],
    manualSummary: autoWeeklyReportSummary,
    revenueRows: weeklyReport.revenueRows || [],
    fallbackSelectedCount: weeklyNetAutoCount,
  }), [currentYear, weeklyReport, autoWeeklyReportSummary, weeklyNetAutoCount])
  // Weekly report should reference the persisted manual-input values, just like
  // an Excel cell reference to saved cells.
  const reportRevenueRows = useMemo(
    () => buildRevenueRowsWithComputedTotal(weeklyReport.revenueRows || []),
    [weeklyReport.revenueRows],
  )
  const displayBaseDate = readOnly || Number(currentYear) !== getUpcomingThursday().getFullYear() ? weeklyReport.baseDate : formatDateDashed(getUpcomingThursday())
  const revenueHeaderText = reportRevenueDisplay.header
  const revenueSubtitleOne = reportRevenueDisplay.subtitleOne.replace(/^\d{2}년/, `${String(currentYear).slice(-2)}년`)
  const revenueSubtitleTwo = reportRevenueDisplay.subtitleTwo
  const revenueNoteText = buildRevenueNoteText(displayBaseDate, weeklyReport?.revenueUnitPrice)
  const revenueHeaderMetric = splitRevenueMetric(revenueHeaderText, "주간 순증 매출")
  const revenueSubtitleMetricOne = splitRevenueMetric(revenueSubtitleOne, "26년 순증 매출")
  const revenueSubtitleMetricTwo = splitRevenueMetric(revenueSubtitleTwo, "연간 누적 매출 (추정)")
  const revenueNoteParts = splitRevenueNoteText(revenueNoteText)
  const manualSummary = autoManualSummary
  const monthLabels = useMemo(() => Array.from({ length: 12 }, (_, index) => `${index + 1}월`), [])
  const paidOptionColumns = useMemo(() => buildPaidOptionInfoColumns(weeklyReport.paidOptionInfoColumns || []), [weeklyReport.paidOptionInfoColumns])
  const paidOptionImportStatusTotals = useMemo(
    () => parsePaidOptionImportStatusTotals(paidOptionImportStatus),
    [paidOptionImportStatus],
  )
  const manualPaidOptionColumns = useMemo(
    () => {
      const mergedColumns = mergePaidOptionImportedTotals(
        paidOptionImportedColumns || manualDisplayDraft.paidOptionInfoColumns || [],
        paidOptionImportedColumns,
      )
      return applyPaidOptionTotalOverrides(mergedColumns, paidOptionImportStatusTotals)
    },
    [manualDisplayDraft.paidOptionInfoColumns, paidOptionImportedColumns, paidOptionImportStatusTotals],
  )
  const paidOptionDisplayImportStatus = useMemo(
    () => {
      if (!paidOptionImportStatus.startsWith("반영 완료:")) return paidOptionImportStatus
      return buildPaidOptionImportStatus(manualPaidOptionColumns)
    },
    [manualPaidOptionColumns, paidOptionImportStatus],
  )
  const reportTerminationColumns = [...reportTerminationColumnsStatic]
  const reportTerminationRows = useMemo(
    () => buildTerminationOverviewRowsWithComputedTotals(weeklyReport.terminationOverviewRows || []),
    [weeklyReport.terminationOverviewRows],
  )
  const manualTerminationOverviewRows = useMemo(
    () => buildTerminationOverviewRowsWithComputedTotals(manualDisplayDraft.terminationOverviewRows || []),
    [manualDisplayDraft.terminationOverviewRows],
  )
  const reportIndustryColumns = [...reportIndustryColumnsStatic]
  const reportIndustryRows = buildWeeklyIndustryOverviewRows(weeklyReport.weeklyIndustryOverviewRows || [])
  const currentMenuUpdatedAt = data?.ui?.menuUpdatedAt?.[view]
  const currentViewDirty = Boolean(dirtyViews[view])
  const hasUnsavedChanges = Object.values(dirtyViews).some(Boolean)
  const showHeaderSave = !["documents", "daily-report", "weekly-report", "contracts", "weekly-selection", "type-analysis", "manual-input", "termination", "option-dashboard", "admin-page", "my-page"].includes(view)
  const manualSaveButtonLabel =
    manualSaveStatus.phase === "saving"
      ? "저장 중..."
      : manualSaveStatus.phase === "success"
        ? "저장 완료"
        : manualSaveStatus.phase === "error"
          ? "다시 저장"
          : "저장"
  const manualSaveToneClass =
    manualSaveStatus.phase === "success"
      ? "border-emerald-200 bg-emerald-50 text-emerald-700"
      : manualSaveStatus.phase === "error"
        ? "border-rose-200 bg-rose-50 text-rose-700"
        : manualSaveStatus.phase === "saving"
          ? "border-blue-200 bg-blue-50 text-blue-700"
          : "border-amber-200 bg-amber-50 text-amber-700"
  const manualSaveButtonClass =
    manualSaveStatus.phase === "success"
      ? "bg-emerald-600 text-white shadow-[0_8px_18px_rgba(5,150,105,0.2)] hover:bg-emerald-700"
      : manualSaveStatus.phase === "error"
        ? "bg-rose-600 text-white shadow-[0_8px_18px_rgba(225,29,72,0.18)] hover:bg-rose-700"
        : "bg-blue-600 text-white shadow-[0_8px_18px_rgba(37,99,235,0.2)] hover:bg-blue-700"

  const manualRevenueSection = useMemo(
    () => (
      <div className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50/60 p-4">
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1">
            <div className={manualSectionTitleClass}>매출 자동계산 설정</div>
          </div>
        </div>
        <div className="grid gap-3 xl:grid-cols-[minmax(0,1.6fr)_180px_280px]">
          <label className="space-y-1.5">
            <div className="text-[12px] font-semibold text-slate-500">
              매출 헤더 <span className="text-amber-600">(자동계산)</span>
              {calcHint("(주간반영 선택계약수 × 단가) + 추가계약 금액")}
            </div>
            <input
              className="h-10 w-full rounded-xl border border-amber-200 bg-amber-50 px-3 text-[14px]"
              value={manualRevenueHeaderText}
              readOnly
            />
          </label>
          <label className="space-y-1.5">
            <div className="text-[12px] font-semibold text-slate-500">
              단가 <span className="text-amber-600">(자동계산 반영)</span>
              {calcHint("주간 순증 매출 계산식에 곱해지는 기준 단가")}
            </div>
            <BufferedManualInput
              className="h-10 w-full rounded-xl border border-amber-200 bg-amber-50 px-3 text-[14px]"
              inputMode="numeric"
              value={formatNumericInputDisplay(manualDisplayDraft.revenueUnitPrice)}
              onDirty={markManualInputDirty}
              onLiveChange={(value) => previewManualField("revenueUnitPrice", value)}
              onCommit={(value) => updateManualField("revenueUnitPrice", value)}
            />
          </label>
          <div className="space-y-1.5">
            <div className="text-[12px] font-semibold text-slate-500">
              추가 계약 금액
            </div>
            <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
              <BufferedManualInput
                className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-[14px]"
                inputMode="numeric"
                placeholder="예: 1,000,000"
                value={formatNumericInputDisplay(manualDisplayDraft.additionalContractCount)}
                onDirty={markManualInputDirty}
                onLiveChange={(value) => previewManualField("additionalContractCount", value)}
                onCommit={(value) => updateManualField("additionalContractCount", value)}
              />
              <button
                type="button"
                onClick={appendAdditionalContractAmountToSales}
                className="h-10 rounded-xl bg-blue-600 px-4 text-[13px] font-bold text-white shadow-[0_8px_18px_rgba(37,99,235,0.16)] hover:bg-blue-700"
              >
                저장
              </button>
            </div>
          </div>
        </div>
        <div className="grid gap-3 xl:grid-cols-2">
          <label className="space-y-1.5">
            <div className="text-[12px] font-semibold text-slate-500">
              연간 순증 매출 <span className="text-amber-600">(자동계산)</span>
              {calcHint("누적순증 합계(단말기 순증 및 해지) × 단가 + ((매출 자동계산 설정 표의 합계 - 매출순증) × 1,000,000) + 추가매출")}
            </div>
            <input
              className="h-10 w-full rounded-xl border border-amber-200 bg-amber-50 px-3 text-[14px]"
              value={manualRevenueSubtitleOne}
              readOnly
            />
          </label>
          <div className="space-y-1.5">
            <div className="text-[12px] font-semibold text-slate-500">
              연간 누적 매출 <span className="text-amber-600">(자동계산)</span>
              {calcHint("총 계약대수 × 단가 + 추가매출")}
            </div>
            {Number(currentYear) >= 2027 ? <RevenueCalculationDialog
              year={Number(currentYear)} value={manualRevenueSubtitleTwo}
              totalContracts={autoManualSummary.totalContracts} unitPrice={manualDisplayDraft.revenueUnitPrice}
              additionalContractAmount={manualDisplayDraft.additionalContractCount} rows={manualDisplayDraft.additionalSales || []}
            /> : <input
              className="h-10 w-full rounded-xl border border-amber-200 bg-amber-50 px-3 text-[14px]"
              value={manualRevenueSubtitleTwo}
              readOnly
            />}
          </div>
        </div>
        <div className="overflow-hidden rounded-2xl border border-slate-200">
          <table className={tableClass}>
            <thead>
              <tr>
                <th className={manualHeaderCellClass}>구분(월)</th>
                {monthLabels.map((label) => (
                  <th key={label} className={manualHeaderCellClass}>{label}</th>
                ))}
                <th className={manualHeaderCellClass}>합계</th>
              </tr>
            </thead>
            <tbody>
              {(() => {
                const baseRows = manualRevenueRows.filter((row) => row.label !== "합계")
                const revenueTotalMonths = monthLabels.map((_, monthIndex) =>
                  baseRows.some((row) => String(row.months?.[monthIndex] ?? "").trim() !== "")
                    ? sumRevenueMonth(baseRows, monthIndex)
                    : "",
                )
                return manualRevenueRows.map((row, rowIndex) => {
                  const isTotalRow = row.label === "합계"
                  const displayMonths = isTotalRow
                    ? revenueTotalMonths
                    : monthLabels.map((_, monthIndex) => row.months?.[monthIndex] ?? "")
                  const total = sumRevenueMonths(row, displayMonths)
                  return (
                    <tr key={row.key || rowIndex}>
                      <td className={manualLabelCellClass}>{row.label}</td>
                      {(displayMonths || []).map((monthValue: unknown, monthIndex: number) => (
                        <td key={`${row.key}-${monthIndex}`} className={`${tdClass} p-1`}>
                          <BufferedManualInput
                            className={`${manualTableInputClass} ${isTotalRow ? "font-semibold text-slate-900" : ""}`}
                            style={isTotalRow ? { backgroundColor: "#fffbeb", borderColor: "#fcd34d" } : undefined}
                            value={String(monthValue ?? "")}
                            onDirty={markManualInputDirty}
                            onLiveChange={(value) => previewManualRevenueCell(rowIndex, monthIndex, value)}
                            onCommit={(value) => updateManualRevenueCell(rowIndex, monthIndex, value)}
                            readOnly={isTotalRow}
                          />
                        </td>
                      ))}
                      <td className={`${tdClass} w-[96px] text-center font-semibold bg-amber-50 text-slate-900`}>
                        {formatNumber(total)}
                      </td>
                    </tr>
                  )
                })
              })()}
            </tbody>
          </table>
        </div>
      </div>
    ),
    [
      manualRevenueHeaderText,
      manualRevenueSubtitleOne,
      manualRevenueSubtitleTwo,
      manualDisplayDraft.revenueUnitPrice,
      manualDisplayDraft.additionalContractCount,
      manualDisplayDraft.revenueRows,
      manualRevenueRows,
      monthLabels,
      manualDisplayDraft.additionalSales,
      autoManualSummary.totalContracts,
      currentYear,
    ],
  )

  const manualSummaryMatrixSection = useMemo(
    () => (
      <div className="space-y-3">
        {manualSummaryMatrixRows.map((section) => (
          <div key={section.title} className="overflow-hidden rounded-2xl border border-slate-200">
            <table className={tableClass}>
              <colgroup>
                {section.cells.length === 7 ? (
                  <>
                    <col style={{ width: "18%" }} />
                    <col style={{ width: "12%" }} />
                    <col style={{ width: "8%" }} />
                    <col style={{ width: "8%" }} />
                    <col style={{ width: "14%" }} />
                    <col style={{ width: "8%" }} />
                    <col style={{ width: "8%" }} />
                    <col style={{ width: "24%" }} />
                  </>
                ) : (
                  <>
                    <col style={{ width: "20%" }} />
                    <col style={{ width: "14%" }} />
                    <col style={{ width: "11%" }} />
                    <col style={{ width: "11%" }} />
                    <col style={{ width: "44%" }} />
                  </>
                )}
              </colgroup>
              <tbody>
                <tr>
                  <th className={`${manualHeaderCellClass} w-[220px] text-[15px] font-bold`}>{section.title}</th>
                  {section.cells.map(([label]) => (
                    <th key={`${section.title}-${label}`} className={manualHeaderCellClass}>{label}</th>
                  ))}
                </tr>
                <tr>
                  <td className={`${tdClass} bg-white`} />
                  {section.cells.map(([label, field], cellIndex) => {
                    const isAutoField = manualSummaryAutoFields.has(field)
                    return (
                      <td key={`${section.title}-${field}`} className={`${tdClass} p-1`}>
                        <BufferedManualInput
                          className={`${manualTableInputClass} ${isAutoField ? "cursor-not-allowed font-bold text-slate-900" : ""} ${section.cells.length === 4 && cellIndex === section.cells.length - 1 ? "text-left px-4" : ""}`}
                          style={isAutoField ? { backgroundColor: "#fffbeb", borderColor: "#fcd34d" } : undefined}
                          value={String(manualSummary?.[field] ?? "")}
                          readOnly={isAutoField}
                          onDirty={markManualInputDirty}
                          onLiveChange={(value) => previewManualSummaryField(field, value)}
                          onCommit={(value) => updateManualSummaryField(field, value)}
                        />
                      </td>
                    )
                  })}
                </tr>
              </tbody>
            </table>
          </div>
        ))}
      </div>
    ),
    [manualSummary],
  )

  const manualGoalSection = useMemo(
    () => (
      <ManualGoalInputTable
        currentYear={currentYear}
        rows={manualDisplayDraft.goalRows || []}
        onCommitCell={updateManualGoalRow}
        onDirty={markManualInputDirty}
      />
    ),
    [currentYear, manualDisplayDraft.goalRows],
  )

  const manualPaidOptionSection = useMemo(
    () => (
      <div className="overflow-hidden rounded-2xl border border-slate-200">
        <table className={tableClass}>
          <thead>
            <tr>
              <th colSpan={Math.max(1, manualPaidOptionColumns.length)} className={manualTableTitleRowClass}>
                <div className="flex items-center justify-between gap-3">
                  <span>유료 옵션 정보</span>
                  <div className="flex min-w-0 items-center gap-2">
                    {paidOptionDisplayImportStatus ? (
                      <span className="max-w-[520px] truncate text-[11px] font-semibold text-blue-600">
                        {paidOptionDisplayImportStatus}
                      </span>
                    ) : null}
                    <button
                      type="button"
                      className="inline-flex shrink-0 items-center rounded-full border border-blue-200 bg-blue-50 px-3 py-1.5 text-[12px] font-semibold tracking-[-0.01em] text-blue-700 transition hover:border-blue-300 hover:bg-blue-100"
                      onClick={reloadPaidOptionInfo}
                    >
                      옵션정보 불러오기
                    </button>
                  </div>
                </div>
              </th>
            </tr>
            <tr>
              {manualPaidOptionColumns.map((column, columnIndex) => (
                <th key={`manual-paid-option-title-${column.id}-${columnIndex}`} className={manualHeaderCellClass}>
                  {column.title}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr>
              {manualPaidOptionColumns.map((column, columnIndex) => (
                <td key={`manual-paid-option-total-${column.id}-${columnIndex}`} className={`${tdClass} text-center font-semibold`}>
                  {column.total}
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
    ),
    [manualPaidOptionColumns, paidOptionDisplayImportStatus, reloadPaidOptionInfo],
  )

  const manualTerminationOverviewSection = useMemo(
    () => (
      <div className="overflow-hidden rounded-2xl border border-slate-200">
        <table className={tableClass}>
          <colgroup>
            <col style={{ width: "88px" }} />
            {reportTerminationColumnsStatic.map((column) => (
              <col key={`manual-termination-col-${column}`} />
            ))}
          </colgroup>
          <thead>
            <tr>
              <th colSpan={reportTerminationColumnsStatic.length + 1} className={manualTableTitleRowClass}>
                <div className="flex items-center justify-between gap-3">
                  <span>
                    {currentYear}년 해지 현황 ({String(displayBaseDate || "").replace(/^\d{4}-(\d{2})-(\d{2})$/, "$1/$2")} 기준)
                  </span>
                  <button
                    type="button"
                    className="inline-flex items-center rounded-full border border-amber-200 bg-amber-50 px-3 py-1.5 text-[12px] font-semibold tracking-[-0.01em] text-amber-700 transition hover:border-amber-300 hover:bg-amber-100"
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={loadTerminationOverviewFromWeeklyList}
                  >
                    해지확정현황 불러오기
                  </button>
                </div>
              </th>
            </tr>
            <tr>
              {["구분", ...reportTerminationColumnsStatic].map((head) => (
                <th key={head} className={manualHeaderCellClass}>{head}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {manualTerminationOverviewRows.map((row: any, rowIndex: number) => (
              <tr key={`manual-termination-overview-${row.label}`}>
                <td className={`${tdClass} whitespace-nowrap text-center font-semibold`}>{row.label}</td>
                {reportTerminationColumnsStatic.map((column, valueIndex) => {
                  const isTotalColumn = column === "합계"
                  const storedTotalValue = row.values?.[valueIndex]
                  const totalValue = isTotalColumn
                    ? String(storedTotalValue ?? "").trim() || computeTerminationRowTotal((row.values || []).slice(0, reportTerminationColumnsStatic.length - 1))
                    : null
                  return (
                    <td key={`${row.label}-${column}`} className={`${tdClass} p-1`}>
                      <BufferedManualInput
                        className={manualTableInputClass}
                        style={{ backgroundColor: "#fffbeb", borderColor: "#fcd34d" }}
                        value={isTotalColumn ? String(totalValue ?? "") : String(row.values?.[valueIndex] ?? "")}
                        onDirty={markManualInputDirty}
                        onCommit={(value) => updateManualTerminationOverviewCell(rowIndex, valueIndex, value)}
                        readOnly
                      />
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    ),
    [currentYear, displayBaseDate, manualTerminationOverviewRows],
  )

  const manualWeeklyIndustrySection = useMemo(
    () => (
      <div className="overflow-hidden rounded-2xl border border-slate-200">
        <table className={tableClass}>
          <colgroup>
            <col style={{ width: "88px" }} />
            {reportIndustryColumnsStatic.map((column) => (
              <col key={`manual-industry-col-${column}`} />
            ))}
          </colgroup>
          <thead>
            <tr>
              <th colSpan={reportIndustryColumnsStatic.length + 1} className={manualTableTitleRowClass}>
                {replaceDivisionName(`정보사업본부 업종별 실적 현황 (${String(displayBaseDate || "").replace(/^\d{4}-(\d{2})-(\d{2})$/, "$1/$2")} 기준)`)}
              </th>
            </tr>
            <tr>
              {["구분", ...reportIndustryColumnsStatic].map((head) => (
                <th key={head} className={manualHeaderCellClass}>{head}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {(manualDisplayDraft.weeklyIndustryOverviewRows || []).map((row: any, rowIndex: number) => (
              <tr key={`manual-weekly-industry-${row.label}`}>
                <td className={`${tdClass} whitespace-nowrap text-center font-semibold`}>{row.label}</td>
                {reportIndustryColumnsStatic.map((column, valueIndex) => {
                  const normalizedValues = normalizeIndustryRowValues(row.values || [])
                  const isTotalColumn = column === "합계"
                  const totalValue = isTotalColumn
                    ? computeIndustryRowTotal(normalizedValues.slice(0, reportIndustryColumnsStatic.length - 1))
                    : null
                  return (
                    <td key={`${row.label}-${column}`} className={`${tdClass} p-1`}>
                      <BufferedManualInput
                        className={manualTableInputClass}
                        style={
                          isTotalColumn
                            ? { backgroundColor: "#fffbeb", borderColor: "#fcd34d" }
                            : undefined
                        }
                        value={isTotalColumn ? String(totalValue ?? "") : String(normalizedValues[valueIndex] ?? "")}
                        onDirty={markManualInputDirty}
                        onLiveChange={(value) => previewManualWeeklyIndustryOverviewCell(rowIndex, valueIndex, value)}
                        onCommit={(value) => updateManualWeeklyIndustryOverviewCell(rowIndex, valueIndex, value)}
                        readOnly={isTotalColumn}
                      />
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    ),
    [displayBaseDate, manualDisplayDraft.weeklyIndustryOverviewRows],
  )

  const manualAdditionalSalesSection = useMemo(
    () => (
      <div className="overflow-hidden rounded-2xl border border-slate-200">
        <div className="overflow-x-auto">
          <table className={`${tableClass} ${Number(currentYear) >= 2027 ? "min-w-[1040px]" : "min-w-[760px]"}`}>
            <colgroup>
              <col style={{ width: "56px" }} />
              <col style={{ width: "110px" }} />
              <col style={{ width: "160px" }} />
              {Number(currentYear) >= 2027 && <col style={{ width: "145px" }} />}
              <col style={{ width: "140px" }} />
              {Number(currentYear) >= 2027 && <col style={{ width: "140px" }} />}
              <col style={{ width: "180px" }} />
              <col />
              <col style={{ width: "72px" }} />
            </colgroup>
            <thead>
              <tr>
                <th colSpan={Number(currentYear) >= 2027 ? 9 : 7} className={manualTableTitleRowClass}>
                  <div className="flex items-center justify-between gap-3">
                    <span>추가 매출</span>
                    <button
                      type="button"
                      onClick={addAdditionalSaleRow}
                      className="inline-flex items-center rounded-full border border-slate-200 bg-white px-3 py-1.5 text-[12px] font-semibold tracking-[-0.01em] text-slate-700 transition hover:bg-slate-50"
                    >
                      행 추가
                    </button>
                  </div>
                </th>
              </tr>
              <tr>
                <th className={manualHeaderCellClass}>No.</th>
                <th className={manualHeaderCellClass}>ID</th>
                <th className={manualHeaderCellClass}>회사</th>
                {Number(currentYear) >= 2027 && <th className={manualHeaderCellClass}>납부 구분</th>}
                <th className={manualHeaderCellClass}>{Number(currentYear) >= 2027 ? "금액(원)" : "금액"}</th>
                {Number(currentYear) >= 2027 && <th className={manualHeaderCellClass}>매출 반영액</th>}
                <th className={manualHeaderCellClass}>내용</th>
                <th className={manualHeaderCellClass}>비고</th>
                <th className={manualHeaderCellClass}>관리</th>
              </tr>
            </thead>
            <tbody>
              {normalizeAdditionalSalesRows(manualDisplayDraft.additionalSales || []).map((row: any, rowIndex: number) => (
                <tr key={`manual-additional-${rowIndex}`} className="bg-white">
                  <td className={`${tdClass} px-2 text-center font-semibold text-blue-700`}>{rowIndex + 1}</td>
                  <td className={`${tdClass} p-1`}>
                    <BufferedManualInput className={manualTableTextInputClass} placeholder="ID" value={String(row.idCode ?? "")} onDirty={markManualInputDirty} onLiveChange={(value) => previewAdditionalSaleRow(rowIndex, "idCode", value)} onCommit={(value) => updateAdditionalSaleRow(rowIndex, "idCode", value)} />
                  </td>
                  <td className={`${tdClass} p-1`}>
                    <BufferedManualInput className={manualTableTextInputClass} placeholder="회사" value={String(row.company ?? "")} onDirty={markManualInputDirty} onLiveChange={(value) => previewAdditionalSaleRow(rowIndex, "company", value)} onCommit={(value) => updateAdditionalSaleRow(rowIndex, "company", value)} />
                  </td>
                  {Number(currentYear) >= 2027 && <td className={`${tdClass} p-1`}>
                    <select aria-label={`추가매출 ${rowIndex + 1}행 납부 구분`} className={`${manualTableTextInputClass} bg-white`} value={normalizeAdditionalSaleBilling(row.billingType)} onChange={event => updateAdditionalSaleRow(rowIndex, "billingType", event.target.value)}>
                      {ADDITIONAL_SALE_BILLING_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
                    </select>
                    {row.billingType === "multi-year" && <div className="mt-1 grid grid-cols-2 gap-1">
                      <label className="min-w-0 text-[11px] text-slate-500">기간(년)
                        <BufferedManualInput className={manualTableTextInputClass} inputMode="numeric" value={row.prepaidYears} onDirty={markManualInputDirty} onLiveChange={value => previewAdditionalSaleRow(rowIndex, "prepaidYears", value)} onCommit={value => updateAdditionalSaleRow(rowIndex, "prepaidYears", value)} />
                      </label>
                      <label className="min-w-0 text-[11px] text-slate-500">결제연도
                        <BufferedManualInput className={manualTableTextInputClass} inputMode="numeric" value={row.paymentYear || String(currentYear)} onDirty={markManualInputDirty} onLiveChange={value => previewAdditionalSaleRow(rowIndex, "paymentYear", value)} onCommit={value => updateAdditionalSaleRow(rowIndex, "paymentYear", value)} />
                      </label>
                    </div>}
                  </td>}
                  <td className={`${tdClass} p-1`}>
                    <BufferedManualInput className={manualTableInputClass} placeholder={Number(currentYear) >= 2027 && row.billingType === "monthly" ? "월 금액" : row.billingType === "multi-year" ? "선납 총액" : "금액"} inputMode="numeric" value={formatNumericInputDisplay(row.amount)} onDirty={markManualInputDirty} onLiveChange={(value) => previewAdditionalSaleRow(rowIndex, "amount", value)} onCommit={(value) => updateAdditionalSaleRow(rowIndex, "amount", value)} />
                  </td>
                  {Number(currentYear) >= 2027 && <td aria-label={`추가매출 ${rowIndex + 1}행 매출 반영액`} className={`${tdClass} bg-sky-50/50 px-3 text-right font-semibold tabular-nums text-blue-700`}>
                    {formatNumber(annualAdditionalSalesAmount([row], Number(currentYear)))}원
                  </td>}
                  <td className={`${tdClass} p-1`}>
                    <BufferedManualInput className={manualTableTextInputClass} placeholder="내용" value={String(row.content ?? "")} onDirty={markManualInputDirty} onLiveChange={(value) => previewAdditionalSaleRow(rowIndex, "content", value)} onCommit={(value) => updateAdditionalSaleRow(rowIndex, "content", value)} />
                  </td>
                  <td className={`${tdClass} p-1`}>
                    <BufferedManualInput className={manualTableTextInputClass} placeholder="비고" value={String(row.note ?? "")} onDirty={markManualInputDirty} onLiveChange={(value) => previewAdditionalSaleRow(rowIndex, "note", value)} onCommit={(value) => updateAdditionalSaleRow(rowIndex, "note", value)} />
                  </td>
                  <td className={`${tdClass} p-1 text-center`}>
                    <button type="button" onClick={() => deleteAdditionalSaleRow(rowIndex)} className="inline-flex h-8 items-center rounded-full border border-rose-200 bg-white px-2.5 text-[11px] font-semibold text-rose-600 transition hover:bg-rose-50">삭제</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    ),
    [manualDisplayDraft.additionalSales, currentYear],
  )

  return (
    <div className="dashboard-shell min-h-screen bg-[#f6f8fc] text-slate-900"
      onDragStartCapture={view === "documents" ? undefined : preventDashboardInputDrag}
      onDropCapture={view === "documents" ? undefined : preventDashboardInputDrag}
    >
      <InputActivityNotice />
      <div className="mx-auto flex min-h-screen max-w-[1720px]">
        <button
          type="button"
          aria-label="사이드바 닫기"
          onClick={() => setIsSidebarOpen(false)}
          className={`fixed inset-0 z-30 bg-slate-950/25 transition-opacity duration-200 lg:hidden ${
            isSidebarOpen ? "opacity-100" : "pointer-events-none opacity-0"
          }`}
        />
          <aside
            className={`dashboard-sidebar fixed inset-y-0 left-0 z-40 flex w-[286px] max-w-[calc(100vw-24px)] flex-col border-r border-slate-200 bg-white px-4 py-4 shadow-xl transition-transform duration-200 lg:static lg:z-auto lg:w-[272px] lg:max-w-none lg:translate-x-0 lg:shadow-none ${
              isSidebarOpen ? "translate-x-0" : "-translate-x-full"
            }`}
          >
            <div className="relative overflow-visible px-1 pt-1">
              <div className="flex items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-2.5">
                <img
                  src="/yonhapinfomax-logo.png"
                  alt="연합인포맥스"
                  className="h-7 w-auto shrink-0 object-contain"
                />
                <div className="truncate text-[15px] font-black tracking-[-0.04em] text-slate-900">인포Biz본부</div>
                </div>
                <button
                  type="button"
                  onClick={() => setIsSidebarOpen(false)}
                  className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-500 transition hover:bg-slate-50 lg:hidden"
                  aria-label="사이드바 닫기"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {currentUser ? (
                <>
                  <div className="mt-5">
                    <button
                      type="button"
                      onClick={() => {
                        setIsUserMenuOpen((prev) => {
                          const next = !prev
                          if (!next) setIsPasswordOpen(false)
                          return next
                        })
                      }}
                      className="flex w-full items-center gap-2.5 rounded-2xl px-1 py-1.5 text-left transition hover:bg-slate-50"
                    >
                      <div className="relative flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-slate-200 bg-white text-[22px] shadow-sm">
                        {avatarLabel}
                        <span
                          className={`absolute bottom-0.5 right-0.5 h-3.5 w-3.5 rounded-full border-2 border-white ${getPresenceDotClass(currentPresenceStatus)}`}
                          aria-label={getPresenceLabel(currentPresenceStatus)}
                        />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[15px] font-black tracking-[-0.04em] text-slate-950">{currentUser.name}</div>
                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                          <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-600">
                            {currentUser.role}
                          </span>
                          <span className="rounded-full bg-blue-50 px-2.5 py-0.5 text-[11px] font-semibold text-blue-700">
                            {currentUser.teamName}
                          </span>
                        </div>
                      </div>
                      <ChevronDown
                        className={`h-4 w-4 shrink-0 text-slate-400 transition duration-200 ${isUserMenuOpen ? "rotate-180" : ""}`}
                      />
                    </button>
                  </div>

                  <div
                    className={`overflow-hidden transition-all duration-200 ease-out ${
                      isUserMenuOpen ? "mt-3 max-h-[420px] opacity-100" : "mt-0 max-h-0 opacity-0"
                    }`}
                  >
                    <div className="rounded-2xl border border-slate-200 bg-white p-2 shadow-sm">
                      <div className="space-y-1">
                        <button
                          type="button"
                          onClick={() => {
                            navigateToView("my-page")
                            setIsUserMenuOpen(false)
                            setIsPasswordOpen(false)
                            setIsSidebarOpen(false)
                          }}
                          className="flex h-11 w-full items-center gap-2.5 rounded-xl px-2 text-left text-slate-700 transition hover:bg-slate-50"
                        >
                          <UserRound className="ml-1 h-[18px] w-[18px] text-slate-400" />
                          <span className="flex-1 text-[14px] font-bold tracking-[-0.03em] text-slate-800">내 페이지</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setManualPresenceStatus((prev) => {
                              const next = prev === "away" ? null : "away"
                              if (!next) {
                                lastActivityAtRef.current = Date.now()
                              }
                              return next
                            })
                          }}
                          className="flex h-11 w-full items-center gap-2.5 rounded-xl px-2 text-left text-slate-700 transition hover:bg-slate-50"
                        >
                          <span className={`ml-1 h-2.5 w-2.5 rounded-full ${manualPresenceStatus === "away" ? "bg-amber-400" : "bg-emerald-500"}`} />
                          <span className="flex-1 text-[14px] font-bold tracking-[-0.03em] text-slate-800">
                            {manualPresenceStatus === "away" ? "자동 상태 사용" : "자리비움으로 표시"}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setPasswordMessage("")
                            setIsPasswordOpen((prev) => !prev)
                          }}
                          className="flex h-11 w-full items-center gap-2.5 rounded-xl px-2 text-left text-slate-700 transition hover:bg-slate-50"
                        >
                          <KeyRound className="ml-1 h-[18px] w-[18px] text-slate-400" />
                          <span className="flex-1 text-[14px] font-bold tracking-[-0.03em] text-slate-800">비밀번호 변경</span>
                        </button>
                        <button
                          type="button"
                          onClick={handleLogout}
                          disabled={isAccountPending}
                          className="flex h-11 w-full items-center gap-2.5 rounded-xl px-2 text-left text-slate-700 transition hover:bg-slate-50 disabled:opacity-60"
                        >
                          <LogOut className="ml-1 h-[18px] w-[18px] text-slate-400" />
                          <span className="flex-1 text-[14px] font-bold tracking-[-0.03em] text-slate-800">로그아웃</span>
                        </button>
                      </div>

                      <div
                        className={`overflow-hidden transition-all duration-200 ease-out ${
                          isPasswordOpen ? "mt-2 max-h-[260px] opacity-100" : "mt-0 max-h-0 opacity-0"
                        }`}
                      >
                        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                          <div className="flex items-center justify-between gap-3">
                            <div>
                              <div className="text-[14px] font-black tracking-[-0.03em] text-slate-950">비밀번호 변경</div>
                              <div className="mt-1 text-[11px] text-slate-500">현재 비밀번호 확인 후 새 비밀번호로 바꿉니다.</div>
                            </div>
                            <button
                              type="button"
                              onClick={() => setIsPasswordOpen(false)}
                              className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-white text-slate-500 transition hover:bg-slate-200"
                              aria-label="비밀번호 팝업 닫기"
                            >
                              <X className="h-4 w-4" />
                            </button>
                          </div>
                          <div className="mt-3 space-y-2.5">
                            <input
                              type="password"
                              value={currentPassword}
                              onChange={(event) => setCurrentPassword(event.target.value)}
                              placeholder="현재 비밀번호"
                              className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm"
                            />
                            <input
                              type="password"
                              value={nextPassword}
                              onChange={(event) => setNextPassword(event.target.value)}
                              placeholder="새 비밀번호"
                              className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm"
                            />
                            <input
                              type="password"
                              value={confirmPassword}
                              onChange={(event) => setConfirmPassword(event.target.value)}
                              placeholder="새 비밀번호 확인"
                              className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm"
                            />
                            {passwordMessage ? (
                              <div className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-700">
                                {passwordMessage}
                              </div>
                            ) : null}
                            <button
                              type="button"
                              onClick={handlePasswordChange}
                              disabled={isAccountPending}
                              className="inline-flex h-10 w-full items-center justify-center rounded-xl bg-slate-950 px-4 text-sm font-bold text-white disabled:opacity-60"
                            >
                              {isAccountPending ? "변경 중..." : "비밀번호 저장"}
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </>
              ) : null}
            </div>

          <div className="mt-5 flex-1 space-y-5">
            <div>
              <button
                type="button"
                onClick={() => setSections((prev) => ({ ...prev, dailyReport: !prev.dailyReport }))}
                className="group flex w-full items-center justify-between rounded-2xl border border-transparent px-3 py-2.5 text-[15px] font-bold text-slate-900 transition hover:border-slate-200 hover:bg-slate-50"
              >
                <span className="flex items-center gap-2.5">
                  <span className="h-2.5 w-2.5 rounded-full bg-blue-500" />
                  <span className="tracking-[-0.02em]">업무일지</span>
                </span>
                <span
                  className={`flex h-6 w-6 items-center justify-center rounded-full bg-slate-100 text-slate-400 transition ${
                    sections.dailyReport ? "rotate-180" : ""
                  } group-hover:bg-slate-200 group-hover:text-slate-500`}
                  aria-hidden="true"
                >
                  <svg viewBox="0 0 20 20" fill="none" className="h-3.5 w-3.5">
                    <path d="M5 7.5L10 12.5L15 7.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </span>
              </button>
              {sections.dailyReport && (
                <div className="mt-2 space-y-1.5">
                  {canViewDailyReport ? (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setDailyReportFocus("today")
                          setView("daily-report")
                        }}
                        className={`flex h-11 w-full items-center rounded-2xl px-4 text-left text-[15px] font-semibold ${
                          view === "daily-report" && dailyReportFocus === "today" ? "bg-blue-50 text-blue-700" : "text-slate-700 hover:bg-slate-50"
                        }`}
                      >
                        데일리 업무일지
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setDailyReportFocus("status")
                          setView("daily-report")
                        }}
                        className={`ml-4 flex h-10 w-[calc(100%-1rem)] items-center rounded-2xl px-4 text-left text-[14px] font-semibold ${
                          view === "daily-report" && dailyReportFocus === "status" ? "bg-blue-50 text-blue-700" : "text-slate-600 hover:bg-slate-50"
                        }`}
                      >
                        제출 현황
                      </button>
                    </>
                  ) : null}
                </div>
              )}
            </div>

            <div>
              <button
                type="button"
                onClick={() => setSections((prev) => ({ ...prev, performance: !prev.performance }))}
                className="group flex w-full items-center justify-between rounded-2xl border border-transparent px-3 py-2.5 text-[15px] font-bold text-slate-900 transition hover:border-slate-200 hover:bg-slate-50"
                >
                  <span className="flex items-center gap-2.5">
                    <span className="h-2.5 w-2.5 rounded-full bg-blue-500" />
                    <span className="tracking-[-0.02em]">실적 관리</span>
                  </span>
                  <span
                    className={`flex h-6 w-6 items-center justify-center rounded-full bg-slate-100 text-slate-400 transition ${
                      sections.performance ? "rotate-180" : ""
                    } group-hover:bg-slate-200 group-hover:text-slate-500`}
                    aria-hidden="true"
                  >
                    <svg viewBox="0 0 20 20" fill="none" className="h-3.5 w-3.5">
                      <path d="M5 7.5L10 12.5L15 7.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </span>
                </button>
                {sections.performance && (
                  <div className="mt-2 space-y-1.5">
                    {canViewWeeklyReport ? (
                      <button
                        type="button"
                        onClick={() => setView("weekly-report")}
                        className={`flex h-11 w-full items-center rounded-2xl px-4 text-left text-[15px] font-semibold ${
                          view === "weekly-report" ? "bg-blue-50 text-blue-700" : "text-slate-700 hover:bg-slate-50"
                        }`}
                      >
                        {viewTitles["weekly-report"]}
                      </button>
                    ) : null}
                    {canViewManualInput ? (
                      <button
                        type="button"
                        onClick={() => setView("manual-input")}
                        className={`ml-4 flex h-10 w-[calc(100%-1rem)] items-center rounded-2xl px-4 text-left text-[14px] font-semibold ${
                          view === "manual-input" ? "bg-blue-50 text-blue-700" : "text-slate-600 hover:bg-slate-50"
                        }`}
                      >
                        수동 입력 리스트
                      </button>
                    ) : null}
                    {canViewContracts ? (
                      <button
                        type="button"
                        onClick={() => setView("contracts")}
                        className={`flex h-11 w-full items-center rounded-2xl px-4 text-left text-[15px] font-semibold ${
                          view === "contracts" ? "bg-blue-50 text-blue-700" : "text-slate-700 hover:bg-slate-50"
                        }`}
                      >
                        {viewTitles.contracts}
                      </button>
                    ) : null}
                    {canViewWeeklySelection ? (
                      <button
                        type="button"
                        onClick={() => setView("weekly-selection")}
                        className={`flex h-11 w-full items-center rounded-2xl px-4 text-left text-[15px] font-semibold ${
                          view === "weekly-selection" ? "bg-blue-50 text-blue-700" : "text-slate-700 hover:bg-slate-50"
                        }`}
                      >
                        {viewTitles["weekly-selection"]}
                      </button>
                    ) : null}
                    {canViewTypeAnalysis ? (
                      <button
                        type="button"
                        onClick={() => setView("type-analysis")}
                        className={`flex h-11 w-full items-center rounded-2xl px-4 text-left text-[15px] font-semibold ${
                          view === "type-analysis" ? "bg-blue-50 text-blue-700" : "text-slate-700 hover:bg-slate-50"
                        }`}
                      >
                        {viewTitles["type-analysis"]}
                      </button>
                    ) : null}
                    {canViewCollections ? (
                      <button
                        type="button"
                        onClick={() => {
                          setCollectionTab("integrated")
                          setView("collection")
                        }}
                        className={`flex h-11 w-full items-center rounded-2xl px-4 text-left text-[15px] font-semibold ${
                          view === "collection" ? "bg-blue-50 text-blue-700" : "text-slate-700 hover:bg-slate-50"
                        }`}
                      >
                        {viewTitles.collection}
                      </button>
                    ) : null}
                    {canViewOptionDashboard ? (
                      <button
                        type="button"
                        onClick={() => setView("option-dashboard")}
                        className={`flex h-11 w-full items-center rounded-2xl px-4 text-left text-[15px] font-semibold ${
                          view === "option-dashboard" ? "bg-blue-50 text-blue-700" : "text-slate-700 hover:bg-slate-50"
                        }`}
                      >
                        {viewTitles["option-dashboard"]}
                      </button>
                    ) : null}
                  </div>
                )}
            </div>

            <div>
              <button
                type="button"
                onClick={() => setSections((prev) => ({ ...prev, termination: !prev.termination }))}
                className="group flex w-full items-center justify-between rounded-2xl border border-transparent px-3 py-2.5 text-[15px] font-bold text-slate-900 transition hover:border-slate-200 hover:bg-slate-50"
              >
                <span className="flex items-center gap-2.5">
                  <span className="h-2.5 w-2.5 rounded-full bg-blue-500" />
                  <span className="tracking-[-0.02em]">해지 관리</span>
                </span>
                <span
                  className={`flex h-6 w-6 items-center justify-center rounded-full bg-slate-100 text-slate-400 transition ${
                    sections.termination ? "rotate-180" : ""
                  } group-hover:bg-slate-200 group-hover:text-slate-500`}
                  aria-hidden="true"
                >
                  <svg viewBox="0 0 20 20" fill="none" className="h-3.5 w-3.5">
                    <path d="M5 7.5L10 12.5L15 7.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </span>
              </button>
              {sections.termination && (
                <div className="mt-2 space-y-1.5">
                  {canViewTermination ? (
                    <button
                      type="button"
                      onClick={() => setView("termination")}
                      className={`flex h-11 w-full items-center rounded-2xl px-4 text-left text-[15px] font-semibold ${
                        view === "termination" ? "bg-blue-50 text-blue-700" : "text-slate-700 hover:bg-slate-50"
                      }`}
                    >
                      해지 진행사항
                    </button>
                  ) : null}
                </div>
              )}
            </div>

            {currentUser ? (
              <div>
                <div className="flex items-center gap-2.5 px-3 py-2.5 text-[15px] font-bold text-slate-900">
                  <span className="h-2.5 w-2.5 rounded-full bg-blue-500" />영업지원
                </div>
                {canViewSalesWatch && <button type="button" onClick={() => { navigateToView("sales-watch"); setIsSidebarOpen(false) }} className={`mt-2 flex h-11 w-full items-center rounded-2xl px-4 text-left text-[15px] font-semibold ${view === "sales-watch" ? "bg-blue-50 text-blue-700" : "text-slate-700 hover:bg-slate-50"}`}>{viewTitles["sales-watch"]}</button>}
                <button type="button" onClick={() => { navigateToView("documents"); setIsSidebarOpen(false) }}
                  className={`mt-2 flex h-11 w-full items-center rounded-2xl px-4 text-left text-[15px] font-semibold ${view === "documents" ? "bg-blue-50 text-blue-700" : "text-slate-700 hover:bg-slate-50"}`}>
                  보고서 작성
                </button>
              </div>
            ) : null}


            {canViewAdminPage ? (
              <div>
                <div className="mb-2 px-3 text-[12px] font-bold uppercase tracking-[0.16em] text-slate-400">
                  관리자
                </div>
                <button
                  type="button"
                  onClick={() => {
                    navigateToView("admin-page")
                    setIsSidebarOpen(false)
                  }}
                  className={`flex h-11 w-full items-center rounded-2xl px-4 text-left text-[15px] font-semibold transition ${
                    view === "admin-page" ? "bg-blue-50 text-blue-700" : "text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  관리자페이지
                </button>
              </div>
            ) : null}

          </div>

          {currentUser ? (
            <div className="mt-auto px-1 pt-6">
              <div className="flex h-[220px] flex-col overflow-hidden rounded-[24px] border border-slate-200 bg-white px-4 py-4 shadow-sm">
                <div role="tablist" aria-label="접속 및 일간 활동" className="mb-3 grid shrink-0 grid-cols-2 border-b border-slate-100">
                  {([ ["people", "접속 인원"], ["activity", "활동 로그"] ] as const).map(([key, label]) => (
                    <button key={key} type="button" role="tab" aria-selected={presencePanelTab === key}
                      onClick={() => setPresencePanelTab(key)}
                      className={`min-w-0 border-b-2 pb-2 text-[12px] font-bold ${presencePanelTab === key ? "border-blue-600 text-blue-700" : "border-transparent text-slate-500"}`}>
                      {label}
                    </button>
                  ))}
                </div>
                <div role="tabpanel" aria-label={presencePanelTab === "people" ? "접속 인원" : "활동 로그"} className="min-h-0 flex-1 overflow-y-auto">
                {presencePanelTab === "people" ? <>
                <div className="space-y-3">
                  <div className="min-w-0">
                    <div className="mt-1 text-[12px] font-semibold text-emerald-600">
                      {activePresenceUsers.length}명 접속 중
                    </div>
                  </div>
                  <div className="flex min-w-0 items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setIsPresenceListOpen((prev) => !prev)}
                      className="inline-flex h-8 min-w-0 flex-1 items-center justify-center gap-1 rounded-full bg-slate-50 px-2.5 text-[12px] font-semibold text-slate-500 transition hover:bg-slate-100"
                    >
                      <span className="truncate">전체 보기</span>
                      <ChevronDown
                        className={`h-3.5 w-3.5 shrink-0 transition duration-200 ${isPresenceListOpen ? "rotate-180" : ""}`}
                      />
                    </button>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setIsPresenceListOpen((prev) => !prev)}
                  className="mt-4 block w-full overflow-hidden rounded-2xl bg-slate-50/70 px-3 py-3 text-left transition hover:bg-slate-100"
                >
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    {visiblePresenceUsers.length ? (
                      visiblePresenceUsers.map((user) => {
                        const label = String(user.avatarEmoji || "").trim() || String(user.userName || "").slice(0, 1)
                        return (
                          <span
                            key={user.userId}
                            className="relative inline-flex min-w-0"
                            title={`${user.userName} · ${user.teamName || "팀 미지정"}`}
                          >
                            <span
                              className={`relative inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border ${user.color.bg} ${user.color.text} ${user.color.border} text-[16px] font-black shadow-sm`}
                            >
                              {label}
                              <span
                                className={`absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full border-2 border-white ${getPresenceDotClass(user.status)}`}
                              />
                            </span>
                          </span>
                        )
                      })
                    ) : (
                      <span className="text-[13px] font-medium text-slate-400">현재 접속 중인 사용자가 없습니다.</span>
                    )}
                    {hiddenPresenceCount > 0 ? (
                      <span className="inline-flex h-9 min-w-9 shrink-0 items-center justify-center rounded-full border border-slate-200 bg-white px-2 text-[12px] font-bold text-slate-600 shadow-sm">
                        +{hiddenPresenceCount}
                      </span>
                    ) : null}
                  </div>
                </button>

                <div
                  className={`overflow-hidden transition-all duration-200 ease-out ${
                    isPresenceListOpen ? "mt-4 max-h-[420px] opacity-100" : "mt-0 max-h-0 opacity-0"
                  }`}
                >
                  <div className="border-t border-slate-100 pt-3">
                    <div className="max-h-[320px] space-y-2 overflow-y-auto pr-1">
                      {presenceUsers.map((user) => {
                        const label = String(user.avatarEmoji || "").trim() || String(user.userName || "").slice(0, 1)
                        return (
                          <div
                            key={user.userId}
                            className="flex items-start gap-3 rounded-2xl border border-slate-100 bg-slate-50/80 px-3 py-2.5"
                            title={`${user.userName} · ${user.teamName || "팀 미지정"}`}
                          >
                            <div
                              className={`relative mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full border ${user.color.border} ${user.color.bg} ${user.color.text} text-[18px] font-black`}
                            >
                              {label}
                              <span
                                className={`absolute bottom-0 right-0 h-3 w-3 rounded-full border-2 border-white ${getPresenceDotClass(user.status)}`}
                              />
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="text-[14px] font-bold tracking-[-0.03em] text-slate-900">
                                <span className="block break-keep pr-1">
                                  {user.userName}
                                </span>
                              </div>
                              <div className="mt-1 flex min-w-0 flex-wrap items-center gap-1.5 text-[12px] text-slate-500">
                                <span className="min-w-0 max-w-full truncate">{user.teamName || "팀 미지정"}</span>
                                <span className="inline-flex shrink-0 whitespace-nowrap rounded-full bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-500">
                                  {getPresenceLabel(user.status)}
                                </span>
                                {user.currentPage ? <span className="min-w-0 max-w-full truncate">{user.currentPage}</span> : null}
                              </div>
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  </div>
                </div>
                </> : <>
                  <div className="mb-2 text-[11px] font-semibold text-slate-500">오늘 · {activityScope === "all" ? "전체 등록 기록" : "내 등록 기록"} · 최근 {dailyActivities.length}건</div>
                  {dailyActivities.length ? dailyActivities.map(activity => (
                    <div key={activity.id} className="border-b border-slate-100 py-2 last:border-0">
                      <div className="flex min-w-0 items-center justify-between gap-2 text-[11px]">
                        <span className="truncate font-bold text-slate-800">{activity.actorName}</span>
                        <time className="shrink-0 tabular-nums text-slate-400" dateTime={activity.createdAt}>{new Date(activity.createdAt).toLocaleTimeString("ko-KR", { timeZone: "Asia/Seoul", hour: "2-digit", minute: "2-digit", hour12: false })}</time>
                      </div>
                      <div className={`mt-0.5 break-words text-[12px] ${activity.success ? "text-slate-600" : "text-rose-600"}`}>{activity.label}</div>
                      {activity.detail && <div className="mt-0.5 break-words text-[11px] text-slate-600">{activity.detail}</div>}
                    </div>
                  )) : <p className="py-5 text-center text-[12px] text-slate-500">오늘 기록된 신규계약·해지 등록이 없습니다.</p>}
                </>}
                </div>
              </div>
            </div>
          ) : null}
        </aside>

        <main className="min-w-0 flex-1 px-3 py-3 sm:px-4 sm:py-4 lg:px-5 lg:py-5">
          <div className={`${cardClass} dashboard-header ${view === "daily-report" ? "mb-3 px-5 py-3" : "mb-5 px-5 py-4"} flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between`}>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setIsSidebarOpen(true)}
                className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border border-slate-200 bg-white text-slate-600 transition hover:bg-slate-50 lg:hidden"
                aria-label="사이드바 열기"
              >
                <Menu className="h-5 w-5" />
              </button>
              <h1 className={`${view === "daily-report" ? "text-[18px]" : "text-[20px]"} font-black tracking-[-0.04em] text-slate-950`}>{viewTitles[view]}</h1>
            </div>
            <div className="dashboard-header-actions flex flex-wrap items-center justify-start gap-2 sm:justify-end sm:gap-3">
              {headerActions || (view === "manual-input" && <AnnualReportSettings year={Number(initialData?.annual?.selectedYear || initialData?.ui?.reportingYear || currentYear)} beforeAction={canChangeAnnualReport} onYearChange={onReportYearChange} />)}
              <UpdateTimestampBadge value={currentMenuUpdatedAt} />
              {showHeaderSave && (
                <button
                  type="button"
                  onClick={handleSaveCurrentView}
                  disabled={!hasUnsavedChanges || isSavingDashboard}
                  title="저장"
                  aria-label="저장"
                  className={`inline-flex h-11 items-center gap-2 rounded-2xl px-4 text-[14px] font-bold transition ${
                    hasUnsavedChanges && !isSavingDashboard
                      ? "bg-blue-600 text-white shadow-[0_10px_22px_rgba(37,99,235,0.22)] hover:bg-blue-700"
                      : "border border-slate-200 bg-slate-100 text-slate-400"
                  }`}
                >
                  <SaveIcon className={isSavingDashboard && hasUnsavedChanges ? "h-5 w-5 animate-pulse" : "h-5 w-5"} />
                  <span>저장</span>
                </button>
              )}
              {view === "weekly-report" && (
                <button
                  type="button"
                  onClick={handleWeeklyReportPrint}
                  title="PDF 출력"
                  aria-label="PDF 출력"
                  className="inline-flex h-11 items-center gap-2 rounded-2xl border border-rose-100 bg-white px-4 text-[14px] font-bold text-rose-600 shadow-sm transition hover:border-rose-200 hover:bg-rose-50"
                >
                  <PdfIcon className="h-5 w-5" />
                  <span>PDF</span>
                </button>
              )}
              {view !== "daily-report" && view !== "admin-page" && view !== "my-page" ? (
                <>
                  {["manual-input", "weekly-report", "type-analysis"].includes(view) ? (
                    <select aria-label="보고서 연도" value={currentYear} className="h-11 rounded-2xl border border-slate-200 bg-white px-4 text-[15px] font-semibold text-slate-700" onChange={(event) => {
                      if (!canChangeAnnualReport()) return
                      if (onReportYearChange) { void onReportYearChange(Number(event.target.value)); return }
                      const url = new URL(location.href)
                      url.searchParams.set("view", view)
                      url.searchParams.set("reportYear", event.target.value)
                      location.assign(url.href)
                    }}>
                      {(initialData?.annual?.years || [String(currentYear)]).map((year: string) => <option key={year} value={year}>{year}년도{Number(year) !== Number(initialData?.annual?.activeYear || currentYear) ? " · 읽기전용" : ""}</option>)}
                    </select>
                  ) : view === "collection" ? (
                    <div className="inline-flex h-11 items-center rounded-2xl border border-slate-200 bg-white px-4 text-[15px] font-semibold text-slate-700">{currentYear}년도</div>
                  ) : null}
                  <button
                    type="button"
                    onClick={handleUndoLastAction}
                    className="h-11 rounded-2xl border border-slate-200 bg-white px-4 text-[14px] font-semibold text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                    disabled={readOnly || !historyStack.length || isPending}
                  >
                    이전 작업 되돌리기
                  </button>
                </>
              ) : null}
            </div>
          </div>

          <ReportReadonlyBoundary readOnly={readOnly}>
          {view === "daily-report" && (
            <DailyReportPage
              currentUser={{
                id: currentUser?.id || "",
                name: currentUser?.name || "",
                role: currentUser?.role || "",
                teamName: currentUser?.teamName || "",
                avatarEmoji: currentUser?.avatarEmoji || null,
              }}
              directoryUsers={Array.isArray(directoryUsers) ? directoryUsers : []}
              reportState={normalizedDailyReport}
              currentDate={dailyReportDate}
              focus={dailyReportFocus}
              lastUpdatedText={formatLastUpdated(currentMenuUpdatedAt)}
              presenceUsers={(Array.isArray(presenceUsers) ? presenceUsers : []).map((user) => ({
                userId: user.userId,
                userName: user.userName,
                teamName: user.teamName,
                status: user.status,
              }))}
              onSaveState={persistDailyReportState}
            />
          )}

          {view === "documents" && currentUser ? <DocumentWorkspace key={currentUser.id} author={currentUser.name} userId={currentUser.id} department={currentUser.teamName} /> : null}
          {view === "sales-watch" && currentUser ? <SalesWatchPreview embedded currentUser={{ id: currentUser.id, name: currentUser.name, role: currentUser.permissionRole || "", assignedIndustries: currentUser.assignedIndustries || [] }} /> : null}
          {view === "my-page" && currentUser && personalDashboardData ? (
            <PersonalDashboard
              embedded
              currentUser={{
                id: currentUser.id,
                name: currentUser.name,
                role: currentUser.role,
                teamName: currentUser.teamName,
                avatarEmoji: currentUser.avatarEmoji || null,
                color:
                  currentUser.color || {
                    bg: "bg-slate-100",
                    text: "text-slate-700",
                    border: "border-slate-200",
                    hex: "#475569",
                  },
                assignedIndustries: currentUser.assignedIndustries || [],
                testIdEntries: currentUser.testIdEntries || [],
              }}
              data={personalDashboardData}
              onContractCreated={(result) => {
                const createdContract = result?.contract || {}
                const createdId = String(createdContract?.id || "")
                const mergedData = result?.data
                  ? {
                      ...(pendingDataRef.current || data),
                      ...result.data,
                    }
                  : pendingDataRef.current || data
                setData(mergedData)
                pendingDataRef.current = mergedData
                clearDirtyViews(["contracts"])
                scheduleLocalDashboardCache(mergedData)
                setContractQuery(String(createdContract?.idCode || ""))
                setContractStatusFilter("all")
                setContractReplacementFilter("all")
                setContractMonthFilter("all")
                setContractSort({ key: "registrationDate", dir: "desc" })
                if (createdId) {
                  flashRecentRow(setRecentContractId, createdId)
                }
                navigateToView("contracts")
              }}
            />
          ) : null}

          {view === "admin-page" && currentUser ? (
            <AdminConsole
              embedded
              currentUser={{
                id: currentUser.id,
                name: currentUser.name,
                role: currentUser.role,
                teamName: currentUser.teamName,
                avatarEmoji: currentUser.avatarEmoji || null,
                color:
                  currentUser.color || {
                    bg: "bg-slate-100",
                    text: "text-slate-700",
                    border: "border-slate-200",
                    hex: "#475569",
                  },
              }}
              permissions={permissions || {}}
            />
          ) : null}

          {view === "weekly-report" && (
            <div className="weekly-report-print space-y-4">
              <section className="print-report-cover hidden print:block">
                <div className="print-report-header-row">
                  <div className="print-report-spacer" />
                </div>
                <div className="print-report-title-row">
                  <div className="print-report-title">주간실적보고</div>
                  <div className="print-report-meta">
                    <div>인포Biz본부</div>
                    <div>{displayBaseDate}</div>
                  </div>
                </div>
              </section>

              <section className={`${cardClass} p-5 print-report-sheet-section`}>
                <div className="mb-1.5 border border-slate-200 bg-slate-50/70 px-3 py-2 print-revenue-meta">
                  <div className="print-revenue-strip">
                    <div className="print-revenue-copy">
                      <div className="print-revenue-kpis">
                        <div className="print-revenue-kpi">
                          <div className="print-revenue-kpi-label">{revenueHeaderMetric.label}</div>
                          <div className="print-revenue-kpi-value">{revenueHeaderMetric.value}</div>
                        </div>
                        <div className="print-revenue-kpi">
                          <div className="print-revenue-kpi-label">{revenueSubtitleMetricOne.label}</div>
                          <div className="print-revenue-kpi-value">{revenueSubtitleMetricOne.value}</div>
                        </div>
                        <div className="print-revenue-kpi">
                          <div className="print-revenue-kpi-label">{revenueSubtitleMetricTwo.label}</div>
                          <div className="print-revenue-kpi-value">{revenueSubtitleMetricTwo.value}</div>
                        </div>
                      </div>
                    </div>
                  </div>
                  <div className="print-revenue-note">
                    <div className="print-revenue-note-block">
                      <div className="print-revenue-note-value">
                        <div>{revenueNoteParts.primary}</div>
                        {revenueNoteParts.secondary ? <div>{revenueNoteParts.secondary}</div> : null}
                      </div>
                    </div>
                  </div>
                </div>
                <div className="contract-section-wrap mt-4 mb-4">
                  <div className="mb-3 text-[18px] font-bold report-section-title">계약 내역</div>
                  <div className="overflow-hidden rounded-2xl border border-slate-200">
                    <table className={`${weeklyReportTableClass} print-contract-table`}>
                      <thead><tr>{["회사명","부서","아이디","업종","계약월","계약서 회수","미회수"].map((head)=><th key={head} className={weeklyThClass}>{head}</th>)}</tr></thead>
                      <tbody>
                        {includedContracts.length ? includedContracts.map((row: any) => (
                          <tr key={row.id}>
                          <td className={weeklyTdClass}>{row.companyName}</td>
                          <td className={weeklyTdClass}>{row.departmentName}</td>
                            <td className={weeklyTdClass}>{row.idCode}</td>
                            <td className={weeklyTdClass}>{row.industry}</td>
                            <td className={weeklyTdClass}>{row.contractMonth}</td>
                            <td className={weeklyTdClass}>{row.documentStatus === "회수" ? "o" : ""}</td>
                            <td className={weeklyTdClass}>{row.documentStatus === "미회수" ? "o" : ""}</td>
                          </tr>
                        )) : <tr><td className={weeklyTdClass} colSpan={7}>금주 반영 계약이 없습니다.</td></tr>}
                      </tbody>
                    </table>
                  </div>
                </div>
                <div className="overflow-hidden rounded-2xl border border-slate-200">
                  <table className={`${weeklyReportTableClass} print-revenue-table`}>
                    <thead><tr>{["구분(월)","1월","2월","3월","4월","5월","6월","7월","8월","9월","10월","11월","12월","합계"].map((head)=><th key={head} className={weeklyThClass}>{head}</th>)}</tr></thead>
                    <tbody>
                      {reportRevenueRows.map((row: any) => {
                        const total = (row.months || []).reduce((sum: number, value: number) => sum + toNumber(value), 0)
                        return (
                          <tr key={row.key}>
                            <td className={`${weeklyTdClass} font-semibold`}>{row.label}</td>
                            {(row.months || []).map((monthValue: number, index: number) => <td key={`${row.key}-${index}`} className={weeklyTdClass}>{formatNumber(monthValue)}</td>)}
                            <td className={`${weeklyTdClass} font-semibold`}>{formatNumber(total)}</td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              </section>

              <section className={`${cardClass} p-5 print-report-sheet-section print-gap-after`}>
                <div className="overflow-hidden rounded-2xl border border-slate-200">
                  <table className={`${weeklyReportTableClass} print-combined-summary-table`}>
                    <colgroup>
                      <col style={{ width: "16%" }} />
                      <col style={{ width: "11%" }} />
                      <col style={{ width: "7.5%" }} />
                      <col style={{ width: "7.5%" }} />
                      <col style={{ width: "11.5%" }} />
                      <col style={{ width: "7.5%" }} />
                      <col style={{ width: "7.5%" }} />
                      <col style={{ width: "31.5%" }} />
                    </colgroup>
                    <tbody>
                      <tr>
                        <th className={`${weeklyThClass} font-bold`} rowSpan={2}>단말기 순증 및 해지</th>
                        <th className={weeklyThClass}>주간순증 합계</th>
                        <th className={weeklyThClass}>신규계약</th>
                        <th className={weeklyThClass}>해지계약</th>
                        <th className={weeklyThClass}>누적순증 합계</th>
                        <th className={weeklyThClass}>신규계약</th>
                        <th className={weeklyThClass}>계약해지</th>
                        <th className={weeklyThClass}>총 계약대수</th>
                      </tr>
                      <tr>
                        <td className={`${weeklyTdClass} font-bold text-slate-800 print-no-highlight`} style={{ backgroundColor: "#fffbeb" }}>{formatNumber(reportSummary?.weeklyNetUnits)}대</td>
                        <td className={`${weeklyTdClass} font-bold text-slate-800 print-no-highlight`} style={{ backgroundColor: "#fffbeb" }}>{formatNumber(reportSummary?.weeklyNewContracts)}대</td>
                        <td className={`${weeklyTdClass} font-bold text-slate-800 print-no-highlight`} style={{ backgroundColor: "#fffbeb" }}>{formatNumber(reportSummary?.weeklyTerminationContracts)}대</td>
                        <td className={`${weeklyTdClass} font-semibold`}>{formatNumber(reportSummary?.cumulativeNetUnits)}대</td>
                        <td className={`${weeklyTdClass} font-semibold`}>{formatNumber(reportSummary?.cumulativeNewContracts)}대</td>
                        <td className={`${weeklyTdClass} font-semibold`}>{formatNumber(reportSummary?.cumulativeTerminationContracts)}대</td>
                        <td className={`${weeklyTdClass} font-semibold`}>{formatNumber(reportSummary?.totalContracts)}대</td>
                      </tr>

                      <tr>
                        <th className={`${weeklyThClass} font-bold`} rowSpan={2}>경쟁사 단말기 교체 현황</th>
                        <th className={weeklyThClass}>신규계약 합계</th>
                        <th className={weeklyThClass}>타사교체</th>
                        <th className={weeklyThClass}>신규계약</th>
                        <th className={weeklyThClass} colSpan={4}>단말 교체 현황</th>
                      </tr>
                      <tr>
                        <td className={`${weeklyTdClass} bg-amber-50 font-semibold text-slate-900`}>{formatNumber(reportSummary?.newContractTotal)}대</td>
                        <td className={`${weeklyTdClass} font-semibold`}>{formatNumber(reportSummary?.competitorReplacement)}대</td>
                        <td className={`${weeklyTdClass} font-semibold`}>{formatNumber(reportSummary?.newReplacement)}대</td>
                        <td className={`${weeklyTdClass} px-3 text-center text-[13px] leading-snug whitespace-normal break-keep print-summary-detail-cell`} colSpan={4}>{reportSummary?.competitorStatus || ""}</td>
                      </tr>

                      <tr>
                        <th className={`${weeklyThClass} font-bold`} rowSpan={2}>해지대기 및 청구보류</th>
                        <th className={weeklyThClass}>해지보류 합계</th>
                        <th className={weeklyThClass}>해지대기</th>
                        <th className={weeklyThClass}>청구보류</th>
                        <th className={weeklyThClass} colSpan={4}>해지 진행 현황</th>
                      </tr>
                      <tr>
                        <td className={`${weeklyTdClass} bg-amber-50 font-semibold text-slate-900`}>{formatNumber(reportSummary?.holdTotal)}대</td>
                        <td className={`${weeklyTdClass} font-semibold`}>{formatNumber(reportSummary?.holdPending)}대</td>
                        <td className={`${weeklyTdClass} font-semibold`}>{formatNumber(reportSummary?.billingHold)}대</td>
                        <td className={`${weeklyTdClass} px-3 text-center text-[13px] leading-snug whitespace-normal break-keep print-summary-detail-cell`} colSpan={4}>{reportSummary?.holdStatus || ""}</td>
                      </tr>

                      <tr>
                        <th className={`${weeklyThClass} font-bold`} rowSpan={2}>단말기 해지 유형</th>
                        <th className={weeklyThClass}>단말해지 합계</th>
                        <th className={weeklyThClass}>계약해지</th>
                        <th className={weeklyThClass}>타사교체</th>
                        <th className={weeklyThClass} colSpan={4}>타사 교체 현황</th>
                      </tr>
                      <tr>
                        <td className={`${weeklyTdClass} bg-amber-50 font-semibold text-slate-900`}>{formatNumber(reportSummary?.terminationTypeTotal)}대</td>
                        <td className={`${weeklyTdClass} font-semibold`}>{formatNumber(reportSummary?.contractTermination)}대</td>
                        <td className={`${weeklyTdClass} font-semibold`}>{formatNumber(reportSummary?.competitorTermination)}대</td>
                        <td className={`${weeklyTdClass} px-3 text-center text-[13px] leading-snug whitespace-normal break-keep print-summary-detail-cell`} colSpan={4}>{reportSummary?.competitorTerminationStatus || ""}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </section>

              <section className={`${cardClass} p-5 space-y-3 print-report-sheet-section print-tight print-gap-after`}>
                <div className="text-[18px] font-bold report-section-title">{currentYear}년 판매 목표 (단말기 목표 {toNumber(reportGoalRows[12]?.targetContracts).toLocaleString("ko-KR")}대, 순증 {toNumber(reportGoalRows[12]?.netTarget).toLocaleString("ko-KR")}대)</div>
                <div className="overflow-hidden rounded-2xl border border-slate-200">
                  <table className={`${weeklyReportTableClass} print-goal-table`}>
                    <thead>
                      <tr>{["구분(월)", "순증", "목표계약대수", "분기순증목표", "월간실적", "분기실적", "목표대비 달성현황"].map((head) => <th key={head} className={weeklyThClass}>{head}</th>)}</tr>
                    </thead>
                    <tbody>
                      {reportGoalRows.map((row: any, index: number) => {
                        const isTotalRow = row.month === "합계"
                        const isQuarterGroupStart = index < 12 && index % 3 === 0
                        const shouldRenderQuarterValue = isTotalRow || index >= 12 || isQuarterGroupStart
                        const quarterRowSpan = !isTotalRow && index < 12 ? 3 : undefined
                        return (
                          <tr key={`${row.month}-${index}`}>
                            <td className={`${weeklyTdClass} ${isTotalRow ? "font-bold text-slate-900" : ""}`}>{row.month}</td>
                            <td className={`${weeklyTdClass} ${isTotalRow ? "font-bold text-slate-900" : ""}`}>{formatNumber(row.netTarget)}</td>
                            <td className={`${weeklyTdClass} ${isTotalRow ? "font-bold text-slate-900" : ""}`}>{formatNumber(row.targetContracts)}</td>
                            {shouldRenderQuarterValue ? (
                              <td
                                rowSpan={quarterRowSpan}
                                className={`${weeklyTdClass} ${isTotalRow ? "font-bold text-slate-900" : ""} ${!isTotalRow ? "align-middle" : ""}`}
                              >
                                {formatNumber(row.quarterNetTarget)}
                              </td>
                            ) : null}
                            <td className={`${weeklyTdClass} ${isTotalRow ? "font-bold text-slate-900" : ""}`}>{formatNumber(row.monthlyActual)}</td>
                            {shouldRenderQuarterValue ? (
                              <td
                                rowSpan={quarterRowSpan}
                                className={`${weeklyTdClass} ${isTotalRow ? "font-bold text-slate-900" : ""} ${!isTotalRow ? "align-middle" : ""}`}
                              >
                                {formatNumber(row.quarterActual)}
                              </td>
                            ) : null}
                            {shouldRenderQuarterValue ? (
                              <td
                                rowSpan={quarterRowSpan}
                                className={`${weeklyTdClass} ${isTotalRow ? "font-bold text-slate-900" : ""} ${!isTotalRow ? "align-middle" : ""}`}
                              >
                                {formatNumber(row.gap)}
                              </td>
                            ) : null}
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              </section>

              <section className={`${cardClass} p-5 space-y-3 print-report-sheet-section print-tight`}>
                <div className="text-[18px] font-bold report-section-title">유료 옵션 정보</div>
                <div className="overflow-hidden rounded-2xl border border-slate-200">
                  <table className={`${weeklyReportTableClass} print-industry-table print-paid-option-table`}>
                    <thead>
                      <tr>
                        {paidOptionColumns.map((column) => (
                          <th key={`paid-option-title-${column.id}`} className={weeklyThClass}>
                            {column.title}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        {paidOptionColumns.map((column) => (
                          <td key={`paid-option-total-${column.id}`} className={`${weeklyTdClass} font-semibold`}>
                            {column.total}
                          </td>
                        ))}
                      </tr>
                    </tbody>
                  </table>
                </div>
              </section>
              <section className={`${cardClass} p-5 space-y-3 print-report-sheet-section`}>
                <div className="overflow-hidden rounded-2xl border border-slate-200">
                  <table className={`${weeklyReportTableClass} print-industry-table print-termination-table`}>
                    <thead>
                      <tr>
                        <th colSpan={reportTerminationColumns.length + 1} className={`${weeklyThClass} bg-white px-4 text-left text-[18px] font-bold text-slate-900`}>
                          {currentYear}년 해지 현황 ({String(displayBaseDate || "").replace(/^\d{4}-(\d{2})-(\d{2})$/, "$1/$2")} 기준)
                        </th>
                      </tr>
                      <tr>
                        {["구분", ...reportTerminationColumns].map((head) => (
                          <th key={head} className={weeklyThClass}>{head}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {reportTerminationRows.map((row) => (
                        <tr key={row.label}>
                          <td className={`${weeklyTdClass} whitespace-nowrap text-center font-bold`}>{row.label}</td>
                          {row.values.map((value, index) => {
                            const column = reportTerminationColumns[index]
                            const isTotalColumn = column === "합계"
                            const totalValue = isTotalColumn
                              ? String(value ?? "").trim() || computeTerminationRowTotal((row.values || []).slice(0, reportTerminationColumns.length - 1))
                              : value
                            return (
                              <td key={`${row.label}-${column}`} className={`${weeklyTdClass} ${row.label === "비율" ? "font-semibold" : ""}`}>
                                {totalValue}
                              </td>
                            )
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              <section className={`${cardClass} p-5 space-y-3 print-report-sheet-section`}>
                <div className="overflow-hidden rounded-2xl border border-slate-200">
                  <table className={`${weeklyReportTableClass} print-industry-table print-industry-summary-table`}>
                    <thead>
                      <tr>
                        <th colSpan={reportIndustryColumns.length + 1} className={`${weeklyThClass} bg-white px-4 text-left text-[18px] font-bold text-slate-900`}>
                          {replaceDivisionName(`정보사업본부 업종별 실적 현황 (${String(displayBaseDate || "").replace(/^\d{4}-(\d{2})-(\d{2})$/, "$1/$2")} 기준)`)}
                        </th>
                      </tr>
                      <tr>
                        {["구분", ...reportIndustryColumns].map((head) => (
                          <th key={head} className={weeklyThClass}>{head}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {reportIndustryRows.map((row) => (
                        <tr key={row.label}>
                          <td className={`${weeklyTdClass} whitespace-nowrap text-center font-bold`}>{row.label}</td>
                          {row.values.map((value, index) => {
                            const column = reportIndustryColumns[index]
                            const isTotalColumn = column === "합계"
                            const totalValue = isTotalColumn
                              ? computeIndustryRowTotal((row.values || []).slice(0, reportIndustryColumns.length - 1))
                              : value
                            return (
                              <td key={`${row.label}-${column}`} className={weeklyTdClass}>
                                {totalValue}
                              </td>
                            )
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

            </div>
          )}

          {((view === "contracts" && canViewContracts) || (view === "termination" && canViewTermination)) && (
            <ContractWorkbookPanel key={view} initialKind={view === "contracts" ? "contracts" : "termination"}
              canViewArchives={canViewContractSnapshots} canUpload={canViewContractSnapshots && canEditContracts && (view === "contracts" || hasAccess("terminationManagement", "edit"))}
              saving={!!dirtyViews.termination || isSavingDashboard}
              onPendingSaved={termination => {
                const next = { ...(pendingDataRef.current || data), termination }
                pendingDataRef.current = next
                setData(next)
                setTerminationQuery("")
                setTerminationReasonFilter("all")
                setTerminationDateFilter("all")
                setHoldQuery("")
                setHoldReceivedDateFilter("all")
                setHoldEndDateFilter("all")
              }}
              currentRows={view === "contracts" ? { contracts: sortedContracts } : { termination: terminationItems, hold: filteredHoldItems }} />
          )}
          {view === "contracts" && (
            <div className={`${cardClass} p-5`}>
              <div className="mb-3 flex items-center justify-between">
                <div className="text-[18px] font-bold">신규계약 리스트</div>
                <div className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white/80 px-3.5 py-1.5 text-[13px] font-semibold text-slate-500 shadow-[0_1px_2px_rgba(15,23,42,0.06)]">
                  <span>총</span>
                  <span className="text-[16px] font-extrabold text-blue-600">
                    {formatNumber(contracts.length)}
                  </span>
                  <span>건</span>
                </div>
              </div>
              <div className="mb-4 grid items-stretch gap-3 xl:grid-cols-2">
                <div className="flex h-full flex-col rounded-2xl border border-slate-200 bg-slate-50 p-2.5">
                  <div className="mb-1.5 text-[13px] font-bold text-slate-900">월별 실적 통계</div>
                  <div className="h-full overflow-hidden rounded-xl border border-slate-200 bg-white">
                    <table className="w-full table-fixed text-[13px]">
                      {contractMonthRows.map((chunk, rowIndex) => (
                        <tbody key={`contract-month-block-${rowIndex}`}>
                          <tr>
                            {chunk.map((row) => {
                              const isCurrent = row.sortKey === currentMonthKey
                              return (
                                <th
                                  key={`contract-month-label-${row.label}`}
                                  className={`border-b border-slate-200 px-2 py-2 text-center text-[12px] font-semibold ${
                                    isCurrent ? "bg-blue-50 text-blue-700" : "bg-slate-50 text-slate-600"
                                  }`}
                                >
                                  {row.label}
                                </th>
                              )
                            })}
                            {chunk.length < contractMonthColumns &&
                              Array.from({ length: contractMonthColumns - chunk.length }).map((_, index) => (
                                <th
                                  key={`contract-month-empty-h-${rowIndex}-${index}`}
                                  className="border-b border-slate-200 bg-slate-50 px-2 py-2 text-center text-[12px] font-semibold text-slate-300"
                                >
                                  -
                                </th>
                              ))}
                          </tr>
                          <tr>
                            {chunk.map((row) => {
                              const isCurrent = row.sortKey === currentMonthKey
                              return (
                                <td
                                  key={`contract-month-value-${row.label}`}
                                  className={`border-b border-slate-200 px-2 py-2 text-center text-[14px] font-bold ${
                                    isCurrent ? "bg-blue-50 text-blue-900" : "text-slate-900"
                                  }`}
                                >
                                  {formatNumber(row.count)}
                                </td>
                              )
                            })}
                            {chunk.length < contractMonthColumns &&
                              Array.from({ length: contractMonthColumns - chunk.length }).map((_, index) => (
                                <td
                                  key={`contract-month-empty-v-${rowIndex}-${index}`}
                                  className="border-b border-slate-200 px-2 py-2 text-center text-[14px] font-bold text-slate-300"
                                >
                                  0
                                </td>
                              ))}
                          </tr>
                        </tbody>
                      ))}
                    </table>
                  </div>
                </div>
                <div className="flex h-full flex-col rounded-2xl border border-slate-200 bg-slate-50 p-2.5">
                  <div className="mb-1.5 text-[13px] font-bold text-slate-900">권유자별 실적 통계</div>
                  <div className="h-full overflow-hidden rounded-xl border border-slate-200 bg-white">
                    <table className="w-full table-fixed text-[13px]">
                      {contractRecommenderRows.map((chunk, rowIndex) => (
                        <tbody key={`contract-recommender-block-${rowIndex}`}>
                          <tr>
                            {chunk.map((row) => (
                              <th
                                key={`contract-recommender-label-${row.label}`}
                                className="border-b border-slate-200 bg-slate-50 px-3 py-2 text-center text-[12px] font-semibold text-slate-600"
                              >
                                {row.label}
                              </th>
                            ))}
                            {chunk.length < contractRecommenderColumns &&
                              Array.from({ length: contractRecommenderColumns - chunk.length }).map((_, index) => (
                                <th
                                  key={`contract-recommender-empty-h-${rowIndex}-${index}`}
                                  className="border-b border-slate-200 bg-slate-50 px-3 py-2 text-center text-[12px] font-semibold text-slate-300"
                                >
                                  -
                                </th>
                              ))}
                          </tr>
                          <tr>
                            {chunk.map((row) => (
                              <td
                                key={`contract-recommender-value-${row.label}`}
                                className="border-b border-slate-200 px-3 py-2 text-center text-[14px] font-bold text-slate-900"
                              >
                                {formatNumber(row.count)}
                              </td>
                            ))}
                            {chunk.length < contractRecommenderColumns &&
                              Array.from({ length: contractRecommenderColumns - chunk.length }).map((_, index) => (
                                <td
                                  key={`contract-recommender-empty-v-${rowIndex}-${index}`}
                                  className="border-b border-slate-200 px-3 py-2 text-center text-[14px] font-bold text-slate-300"
                                >
                                  0
                                </td>
                              ))}
                          </tr>
                        </tbody>
                      ))}
                    </table>
                  </div>
                </div>
              </div>
              <div className="mb-4 rounded-2xl border border-slate-200 bg-slate-50 p-4">
                <div className="mb-3 text-[14px] font-bold text-slate-800">신규계약 입력</div>
                {!canCreateContracts ? (
                  <div className="rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-500">
                    현재 계정은 신규계약 등록 권한이 없습니다.
                  </div>
                ) : (
                <fieldset disabled={contractCreateStatus === "saving"} aria-busy={contractCreateStatus === "saving"} className="min-w-0 space-y-3 disabled:opacity-70">
                  <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-5">
                    <div className="relative">
                      <span className="pointer-events-none absolute left-3 top-1/2 z-10 -translate-y-1/2 text-[12px] font-semibold text-slate-500">
                        등록일
                      </span>
                      <input
                        className="h-10 w-full rounded-2xl border border-slate-200 bg-white pl-[62px] pr-3 text-[14px]"
                        type="date"
                        value={contractDraft.registrationDate}
                        onChange={(e)=>updateContractDraft("registrationDate", e.target.value)}
                      />
                    </div>
                    <input className="h-10 w-full rounded-2xl border border-slate-200 bg-white px-3 text-[14px]" placeholder="회사명" value={contractDraft.companyName} onChange={(e)=>updateContractDraft("companyName", e.target.value)} />
                    <input className="h-10 w-full rounded-2xl border border-slate-200 bg-white px-3 text-[14px]" placeholder="부서" value={contractDraft.departmentName} onChange={(e)=>updateContractDraft("departmentName", e.target.value)} />
                    <input className="h-10 w-full rounded-2xl border border-slate-200 bg-white px-3 text-[14px]" placeholder="아이디" value={contractDraft.idCode} onChange={(e)=>updateContractDraft("idCode", e.target.value)} />
                    <select className="h-10 w-full appearance-none rounded-2xl border border-slate-200 bg-white px-3 text-[14px]" value={contractDraft.industry} onChange={(e)=>updateContractDraft("industry", e.target.value)}>
                      {["국내증권","국내은행","외국계","자산운용","보험","일반기업","공사/정부","연기금","기타금융"].map((item) => (
                        <option key={item} value={item}>{item}</option>
                      ))}
                    </select>
                  </div>
                  <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-5">
                    <input
                      type="month"
                      className="h-10 w-full rounded-2xl border border-slate-200 bg-white px-3 text-[14px]"
                      value={toContractMonthInputValue(contractDraft.contractMonth)}
                      onChange={(e)=>updateContractDraft("contractMonth", fromContractMonthInputValue(e.target.value))}
                    />
                    <input
                      className="h-10 w-full rounded-2xl border border-amber-200 bg-amber-50 px-3 text-[14px] font-semibold text-slate-700"
                      placeholder="권유자"
                      value={currentUser?.name || contractDraft.recommender}
                      readOnly
                    />
                    <select className="h-10 w-full appearance-none rounded-2xl border border-slate-200 bg-white px-3 text-[14px]" value={contractDraft.replacementType} onChange={(e)=>updateContractDraft("replacementType", e.target.value)}>
                      {["신규","체크","마켓포인트","레피니티브","블룸버그","기타"].map((item) => (
                        <option key={item} value={item}>{item}</option>
                      ))}
                    </select>
                    <input className="h-10 w-full rounded-2xl border border-slate-200 bg-white px-3 text-[14px]" placeholder="비고" value={contractDraft.note} onChange={(e)=>updateContractDraft("note", e.target.value)} />
                    <div className="grid h-10 grid-cols-[minmax(0,1fr)_auto] gap-2">
                      <select className="h-10 w-full appearance-none rounded-2xl border border-slate-200 bg-white px-3 text-[14px]" value={contractDraft.documentStatus} onChange={(e)=>updateContractDraft("documentStatus", e.target.value)}>
                        <option value="미회수">미회수</option>
                        <option value="회수">회수</option>
                      </select>
                      <button
                        type="button"
                        onClick={handleContractCreate}
                        disabled={contractCreateStatus !== "idle"}
                        className={getCreateButtonClass(contractCreateStatus)}
                      >
                        {getCreateButtonLabel(contractCreateStatus, "등록&저장")}
                      </button>
                      {contractCreateStatus === "success" && <span role="status" className="text-xs font-medium text-slate-600">등록 완료 · 주간 반영은 별도 선택</span>}
                    </div>
                  </div>
                </fieldset>
                )}
              </div>
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <input
                  className="h-9 w-64 rounded-xl border border-slate-200 bg-white px-3 text-[13px]"
                  placeholder="회사명/부서/아이디/권유자 검색"
                  value={contractQuery}
                  onChange={(e) => setContractQuery(e.currentTarget.value)}
                  onInput={(e) => setContractQuery(e.currentTarget.value)}
                  onCompositionEnd={(e) => setContractQuery(e.currentTarget.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault()
                      setContractQuery(e.currentTarget.value.trim())
                    }
                  }}
                />
                <select
                  className="h-9 rounded-xl border border-slate-200 bg-white px-3 text-[13px]"
                  value={contractStatusFilter}
                  onChange={(e) => setContractStatusFilter(e.target.value)}
                >
                  {contractStatusOptions.map((option) => (
                    <option key={`contract-status-${option}`} value={option}>
                      {option === "all" ? "계약서 상태 전체" : option}
                    </option>
                  ))}
                </select>
                <select
                  className="h-9 rounded-xl border border-slate-200 bg-white px-3 text-[13px]"
                  value={contractReplacementFilter}
                  onChange={(e) => setContractReplacementFilter(e.target.value)}
                >
                  {contractReplacementOptions.map((option) => (
                    <option key={`contract-replacement-${option}`} value={option}>
                      {option === "all" ? "대체여부 전체" : option}
                    </option>
                  ))}
                </select>
                <select
                  className="h-9 rounded-xl border border-slate-200 bg-white px-3 text-[13px]"
                  value={contractMonthFilter}
                  onChange={(e) => setContractMonthFilter(e.target.value)}
                >
                  {contractMonthOptions.map((option) => (
                    <option key={`contract-month-${option}`} value={option}>
                      {option === "all" ? "계약월 전체" : option}
                    </option>
                  ))}
                </select>
                {(contractQuery ||
                  contractStatusFilter !== "all" ||
                  contractReplacementFilter !== "all" ||
                  contractMonthFilter !== "all") && (
                  <button
                    type="button"
                    className="h-9 rounded-xl border border-slate-200 px-3 text-[12px] font-semibold text-slate-600"
                    onClick={() => {
                      setContractQuery("")
                      setContractStatusFilter("all")
                      setContractReplacementFilter("all")
                      setContractMonthFilter("all")
                    }}
                  >
                    필터 초기화
                  </button>
                )}
                <div className="ml-auto text-[12px] text-slate-500">표시 {formatNumber(sortedContracts.length)}건</div>
              </div>
              <div className="overflow-hidden rounded-2xl border border-slate-200">
                <table className="w-full table-fixed text-[12px]">
                  <thead>
                    <tr>
                      <th className={`${thClass} w-[52px] px-2 py-2 text-center text-[12px]`}>No.</th>
                      <th className={`${thClass} w-[96px] px-2 py-2 text-[12px]`}>
                        {renderSortLabel("등록일", contractSort.key === "registrationDate", contractSort.dir, () => toggleContractSort("registrationDate"))}
                      </th>
                      <th className={`${thClass} px-2 py-2 text-[12px]`}>
                        {renderSortLabel("회사명", contractSort.key === "companyName", contractSort.dir, () => toggleContractSort("companyName"))}
                      </th>
                      <th className={`${thClass} px-2 py-2 text-[12px]`}>
                        {renderSortLabel("부서", contractSort.key === "departmentName", contractSort.dir, () => toggleContractSort("departmentName"))}
                      </th>
                      <th className={`${thClass} px-2 py-2 text-[12px]`}>
                        {renderSortLabel("아이디", contractSort.key === "idCode", contractSort.dir, () => toggleContractSort("idCode"))}
                      </th>
                      <th className={`${thClass} px-2 py-2 text-[12px]`}>
                        {renderSortLabel("업종", contractSort.key === "industry", contractSort.dir, () => toggleContractSort("industry"))}
                      </th>
                      <th className={`${thClass} px-2 py-2 text-[12px]`}>
                        {renderSortLabel("계약월", contractSort.key === "contractMonth", contractSort.dir, () => toggleContractSort("contractMonth"))}
                      </th>
                      <th className={`${thClass} px-2 py-2 text-[12px]`}>
                        {renderSortLabel("권유자", contractSort.key === "recommender", contractSort.dir, () => toggleContractSort("recommender"))}
                      </th>
                      <th className={`${thClass} px-2 py-2 text-[12px]`}>
                        {renderSortLabel("계약서 상태", contractSort.key === "documentStatus", contractSort.dir, () => toggleContractSort("documentStatus"))}
                      </th>
                      <th className={`${thClass} px-2 py-2 text-[12px]`}>
                        {renderSortLabel("대체여부", contractSort.key === "replacementType", contractSort.dir, () => toggleContractSort("replacementType"))}
                      </th>
                      <th className={`${thClass} px-2 py-2 text-[12px]`}>
                        {renderSortLabel("비고", contractSort.key === "note", contractSort.dir, () => toggleContractSort("note"))}
                      </th>
                      <th className={`${thClass} px-2 py-2 text-[12px]`}>작업</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sortedContracts.map((row: any, index: number) => {
                      const editing = editingContractId === row.id
                      const reflectedDuplicate = reflectedContractDuplicateRowIds.has(normalizeCustomerIdentifier(row?.id))
                      const rowClassName = [
                        reflectedDuplicate ? "bg-rose-50/80 hover:bg-rose-50" : "",
                        recentContractId === row.id ? "recent-row-flash" : "",
                      ]
                        .filter(Boolean)
                        .join(" ")
                      return (
                        <tr key={row.id} className={rowClassName || undefined}>
                          <td className={`${tdClass} w-[52px] px-2 py-2 text-center text-[12px]`}>{index + 1}</td>
                          <td className={`${tdClass} w-[96px] px-2 py-2 text-[12px] tabular-nums`}>
                            {editing ? (
                              <input
                                type="date"
                                className="h-8 w-full rounded-lg border border-slate-200 px-2 text-[12px]"
                                value={editingContractDraft.registrationDate || ""}
                                onChange={(e)=>updateEditingContractDraft("registrationDate", e.target.value)}
                              />
                            ) : (
                              <span className="block truncate">{formatDateOnlyDotted(row.registrationDate || row.createdAt)}</span>
                            )}
                          </td>
                          <td className={`${tdClass} px-2 py-2 text-[12px]`}>
                            {editing ? <input className="h-8 w-full rounded-lg border border-slate-200 px-2 text-[12px]" value={editingContractDraft.companyName || ""} onChange={(e)=>updateEditingContractDraft("companyName", e.target.value)} /> : <span className="block truncate">{row.companyName}</span>}
                          </td>
                          <td className={`${tdClass} px-2 py-2 text-[12px]`}>
                            {editing ? <input className="h-8 w-full rounded-lg border border-slate-200 px-2 text-[12px]" value={editingContractDraft.departmentName || ""} onChange={(e)=>updateEditingContractDraft("departmentName", e.target.value)} /> : <span className="block truncate">{row.departmentName}</span>}
                          </td>
                          <td className={`${tdClass} px-2 py-2 text-[12px]`}>
                            {editing ? (
                              <input className="h-8 w-full rounded-lg border border-slate-200 px-2 text-[12px]" value={editingContractDraft.idCode || ""} onChange={(e)=>updateEditingContractDraft("idCode", e.target.value)} />
                            ) : (
                              <span className="flex min-w-0 flex-col items-center gap-1">
                                <span className={`block max-w-full truncate ${reflectedDuplicate ? "rounded-md bg-rose-100 px-1.5 py-0.5 font-bold text-rose-700" : ""}`}>
                                  {row.idCode}
                                </span>
                                {reflectedDuplicate ? (
                                  <span className="rounded-full bg-rose-100 px-1.5 py-0.5 text-[10px] font-bold text-rose-700">
                                    중복/반영
                                  </span>
                                ) : null}
                              </span>
                            )}
                          </td>
                          <td className={`${tdClass} px-2 py-2 text-[12px]`}>
                            {editing ? (
                              <select className="h-8 w-full rounded-lg border border-slate-200 px-2 text-[12px]" value={editingContractDraft.industry || "국내증권"} onChange={(e)=>updateEditingContractDraft("industry", e.target.value)}>
                                {["국내증권","국내은행","외국계","자산운용","보험","일반기업","공사/정부","연기금","기타금융"].map((item) => <option key={item} value={item}>{item}</option>)}
                              </select>
                            ) : <span className="block truncate">{row.industry}</span>}
                          </td>
                          <td className={`${tdClass} px-2 py-2 text-[12px]`}>
                            {editing ? (
                              <input
                                type="month"
                                className="h-8 w-full rounded-lg border border-slate-200 px-2 text-[12px]"
                                value={toContractMonthInputValue(editingContractDraft.contractMonth)}
                                onChange={(e)=>updateEditingContractDraft("contractMonth", fromContractMonthInputValue(e.target.value))}
                              />
                            ) : <span className="block truncate">{row.contractMonth}</span>}
                          </td>
                          <td className={`${tdClass} px-2 py-2 text-[12px]`}>
                            {editing ? (
                              <input
                                className="h-8 w-full rounded-lg border border-slate-200 bg-slate-100 px-2 text-[12px]"
                                value={editingContractDraft.recommender || ""}
                                onChange={(e)=>updateEditingContractDraft("recommender", e.target.value)}
                                readOnly={!canEditContracts}
                              />
                            ) : <span className="block truncate">{row.recommender}</span>}
                          </td>
                          <td className={`${tdClass} px-2 py-2 text-[12px]`}>
                            {editing ? (
                              <select className="h-8 w-full rounded-lg border border-slate-200 px-2 text-[12px]" value={editingContractDraft.documentStatus || "미회수"} onChange={(e)=>updateEditingContractDraft("documentStatus", e.target.value)}>
                                <option value="미회수">미회수</option>
                                <option value="회수">회수</option>
                              </select>
                            ) : <span className="block truncate">{row.documentStatus}</span>}
                          </td>
                          <td className={`${tdClass} px-2 py-2 text-[12px]`}>
                            {editing ? (
                              <select className="h-8 w-full rounded-lg border border-slate-200 px-2 text-[12px]" value={editingContractDraft.replacementType || row.replacementType || "신규"} onChange={(e)=>updateEditingContractDraft("replacementType", e.target.value)}>
                                {["신규","체크","마켓포인트","레피니티브","블룸버그","기타"].map((item) => <option key={item} value={item}>{item}</option>)}
                              </select>
                            ) : <span className="block truncate">{row.replacementType || "신규"}</span>}
                          </td>
                          <td className={`${tdClass} px-2 py-2 text-[12px]`}>
                            {editing ? <input className="h-8 w-full rounded-lg border border-slate-200 px-2 text-[12px]" value={editingContractDraft.note || ""} onChange={(e)=>updateEditingContractDraft("note", e.target.value)} /> : <span className="block truncate">{row.note || ""}</span>}
                          </td>
                          <td className={`${tdClass} px-2 py-2 text-[12px]`}>
                            {editing ? (
                              <div className="flex flex-wrap items-center justify-center gap-1">
                                {canEditContracts ? <button type="button" onClick={() => handleContractUpdate(row.id)} className="rounded-lg bg-blue-600 px-2 py-1.5 text-[11px] font-semibold text-white whitespace-nowrap">수정완료 및 저장</button> : null}
                                {canDeleteContracts ? <button type="button" onClick={() => handleContractDelete(row.id)} className="rounded-lg bg-rose-50 px-2 py-1.5 text-[11px] font-semibold text-rose-700 whitespace-nowrap">삭제</button> : null}
                                <button type="button" onClick={() => { setEditingContractId(null); setEditingContractDraft({}) }} className="rounded-lg border border-slate-200 px-2 py-1.5 text-[11px] font-semibold whitespace-nowrap">취소</button>
                              </div>
                            ) : (
                              <div className="flex justify-center">
                                {canEditContracts ? <button type="button" onClick={() => startContractEdit(row)} className="rounded-lg border border-slate-200 px-2 py-1.5 text-[11px] font-semibold">수정</button> : <span className="text-slate-300">-</span>}
                              </div>
                            )}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {view === "weekly-selection" && (
            <div className={`${cardClass} p-5`}>
              <div className="mb-3 flex items-center justify-between gap-4">
                <div className="text-[18px] font-bold">주간 반영 리스트</div>
                <div className="flex items-center gap-3">
                  <div className="text-[13px] text-slate-500">현재 {formatNumber(contracts.length)}건 / 선택 {formatNumber(includedContracts.length)}건</div>
                  <button
                    type="button"
                    onClick={handleMoveWeeklySelectionToCollection}
                    disabled={!includedContracts.length || isPending}
                    className="rounded-xl bg-blue-600 px-3 py-2 text-[13px] font-semibold text-white transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    계약서 통합관리로 이동
                  </button>
                </div>
              </div>
              <div className="overflow-hidden rounded-2xl border border-slate-200">
                <table className={tableClass}>
                  <thead>
                    <tr>
                      <th className={thClass}>
                        {renderSortLabel("선택", weeklySelectionSort.key === "includedInWeekly", weeklySelectionSort.dir, () => toggleWeeklySelectionSort("includedInWeekly"))}
                      </th>
                      <th className={thClass}>
                        {renderSortLabel("No.", weeklySelectionSort.key === "no", weeklySelectionSort.dir, () => toggleWeeklySelectionSort("no"))}
                      </th>
                      <th className={thClass}>
                        {renderSortLabel("회사명", weeklySelectionSort.key === "companyName", weeklySelectionSort.dir, () => toggleWeeklySelectionSort("companyName"))}
                      </th>
                      <th className={thClass}>
                        {renderSortLabel("부서명", weeklySelectionSort.key === "departmentName", weeklySelectionSort.dir, () => toggleWeeklySelectionSort("departmentName"))}
                      </th>
                      <th className={thClass}>
                        {renderSortLabel("ID", weeklySelectionSort.key === "idCode", weeklySelectionSort.dir, () => toggleWeeklySelectionSort("idCode"))}
                      </th>
                      <th className={thClass}>
                        {renderSortLabel("업종", weeklySelectionSort.key === "industry", weeklySelectionSort.dir, () => toggleWeeklySelectionSort("industry"))}
                      </th>
                      <th className={thClass}>
                        {renderSortLabel("계약월", weeklySelectionSort.key === "contractMonth", weeklySelectionSort.dir, () => toggleWeeklySelectionSort("contractMonth"))}
                      </th>
                      <th className={thClass}>
                        {renderSortLabel("권유자", weeklySelectionSort.key === "recommender", weeklySelectionSort.dir, () => toggleWeeklySelectionSort("recommender"))}
                      </th>
                      <th className={thClass}>
                        {renderSortLabel("계약서 상태", weeklySelectionSort.key === "documentStatus", weeklySelectionSort.dir, () => toggleWeeklySelectionSort("documentStatus"))}
                      </th>
                      <th className={thClass}>
                        {renderSortLabel("대체여부", weeklySelectionSort.key === "replacementType", weeklySelectionSort.dir, () => toggleWeeklySelectionSort("replacementType"))}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {sortedWeeklySelectionContracts.map((row: any, index: number) => (
                      <tr key={row.id} className={row.includedInWeekly ? "bg-blue-50" : ""}>
                        <td className={`${tdClass} text-center`}>
                          <input
                            type="checkbox"
                            checked={Boolean(row.includedInWeekly)}
                            onChange={() => toggleWeeklySelection(row.id)}
                          />
                        </td>
                        <td className={tdClass}>{index + 1}</td>
                        <td className={`${tdClass} whitespace-nowrap`}>{row.companyName}</td>
                        <td className={`${tdClass} whitespace-nowrap`}>{row.departmentName}</td>
                        <td className={tdClass}>{row.idCode}</td>
                        <td className={tdClass}>{row.industry}</td>
                        <td className={tdClass}>{row.contractMonth}</td>
                        <td className={tdClass}>{row.recommender}</td>
                        <td className={tdClass}>{row.documentStatus}</td>
                        <td className={tdClass}>{row.replacementType || "신규"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {view === "type-analysis" && (
            <TypeAnalysisDashboard
              data={typeAnalysis}
              currentYear={currentYear}
              directoryUsers={directoryUsers}
              isDirty={currentViewDirty}
              isSaving={isSavingDashboard}
              saveMessage={typeAnalysisSaveMessage}
              weeklyImportSummary={typeAnalysisWeeklyImportSummary}
              newContractRecords={contracts}
              onImportWeekly={handleTypeAnalysisImportWeekly}
              onSave={handleTypeAnalysisSave}
              industryMoveOptions={[...TYPE_ANALYSIS_INDUSTRY_LABELS]}
              areaMoveOptions={[...TYPE_ANALYSIS_AREA_LABELS]}
              onMoveRecord={handleTypeAnalysisMoveRecord}
              onUpdateRecord={handleTypeAnalysisUpdateRecord}
              onDeleteRecord={handleTypeAnalysisDeleteRecord}
              onRestoreMissingTerminations={handleRestoreMissingConfirmedTerminations}
              terminationAudit={typeAnalysisTerminationAudit}
            />
          )}

          {typeAnalysisImportReview ? (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 px-3 py-4 sm:px-5">
              <div className="flex h-[92vh] w-full max-w-[1680px] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
                <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50 px-5 py-4">
                  <div>
                    <div className="text-[18px] font-bold text-slate-950">주간 신규/대체/해지 반영 검토</div>
                    <div className="mt-1 text-[12px] font-semibold text-slate-500">
                      신규/대체는 상세목록 업종 기준으로 배치하고, 영역별 순증 위치는 자동으로 반영됩니다.
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-[12px] font-bold">
                    <span className="rounded-full border border-blue-100 bg-blue-50 px-3 py-1.5 text-blue-700">신규/대체 {formatNumber(typeAnalysisReviewCounts.newCount)}건</span>
                    <span className="rounded-full border border-rose-100 bg-rose-50 px-3 py-1.5 text-rose-700">해지 {formatNumber(typeAnalysisReviewCounts.terminationCount)}건</span>
                    <button
                      type="button"
                      onClick={() => setTypeAnalysisImportReview(null)}
                      className="ml-1 inline-flex h-8 w-8 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-500 hover:bg-slate-100"
                      aria-label="닫기"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                </div>
                <div className="min-h-0 flex-1 overflow-hidden p-4">
                  <div className="grid h-full min-h-0 auto-rows-fr gap-4 2xl:grid-cols-2">
                    <section className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-slate-200 bg-white">
                      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 py-3">
                        <div>
                          <div className="text-[14px] font-bold text-slate-900">신규/대체 업종 배치</div>
                          <div className="mt-0.5 text-[11px] font-semibold text-slate-500">신규/대체 상세목록 업종을 선택하면 영역별 순증 위치가 자동 반영됩니다.</div>
                          <div className="mt-2 flex flex-wrap gap-1.5 text-[11px] font-bold">
                            <span className="rounded-full border border-slate-200 bg-slate-50 px-2 py-1 text-slate-600">외 {formatNumber(typeAnalysisReviewCounts.workCounts.forex)}</span>
                            <span className="rounded-full border border-slate-200 bg-slate-50 px-2 py-1 text-slate-600">주 {formatNumber(typeAnalysisReviewCounts.workCounts.stock)}</span>
                            <span className="rounded-full border border-slate-200 bg-slate-50 px-2 py-1 text-slate-600">채 {formatNumber(typeAnalysisReviewCounts.workCounts.bond)}</span>
                            <span className="rounded-full border border-slate-200 bg-slate-50 px-2 py-1 text-slate-600">기 {formatNumber(typeAnalysisReviewCounts.workCounts.other)}</span>
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              setTypeAnalysisImportReview((prev: any) =>
                                prev
                                  ? {
                                      ...prev,
                                      newRows: (prev.newRows || []).map((row: any) => ({ ...row, include: true })),
                                    }
                                  : prev,
                              )
                            }
                            className="h-8 rounded-lg border border-blue-100 bg-blue-50 px-2.5 text-[11px] font-bold text-blue-700 hover:bg-blue-100"
                          >
                            전체 선택
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setTypeAnalysisImportReview((prev: any) =>
                                prev
                                  ? {
                                      ...prev,
                                      newRows: (prev.newRows || []).map((row: any) => ({ ...row, include: false })),
                                    }
                                  : prev,
                              )
                            }
                            className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-bold text-slate-600 hover:bg-slate-50"
                          >
                            전체 해제
                          </button>
                        </div>
                      </div>
                      <div className="hidden shrink-0 grid-cols-[34px_minmax(220px,1fr)_112px_112px_220px] gap-2 border-b border-slate-200 bg-slate-50 px-3 py-2 text-[11px] font-bold text-slate-500 lg:grid">
                        <div className="text-center">선택</div>
                        <div>대상</div>
                        <div>구분</div>
                        <div>업무성격</div>
                        <div>상세목록 업종</div>
                      </div>
                      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3">
                        {(typeAnalysisImportReview.newRows || []).length ? (
                          typeAnalysisImportReview.newRows.map((row: any) => (
                            <div
                              key={row.tempId}
                              className={`grid grid-cols-[34px_minmax(0,1fr)] items-center gap-2 rounded-xl border px-3 py-2.5 transition lg:grid-cols-[34px_minmax(220px,1fr)_112px_112px_220px] ${
                                row.include === false
                                  ? "border-slate-200 bg-slate-50 text-slate-400"
                                  : "border-slate-200 bg-white text-slate-900 hover:border-blue-200 hover:bg-blue-50/30"
                              }`}
                            >
                              <div className="flex justify-center">
                                <input
                                  type="checkbox"
                                  checked={row.include !== false}
                                  onChange={(event) => updateTypeAnalysisReviewNewRow(row.tempId, { include: event.target.checked })}
                                />
                              </div>
                              <div className="min-w-0">
                                <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                                  <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[11px] font-bold tabular-nums text-slate-600">{row.date || "-"}</span>
                                  <span className="text-[12px] font-bold text-slate-900">{row.idCode || "-"}</span>
                                  <span className="min-w-0 flex-1 truncate text-[12px] font-semibold text-slate-900" title={row.companyName || ""}>{row.companyName || "-"}</span>
                                </div>
                                <div className="mt-1 truncate text-[11px] font-medium text-slate-500" title={row.departmentName || ""}>{row.departmentName || "-"}</div>
                              </div>
                              <select
                                className="col-span-2 h-8 w-full rounded-lg border border-slate-200 bg-white px-2 text-[12px] font-semibold text-slate-700 lg:col-span-1"
                                value={row.replacementType || "신규"}
                                onChange={(event) => updateTypeAnalysisReviewNewRow(row.tempId, { replacementType: event.target.value })}
                                aria-label="신규/대체 구분"
                              >
                                {["신규", "체크", "마켓포인트", "블룸버그", "로이터", "한경머니·기타"].map((item) => (
                                  <option key={item} value={item}>{item}</option>
                                ))}
                              </select>
                              <select
                                className="col-span-2 h-8 w-full rounded-lg border border-slate-200 bg-white px-2 text-[12px] font-semibold text-slate-700 lg:col-span-1"
                                value={normalizeTypeAnalysisBusinessType(row.businessType || "기타")}
                                onChange={(event) => updateTypeAnalysisReviewNewRow(row.tempId, { businessType: event.target.value })}
                                aria-label="업무성격"
                              >
                                {TYPE_ANALYSIS_BUSINESS_TYPE_OPTIONS.map((item) => (
                                  <option key={item} value={item}>{item}</option>
                                ))}
                              </select>
                              <select
                                className="col-span-2 h-8 w-full rounded-lg border border-slate-200 bg-white px-2 text-[12px] font-semibold text-slate-700 lg:col-span-1"
                                value={normalizeTypeAnalysisIndustryGroup(row.group || row.industry, row.companyName)}
                                onChange={(event) => {
                                  const group = normalizeTypeAnalysisIndustryGroup(event.target.value, row.companyName)
                                  updateTypeAnalysisReviewNewRow(row.tempId, {
                                    group,
                                    areaGroup: deriveTypeAnalysisAreaGroupFromIndustryGroup(group, row.companyName),
                                  })
                                }}
                                aria-label="신규/대체 상세목록 업종"
                              >
                                {typeAnalysisNewDetailIndustryOptions.map((item) => (
                                  <option key={item} value={item}>{item}</option>
                                ))}
                              </select>
                            </div>
                          ))
                        ) : (
                          <div className="flex h-full min-h-[220px] items-center justify-center rounded-xl border border-dashed border-slate-200 text-[13px] font-semibold text-slate-400">
                            선택된 신규/대체 항목이 없습니다.
                          </div>
                        )}
                      </div>
                    </section>

                    <section className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-slate-200 bg-white">
                      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 py-3">
                        <div>
                          <div className="text-[14px] font-bold text-slate-900">해지 반영 항목</div>
                          <div className="mt-0.5 text-[11px] font-semibold text-slate-500">해지 사유와 영역별 위치만 정리하면 업종별 요약이 자동 반영됩니다.</div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              setTypeAnalysisImportReview((prev: any) =>
                                prev
                                  ? {
                                      ...prev,
                                      terminationRows: (prev.terminationRows || []).map((row: any) => ({ ...row, include: true })),
                                    }
                                  : prev,
                              )
                            }
                            className="h-8 rounded-lg border border-rose-100 bg-rose-50 px-2.5 text-[11px] font-bold text-rose-700 hover:bg-rose-100"
                          >
                            전체 선택
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setTypeAnalysisImportReview((prev: any) =>
                                prev
                                  ? {
                                      ...prev,
                                      terminationRows: (prev.terminationRows || []).map((row: any) => ({ ...row, include: false })),
                                    }
                                  : prev,
                              )
                            }
                            className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-bold text-slate-600 hover:bg-slate-50"
                          >
                            전체 해제
                          </button>
                        </div>
                      </div>
                      <div className="hidden shrink-0 grid-cols-[34px_minmax(240px,1fr)_150px_240px] gap-2 border-b border-slate-200 bg-slate-50 px-3 py-2 text-[11px] font-bold text-slate-500 lg:grid">
                        <div className="text-center">선택</div>
                        <div>대상</div>
                        <div>해지 사유</div>
                        <div>영역별 위치</div>
                      </div>
                      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3">
                        {(typeAnalysisImportReview.terminationRows || []).length ? (
                          typeAnalysisImportReview.terminationRows.map((row: any) => (
                            <div
                              key={row.tempId}
                              className={`grid grid-cols-[34px_minmax(0,1fr)] items-center gap-2 rounded-xl border px-3 py-2.5 transition lg:grid-cols-[34px_minmax(240px,1fr)_150px_240px] ${
                                row.include === false
                                  ? "border-slate-200 bg-slate-50 text-slate-400"
                                  : "border-slate-200 bg-white text-slate-900 hover:border-rose-200 hover:bg-rose-50/30"
                              }`}
                            >
                              <div className="flex justify-center">
                                <input
                                  type="checkbox"
                                  checked={row.include !== false}
                                  onChange={(event) => updateTypeAnalysisReviewTerminationRow(row.tempId, { include: event.target.checked })}
                                />
                              </div>
                              <div className="min-w-0">
                                <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                                  <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[11px] font-bold tabular-nums text-slate-600">{row.date || "-"}</span>
                                  <span className="text-[12px] font-bold text-slate-900">{row.idCode || "-"}</span>
                                  <span className="min-w-0 flex-1 truncate text-[12px] font-semibold text-slate-900" title={row.companyName || ""}>{row.companyName || "-"}</span>
                                </div>
                                <div className="mt-1 truncate text-[11px] font-medium text-slate-500" title={row.departmentName || ""}>{row.departmentName || "-"}</div>
                              </div>
                              <select
                                className="col-span-2 h-8 w-full rounded-lg border border-slate-200 bg-white px-2 text-[12px] font-semibold text-slate-700 lg:col-span-1"
                                value={row.reason || "계약만료"}
                                onChange={(event) => updateTypeAnalysisReviewTerminationRow(row.tempId, { reason: event.target.value })}
                                aria-label="해지 사유"
                              >
                                {[
                                  "계약만료",
                                  "사용자퇴사·이직",
                                  "비용절감·예산삭감",
                                  "활용도저조·불필요",
                                  "콘텐츠불만·타사대체",
                                  "조직개편·업무변경",
                                  "휴직·장기출장",
                                  "회사합병매각",
                                  "구독료 미수",
                                ].map((item) => (
                                  <option key={item} value={item}>{item}</option>
                                ))}
                              </select>
                              <select
                                className="col-span-2 h-8 w-full rounded-lg border border-slate-200 bg-white px-2 text-[12px] font-semibold text-slate-700 lg:col-span-1"
                                value={row.areaGroup || normalizeTypeAnalysisAreaGroup(row.group || row.industry, row.companyName)}
                                onChange={(event) => updateTypeAnalysisReviewTerminationRow(row.tempId, { areaGroup: event.target.value })}
                                aria-label="영역별 위치"
                              >
                                {TYPE_ANALYSIS_AREA_LABELS.map((item) => (
                                  <option key={item} value={item}>{item}</option>
                                ))}
                              </select>
                            </div>
                          ))
                        ) : (
                          <div className="flex h-full min-h-[220px] items-center justify-center rounded-xl border border-dashed border-slate-200 text-[13px] font-semibold text-slate-400">
                            선택된 해지 항목이 없습니다.
                          </div>
                        )}
                      </div>
                    </section>
                  </div>
                </div>
                <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-5 py-4">
                  <div className="text-[12px] font-semibold text-slate-500">선택된 항목만 현재 유형 분석에 반영됩니다.</div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setTypeAnalysisImportReview(null)}
                      className="h-10 rounded-xl border border-slate-200 bg-white px-4 text-[13px] font-bold text-slate-700 hover:bg-slate-100"
                    >
                      취소
                    </button>
                    <button
                      type="button"
                      onClick={confirmTypeAnalysisImportWeekly}
                      className="h-10 rounded-xl bg-blue-600 px-4 text-[13px] font-bold text-white hover:bg-blue-700"
                    >
                      선택 항목 반영
                    </button>
                  </div>
                </div>
              </div>
            </div>
          ) : null}

          {view === "manual-input" && (
            <div className={`${cardClass} space-y-4 p-5`} onKeyDownCapture={handleManualInputKeyDownCapture}>
              <div className="flex items-start justify-between gap-4">
                <div>
                  <div className="text-[18px] font-bold text-slate-900">수동 입력 리스트</div>
                  <div className="mt-1 flex flex-wrap items-center gap-2">
                    <span className="text-[12px] font-semibold text-amber-600">(음영처리된 부분은 자동계산 반영)</span>
                    {manualSaveStatus.message ? (
                      <span className={`inline-flex h-7 items-center rounded-full border px-3 text-[12px] font-bold ${manualSaveToneClass}`}>
                        {manualSaveStatus.phase === "saving" ? (
                          <span className="mr-1.5 h-2 w-2 animate-pulse rounded-full bg-current" />
                        ) : null}
                        {manualSaveStatus.message}
                      </span>
                    ) : null}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleManualUpdate}
                  title="저장"
                  aria-label="저장"
                  className={`inline-flex h-10 min-w-[112px] shrink-0 items-center justify-center gap-2 rounded-2xl px-4 text-[13px] font-bold transition ${manualSaveButtonClass}`}
                >
                  <SaveIcon className={manualSaveStatus.phase === "saving" ? "h-[18px] w-[18px] animate-pulse" : "h-[18px] w-[18px]"} />
                  <span>{manualSaveButtonLabel}</span>
                </button>
              </div>

              {manualRevenueSection}

              {manualSummaryMatrixSection}

              {manualGoalSection}

              {manualPaidOptionSection}

              {manualTerminationOverviewSection}

              {manualWeeklyIndustrySection}

              {manualAdditionalSalesSection}

            </div>
          )}

          {view === "collection" && (
            <div className="space-y-4">
              <div className={`${cardClass} p-5`}>
                <div className="mb-3 flex items-center justify-between">
                  <div className="text-[18px] font-bold">계약서통합관리</div>
                  <div className="flex items-center gap-2">
                    <button type="button" onClick={() => handleCollectionTabChange("integrated")} className={`rounded-2xl px-4 py-2 text-[13px] font-semibold ${collectionTab === "integrated" ? "bg-blue-600 text-white" : "bg-slate-100 text-slate-700"}`}>통합관리</button>
                    <button type="button" onClick={() => handleCollectionTabChange("long-term")} className={`rounded-2xl px-4 py-2 text-[13px] font-semibold ${collectionTab === "long-term" ? "bg-blue-600 text-white" : "bg-slate-100 text-slate-700"}`}>장기미회수</button>
                    <button type="button" onClick={() => handleCollectionTabChange("delivery")} className={`rounded-2xl px-4 py-2 text-[13px] font-semibold ${collectionTab === "delivery" ? "bg-blue-600 text-white" : "bg-slate-100 text-slate-700"}`}>전달 리스트</button>
                  </div>
                </div>
                {collectionTab === "delivery" ? (
                  <div className="flex flex-wrap gap-2">
                    {renderChip(`전달 항목 ${formatNumber(activeCollectionDelivery.rows.length)}건`, "blue")}
                    {renderChip(`전달 일자 ${activeCollectionDelivery.deliveredDate || "-"}`, "gray")}
                    {renderChip(`저장 일자 ${formatNumber(deliveryHistoryOptions.length)}건`, "gray")}
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {renderChip(`전체 ${formatNumber(filteredCollectionRows.length)}건`, "blue")}
                    {renderChip(`회수 ${formatNumber(filteredCollectionRows.filter((row: any) => row.status === "회수").length)}건`, "green")}
                    {renderChip(`미회수 ${formatNumber(filteredCollectionRows.filter((row: any) => row.status === "미회수").length)}건`, "red")}
                    {renderChip(`미정 ${formatNumber(filteredCollectionRows.filter((row: any) => !row.status || row.status === "미정").length)}건`, "gray")}
                  </div>
                )}
              </div>
              {collectionTab === "delivery" ? (
                <div className={`${cardClass} p-5`}>
                  <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                    <div className="break-keep text-[18px] font-bold text-slate-900">{activeCollectionDelivery.title}</div>
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="flex flex-wrap items-center gap-1 rounded-2xl border border-slate-200 bg-slate-50 p-1">
                      <select
                        className="h-9 min-w-[160px] rounded-xl border border-slate-200 bg-white px-3 text-[13px] font-medium text-slate-700"
                        value={selectedDeliveryHistoryDate}
                        onChange={(e) => handleCollectionDeliveryHistorySelect(e.target.value)}
                        disabled={deliveryHistoryOptions.length === 0}
                      >
                        {deliveryHistoryOptions.length === 0 ? (
                          <option value="">저장된 일자 없음</option>
                        ) : (
                          deliveryHistoryOptions.map((option) => (
                            <option key={option.value} value={option.value}>
                              {option.label}
                            </option>
                          ))
                        )}
                      </select>
                      <button
                        type="button"
                        onClick={handleCollectionDeliveryOpenNewPage}
                        className="rounded-xl border border-sky-200 bg-sky-50 px-3 py-1.5 text-xs font-semibold text-sky-700"
                      >
                        새 페이지 열기
                      </button>
                      <button
                        type="button"
                        onClick={() => handleCollectionDeliveryDeleteHistory()}
                        disabled={!selectedDeliveryHistoryDate}
                        className={`rounded-xl border px-3 py-1.5 text-xs font-semibold ${
                          selectedDeliveryHistoryDate
                            ? "border-rose-200 bg-rose-50 text-rose-700"
                            : "border-slate-200 bg-slate-100 text-slate-400"
                        }`}
                      >
                        일자 삭제
                      </button>
                      <button
                        type="button"
                        onClick={handleCollectionDeliverySaveHistory}
                        className="rounded-xl border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-700"
                      >
                        리스트 저장
                      </button>
                      </div>
                      <button
                        type="button"
                        onClick={handleCollectionDeliveryAddRow}
                        className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700"
                      >
                        행 추가
                      </button>
                      <button
                        type="button"
                        onClick={handleCollectionDeliveryPrint}
                        title="PDF 출력"
                        aria-label="PDF 출력"
                        className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-rose-100 bg-white px-2.5 text-[11px] font-bold text-rose-600 shadow-sm hover:bg-rose-50"
                      >
                        <PdfIcon className="h-4 w-4" />
                        <span>PDF</span>
                      </button>
                    </div>
                  </div>

                  <div className="mb-4 grid grid-cols-3 gap-3">
                    <label className="space-y-1">
                      <div className="text-[12px] font-medium text-slate-600">전달 일자</div>
                      <input
                        className="h-10 w-full rounded-2xl border border-slate-200 bg-white px-3 text-[14px]"
                        value={activeCollectionDelivery.deliveredDate}
                        onChange={(e) => handleCollectionDeliveryMetaChange("deliveredDate", e.target.value)}
                        placeholder="YYYY.MM.DD"
                      />
                    </label>
                    <label className="space-y-1">
                      <div className="text-[12px] font-medium text-slate-600">담당자 확인</div>
                      <input
                        className="h-10 w-full rounded-2xl border border-slate-200 bg-white px-3 text-[14px]"
                        value={activeCollectionDelivery.managerConfirm}
                        onChange={(e) => handleCollectionDeliveryMetaChange("managerConfirm", e.target.value)}
                      />
                    </label>
                    <label className="space-y-1">
                      <div className="text-[12px] font-medium text-slate-600">전달자 확인</div>
                      <input
                        className="h-10 w-full rounded-2xl border border-slate-200 bg-white px-3 text-[14px]"
                        value={activeCollectionDelivery.senderConfirm}
                        onChange={(e) => handleCollectionDeliveryMetaChange("senderConfirm", e.target.value)}
                      />
                    </label>
                  </div>

                  <div className="overflow-auto rounded-2xl border border-slate-200">
                    <table className={tableClass}>
                      <colgroup>
                        <col style={{ width: "54px" }} />
                        <col style={{ width: "18%" }} />
                        <col style={{ width: "15%" }} />
                        <col style={{ width: "12%" }} />
                        <col />
                        <col style={{ width: "72px" }} />
                      </colgroup>
                      <thead>
                        <tr>
                          {["구분", "회사명", "부서명", "ID", "비고", "작업"].map((label) => (
                            <th key={label} className={thClass}>
                              {label}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {activeCollectionDelivery.rows.length === 0 ? (
                          <tr>
                            <td colSpan={6} className={`${tdClass} py-8 text-slate-500`}>
                              전달 리스트 항목이 없습니다. 행 추가를 눌러 입력해 주세요.
                            </td>
                          </tr>
                        ) : (
                          activeCollectionDelivery.rows.map((row: any, index: number) => (
                            <tr key={row.id}>
                              <td className={tdClass}>{index + 1}</td>
                              <td className={tdClass}>
                                <input className="h-9 w-full min-w-[150px] rounded-xl border border-slate-200 px-3 text-[13px]" value={row.companyName} onChange={(e) => handleCollectionDeliveryRowChange(row.id, "companyName", e.target.value)} />
                              </td>
                              <td className={tdClass}>
                                <input className="h-9 w-full min-w-[130px] rounded-xl border border-slate-200 px-3 text-[13px]" value={row.departmentName} onChange={(e) => handleCollectionDeliveryRowChange(row.id, "departmentName", e.target.value)} />
                              </td>
                              <td className={tdClass}>
                                <input className="h-9 w-full min-w-[95px] rounded-xl border border-slate-200 px-3 text-[13px]" value={row.idCode} onChange={(e) => handleCollectionDeliveryRowChange(row.id, "idCode", e.target.value)} />
                              </td>
                              <td className={tdClass}>
                                <input className="h-9 w-full min-w-[320px] rounded-xl border border-slate-200 px-3 text-[13px]" value={row.note} onChange={(e) => handleCollectionDeliveryRowChange(row.id, "note", e.target.value)} />
                              </td>
                              <td className={tdClass}>
                                <button
                                  type="button"
                                  onClick={() => handleCollectionDeliveryDeleteRow(row.id)}
                                  className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700"
                                >
                                  삭제
                                </button>
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : (
                <>
              <div className={`${cardClass} p-4`}>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <button type="button" onClick={() => setCollectionYearFilter("all")} className={`rounded-2xl px-3 py-2 text-[13px] font-semibold ${collectionYearFilter === "all" ? "bg-blue-600 text-white" : "bg-slate-100 text-slate-700"}`}>전체</button>
                    {availableYears.map((year: number) => (
                      <button key={year} type="button" onClick={() => setCollectionYearFilter(year)} className={`rounded-2xl px-3 py-2 text-[13px] font-semibold ${collectionYearFilter === year ? "bg-blue-600 text-white" : "bg-slate-100 text-slate-700"}`}>{year}년</button>
                    ))}
                    <div className="mx-1 h-6 w-px bg-slate-200" />
                    {[
                      ["all", "전체"],
                      ["회수", "회수"],
                      ["미회수", "미회수"],
                      ["미정", "미정"],
                    ].map(([value, label]) => (
                      <button key={value} type="button" onClick={() => setCollectionStatusFilter(value)} className={`rounded-2xl px-3 py-2 text-[13px] font-semibold ${collectionStatusFilter === value ? "bg-blue-600 text-white" : "bg-slate-100 text-slate-700"}`}>{label}</button>
                    ))}
                  </div>
                  {collectionTab === "integrated" && (
                    <button
                      type="button"
                      onClick={handleCollectionIntegratedPrint}
                      title="PDF 출력"
                      aria-label="PDF 출력"
                      className="inline-flex h-11 items-center gap-2 rounded-2xl border border-rose-100 bg-white px-4 text-[14px] font-bold text-rose-600 shadow-sm transition hover:border-rose-200 hover:bg-rose-50"
                    >
                      <PdfIcon className="h-5 w-5" />
                      <span>PDF</span>
                    </button>
                  )}
                </div>
              </div>
              <div className={`${cardClass} p-4`}>
                <div className="mb-3 text-[18px] font-bold text-slate-900">업종별 현황</div>
                <div className="overflow-hidden rounded-2xl border border-slate-200">
                  <table className="w-full table-fixed text-[14px]">
                    <colgroup>
                      <col style={{ width: "88px" }} />
                      {collectionIndustryMatrix.headers.map((_, index) => (
                        <col key={`industry-col-${index}`} />
                      ))}
                    </colgroup>
                    <thead>
                      <tr>
                        {["구분", ...collectionIndustryMatrix.headers].map((head) => (
                          <th key={head} className={`${thClass.replace("text-left", "text-center")} h-12 px-2 py-2 text-center text-[14px] font-semibold leading-none`}>
                            {head}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {collectionIndustryMatrix.rows.map((row) => (
                        <tr key={`industry-summary-row-${row.label}`}>
                          <td className={`${tdClass} h-14 px-2 py-2 text-center text-[14px] font-semibold leading-none`}>{row.label}</td>
                          {row.values.map((value: number, index: number) => (
                            <td key={`${row.label}-${index}`} className={`${tdClass} h-14 px-2 py-2 text-center text-[14px] tabular-nums leading-none`}>
                              {formatNumber(value)}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
              <div className={`${cardClass} p-5`}>
                <div className={`overflow-auto rounded-2xl border border-slate-200 ${collectionYearFilter === "all" ? "max-h-[560px]" : ""}`}>
                  <table className={`${tableClass} ${collectionYearFilter === "all" ? "text-[12px]" : ""}`}>
                    <thead>
                      <tr>
                        {collectionTableColumns.map((column) => (
                          <th
                            key={column.label}
                            className={`${thClass} ${collectionYearFilter === "all" ? "px-2 py-2 text-[12px]" : ""} sticky top-0 z-10`}
                          >
                            {column.key ? (
                              <button
                                type="button"
                                onClick={() => handleCollectionSortChange(column.key)}
                                className="inline-flex items-center justify-center gap-1 font-semibold text-slate-700 transition hover:text-blue-700"
                              >
                                {column.label}
                                <span className="text-[11px] text-slate-500">{getCollectionSortMark(column.key)}</span>
                              </button>
                            ) : (
                              column.label
                            )}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {sortedCollectionRows.map((row: any, index: number) => {
                        const editing = editingCollectionId === row.id
                        return (
                          <React.Fragment key={row.id}>
                            <tr className={editing ? "bg-blue-50/40" : undefined}>
                              <td className={`${tdClass} ${collectionYearFilter === "all" ? "px-2 py-2 text-[12px]" : ""}`}>{index + 1}</td>
                              <td className={`${tdClass} ${collectionYearFilter === "all" ? "px-2 py-2 text-[12px]" : ""}`}>{row.year}</td>
                              <td className={`${tdClass} ${collectionYearFilter === "all" ? "px-2 py-2 text-[12px]" : ""} whitespace-nowrap`}>{row.companyName}</td>
                              <td className={`${tdClass} ${collectionYearFilter === "all" ? "px-2 py-2 text-[12px]" : ""} whitespace-nowrap`}>{row.departmentName}</td>
                              <td className={`${tdClass} ${collectionYearFilter === "all" ? "px-2 py-2 text-[12px]" : ""}`}>{row.idCode}</td>
                              <td className={`${tdClass} ${collectionYearFilter === "all" ? "px-2 py-2 text-[12px]" : ""}`}>{row.industry}</td>
                              <td className={`${tdClass} ${collectionYearFilter === "all" ? "px-2 py-2 text-[12px]" : ""}`}>{row.claimMonth}</td>
                              <td className={`${tdClass} ${collectionYearFilter === "all" ? "px-2 py-2 text-[12px]" : ""}`}>{row.receiptDate || ""}</td>
                              <td className={`${tdClass} ${collectionYearFilter === "all" ? "px-2 py-2 text-[12px]" : ""}`}>{row.reflectedDate || ""}</td>
                              <td className={`${tdClass} ${collectionYearFilter === "all" ? "px-2 py-2 text-[12px]" : ""}`}>
                                <div className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 p-0.5">
                                  <button
                                    type="button"
                                    onClick={() => handleCollectionStatusToggle(row.id, "회수")}
                                    className={`min-w-[42px] rounded-[6px] px-2 py-1 text-[11px] font-semibold leading-none transition ${
                                      row.status === "회수"
                                        ? "bg-emerald-100 text-emerald-800"
                                        : "bg-transparent text-slate-500 hover:bg-white"
                                    }`}
                                  >
                                    회수
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleCollectionStatusToggle(row.id, "미회수")}
                                    className={`min-w-[48px] rounded-[6px] px-2 py-1 text-[11px] font-semibold leading-none transition ${
                                      row.status === "미회수"
                                        ? "bg-rose-100 text-rose-800"
                                        : "bg-transparent text-slate-500 hover:bg-white"
                                    }`}
                                  >
                                    미회수
                                  </button>
                                </div>
                              </td>
                              <td className={`${tdClass} ${collectionYearFilter === "all" ? "px-2 py-2 text-[12px]" : ""}`}>
                                {editing ? (
                                  <span className="inline-flex rounded-lg bg-blue-50 px-2 py-1 text-[11px] font-bold text-blue-700">수정중</span>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => startCollectionEdit(row)}
                                    className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700"
                                  >
                                    수정
                                  </button>
                                )}
                              </td>
                            </tr>
                            {editing ? (
                              <tr>
                                <td colSpan={collectionTableColumns.length} className="border-b border-slate-200 bg-blue-50/30 px-4 py-4">
                                  <div className="rounded-2xl border border-blue-100 bg-white p-4 shadow-sm">
                                    <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                                      <div>
                                        <div className="text-[14px] font-bold text-slate-900">계약서 정보 수정</div>
                                        <div className="mt-1 text-[12px] font-medium text-slate-500">입력칸은 아래에서 수정하고 저장하면 테이블에 반영됩니다.</div>
                                      </div>
                                      <div className="flex flex-wrap items-center gap-2">
                                        <button
                                          type="button"
                                          onClick={() => handleCollectionUpdate(row.id)}
                                          className="rounded-xl bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white"
                                        >
                                          수정완료
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => handleCollectionDelete(row.id)}
                                          className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 transition hover:bg-rose-100"
                                        >
                                          삭제
                                        </button>
                                        {collectionTab === "integrated" ? (
                                          <button
                                            type="button"
                                            onClick={() => handleRestoreCollectionToContract(row.id)}
                                            className="rounded-xl border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-700 transition hover:bg-blue-100"
                                          >
                                            신규계약 복원
                                          </button>
                                        ) : null}
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setEditingCollectionId(null)
                                            setEditingCollectionDraft({})
                                          }}
                                          className="rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700"
                                        >
                                          취소
                                        </button>
                                      </div>
                                    </div>
                                    <div className="grid gap-3 md:grid-cols-4 xl:grid-cols-6">
                                      <label className="space-y-1 text-[12px] font-semibold text-slate-600">
                                        <span>연도</span>
                                        <input className="h-9 w-full rounded-xl border border-slate-200 px-3 text-[13px]" value={editingCollectionDraft.year || ""} onChange={(e)=>updateEditingCollectionDraft("year", e.target.value)} />
                                      </label>
                                      <label className="space-y-1 text-[12px] font-semibold text-slate-600 md:col-span-2">
                                        <span>회사명</span>
                                        <input className="h-9 w-full rounded-xl border border-slate-200 px-3 text-[13px]" value={editingCollectionDraft.companyName || ""} onChange={(e)=>updateEditingCollectionDraft("companyName", e.target.value)} />
                                      </label>
                                      <label className="space-y-1 text-[12px] font-semibold text-slate-600 md:col-span-2">
                                        <span>부서명</span>
                                        <input className="h-9 w-full rounded-xl border border-slate-200 px-3 text-[13px]" value={editingCollectionDraft.departmentName || ""} onChange={(e)=>updateEditingCollectionDraft("departmentName", e.target.value)} />
                                      </label>
                                      <label className="space-y-1 text-[12px] font-semibold text-slate-600">
                                        <span>ID</span>
                                        <input className="h-9 w-full rounded-xl border border-slate-200 px-3 text-[13px]" value={editingCollectionDraft.idCode || ""} onChange={(e)=>updateEditingCollectionDraft("idCode", e.target.value)} />
                                      </label>
                                      <label className="space-y-1 text-[12px] font-semibold text-slate-600">
                                        <span>업종</span>
                                        <input className="h-9 w-full rounded-xl border border-slate-200 px-3 text-[13px]" value={editingCollectionDraft.industry || ""} onChange={(e)=>updateEditingCollectionDraft("industry", e.target.value)} />
                                      </label>
                                      <label className="space-y-1 text-[12px] font-semibold text-slate-600">
                                        <span>청구월</span>
                                        <input className="h-9 w-full rounded-xl border border-slate-200 px-3 text-[13px]" value={editingCollectionDraft.claimMonth || ""} onChange={(e)=>updateEditingCollectionDraft("claimMonth", e.target.value)} />
                                      </label>
                                      <label className="space-y-1 text-[12px] font-semibold text-slate-600">
                                        <span>회수일</span>
                                        <input value={editingCollectionDraft.receiptDate || ""} onChange={(e) => updateEditingCollectionDraft("receiptDate", e.target.value)} placeholder="YYYY.MM.DD" className="h-9 w-full rounded-xl border border-slate-200 px-3 text-[12px] font-medium text-slate-700 outline-none focus:border-blue-400" />
                                      </label>
                                      <label className="space-y-1 text-[12px] font-semibold text-slate-600">
                                        <span>반영일</span>
                                        <input value={editingCollectionDraft.reflectedDate || ""} onChange={(e) => updateEditingCollectionDraft("reflectedDate", e.target.value)} placeholder="YYYY.MM.DD" className="h-9 w-full rounded-xl border border-slate-200 px-3 text-[12px] font-medium text-slate-700 outline-none focus:border-blue-400" />
                                      </label>
                                      <label className="space-y-1 text-[12px] font-semibold text-slate-600">
                                        <span>상태</span>
                                        <select className="h-9 w-full rounded-xl border border-slate-200 bg-white px-3 text-[13px]" value={editingCollectionDraft.status || "미정"} onChange={(e)=>updateEditingCollectionDraft("status", e.target.value)}>
                                          <option value="회수">회수</option>
                                          <option value="미회수">미회수</option>
                                          <option value="미정">미정</option>
                                        </select>
                                      </label>
                                    </div>
                                  </div>
                                </td>
                              </tr>
                            ) : null}
                          </React.Fragment>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
                </>
              )}
            </div>
          )}

          {view === "termination" && selectedSheet && (
            <div className="space-y-4">
              {terminationOptionError && <div role="status" className="text-[12px] text-rose-700">{terminationOptionError}</div>}
              <div className={`${cardClass} p-5`}>
                <div className="mb-4 flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                    <div>
                    <div className="text-[18px] font-bold">단말기 해지 진행사항</div>
                    <div className="mt-2 text-[13px] text-slate-500">{getSafeTerminationTeamLabel(selectedSheet.teamLabel)}</div>
                    <div className="mt-1 space-y-1 text-[13px] text-slate-600">{getSafeTerminationGuidelines(selectedSheet.guidelines).map((line: string) => <div key={line}>{line}</div>)}</div>
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3"><div className="text-[12px] text-slate-500">금주 해지 건수</div><div className="mt-1 text-[20px] font-extrabold">{formatNumber(visibleWeeklyTerminationCount)}건</div></div>
                    <div className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3">
                      <div className="text-[12px] text-slate-500">금주 청구보류 건수</div>
                      <div className="mt-1 text-[20px] font-extrabold">{formatNumber(visibleWeeklyBillingHoldCount)}건</div>
                      {futureBillingHoldItems.length > 0 ? (
                        <div className="mt-1 text-[11px] font-semibold text-amber-600">
                          다음달 이후 시작 {formatNumber(futureBillingHoldItems.length)}건 제외
                        </div>
                      ) : null}
                    </div>
                  </div>
                </div>
                <div className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3">
                  <div className="mb-2 text-[13px] font-semibold text-slate-700">해지 현황 구분</div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center rounded-full bg-slate-900 px-3 py-1.5 text-[12px] font-semibold text-white">
                      합계 {formatNumber(reasonSummary.reduce((sum, [, value]) => sum + Number(value), 0))}건
                    </span>
                    {reasonSummary.map(([key, value]) => (
                      <span
                        key={key}
                        className="inline-flex items-center rounded-full border border-slate-200 bg-white px-3 py-1.5 text-[12px] font-medium text-slate-700"
                      >
                        <span className="mr-2 text-slate-500">{key}</span>
                        <span className="font-semibold text-slate-900">{formatNumber(value)}건</span>
                      </span>
                    ))}
                  </div>
                </div>
                <div className={`${cardClass} p-4`}>
                  <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <div className="text-[16px] font-bold text-slate-900">
                        {terminationEntryMode === "termination" ? "해지 입력" : "청구보류 입력"}
                      </div>
                      <div className="mt-1 text-[12px] text-slate-500">
                        필수 항목을 입력한 뒤 등록&저장하면 현재 시트에 바로 저장됩니다.
                      </div>
                    </div>
                    <div className="grid w-full grid-cols-2 rounded-2xl border border-slate-200 bg-slate-50 p-1 sm:inline-grid sm:w-auto">
                      <button
                        type="button"
                        onClick={() => setTerminationEntryMode("termination")}
                        className={`whitespace-nowrap rounded-xl px-3 py-2 text-[13px] font-semibold ${terminationEntryMode === "termination" ? "bg-blue-600 text-white" : "text-slate-600"}`}
                      >
                        해지 입력
                      </button>
                      <button
                        type="button"
                        onClick={() => setTerminationEntryMode("hold")}
                        className={`whitespace-nowrap rounded-xl px-3 py-2 text-[13px] font-semibold ${terminationEntryMode === "hold" ? "bg-blue-600 text-white" : "text-slate-600"}`}
                      >
                        청구보류 입력
                      </button>
                    </div>
                  </div>
                  {terminationEntryMode === "termination" ? (
                    <fieldset disabled={terminationCreateStatus === "saving"} aria-busy={terminationCreateStatus === "saving"} className="grid min-w-0 grid-cols-2 gap-3 sm:grid-cols-4 disabled:opacity-70">
                      <label className="space-y-1">
                        <div className="text-[12px] font-medium text-slate-600">접수일</div>
                        <input className="h-10 w-full rounded-2xl border border-slate-200 bg-white px-3 text-[14px]" type="date" value={terminationDraft.receivedDate} onChange={(e)=>updateTerminationDraft("receivedDate", e.target.value)} {...receivedDatePickerOnlyProps} />
                      </label>
                      <label className="space-y-1">
                        <div className="text-[12px] font-medium text-slate-600">담당자</div>
                        <input className="h-10 w-full rounded-2xl border border-amber-300 bg-amber-50 px-3 text-[14px] text-slate-800" placeholder="담당자" value={terminationDraft.manager} onChange={(e)=>updateTerminationDraft("manager", e.target.value)} />
                      </label>
                      <label className="space-y-1">
                        <div className="text-[12px] font-medium text-slate-600">고객번호</div>
                        <input className="h-10 w-full rounded-2xl border border-slate-200 bg-white px-3 text-[14px]" placeholder="고객번호" value={terminationDraft.customerId} onChange={(e)=>updateTerminationDraft("customerId", e.target.value)} />
                      </label>
                      <label className="space-y-1">
                        <div className="text-[12px] font-medium text-slate-600">고객사</div>
                        <input className="h-10 w-full rounded-2xl border border-slate-200 bg-white px-3 text-[14px]" placeholder="고객사" value={terminationDraft.companyName} onChange={(e)=>updateTerminationDraft("companyName", e.target.value)} />
                      </label>
                      <label className="space-y-1">
                        <div className="text-[12px] font-medium text-slate-600">고객 부서</div>
                        <input className="h-10 w-full rounded-2xl border border-slate-200 bg-white px-3 text-[14px]" placeholder="고객 부서" value={terminationDraft.departmentName} onChange={(e)=>updateTerminationDraft("departmentName", e.target.value)} />
                      </label>
                      <label className="space-y-1">
                        <div className="text-[12px] font-medium text-slate-600">해지 사유</div>
                        <select className="h-10 w-full rounded-2xl border border-slate-200 bg-white px-3 text-[14px]" value={terminationDraft.reason} onChange={(e)=>updateTerminationDraft("reason", e.target.value)}>
                          {["계약만료","비용절감","활용도 저조","사용자퇴사","타사대체","조직개편","비용미납","폐업","합병매각","휴직/장기출장","기타"].map((item) => <option key={item} value={item}>{item}</option>)}
                        </select>
                      </label>
                      {terminationDraft.reason === "기타" && (
                        <label className="space-y-1">
                          <div className="text-[12px] font-medium text-slate-600">기타 사유</div>
                          <input
                            className="h-10 w-full rounded-2xl border border-slate-200 bg-white px-3 text-[14px]"
                            placeholder="기타 사유"
                            value={terminationDraft.reasonDetail}
                            onChange={(e)=>updateTerminationDraft("reasonDetail", e.target.value)}
                          />
                        </label>
                      )}
                      <label className="space-y-1">
                        <div className="text-[12px] font-medium text-slate-600">해지일 (필수)</div>
                        <input required aria-required="true" className="h-10 w-full rounded-2xl border border-slate-200 bg-white px-3 text-[14px]" type="date" value={terminationDraft.terminationDate} onChange={(e)=>updateTerminationDraft("terminationDate", e.target.value)} />
                      </label>
                      <label className="space-y-1">
                        <div className="text-[12px] font-medium text-slate-600">위약금</div>
                        <input className="h-10 w-full rounded-2xl border border-slate-200 bg-white px-3 text-[14px]" placeholder="위약금" value={terminationDraft.penalty} onChange={(e)=>updateTerminationDraft("penalty", e.target.value)} />
                      </label>
                      <div className="col-span-2 flex justify-end pt-1 sm:col-span-4">
                        <button
                          type="button"
                          onClick={handleTerminationCreate}
                          disabled={terminationCreateStatus !== "idle"}
                          className={getCreateButtonClass(terminationCreateStatus)}
                        >
                          {getCreateButtonLabel(terminationCreateStatus, "등록&저장")}
                        </button>
                        {terminationCreateStatus === "success" && <span role="status" className="text-xs font-medium text-slate-600">접수 완료 · 해지확정은 별도 처리</span>}
                      </div>
                    </fieldset>
                  ) : (
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                      <label className="space-y-1">
                        <div className="text-[12px] font-medium text-slate-600">접수일</div>
                        <input className="h-10 w-full rounded-2xl border border-slate-200 bg-white px-3 text-[14px]" type="date" value={holdDraft.receivedDate} onChange={(e)=>updateHoldDraft("receivedDate", e.target.value)} {...receivedDatePickerOnlyProps} />
                      </label>
                      <label className="space-y-1">
                        <div className="text-[12px] font-medium text-slate-600">담당자</div>
                        <input className="h-10 w-full rounded-2xl border border-amber-300 bg-amber-50 px-3 text-[14px] text-slate-800" placeholder="담당자" value={holdDraft.manager} onChange={(e)=>updateHoldDraft("manager", e.target.value)} />
                      </label>
                      <label className="space-y-1">
                        <div className="text-[12px] font-medium text-slate-600">고객번호</div>
                        <input className="h-10 w-full rounded-2xl border border-slate-200 bg-white px-3 text-[14px]" placeholder="고객번호" value={holdDraft.customerId} onChange={(e)=>updateHoldDraft("customerId", e.target.value)} />
                      </label>
                      <label className="space-y-1">
                        <div className="text-[12px] font-medium text-slate-600">고객사</div>
                        <input className="h-10 w-full rounded-2xl border border-slate-200 bg-white px-3 text-[14px]" placeholder="고객사" value={holdDraft.companyName} onChange={(e)=>updateHoldDraft("companyName", e.target.value)} />
                      </label>
                      <label className="space-y-1">
                        <div className="text-[12px] font-medium text-slate-600">고객 부서</div>
                        <input className="h-10 w-full rounded-2xl border border-slate-200 bg-white px-3 text-[14px]" placeholder="고객 부서" value={holdDraft.departmentName} onChange={(e)=>updateHoldDraft("departmentName", e.target.value)} />
                      </label>
                      <label className="space-y-1">
                        <div className="text-[12px] font-medium text-slate-600">보류 사유</div>
                        <select className="h-10 w-full rounded-2xl border border-slate-200 bg-white px-3 text-[14px]" value={holdDraft.reason} onChange={(e)=>updateHoldDraft("reason", e.target.value)}>
                          {["사용자퇴사","사용자이동","계약만료","비용절감","휴직/장기출장","기타"].map((item) => <option key={item} value={item}>{item}</option>)}
                        </select>
                      </label>
                      {holdDraft.reason === "기타" && (
                        <label className="space-y-1">
                          <div className="text-[12px] font-medium text-slate-600">기타 사유</div>
                          <input
                            className="h-10 w-full rounded-2xl border border-slate-200 bg-white px-3 text-[14px]"
                            placeholder="기타 사유"
                            value={holdDraft.reasonDetail}
                            onChange={(e)=>updateHoldDraft("reasonDetail", e.target.value)}
                          />
                        </label>
                      )}
                      <label className="space-y-1">
                        <div className="text-[12px] font-medium text-slate-600">시작일</div>
                        <input className="h-10 w-full rounded-2xl border border-slate-200 bg-white px-3 text-[14px]" type="month" value={holdDraft.startDate} onChange={(e)=>updateHoldDraft("startDate", e.target.value)} />
                      </label>
                      <label className="space-y-1">
                        <div className="text-[12px] font-medium text-slate-600">종료일</div>
                        <input
                          className="h-10 w-full rounded-2xl border border-slate-200 bg-white px-3 text-[14px] text-slate-900"
                          type="month"
                          value={holdDraft.endDate}
                          onChange={(e)=>updateHoldDraft("endDate", e.target.value)}
                        />
                      </label>
                      <label className="space-y-1">
                        <div className="text-[12px] font-medium text-slate-600">비고</div>
                        <input
                          className="h-10 w-full rounded-2xl border border-slate-200 bg-white px-3 text-[14px]"
                          placeholder="비고"
                          value={holdDraft.note}
                          onChange={(e)=>updateHoldDraft("note", e.target.value)}
                        />
                      </label>
                      <div className="col-span-2 flex justify-end pt-1 sm:col-span-4">
                        <button
                          type="button"
                          onClick={handleHoldCreate}
                          disabled={holdCreateStatus !== "idle"}
                          className={getCreateButtonClass(holdCreateStatus)}
                        >
                          {getCreateButtonLabel(holdCreateStatus, "등록&저장")}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
              <div className="space-y-4">
                <div className="flex items-center justify-end">
                  <button
                    type="button"
                    onClick={() => setShowTerminationArchive((prev) => !prev)}
                    className="flex items-center gap-2 rounded-full border border-slate-200 bg-white px-4 py-2 text-[13px] font-semibold text-slate-700 transition hover:bg-slate-50"
                  >
                    {showTerminationArchive ? (
                      <>
                        <svg viewBox="0 0 20 20" fill="none" className="h-4 w-4 text-slate-500">
                          <path d="M8 6.5L4 10L8 13.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                          <path d="M5 10H11.5C14 10 16 11.8 16 14.2V15" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                        </svg>
                        접수 리스트 보기
                        <span className="ml-1 inline-flex items-center rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600">
                          확정 {formatNumber(confirmedTerminationItems.length)}건
                        </span>
                      </>
                    ) : "해지확정 리스트 보기"}
                  </button>
                </div>
                <div className={`${cardClass} overflow-hidden p-0 ${showTerminationArchive ? "hidden" : ""}`}>
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
                    <div className="flex items-center gap-2">
                      <div className="text-[17px] font-bold text-slate-900">해지 리스트</div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        className="h-9 w-56 rounded-xl border border-slate-200 bg-white px-3 text-[13px]"
                        placeholder="고객사/담당자/고객번호 검색"
                        value={terminationQuery}
                        onChange={(e) => setTerminationQuery(e.target.value)}
                      />
                      <select
                        className="h-9 rounded-xl border border-slate-200 bg-white px-3 text-[13px]"
                        value={terminationDateFilter}
                        onChange={(e) => setTerminationDateFilter(e.target.value)}
                      >
                        {terminationDateOptions.map((option) => (
                          <option key={`termination-date-${option}`} value={option}>
                            {option === "all" ? "해지일 전체" : option}
                          </option>
                        ))}
                      </select>
                      {(terminationQuery || terminationDateFilter !== "all") && (
                        <button
                          type="button"
                          className="h-9 rounded-xl border border-slate-200 px-3 text-[12px] font-semibold text-slate-600"
                          onClick={() => {
                            setTerminationQuery("")
                            setTerminationDateFilter("all")
                          }}
                        >
                          필터 초기화
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={handleConfirmSelectedTerminations}
                        disabled={!terminationItems.some((row: any) => row.selected)}
                        className={`rounded-xl px-3 py-1.5 text-xs font-semibold ${
                          terminationItems.some((row: any) => row.selected)
                            ? "bg-rose-500 text-white hover:bg-rose-600"
                            : "border border-slate-200 bg-slate-100 text-slate-400"
                        }`}
                      >
                        해지확정
                      </button>
                    </div>
                  </div>
                  <div className="overflow-x-auto">
                  <table className={`${tableClass} min-w-full`}>
                    <thead>
                      <tr>
                        <th className={`${thClass} text-center`}>No.</th>
                        <th className={`${thClass} text-center`}>확정</th>
                        <th className={thClass}>
                          {renderSortLabel("접수일", terminationSort.key === "receivedDate", terminationSort.dir, () => toggleTerminationSort("receivedDate"))}
                        </th>
                        <th className={thClass}>
                          {renderSortLabel("담당자", terminationSort.key === "manager", terminationSort.dir, () => toggleTerminationSort("manager"))}
                        </th>
                        <th className={thClass}>
                          {renderSortLabel("고객번호", terminationSort.key === "customerId", terminationSort.dir, () => toggleTerminationSort("customerId"))}
                        </th>
                        <th className={thClass}>
                          {renderSortLabel("고객사", terminationSort.key === "companyName", terminationSort.dir, () => toggleTerminationSort("companyName"))}
                        </th>
                        <th className={thClass}>
                          {renderSortLabel("고객 부서", terminationSort.key === "departmentName", terminationSort.dir, () => toggleTerminationSort("departmentName"))}
                        </th>
                        <th className={thClass}>
                          {renderSortLabel("해지 사유", terminationSort.key === "reason", terminationSort.dir, () => toggleTerminationSort("reason"))}
                        </th>
                        <th className={thClass}>
                          {renderSortLabel("해지일", terminationSort.key === "terminationDate", terminationSort.dir, () => toggleTerminationSort("terminationDate"))}
                        </th>
                        <th className={`${thClass} text-right`}>
                          {renderSortLabel("위약금", terminationSort.key === "penalty", terminationSort.dir, () => toggleTerminationSort("penalty"))}
                        </th>
                        <th className={`${thClass} text-center`}>작업</th>
                      </tr>
                    </thead>
                    <tbody>
                      {terminationItems.map((row: any, index: number) => {
                        const editing = editingTerminationId === row.id
                        return (
                        <React.Fragment key={row.id}>
                        <tr className={`${editing ? "bg-blue-50/40" : row.selected ? "bg-rose-50" : ""} ${recentTerminationId === row.id ? "recent-row-flash" : ""}`}>
                          <td className={`${tdClass} text-center tabular-nums`}>{index + 1}</td>
                          <td className={`${tdClass} text-center`}>
                            <input
                              type="checkbox"
                              checked={Boolean(row.selected)}
                              onChange={() => toggleTerminationSelected(row.id)}
                            />
                          </td>
                          <td className={`${tdClass} whitespace-nowrap tabular-nums`}>{normalizeDate(row.receivedDate)}</td>
                          <td className={tdClass}>{row.manager}</td>
                          <td className={tdClass}>{row.customerId}</td>
                          <td className={`${tdClass} whitespace-normal`}>{row.companyName}{renderTerminationOptionLabel(row)}</td>
                          <td className={`${tdClass} whitespace-nowrap`}>{row.departmentName}</td>
                          <td className={tdClass}>{row.reason}</td>
                          <td className={`${tdClass} whitespace-nowrap tabular-nums`}>{normalizeDate(row.terminationDate)}</td>
                          <td className={`${tdClass} text-right tabular-nums`}>{row.penalty ? formatNumber(row.penalty) : ""}</td>
                          <td className={`${tdClass} text-center`}>
                            {editing ? (
                              <span className="inline-flex rounded-full bg-blue-100 px-2.5 py-1 text-[11px] font-bold text-blue-700">수정 중</span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => startTerminationEdit(row)}
                                className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 whitespace-nowrap"
                              >
                                수정
                              </button>
                            )}
                          </td>
                        </tr>
                          {editing ? (
                            <tr className="bg-blue-50/40">
                              <td colSpan={11} className="border-t border-blue-100 px-4 py-3">
                                <div className="rounded-2xl border border-blue-100 bg-white p-3 shadow-sm">
                                  <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 xl:grid-cols-6">
                                    <label className="space-y-1">
                                      <div className="text-[11px] font-semibold text-slate-500">접수일</div>
                                      <input type="date" className="h-9 w-full rounded-xl border border-slate-200 px-3 text-[13px]" value={editingTerminationDraft.receivedDate || ""} onChange={(e)=>updateEditingTerminationDraft("receivedDate", e.target.value)} {...receivedDatePickerOnlyProps} />
                                    </label>
                                    <label className="space-y-1">
                                      <div className="text-[11px] font-semibold text-slate-500">담당자</div>
                                      <input className="h-9 w-full rounded-xl border border-amber-300 bg-amber-50 px-3 text-[13px] text-slate-800" value={editingTerminationDraft.manager || ""} onChange={(e)=>updateEditingTerminationDraft("manager", e.target.value)} />
                                    </label>
                                    <label className="space-y-1">
                                      <div className="text-[11px] font-semibold text-slate-500">고객번호</div>
                                      <input className="h-9 w-full rounded-xl border border-slate-200 px-3 text-[13px]" value={editingTerminationDraft.customerId || ""} onChange={(e)=>updateEditingTerminationDraft("customerId", e.target.value)} />
                                    </label>
                                    <label className="space-y-1">
                                      <div className="text-[11px] font-semibold text-slate-500">고객사</div>
                                      <input className="h-9 w-full rounded-xl border border-slate-200 px-3 text-[13px]" value={editingTerminationDraft.companyName || ""} onChange={(e)=>updateEditingTerminationDraft("companyName", e.target.value)} />
                                    </label>
                                    <label className="space-y-1">
                                      <div className="text-[11px] font-semibold text-slate-500">고객 부서</div>
                                      <input className="h-9 w-full rounded-xl border border-slate-200 px-3 text-[13px]" value={editingTerminationDraft.departmentName || ""} onChange={(e)=>updateEditingTerminationDraft("departmentName", e.target.value)} />
                                    </label>
                                    <label className="space-y-1">
                                      <div className="text-[11px] font-semibold text-slate-500">해지 사유</div>
                                      <select className="h-9 w-full rounded-xl border border-slate-200 px-3 text-[13px]" value={editingTerminationDraft.reason || "계약만료"} onChange={(e)=>updateEditingTerminationDraft("reason", e.target.value)}>
                                        {["계약만료","비용절감","활용도 저조","사용자퇴사","타사대체","조직개편","비용미납","폐업","합병매각","휴직/장기출장","기타"].map((item) => <option key={item} value={item}>{item}</option>)}
                                      </select>
                                    </label>
                                    {editingTerminationDraft.reason === "기타" && (
                                      <label className="space-y-1">
                                        <div className="text-[11px] font-semibold text-slate-500">기타 사유</div>
                                        <input className="h-9 w-full rounded-xl border border-slate-200 px-3 text-[13px]" value={editingTerminationDraft.reasonDetail || ""} onChange={(e)=>updateEditingTerminationDraft("reasonDetail", e.target.value)} placeholder="기타 사유" />
                                      </label>
                                    )}
                                    <label className="space-y-1">
                                      <div className="text-[11px] font-semibold text-slate-500">해지일</div>
                                      <input type="date" className="h-9 w-full rounded-xl border border-slate-200 px-3 text-[13px]" value={editingTerminationDraft.terminationDate || ""} onChange={(e)=>updateEditingTerminationDraft("terminationDate", e.target.value)} />
                                    </label>
                                    <label className="space-y-1">
                                      <div className="text-[11px] font-semibold text-slate-500">위약금</div>
                                      <input className="h-9 w-full rounded-xl border border-slate-200 px-3 text-[13px]" value={editingTerminationDraft.penalty || ""} onChange={(e)=>updateEditingTerminationDraft("penalty", e.target.value)} />
                                    </label>
                                  </div>
                                  <div className="mt-3 flex flex-wrap justify-end gap-2">
                                    <button type="button" onClick={() => handleTerminationUpdate(row.id)} className="rounded-xl bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white">수정완료 및 저장</button>
                                    <button type="button" onClick={() => handleDeleteTerminationRow(row.id)} className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700">삭제</button>
                                    <button type="button" onClick={() => { setEditingTerminationId(null); setEditingTerminationDraft({}) }} className="rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700">취소</button>
                                  </div>
                                </div>
                              </td>
                            </tr>
                          ) : null}
                          </React.Fragment>
                      )})}
                    </tbody>
                  </table>
                  </div>
                </div>
                <div className={`${cardClass} overflow-hidden p-0 ${showTerminationArchive ? "" : "hidden"}`}>
                  <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
                    <div className="text-[17px] font-bold text-slate-900">해지확정 리스트</div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={handleBulkRestoreConfirmed}
                        disabled={selectedConfirmedIds.length === 0}
                        className={`rounded-xl px-3 py-1.5 text-xs font-semibold ${
                          selectedConfirmedIds.length === 0
                            ? "border border-slate-200 bg-slate-100 text-slate-400"
                            : "border border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100"
                        }`}
                      >
                        선택 복구
                      </button>
                      <button
                        type="button"
                        onClick={handleBulkDeleteConfirmed}
                        disabled={selectedConfirmedIds.length === 0}
                        className={`rounded-xl px-3 py-1.5 text-xs font-semibold ${
                          selectedConfirmedIds.length === 0
                            ? "border border-slate-200 bg-slate-100 text-slate-400"
                            : "border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100"
                        }`}
                      >
                        선택 삭제
                      </button>
                    </div>
                  </div>
                  <div className="overflow-x-auto">
                  <table className={`${tableClass} min-w-full`}>
                    <thead>
                      <tr>
                        <th className={`${thClass} text-center`}>
                          <input
                            type="checkbox"
                            checked={confirmedTerminationItems.length > 0 && selectedConfirmedIds.length === confirmedTerminationItems.length}
                            onChange={(e) => toggleSelectAllConfirmed(e.target.checked)}
                          />
                        </th>
                        <th className={`${thClass} text-center`}>No.</th>
                        <th className={thClass}>
                          {renderSortLabel(
                            "접수일",
                            confirmedTerminationSort.key === "receivedDate",
                            confirmedTerminationSort.dir,
                            () => toggleConfirmedTerminationSort("receivedDate"),
                          )}
                        </th>
                        <th className={thClass}>담당자</th>
                        <th className={thClass}>고객번호</th>
                        <th className={thClass}>고객사</th>
                        <th className={thClass}>고객 부서</th>
                        <th className={thClass}>해지 사유</th>
                        <th className={thClass}>
                          {renderSortLabel(
                            "해지일",
                            confirmedTerminationSort.key === "terminationDate",
                            confirmedTerminationSort.dir,
                            () => toggleConfirmedTerminationSort("terminationDate"),
                          )}
                        </th>
                        <th className={thClass}>
                          {renderSortLabel(
                            "반영일",
                            confirmedTerminationSort.key === "reflectedDate",
                            confirmedTerminationSort.dir,
                            () => toggleConfirmedTerminationSort("reflectedDate"),
                          )}
                        </th>
                        <th className={`${thClass} text-right`}>위약금</th>
                        <th className={`${thClass} text-center`}>작업</th>
                      </tr>
                    </thead>
                    <tbody>
                      {confirmedTerminationItems.length === 0 ? (
                        <tr>
                          <td className={`${tdClass} text-center text-slate-400`} colSpan={12}>
                            확정된 항목이 없습니다.
                          </td>
                        </tr>
                      ) : (
                        confirmedTerminationItems.map((row: any, index: number) => {
                          const duplicateId = normalizeCustomerIdentifier(row.customerId || row.idCode)
                          const isDuplicateConfirmed = duplicateId && confirmedTerminationDuplicateIds.has(duplicateId)
                          return (
                          <tr
                            key={row.id}
                            className={
                              isDuplicateConfirmed
                                ? "bg-rose-50/90 ring-1 ring-inset ring-rose-100"
                                : "bg-white hover:bg-slate-50"
                            }
                          >
                            <td className={`${tdClass} text-center`}>
                              <input
                                type="checkbox"
                                checked={selectedConfirmedIds.includes(row.id)}
                                onChange={(e) => {
                                  const checked = e.target.checked
                                  setSelectedConfirmedIds((prev) =>
                                    checked ? [...prev, row.id] : prev.filter((id) => id !== row.id),
                                  )
                                }}
                              />
                            </td>
                            <td className={`${tdClass} text-center tabular-nums`}>{index + 1}</td>
                            <td className={`${tdClass} whitespace-nowrap tabular-nums`}>{normalizeDate(row.receivedDate)}</td>
                            <td className={tdClass}>{getTerminationManagerFallback(row) || "-"}</td>
                            <td className={tdClass}>
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className={isDuplicateConfirmed ? "rounded-md bg-rose-100 px-1.5 py-0.5 font-bold text-rose-700" : ""}>
                                  {row.customerId}
                                </span>
                                {isDuplicateConfirmed ? (
                                  <span className="rounded-full bg-rose-600 px-1.5 py-0.5 text-[10px] font-bold text-white">
                                    중복
                                  </span>
                                ) : null}
                              </div>
                            </td>
                            <td className={`${tdClass} whitespace-normal`}>{row.companyName}{renderTerminationOptionLabel(row, true)}</td>
                            <td className={`${tdClass} whitespace-nowrap`}>{row.departmentName}</td>
                            <td className={tdClass}>{row.reason}</td>
                            <td className={`${tdClass} whitespace-nowrap tabular-nums`}>{normalizeDate(row.terminationDate)}</td>
                            <td className={`${tdClass} whitespace-nowrap tabular-nums`}>{normalizeDate(row.reflectedDate)}</td>
                            <td className={`${tdClass} text-right tabular-nums`}>{row.penalty ? formatNumber(row.penalty) : ""}</td>
                            <td className={`${tdClass} text-center`}>
                              <div className="flex items-center justify-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => restoreTerminationConfirmed(row.id)}
                                className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 whitespace-nowrap"
                              >
                                복구
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteConfirmedTerminationRow(row.id)}
                                className="rounded-xl border border-rose-200 bg-white px-3 py-1.5 text-xs font-semibold text-rose-700 whitespace-nowrap hover:bg-rose-50"
                              >
                                삭제
                              </button>
                              </div>
                            </td>
                          </tr>
                          )
                        })
                      )}
                    </tbody>
                  </table>
                  </div>
                </div>
                <div className={`${cardClass} overflow-hidden p-0 ${showTerminationArchive ? "hidden" : ""}`}>
                  <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
                    <div className="text-[17px] font-bold text-slate-900">청구보류 리스트</div>
                    <div className="flex flex-wrap items-center gap-2 text-[12px] text-slate-600">
                      <input
                        className="h-9 w-56 rounded-xl border border-slate-200 bg-white px-3 text-[12px]"
                        placeholder="고객사/담당자/고객번호 검색"
                        value={holdQuery}
                        onChange={(e) => setHoldQuery(e.currentTarget.value)}
                        onInput={(e) => setHoldQuery(e.currentTarget.value)}
                        onCompositionEnd={(e) => setHoldQuery(e.currentTarget.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault()
                            setHoldQuery(e.currentTarget.value.trim())
                          }
                        }}
                      />
                      <select
                        className="h-9 rounded-xl border border-slate-200 bg-white px-3 text-[12px]"
                        value={holdReceivedDateFilter}
                        onChange={(e) => setHoldReceivedDateFilter(e.target.value)}
                      >
                        {holdReceivedDateOptions.map((option) => (
                          <option key={`hold-received-${option}`} value={option}>
                            {option === "all" ? "접수일 전체" : option}
                          </option>
                        ))}
                      </select>
                      <select
                        className="h-9 rounded-xl border border-slate-200 bg-white px-3 text-[12px]"
                        value={holdEndDateFilter}
                        onChange={(e) => setHoldEndDateFilter(e.target.value)}
                      >
                        {holdEndDateOptions.map((option) => (
                          <option key={`hold-end-${option}`} value={option}>
                            {option === "all" ? "종료일 전체" : formatMonthLabel(option)}
                          </option>
                        ))}
                      </select>
                      {(holdQuery || holdReceivedDateFilter !== "all" || holdEndDateFilter !== "all") && (
                        <button
                          type="button"
                          className="h-9 rounded-xl border border-slate-200 px-3 text-[11px] font-semibold text-slate-600"
                          onClick={() => {
                            setHoldQuery("")
                            setHoldReceivedDateFilter("all")
                            setHoldEndDateFilter("all")
                          }}
                        >
                          필터 초기화
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={handleReleaseSelectedHoldRows}
                        disabled={selectedHoldIds.length === 0}
                        className={`h-9 rounded-xl px-3 text-[12px] font-semibold ${
                          selectedHoldIds.length === 0
                            ? "border border-slate-200 bg-slate-100 text-slate-400"
                            : "border border-amber-200 bg-amber-50 text-amber-700 hover:bg-amber-100"
                        }`}
                      >
                        청구재개
                      </button>
                    </div>
                  </div>
                  <div className="overflow-x-auto">
                  <table className={`${tableClass} min-w-full`}>
                    <thead>
                      <tr>
                        <th className={`${thClass} text-center`}>
                          <input
                            type="checkbox"
                            checked={filteredHoldItems.length > 0 && selectedHoldIds.length === filteredHoldItems.length}
                            onChange={(e) => toggleSelectAllHoldItems(e.target.checked)}
                          />
                        </th>
                        <th className={`${thClass} text-center`}>No.</th>
                        <th className={thClass}>
                          {renderSortLabel("접수일", holdSort.key === "receivedDate", holdSort.dir, () => toggleHoldSort("receivedDate"))}
                        </th>
                        <th className={thClass}>담당자</th>
                        <th className={thClass}>고객번호</th>
                        <th className={thClass}>고객사</th>
                        <th className={thClass}>고객 부서</th>
                        <th className={thClass}>보류 사유</th>
                        <th className={thClass}>
                          {renderSortLabel("시작일", holdSort.key === "startDate", holdSort.dir, () => toggleHoldSort("startDate"))}
                        </th>
                        <th className={thClass}>
                          {renderSortLabel("종료일", holdSort.key === "endDate", holdSort.dir, () => toggleHoldSort("endDate"))}
                        </th>
                        <th className={thClass}>비고</th>
                        <th className={`${thClass} text-center`}>작업</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredHoldItems.map((row: any, index: number) => {
                        const editing = editingHoldId === row.id
                        const startsLater = isFutureBillingHold(row, currentBillingHoldMonthKey)
                        return (
                          <React.Fragment key={row.id}>
                          <tr className={`${editing ? "bg-blue-50/40" : startsLater ? "bg-amber-50/80 text-slate-500" : ""} ${recentHoldId === row.id ? "recent-row-flash" : ""}`}>
                          <td className={`${tdClass} text-center`}>
                            <input
                              type="checkbox"
                              checked={selectedHoldIds.includes(row.id)}
                              onChange={(e) => {
                                const checked = e.target.checked
                                setSelectedHoldIds((prev) =>
                                  checked ? [...prev, row.id] : prev.filter((id) => id !== row.id),
                                )
                              }}
                            />
                          </td>
                          <td className={`${tdClass} text-center tabular-nums`}>{index + 1}</td>
                          <td className={`${tdClass} whitespace-nowrap tabular-nums`}>{normalizeDate(row.receivedDate)}</td>
                          <td className={tdClass}>{row.manager}</td>
                          <td className={tdClass}>{row.customerId}</td>
                          <td className={`${tdClass} whitespace-normal`}>{row.companyName}{renderTerminationOptionLabel(row)}</td>
                          <td className={`${tdClass} whitespace-nowrap`}>{row.departmentName}</td>
                          <td className={tdClass}>{row.reason}</td>
                          <td className={`${tdClass} whitespace-nowrap tabular-nums`}>
                            <div className="inline-flex items-center gap-2">
                              <span>{formatMonthLabel(row.startDate)}</span>
                              {startsLater ? (
                                <span className="rounded-full border border-amber-200 bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-700">
                                  카운트 제외
                                </span>
                              ) : null}
                            </div>
                          </td>
                          <td className={`${tdClass} whitespace-nowrap tabular-nums`}>{formatMonthLabel(row.endDate)}</td>
                          <td className={`${tdClass} max-w-[240px] text-left`}>
                            <div className="truncate" title={row.note || ""}>{row.note}</div>
                          </td>
                          <td className={`${tdClass} text-center`}>
                            {editing ? (
                              <span className="inline-flex rounded-full bg-blue-100 px-2.5 py-1 text-[11px] font-bold text-blue-700">수정 중</span>
                            ) : (
                              <div className="flex items-center justify-center gap-2 whitespace-nowrap">
                                <button
                                  type="button"
                                  onClick={() => startHoldEdit(row)}
                                  className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 whitespace-nowrap"
                                >
                                  수정
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                          {editing ? (
                            <tr className="bg-blue-50/40">
                              <td colSpan={12} className="border-t border-blue-100 px-4 py-3">
                                <div className="rounded-2xl border border-blue-100 bg-white p-3 shadow-sm">
                                  <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 xl:grid-cols-6">
                                    <label className="space-y-1">
                                      <div className="text-[11px] font-semibold text-slate-500">접수일</div>
                                      <input type="date" className="h-9 w-full rounded-xl border border-slate-200 px-3 text-[13px]" value={editingHoldDraft.receivedDate || ""} onChange={(e)=>updateEditingHoldDraft("receivedDate", e.target.value)} {...receivedDatePickerOnlyProps} />
                                    </label>
                                    <label className="space-y-1">
                                      <div className="text-[11px] font-semibold text-slate-500">담당자</div>
                                      <input className="h-9 w-full rounded-xl border border-amber-300 bg-amber-50 px-3 text-[13px] text-slate-800" value={editingHoldDraft.manager || ""} onChange={(e)=>updateEditingHoldDraft("manager", e.target.value)} />
                                    </label>
                                    <label className="space-y-1">
                                      <div className="text-[11px] font-semibold text-slate-500">고객번호</div>
                                      <input className="h-9 w-full rounded-xl border border-slate-200 px-3 text-[13px]" value={editingHoldDraft.customerId || ""} onChange={(e)=>updateEditingHoldDraft("customerId", e.target.value)} />
                                    </label>
                                    <label className="space-y-1">
                                      <div className="text-[11px] font-semibold text-slate-500">고객사</div>
                                      <input className="h-9 w-full rounded-xl border border-slate-200 px-3 text-[13px]" value={editingHoldDraft.companyName || ""} onChange={(e)=>updateEditingHoldDraft("companyName", e.target.value)} />
                                    </label>
                                    <label className="space-y-1">
                                      <div className="text-[11px] font-semibold text-slate-500">고객 부서</div>
                                      <input className="h-9 w-full rounded-xl border border-slate-200 px-3 text-[13px]" value={editingHoldDraft.departmentName || ""} onChange={(e)=>updateEditingHoldDraft("departmentName", e.target.value)} />
                                    </label>
                                    <label className="space-y-1">
                                      <div className="text-[11px] font-semibold text-slate-500">보류 사유</div>
                                      <select className="h-9 w-full rounded-xl border border-slate-200 px-3 text-[13px]" value={editingHoldDraft.reason || "사용자퇴사"} onChange={(e)=>updateEditingHoldDraft("reason", e.target.value)}>
                                        {["사용자퇴사","사용자이동","계약만료","비용절감","휴직/장기출장","기타"].map((item) => <option key={item} value={item}>{item}</option>)}
                                      </select>
                                    </label>
                                    {editingHoldDraft.reason === "기타" && (
                                      <label className="space-y-1">
                                        <div className="text-[11px] font-semibold text-slate-500">기타 사유</div>
                                        <input className="h-9 w-full rounded-xl border border-slate-200 px-3 text-[13px]" value={editingHoldDraft.reasonDetail || ""} onChange={(e)=>updateEditingHoldDraft("reasonDetail", e.target.value)} placeholder="기타 사유" />
                                      </label>
                                    )}
                                    <label className="space-y-1">
                                      <div className="text-[11px] font-semibold text-slate-500">시작일</div>
                                      <input type="month" className="h-9 w-full rounded-xl border border-slate-200 px-3 text-[13px]" value={editingHoldDraft.startDate || ""} onChange={(e)=>updateEditingHoldDraft("startDate", e.target.value)} />
                                    </label>
                                    <label className="space-y-1">
                                      <div className="text-[11px] font-semibold text-slate-500">종료일</div>
                                      <input type="month" className="h-9 w-full rounded-xl border border-slate-200 px-3 text-[13px]" value={editingHoldDraft.endDate || ""} onChange={(e)=>updateEditingHoldDraft("endDate", e.target.value)} />
                                    </label>
                                    <label className="col-span-2 space-y-1 lg:col-span-2 xl:col-span-3">
                                      <div className="text-[11px] font-semibold text-slate-500">비고</div>
                                      <input className="h-9 w-full rounded-xl border border-slate-200 px-3 text-[13px]" value={editingHoldDraft.note || ""} onChange={(e)=>updateEditingHoldDraft("note", e.target.value)} placeholder="비고" />
                                    </label>
                                  </div>
                                  <div className="mt-3 flex flex-wrap justify-end gap-2">
                                    <button type="button" onClick={() => handleHoldUpdate(row.id)} className="rounded-xl bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white">수정완료 및 저장</button>
                                    <button type="button" onClick={() => handleMoveHoldToTermination(row.id)} className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700">해지이동</button>
                                    <button type="button" onClick={() => handleDeleteHoldRow(row.id)} className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700">삭제</button>
                                    <button type="button" onClick={() => { setEditingHoldId(null); setEditingHoldDraft({}) }} className="rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700">취소</button>
                                  </div>
                                </div>
                              </td>
                            </tr>
                          ) : null}
                          </React.Fragment>
                      )})}
                    </tbody>
                  </table>
                  </div>
                </div>
                <div className={`${cardClass} overflow-hidden p-0 hidden`}>
                  <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
                    <div className="text-[17px] font-bold text-slate-900">청구보류 해제 리스트</div>
                    <button
                      type="button"
                      onClick={handleBulkRestoreReleased}
                      disabled={selectedReleasedIds.length === 0}
                      className={`rounded-xl px-3 py-1.5 text-xs font-semibold ${
                        selectedReleasedIds.length === 0
                          ? "border border-slate-200 bg-slate-100 text-slate-400"
                          : "border border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100"
                      }`}
                    >
                      선택 복구
                    </button>
                  </div>
                  <div className="overflow-x-auto">
                  <table className={`${tableClass} min-w-full`}>
                    <thead>
                      <tr>
                        <th className={`${thClass} text-center`}>
                          <input
                            type="checkbox"
                            checked={releasedHoldItems.length > 0 && selectedReleasedIds.length === releasedHoldItems.length}
                            onChange={(e) => toggleSelectAllReleased(e.target.checked)}
                          />
                        </th>
                        <th className={`${thClass} text-center`}>No.</th>
                        <th className={thClass}>
                          {renderSortLabel("접수일", holdSort.key === "receivedDate", holdSort.dir, () => toggleHoldSort("receivedDate"))}
                        </th>
                        <th className={thClass}>담당자</th>
                        <th className={thClass}>고객번호</th>
                        <th className={thClass}>고객사</th>
                        <th className={thClass}>고객 부서</th>
                        <th className={thClass}>보류 사유</th>
                        <th className={thClass}>
                          {renderSortLabel("시작일", holdSort.key === "startDate", holdSort.dir, () => toggleHoldSort("startDate"))}
                        </th>
                        <th className={thClass}>
                          {renderSortLabel("종료일", holdSort.key === "endDate", holdSort.dir, () => toggleHoldSort("endDate"))}
                        </th>
                        <th className={thClass}>비고</th>
                        <th className={thClass}>반영일</th>
                        <th className={`${thClass} text-center`}>작업</th>
                      </tr>
                    </thead>
                    <tbody>
                      {releasedHoldItems.length === 0 ? (
                        <tr>
                          <td className={`${tdClass} text-center text-slate-400`} colSpan={13}>
                            해제된 항목이 없습니다.
                          </td>
                        </tr>
                      ) : (
                        releasedHoldItems.map((row: any, index: number) => (
                          <tr key={row.id} className="bg-amber-50">
                            <td className={`${tdClass} text-center`}>
                              <input
                                type="checkbox"
                                checked={selectedReleasedIds.includes(row.id)}
                                onChange={(e) => {
                                  const checked = e.target.checked
                                  setSelectedReleasedIds((prev) =>
                                    checked ? [...prev, row.id] : prev.filter((id) => id !== row.id),
                                  )
                                }}
                              />
                            </td>
                            <td className={`${tdClass} text-center tabular-nums`}>{index + 1}</td>
                            <td className={`${tdClass} whitespace-nowrap tabular-nums`}>{normalizeDate(row.receivedDate)}</td>
                            <td className={tdClass}>{row.manager}</td>
                            <td className={tdClass}>{row.customerId}</td>
                            <td className={`${tdClass} whitespace-normal`}>{row.companyName}{renderTerminationOptionLabel(row)}</td>
                            <td className={`${tdClass} whitespace-nowrap`}>{row.departmentName}</td>
                            <td className={tdClass}>{row.reason}</td>
                            <td className={`${tdClass} whitespace-nowrap tabular-nums`}>{formatMonthLabel(row.startDate)}</td>
                            <td className={`${tdClass} whitespace-nowrap tabular-nums`}>{formatMonthLabel(row.endDate)}</td>
                            <td className={`${tdClass} min-w-[180px] text-left`}>{row.note}</td>
                            <td className={`${tdClass} whitespace-nowrap tabular-nums`}>{normalizeDate(row.reflectedDate)}</td>
                            <td className={`${tdClass} text-center`}>
                              <button
                                type="button"
                                onClick={() => restoreReleasedHoldRow(row.id)}
                                className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 whitespace-nowrap"
                              >
                                복구
                              </button>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                  </div>
                </div>
                </div>
            </div>
          )}

          {view === "option-dashboard" && (
            <div className="space-y-4">
              <OptionDashboardPage />
            </div>
          )}

          </ReportReadonlyBoundary>
        </main>
      </div>
    </div>
  )
}



