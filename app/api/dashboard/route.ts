import path from "path"
import { createHash } from "crypto"
import { NextResponse, after } from "next/server"
import { buildPermissionIndex, filterContractsForUser, getContractAccessScope, hasPermission } from "@/lib/auth/permissions"
import { getRequestIp, requireApiPermission } from "@/lib/auth/server"
import { appendActivityLog, updateAuthState } from "@/lib/auth/store"
import { resolveRequestSession } from "@/lib/auth/session"
import { ensureManualWeeklyRestore } from "@/lib/manual-weekly-restore"
import { readAnnualReportsSnapshot, readDashboardState, readDashboardStateSlices, readTerminationWriteSnapshot, writeDashboardState, writeTerminationDashboardState } from "@/lib/shared-db-store"
import { mergeTypeAnalysisState } from "@/lib/type-analysis-persistence"
import { canApplyLegacyTypeAnalysisCorrection } from "@/lib/type-analysis-year"
import { preserveContractWeeklySelections } from "@/lib/contract-weekly-selection"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const DATA_PATH = path.join(process.cwd(), "data", "app-state.json")
const FALLBACK_PATH = path.join(process.cwd(), "api-dashboard-response.json")

const EMPTY_DASHBOARD = { ui: {}, contracts: [], termination: {} }
const TYPE_ANALYSIS_NEW_CONTRACT_CORRECTIONS = [
  { idCode: "E260289", companyName: "우리자산운용", departmentName: "LDI본부", recommender: "조홍희", industry: "자산운용" },
  { idCode: "E260288", companyName: "우리자산운용", departmentName: "LDI본부", recommender: "조홍희", industry: "자산운용" },
  { idCode: "E260287", companyName: "우리자산운용", departmentName: "LDI본부", recommender: "조홍희", industry: "자산운용" },
  { idCode: "E260338", companyName: "대신증권", departmentName: "랩사업부", recommender: "이상철", industry: "국내증권" },
  { idCode: "E260362", companyName: "메리츠증권", departmentName: "차익전략팀", recommender: "이상철", industry: "국내증권" },
] as const
const TYPE_ANALYSIS_NEW_CONTRACT_CORRECTION_IDS = new Set<string>(
  TYPE_ANALYSIS_NEW_CONTRACT_CORRECTIONS.map((row) => row.idCode),
)
const TYPE_ANALYSIS_NEW_CONTRACT_REFLECTED_DATE = "2026.09.16"
const DASHBOARD_VIEW_KEYS = [
  "dailyReport",
  "weeklyReport",
  "manualInput",
  "newContractsList",
  "weeklySelection",
  "typeAnalysis",
  "collectionManagement",
  "terminationManagement",
  "optionDashboard",
] as const
const DASHBOARD_EDIT_KEYS = [
  "dailyReport",
  "manualInput",
  "newContractsList",
  "weeklySelection",
  "typeAnalysis",
  "collectionManagement",
  "terminationManagement",
] as const

const DASHBOARD_STATE_SLICE_KEYS = [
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
] as const

type DashboardStateSliceKey = (typeof DASHBOARD_STATE_SLICE_KEYS)[number]

class DashboardConflictError extends Error {
  status = 409
}

function isTransientStoreError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error || "")
  return /connect|connection|socket|timeout|timed out|econn|redis/i.test(message)
}

function publicSaveErrorMessage(error: unknown, fallback: string) {
  if (isTransientStoreError(error)) {
    return "저장소 연결이 일시적으로 불안정합니다. 다시 시도해주세요."
  }
  return error instanceof Error ? error.message : fallback
}

function normalizeContractIdCode(value: unknown) {
  return String(value ?? "").trim().replace(/\s+/g, "").toUpperCase()
}

function normalizeDashboardDate(value: unknown) {
  const digits = String(value ?? "").replace(/[^\d]/g, "")
  if (digits.length > 8) return `${digits.slice(0, 4)}.${digits.slice(4, 6)}.${digits.slice(6, 8)}`
  if (digits.length === 8) return `${digits.slice(0, 4)}.${digits.slice(4, 6)}.${digits.slice(6, 8)}`
  if (digits.length === 6) return `20${digits.slice(0, 2)}.${digits.slice(2, 4)}.${digits.slice(4, 6)}`
  return String(value ?? "").trim()
}

function safeText(value: unknown) {
  return String(value ?? "").trim()
}

function getUpcomingThursdayLabel(baseDate = new Date()) {
  const seoul = new Date(baseDate.toLocaleString("en-US", { timeZone: "Asia/Seoul" }))
  const daysUntilThursday = (4 - seoul.getDay() + 7) % 7
  seoul.setDate(seoul.getDate() + daysUntilThursday)
  const yyyy = seoul.getFullYear()
  const mm = String(seoul.getMonth() + 1).padStart(2, "0")
  const dd = String(seoul.getDate()).padStart(2, "0")
  return `${yyyy}.${mm}.${dd}`
}

function addRequestedMissingNewContractsToTypeAnalysis(data: any) {
  if (!canApplyLegacyTypeAnalysisCorrection(data)) return { data, changed: false, addedIds: [] as string[] }
  const contracts = Array.isArray(data?.contracts) ? data.contracts : []
  const typeAnalysis = data?.typeAnalysis
  const records = Array.isArray(typeAnalysis?.newReplacement?.records)
    ? typeAnalysis.newReplacement.records
    : []
  if (!typeAnalysis?.newReplacement) {
    return { data, changed: false, addedIds: [] as string[] }
  }

  const existingIds = new Set(records.map((row: any) => normalizeContractIdCode(row?.idCode || row?.customerId)))
  const contractById = new Map<string, any>(
    contracts
      .map((row: any) => [normalizeContractIdCode(row?.idCode || row?.customerId), row] as [string, any])
      .filter((entry: [string, any]) => TYPE_ANALYSIS_NEW_CONTRACT_CORRECTION_IDS.has(entry[0])),
  )
  const reflectedDate = getUpcomingThursdayLabel()
  let reflectedDateChanged = false
  const correctedRecords = records.map((row: any) => {
    const idCode = normalizeContractIdCode(row?.idCode || row?.customerId)
    if (!TYPE_ANALYSIS_NEW_CONTRACT_CORRECTION_IDS.has(idCode) || row?.date === TYPE_ANALYSIS_NEW_CONTRACT_REFLECTED_DATE) {
      return row
    }
    reflectedDateChanged = true
    return { ...row, date: TYPE_ANALYSIS_NEW_CONTRACT_REFLECTED_DATE, correctedAt: new Date().toISOString() }
  })
  const additions: any[] = []
  TYPE_ANALYSIS_NEW_CONTRACT_CORRECTIONS.forEach((correction) => {
    const { idCode } = correction
    if (existingIds.has(idCode)) return
    const row = contractById.get(idCode)
    const industry = safeText(row?.industry || correction.industry)
    additions.push({
      no: correctedRecords.length + additions.length + 1,
      date: TYPE_ANALYSIS_NEW_CONTRACT_REFLECTED_DATE,
      sourceDate: normalizeDashboardDate(row?.registrationDate || row?.createdAt || reflectedDate),
      idCode,
      companyName: safeText(row?.companyName || correction.companyName),
      departmentName: safeText(row?.departmentName || correction.departmentName),
      recommender: safeText(row?.recommender || correction.recommender),
      industry,
      businessType: safeText(row?.businessType || row?.workType) || "기타",
      replacementType: "신규",
      replacementFlags: {
        "체크": 0,
        "마켓포인트": 0,
        "블룸버그": 0,
        "로이터": 0,
        "한경머니·기타": 0,
        "신규": 1,
      },
      note: safeText(row?.note),
      group: industry,
      areaGroup: industry,
      sourceId: safeText(row?.id) || `type-analysis-correction-${idCode}`,
      correctedAt: new Date().toISOString(),
    })
  })
  if (!additions.length && !reflectedDateChanged) return { data, changed: false, addedIds: [] as string[] }

  const nextRecords = [...correctedRecords, ...additions].map((row: any, index: number) => ({ ...row, no: index + 1 }))
  return {
    data: {
      ...data,
      typeAnalysis: {
        ...typeAnalysis,
        updatedAt: new Date().toISOString(),
        newReplacement: {
          ...typeAnalysis.newReplacement,
          asOf: `${reflectedDate}(목) 기준`,
          records: nextRecords,
        },
      },
    },
    changed: true,
    addedIds: additions.map((row) => row.idCode),
  }
}

function isOwnedContractForUser(contract: any, user: any) {
  const createdBy = String(contract?.createdBy || "").trim()
  const recommenderUserId = String(contract?.recommenderUserId || "").trim()
  const recommender = String(contract?.recommender || "").trim()
  return createdBy === user.id || recommenderUserId === user.id || recommender === user.name
}

function parseTimestamp(value: unknown) {
  const time = Date.parse(String(value || ""))
  return Number.isFinite(time) ? time : 0
}

function dailyReportEntryKey(entry: any) {
  const date = safeText(entry?.date)
  const teamName = safeText(entry?.teamName)
  const userName = safeText(entry?.userName)
  const userId = safeText(entry?.userId)
  const id = safeText(entry?.id)
  if (date && userId) return `${date}::${userId}`
  if (date && teamName && userName) return `${date}::${teamName}::${userName}`
  return id || `${Date.now()}::${Math.random()}`
}

function dailyReportEntryWeight(entry: any) {
  return [
    safeText(entry?.reportBody),
    safeText(entry?.plannedTasks),
    safeText(entry?.submittedAt),
  ].filter(Boolean).length
}

function pickLatestDailyReportEntry(existing: any, incoming: any) {
  if (!existing) return incoming
  const existingTime = parseTimestamp(existing?.updatedAt || existing?.submittedAt)
  const incomingTime = parseTimestamp(incoming?.updatedAt || incoming?.submittedAt)
  if (incomingTime > existingTime) return { ...existing, ...incoming }
  if (incomingTime < existingTime) return existing
  return dailyReportEntryWeight(incoming) >= dailyReportEntryWeight(existing) ? { ...existing, ...incoming } : existing
}

