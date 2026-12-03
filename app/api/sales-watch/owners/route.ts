import { NextResponse } from "next/server"
import { resolveRequestSession } from "@/lib/auth/session"
import { readAnnualReportsSnapshot, readDashboardState } from "@/lib/shared-db-store"
import typeAnalysisSource from "@/data/type-analysis-source.json"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

async function loadTypeAnalysis2026() {
  try {
    const { book } = await readAnnualReportsSnapshot()
    const annualData = book?.years?.["2026"]?.data
    if (annualData?.typeAnalysis) return annualData.typeAnalysis
    const dashboard = await readDashboardState<any>()
    if (dashboard?.typeAnalysis) return dashboard.typeAnalysis
  } catch {
    // Use the bundled ownership map when no persisted report is available.
  }
  return typeAnalysisSource
}

export async function GET() {
  if (!(await resolveRequestSession())) return NextResponse.json({ error: "로그인이 필요합니다." }, { status: 401 })
  try {
    const analysis: any = await loadTypeAnalysis2026()
    const latestByCompany = new Map<string, { company: string; owner: string; date: string }>()
    const ownersByIndustry = new Map<string, Map<string, number>>()
    const groups = [analysis?.newReplacement?.records, analysis?.terminationType?.records]
    for (const rows of groups) {
      if (!Array.isArray(rows)) continue
      for (const row of rows) {
        const company = String(row?.companyName || "").trim()
        const owner = String(row?.recommender || row?.manager || "").trim()
        const key = company.replace(/[\s·.,()（）]/g, "").toLocaleLowerCase()
        if (!key || !owner) continue
        const date = String(row?.date || row?.receiptDate || "")
        const previous = latestByCompany.get(key)
        if (!previous || date > previous.date) latestByCompany.set(key, { company, owner, date })
        const industry = String(row?.businessType || "").trim()
        if (industry && Array.isArray(analysis?.newReplacement?.records) && rows === analysis.newReplacement.records) {
          const counts = ownersByIndustry.get(industry) || new Map<string, number>()
          counts.set(owner, (counts.get(owner) || 0) + 1)
          ownersByIndustry.set(industry, counts)
        }
      }
    }
    const industryOwners = [...ownersByIndustry.entries()].map(([industry, counts]) => ({ industry, owners: [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([owner, count]) => ({ owner, count })) }))
    return NextResponse.json({ year: 2026, companies: [...latestByCompany.values()].map(({ company, owner }) => ({ company, owner })), industryOwners }, { headers: { "Cache-Control": "no-store" } })
  } catch (error) {
    console.error("Sales Watch owner lookup failed", error)
    return NextResponse.json({ error: "2026 유형분석 담당자 자료를 불러오지 못했습니다." }, { status: 500 })
  }
}
