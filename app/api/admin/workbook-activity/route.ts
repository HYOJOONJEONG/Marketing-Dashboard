import { gzipSync } from "node:zlib"
import { requireApiPermission } from "@/lib/auth/server"
import { readWorkbookAudits } from "@/lib/shared-db-store"
import { workbookViews } from "@/lib/workbook-audit"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function GET() {
  const auth = await requireApiPermission("activityLog", "view")
  if (!auth.ok) return auth.response
  try {
    const rows = (await readWorkbookAudits()).flatMap(workbookViews)
    const data = gzipSync(JSON.stringify({ ok: true, rows }))
    return new Response(new Uint8Array(data), { headers: {
      "Content-Encoding": "gzip", "Content-Type": "application/json", "Cache-Control": "private, no-store",
    } })
  } catch {
    return Response.json({ error: "엑셀 작업 이력을 불러오지 못했습니다." }, { status: 503 })
  }
}
