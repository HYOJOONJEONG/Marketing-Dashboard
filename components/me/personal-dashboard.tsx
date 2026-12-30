"use client"

import { useEffect, useMemo, useRef, useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { ArrowLeft, CirclePause, FileSignature, FolderClock, Hash, LogOut, OctagonAlert, Plus, Save, Search, Settings2, Trash2 } from "lucide-react"
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import type { UserTestIdEntry } from "@/lib/auth/model"

type ContractCreateResult = {
  data?: any
  contract?: any
}

type Props = {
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
  data: {
    myContracts: any[]
    myContractMonthlySummary: Array<{ month: string; total: number; pending: number; recovered: number }>
    myPendingDocuments: any[]
    pendingDocumentSource: any[]
    myTerminationRows: any[]
    myHoldRows: any[]
    assignedIndustries: string[]
    industryOptions: string[]
  }
  embedded?: boolean
  onContractCreated?: (result: ContractCreateResult) => void
}

type MyPageSection = "contracts" | "pending" | "termination" | "hold" | "testIds"
type SavePhase = "idle" | "dirty" | "saving" | "success" | "error"

const avatarOptions = ["😀", "😎", "🧑‍💼", "📈", "💼", "🦊", "🐯", "⭐", "🚀", "🧠", "🫶", "🔥", "🐻", "🐼", "🦁", "🐸", "🌈", "⚡", "🎯", "🎧", "☕", "🍀", "🪐", "🎨"]

function formatValue(value: unknown, fallback = "-") {
  const text = String(value ?? "").trim()
  return text || fallback
}

function formatMonthDisplay(value: unknown, fallback = "-") {
  const text = String(value ?? "").trim()
  if (!text) return fallback

  const dottedMatch = text.match(/^(\d{4})\.(\d{1,2})$/)
  if (dottedMatch) {
    const year = dottedMatch[1].slice(-2)
    const month = dottedMatch[2].padStart(2, "0")
    return `${year}년 ${month}월`
  }

  const koreanMatch = text.match(/^(\d{2,4})년\s*(\d{1,2})월$/)
  if (koreanMatch) {
    const year = koreanMatch[1].slice(-2)
    const month = koreanMatch[2].padStart(2, "0")
    return `${year}년 ${month}월`
  }

  const compactMatch = text.match(/^(\d{2,4})(\d{2})$/)
  if (compactMatch) {
    const year = compactMatch[1].slice(-2)
    const month = compactMatch[2]
    return `${year}년 ${month}월`
  }

  return text
}

function formatSaveTime(value = new Date()) {
  return new Intl.DateTimeFormat("ko-KR", {
    timeZone: "Asia/Seoul",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(value)
}

function getSeoulTodayKey() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date())
}

function normalizeDateDotted(value: unknown) {
  const digits = String(value ?? "").replace(/[^\d]/g, "")
  if (digits.length >= 8) return `${digits.slice(0, 4)}.${digits.slice(4, 6)}.${digits.slice(6, 8)}`
  if (digits.length === 6) return `20${digits.slice(0, 2)}.${digits.slice(2, 4)}.${digits.slice(4, 6)}`
  return String(value ?? "").trim()
}

async function fetchProfileUpdate(body: Record<string, unknown>) {
  const controller = new AbortController()
  const timeout = window.setTimeout(() => controller.abort(), 10000)
  try {
    const response = await fetch("/api/auth/profile", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: controller.signal,
    })
    const payload = await response.json().catch(() => null)
    return { response, payload }
  } finally {
    window.clearTimeout(timeout)
  }
}

async function fetchTestIdUpdate(body: Record<string, unknown>) {
  const controller = new AbortController()
  const timeout = window.setTimeout(() => controller.abort(), 10000)
  try {
    const response = await fetch("/api/auth/test-ids", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: controller.signal,
    })
    const payload = await response.json().catch(() => null)
    return { response, payload }
  } finally {
    window.clearTimeout(timeout)
  }
}

function terminationBadgeClass(label: string) {
  if (label === "해지 진행") {
    return "border-orange-200 bg-orange-50 text-orange-700"
  }
  if (label === "해지 확정") {
    return "border-rose-200 bg-rose-50 text-rose-700"
  }
  return "border-amber-200 bg-amber-50 text-amber-700"
}

const secondaryButton = "inline-flex min-h-10 items-center justify-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 text-[13px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60 sm:min-h-9"
const primaryButton = "inline-flex min-h-10 items-center justify-center gap-1.5 whitespace-nowrap rounded-md bg-blue-600 px-3.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60 sm:min-h-9"
const fieldClass = "h-10 w-full min-w-0 rounded-md border border-slate-200 bg-white px-2.5 text-sm text-slate-900 placeholder:text-slate-500 focus:border-blue-500 sm:h-9"
const testFields = [
  ["companyName", "회사명"], ["departmentName", "부서"], ["assigneeName", "담당자"],
  ["contact", "연락처"], ["note", "비고"],
] as const

