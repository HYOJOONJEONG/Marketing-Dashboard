import { useCallback, useEffect, useRef, useState } from "react"
import type { DailyReportEntry } from "@/lib/daily-report"

type Snapshot = {
  date: string; canEdit: boolean; canRestore: boolean
  reports: DailyReportEntry[]; versions: Record<string, string>
}
export type DailyRequest = {
  date: string; userId: string; version: string; action: "submit" | "draft" | "cancel" | "restore"
  reportBody?: string; plannedTasks?: string; backupId?: string; side?: "before" | "after"
}

export function useDailyRecords(date: string, interval: number, onExpired: () => void) {
  const [snapshot, setSnapshot] = useState<Snapshot>()
  const [failed, setFailed] = useState(false)
  const expired = useRef(onExpired)
  expired.current = onExpired
  const reading = useRef<AbortController | null>(null)
  const saving = useRef(false)
  const refresh = useCallback(async () => {
    if (reading.current || saving.current || document.hidden) return
    const controller = new AbortController()
    reading.current = controller
    try {
      const response = await fetch("/api/daily-report", {
        cache: "no-store", signal: AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]),
      })
      if (controller.signal.aborted) return
      if (response.status === 401) { expired.current(); return }
      if (!response.ok) throw Error()
      const data = await response.json()
      if (controller.signal.aborted) return
      if (data.date !== date || !Array.isArray(data.reports) || !data.versions) throw Error()
      setSnapshot(data)
      setFailed(false)
    } catch {
      if (!controller.signal.aborted) setFailed(true)
    } finally {
      if (reading.current === controller) reading.current = null
    }
  }, [date])

  useEffect(() => {
    let stopped = false
    let timer: number
    const tick = async () => {
      await refresh()
      if (!stopped) timer = window.setTimeout(tick, failed ? 4000 : interval)
    }
    void tick()
    document.addEventListener("visibilitychange", refresh)
    return () => {
      stopped = true
      window.clearTimeout(timer)
      reading.current?.abort()
      reading.current = null
      document.removeEventListener("visibilitychange", refresh)
    }
  }, [refresh, interval, failed])

  const live = snapshot?.date === date ? snapshot : undefined
  async function save(input: DailyRequest) {
    if (!live?.canEdit || failed || saving.current) throw Error("최신 일지를 확인한 후 다시 저장해 주세요.")
    saving.current = true
    reading.current?.abort()
    reading.current = null
    try {
      const response = await fetch("/api/daily-report", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input), signal: AbortSignal.timeout(20000),
      })
      if (response.status === 401) expired.current()
      const result = await response.json()
      if (!response.ok || !result.saved || !result.version) {
        if (response.status >= 500 || response.ok) setFailed(true)
        throw Error(result.error || "저장 결과를 확인하지 못했습니다.")
      }
      if (input.date === date) {
        setSnapshot(previous => previous && ({
          ...previous, versions: { ...previous.versions, [input.userId]: result.version },
          reports: [result.saved, ...previous.reports.filter(r => r.userId !== input.userId)],
        }))
      }
    } catch (error) {
      if (error instanceof TypeError || error instanceof SyntaxError || error instanceof DOMException) {
        setFailed(true)
        throw Error("응답이 끊겼습니다. 입력 내용은 유지되며 저장 상태를 다시 확인합니다.")
      }
      throw error
    } finally {
      saving.current = false
      void refresh()
    }
  }
  return { live, failed, refresh, save }
}
