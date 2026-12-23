import { requireApiPermission } from "@/lib/auth/server"
import { hasPermission } from "@/lib/auth/permissions"
import { ensureDailyDirectoryUsers, getDailyTeamOrder, getDailyDisplayOrder } from "@/lib/daily-report"
import { DailyConflict, dailyActions, dailyIndex, dailyVersion, saveDailyEntry } from "@/lib/daily-save"
import { readDailyJournal, readDailySnapshot } from "@/lib/shared-db-store"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const reply = (body: object, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } })
const today = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Seoul" })

async function handle(request: Request, write: boolean) {
  const auth = await requireApiPermission("dailyReport", write ? "edit" : "view")
  if (!auth.ok) return auth.response
  const { user, state, permissionIndex } = auth.context
  if (!hasPermission(permissionIndex, "dailyReport", "view")) return reply({ error: "조회 권한이 없습니다." }, 403)
  const canEdit = hasPermission(permissionIndex, "dailyReport", "edit")
  const canRestore = canEdit && hasPermission(permissionIndex, "storageManagement", "admin")
  const users = ensureDailyDirectoryUsers(state.users.filter(u => u.active && !u.deletedAt).map(u => {
    const team = state.teams.find(t => t.id === u.teamId)
    const teamName = team?.name || ""
    return { id: u.id, loginId: u.loginId, name: u.name, teamName, teamId: u.teamId || "",
      teamOrder: getDailyTeamOrder(teamName), displayOrder: getDailyDisplayOrder(u.name) }
  }))
  const day = today()
  if (!write) {
    const params = new URL(request.url).searchParams
    const history = params.get("history") === "1"
    if (history && !canRestore) return reply({ error: "복구 권한이 없습니다." }, 403)
    const { state: current } = await readDailySnapshot()
    if (history) {
      const target = users.find(u => u.id === params.get("userId"))
      const date = params.get("date") || day
      if (!target || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return reply({ error: "작성자와 날짜를 확인해 주세요." }, 400)
      const row = current.reports[dailyIndex(current, date, target)]
      const events = (await readDailyJournal()).filter(e => e.userId === target.id && e.date === date && e.after && !e.reason)
      return reply({ events, current: row ?? null, version: dailyVersion(row) })
    }
    const versions = Object.fromEntries(users.map(u => [u.id, dailyVersion(current.reports[dailyIndex(current, day, u)])]))
    return reply({ date: day, canEdit, canRestore, versions, reports: current.reports.filter(row => row.date === day) })
  }
  const input = await request.json().catch(() => null)
  const target = users.find(u => u.id === input?.userId)
  if (!target || typeof input.action !== "string" || !Object.hasOwn(dailyActions, input.action) ||
      typeof input.version !== "string" || typeof input.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(input.date)) {
    return reply({ error: "저장할 작성자와 일지를 확인해 주세요." }, 400)
  }
  if (input.action === "restore") {
    if (!canRestore) return reply({ error: "복구 권한이 없습니다." }, 403)
  } else {
    if (input.date !== day) return reply({ error: "작성일이 변경됐습니다. 입력 내용을 복사해 두고 새로고침해 주세요." }, 409)
    if (input.action !== "cancel" && (typeof input.reportBody !== "string" || typeof input.plannedTasks !== "string")) {
      return reply({ error: "본문과 예정사항을 확인해 주세요." }, 400)
    }
  }
  const saved = await saveDailyEntry(user, target, input)
  return reply({ saved, version: dailyVersion(saved) })
}

function failure(error: unknown) {
  if (error instanceof DailyConflict) return reply({ error: error.message }, 409)
  console.error("Daily report storage or session unavailable")
  return reply({ error: "저장소 응답을 확인하지 못했습니다. 입력을 유지합니다. 최신본을 확인해 주세요." }, 503)
}
export const GET = (request: Request) => handle(request, false).catch(failure)
export const POST = (request: Request) => handle(request, true).catch(failure)
