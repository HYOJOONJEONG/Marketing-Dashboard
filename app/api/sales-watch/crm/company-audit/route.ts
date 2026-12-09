
import { NextResponse } from "next/server"
import { resolveRequestSession } from "@/lib/auth/session"
import { readSalesWatchCrmSnapshot } from "@/lib/shared-db-store"
import { createCrmCompanyLookup, getSalesWatchCrmIndex } from "@/lib/sales-watch-crm-index"
import { priorityInstitutionOwner } from "@/lib/sales-watch-employer"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export async function GET(request: Request) {
  const session = await resolveRequestSession()
  if (!session) return NextResponse.json({error:"로그인이 필요합니다."},{status:401})
  if (session.user.role !== "admin" && session.user.role !== "director" && session.user.loginId !== "정효준") return NextResponse.json({error:"CRM 관리 권한이 필요합니다."},{status:403})
  const names = new URL(request.url).searchParams.getAll("company")
  if (!names.length || names.length>8 || names.some(name=>name.length>100)) return NextResponse.json({error:"기관명은 1~8개까지 조회할 수 있습니다."},{status:400})
  try {
    const snapshot = await readSalesWatchCrmSnapshot()
    const lookup = createCrmCompanyLookup(getSalesWatchCrmIndex(snapshot))
    return NextResponse.json({
      importedAt:snapshot?.importedAt ?? null,
      companies:names.map(name=>{
        const company=lookup(name)
        const owner=priorityInstitutionOwner(company?.name ?? name)
        return {requested:name,company:company?.name ?? name,registered:Boolean(company),contractRows:company?.total ?? 0,owner:owner?.owner ?? null,industry:owner?.industry ?? null,departments:company?.departments ?? []}
      }),
    },{headers:{"Cache-Control":"private, no-store","X-Robots-Tag":"noindex"}})
  } catch {
    return NextResponse.json({error:"CRM 기관 매칭 정보를 읽지 못했습니다."},{status:503})
  }
}