function mergeDailyReportState(existingDailyReport: any, incomingDailyReport: any) {
  if (!incomingDailyReport || typeof incomingDailyReport !== "object" || Array.isArray(incomingDailyReport)) {
    return incomingDailyReport
  }

  const mergedReports = new Map<string, any>()
  const existingReports = Array.isArray(existingDailyReport?.reports) ? existingDailyReport.reports : []
  const incomingReports = Array.isArray(incomingDailyReport?.reports) ? incomingDailyReport.reports : []

  existingReports.forEach((entry: any) => {
    mergedReports.set(dailyReportEntryKey(entry), entry)
  })
  incomingReports.forEach((entry: any) => {
    const key = dailyReportEntryKey(entry)
    mergedReports.set(key, pickLatestDailyReportEntry(mergedReports.get(key), entry))
  })

  const summaryMap = new Map<string, any>()
  const mergeSummary = (summary: any) => {
    const key = [
      safeText(summary?.date),
      safeText(summary?.createdBy),
      safeText(summary?.content),
    ].join("::")
    const existing = summaryMap.get(key)
    if (!existing || parseTimestamp(summary?.createdAt) >= parseTimestamp(existing?.createdAt)) {
      summaryMap.set(key, summary)
    }
  }
  ;(Array.isArray(existingDailyReport?.aiSummaries) ? existingDailyReport.aiSummaries : []).forEach(mergeSummary)
  ;(Array.isArray(incomingDailyReport?.aiSummaries) ? incomingDailyReport.aiSummaries : []).forEach(mergeSummary)

  return {
    ...existingDailyReport,
    ...incomingDailyReport,
    reports: Array.from(mergedReports.values()),
    aiSummaries: Array.from(summaryMap.values()),
  }
}

function getCrossUserDailyReportWrites(existingDailyReport: any, incomingDailyReport: any, actorUserId: string) {
  const existingReports = Array.isArray(existingDailyReport?.reports) ? existingDailyReport.reports : []
  const incomingReports: any[] = Array.isArray(incomingDailyReport?.reports) ? incomingDailyReport.reports : []
  const existingByKey = new Map<string, any>(existingReports.map((entry: any) => [dailyReportEntryKey(entry), entry]))

  return incomingReports.flatMap((entry: any) => {
    const userId = safeText(entry?.userId)
    const date = safeText(entry?.date)
    if (!userId || !date || userId === actorUserId) return []

    const existing = existingByKey.get(dailyReportEntryKey(entry))
    const selected = pickLatestDailyReportEntry(existing, entry)
    if (existing && ["reportBody", "plannedTasks", "submittedAt", "statusOverride", "updatedAt"].every(
      (key) => safeText((selected as any)?.[key]) === safeText(existing?.[key]),
    )) return []

    return [{
      userId,
      userName: safeText(entry?.userName) || userId,
      date,
      action: safeText(entry?.submittedAt) ? "제출" : "임시저장",
      isNew: !existing,
    }]
  })
}

function mergeManualSaveHistory(existingHistory: any, incomingHistory: any) {
  const map = new Map<string, any>()
  const addRows = (rows: any) => {
    if (!Array.isArray(rows)) return
    rows.forEach((row: any) => {
      const id = safeText(row?.id || row?.savedAt || row?.createdAt)
      if (!id) return
      const existing = map.get(id)
      if (!existing || parseTimestamp(row?.savedAt || row?.createdAt) >= parseTimestamp(existing?.savedAt || existing?.createdAt)) {
        map.set(id, row)
      }
    })
  }
  addRows(existingHistory)
  addRows(incomingHistory)
  return Array.from(map.values())
    .sort((a, b) => parseTimestamp(b?.savedAt || b?.createdAt) - parseTimestamp(a?.savedAt || a?.createdAt))
    .slice(0, 10)
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value ?? null))
}

function buildCurrentWeeklyReportSnapshot(weeklyReport: any) {
  if (!weeklyReport || typeof weeklyReport !== "object" || Array.isArray(weeklyReport)) return null
  const savedAt = safeText(weeklyReport?.manualLastSavedAt || weeklyReport?.manualRestoredAt || weeklyReport?.updatedAt)
  const hasManualPayload =
    Array.isArray(weeklyReport?.revenueRows) ||
    Array.isArray(weeklyReport?.goalRows) ||
    Array.isArray(weeklyReport?.terminationOverviewRows) ||
    Array.isArray(weeklyReport?.weeklyIndustryOverviewRows) ||
    Array.isArray(weeklyReport?.additionalSales)
  if (!savedAt && !hasManualPayload) return null
  const stableId = safeText(weeklyReport?.manualSaveVersion || weeklyReport?.manualRestoreId || savedAt || "current")
  return {
    id: `server-current-weekly-${stableId}`,
    savedAt: savedAt || new Date().toISOString(),
    savedBy: safeText(weeklyReport?.manualLastSavedBy) || "server-current",
    reason: "server-before-weekly-save",
    revenueHeaderText: weeklyReport?.revenueHeaderText,
    revenueUnitPrice: weeklyReport?.revenueUnitPrice,
    additionalContractCount: weeklyReport?.additionalContractCount,
    subtitleOne: weeklyReport?.subtitleOne,
    subtitleTwo: weeklyReport?.subtitleTwo,
    revenueNoteText: weeklyReport?.revenueNoteText,
    revenueRows: cloneJson(weeklyReport?.revenueRows || []),
    goalRows: cloneJson(weeklyReport?.goalRows || []),
    manualSummary: cloneJson(weeklyReport?.manualSummary || {}),
    industryStats: cloneJson(weeklyReport?.industryStats || []),
    paidOptionInfoColumns: cloneJson(weeklyReport?.paidOptionInfoColumns || []),
    terminationOverviewRows: cloneJson(weeklyReport?.terminationOverviewRows || []),
    weeklyIndustryOverviewRows: cloneJson(weeklyReport?.weeklyIndustryOverviewRows || []),
    additionalSales: cloneJson(weeklyReport?.additionalSales || []),
  }
}

function isStaleManualWeeklyReport(existingWeeklyReport: any, incomingWeeklyReport: any) {
  const existingTime = parseTimestamp(existingWeeklyReport?.manualLastSavedAt || existingWeeklyReport?.manualRestoredAt)
  const incomingTime = parseTimestamp(incomingWeeklyReport?.manualLastSavedAt || incomingWeeklyReport?.manualRestoredAt)
  return existingTime > 0 && (!incomingTime || incomingTime < existingTime)
}

function mergeWeeklyReportState(existingWeeklyReport: any, incomingWeeklyReport: any) {
  if (!incomingWeeklyReport || typeof incomingWeeklyReport !== "object" || Array.isArray(incomingWeeklyReport)) {
    return incomingWeeklyReport
  }
  if (isStaleManualWeeklyReport(existingWeeklyReport, incomingWeeklyReport)) {
    throw new DashboardConflictError("최신 수동입력 저장본이 있어 오래된 화면 저장을 차단했습니다. 새로고침 후 다시 저장해주세요.")
  }
  const currentSnapshot = buildCurrentWeeklyReportSnapshot(existingWeeklyReport)
  const incomingHistory = [
    ...(currentSnapshot ? [currentSnapshot] : []),
    ...(Array.isArray(incomingWeeklyReport?.manualSaveHistory) ? incomingWeeklyReport.manualSaveHistory : []),
  ]
  return {
    ...incomingWeeklyReport,
    manualRestoreId: incomingWeeklyReport?.manualRestoreId || existingWeeklyReport?.manualRestoreId,
    manualRestoredAt: incomingWeeklyReport?.manualRestoredAt || existingWeeklyReport?.manualRestoredAt,
    manualSaveHistory: mergeManualSaveHistory(
      existingWeeklyReport?.manualSaveHistory,
      incomingHistory,
    ),
  }
}

function mergeDashboardUiState(existingUi: any, incomingUi: any) {
  if (!incomingUi || typeof incomingUi !== "object" || Array.isArray(incomingUi)) return incomingUi
  const existingMenuUpdatedAt =
    existingUi?.menuUpdatedAt && typeof existingUi.menuUpdatedAt === "object" && !Array.isArray(existingUi.menuUpdatedAt)
      ? existingUi.menuUpdatedAt
      : {}
  const incomingMenuUpdatedAt =
    incomingUi?.menuUpdatedAt && typeof incomingUi.menuUpdatedAt === "object" && !Array.isArray(incomingUi.menuUpdatedAt)
      ? incomingUi.menuUpdatedAt
      : {}
  return {
    ...(existingUi || {}),
    ...incomingUi,
    menuUpdatedAt: {
      ...existingMenuUpdatedAt,
      ...incomingMenuUpdatedAt,
    },
    manualWeeklyRestore: incomingUi?.manualWeeklyRestore || existingUi?.manualWeeklyRestore,
  }
}

const MANUAL_WEEKLY_HISTORY_FIELDS = [
  "revenueHeaderText",
  "revenueUnitPrice",
  "additionalContractCount",
  "subtitleOne",
  "subtitleTwo",
  "revenueNoteText",
  "manualSummary",
  "revenueRows",
  "goalRows",
  "industryStats",
  "paidOptionInfoColumns",
  "terminationOverviewRows",
  "weeklyIndustryOverviewRows",
  "additionalSales",
] as const

function findLatestManualSaveSnapshot(weeklyReport: any) {
  const history = Array.isArray(weeklyReport?.manualSaveHistory) ? weeklyReport.manualSaveHistory : []
  return history
    .filter((row: any) => parseTimestamp(row?.savedAt || row?.createdAt) > 0)
    .sort((a: any, b: any) => parseTimestamp(b?.savedAt || b?.createdAt) - parseTimestamp(a?.savedAt || a?.createdAt))[0]
}

function restoreWeeklyReportFromHistoryIfNeeded(data: any) {
  const weeklyReport = data?.weeklyReport
  if (!weeklyReport || typeof weeklyReport !== "object" || Array.isArray(weeklyReport)) {
    return { data, changed: false }
  }
  const latestSnapshot = findLatestManualSaveSnapshot(weeklyReport)
  const latestTime = parseTimestamp(latestSnapshot?.savedAt || latestSnapshot?.createdAt)
  const currentTime = parseTimestamp(weeklyReport?.manualLastSavedAt || weeklyReport?.manualRestoredAt)
  if (!latestSnapshot || !latestTime || latestTime <= currentTime) return { data, changed: false }

  const now = new Date().toISOString()
  const nextWeeklyReport: any = {
    ...weeklyReport,
    manualLastSavedAt: safeText(latestSnapshot?.savedAt || latestSnapshot?.createdAt) || weeklyReport?.manualLastSavedAt,
    manualLastSavedBy: safeText(latestSnapshot?.savedBy) || weeklyReport?.manualLastSavedBy || "history-restore",
    manualRecoveredAt: now,
    manualRecoverySourceId: safeText(latestSnapshot?.id),
  }
  MANUAL_WEEKLY_HISTORY_FIELDS.forEach((field) => {
    if (latestSnapshot?.[field] !== undefined) {
      nextWeeklyReport[field] = cloneJson(latestSnapshot[field])
    }
  })
  return {
    data: {
      ...data,
      weeklyReport: nextWeeklyReport,
      ui: {
        ...(data?.ui || {}),
        menuUpdatedAt: {
          ...(data?.ui?.menuUpdatedAt || {}),
          "manual-input": now,
          "weekly-report": now,
        },
      },
    },
    changed: true,
  }
}

