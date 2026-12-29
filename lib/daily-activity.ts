import type { ActivityLogRecord } from "@/lib/auth/model"

export function isRegistrationActivity(row: Pick<ActivityLogRecord, "actionType">) {
  return row.actionType === "contract_create" || row.actionType === "termination_create"
}

const contractActions = new Map([
  ["contract_create", "신규계약 등록"], ["contract_delete", "신규계약 삭제"],
  ["termination_create", "해지 등록"], ["termination_delete", "해지 삭제"],
  ["billing_hold_create", "청구보류 등록"], ["billing_hold_delete", "청구보류 삭제"],
])

const actions = new Map([
  ["login", "로그인"], ["logout", "로그아웃"], ["login_failure", "로그인 실패"],
  ["dashboard_put", "대시보드 저장"], ["manual_input_save", "수동입력 리스트 저장"],
  ["contract_update", "계약 수정"], ["daily_report_ai_summary", "업무일지 AI 요약"],
  ["backup_restore", "백업 복원"], ["password_change", "비밀번호 변경"], ["profile_update", "내 정보 변경"],
  ["user_create", "계정 생성"], ["user_update", "계정 수정"], ["user_restore", "계정 복구"],
  ["user_delete", "계정 삭제"], ["team_create", "팀 생성"], ["team_update", "팀 수정"],
  ["permission_update", "권한 변경"], ["permission_override_reset", "개별 권한 초기화"],
  ["workbook_import", "엑셀 반영"], ["workbook_replace", "과거 시트 교체"], ["workbook_delete", "과거 시트 삭제"],
])

function readRegistrationData(afterValue: string) {
  let data: Record<string, unknown> = {}
  try { data = JSON.parse(afterValue || "{}") || {} } catch {}
  return {
    idCode: registrationText(data.idCode) || registrationText(data.customerId),
    companyName: registrationText(data.companyName),
    reason: registrationText(data.reason),
    outcome: registrationText(data.outcome),
    detail: registrationText(data.detail),
    twoFactorReset: data.twoFactorReset === true,
  }
}

const registrationText = (value: unknown) => typeof value === "string" ? value.trim() : ""

export function registrationActivitiesForAdmin(
  rows: ActivityLogRecord[],
  contracts: { id?: unknown; idCode?: unknown; companyName?: unknown }[],
  analysisRecords: { sourceId?: unknown; idCode?: unknown; companyName?: unknown }[],
) {
  const missingIds = new Set(rows.filter(row =>
    row.actionType === "contract_create" && row.success && row.targetType === "contract" &&
    row.targetId && !readRegistrationData(row.afterValue).idCode,
  ).map(row => row.targetId))
  if (missingIds.size === 0) return rows

  const matches = new Map<string, Map<string, string>>()
  function index(internalId: unknown, rawCode: unknown, companyName: unknown) {
    const key = registrationText(internalId)
    const idCode = registrationText(rawCode)
    if (!idCode || !missingIds.has(key)) return
    const candidates = matches.get(key) ?? new Map<string, string>()
    candidates.set(idCode.toUpperCase(), registrationText(companyName))
    matches.set(key, candidates)
  }
  for (const row of contracts) index(row?.id, row?.idCode, row?.companyName)
  for (const row of analysisRecords) index(row?.sourceId, row?.idCode, row?.companyName)

  return rows.map(row => {
    if (row.actionType !== "contract_create" || !row.success || row.targetType !== "contract") return row
    const data = readRegistrationData(row.afterValue)
    if (data.idCode) return row
    const candidates = matches.get(row.targetId)
    if (candidates?.size !== 1) return row
    const [idCode, companyName] = candidates.entries().next().value!
    return { ...row, afterValue: JSON.stringify({ ...data, idCode, companyName: data.companyName || companyName }) }
  })
}

export function contractActivityDisplay(row: Pick<ActivityLogRecord, "actionType" | "afterValue" | "success">) {
  const operation = contractActions.get(row.actionType)
  if (!operation) return null
  const data = readRegistrationData(row.afterValue)
  const { idCode } = data
  const outcome = row.success ? "성공" : data.outcome === "저장 결과 미확인" ? "저장 결과 미확인" : "실패"
  const title = `${idCode ? idCode + " " : ""}${operation}`
  return {
    title, outcome, operation, idCode, companyName: data.companyName, reason: data.reason,
    label: `${title} · ${outcome}`,
    detail: [data.companyName, data.reason, idCode ? "" : "고객번호 기록 없음"].filter(Boolean).join(" · "),
  }
}

// Project only display fields. Account changes can contain private values.
export function activityView(row: ActivityLogRecord) {
  const { id, actorName, createdAt, success, actionType } = row
  const base = { id, actorName, createdAt, success }
  const contract = contractActivityDisplay(row)
  if (contract) return { ...base, ...contract }
  let operation = actions.get(actionType) || "기타 활동"
  let detail = ""
  if (actionType === "dashboard_put" || actionType.startsWith("workbook_")) {
    detail = readRegistrationData(row.afterValue).detail
  } else if (actionType === "user_update" && readRegistrationData(row.afterValue).twoFactorReset) {
    operation = "2FA 초기화"
  }
  const outcome = success ? "성공" : "실패"
  return { ...base, operation, title: operation, detail, outcome, label: `${operation} · ${outcome}`,
    idCode: "", companyName: "", reason: detail }
}

export type ActivityView = ReturnType<typeof activityView> & {
  workbook?: Pick<import("./workbook-audit").AuditMeta, "batch" | "filename" | "task" | "sheetLabel"> & import("./workbook-audit").AuditLine
  pairedDeletion?: { termination: number; hold: number; details: ActivityView[] }
}

export function dailyActivityRows(rows: ActivityLogRecord[], userId: string, canViewAll: boolean, now = new Date()) {
  const dayMs = 86400000
  const koreaOffset = 9 * 3600000
  const start = Math.floor((now.getTime() + koreaOffset) / dayMs) * dayMs - koreaOffset
  return rows.filter(row => {
    if (!canViewAll && row.actorUserId !== userId) return false
    const time = Date.parse(row.createdAt)
    return time >= start && time < start + dayMs
  }).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)).slice(0, 100).map(activityView)
}
