"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { CalendarDays, Check, Clock3, Copy, FileText, RefreshCw, Save, Send, UsersRound } from "lucide-react"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { clearExpiredDrafts, takeReloadTarget, useDailyDraft } from "./use-daily-draft"
import { useDailyRecords } from "./use-daily-records"
import {
  countDailyReportStatus,
  DailyDirectoryUser,
  DailyReportEntry,
  DailyReportState,
  getDailyReportsByDate,
  groupEntriesByTeam,
  groupPlannedTasksByTeam,
  resolveDailyReportStatus,
} from "@/lib/daily-report"

type PresenceUser = {
  userId: string
  userName: string
  teamName: string
  status: "online" | "away" | "offline"
}

type Props = {
  currentUser: {
    id: string
    name: string
    role: string
    teamName: string
    avatarEmoji?: string | null
  }
  directoryUsers: DailyDirectoryUser[]
  reportState: DailyReportState
  currentDate: string
  focus?: "today" | "status"
  pollInterval: number
  presenceUsers?: PresenceUser[]
  onExpired: () => void
}

type MobileDailySection = "write" | "status" | "docs"

function normalizeClientDailyReportState(value: DailyReportState | null | undefined): DailyReportState {
  return {
    reports: Array.isArray(value?.reports) ? value.reports : [],
    aiSummaries: Array.isArray(value?.aiSummaries) ? value.aiSummaries : [],
  }
}

function getTimeUntilSeoulMidnight() {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Seoul",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(new Date())

  const valueByType = Object.fromEntries(parts.map((part) => [part.type, part.value]))
  const hours = Number(valueByType.hour ?? "0")
  const minutes = Number(valueByType.minute ?? "0")
  const seconds = Number(valueByType.second ?? "0")

  const elapsedSeconds = hours * 3600 + minutes * 60 + seconds
  const totalSeconds = 24 * 3600 - elapsedSeconds
  const safeSeconds = totalSeconds <= 0 ? 0 : totalSeconds
  const remainingHours = String(Math.floor(safeSeconds / 3600)).padStart(2, "0")
  const remainingMinutes = String(Math.floor((safeSeconds % 3600) / 60)).padStart(2, "0")
  const remainingSeconds = String(safeSeconds % 60).padStart(2, "0")

  return `${remainingHours}:${remainingMinutes}:${remainingSeconds}`
}

function getStatusTone(status: ReturnType<typeof resolveDailyReportStatus>) {
  if (status === "complete") return "border-emerald-200 bg-emerald-50 text-emerald-700"
  if (status === "draft") return "border-amber-200 bg-amber-50 text-amber-700"
  return "border-rose-200 bg-rose-50 text-rose-700"
}

function getStatusLabel(status: ReturnType<typeof resolveDailyReportStatus>) {
  if (status === "complete") return "완료"
  if (status === "draft") return "작성중"
  return "미작성"
}

function formatDisplayDate(date: string) {
  const parsed = new Date(`${date}T09:00:00`)
  if (Number.isNaN(parsed.getTime())) return date
  return new Intl.DateTimeFormat("ko-KR", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "long",
    day: "numeric",
    weekday: "short",
  }).format(parsed)
}

function formatReportDate(date: string) {
  const parsed = new Date(`${date}T09:00:00`)
  if (Number.isNaN(parsed.getTime())) return date
  const weekday = new Intl.DateTimeFormat("ko-KR", {
    timeZone: "Asia/Seoul",
    weekday: "short",
  }).format(parsed)
  return `${parsed.getFullYear()}.${String(parsed.getMonth() + 1).padStart(2, "0")}.${String(parsed.getDate()).padStart(2, "0")}(${weekday})`
}