function rowMergeKey(row: any) {
  const id = safeText(row?.id)
  if (id) return `id:${id}`
  const customerId = normalizeContractIdCode(row?.customerId || row?.idCode)
  return customerId ? `customer:${customerId}` : ""
}

function addRowMergeKey(target: Set<string>, row: any) {
  const id = safeText(row?.id)
  if (id) target.add(`id:${id}`)
  const customerId = normalizeContractIdCode(row?.customerId || row?.idCode)
  if (customerId) target.add(`customer:${customerId}`)
}

function buildRowMergeKeySet(...rowGroups: any[][]) {
  const keys = new Set<string>()
  rowGroups.forEach((rows) => {
    if (!Array.isArray(rows)) return
    rows.forEach((row) => addRowMergeKey(keys, row))
  })
  return keys
}

function mergeTerminationActiveRow(existingRow: any, incomingRow: any) {
  if (!existingRow) return incomingRow

  const existingSelected = Boolean(existingRow?.selected)
  const incomingSelected = Boolean(incomingRow?.selected)
  const existingSelectedAt = safeText(existingRow?.selectedUpdatedAt || existingRow?.selectionUpdatedAt)
  const incomingSelectedAt = safeText(incomingRow?.selectedUpdatedAt || incomingRow?.selectionUpdatedAt)
  const existingSelectedTime = parseTimestamp(existingSelectedAt)
  const incomingSelectedTime = parseTimestamp(incomingSelectedAt)

  if (existingSelectedTime || incomingSelectedTime) {
    if (existingSelectedTime > incomingSelectedTime) {
      return {
        ...incomingRow,
        selected: existingSelected,
        ...(existingSelectedAt ? { selectedUpdatedAt: existingSelectedAt } : {}),
      }
    }
    return {
      ...incomingRow,
      selected: incomingSelected,
      ...(incomingSelectedAt ? { selectedUpdatedAt: incomingSelectedAt } : {}),
    }
  }

  if (existingSelected && !incomingSelected) {
    return { ...incomingRow, selected: true }
  }
  return incomingRow
}

function mergeTerminationRowsPreservingExisting(
  existingRows: any[],
  incomingRows: any[],
  deletedMap: Record<string, string> = {},
  removedRows: any[] = [],
  mergeSameKey?: (existingRow: any, incomingRow: any) => any,
) {
  const existingByKey = new Map<string, any>()
  existingRows.forEach((row) => {
    const key = rowMergeKey(row)
    if (key) existingByKey.set(key, row)
  })

  const deletedIds = new Set(Object.keys(deletedMap))
  const removedKeys = buildRowMergeKeySet(removedRows)
  const incomingKeys = new Set<string>()
  const mergedRows: any[] = []

  incomingRows.forEach((incomingRow) => {
    const id = safeText(incomingRow?.id)
    const key = rowMergeKey(incomingRow)
    if ((id && deletedIds.has(id)) || (key && removedKeys.has(key))) return
    if (key) incomingKeys.add(key)
    const existingRow = key ? existingByKey.get(key) : null
    mergedRows.push(existingRow && mergeSameKey ? mergeSameKey(existingRow, incomingRow) : incomingRow)
  })

  existingRows.forEach((existingRow) => {
    const id = safeText(existingRow?.id)
    const key = rowMergeKey(existingRow)
    if ((id && deletedIds.has(id)) || (key && (incomingKeys.has(key) || removedKeys.has(key)))) return
    mergedRows.push(existingRow)
  })

  return mergedRows
}

function mergeTerminationActiveRows(
  existingRows: any[],
  incomingRows: any[],
  deletedMap: Record<string, string> = {},
  removedRows: any[] = [],
) {
  return mergeTerminationRowsPreservingExisting(
    existingRows,
    incomingRows,
    deletedMap,
    removedRows,
    mergeTerminationActiveRow,
  )
}

function normalizeDeletedRowMap(value: any) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {}
  return Object.fromEntries(
    Object.entries(value)
      .map(([key, deletedAt]) => [safeText(key), safeText(deletedAt)] as const)
      .filter(([key]) => Boolean(key)),
  )
}

function mergeDeletedRowMaps(existingMap: any, incomingMap: any) {
  const existing = normalizeDeletedRowMap(existingMap)
  const incoming = normalizeDeletedRowMap(incomingMap)
  const merged: Record<string, string> = { ...existing }
  Object.entries(incoming).forEach(([key, incomingDeletedAt]) => {
    const existingDeletedAt = merged[key]
    if (!existingDeletedAt || parseTimestamp(incomingDeletedAt) >= parseTimestamp(existingDeletedAt)) {
      merged[key] = incomingDeletedAt
    }
  })
  return merged
}

function filterDeletedRows(rows: any[], deletedMap: Record<string, string>) {
  const deletedIds = new Set(Object.keys(deletedMap))
  if (!deletedIds.size) return rows
  return rows.filter((row) => !deletedIds.has(safeText(row?.id)))
}

function filterDeletedRowsByIdOrCompareKey(
  rows: any[],
  deletedIdMap: Record<string, string>,
  deletedCompareKeyMap: Record<string, string>,
) {
  const deletedIds = new Set(Object.keys(deletedIdMap))
  const deletedCompareKeys = new Set(Object.keys(deletedCompareKeyMap))
  if (!deletedIds.size && !deletedCompareKeys.size) return rows
  return rows.filter((row) => {
    const rowId = safeText(row?.id)
    const compareKey = terminationConfirmedCompareKey(row)
    return !(rowId && deletedIds.has(rowId)) && !(compareKey && deletedCompareKeys.has(compareKey))
  })
}

function clearRestoredConfirmedDeletionMaps(
  incomingSheets: any[],
  deletedIdMap: Record<string, string>,
  deletedCompareKeyMap: Record<string, string>,
) {
  const restoredIds = new Set<string>()
  const restoredCompareKeys = new Set<string>()
  incomingSheets.forEach((sheet: any) => {
    const rows = Array.isArray(sheet?.confirmedItems) ? sheet.confirmedItems : []
    rows.forEach((row: any) => {
      const rowId = safeText(row?.id)
      const compareKey = terminationConfirmedCompareKey(row)
      if (rowId) restoredIds.add(rowId)
      if (compareKey) restoredCompareKeys.add(compareKey)
    })
  })
  if (!restoredIds.size && !restoredCompareKeys.size) {
    return { deletedIdMap, deletedCompareKeyMap }
  }
  return {
    deletedIdMap: Object.fromEntries(
      Object.entries(deletedIdMap).filter(([id]) => !restoredIds.has(id)),
    ),
    deletedCompareKeyMap: Object.fromEntries(
      Object.entries(deletedCompareKeyMap).filter(([key]) => !restoredCompareKeys.has(key)),
    ),
  }
}

function collectTerminationActiveRowsByKey(termination: any) {
  const rowsByKey = new Map<string, any>()
  const sheets = Array.isArray(termination?.sheets) ? termination.sheets : []
  sheets.forEach((sheet: any) => {
    const rows = Array.isArray(sheet?.items) ? sheet.items : []
    rows.forEach((row: any) => {
      const key = rowMergeKey(row)
      if (key) rowsByKey.set(key, row)
    })
  })
  return rowsByKey
}

function getTerminationSelectionChanges(existingTermination: any, nextTermination: any) {
  const existingRows = collectTerminationActiveRowsByKey(existingTermination)
  const changes: Array<{
    key: string
    checked: boolean
    customerId: string
    companyName: string
    manager: string
  }> = []
  const nextSheets = Array.isArray(nextTermination?.sheets) ? nextTermination.sheets : []
  nextSheets.forEach((sheet: any) => {
    const nextRows = Array.isArray(sheet?.items) ? sheet.items : []
    nextRows.forEach((row: any) => {
      const key = rowMergeKey(row)
      if (!key) return
      const existingRow = existingRows.get(key)
      if (!existingRow) return
      const beforeChecked = Boolean(existingRow?.selected)
      const afterChecked = Boolean(row?.selected)
      if (beforeChecked === afterChecked) return
      changes.push({
        key,
        checked: afterChecked,
        customerId: normalizeContractIdCode(row?.customerId || row?.idCode),
        companyName: safeText(row?.companyName),
        manager: safeText(row?.manager),
      })
    })
  })
  return changes
}

function annotateTerminationSelectionChanges(data: any, existingTermination: any, user: any) {
  const changes = getTerminationSelectionChanges(existingTermination, data?.termination)
  if (!changes.length || !data?.termination || !Array.isArray(data.termination?.sheets)) return data
  const changedKeys = new Set(changes.map((change) => change.key))
  return {
    ...data,
    termination: {
      ...data.termination,
      sheets: data.termination.sheets.map((sheet: any) => ({
        ...sheet,
        items: Array.isArray(sheet?.items)
          ? sheet.items.map((row: any) => {
              const key = rowMergeKey(row)
              if (!key || !changedKeys.has(key)) return row
              return {
                ...row,
                selectedUpdatedBy: user?.name || "",
                selectedUpdatedByUserId: user?.id || "",
              }
            })
          : sheet?.items,
      })),
    },
  }
}

function describeTerminationSelectionChanges(existingTermination: any, nextTermination: any) {
  const changes = getTerminationSelectionChanges(existingTermination, nextTermination)
  if (!changes.length) return ""
  const label = changes
    .slice(0, 5)
    .map((change) => {
      const target = [change.customerId, change.companyName].filter(Boolean).join(" ")
      const suffix = change.manager ? ` / 담당 ${change.manager}` : ""
      return `${target || change.key} ${change.checked ? "체크" : "체크 해제"}${suffix}`
    })
    .join(", ")
  return `해지리스트 체크 변경: ${label}${changes.length > 5 ? ` 외 ${changes.length - 5}건` : ""}`
}

