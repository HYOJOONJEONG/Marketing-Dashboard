"use client"

import { useState } from "react"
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
  const [currentSection, setCurrentSection] = useState(initialView)

  return (
    <div className="min-h-screen bg-[#f6f8fc] px-4 py-4">
      <DashboardShell
        initialData={initialData}
        initialView={initialView as any}
        initialCollectionTab={initialCollectionTab as any}
        currentUser={currentUser}
        directoryUsers={directoryUsers}
        permissions={permissions}
        onViewChange={(nextView) => {
          setCurrentSection(nextView)
          const reports = ["weekly-report", "manual-input", "type-analysis"]
          if (reports.includes(initialView) !== reports.includes(nextView)) {
            const url = new URL(window.location.href)
            url.searchParams.delete("reportYear")
            url.searchParams.set("view", nextView)
            window.location.assign(url.href)
          }
        }}
      />
    </div>
  )
}