type RecordSection = Exclude<MyPageSection, "testIds">
type PersonalRow = {
  id: string
  companyName?: string
  departmentName?: string
  idCode?: string
  customerId?: string
  industryGroup?: string
  industry?: string
  contractMonth?: string
  documentStatus?: string
  claimMonth?: string
  status?: string
  sectionLabel?: string
  reason?: string
  terminationDate?: string
  startDate?: string
  endDate?: string
}

const listTitles = {
  contracts: "신규계약",
  pending: "미회수 계약서",
  termination: "해지 진행",
  hold: "청구보류",
}

function PersonalRecords({ section, rows, months, industries }: {
  section: RecordSection
  rows: PersonalRow[]
  months: Props["data"]["myContractMonthlySummary"]
  industries: string[]
}) {
  const [query, setQuery] = useState("")
  const [month, setMonth] = useState("")
  const [limit, setLimit] = useState(40)
  const term = query.trim().toLowerCase()
  const filtered = rows.filter(row =>
    (!month || formatValue(row.contractMonth, "미분류") === month) &&
    (!term || [row.companyName, row.departmentName, row.customerId, row.idCode]
      .some(value => String(value || "").toLowerCase().includes(term))))
  const isContract = section === "contracts"
  const documents = isContract || section === "pending"
  const headers = ["회사명", "고객번호", "부서", ...(documents
    ? ["업종", isContract ? "계약월" : "청구월", "계약서 상태"]
    : ["사유", ...(section === "hold" ? ["시작일", "종료일"] : ["해지일"]), "구분"])]
  const empty = term || month ? "조건에 맞는 내역이 없습니다."
    : section === "pending" && !industries.length ? "담당 업종이 지정되지 않았습니다."
    : listTitles[section] + " 내역이 없습니다."

  return (
    <section aria-label={listTitles[section]}>
      <div className="flex flex-wrap items-center justify-between gap-3 px-3 py-3 sm:px-5">
        <div className="flex items-baseline gap-2">
          <h3 className="text-base font-bold">{listTitles[section]}</h3>
          <span role="status" className="text-[13px] font-medium tabular-nums text-slate-600">
            {term || month ? filtered.length + " / " : ""}{rows.length}건
          </span>
        </div>
        <label className="flex h-10 w-full items-center gap-2 rounded-md border border-slate-200 px-3 focus-within:border-blue-500 sm:h-9 sm:w-72">
          <Search size={16} aria-hidden className="shrink-0 text-slate-500" />
          <input type="search" value={query} onChange={e => { setQuery(e.target.value); setLimit(40) }}
            aria-label="회사명, 부서, 고객번호 검색" placeholder="회사명, 부서, 고객번호 검색" className="min-w-0 flex-1 bg-transparent text-sm" />
        </label>
      </div>
      {isContract && months.length > 0 && (
        <div className="flex gap-2 overflow-x-auto px-3 pb-3 sm:px-5" role="group" aria-label="계약월별 현황">
          <button type="button" className={secondaryButton + " shrink-0 aria-pressed:border-blue-500 aria-pressed:bg-blue-50 aria-pressed:text-blue-700"}
            aria-pressed={!month} onClick={() => { setMonth(""); setLimit(40) }}>전체</button>
          {months.map(item => (
            <button key={item.month} type="button" aria-pressed={month === item.month}
              onClick={() => { setMonth(month === item.month ? "" : item.month); setLimit(40) }}
              className="shrink-0 rounded-md border border-slate-200 px-3 py-2 text-left text-[13px] tabular-nums hover:bg-slate-50 aria-pressed:border-blue-500 aria-pressed:bg-blue-50">
              <span className="flex justify-between gap-4 font-semibold">{item.month}<span>{item.total}건</span></span>
              <span className="mt-1 flex gap-3 text-xs font-medium">
                <span className="text-emerald-700">회수 {item.recovered}</span>
                <span className="text-amber-700">미회수 {item.pending}</span>
              </span>
            </button>
          ))}
        </div>
      )}
      {section === "pending" && industries.length > 0 && <p className="px-3 pb-3 text-[13px] text-slate-600 sm:px-5">담당 업종 · {industries.join(", ")}</p>}
      {!filtered.length ? <p className="border-t border-slate-100 p-10 text-center text-sm text-slate-500">{empty}</p> : (
        <div className="overflow-x-auto" data-mobile-table-skip="true">
          <table className="work-list block w-full text-left text-sm tabular-nums md:table md:whitespace-nowrap">
            <thead className="sr-only border-y border-slate-200 bg-slate-50 text-[13px] text-slate-600 md:not-sr-only">
              <tr>{headers.map(label => <th scope="col" key={label} className="px-4 py-2.5 font-semibold first:pl-5">{label}</th>)}</tr>
            </thead>
            <tbody className="block md:table-row-group">
              {filtered.slice(0, limit).map(row => {
                const status = (isContract ? row.documentStatus : section === "pending" ? row.status : row.sectionLabel) || ""
                const statusTone = !documents ? terminationBadgeClass(status) : status === "회수"
                  ? "border-emerald-100 bg-emerald-50 text-emerald-700" : "border-amber-100 bg-amber-50 text-amber-700"
                const values = [row.companyName, documents ? row.idCode : row.customerId, row.departmentName, ...(documents
                  ? [row.industryGroup || row.industry, isContract ? row.contractMonth : row.claimMonth]
                  : [row.reason, ...(section === "hold" ? [formatMonthDisplay(row.startDate), formatMonthDisplay(row.endDate)] : [row.terminationDate])])]
                return (
                  <tr key={row.id} className="grid grid-cols-2 gap-x-3 gap-y-2 border-t border-slate-100 px-3 py-3 md:table-row">
                    {values.map((value, index) => (
                      <td key={headers[index]} className={`min-w-0 [overflow-wrap:anywhere] md:table-cell md:px-4 md:py-3 ${index === 0 ? "col-span-2 font-semibold md:pl-5" : index === 1 ? "font-medium text-blue-700" : "text-slate-700"}`}>
                        {index > 0 && <span className="block text-xs font-normal text-slate-500 md:hidden">{headers[index]}</span>}
                        {formatValue(value)}
                      </td>
                    ))}
                    <td className="self-end md:px-4 md:py-3"><span className={`inline-flex rounded border px-2 py-0.5 text-xs font-semibold ${statusTone}`}>{formatValue(status)}</span></td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      {filtered.length > limit && <button type="button" onClick={() => setLimit(value => value + 40)}
        className="w-full border-t border-slate-200 py-3 text-sm font-semibold text-blue-700 hover:bg-blue-50">
        더 보기 ({limit} / {filtered.length})</button>}
    </section>
  )
}

function normalizeTestId(value: string) {
  const match = String(value || "")
    .trim()
    .toUpperCase()
    .match(/^E?(\d{6})$/)
  return match ? `E${match[1]}` : ""
}

function buildRangeTestIds(startId: string, endId: string) {
  const normalizedStart = normalizeTestId(startId)
  const normalizedEnd = normalizeTestId(endId)
  if (!normalizedStart || !normalizedEnd) return []

  const start = Number(normalizedStart.slice(1))
  const end = Number(normalizedEnd.slice(1))
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return []

  return Array.from({ length: end - start + 1 }, (_, index) => `E${String(start + index).padStart(6, "0")}`)
}

export function PersonalDashboard({ currentUser, data, embedded = false, onContractCreated }: Props) {
  const router = useRouter()
  const [profileMessage, setProfileMessage] = useState("")
  const [selectedIndustries, setSelectedIndustries] = useState<string[]>(data.assignedIndustries || [])
  const [selectedAvatar, setSelectedAvatar] = useState<string>(String(currentUser.avatarEmoji || "").trim())
  const [profileDraft, setProfileDraft] = useState<{ avatar: string; industries: string[] } | null>(null)
  const [, startTransition] = useTransition()
  const [isProfileSaving, setIsProfileSaving] = useState(false)
  const [isTestIdSaving, setIsTestIdSaving] = useState(false)
  const [isTestIdDirty, setIsTestIdDirty] = useState(false)
  const [testIdSaveStatus, setTestIdSaveStatus] = useState<{ phase: SavePhase; message: string }>({
    phase: "idle",
    message: "",
  })
  const [section, setSection] = useState<MyPageSection>("testIds")
  const [testIdEntries, setTestIdEntries] = useState<UserTestIdEntry[]>(currentUser.testIdEntries || [])
  const [testIdMode, setTestIdMode] = useState<"single" | "bulk">("single")
  const [singleTestId, setSingleTestId] = useState("")
  const [bulkStartId, setBulkStartId] = useState("")
  const [bulkEndId, setBulkEndId] = useState("")
  const [bulkCompanyName, setBulkCompanyName] = useState("")
  const [testIdMessage, setTestIdMessage] = useState("")
  const [convertingTestId, setConvertingTestId] = useState<string | null>(null)
  const [isLogoutPending, setIsLogoutPending] = useState(false)
  const incomingTestIdSignature = useMemo(
    () =>
      (currentUser.testIdEntries || [])
        .map((entry) =>
          [
            entry.id,
            entry.testId,
            entry.companyName,
            entry.departmentName,
            entry.assigneeName,
            entry.contact,
            entry.note,
            entry.updatedAt,
          ].join("\u001f"),
        )
        .join("\u001e"),
    [currentUser.testIdEntries],
  )

  // A completed save must not reapply the older list supplied at page load.
  const lastIncoming = useRef({ userId: currentUser.id, signature: incomingTestIdSignature })
  useEffect(() => {
    const previous = lastIncoming.current
    if (previous.userId === currentUser.id && previous.signature === incomingTestIdSignature) return
    lastIncoming.current = { userId: currentUser.id, signature: incomingTestIdSignature }
    if (previous.userId !== currentUser.id || (!isTestIdDirty && !isTestIdSaving)) {
      setTestIdEntries(currentUser.testIdEntries || [])
    }
  }, [currentUser.id, incomingTestIdSignature, isTestIdDirty, isTestIdSaving, currentUser.testIdEntries])

  useEffect(() => {
    if (isTestIdDirty || isTestIdSaving) return
    let pending: AbortController | undefined
    const refresh = async () => {
      if (document.visibilityState === "hidden") return
      pending?.abort()
      const controller = new AbortController()
      pending = controller
      try {
        const response = await fetch("/api/auth/session", { cache: "no-store", signal: controller.signal })
        if (!response.ok) return
        const payload = await response.json()
        if (!controller.signal.aborted && payload?.authenticated && payload.user?.id === currentUser.id &&
          Array.isArray(payload.user.testIdEntries)) {
          setTestIdEntries(payload.user.testIdEntries)
        }
      } catch {
        // A failed background refresh must leave the current list intact.
      }
    }
    if (testIdSaveStatus.phase === "idle") void refresh()
    window.addEventListener("focus", refresh)
    document.addEventListener("visibilitychange", refresh)
    return () => {
      pending?.abort()
      window.removeEventListener("focus", refresh)
      document.removeEventListener("visibilitychange", refresh)
    }
  }, [currentUser.id, isTestIdDirty, isTestIdSaving, testIdSaveStatus.phase])

  const pendingDocuments = useMemo(() => {
    return (data.pendingDocumentSource || []).filter((row) => {
      const industry = String(row?.industryGroup || row?.industry || "").trim()
      const status = String(row?.status || "").trim()
      return selectedIndustries.includes(industry) && status !== "회수"
    })
  }, [data.pendingDocumentSource, selectedIndustries])

  const selectedIndustryLabels = useMemo(
    () => selectedIndustries.slice().sort((a, b) => a.localeCompare(b, "ko")),
    [selectedIndustries],
  )
  const testIdSaveToneClass = {
    idle: "", dirty: "text-amber-700", error: "text-rose-700", saving: "text-blue-700", success: "text-emerald-700",
  }[testIdSaveStatus.phase]
  const testIdSaveButtonLabel =
    testIdSaveStatus.phase === "saving"
      ? "저장 중..."
      : testIdSaveStatus.phase === "success"
        ? "저장 완료"
        : testIdSaveStatus.phase === "error"
          ? "다시 저장"
          : "목록 저장"

  const saveProfile = async () => {
    if (isProfileSaving || !profileDraft) return
    setProfileMessage("")
    setIsProfileSaving(true)
    try {
      const { response, payload } = await fetchProfileUpdate({
        assignedIndustries: profileDraft.industries,
        avatarEmoji: profileDraft.avatar || null,
      })
      if (!response.ok || !payload?.ok) {
        setProfileMessage(payload?.error || "프로필 저장에 실패했습니다.")
        return
      }
      setSelectedIndustries(Array.isArray(payload?.assignedIndustries) ? payload.assignedIndustries : profileDraft.industries)
      setSelectedAvatar(String(payload?.avatarEmoji || "").trim())
      setProfileDraft(null)
      setProfileMessage("프로필을 저장했습니다.")
      startTransition(() => router.refresh())
    } catch (error) {
      const aborted = error instanceof DOMException && error.name === "AbortError"
      setProfileMessage(aborted ? "저장 요청이 지연되어 중단했습니다. 잠시 후 다시 눌러주세요." : "프로필 저장 중 오류가 발생했습니다.")
    } finally {
      setIsProfileSaving(false)
    }
  }

  const logout = async () => {
    if (isLogoutPending) return
    setIsLogoutPending(true)
    try {
      await fetch("/api/auth/logout", { method: "POST" }).catch(() => null)
    } finally {
      window.location.replace("/")
    }
  }

  const addTestIds = (ids: string[], defaultCompanyName = "") => {
    const normalizedIds = ids.map(normalizeTestId).filter(Boolean)
    const companyName = defaultCompanyName.trim()
    if (!normalizedIds.length) {
      setTestIdMessage("시험아이디 형식을 확인해주세요. 예: E260403")
      setTestIdSaveStatus({ phase: "error", message: "입력 형식을 확인해주세요" })
      return
    }
    setIsTestIdDirty(true)
    setTestIdSaveStatus({ phase: "dirty", message: "저장 전 변경 있음" })
    setTestIdEntries((prev) => {
      const existingMap = new Map(prev.map((entry) => [entry.testId, entry]))
      const now = new Date().toISOString()
      normalizedIds.forEach((testId) => {
        const existing = existingMap.get(testId)
        if (existing) {
          if (companyName) {
            existingMap.set(testId, {
              ...existing,
              companyName,
              updatedAt: now,
            })
          }
        } else {
          existingMap.set(testId, {
            id: `test-id-${testId}-${Math.random().toString(36).slice(2, 8)}`,
            testId,
            companyName,
            departmentName: "",
            assigneeName: "",
            contact: "",
            note: "",
            createdAt: now,
            updatedAt: now,
          })
        }
      })
      return [...existingMap.values()].sort((a, b) => a.testId.localeCompare(b.testId, "ko"))
    })
    setSingleTestId("")
    setBulkStartId("")
    setBulkEndId("")
    setBulkCompanyName("")
    setTestIdMessage(companyName ? `${normalizedIds.length}건의 시험아이디에 ${companyName}을(를) 일괄 적용했습니다.` : `${normalizedIds.length}건의 시험아이디를 목록에 추가했습니다.`)
  }

  const updateTestIdEntry = (entryId: string, field: keyof UserTestIdEntry, value: string) => {
    setIsTestIdDirty(true)
    setTestIdMessage("")
    setTestIdSaveStatus({ phase: "dirty", message: "저장 전 변경 있음" })
    setTestIdEntries((prev) =>
      prev.map((entry) =>
        entry.id === entryId
          ? {
              ...entry,
              [field]: value,
              updatedAt: new Date().toISOString(),
            }
          : entry,
      ),
    )
  }

  const removeTestIdEntry = (entryId: string) => {
    setIsTestIdDirty(true)
    setTestIdMessage("")
    setTestIdSaveStatus({ phase: "dirty", message: "저장 전 변경 있음" })
    setTestIdEntries((prev) => prev.filter((entry) => entry.id !== entryId))
  }

  const saveTestIdEntries = async () => {
    if (isTestIdSaving) return
    const hadTestIdsOnLoad = (currentUser.testIdEntries || []).length > 0
    let confirmClearTestIds = false
    if (hadTestIdsOnLoad && testIdEntries.length === 0) {
      confirmClearTestIds = window.confirm("등록된 시험아이디가 모두 삭제된 상태입니다. 전체 삭제로 저장할까요?")
      if (!confirmClearTestIds) return
    }
    setTestIdMessage("")
    setIsTestIdSaving(true)
    setTestIdSaveStatus({ phase: "saving", message: "시험아이디 저장 중..." })
    try {
      const { response, payload } = await fetchTestIdUpdate({ testIdEntries, confirmClearTestIds })
      if (!response.ok || !payload?.ok) {
        const errorMessage = payload?.error || "시험아이디 저장에 실패했습니다."
        setTestIdMessage(errorMessage)
        setTestIdSaveStatus({ phase: "error", message: errorMessage })
        return
      }
      setTestIdEntries(Array.isArray(payload?.testIdEntries) ? payload.testIdEntries : testIdEntries)
      setIsTestIdDirty(false)
      const savedCount = Number(payload?.savedCount ?? testIdEntries.length)
      const successMessage = `${formatSaveTime()} 저장 완료 · ${Number.isFinite(savedCount) ? savedCount : testIdEntries.length}건`
      setTestIdMessage("시험아이디 관리 항목이 저장되었습니다.")
      setTestIdSaveStatus({ phase: "success", message: successMessage })
    } catch (error) {
      const aborted = error instanceof DOMException && error.name === "AbortError"
      const errorMessage = aborted ? "저장 요청이 지연되어 중단했습니다. 잠시 후 다시 눌러주세요." : "시험아이디 저장 중 오류가 발생했습니다."
      setTestIdMessage(errorMessage)
      setTestIdSaveStatus({ phase: "error", message: errorMessage })
    } finally {
      setIsTestIdSaving(false)
    }
  }

  const registerTestIdAsContract = async (entry: UserTestIdEntry) => {
    if (convertingTestId) return

    const idCode = normalizeTestId(entry.testId)
    const rawCompanyName = String(entry.companyName || "").trim()
    const companyName = rawCompanyName || "미입력"
    if (!idCode) {
      setTestIdMessage("시험아이디 형식을 확인해주세요. 예: E260403")
      setTestIdSaveStatus({ phase: "error", message: "ID 형식 확인 필요" })
      return
    }

    setConvertingTestId(entry.id)
    setTestIdMessage(`${idCode} 신규계약 등록 중...`)
    try {
      const noteParts = [String(entry.note || "").trim(), rawCompanyName ? "" : "회사명 확인 필요", "시험아이디 전환"].filter(Boolean)
      const nextContract = {
        id: `c-test-${idCode}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        registrationDate: normalizeDateDotted(getSeoulTodayKey()),
        companyName,
        departmentName: String(entry.departmentName || "").trim(),
        idCode,
        industry: selectedIndustries[0] || "국내증권",
        contractMonth: "",
        documentStatus: "미회수",
        replacementType: "신규",
        includedInWeekly: false,
        recommender: currentUser.name,
        note: noteParts.join(" / "),
      }

      let payload: any = null
      let lastError: Error | null = null
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          const response = await fetch("/api/dashboard", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ action: "addContract", contract: nextContract }),
          })
          payload = await response.json().catch(() => null)
          if (response.ok && payload?.ok) break
          lastError = new Error(payload?.error || `신규계약 등록 실패 (${response.status})`)
        } catch (error) {
          lastError = error instanceof Error ? error : new Error("신규계약 등록 요청에 실패했습니다.")
        }
        if (attempt === 0) {
          await new Promise((resolve) => window.setTimeout(resolve, 300))
        }
      }

      if (!payload?.ok) {
        throw lastError || new Error("신규계약 등록 저장에 실패했습니다.")
      }

      setTestIdMessage(`${idCode} 신규계약 리스트에 등록했습니다. 부족한 필드는 리스트에서 수정해주세요.`)
      setTestIdSaveStatus({ phase: "success", message: `${formatSaveTime()} 신규계약 등록 완료` })
      if (onContractCreated) {
        onContractCreated({ data: payload?.data, contract: payload?.contract || nextContract })
      } else {
        startTransition(() => router.push("/?view=contracts"))
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "신규계약 등록 저장에 실패했습니다."
      setTestIdMessage(message)
      setTestIdSaveStatus({ phase: "error", message })
    } finally {
      setConvertingTestId(null)
    }
  }

  const sections = [
    { key: "testIds", label: "시험 ID", count: testIdEntries.length, icon: Hash, color: "text-blue-600" },
    { key: "contracts", label: "신규계약", count: data.myContracts.length, icon: FileSignature, color: "text-emerald-600" },
    { key: "pending", label: "미회수", count: pendingDocuments.length, icon: FolderClock, color: "text-amber-700" },
    { key: "termination", label: "해지", count: data.myTerminationRows.length, icon: OctagonAlert, color: "text-rose-600" },
    { key: "hold", label: "청구보류", count: data.myHoldRows.length, icon: CirclePause, color: "text-slate-600" },
  ] as const
  const rowsBySection = { contracts: data.myContracts, pending: pendingDocuments, termination: data.myTerminationRows, hold: data.myHoldRows }

  return (
    <div className={embedded ? "min-w-0" : "mx-auto min-h-screen max-w-[1440px] px-3 py-4 sm:px-6"}>
      {!embedded && (
        <div className="mb-3 flex items-center justify-between gap-2">
          <button type="button" className={secondaryButton} onClick={() => router.push("/")}><ArrowLeft size={16}/>대시보드로</button>
          <button type="button" className={secondaryButton} onClick={logout} disabled={isLogoutPending}>
            <LogOut size={16}/>{isLogoutPending ? "로그아웃 중..." : "로그아웃"}
          </button>
        </div>
      )}
      <div className="overflow-hidden rounded-lg border border-slate-200 bg-white text-slate-900">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-slate-200 bg-white px-3 py-3 sm:px-5 sm:py-4">
          <span className={`grid size-11 shrink-0 place-items-center rounded-full border text-xl font-semibold ${currentUser.color.border} ${currentUser.color.bg} ${currentUser.color.text}`}>
            {selectedAvatar || currentUser.name.slice(0, 1)}
          </span>
          <div className="min-w-0 flex-1 sm:flex-none">
            <div className="flex flex-wrap items-baseline gap-x-2">
              <strong className="text-lg font-bold text-slate-900">{currentUser.name}</strong>
              <span className="text-sm text-slate-600">{currentUser.role}</span>
            </div>
            <p className="text-[13px] text-slate-600">{currentUser.teamName}</p>
          </div>
          <div className="order-last flex w-full min-w-0 items-baseline gap-2 text-[13px] sm:order-none sm:mr-auto sm:w-auto sm:flex-1 sm:border-l sm:border-slate-200 sm:pl-5">
            <span className="shrink-0 text-slate-500">담당 업종</span>
            <span className="break-keep font-semibold text-slate-800">{selectedIndustryLabels.join(" · ") || "미지정"}</span>
          </div>
          <Dialog open={!!profileDraft} onOpenChange={open => {
            if (isProfileSaving) return
            setProfileMessage("")
            setProfileDraft(open ? { avatar: selectedAvatar, industries: selectedIndustries } : null)
          }}>
            <DialogTrigger asChild>
              <button type="button" className={secondaryButton}><Settings2 size={16} aria-hidden/>프로필 설정</button>
            </DialogTrigger>
            {profileDraft && <DialogContent className="flex max-h-[90dvh] flex-col gap-0 overflow-hidden bg-white p-0 [--radius:0.5rem] sm:max-w-md" showCloseButton={!isProfileSaving}>
              <div className="border-b border-slate-200 px-5 py-4">
                <DialogTitle>프로필 설정</DialogTitle>
                <DialogDescription className="mt-1.5">{currentUser.name} · {currentUser.teamName}</DialogDescription>
              </div>
              <fieldset className="min-h-0 overflow-y-auto p-5" disabled={isProfileSaving}>
                <div className="mb-2 flex items-center justify-between text-sm font-semibold">아바타
                  <button type="button" onClick={() => setProfileDraft({ ...profileDraft, avatar: "" })}
                    className="text-[13px] text-blue-700">{profileDraft.avatar ? "기본값으로" : "기본값 선택됨"}</button>
                </div>
                <div className="grid grid-cols-6 gap-1">
                  {avatarOptions.map(avatar => <button key={avatar} type="button" aria-label={`아바타 ${avatar}`} aria-pressed={profileDraft.avatar === avatar}
                    onClick={() => setProfileDraft({ ...profileDraft, avatar: profileDraft.avatar === avatar ? "" : avatar })}
                    className="min-h-10 rounded-md border border-transparent text-xl hover:bg-slate-50 aria-pressed:border-blue-500 aria-pressed:bg-blue-50">
                    {avatar}
                  </button>)}
                </div>
                <div className="mb-2 mt-5 flex items-baseline justify-between text-sm font-semibold">담당 업종
                  <span className="text-xs font-normal text-slate-600">미회수 계약서 기준 · {profileDraft.industries.length}개 선택</span>
                </div>
                <div className="grid grid-cols-2 gap-x-2">
                  {[...new Set([...data.industryOptions, ...selectedIndustries])].map(industry => (
                    <label key={industry} className="flex min-h-10 cursor-pointer items-center gap-2 rounded-md px-2 text-sm hover:bg-slate-50">
                      <input type="checkbox" className="size-4 accent-blue-600" checked={profileDraft.industries.includes(industry)}
                        onChange={e => setProfileDraft({ ...profileDraft, industries: e.target.checked
                          ? [...profileDraft.industries, industry] : profileDraft.industries.filter(item => item !== industry) })}/>
                      {industry}
                    </label>
                  ))}
                </div>
              </fieldset>
              {profileMessage && <p role="alert" className="px-5 pb-3 text-sm text-rose-700">{profileMessage}</p>}
              <div className="flex justify-end gap-2 border-t border-slate-200 px-5 py-3">
                <button type="button" className={secondaryButton} disabled={isProfileSaving} onClick={() => { setProfileDraft(null); setProfileMessage("") }}>취소</button>
                <button type="button" className={primaryButton} onClick={saveProfile} disabled={isProfileSaving}>
                  <Save size={16} aria-hidden/>{isProfileSaving ? "저장 중..." : "프로필 저장"}
                </button>
              </div>
            </DialogContent>}
          </Dialog>
        </div>
        {!profileDraft && profileMessage && <p role="status" className="px-4 py-2 text-sm text-emerald-700">{profileMessage}</p>}
        <div role="group" aria-label="내 업무 현황" className="grid grid-cols-5 divide-x divide-slate-100 border-b border-slate-200 bg-white">
          {sections.map(({ key, label, count, icon: Icon, color }) => (
            <button key={key} type="button" aria-pressed={section === key} onClick={() => setSection(key)}
              className="flex min-w-0 flex-col items-center justify-center gap-1 border-b-2 border-b-transparent px-0.5 py-3 text-slate-600 transition-colors hover:bg-slate-50 aria-pressed:border-b-blue-600 aria-pressed:bg-blue-50 aria-pressed:text-blue-700 sm:gap-1.5 sm:py-4 lg:flex-row lg:gap-3">
              <span className="flex items-center gap-1.5 whitespace-nowrap text-xs font-semibold sm:text-sm">
                <Icon size={17} className={`hidden sm:block ${color}`} aria-hidden />{label}
                {key === "testIds" && isTestIdDirty && <span className="size-1.5 rounded-full bg-amber-500" title="저장 전 변경 있음" />}
              </span>
              <span className="text-lg font-bold leading-6 tabular-nums sm:text-xl">{count.toLocaleString("ko-KR")}<span className="sr-only">건</span></span>
            </button>
          ))}
        </div>
        {section !== "testIds" ? (
          <PersonalRecords key={section} section={section} rows={rowsBySection[section]} months={data.myContractMonthlySummary} industries={selectedIndustryLabels}/>
        ) : (
          <section aria-label="시험 ID 관리">
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-3 sm:px-5">
              <h3 className="text-base font-bold">시험 ID 관리</h3>
              {testIdSaveStatus.message && <span role="status" className={`order-last w-full text-[13px] font-medium sm:order-none sm:ml-auto sm:w-auto ${testIdSaveToneClass}`}>
                {testIdSaveStatus.message}
              </span>}
              <button type="button" onClick={saveTestIdEntries} disabled={isTestIdSaving}
                className={primaryButton}><Save size={16} aria-hidden/>{testIdSaveButtonLabel}</button>
            </div>
            <fieldset disabled={isTestIdSaving} className="min-w-0">
              <div className="flex flex-wrap items-center gap-2 px-3 pb-3 sm:px-5">
                <div role="group" aria-label="등록 방식" className="work-switch w-full text-[13px] font-semibold text-slate-600 sm:w-auto">
                  <button type="button" className="flex-1 whitespace-nowrap" onClick={() => setTestIdMode("single")} aria-pressed={testIdMode === "single"}>개별 등록</button>
                  <button type="button" className="flex-1 whitespace-nowrap" onClick={() => setTestIdMode("bulk")} aria-pressed={testIdMode === "bulk"}>일괄 등록</button>
                </div>
                {testIdMode === "single" ? (
                  <input className={fieldClass + " flex-1 sm:max-w-60"} aria-label="시험 ID" placeholder="시험 ID (예: E260403)"
                    value={singleTestId} onChange={e => setSingleTestId(e.target.value)} />
                ) : (
                  <>
                    <div className="flex w-full items-center gap-2 sm:w-64">
                      <input aria-label="시작 ID" className={fieldClass} value={bulkStartId} placeholder="시작 ID" onChange={e => setBulkStartId(e.target.value)} />
                      <span aria-hidden className="text-slate-500">~</span>
                      <input aria-label="끝 ID" className={fieldClass} value={bulkEndId} placeholder="끝 ID" onChange={e => setBulkEndId(e.target.value)} />
                    </div>
                    <input aria-label="일괄 회사명" className={fieldClass + " min-w-32 flex-1 sm:max-w-56"} value={bulkCompanyName}
                      onChange={e => setBulkCompanyName(e.target.value)} placeholder="회사명 (선택)" />
                  </>
                )}
                <button type="button" className={secondaryButton}
                  onClick={() => testIdMode === "single" ? addTestIds([singleTestId]) : addTestIds(buildRangeTestIds(bulkStartId, bulkEndId), bulkCompanyName)}>
                  <Plus size={16} aria-hidden/>목록 추가
                </button>
              </div>
              {testIdMessage && testIdMessage !== testIdSaveStatus.message && testIdSaveStatus.phase !== "success" && (
                <p role="status" className="px-3 pb-3 text-[13px] text-slate-600 sm:px-5">{testIdMessage}</p>
              )}
              {!testIdEntries.length ? (
                <div className="flex min-h-40 flex-col items-center justify-center gap-2 border-t border-slate-100 text-sm text-slate-500">
                  <Hash size={22} aria-hidden/>등록된 시험 ID가 없습니다.
                </div>
              ) : (
                <div data-mobile-table-skip="true" className="overflow-x-auto">
                  <table className="work-list block w-full text-left text-[13px] md:table md:min-w-[910px]">
                    <thead className="sr-only border-y border-slate-200 bg-slate-50 text-slate-600 md:not-sr-only">
                      <tr>
                        <th scope="col" className="whitespace-nowrap py-2.5 pl-5 pr-2 font-semibold">시험 ID</th>
                        {testFields.map(([key, label]) => <th key={key} scope="col" className="px-3 py-2.5 font-semibold">{label}</th>)}
                        <th scope="col" className="py-2.5 pl-2 pr-5 text-center font-semibold">작업</th>
                      </tr>
                    </thead>
                    <tbody className="block md:table-row-group">
                      {testIdEntries.map(entry => (
                        <tr key={entry.id} className="grid grid-cols-2 items-center gap-2 border-t border-slate-100 px-3 py-3 md:table-row">
                          <th scope="row" className="whitespace-nowrap font-semibold tabular-nums text-blue-700 md:py-3 md:pl-5 md:pr-2">{entry.testId}</th>
                          {testFields.map(([key, label]) => (
                            <td key={key} className={`min-w-0 md:px-1 md:py-2 ${key === "note" ? "col-span-2 md:w-1/5" : key === "assigneeName" ? "md:w-[11%]" : ""}`}>
                              <label className="block">
                                <span className="mb-1 block text-xs font-medium text-slate-500 md:hidden">{label}</span>
                                <input aria-label={entry.testId + " " + label} placeholder={label} value={entry[key]}
                                  onChange={e => updateTestIdEntry(entry.id, key, e.target.value)}
                                  className="h-10 w-full min-w-0 rounded-md border border-slate-200 bg-white px-2 text-sm placeholder:text-slate-400 hover:border-slate-300 focus:border-blue-500 md:h-9 md:border-transparent md:bg-transparent md:focus:bg-white"/>
                              </label>
                            </td>
                          ))}
                          <td className="col-start-2 row-start-1 md:w-px md:pl-2 md:pr-4">
                            <div className="flex items-center justify-end gap-1 whitespace-nowrap">
                              <button type="button" title="신규계약 리스트에 등록" disabled={Boolean(convertingTestId)}
                                onClick={() => registerTestIdAsContract(entry)}
                                className="inline-flex min-h-10 items-center gap-1 rounded-md px-1.5 font-semibold text-blue-700 hover:bg-blue-50 disabled:opacity-50 md:min-h-9">
                                <FileSignature size={15} aria-hidden/>{convertingTestId === entry.id ? "등록 중" : "계약 등록"}
                              </button>
                              <button type="button" aria-label={entry.testId + " 삭제"} title="목록에서 삭제" onClick={() => removeTestIdEntry(entry.id)}
                                className="grid size-10 place-items-center rounded-md text-slate-500 hover:bg-rose-50 hover:text-rose-700 md:size-9">
                                <Trash2 size={16} aria-hidden/>
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </fieldset>
          </section>
        )}
      </div>
    </div>
  )
}