function mergeTerminationState(existingTermination: any, incomingTermination: any) {
  if (!incomingTermination || typeof incomingTermination !== "object" || Array.isArray(incomingTermination)) {
    return incomingTermination
  }

  const existingSheets = Array.isArray(existingTermination?.sheets) ? existingTermination.sheets : []
  const incomingSheets = Array.isArray(incomingTermination?.sheets) ? incomingTermination.sheets : []
  const deletedItemIds = mergeDeletedRowMaps(existingTermination?.deletedItemIds, incomingTermination?.deletedItemIds)
  const deletedHoldIds = mergeDeletedRowMaps(existingTermination?.deletedHoldIds, incomingTermination?.deletedHoldIds)
  const mergedDeletedConfirmedItemIds = mergeDeletedRowMaps(existingTermination?.deletedConfirmedItemIds, incomingTermination?.deletedConfirmedItemIds)
  const mergedDeletedConfirmedItemKeys = mergeDeletedRowMaps(existingTermination?.deletedConfirmedItemKeys, incomingTermination?.deletedConfirmedItemKeys)
  const {
    deletedIdMap: deletedConfirmedItemIds,
    deletedCompareKeyMap: deletedConfirmedItemKeys,
  } = clearRestoredConfirmedDeletionMaps(incomingSheets, mergedDeletedConfirmedItemIds, mergedDeletedConfirmedItemKeys)
  const existingSheetById = new Map<string, any>()
  existingSheets.forEach((sheet: any) => {
    const id = safeText(sheet?.id)
    if (id) existingSheetById.set(id, sheet)
  })

  return {
    ...existingTermination,
    ...incomingTermination,
    deletedItemIds,
    deletedHoldIds,
    deletedConfirmedItemIds,
    deletedConfirmedItemKeys,
    sheets: incomingSheets.map((incomingSheet: any, index: number) => {
      const existingSheet =
        existingSheetById.get(safeText(incomingSheet?.id)) ||
        existingSheets[index] ||
        null
      const incomingItems = Array.isArray(incomingSheet?.items) ? incomingSheet.items : []
      const incomingHoldItems = Array.isArray(incomingSheet?.holdItems) ? incomingSheet.holdItems : []
      const incomingConfirmedItems = Array.isArray(incomingSheet?.confirmedItems) ? incomingSheet.confirmedItems : []
      const incomingReleasedHoldItems = Array.isArray(incomingSheet?.releasedHoldItems) ? incomingSheet.releasedHoldItems : []
      if (!existingSheet) {
        return {
          ...incomingSheet,
          ...(Array.isArray(incomingSheet?.items)
            ? { items: filterDeletedRows(incomingSheet.items, deletedItemIds) }
            : {}),
          ...(Array.isArray(incomingSheet?.holdItems)
            ? { holdItems: filterDeletedRows(incomingSheet.holdItems, deletedHoldIds) }
            : {}),
          ...(Array.isArray(incomingSheet?.confirmedItems)
            ? { confirmedItems: filterDeletedRowsByIdOrCompareKey(incomingSheet.confirmedItems, deletedConfirmedItemIds, deletedConfirmedItemKeys) }
            : {}),
        }
      }
      const existingItems = Array.isArray(existingSheet?.items) ? existingSheet.items : []
      const existingHoldItems = Array.isArray(existingSheet?.holdItems) ? existingSheet.holdItems : []
      const existingConfirmedItems = Array.isArray(existingSheet?.confirmedItems) ? existingSheet.confirmedItems : []
      const existingReleasedHoldItems = Array.isArray(existingSheet?.releasedHoldItems) ? existingSheet.releasedHoldItems : []
      return {
        ...incomingSheet,
        ...(Array.isArray(incomingSheet?.items)
          ? {
              items: filterDeletedRows(
                mergeTerminationActiveRows(
                  existingItems,
                  incomingItems,
                  deletedItemIds,
                  incomingConfirmedItems,
                ),
                deletedItemIds,
              ),
            }
          : {}),
        ...(Array.isArray(incomingSheet?.holdItems)
          ? {
              holdItems: filterDeletedRows(
                mergeTerminationRowsPreservingExisting(
                  existingHoldItems,
                  incomingHoldItems,
                  deletedHoldIds,
                  [
                    ...existingReleasedHoldItems,
                    ...incomingReleasedHoldItems,
                    ...existingItems,
                    ...incomingItems,
                  ],
                ),
                deletedHoldIds,
              ),
            }
          : {}),
        ...(Array.isArray(incomingSheet?.confirmedItems)
          ? {
              confirmedItems: filterDeletedRowsByIdOrCompareKey(
                mergeTerminationRowsPreservingExisting(
                  existingConfirmedItems,
                  incomingConfirmedItems,
                  deletedConfirmedItemIds,
                  incomingItems,
                ),
                deletedConfirmedItemIds,
                deletedConfirmedItemKeys,
              ),
            }
          : {}),
        ...(Array.isArray(incomingSheet?.releasedHoldItems)
          ? {
              releasedHoldItems: mergeTerminationRowsPreservingExisting(
                existingReleasedHoldItems,
                incomingReleasedHoldItems,
                {},
                [...incomingHoldItems, ...incomingItems],
              ),
            }
          : {}),
      }
    }),
  }
}

function countTerminationRows(termination: any, key: "items" | "holdItems" | "confirmedItems" | "releasedHoldItems") {
  return (Array.isArray(termination?.sheets) ? termination.sheets : []).reduce(
    (total: number, sheet: any) => total + (Array.isArray(sheet?.[key]) ? sheet[key].length : 0),
    0,
  )
}

function inferDashboardPageKey(changedKeys: DashboardStateSliceKey[]) {
  if (changedKeys.includes("termination")) return "terminationManagement"
  if (changedKeys.includes("collection")) return "collectionManagement"
  if (changedKeys.includes("contracts")) return "newContractsList"
  if (changedKeys.includes("typeAnalysis")) return "typeAnalysis"
  if (changedKeys.includes("dailyReport")) return "dailyReport"
  if (changedKeys.includes("weeklyReport")) return "weeklyReport"
  if (changedKeys.includes("paidOptionSourceColumns")) return "optionDashboard"
  return "weeklyReport"
}

function describeDashboardPut(changedKeys: DashboardStateSliceKey[], existingData: any, incomingBody: any) {
  if (changedKeys.includes("termination")) {
    const selectionChangeDetail = describeTerminationSelectionChanges(existingData?.termination, incomingBody?.termination)
    if (selectionChangeDetail) return selectionChangeDetail

    const beforeHold = countTerminationRows(existingData?.termination, "holdItems")
    const afterHold = countTerminationRows(incomingBody?.termination, "holdItems")
    const beforeReleased = countTerminationRows(existingData?.termination, "releasedHoldItems")
    const afterReleased = countTerminationRows(incomingBody?.termination, "releasedHoldItems")
    const beforeActive = countTerminationRows(existingData?.termination, "items")
    const afterActive = countTerminationRows(incomingBody?.termination, "items")
    const beforeConfirmed = countTerminationRows(existingData?.termination, "confirmedItems")
    const afterConfirmed = countTerminationRows(incomingBody?.termination, "confirmedItems")

    if (afterHold < beforeHold && afterReleased > beforeReleased) return `청구보류 ${beforeHold - afterHold}건 해제 저장`
    if (afterHold < beforeHold && afterActive > beforeActive) return `청구보류 ${beforeHold - afterHold}건 해지리스트 이동 저장`
    if (afterHold < beforeHold) return `청구보류 ${beforeHold - afterHold}건 삭제 저장`
    if (afterHold > beforeHold) return `청구보류 ${afterHold - beforeHold}건 등록/복구 저장`
    if (afterConfirmed > beforeConfirmed) return `해지확정 ${afterConfirmed - beforeConfirmed}건 반영 저장`
    if (afterActive < beforeActive) return `해지리스트 ${beforeActive - afterActive}건 삭제/확정 저장`
    if (afterActive > beforeActive) return `해지리스트 ${afterActive - beforeActive}건 등록/복구 저장`
    return "해지 진행사항 수정 저장"
  }
  if (changedKeys.includes("collection")) return "계약서통합관리 저장"
  if (changedKeys.includes("contracts")) {
    const before = new Map((existingData?.contracts || []).map((row: any) => [contractMergeKey(row), row]))
    const changes = (incomingBody?.contracts || []).flatMap((row: any) => {
      const previous: any = before.get(contractMergeKey(row))
      if (!previous || Boolean(previous.includedInWeekly) === Boolean(row.includedInWeekly)) return []
      return [`${safeText(row.idCode || row.id)} ${row.includedInWeekly ? "체크" : "해제"}`]
    })
    return changes.length ? `주간반영 선택 저장 요청: ${changes.join(", ")}` : "신규계약/주간반영 리스트 저장"
  }
  if (changedKeys.includes("typeAnalysis")) return "신규/대체/해지 유형 분석 저장"
  if (changedKeys.includes("dailyReport")) return "데일리 업무일지 저장"
  if (changedKeys.includes("weeklyReport")) return "주간실적보고/수동입력 저장"
  return "대시보드 저장"
}

function contractMergeKey(row: any) {
  const id = safeText(row?.id)
  if (id) return `id:${id}`
  const idCode = normalizeContractIdCode(row?.idCode)
  return idCode ? `idCode:${idCode}` : ""
}

function mergeContractsForScope(existingContracts: any[], incomingContracts: any[], user: any, scope: ReturnType<typeof getContractAccessScope>) {
  const scopedIncoming = preserveContractWeeklySelections(existingContracts, incomingContracts)
  if (scope === "all") return scopedIncoming
  if (scope === "team") {
    const preserved = existingContracts.filter((contract) => String(contract?.teamId || "") !== user.teamId)
    return [...scopedIncoming, ...preserved]
  }
  const preserved = existingContracts.filter((contract) => !isOwnedContractForUser(contract, user))
  return [...scopedIncoming, ...preserved]
}

function isBusanUniversityTerminationRow(row: any) {
  const companyName = safeText(row?.companyName).replace(/\s+/g, "")
  const customerId = normalizeContractIdCode(row?.customerId)
  return (
    customerId === "E151214" ||
    companyName.includes("부산대학교산학협력단") ||
    companyName.includes("부산대학교") ||
    companyName.includes("부산대")
  )
}

const TERMINATION_CONFIRMED_RESTORE_DATE = "2026.07.30"

function normalizeDashboardCompareText(value: unknown) {
  return safeText(value).replace(/\s+/g, "").toUpperCase()
}