function splitLines(value: string) {
  return String(value || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
}

function getPresenceDot(status: PresenceUser["status"]) {
  if (status === "online") return "bg-emerald-500"
  if (status === "away") return "bg-amber-400"
  return "bg-slate-300"
}

function getDailyDocumentSectionTitle(teamName: string) {
  if (teamName === "본부") return ""
  return `<${teamName}>`
}

function buildTeamClipboardDocument(
  departmentTitle: string,
  date: string,
  groupedEntries: Array<{ teamName: string; entries: DailyReportEntry[] }>,
  _plannedSummary: Array<{ label: string; items: string[] }>,
) {
  const lines: string[] = [`${departmentTitle} 일일 업무보고`, `${formatReportDate(date)}`, ""]

  groupedEntries.forEach((group) => {
    const sectionTitle = getDailyDocumentSectionTitle(group.teamName)
    if (sectionTitle) {
      lines.push(sectionTitle)
      lines.push("")
    }

    group.entries.forEach((entry) => {
      lines.push(`<${entry.userName}>`)
      lines.push(entry.reportBody?.trim() || "-")
      lines.push("")
    })
  })

  return lines.join("\n").trim()
}

function buildPlannedSummary(groups: Array<{ label: string; items: string[] }>) {
  return groups.map((group) => ({
    label: group.label,
    items: group.items.map((item) => item.trim()).filter(Boolean),
  }))
}

function escapeHtml(value: string) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

function formatMultilineHtml(value: string) {
  const safe = escapeHtml(value || "-")
  return safe.replace(/\r?\n/g, "<br />")
}

function buildDailyWordHtml(
  departmentTitle: string,
  date: string,
  groupedEntries: Array<{ teamName: string; entries: DailyReportEntry[] }>,
  plannedSummary: Array<{ label: string; items: string[] }>,
) {
  const sections = groupedEntries
    .map((group) => {
      const entriesHtml = group.entries
        .map(
          (entry) => `
            <div class="entry">
              <div class="entry-name">&lt;${escapeHtml(entry.userName)}&gt;</div>
              <div class="entry-body">${formatMultilineHtml(entry.reportBody || "-")}</div>
            </div>
          `,
        )
        .join("")

      const sectionTitle = getDailyDocumentSectionTitle(group.teamName)
      return `
        <section class="team-section">
          ${sectionTitle ? `<div class="team-title" style="margin:0 0 12px; font-size:10pt; font-weight:700; text-decoration:underline;"><strong><u>${escapeHtml(sectionTitle)}</u></strong></div>` : ""}
          ${entriesHtml}
        </section>
      `
    })
    .join("")

  const plannedHtml = plannedSummary.length
    ? plannedSummary
        .map(
          (group) =>
            `<div class="planned-line">${escapeHtml(group.label)} : ${escapeHtml(group.items.length ? group.items.join(", ") : "없음")}</div>`,
        )
        .join("")
    : `<div class="planned-line">당일업무 : 없음</div>`

  return `<!doctype html>
<html lang="ko">
  <head>
    <meta charset="utf-8" />
    <title>${escapeHtml(departmentTitle)} 일일 업무보고</title>
    <style>
      body {
        font-family: "Malgun Gothic", "맑은 고딕", "Apple SD Gothic Neo", "Noto Sans KR", sans-serif;
        margin: 0;
        padding: 34px 42px;
        color: #0f172a;
        line-height: 1.68;
        font-size: 10pt;
        background: #ffffff;
      }
      .page {
        max-width: 760px;
        margin: 0 auto;
      }
      .header {
        margin-bottom: 24px;
      }
      .date {
        margin-top: 8px;
        text-align: right;
        font-size: 10pt;
        color: #334155;
      }
      .team-section {
        margin-top: 26px;
      }
      .entry {
        margin-bottom: 14px;
      }
      .entry-name {
        margin-bottom: 4px;
        font-weight: 700;
      }
      .entry-body {
        white-space: normal;
      }
      .planned-block {
        margin-top: 28px;
        padding-top: 14px;
      }
      .planned-title {
        margin: 0 0 8px;
        font-size: 10pt;
        font-weight: 700;
        text-decoration: underline;
      }
      .planned-line {
        margin-bottom: 4px;
      }
    </style>
  </head>
  <body style="font-family: 'Malgun Gothic', '맑은 고딕', 'Apple SD Gothic Neo', 'Noto Sans KR', sans-serif; font-size: 10pt; mso-bidi-font-size: 10.0pt;">
    <div class="page">
      <div class="header">
        <div style="margin:0; text-align:center; font-size:10pt; font-weight:700;">${escapeHtml(departmentTitle)} 일일 업무보고</div>
        <div class="date" style="margin-top:8px; text-align:right; font-size:10pt; color:#334155;">${escapeHtml(formatReportDate(date))}</div>
      </div>
      ${sections}
      <section class="planned-block">
        <div class="planned-title" style="margin:0 0 8px; font-size:10pt; font-weight:700; text-decoration:underline;"><strong><u>&lt;당일업무&gt;</u></strong></div>
        ${plannedHtml}
      </section>
    </div>
  </body>
</html>`
}

export function DailyReportPage({
  currentUser,
  directoryUsers,
  reportState,
  currentDate,
  focus = "today",
  pollInterval,
  presenceUsers = [],
  onExpired,
}: Props) {
  const safeDirectoryUsers = useMemo(
    () => (Array.isArray(directoryUsers) ? directoryUsers : []),
    [directoryUsers],
  )
  const safePresenceUsers = useMemo(
    () => (Array.isArray(presenceUsers) ? presenceUsers : []),
    [presenceUsers],
  )
  const { live, failed, refresh, save, newDeployment } = useDailyRecords(currentDate, pollInterval, onExpired)
  const safeReportState = useMemo(() => normalizeClientDailyReportState(live
    ? { reports: live.reports, aiSummaries: [] } : reportState), [live, reportState])
  const currentDirectoryUser = useMemo(
    () =>
      safeDirectoryUsers.find((user) => user.id === currentUser?.id) ||
      safeDirectoryUsers.find((user) => user.name === currentUser?.name && user.teamName === currentUser?.teamName) ||
      safeDirectoryUsers.find((user) => user.name === currentUser?.name) ||
      null,
    [currentUser?.id, currentUser?.name, currentUser?.teamName, safeDirectoryUsers],
  )
  const fallbackUserId = currentDirectoryUser?.id || safeDirectoryUsers[0]?.id || currentUser?.id || ""

  const [selectedUserId, setSelectedUserId] = useState(fallbackUserId)
  const [statusMessage, setStatusMessage] = useState("")
  const [isSaving, setIsSaving] = useState(false)
  const [composing, setComposing] = useState(false)
  const [deferredDeployment, setDeferredDeployment] = useState("")
  const [reloadError, setReloadError] = useState("")
  const [copiedTarget, setCopiedTarget] = useState<"team1" | "team2" | null>(null)
  const [mobileSection, setMobileSection] = useState<MobileDailySection>("write")
  const [timeUntilReset, setTimeUntilReset] = useState(() => getTimeUntilSeoulMidnight())
  const isSavingRef = useRef(false)

  const todayEntries = useMemo(
    () => getDailyReportsByDate(safeReportState, currentDate, safeDirectoryUsers),
    [safeReportState, currentDate, safeDirectoryUsers],
  )
  const countableEntries = useMemo(
    () => todayEntries.filter((entry) => entry.userName !== "기타"),
    [todayEntries],
  )
  const selectedEntry = useMemo(
    () => todayEntries.find((entry) => entry.userId === selectedUserId) || null,
    [todayEntries, selectedUserId],
  )
  const version = live?.versions[selectedUserId]
  const { draft, change, discard, prepareReload, dirty: isDraftDirty, changedElsewhere, editable, unavailable } =
    useDailyDraft(currentDate, currentUser.id, selectedUserId, selectedEntry, version, Boolean(live?.canEdit))
  const locked = !editable || isSaving
  const blocked = locked || failed || changedElsewhere
  const deferred = newDeployment !== "" && newDeployment === deferredDeployment
  const showUpdate = Boolean(newDeployment) && !deferred && !composing && !isSaving

  function deferUpdate() {
    setDeferredDeployment(newDeployment)
    setReloadError("")
  }

  useEffect(() => {
    const target = takeReloadTarget(currentDate, currentUser.id)
    if (target) setSelectedUserId(target)
  }, [currentDate, currentUser.id])

  function reloadEditor() {
    if (isSavingRef.current || composing) return
    if (!prepareReload()) {
      setReloadError("초안 보관을 확인할 수 없어 새로고침을 멈췄습니다. 작성 내용을 복사하거나 임시저장해 주세요.")
      return
    }
    window.location.reload()
  }

  async function copyDraft() {
    try {
      await navigator.clipboard.writeText([draft.reportBody, draft.plannedTasks].filter(Boolean).join("\n\n"))
      setReloadError("작성 내용을 복사했습니다. 다른 곳에 붙여 넣어 보관해 주세요.")
    } catch {
      setReloadError("복사하지 못했습니다. 작성 화면으로 돌아가 본문과 예정사항을 직접 복사해 주세요.")
    }
  }
  const groupedEntries = useMemo(
    () => groupEntriesByTeam(todayEntries.filter((entry) => entry.userName !== "기타")),
    [todayEntries],
  )
  const previewEntries = useMemo(
    () =>
      todayEntries.map((entry) =>
        entry.userId === selectedUserId
          ? {
              ...entry,
              reportBody: draft.reportBody,
              plannedTasks: draft.plannedTasks,
            }
          : entry,
      ),
    [todayEntries, selectedUserId, draft.plannedTasks, draft.reportBody],
  )
  const submittedPreviewEntries = useMemo(
    () => todayEntries.filter((entry) => resolveDailyReportStatus(entry) === "complete"),
    [todayEntries],
  )
  const previewTeamOneEntries = useMemo(
    () => submittedPreviewEntries.filter((entry) => entry.teamName === "본부" || entry.teamName === "인포Biz1팀"),
    [submittedPreviewEntries],
  )
  const previewTeamTwoEntries = useMemo(
    () => submittedPreviewEntries.filter((entry) => entry.teamName === "인포Biz2팀"),
    [submittedPreviewEntries],
  )
  const previewTeamOneGroupedEntries = useMemo(() => groupEntriesByTeam(previewTeamOneEntries), [previewTeamOneEntries])
  const previewTeamTwoGroupedEntries = useMemo(() => groupEntriesByTeam(previewTeamTwoEntries), [previewTeamTwoEntries])
  const previewAllGroupedEntries = useMemo(
    () => groupEntriesByTeam(submittedPreviewEntries),
    [submittedPreviewEntries],
  )
  const previewTeamOnePlannedGroups = useMemo(() => groupPlannedTasksByTeam(previewTeamOneEntries), [previewTeamOneEntries])
  const previewTeamTwoPlannedGroups = useMemo(() => groupPlannedTasksByTeam(previewTeamTwoEntries), [previewTeamTwoEntries])
  const previewTeamOnePlannedSummary = useMemo(
    () =>
      buildPlannedSummary([
        {
          label: "인포Biz1팀",
          items: previewTeamOnePlannedGroups.flatMap((group) => group.items),
        },
      ]),
    [previewTeamOnePlannedGroups],
  )
  const previewTeamTwoPlannedSummary = useMemo(
    () =>
      buildPlannedSummary([
        {
          label: "인포Biz2팀",
          items: previewTeamTwoPlannedGroups.flatMap((group) => group.items),
        },
      ]),
    [previewTeamTwoPlannedGroups],
  )
  const previewHeadquartersPlannedSummary = useMemo(
    () =>
      buildPlannedSummary([
        {
          label: "인포Biz1팀",
          items: previewTeamOnePlannedGroups.flatMap((group) => group.items),
        },
        {
          label: "인포Biz2팀",
          items: previewTeamTwoPlannedGroups.flatMap((group) => group.items),
        },
      ]),
    [previewTeamOnePlannedGroups, previewTeamTwoPlannedGroups],
  )
  const statusCounts = useMemo(() => countDailyReportStatus(countableEntries), [countableEntries])
  const selectedEntryStatus = useMemo(
    () => resolveDailyReportStatus(selectedEntry || { reportBody: "", plannedTasks: "", submittedAt: null, statusOverride: null }),
    [selectedEntry],
  )
  const currentPresence = useMemo(
    () => safePresenceUsers.find((user) => user.userId === currentUser.id)?.status || "offline",
    [safePresenceUsers, currentUser.id],
  )
  const selectedDirectoryUser = useMemo(
    () => safeDirectoryUsers.find((user) => user.id === selectedUserId) || null,
    [safeDirectoryUsers, selectedUserId],
  )
  const statusRef = useRef<HTMLDivElement | null>(null)
  const documentRef = useRef<HTMLDivElement | null>(null)
  const teamOneDocument = useMemo(
    () => buildTeamClipboardDocument("인포Biz본부", currentDate, previewTeamOneGroupedEntries, previewTeamOnePlannedSummary),
    [currentDate, previewTeamOneGroupedEntries, previewTeamOnePlannedSummary],
  )
  const teamTwoDocument = useMemo(
    () =>
      buildTeamClipboardDocument("인포Biz본부", currentDate, previewTeamTwoGroupedEntries, previewTeamTwoPlannedSummary),
    [currentDate, previewTeamTwoGroupedEntries, previewTeamTwoPlannedSummary],
  )
  const headquartersWordHtml = useMemo(
    () => buildDailyWordHtml("인포Biz본부", currentDate, previewAllGroupedEntries, previewHeadquartersPlannedSummary),
    [currentDate, previewAllGroupedEntries, previewHeadquartersPlannedSummary],
  )

  useEffect(() => {
    if (!todayEntries.some((entry) => entry.userId === selectedUserId)) {
      setSelectedUserId(fallbackUserId)
    }
  }, [fallbackUserId, selectedUserId, todayEntries])

  useEffect(() => {
    const target = focus === "status" ? statusRef.current : documentRef.current
    setMobileSection(focus === "status" ? "status" : "write")
    target?.scrollIntoView({ block: "start", behavior: "smooth" })
  }, [focus])

  useEffect(() => {
    const timer = window.setInterval(() => {
      const nextDateKey = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Seoul",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(new Date())
      if (nextDateKey !== currentDate) {
        clearExpiredDrafts(nextDateKey)
        window.location.reload()
      }
    }, 60000)

    return () => window.clearInterval(timer)
  }, [currentDate])

  useEffect(() => {
    setTimeUntilReset(getTimeUntilSeoulMidnight())
    const timer = window.setInterval(() => {
      setTimeUntilReset(getTimeUntilSeoulMidnight())
    }, 1000)

    return () => window.clearInterval(timer)
  }, [])

  async function commitReport(mode: "draft" | "submit" | "cancel") {
    if (blocked || !version || !selectedEntry || isSavingRef.current) return
    if (mode === "cancel" && isDraftDirty) return
    isSavingRef.current = true
    setStatusMessage("")
    setIsSaving(true)
    try {
      await save({ date: currentDate, userId: selectedEntry.userId, version, action: mode,
        reportBody: draft.reportBody, plannedTasks: draft.plannedTasks })
      discard()
      const action = mode === "submit" ? "제출했습니다." : mode === "cancel" ? "제출 취소했습니다." : "저장했습니다."
      setStatusMessage(selectedEntry.userName + " 업무일지를 " + action)
    } catch (error) {
      setStatusMessage(error instanceof Error ? error.message : "저장에 실패했습니다. 입력 내용을 유지합니다.")
    } finally {
      isSavingRef.current = false
      setIsSaving(false)
    }
  }

  async function handleCopyDocument(target: "team1" | "team2") {
    try {
      await navigator.clipboard.writeText(target === "team1" ? teamOneDocument : teamTwoDocument)
      setCopiedTarget(target)
      window.setTimeout(() => setCopiedTarget((current) => (current === target ? null : current)), 1800)
    } catch {
      setStatusMessage("문서 복사에 실패했습니다. 다시 시도해주세요.")
    }
  }

  function handleDownloadHeadquartersWord() {
    try {
      const blob = new Blob(["\ufeff", headquartersWordHtml], {
        type: "application/msword;charset=utf-8",
      })
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement("a")
      const compactDate = currentDate.replace(/-/g, "")
      anchor.href = url
      anchor.download = `인포Biz본부_일일업무보고_${compactDate}.doc`
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch {
      setStatusMessage("Word 파일 생성에 실패했습니다. 다시 시도해주세요.")
    }
  }

  return (
    <div className="space-y-3" onCompositionStart={() => setComposing(true)} onCompositionEnd={() => setComposing(false)}>
      <Dialog open={showUpdate} onOpenChange={(open) => { if (!open) deferUpdate() }}>
        <DialogContent className="sm:max-w-md">
          <DialogTitle>업무일지가 업데이트됐습니다</DialogTitle>
          <DialogDescription className="text-sm leading-6 text-slate-700">
            {unavailable ? "이 기기에 초안을 보관하지 못했습니다. 먼저 임시저장하거나 내용을 복사해 주세요."
              : isDraftDirty ? `${selectedEntry?.userName} 님의 본문과 예정사항을 이 기기에 보관했습니다. 새로고침한 뒤 이어서 작성할 수 있습니다.`
              : "새로고침하면 새 버전이 적용됩니다. 지금은 이 화면에서 계속 작성해도 됩니다."}
          </DialogDescription>
          {reloadError && <p role="status" className="text-sm text-amber-800">{reloadError}</p>}
          <div className="flex flex-wrap justify-end gap-2 text-sm font-semibold">
            <button type="button" className="min-h-10 rounded-md border px-4" onClick={deferUpdate}>나중에</button>
            {isDraftDirty && (unavailable || reloadError) && (
              <button type="button" className="inline-flex min-h-10 items-center gap-2 rounded-md border px-3"
                onClick={() => void copyDraft()}><Copy size={16} />내용 복사</button>
            )}
            <button type="button" disabled={unavailable || isSaving} onClick={reloadEditor}
              className="inline-flex min-h-10 items-center gap-2 rounded-md bg-blue-700 px-4 text-white disabled:opacity-50">
              <RefreshCw size={16} />새로고침
            </button>
          </div>
        </DialogContent>
      </Dialog>
      <section className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-4 py-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <h2 className="flex items-center gap-2 text-base font-bold text-slate-950">
              <CalendarDays className="size-[18px] text-blue-600" aria-hidden="true" />데일리 업무일지
            </h2>
            <time dateTime={currentDate} className="text-sm font-medium text-slate-600">{formatDisplayDate(currentDate)}</time>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
            <span className="inline-flex items-center gap-1.5">
              <span className={`size-2 rounded-full ${getPresenceDot(currentPresence)}`} />
              {currentUser.name} {currentUser.role} · {currentUser.teamName}
            </span>
            <span className="inline-flex items-center gap-1 tabular-nums">
              <Clock3 className="size-3.5" aria-hidden="true" />자정 초기화까지 {timeUntilReset}
            </span>
          </div>
        </div>
        <button type="button" onClick={handleDownloadHeadquartersWord}
          className="inline-flex min-h-10 items-center justify-center gap-2 rounded-md border border-slate-200 px-3 text-[13px] font-semibold text-slate-700 hover:border-blue-200 hover:bg-blue-50 hover:text-blue-700 sm:min-h-9">
          <FileText className="size-4 text-blue-600" aria-hidden="true" />본부 전체 Word
        </button>
      </section>

      <section aria-label="업무일지 보기" className="grid grid-cols-3 rounded-lg border border-slate-200 bg-white px-1 xl:hidden">
        {([["write", "작성"], ["status", "제출현황"], ["docs", "팀문서"]] as const).map(([key, label]) => (
          <button key={key} type="button" aria-pressed={mobileSection === key} onClick={() => setMobileSection(key)}
            className="min-h-11 border-b-2 border-transparent text-sm font-semibold text-slate-600 aria-pressed:border-blue-600 aria-pressed:text-blue-700">
            {label}
          </button>
        ))}
      </section>

      <section className="grid grid-cols-[minmax(0,1fr)] items-start gap-3 xl:grid-cols-[256px_minmax(0,1fr)] 2xl:grid-cols-[272px_minmax(0,1fr)]">
        <aside
          ref={statusRef}
          className={`${mobileSection === "status" ? "block" : "hidden"} order-2 rounded-lg border border-slate-200 bg-white xl:order-1 xl:block`}
        >
          <div className="border-b border-slate-100 p-4">
            <h3 className="flex items-center gap-2 text-[15px] font-bold text-slate-900">
              <UsersRound className="size-4 text-blue-600" aria-hidden="true" />
              제출 현황
              <span className="ml-auto text-sm tabular-nums text-blue-700">{statusCounts.complete} / {countableEntries.length}</span>
            </h3>
            <div aria-hidden="true" className="mt-3 flex h-1.5 overflow-hidden rounded-full bg-slate-100">
              <span className="bg-emerald-500" style={{ width: `${100 * statusCounts.complete / (countableEntries.length || 1)}%` }} />
              <span className="bg-amber-400" style={{ width: `${100 * statusCounts.draft / (countableEntries.length || 1)}%` }} />
            </div>
            <div className="mt-2 flex flex-wrap justify-between gap-1 text-xs font-medium tabular-nums">
              <span className="text-emerald-700">제출 {statusCounts.complete}</span>
              <span className="text-amber-700">작성중 {statusCounts.draft}</span>
              <span className="text-slate-600">미작성 {statusCounts.empty}</span>
            </div>
          </div>
          <div className="space-y-4 p-2.5">
            {groupedEntries.map((group) => (
              <div key={group.teamName}>
                <h4 className="px-2.5 py-1.5 text-xs font-semibold text-slate-500">{group.teamName}</h4>
                <div className="space-y-0.5">
                  {group.entries.map((entry) => {
                    const status = resolveDailyReportStatus(entry)
                    const presence = safePresenceUsers.find((user) => user.userId === entry.userId)?.status || "offline"
                    return (
                      <button
                        key={entry.userId}
                        type="button"
                        onClick={() => {
                          if (isSaving || (entry.userId !== selectedUserId && unavailable && isDraftDirty &&
                            !window.confirm("저장하지 않은 내용을 버리고 다른 일지를 열까요?"))) return
                          setStatusMessage("")
                          setSelectedUserId(entry.userId)
                          setMobileSection("write")
                        }}
                        aria-pressed={selectedUserId === entry.userId}
                        className="flex min-h-12 w-full items-center justify-between gap-2 rounded-md px-2.5 py-2 text-left hover:bg-slate-50 aria-pressed:bg-blue-50 aria-pressed:text-blue-800"
                      >
                        <span className="min-w-0">
                          <span className="block break-keep text-sm font-semibold">{entry.userName}</span>
                          <span className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-500">
                            <span className={`size-1.5 rounded-full ${getPresenceDot(presence)}`} />
                            {presence === "online" ? "온라인" : presence === "away" ? "자리비움" : "오프라인"}
                          </span>
                        </span>
                        <span className={`shrink-0 rounded border px-1.5 py-0.5 text-xs font-medium ${getStatusTone(status)}`}>
                          {status === "complete" ? "제출완료" : getStatusLabel(status)}
                        </span>
                      </button>
                    )
                  })}
                </div>
              </div>
            ))}
          </div>
        </aside>

        <div ref={documentRef} className="order-1 min-w-0 xl:order-2">
          <section aria-label="업무일지 문서" className="space-y-3">
            {deferred && (
              <button type="button" className="inline-flex min-h-9 items-center gap-1.5 text-sm font-semibold text-blue-700"
                onClick={() => setDeferredDeployment("")}><RefreshCw size={14} />새 버전 적용</button>
            )}

            {failed || !live ? (
              <div role="status" className="mt-3 rounded-md bg-amber-50 px-4 py-3 text-sm text-amber-900">
                {failed ? "최신 일지 조회 실패 · 저장을 잠시 중단하고 재시도 중입니다." : "최신 업무일지 확인 중"}
                {failed && <button type="button" className="ml-3 font-bold underline" onClick={refresh}>다시 조회</button>}
              </div>
            ) : changedElsewhere ? (
              <div role="alert" className="mt-3 rounded-md bg-amber-50 px-4 py-3 text-sm text-amber-900">
                다른 곳에서 이 일지를 저장했습니다. 입력 내용은 유지됩니다.
                <button type="button" className="ml-3 font-bold underline" onClick={() => {
                  if (window.confirm("현재 입력을 버리고 서버의 최신 내용으로 바꿀까요?")) {
                    discard()
                    setStatusMessage("")
                  }
                }}>최신본으로 바꾸기</button>
              </div>
            ) : null}
            {statusMessage ? (
              <div role="status" className="rounded-md border border-slate-200 bg-slate-50 px-4 py-3 text-[13px] text-slate-700">
                {statusMessage}
              </div>
            ) : null}

            <div className="space-y-3">
              {selectedEntry ? (
                <div className={`${mobileSection === "write" ? "block" : "hidden"} min-w-0 rounded-lg border border-slate-200 bg-white xl:block`}>
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
                    <div className="flex flex-wrap items-baseline gap-x-2">
                      <h3 className="break-keep text-base font-bold text-slate-950">{selectedEntry.userName}</h3>
                      <span className="text-[13px] text-slate-600">{selectedDirectoryUser?.teamName || selectedEntry.teamName}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {selectedEntry.userId !== (currentDirectoryUser?.id ?? currentUser.id) && selectedEntry.userId !== "daily-other-infobiz2" &&
                        <span className="rounded bg-blue-50 px-2 py-1 text-xs font-semibold text-blue-700">대리 작성</span>}
                      {isDraftDirty && <span role="status" className={unavailable ? "text-xs text-red-700" : "text-xs text-slate-600"}>
                        {unavailable ? "이 기기에 임시 보관 불가" : "이 기기에 임시 보관 중"}
                      </span>}
                      <span className={`rounded border px-2 py-1 text-xs font-semibold ${getStatusTone(selectedEntryStatus)}`}>
                        {getStatusLabel(selectedEntryStatus)}
                      </span>
                    </div>
                  </div>
                  <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4 p-3 sm:p-4">
                    <label className="grid min-w-0 gap-2">
                      <span className="text-[13px] font-semibold text-slate-700">업무일지 본문</span>
                      <textarea
                        value={draft.reportBody}
                        readOnly={locked}
                        onChange={(event) => {
                          change("reportBody", event.target.value)
                          setStatusMessage("")
                        }}
                        rows={12}
                        className="min-h-60 w-full resize-y rounded-md border border-slate-300 px-3.5 py-3 text-[15px] leading-7 text-slate-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100 read-only:bg-slate-50"
                        placeholder="금일 진행한 업무를 입력해주세요."
                      />
                    </label>
                    <label className="grid min-w-0 gap-2">
                      <span className="text-[13px] font-semibold text-slate-700">예정사항</span>
                      <textarea
                        value={draft.plannedTasks}
                        readOnly={locked}
                        onChange={(event) => {
                          change("plannedTasks", event.target.value)
                          setStatusMessage("")
                        }}
                        rows={1}
                        className="min-h-16 w-full resize-y rounded-md border border-slate-300 px-3.5 py-3 text-[15px] leading-6 text-slate-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100 read-only:bg-slate-50"
                        placeholder="내일 예정 업무 또는 follow-up을 입력해주세요."
                      />
                    </label>
                    <div className="sticky bottom-0 z-10 flex flex-wrap justify-end gap-2 border-t border-slate-100 bg-white py-2 max-[380px]:[&_svg]:hidden max-[380px]:[&_button]:px-2 sm:static sm:pb-0 sm:pt-3">
                      <button
                        type="button"
                        onClick={() => void commitReport("draft")}
                        disabled={blocked}
                        className="inline-flex h-11 items-center justify-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 text-[13px] font-bold text-slate-700 transition hover:bg-slate-50 disabled:opacity-60 sm:h-10"
                      >
                        <Save aria-hidden="true" className="size-4" />임시저장
                      </button>
                      <button
                        type="button"
                        onClick={() => void commitReport("submit")}
                        disabled={blocked}
                        className="inline-flex h-11 items-center justify-center gap-1.5 rounded-md bg-blue-600 px-3 text-[13px] font-bold text-white transition hover:bg-blue-700 disabled:opacity-60 sm:h-10"
                      >
                        <Send aria-hidden="true" className="size-4" />{isSaving ? "저장 중..." : "제출 완료"}
                      </button>
                      {selectedEntryStatus === "complete" ? (
                        <button
                          type="button"
                          onClick={() => void commitReport("cancel")}
                          disabled={blocked || isDraftDirty}
                          className="inline-flex h-11 items-center justify-center gap-1.5 rounded-md border border-rose-200 bg-rose-50 px-3 text-[13px] font-bold text-rose-700 transition hover:bg-rose-100 disabled:opacity-60 sm:h-10"
                        >
                          제출취소
                        </button>
                      ) : null}
                    </div>
                  </div>
                </div>
              ) : null}

              <div className={`${mobileSection === "docs" ? "block" : "hidden"} border-t border-slate-200 pt-4 xl:block`}>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="text-[16px] font-bold text-slate-950">팀 문서 미리보기</div>
                </div>
                <div className="mt-3 grid min-w-0 gap-3 lg:grid-cols-2">
                  <div className="min-w-0 rounded-lg border border-slate-200 bg-white p-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <div className="text-[14px] font-bold text-slate-950">1팀 문서</div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleCopyDocument("team1")}
                        className="inline-flex min-h-10 items-center gap-2 rounded-md border border-slate-200 bg-white px-3.5 text-[12px] font-bold text-slate-700 transition hover:bg-slate-50"
                      >
                        {copiedTarget === "team1" ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                        {copiedTarget === "team1" ? "복사됨" : "1팀 복사"}
                      </button>
                    </div>
                    <div className="mt-3 max-h-[420px] overflow-auto border-t border-slate-100 pt-4 [overflow-wrap:anywhere] sm:max-h-[520px]">
                      <div className="text-center text-[16px] font-black text-slate-950">인포Biz본부 일일 업무보고</div>
                      <div className="mt-2 text-right text-[12px] text-slate-500">{formatReportDate(currentDate)}</div>
                      <div className="mt-5 space-y-5 text-[13px] leading-6 text-slate-800">
                        {previewTeamOneGroupedEntries.map((group) => (
                          <div key={group.teamName}>
                            {getDailyDocumentSectionTitle(group.teamName) ? (
                              <div className="font-black underline decoration-slate-400 underline-offset-4 text-slate-950">{getDailyDocumentSectionTitle(group.teamName)}</div>
                            ) : null}
                            <div className={`${getDailyDocumentSectionTitle(group.teamName) ? "mt-2" : ""} space-y-3`}>
                              {group.entries.map((entry) => (
                                <div key={`${group.teamName}-${entry.userId}`} className="space-y-1.5">
                                  <div className="font-bold text-slate-900">&lt;{entry.userName}&gt;</div>
                                  <div className="whitespace-pre-wrap text-slate-700">{entry.reportBody || "-"}</div>
                                </div>
                              ))}
                            </div>
                          </div>
                        ))}
                        <div className="border-t border-slate-200 pt-4">
                          <div className="font-bold underline decoration-slate-400 underline-offset-4 text-slate-900">&lt;당일업무&gt;</div>
                          <div className="mt-2 whitespace-pre-wrap text-slate-700">
                            {previewTeamOnePlannedSummary.length
                              ? previewTeamOnePlannedSummary.map((group) => `${group.label} : ${group.items.join(", ")}`).join("\n")
                              : "인포Biz1팀 : 없음"}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                  <div className="min-w-0 rounded-lg border border-slate-200 bg-white p-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <div className="text-[14px] font-bold text-slate-950">2팀 문서</div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleCopyDocument("team2")}
                        className="inline-flex min-h-10 items-center gap-2 rounded-md border border-slate-200 bg-white px-3.5 text-[12px] font-bold text-slate-700 transition hover:bg-slate-50"
                      >
                        {copiedTarget === "team2" ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                        {copiedTarget === "team2" ? "복사됨" : "2팀 복사"}
                      </button>
                    </div>
                    <div className="mt-3 max-h-[420px] overflow-auto border-t border-slate-100 pt-4 [overflow-wrap:anywhere] sm:max-h-[520px]">
                      <div className="text-center text-[16px] font-black text-slate-950">인포Biz본부 일일 업무보고</div>
                      <div className="mt-2 text-right text-[12px] text-slate-500">{formatReportDate(currentDate)}</div>
                      <div className="mt-5 space-y-5 text-[13px] leading-6 text-slate-800">
                        {previewTeamTwoGroupedEntries.map((group) => (
                          <div key={group.teamName}>
                            {getDailyDocumentSectionTitle(group.teamName) ? (
                              <div className="font-black underline decoration-slate-400 underline-offset-4 text-slate-950">{getDailyDocumentSectionTitle(group.teamName)}</div>
                            ) : null}
                            <div className={`${getDailyDocumentSectionTitle(group.teamName) ? "mt-2" : ""} space-y-3`}>
                              {group.entries.map((entry) => (
                                <div key={`${group.teamName}-${entry.userId}`} className="space-y-1.5">
                                  <div className="font-bold text-slate-900">&lt;{entry.userName}&gt;</div>
                                  <div className="whitespace-pre-wrap text-slate-700">{entry.reportBody || "-"}</div>
                                </div>
                              ))}
                            </div>
                          </div>
                        ))}
                        <div className="border-t border-slate-200 pt-4">
                          <div className="font-bold underline decoration-slate-400 underline-offset-4 text-slate-900">&lt;당일업무&gt;</div>
                          <div className="mt-2 whitespace-pre-wrap text-slate-700">
                            {previewTeamTwoPlannedSummary.length
                              ? previewTeamTwoPlannedSummary.map((group) => `${group.label} : ${group.items.join(", ")}`).join("\n")
                              : "인포Biz2팀 : 없음"}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </section>
        </div>

      </section>
    </div>
  )
}
