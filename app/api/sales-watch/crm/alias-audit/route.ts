
import {NextResponse} from "next/server"
import {resolveRequestSession} from "@/lib/auth/session"
import {readSalesWatchCrmSnapshot} from "@/lib/shared-db-store"
import {auditCompanyAliases} from "@/lib/sales-watch-alias-audit"
export const runtime="nodejs"
export const dynamic="force-dynamic"
export async function GET() {
  const session=await resolveRequestSession()
  if (!session) return NextResponse.json({error:"로그인이 필요합니다."},{status:401})
  if (session.user.role!=="admin" && session.user.role!=="director" && session.user.loginId!=="정효준") {
    return NextResponse.json({error:"CRM 관리 권한이 필요합니다."},{status:403})
  }
  try {
    const snapshot=await readSalesWatchCrmSnapshot()
    if(!snapshot) return NextResponse.json({available:false},{headers:{"Cache-Control":"no-store"}})
    return NextResponse.json({available:true,importedAt:snapshot.importedAt,...auditCompanyAliases(snapshot.records)},
      {headers:{"Cache-Control":"no-store"}})
  } catch {
    return NextResponse.json({error:"CRM 별칭 점검 정보를 읽지 못했습니다."},{status:503})
  }
}