function terminationConfirmedCompareKey(row: any) {
  const idCode = normalizeContractIdCode(row?.customerId || row?.idCode)
  const companyName = normalizeDashboardCompareText(row?.companyName)
  const departmentName = normalizeDashboardCompareText(row?.departmentName)
  if (!idCode && !companyName) return ""
  return `${idCode}|${companyName}|${departmentName}`
}

function isRestoreTargetTerminationRecord(record: any) {
  return [
    record?.reflectedDate,
    record?.date,
    record?.sourceDate,
    record?.receivedDate,
    record?.terminationDate,
  ].some((value) => normalizeDashboardDate(value) === TERMINATION_CONFIRMED_RESTORE_DATE)
}

function buildConfirmedTerminationFromTypeRecord(record: any, index: number) {
  const idCode = normalizeContractIdCode(record?.idCode || record?.customerId)
  const companyName = safeText(record?.companyName)
  const departmentName = safeText(record?.departmentName)
  const receivedDate = normalizeDashboardDate(record?.sourceDate || record?.receivedDate || record?.date || TERMINATION_CONFIRMED_RESTORE_DATE)
  const terminationDate = normalizeDashboardDate(record?.terminationDate || record?.date || "")
  return {
    id: `confirmed-restored-20260730-${idCode || index}`,
    no: index + 1,
    selected: true,
    receivedDate,
    manager: safeText(record?.recommender || record?.manager),
    customerId: idCode,
    companyName,
    departmentName,
    reason: safeText(record?.reason),
    terminationDate,
    penalty: record?.penalty ?? 0,
    note: safeText(record?.note),
    reflectedDate: TERMINATION_CONFIRMED_RESTORE_DATE,
    restoredFrom: "type-analysis",
    restoredAt: new Date().toISOString(),
  }
}

function restoreJuly30ConfirmedTerminationsFromTypeAnalysis(data: any) {
  if (!data || typeof data !== "object" || !Array.isArray(data?.termination?.sheets)) {
    return { data, changed: false, restoredCount: 0 }
  }
  const records = Array.isArray(data?.typeAnalysis?.terminationType?.records)
    ? data.typeAnalysis.terminationType.records.filter(isRestoreTargetTerminationRecord)
    : []
  if (!records.length) return { data, changed: false, restoredCount: 0 }

  const currentSheetId = safeText(data?.termination?.currentSheetId)
  const deletedConfirmedKeys = normalizeDeletedRowMap(data?.termination?.deletedConfirmedItemKeys)
  let restoredCount = 0
  const sheets = data.termination.sheets.map((sheet: any, sheetIndex: number) => {
    const isTargetSheet = currentSheetId ? safeText(sheet?.id) === currentSheetId : sheetIndex === 0
    if (!isTargetSheet) return sheet

    const confirmedItems = Array.isArray(sheet?.confirmedItems) ? sheet.confirmedItems : []
    const existingKeys = new Set(
      confirmedItems
        .map((row: any) => terminationConfirmedCompareKey(row))
        .filter(Boolean),
    )
    const additions: any[] = []
    records.forEach((record: any) => {
      const key = terminationConfirmedCompareKey(record)
      if (!key || existingKeys.has(key) || deletedConfirmedKeys[key]) return
      existingKeys.add(key)
      additions.push(buildConfirmedTerminationFromTypeRecord(record, confirmedItems.length + additions.length))
    })
    if (!additions.length) return sheet
    restoredCount = additions.length
    return {
      ...sheet,
      confirmedItems: [...confirmedItems, ...additions].map((row: any, index: number) => ({ ...row, no: index + 1 })),
    }
  })

  if (!restoredCount) return { data, changed: false, restoredCount: 0 }
  return {
    data: {
      ...data,
      termination: {
        ...data.termination,
        sheets,
      },
    },
    changed: true,
    restoredCount,
  }
}

function applyTerminationIdCorrections(data: any) {
  if (!data || typeof data !== "object" || !Array.isArray(data?.termination?.sheets)) {
    return { data, changed: false }
  }
  let changed = false
  const sheets = data.termination.sheets.map((sheet: any) => {
    let sheetChanged = false
    const nextSheet = { ...sheet }
    ;(["items", "holdItems", "confirmedItems", "releasedHoldItems"] as const).forEach((key) => {
      const rows = Array.isArray(sheet?.[key]) ? sheet[key] : null
      if (!rows) return
      let keyChanged = false
      const nextRows = rows.map((row: any) => {
        const customerId = normalizeContractIdCode(row?.customerId)
        if (!isBusanUniversityTerminationRow(row) || customerId === "E150214") return row
        changed = true
        sheetChanged = true
        keyChanged = true
        return { ...row, customerId: "E150214" }
      })
      if (keyChanged) nextSheet[key] = nextRows
    })
    return sheetChanged ? nextSheet : sheet
  })
  if (!changed) return { data, changed: false }
  return {
    data: {
      ...data,
      termination: {
        ...data.termination,
        sheets,
      },
    },
    changed: true,
  }
}

async function ensureDashboardDataCorrections(data: any) {
  if (data?.annual) return data
  const terminationCorrected = applyTerminationIdCorrections(data)
  const july30Restored = restoreJuly30ConfirmedTerminationsFromTypeAnalysis(terminationCorrected.data)
  const requestedNewContractsAdded = addRequestedMissingNewContractsToTypeAnalysis(july30Restored.data)
  const manualCorrected = restoreWeeklyReportFromHistoryIfNeeded(requestedNewContractsAdded.data)
  const changedKeys: DashboardStateSliceKey[] = []
  if (terminationCorrected.changed) changedKeys.push("termination")
  if (july30Restored.changed) changedKeys.push("termination")
  if (requestedNewContractsAdded.changed) changedKeys.push("typeAnalysis")
  if (manualCorrected.changed) changedKeys.push("weeklyReport", "ui")
  if (!changedKeys.length) return manualCorrected.data
  await writeDashboardState(
    manualCorrected.data,
    {
      menuLabel: "Dashboard",
      changeLabel: manualCorrected.changed
        ? "수동입력 최신 히스토리 보호 복구"
        : requestedNewContractsAdded.changed
          ? `유형분석 신규 누락 ${requestedNewContractsAdded.addedIds.join(", ")} 추가`
        : july30Restored.changed
          ? `2026.07.30 해지확정 ${july30Restored.restoredCount}건 복원`
        : "해지확정 부산대 고객번호 E150214 수정",
    },
    Array.from(new Set(changedKeys)) as DashboardStateSliceKey[],
  )
  return manualCorrected.data
}

function buildDashboardResponse(data: any, session: any, permissions: any) {
  return {
    ...data,
    contracts: filterContractsForUser(Array.isArray(data?.contracts) ? data.contracts : [], session.user, permissions),
  }
}

function pickDashboardReturnData(data: any, keys: DashboardStateSliceKey[], session: any, permissions: any) {
  const picked = Object.fromEntries(keys.map((key) => [key, data?.[key]]))
  if (keys.includes("contracts")) {
    picked.contracts = filterContractsForUser(Array.isArray(data?.contracts) ? data.contracts : [], session.user, permissions)
  }
  return picked
}

function pickManualSaveReceipt(data: any) {
  return {
    weeklyReport: {
      manualLastSavedAt: data?.weeklyReport?.manualLastSavedAt,
      manualLastSavedBy: data?.weeklyReport?.manualLastSavedBy,
      manualSaveVersion: data?.weeklyReport?.manualSaveVersion,
    },
  }
}

export async function GET(request: Request) {
  const session = await resolveRequestSession()
  if (!session) {
    return NextResponse.json({ ok: false, error: "로그인이 필요합니다." }, { status: 401 })
  }
  const permissions = buildPermissionIndex(session.state, session.user)
  if (!DASHBOARD_VIEW_KEYS.some((menuKey) => hasPermission(permissions, menuKey, "view"))) {
    return NextResponse.json({ ok: false, error: "권한이 없습니다." }, { status: 403 })
  }
  try {
    const url = new URL(request.url)
    const slice = url.searchParams.get("slice") || ""
    if (url.searchParams.get("collaborative") === "1") {
      const keys = Array.from(new Set((url.searchParams.get("keys") || "").split(",")
        .filter((key): key is DashboardStateSliceKey => DASHBOARD_STATE_SLICE_KEYS.includes(key as DashboardStateSliceKey))))
      if (!keys.length) return NextResponse.json({ error: "Missing state keys" }, { status: 400 })
      const readKeys = keys.includes("typeAnalysis")
        ? Array.from(new Set([...keys, "contracts" as DashboardStateSliceKey]))
        : keys
      let state = await readDashboardStateSlices<any>(readKeys, DATA_PATH)
      if (!state) return NextResponse.json({ error: "Dashboard unavailable" }, { status: 503 })
      if (keys.includes("typeAnalysis")) {
        const correction = addRequestedMissingNewContractsToTypeAnalysis(state)
        state = correction.data
        if (correction.changed) {
          await writeDashboardState(
            state,
            {
              menuLabel: "Dashboard",
              changeLabel: `유형분석 신규 누락 ${correction.addedIds.join(", ")} 추가`,
            },
            ["typeAnalysis"],
          )
        }
      }
      const payload = pickDashboardReturnData(state, keys, session, permissions)
      const etag = `"${createHash("sha256").update(JSON.stringify(payload)).digest("hex")}"`
      const headers = { ETag: etag, "Cache-Control": "private, no-store", Vary: "Cookie" }
      if (request.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers })
      return NextResponse.json(payload, { headers })
    }
    // Polls and pre-save reads only need the requested slice. Do not run
    // unrelated correction writes while a different menu is being edited.
    if (slice === "dailyReport" || slice === "weeklyReport") {
      const keys: DashboardStateSliceKey[] = slice === "dailyReport"
        ? ["dailyReport", "ui"] : ["weeklyReport", "paidOptionSourceColumns", "ui"]
      const partial = await readDashboardStateSlices<any>(keys, DATA_PATH, true)
      if (partial?.[slice]) return NextResponse.json({
        [slice]: partial[slice], ui: partial.ui || {},
        ...(slice === "weeklyReport" ? { paidOptionSourceColumns: partial.paidOptionSourceColumns || [] } : {}),
      })
    }
    let data = await readDashboardState<any>(DATA_PATH)
    data = await ensureManualWeeklyRestore(data)
    data = await ensureDashboardDataCorrections(data).catch((error) => {
      console.error("Failed to apply dashboard data corrections.", error)
      return applyTerminationIdCorrections(data).data
    })
    if (data) {
      if (slice === "dailyReport") {
        return NextResponse.json({
          dailyReport: data?.dailyReport || {},
          ui: data?.ui || {},
        })
      }
      if (slice === "weeklyReport") {
        return NextResponse.json({
          weeklyReport: data?.weeklyReport || {},
          paidOptionSourceColumns: data?.paidOptionSourceColumns || [],
          ui: data?.ui || {},
        })
      }
      const requestedKeys = (url.searchParams.get("keys") || "")
        .split(",")
        .map((key) => key.trim())
        .filter((key): key is DashboardStateSliceKey => DASHBOARD_STATE_SLICE_KEYS.includes(key as DashboardStateSliceKey))
      if (requestedKeys.length) {
        const keys = Array.from(new Set([...requestedKeys, "ui" as DashboardStateSliceKey]))
        return NextResponse.json(pickDashboardReturnData(data, keys, session, permissions))
      }
      return NextResponse.json(buildDashboardResponse(data, session, permissions))
    }

    let fallbackData = await readDashboardState<any>(FALLBACK_PATH)
    fallbackData = await ensureManualWeeklyRestore(fallbackData)
    if (slice === "dailyReport") {
      return NextResponse.json({
        dailyReport: fallbackData?.dailyReport || {},
        ui: fallbackData?.ui || {},
      })
    }
    if (slice === "weeklyReport") {
      return NextResponse.json({
        weeklyReport: fallbackData?.weeklyReport || {},
        paidOptionSourceColumns: fallbackData?.paidOptionSourceColumns || [],
        ui: fallbackData?.ui || {},
      })
    }
    const requestedKeys = (url.searchParams.get("keys") || "")
      .split(",")
      .map((key) => key.trim())
      .filter((key): key is DashboardStateSliceKey => DASHBOARD_STATE_SLICE_KEYS.includes(key as DashboardStateSliceKey))
    if (requestedKeys.length) {
      const keys = Array.from(new Set([...requestedKeys, "ui" as DashboardStateSliceKey]))
      return NextResponse.json(pickDashboardReturnData(fallbackData || EMPTY_DASHBOARD, keys, session, permissions))
    }
    return NextResponse.json(buildDashboardResponse(fallbackData || EMPTY_DASHBOARD, session, permissions))
  } catch (error) {
    console.error("Failed to read dashboard state.", error)
    if (new URL(request.url).searchParams.get("collaborative") === "1") {
      return NextResponse.json({ error: "Dashboard temporarily unavailable" }, { status: 503 })
    }
    return NextResponse.json(EMPTY_DASHBOARD)
  }
}

