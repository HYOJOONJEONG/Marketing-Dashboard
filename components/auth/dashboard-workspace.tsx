"use client"

import { useCallback, useRef, useState } from "react"
import { DashboardShell } from "@/components/dashboard-shell"
import { DailyDirectoryUser } from "@/lib/daily-report"
import type { UserTestIdEntry } from "@/lib/auth/model"

type Props = {
  initialData: any
  initialView: string
  initialCollectionTab: string
  currentUser: {
    id: string
    name: string
    role: string
    permissionRole?: string
    teamName: string
    avatarEmoji?: string | null
    color: { bg: string; text: string; border: string; hex: string }
    assignedIndustries?: string[]
    testIdEntries?: UserTestIdEntry[]
  }
  directoryUsers: DailyDirectoryUser[]
  permissions: Record<string, Record<string, boolean>>
}

export function DashboardWorkspace({
  initialData,
  initialView,
  initialCollectionTab,
  currentUser,
  directoryUsers,
  permissions,
}: Props) {
  const [reportData, setReportData] = useState(initialData)
  const [reportVersion, setReportVersion] = useState(0)
  const [yearLoading, setYearLoading] = useState(false)
  const currentView = useRef(initialView)
  const loading = useRef(false)
  const archives = useRef(new Map<number, any>(initialData?.annual?.closedAt ? [[Number(initialData.annual.selectedYear), initialData]] : []))
  const latestAnnual = useRef(initialData?.annual)
  const handleYearChange = useCallback(async (year: number) => {
    if (loading.current) return
    loading.current = true
    setYearLoading(true)
    const controller = new AbortController()
    const timeout = window.setTimeout(() => controller.abort(), 15000)
    try {
      let selected = archives.current.get(year)
      if (!selected) {
        const response = await fetch(`/api/annual-reports/view?year=${year}`, { cache: "no-store", signal: controller.signal })
        const result = await response.json()
        if (!response.ok) throw new Error(result.error || "연도 조회에 실패했습니다.")
        selected = result.data
        latestAnnual.current = selected.annual
        if (selected.annual.closedAt) archives.current.set(year, selected)
      }
      const annual = { ...selected.annual, activeYear: latestAnnual.current?.activeYear || selected.annual.activeYear, years: latestAnnual.current?.years || selected.annual.years }
      setReportData((previous: any) => ({ ...previous, ...selected, annual }))
      setReportVersion((version) => version + 1)
      const url = new URL(window.location.href)
      url.searchParams.set("view", currentView.current)
      url.searchParams.set("reportYear", String(year))
      window.history.replaceState({}, "", url.href)
    } catch (error) {
      window.alert(error instanceof Error && error.name !== "AbortError" ? error.message : "연도 조회가 지연되고 있습니다. 다시 시도해주세요.")
    } finally {
      window.clearTimeout(timeout)
      loading.current = false
      setYearLoading(false)
    }
  }, [])
  const handleViewChange = useCallback((nextView: string) => {
    currentView.current = nextView
    // Only archived report context needs replacing with live operational data.
    if (reportData?.annual?.closedAt && !["weekly-report", "manual-input", "type-analysis"].includes(nextView)) {
      const url = new URL(window.location.href)
      url.searchParams.delete("reportYear")
      url.searchParams.set("view", nextView)
      window.location.assign(url.href)
    }
  }, [reportData?.annual?.closedAt])

  return (
    <div className="workspace-canvas min-h-screen bg-[#f6f8fc] px-4 py-4">
      {yearLoading && <div role="status" className="fixed right-5 top-5 z-[110] rounded-lg border bg-white px-4 py-3 text-sm shadow-sm">보고서 조회 중...</div>}
      <fieldset disabled={yearLoading} className="min-w-0 border-0 p-0">
      <DashboardShell
        key={reportVersion}
        initialData={reportData}
        initialView={currentView.current as any}
        initialCollectionTab={initialCollectionTab as any}
        currentUser={currentUser}
        directoryUsers={directoryUsers}
        permissions={permissions}
        onViewChange={handleViewChange}
        onReportYearChange={handleYearChange}
      />
      </fieldset>
    </div>
  )
}
