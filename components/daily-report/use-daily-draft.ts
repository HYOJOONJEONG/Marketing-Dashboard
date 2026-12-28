import { useEffect, useState } from "react"
import type { DailyReportEntry } from "@/lib/daily-report"

const prefix = "infobiz:daily-draft:"
type Content = Pick<DailyReportEntry, "reportBody" | "plannedTasks">
type Draft = Content & { version: string; key: string; id: string }
const resumeKey = "infobiz:daily-reload"

// Only the tab that requested a reload should reopen the colleague's report.
export function takeReloadTarget(date: string, actor: string) {
  try {
    const raw = window.sessionStorage.getItem(resumeKey)
    if (!raw) return
    window.sessionStorage.removeItem(resumeKey)
    const item = JSON.parse(raw)
    if (item?.date === date && item.actor === actor && typeof item.target === "string") return item.target as string
  } catch { /* A fresh visit defaults to the signed-in user. */ }
}

export function clearExpiredDrafts(today: string) {
  try {
    for (const key of Object.keys(window.localStorage)) {
      if (key.startsWith(prefix) && key.slice(prefix.length, prefix.length + 10) < today) {
        window.localStorage.removeItem(key)
      }
    }
  } catch { /* Browser storage may be disabled. */ }
}

function readDraft(key: string): Draft | undefined {
  try {
    const item = JSON.parse(window.localStorage.getItem(key) || "null")
    if (item?.key === key && typeof item.id === "string" && typeof item.version === "string" &&
        typeof item.reportBody === "string" && typeof item.plannedTasks === "string") return item
  } catch { /* Never let a bad local copy replace server data. */ }
}

function removeDraft(item: Draft) {
  try {
    // A second tab may already hold a newer draft for this user.
    if (readDraft(item.key)?.id === item.id) window.localStorage.removeItem(item.key)
  } catch { /* Keep the editor usable in restricted browsers. */ }
}

export function useDailyDraft(date: string, actor: string, target: string, entry: DailyReportEntry | null,
  version: string | undefined, canEdit: boolean) {
  const key = prefix + date + ":" + encodeURIComponent(actor) + ":" + encodeURIComponent(target)
  const [local, setLocal] = useState<Draft>()
  const [unavailable, setUnavailable] = useState(false)
  const [loadedKey, setLoadedKey] = useState("")
  const pending = local?.key === key ? local : undefined
  const server = { reportBody: entry?.reportBody ?? "", plannedTasks: entry?.plannedTasks ?? "" }
  const ready = Boolean(canEdit && version && actor && target && entry)
  useEffect(() => {
    clearExpiredDrafts(date)
    if (!ready) return
    setLocal(readDraft(key))
    setLoadedKey(key)
    setUnavailable(false)
  }, [date, key, ready])

  function change(field: keyof Content, value: string) {
    if (!ready || !version || loadedKey !== key) return
    const next = { ...(pending ?? server), [field]: value, key,
      version: pending?.version ?? version, id: window.crypto.randomUUID?.() ?? Date.now() + ":" + Math.random() }
    setLocal(next)
    try {
      window.localStorage.setItem(key, JSON.stringify(next))
      setUnavailable(false)
    } catch { setUnavailable(true) }
  }

  function discard() {
    if (pending) removeDraft(pending)
    setLocal(undefined)
    setUnavailable(false)
  }

  function prepareReload() {
    if (pending) {
      const stored = readDraft(key)
      if (stored?.id !== pending.id || stored.version !== pending.version ||
          stored.reportBody !== pending.reportBody || stored.plannedTasks !== pending.plannedTasks) return false
    }
    if (target !== actor) {
      try {
        window.sessionStorage.setItem(resumeKey, JSON.stringify({ date, actor, target }))
      } catch { return false }
    }
    return true
  }

  useEffect(() => {
    if (!pending || !unavailable) return
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault()
      event.returnValue = true
    }
    window.addEventListener("beforeunload", warn)
    return () => window.removeEventListener("beforeunload", warn)
  }, [unavailable, pending])

  // A response can be lost after the server commits. Don't resurrect that draft.
  useEffect(() => {
    if (pending && version && pending.version !== version &&
        pending.reportBody.trim() === server.reportBody && pending.plannedTasks.trim() === server.plannedTasks) {
      removeDraft(pending)
      setLocal(undefined)
      setUnavailable(false)
    }
  }, [pending, version, server.reportBody, server.plannedTasks])

  return { draft: pending ?? server, change, discard, prepareReload, unavailable, dirty: Boolean(pending),
    changedElsewhere: Boolean(pending && version && pending.version !== version),
    editable: ready && loadedKey === key }
}