type ContractAuditRow = { id?: unknown; idCode?: unknown; customerId?: unknown; companyName?: unknown; hold?: boolean }

function hasDirectHoldAddition(existing: any, merged: any) {
  const known = new Map<string, Set<string>>((existing?.sheets || []).map((sheet: any) => [
    sheet.id, new Set([...(sheet.holdItems || []), ...(sheet.releasedHoldItems || [])].map(row => row.id)),
  ] as const))
  return (merged?.sheets || []).some((sheet: any) => {
    const ids = known.get(sheet.id)
    return (sheet.holdItems || []).some((row: any) => !row.id || !ids?.has(row.id))
  })
}

type RegistrationAudit = {
  session?: Pick<NonNullable<Awaited<ReturnType<typeof resolveRequestSession>>>, "user" | "sessionId">
  row?: ContractAuditRow
  deletedRows?: ContractAuditRow[]
}

function findDeletedTerminationRows(existing: any, incoming: any, merged: any): ContractAuditRow[] {
  const lists = [
    ["items", "deletedItemIds"],
    ["holdItems", "deletedHoldIds"],
    ["confirmedItems", "deletedConfirmedItemIds"],
  ] as const
  const remaining = new Set<string>()
  for (const sheet of merged?.sheets || []) {
    for (const list of ["items", "holdItems", "confirmedItems", "releasedHoldItems"]) {
      for (const row of sheet[list] || []) remaining.add(safeText(row?.id))
    }
  }
  const deleted = new Map<string, ContractAuditRow>()
  for (const [list, key] of lists) {
    const previous = normalizeDeletedRowMap(existing?.[key])
    const requested = normalizeDeletedRowMap(incoming?.[key])
    if (!Object.keys(requested).some(id => !Object.hasOwn(previous, id))) continue
    for (const sheet of existing?.sheets || []) {
      for (const row of sheet[list] || []) {
        const id = safeText(row?.id)
        if (id && Object.hasOwn(requested, id) && !Object.hasOwn(previous, id) && !remaining.has(id)) {
          deleted.set(id, { ...row, hold: list === "holdItems" })
        }
      }
    }
  }
  return Array.from(deleted.values())
}

async function recordRegistration(request: Request, response: Response, audit: RegistrationAudit, termination: boolean) {
  const attempts: { row?: ContractAuditRow; actionType: string; title: string }[] =
    (audit.deletedRows || []).map(row => row.hold
      ? { row, actionType: "billing_hold_delete", title: "청구보류 삭제" }
      : { row, actionType: "termination_delete", title: "해지 삭제" })
  if (audit.row || (!termination && !response.ok)) {
    attempts.unshift({ row: audit.row, actionType: termination ? "termination_create" : "contract_create", title: termination ? "해지 등록" : "신규계약 등록" })
  }
  if (!attempts.length) return
  const actorName = audit.session?.user.name || "세션 확인 불가"
  const errorBody = response.ok ? null : await response.clone().json().catch(() => null)
  const reason = response.status >= 500 ? "서버 오류 (계약 목록에서 결과 확인 필요)" : safeText(errorBody?.error).slice(0, 200)
  const evidence = attempts.map(({ row, actionType, title }) => {
    const idCode = safeText(row?.idCode || row?.customerId).slice(0, 64)
    const companyName = safeText(row?.companyName).slice(0, 120)
    const outcome = response.ok ? (actionType.endsWith("_delete") ? "삭제 확인" : "등록 확인") : response.status >= 500 ? "저장 결과 미확인" : "저장 안 됨"
    const detail = [title, companyName, idCode, outcome, reason].filter(Boolean).join(" · ")
    return { actionType, action: title, actorName, companyName, idCode, outcome, status: response.status, reason, requestId: safeText(row?.id).slice(0, 100), detail }
  })
  if (!audit.session) {
    console.warn("dashboard_registration_without_session", evidence)
    return
  }
  const session = audit.session
  await updateAuthState(state => {
    for (const event of evidence) appendActivityLog(state, {
      actorUserId: session.user.id, actorName,
      actionType: event.actionType,
      targetType: termination ? "termination" : "contract",
      targetId: event.requestId || event.idCode,
      pageKey: termination ? "terminationManagement" : "newContractsList",
      beforeValue: "",
      afterValue: JSON.stringify(event),
      ipAddress: getRequestIp(request), sessionId: session.sessionId, success: response.ok,
    })
  }).catch(() => console.error("dashboard_registration_audit_fallback", evidence))
}

export async function PUT(request: Request) {
  const audit: RegistrationAudit = {}
  const response = await saveDashboard(request, audit)
  await recordRegistration(request, response, audit, true)
  return response
}

