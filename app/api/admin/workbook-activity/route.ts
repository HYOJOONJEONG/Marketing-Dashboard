import { gzipSync } from "node:zlib"
import { requireApiPermission } from "@/lib/auth/server"
import { readDailyJournal, readWorkbookAudits } from "@/lib/shared-db-store"
import { hasPermission } from "@/lib/auth/permissions"
import { dailyActivity } from "@/lib/daily-save"
import { adminWorkbookViews, workbookViews } from "@/lib/workbook-audit"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function GET(request: Request) {
  const auth = await requireApiPermission("activityLog", "view")
  if (!auth.ok) return auth.response
  try {
    const [imports, daily] = await Promise.all([readWorkbookAudits(), readDailyJournal()])
    const showText = hasPermission(auth.context.permissionIndex, "dailyReport", "view")
    // Older open tabs still export flat customer rows.
    const project = request && new URL(request.url).searchParams.get("group") === "sheet" ? adminWorkbookViews : workbookViews
    const rows = [...imports.flatMap(project), ...daily.map(event => dailyActivity(event, showText))]
    const data = gzipSync(JSON.stringify({ ok: true, rows }))
    return new Response(new Uint8Array(data), { headers: {
      "Content-Encoding": "gzip", "Content-Type": "application/json", "Cache-Control": "private, no-store",
    } })
  } catch {
    return Response.json({ error: "엑셀·업무일지 이력을 불러오지 못했습니다." }, { status: 503 })
  }
}
