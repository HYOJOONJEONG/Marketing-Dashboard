import type { ActivityLogRecord } from "@/lib/auth/model"

export function isRegistrationActivity(row: Pick<ActivityLogRecord, "actionType">) {
  return row.actionType === "contract_create" || row.actionType === "termination_create"
}

export function contractActivityDisplay(row: Pick<ActivityLogRecord, "actionType" | "afterValue" | "success">) {
  if (!isRegistrationActivity(row)) return null
  let data: Record<string, unknown> = {}
  try { data = JSON.parse(row.afterValue || "{}") || {} } catch {}
  const value = (key: string) => typeof data[key] === "string" ? String(data[key]).trim() : ""
  const idCode = value("idCode")
  const operation = row.actionType === "termination_create" ? "해지 등록" : "신규계약 등록"
  const outcome = row.success ? "성공" : value("outcome") === "저장 결과 미확인" ? "저장 결과 미확인" : "실패"
  const title = `${idCode ? idCode + " " : ""}${operation}`
  return {
    title, outcome,
    label: `${title} · ${outcome}`,
    detail: [value("companyName"), value("reason")].filter(Boolean).join(" · "),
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
