import type { ActivityLogRecord } from "@/lib/auth/model"

export function isRegistrationActivity(row: Pick<ActivityLogRecord, "actionType">) {
  return row.actionType === "contract_create" || row.actionType === "termination_create"
}

function isContractActivity(row: Pick<ActivityLogRecord, "actionType">) {
  return isRegistrationActivity(row) || row.actionType === "termination_delete"
}

function readRegistrationData(afterValue: string) {
  let data: Record<string, unknown> = {}
  try { data = JSON.parse(afterValue || "{}") || {} } catch {}
  return {
    idCode: registrationText(data.idCode) || registrationText(data.customerId),
    companyName: registrationText(data.companyName),
    reason: registrationText(data.reason),
    outcome: registrationText(data.outcome),
  }
}

const registrationText = (value: unknown) => typeof value === "string" ? value.trim() : ""

export function registrationActivitiesForAdmin(
  rows: ActivityLogRecord[],
  contracts: { id?: unknown; idCode?: unknown; companyName?: unknown }[],
  analysisRecords: { sourceId?: unknown; idCode?: unknown; companyName?: unknown }[],
) {
  const registrations = rows.filter(isContractActivity)
  const missingIds = new Set(registrations.filter(row =>
    row.actionType === "contract_create" && row.success && row.targetType === "contract" &&
    row.targetId && !readRegistrationData(row.afterValue).idCode,
  ).map(row => row.targetId))
  if (missingIds.size === 0) return registrations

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

  return registrations.map(row => {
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
  if (!isContractActivity(row)) return null
  const data = readRegistrationData(row.afterValue)
  const { idCode } = data
  const operation = row.actionType === "termination_delete" ? "해지 삭제" : row.actionType === "termination_create" ? "해지 등록" : "신규계약 등록"
  const outcome = row.success ? "성공" : data.outcome === "저장 결과 미확인" ? "저장 결과 미확인" : "실패"
  const title = `${idCode ? idCode + " " : ""}${operation}`
  return {
    title, outcome, operation, idCode, companyName: data.companyName, reason: data.reason,
    label: `${title} · ${outcome}`,
    detail: [data.companyName, data.reason, idCode ? "" : "고객번호 기록 없음"].filter(Boolean).join(" · "),
  }
}

export function dailyActivityRows(rows: ActivityLogRecord[], userId: string, canViewAll: boolean, now = new Date()) {
  const day = (value: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(value)
  const today = day(now)
  return rows.filter(row => {
    const date = new Date(row.createdAt)
    return isRegistrationActivity(row) && (canViewAll || row.actorUserId === userId) && Number.isFinite(date.getTime()) && day(date) === today
  }).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)).slice(0, 100).map(row => ({
    id: row.id, actorName: row.actorName, createdAt: row.createdAt, success: row.success,
    ...contractActivityDisplay(row)!,
  }))
}