async function saveDashboard(request: Request, audit: RegistrationAudit) {
  const session = await resolveRequestSession()
  if (!session) {
    return NextResponse.json({ ok: false, error: "로그인이 필요합니다." }, { status: 401 })
  }
  const permissions = buildPermissionIndex(session.state, session.user)
  audit.session = session
  if (!DASHBOARD_EDIT_KEYS.some((menuKey) => hasPermission(permissions, menuKey, "edit"))) {
    return NextResponse.json({ ok: false, error: "권한이 없습니다." }, { status: 403 })
  }
  const raw = await request.text()
  let body: any

  try {
    body = JSON.parse(raw)
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON payload" }, { status: 400 })
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ ok: false, error: "Dashboard state must be a JSON object" }, { status: 400 })
  }

  try {
    const isPartial = Boolean(body?.partial && body?.data && typeof body.data === "object" && !Array.isArray(body.data))
    const incomingBody = isPartial ? body.data : body
    const registrationId = safeText(body.terminationRegistrationId).slice(0, 100)
    if (registrationId) {
      const sheets = Array.isArray(incomingBody.termination?.sheets) ? incomingBody.termination.sheets : []
      audit.row = sheets.flatMap((sheet: any) => Array.isArray(sheet?.items) ? sheet.items : [])
        .find((row: any) => safeText(row?.id) === registrationId) || { id: registrationId }
      if (!hasPermission(permissions, "terminationManagement", "edit")) {
        return NextResponse.json({ ok: false, error: "해지 등록 권한이 없습니다." }, { status: 403 })
      }
      if (!audit.row?.customerId || !audit.row?.companyName) {
        return NextResponse.json({ ok: false, error: "해지 등록 항목을 확인할 수 없습니다." }, { status: 400 })
      }
    }
    const requestedChangedKeys = (
      Array.isArray(body?.changedKeys) ? body.changedKeys : []
    ).filter((key: unknown): key is DashboardStateSliceKey => DASHBOARD_STATE_SLICE_KEYS.includes(key as DashboardStateSliceKey))
    const requestedReturnKeys = (
      Array.isArray(body?.returnKeys) ? body.returnKeys : []
    ).filter((key: unknown): key is DashboardStateSliceKey => DASHBOARD_STATE_SLICE_KEYS.includes(key as DashboardStateSliceKey))
    const returnMode = String(body?.returnMode || "").trim()
    const sourceViews = Array.isArray(body?.sourceViews)
      ? body.sourceViews.map((key: unknown) => String(key || "")).filter(Boolean)
      : []
    const deletedTypeAnalysisRecordKeys: string[] = Array.isArray(body?.deletedTypeAnalysisRecordKeys)
      ? Array.from(new Set<string>(body.deletedTypeAnalysisRecordKeys.map(String)))
      : []
    const isManualWeeklySave = sourceViews.includes("manual-input") || sourceViews.includes("weekly-report")
    const changedKeys =
      requestedChangedKeys.includes("contracts") && requestedChangedKeys.includes("weeklyReport") && !isManualWeeklySave
        ? requestedChangedKeys.filter((key: DashboardStateSliceKey) => key !== "weeklyReport")
        : requestedChangedKeys
    const canWritePartialDirectly = isPartial && changedKeys.length > 0 && !Array.isArray(incomingBody?.contracts)
    let nextBody = incomingBody
    let terminationSnapshot: Awaited<ReturnType<typeof readTerminationWriteSnapshot>> | undefined
    let existingDataForMerge: any = null
    let existingDataForActivity: any = null
    let crossUserDailyReportWrites: ReturnType<typeof getCrossUserDailyReportWrites> = []

    if (isPartial && (!changedKeys.length || changedKeys.some((key: DashboardStateSliceKey) =>
      ["contracts", "dailyReport", "typeAnalysis", "termination", "weeklyReport", "collection"].includes(key) &&
      incomingBody[key] == null))) {
      return NextResponse.json({ ok: false, error: "저장할 데이터가 불완전합니다. 변경 사항을 확인해주세요." }, { status: 400 })
    }
    if (canWritePartialDirectly && changedKeys.every((key: DashboardStateSliceKey) =>
      ["ui", "dailyReport", "typeAnalysis", "termination"].includes(key))) {
      existingDataForActivity = await readDashboardStateSlices<any>(changedKeys, undefined, true)
      if (!existingDataForActivity) {
        existingDataForActivity = (await readDashboardState<any>(DATA_PATH)) || (await readDashboardState<any>(FALLBACK_PATH)) || EMPTY_DASHBOARD
      }
    }

    if (!canWritePartialDirectly) {
      const existingData = (await readDashboardState<any>(DATA_PATH)) || (await readDashboardState<any>(FALLBACK_PATH)) || EMPTY_DASHBOARD
      existingDataForMerge = existingData
      existingDataForActivity = existingData
      const scope = getContractAccessScope(session.user, permissions)
      const nextContracts = mergeContractsForScope(
        Array.isArray(existingData?.contracts) ? existingData.contracts : [],
        Array.isArray(incomingBody?.contracts) ? incomingBody.contracts : [],
        session.user,
        scope,
      )
      const existingById = new Map((existingData?.contracts || []).map((row: any) => [contractMergeKey(row), row]))
      for (const row of nextContracts) {
        const previous: any = existingById.get(contractMergeKey(row))
        if (previous && Boolean(previous.includedInWeekly) !== Boolean(row.includedInWeekly)) {
          row.includedInWeeklyUpdatedBy = session.user.id
        }
      }
      nextBody = {
        ...existingData,
        ...incomingBody,
        ...(Array.isArray(incomingBody?.contracts) ? { contracts: nextContracts } : {}),
      }
    }

    if (changedKeys.includes("dailyReport") && incomingBody?.dailyReport) {
      const existingData =
        existingDataForMerge ||
        existingDataForActivity ||
        (await readDashboardState<any>(DATA_PATH)) ||
        (await readDashboardState<any>(FALLBACK_PATH)) ||
        EMPTY_DASHBOARD
      existingDataForActivity = existingData
      crossUserDailyReportWrites = getCrossUserDailyReportWrites(
        existingData?.dailyReport,
        incomingBody.dailyReport,
        session.user.id,
      )
      nextBody = {
        ...nextBody,
        dailyReport: mergeDailyReportState(existingData?.dailyReport, incomingBody.dailyReport),
      }
    }

    if (changedKeys.includes("ui") && incomingBody?.ui) {
      const existingData =
        existingDataForMerge ||
        existingDataForActivity ||
        (await readDashboardState<any>(DATA_PATH)) ||
        (await readDashboardState<any>(FALLBACK_PATH)) ||
        EMPTY_DASHBOARD
      existingDataForActivity = existingData
      nextBody = {
        ...nextBody,
        ui: mergeDashboardUiState(existingData?.ui, incomingBody.ui),
      }
    }

    if (changedKeys.includes("weeklyReport") && incomingBody?.weeklyReport) {
      const existingData =
        existingDataForMerge ||
        existingDataForActivity ||
        (await readDashboardState<any>(DATA_PATH)) ||
        (await readDashboardState<any>(FALLBACK_PATH)) ||
        EMPTY_DASHBOARD
      existingDataForActivity = existingData
      const incomingWeeklyReport = isManualWeeklySave && isPartial
        ? { ...(existingData?.weeklyReport || {}), ...(incomingBody.weeklyReport || {}) }
        : incomingBody.weeklyReport
      nextBody = {
        ...nextBody,
        weeklyReport: mergeWeeklyReportState(existingData?.weeklyReport, incomingWeeklyReport),
      }
    }

    if (changedKeys.includes("termination") && incomingBody?.termination) {
      terminationSnapshot = await readTerminationWriteSnapshot()
      const existingData =
        existingDataForMerge ||
        existingDataForActivity ||
        (await readDashboardState<any>(DATA_PATH)) ||
        (await readDashboardState<any>(FALLBACK_PATH)) ||
        EMPTY_DASHBOARD
      existingDataForActivity = existingData
      const existingTermination = terminationSnapshot.data ?? existingData?.termination
      const mergedTermination = mergeTerminationState(existingTermination, incomingBody.termination)
      if (hasDirectHoldAddition(existingTermination, mergedTermination)) {
        return NextResponse.json({ ok: false, error: "청구보류 신규 등록은 단말기 해지 진행사항 엑셀을 이용해 주세요." }, { status: 409 })
      }
      audit.deletedRows = findDeletedTerminationRows(existingTermination, incomingBody.termination, mergedTermination)
      if (registrationId && audit.row?.customerId) {
        const customerId = normalizeContractIdCode(audit.row.customerId)
        const duplicate = ((existingTermination as any)?.sheets || []).some((sheet: any) =>
          [sheet.items, sheet.holdItems, sheet.confirmedItems].some(rows =>
            Array.isArray(rows) && rows.some(row =>
              safeText(row?.id) !== registrationId && normalizeContractIdCode(row?.customerId) === customerId)))
        if (duplicate) return NextResponse.json({ ok: false, error: "해지 진행·청구보류·해지확정 목록에 같은 고객번호가 있습니다." }, { status: 409 })
      }
      const existingItems = new Map<string, any>(
        ((existingTermination as any)?.sheets || []).flatMap((sheet: any) =>
          (sheet.items || []).map((row: any) => [String(row.id), row]),
        ),
      )
      const missingDate = (incomingBody.termination.sheets || []).some((sheet: any) =>
        (sheet.items || []).some((row: any) => {
          const previous = existingItems.get(String(row.id))
          return !safeText(row.terminationDate) && (!previous || Boolean(safeText(previous.terminationDate)))
        }),
      )
      if (missingDate) {
        return NextResponse.json({ ok: false, error: "해지일은 필수입니다. 해지일을 입력해주세요." }, { status: 400 })
      }
      nextBody = {
        ...nextBody,
        termination: mergedTermination,
      }
    }

    if (changedKeys.includes("typeAnalysis") && incomingBody?.typeAnalysis) {
      const existingSlices = existingDataForActivity || existingDataForMerge || await readDashboardStateSlices<any>(["typeAnalysis"], undefined, true)
      nextBody = {
        ...nextBody,
        typeAnalysis: mergeTypeAnalysisState(
          existingSlices?.typeAnalysis,
          incomingBody.typeAnalysis,
          deletedTypeAnalysisRecordKeys,
        ),
      }
    }

    const activitySourceData = existingDataForActivity || existingDataForMerge || EMPTY_DASHBOARD
    const deletedContractIds: string[] = Array.isArray(body.deletedContractIds)
      ? Array.from(new Set<string>(body.deletedContractIds.map(String)))
      : []
    if (deletedContractIds.length) {
      const accessible = filterContractsForUser(activitySourceData.contracts || [], session.user, permissions)
      const allowedIds = new Set(accessible.map((row: any) => String(row.id)))
      const movingToCollection = changedKeys.includes("collection") &&
        hasPermission(permissions, "newContractsList", "edit") &&
        deletedContractIds.every((id) => {
          const original = accessible.find((row: any) => String(row.id) === id)
          return original && incomingBody.collection?.integrated?.some((row: any) =>
            row.idCode === original.idCode && row.companyName === original.companyName &&
            row.claimMonth === original.contractMonth)
        })
      if (!Array.isArray(incomingBody.contracts) ||
          incomingBody.contracts.some((row: any) => deletedContractIds.includes(String(row.id))) ||
          !deletedContractIds.every((id) => allowedIds.has(id)) ||
          (!hasPermission(permissions, "newContractsList", "delete") && !movingToCollection)) {
        return NextResponse.json({ ok: false, error: "계약 삭제/이동 권한을 확인해주세요." }, { status: 403 })
      }
    }
    const correctedNextBody = annotateTerminationSelectionChanges(
      applyTerminationIdCorrections(nextBody).data,
      activitySourceData?.termination,
      session.user,
    )
    const activityPageKey = inferDashboardPageKey(changedKeys)
    const removedCodes = (activitySourceData.contracts || [])
      .filter((row: any) => deletedContractIds.includes(String(row.id)))
      .map((row: any) => row.idCode || row.id)
    const activityDetail = describeDashboardPut(changedKeys, activitySourceData, correctedNextBody) +
      (removedCodes.length ? ` / ${changedKeys.includes("collection") ? "이동" : "삭제"}: ${removedCodes.join(", ")}` : "")

    if (changedKeys.includes("weeklyReport") || changedKeys.includes("typeAnalysis")) {
      const { book } = await readAnnualReportsSnapshot()
      if (book && Number(body.reportYear) !== book.activeYear) return NextResponse.json({ ok: false, error: "보고서 연도가 마감되었거나 변경됐습니다. 새로고침 후 저장해주세요." }, { status: 409 })
      for (const key of ["weeklyReport", "typeAnalysis"]) if (changedKeys.includes(key as DashboardStateSliceKey) && correctedNextBody[key]) correctedNextBody[key].reportingYear = Number(body.reportYear || 2026)
    }
    const saveMeta = {
      menuLabel: "Dashboard",
      changeLabel: `${session.user.name}: ${activityDetail}`,
    }
    if (terminationSnapshot) {
      const saved = await writeTerminationDashboardState(terminationSnapshot.raw, correctedNextBody, changedKeys, saveMeta)
      if (!saved) return NextResponse.json({ ok: false, error: "다른 사용자가 해지 목록을 변경했습니다. 목록을 갱신한 뒤 다시 저장해주세요." }, { status: 409 })
    } else {
      await writeDashboardState(correctedNextBody, saveMeta, isPartial && changedKeys.length ? changedKeys : undefined, deletedContractIds)
    }
    if (registrationId) {
      const stored = await readDashboardStateSlices<any>(["termination"])
      if (!stored?.termination?.sheets?.some((sheet: any) => sheet.items?.some((row: any) => safeText(row.id) === registrationId))) {
        return NextResponse.json({ ok: false, error: "서버에서 해지 등록을 확인하지 못했습니다. 목록을 확인해주세요." }, { status: 503 })
      }
    }
    await updateAuthState((state) => {
      appendActivityLog(state, {
        actorUserId: session.user.id,
        actorName: session.user.name,
        actionType: "dashboard_put",
        targetType: "dashboard_state",
        targetId: activityPageKey,
        pageKey: activityPageKey,
        beforeValue: "",
        afterValue: JSON.stringify({ detail: activityDetail, changedKeys }),
        ipAddress: getRequestIp(request),
        sessionId: session.sessionId,
        success: true,
      })
      crossUserDailyReportWrites.forEach((write) => {
        appendActivityLog(state, {
          actorUserId: session.user.id,
          actorName: session.user.name,
          actionType: "dashboard_put",
          targetType: "daily_report",
          targetId: write.userId,
          pageKey: "dailyReport",
          beforeValue: "",
          afterValue: JSON.stringify({
            detail: `${write.userName} 업무일지를 본인이 아닌 계정에서 ${write.action}했습니다. (${write.isNew ? "신규 작성" : "수정"})`,
            date: write.date,
            action: write.action,
            isNew: write.isNew,
            crossUser: true,
          }),
          ipAddress: getRequestIp(request),
          sessionId: session.sessionId,
          success: true,
        })
      })
    }).catch((error) => {
      console.error("Failed to append dashboard activity log.", error)
    })
    if (requestedReturnKeys.length) {
      return NextResponse.json({
        ok: true,
        data: returnMode === "manualSaveReceipt"
          ? pickManualSaveReceipt(correctedNextBody)
          : pickDashboardReturnData(correctedNextBody, requestedReturnKeys, session, permissions),
      })
    }
    return NextResponse.json({ ok: true })
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to save dashboard state"
    const isReadOnly = message.toLowerCase().includes("read-only")
    const status = error instanceof DashboardConflictError ? error.status : isReadOnly ? 403 : 500
    return NextResponse.json(
      { ok: false, error: message },
      { status },
    )
  }
}

