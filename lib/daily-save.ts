import { createHash, randomUUID } from "node:crypto"
import type { DailyDirectoryUser, DailyReportEntry, DailyReportState } from "./daily-report"
import type { ActivityView } from "./daily-activity"
import { commitDailyEvent, readDailyJournal, readDailySnapshot } from "./shared-db-store"

export const dailyActions = { draft: "임시저장", submit: "제출", cancel: "제출취소", restore: "복구" }
type Action = keyof typeof dailyActions
export type DailyEvent = {
  id: string; createdAt: string; date: string; actorId: string; actorName: string
  userId: string; userName: string; action: Action; reason?: string
  before?: DailyReportEntry; after?: DailyReportEntry; source?: string
}
type Command = {
  date: string; action: Action; version: string; reportBody?: string; plannedTasks?: string
  backupId?: string; side?: "before" | "after"
}
export class DailyConflict extends Error {}
export function dailyVersion(row?: DailyReportEntry) {
  return row ? createHash("sha256").update(JSON.stringify(row)).digest("hex") : "new"
}

export function dailyIndex(state: DailyReportState, date: string, user: DailyDirectoryUser) {
  const match = state.reports.findIndex(r => r.date === date && r.userId === user.id)
  return match >= 0 ? match : state.reports.findIndex(r => r.date === date && !r.userId &&
    r.userName === user.name && (!r.teamName || r.teamName === user.teamName))
}

function populated(row?: DailyReportEntry) {
  return Boolean(row?.reportBody?.trim() || row?.plannedTasks?.trim())
}

export async function saveDailyEntry(actor: { id: string; name: string }, user: DailyDirectoryUser, input: Command) {
  const { date, action, version } = input
  const event: DailyEvent = {
    id: randomUUID(), createdAt: new Date().toISOString(), date, action,
    actorId: actor.id, actorName: actor.name, userId: user.id, userName: user.name,
  }
  let writing = false
  try {
    let source: DailyReportEntry | undefined
    if (action === "restore") {
      const record = (await readDailyJournal()).find(r => r.id === input.backupId &&
        !r.reason && r.userId === user.id && r.date === date)
      if (input.side === "before" || input.side === "after") source = record?.[input.side]
      if (!source || !populated(source)) throw new DailyConflict("복구할 백업을 찾지 못했습니다.")
      event.source = input.backupId + ":" + input.side
    }
    for (let attempt = 0; attempt < 16; attempt++) {
      const { state, raw } = await readDailySnapshot()
      const index = dailyIndex(state, date, user)
      const before = state.reports[index]
      if (version !== dailyVersion(before)) {
        throw new DailyConflict("같은 일지가 변경되었습니다. 작성 내용을 복사한 뒤 최신본을 확인해 주세요.")
      }
      const now = new Date().toISOString()
      const preserve = action === "cancel" ? before : source
      if (action === "cancel" && !before?.submittedAt) throw new DailyConflict("제출된 일지가 아닙니다.")
      const after: DailyReportEntry = {
        ...before, date, id: before?.id || "daily-" + date + "-" + user.id,
        userId: user.id, userName: user.name, teamId: user.teamId, teamName: user.teamName,
        teamOrder: user.teamOrder, displayOrder: user.displayOrder,
        reportBody: preserve ? preserve.reportBody : input.reportBody?.trim() ?? "",
        plannedTasks: preserve ? preserve.plannedTasks : input.plannedTasks?.trim() ?? "",
        submittedAt: source ? source.submittedAt : action === "submit" ? now : null,
        statusOverride: source ? source.statusOverride : action === "cancel" ? "empty" : null,
        updatedAt: now,
      }
      if (!populated(after) || (action !== "restore" && (["reportBody", "plannedTasks"] as const)
        .some(field => before?.[field]?.trim() && !after[field]?.trim()))) {
        throw new DailyConflict("빈칸으로 덮어쓸 수 없습니다. 본문과 예정사항을 확인해 주세요.")
      }
      if (index === -1) state.reports.push(after)
      else state.reports[index] = after
      const next = JSON.stringify(state)
      writing = true
      const saved = await commitDailyEvent({ ...event, createdAt: now, before, after }, { expected: raw, next })
      if (saved) return after
      writing = false
      await new Promise(resolve => setTimeout(resolve, 10 + Math.random() * 40))
    }
    throw new DailyConflict("동시 저장이 많습니다. 입력을 유지했습니다. 다시 저장해 주세요.")
  } catch (error) {
    // A lost reply is not proof that a write failed. Check the atomic journal first.
    if (writing) {
      const receipt = await readDailyJournal(Date.parse(event.createdAt) - 60000).catch(() => null)
      const saved = receipt?.find(item => item.id === event.id)
      if (saved?.after) return saved.after
    }
    const reason = error instanceof DailyConflict ? error.message : writing ? "저장 결과 미확인" : "업무일지 조회 실패"
    await commitDailyEvent({ ...event, id: randomUUID(), reason }).catch(() => {
      console.error("Daily journal unavailable", event.id, event.action, reason)
    })
    throw error
  }
}

export function dailyActivity(event: DailyEvent, showText = false): ActivityView {
  const operation = "업무일지 " + dailyActions[event.action]
  const outcome = event.reason ? (event.reason === "저장 결과 미확인" ? event.reason : "실패") : "성공"
  const describe = (row?: DailyReportEntry) => row
    ? [row.submittedAt ? "제출" : "미제출", row.reportBody, row.plannedTasks && "예정: " + row.plannedTasks].filter(Boolean).join(" / ")
    : "없음"
  const title = event.userName + " · " + operation
  const detail = [event.date, event.userName, event.actorId !== event.userId && "대리 처리",
    event.reason || (showText && "변경 전: " + describe(event.before) + "\n변경 후: " + describe(event.after))].filter(Boolean).join(" · ")
  return { id: event.id, actorName: event.actorName, createdAt: event.createdAt, success: !event.reason,
    title, label: title + " · " + outcome, operation, detail, outcome, reason: detail, idCode: "", companyName: "" }
}
