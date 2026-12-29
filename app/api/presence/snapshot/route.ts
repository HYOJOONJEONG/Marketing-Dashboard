import { listPresenceUsers } from "@/lib/auth/store"
import { resolveRequestSession } from "@/lib/auth/session"
import { buildPermissionIndex, hasPermission } from "@/lib/auth/permissions"
import { dailyActivityRows } from "@/lib/daily-activity"
import { readDailyJournal, readWorkbookAudits } from "@/lib/shared-db-store"
import { dailyActivity } from "@/lib/daily-save"
import { workbookViews } from "@/lib/workbook-audit"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function GET(request: Request) {
  const session = await resolveRequestSession()
  if (!session) {
    return Response.json({ ok: false, error: "Unauthorized" }, { status: 401 })
  }

  const { state } = session
  const presenceUsers = listPresenceUsers(state).map(
    ({ userId, userName, teamName, title, avatarEmoji, currentPage, currentSection, status, color }) =>
      ({ userId, userName, teamName, title, avatarEmoji, currentPage, currentSection, status, color }),
  )
  const list = new URL(request.url).searchParams.get("list")
  if (list === "people") return Response.json({ ok: true, presenceUsers })
  const onlineUsers = presenceUsers.filter(user => user.status !== "offline")
  if (list === "online") return Response.json({ ok: true, onlineUsers })
  const currentUserPresence = presenceUsers.find((row) => row.userId === session.user.id)
  const samePageUsers = presenceUsers.filter(
    (user) =>
      user.status !== "offline" &&
      user.currentPage &&
      user.currentPage === currentUserPresence?.currentPage,
  )
  const canViewAll = hasPermission(buildPermissionIndex(state, session.user), "activityLog", "view")
  const now = new Date()
  const dayStart = Date.parse(now.toLocaleDateString("sv-SE", { timeZone: "Asia/Seoul" }) + "T00:00:00+09:00")
  const [batches, events] = await Promise.all([
    readWorkbookAudits(dayStart).catch(() => []),
    readDailyJournal(dayStart).catch(() => []),
  ])
  const reports = events.filter(event => canViewAll || event.actorId === session.user.id)
    .slice(0, 100).map(event => dailyActivity(event))
  const imports = batches.filter(b => canViewAll || b.actorId === session.user.id)
    .flatMap(b => workbookViews({ ...b, lines: b.lines.slice(0, 100) }))
  const dailyActivities = [...dailyActivityRows(state.activityLogs, session.user.id, canViewAll, now), ...imports, ...reports]
    .sort((a,b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)).slice(0, 100)

  return Response.json({
    ok: true,
    onlineUsers,
    presenceUsers,
    samePageUsers,
    dailyActivities,
    activityScope: canViewAll ? "all" : "own",
  })
}