export async function POST(request: Request) {
  const audit: RegistrationAudit = {}
  const body = await request.json().catch(() => null)
  if (!body) return NextResponse.json({ ok: false, error: "Invalid JSON payload" }, { status: 400 })
  const termination = body.action === "addTermination"
  const response = termination ? await registerTermination(body, audit) : await registerContract(body, audit)
  const auditResponse = response.ok ? response : response.clone()
  const log = () => recordRegistration(request, auditResponse, audit, termination)
  if (typeof after === "function") after(log)
  else await log()
  return response
}

async function registerTermination(body: any, audit: RegistrationAudit) {
  const auth = await requireApiPermission("terminationManagement", "edit")
  if (!auth.ok) return auth.response
  audit.session = auth.context
  const input = body.termination
  const id = safeText(input?.id)
  const customerId = normalizeContractIdCode(input?.customerId)
  const companyName = safeText(input?.companyName)
  const terminationDate = normalizeDashboardDate(input?.terminationDate)
  const sheetId = safeText(body.sheetId)
  audit.row = { id, customerId, companyName }
  if (!id || !sheetId || !customerId || !companyName || !/^\d{4}\.\d{2}\.\d{2}$/.test(terminationDate)) {
    return NextResponse.json({ ok: false, error: "고객번호, 고객사, 해지일과 등록 시트를 확인해주세요." }, { status: 400 })
  }
  const actor = auth.context.user.id
  const item = {
    id, no: "0", selected: false, customerId, companyName, terminationDate, createdBy: actor,
    receivedDate: normalizeDashboardDate(input.receivedDate),
    departmentName: safeText(input.departmentName), manager: safeText(input.manager) || auth.context.user.name,
    reason: safeText(input.reason), penalty: Number(input.penalty) || 0,
  }
  try {
    for (let attempt = 0; attempt < 4; attempt++) {
      const snapshot = await readTerminationWriteSnapshot()
      const current: any = snapshot.data ?? (await readDashboardStateSlices<any>(["termination"], undefined, true))?.termination
      const sheets: any[] = Array.isArray(current?.sheets) ? current.sheets : []
      const rows = sheets.flatMap(sheet => [...(sheet.items || []), ...(sheet.holdItems || []), ...(sheet.confirmedItems || [])])
      const existing = rows.find(row => safeText(row.id) === id)
      if (existing?.createdBy === actor && normalizeContractIdCode(existing.customerId) === customerId) {
        return NextResponse.json({ ok: true, item: existing, sheetId })
      }
      if (existing || rows.some(row => normalizeContractIdCode(row.customerId) === customerId)) {
        return NextResponse.json({ ok: false, error: "해지 진행·청구보류·해지확정 목록에 같은 고객번호가 있습니다." }, { status: 409 })
      }
      if (!sheets.some(sheet => safeText(sheet.id) === sheetId)) {
        return NextResponse.json({ ok: false, error: "해지 등록 시트를 찾지 못했습니다. 목록을 다시 불러와 주세요." }, { status: 409 })
      }
      const next = { ...current, sheets: sheets.map(sheet => safeText(sheet.id) !== sheetId ? sheet : {
        ...sheet, items: [item, ...(sheet.items || [])], weeklyTerminationCount: (Number(sheet.weeklyTerminationCount) || 0) + 1,
      }) }
      if (await writeTerminationDashboardState(snapshot.raw, { termination: next }, ["termination"], {
        menuLabel: "해지 진행사항", changeLabel: "해지 등록",
      })) return NextResponse.json({ ok: true, item, sheetId })
    }
  } catch (error) {
    console.error("Failed to register termination.", error)
  }
  return NextResponse.json({ ok: false, error: "해지 등록 결과를 확인하지 못했습니다. 입력을 유지했습니다. 다시 저장해주세요." }, { status: 503 })
}

async function registerContract(body: any, audit: RegistrationAudit) {
  const auth = await requireApiPermission("newContractsList", "edit")
  if (!auth.ok) return auth.response
  audit.session = auth.context

  if (body?.action !== "addContract" || !body.contract || typeof body.contract !== "object") {
    return NextResponse.json({ ok: false, error: "Unsupported dashboard action" }, { status: 400 })
  }
  audit.row = body.contract

  try {
    const data = (await readDashboardStateSlices<any>(["contracts", "ui"], FALLBACK_PATH)) || EMPTY_DASHBOARD
    const contracts = Array.isArray(data.contracts) ? data.contracts : []
    const incoming = body.contract
    const incomingId = String(incoming.id || `c${Date.now()}`)
    const nextNo = contracts.reduce((max: number, row: any) => Math.max(max, Number(row?.no || 0)), 0) + 1
    const now = new Date().toISOString()
    const nextContract = {
      ...incoming,
      id: incomingId,
      no: Number(incoming.no || 0) > 0 ? Number(incoming.no) : nextNo,
      registrationDate: normalizeDashboardDate(incoming.registrationDate || now),
      companyName: String(incoming.companyName || "").trim(),
      departmentName: String(incoming.departmentName || "").trim(),
      idCode: String(incoming.idCode || "").trim(),
      industry: String(incoming.industry || "국내증권"),
      contractMonth: String(incoming.contractMonth || "").trim(),
      documentStatus: String(incoming.documentStatus || "미회수"),
      replacementType: String(incoming.replacementType || "신규"),
      includedInWeekly: Boolean(incoming.includedInWeekly),
      recommender: auth.context.user.name,
      recommenderUserId: auth.context.user.id,
      createdBy: auth.context.user.id,
      teamId: auth.context.user.teamId,
      note: String(incoming.note || "").trim(),
      createdAt: now,
      updatedAt: now,
    }

    if (!nextContract.companyName || !nextContract.idCode) {
      return NextResponse.json({ ok: false, error: "회사명과 아이디는 필수입니다." }, { status: 400 })
    }
    const incomingIdCode = normalizeContractIdCode(nextContract.idCode)
    const previousAttempt = contracts.find((row: any) => String(row?.id || "") === incomingId)
    if (previousAttempt) {
      if (previousAttempt.createdBy !== nextContract.createdBy || normalizeContractIdCode(previousAttempt.idCode) !== incomingIdCode) {
        return NextResponse.json({ ok: false, error: "계약 등록 요청이 충돌했습니다. 목록을 새로고침한 후 확인해주세요." }, { status: 409 })
      }
      return NextResponse.json({ ok: true, ...(body.compact ? {} : { data: { contracts, ui: data.ui } }), contract: previousAttempt })
    }
    const duplicatedId = contracts.some((row: any) => {
      if (String(row?.id || "") === incomingId) return false
      return normalizeContractIdCode(row?.idCode) === incomingIdCode
    })
    if (duplicatedId) {
      return NextResponse.json({ ok: false, error: "중복된 ID가 존재합니다." }, { status: 409 })
    }

    const withoutDuplicate = contracts.filter((row: any) => String(row?.id || "") !== incomingId)
    const updatedAt = new Date().toISOString()
    const nextData = {
      ...data,
      contracts: [nextContract, ...withoutDuplicate],
      ui: {
        ...(data.ui || {}),
        menuUpdatedAt: {
          ...(data.ui?.menuUpdatedAt || {}),
          contracts: updatedAt,
        },
      },
    }

    await writeDashboardState(nextData, {
      menuLabel: "신규계약 리스트",
      changeLabel: "Register contract",
    }, ["contracts", "ui"], [], true)
    const stored = await readDashboardStateSlices<any>(["contracts", "ui"])
    const savedContract = stored?.contracts?.find((row: any) => String(row?.id || "") === incomingId)
    if (!savedContract || savedContract.createdBy !== nextContract.createdBy || normalizeContractIdCode(savedContract.idCode) !== incomingIdCode) {
      return NextResponse.json({ ok: false, error: "서버에서 등록 결과를 확인하지 못했습니다. 입력을 유지한 채 다시 시도해주세요." }, { status: 503 })
    }
    return NextResponse.json({ ok: true, ...(body.compact ? {} : { data: { contracts: stored.contracts, ui: stored.ui } }), contract: savedContract })
  } catch (error) {
    console.error("Failed to register contract.", error)
    const message = publicSaveErrorMessage(error, "Failed to register contract")
    const isReadOnly = message.toLowerCase().includes("read-only")
    return NextResponse.json(
      { ok: false, error: message },
      { status: message === "중복된 ID가 존재합니다." ? 409 : isReadOnly ? 403 : 500 },
    )
  }
}
