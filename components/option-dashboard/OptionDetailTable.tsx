import React from "react"
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronDown, Search, Trash2, X } from "lucide-react"
import { optionRemovalReasons, type OptionRemovalReason } from "../../lib/termination-reasons"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { OptionBadges } from "./OptionBadges"
import { parseSignageBilling } from "./signage-billing"
import { OptionRecord, OptionCategory } from "../../hooks/use-option-dashboard-data"

type Props = {
  records: OptionRecord[]
  categories: OptionCategory[]
  search: string
  selectedCategoryCode: string
  idKind: "contract" | "trial" | "free"
  onSearchChange: (value: string) => void
  onSaveRecord: (record: OptionRecord) => Promise<void>
  onDeleteRecord: (recordId: string, reason: OptionRemovalReason) => Promise<void>
}

const entryGridClass = "grid grid-cols-1 gap-2.5 @[19rem]:grid-cols-2 @lg:grid-cols-3 @[58rem]:grid-cols-6 [&>div]:min-w-0"
const thClass =
  "border-b border-slate-200 bg-slate-50 px-2 py-2 text-[13px] font-semibold text-slate-600 whitespace-nowrap"
const tdClass = "border-t border-slate-200 px-2 py-2 align-middle text-[13px] tabular-nums text-slate-800"
const inputClass = "h-9 w-full rounded-md border border-slate-200/80 bg-white/90 px-2 text-[13px]"
const labelClass = "mb-1 text-[12px] font-semibold text-slate-600"

function getTodayKoreaDate() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date())
  const get = (type: string) => parts.find((part) => part.type === type)?.value || ""
  return `${get("year")}-${get("month")}-${get("day")}`
}

function padDatePart(value: number) {
  return String(value).padStart(2, "0")
}

function parseDateParts(value: unknown) {
  const text = String(value ?? "").trim()
  if (!text) return null
  const fullYear = text.match(/^(\d{4})[-./년\s]+(\d{1,2})[-./월\s]+(\d{1,2})/)
  if (fullYear) {
    return {
      year: Number(fullYear[1]),
      month: Number(fullYear[2]),
      day: Number(fullYear[3]),
    }
  }
  const shortYear = text.match(/^(\d{2})[-./년\s]+(\d{1,2})[-./월\s]+(\d{1,2})/)
  if (shortYear) {
    return {
      year: 2000 + Number(shortYear[1]),
      month: Number(shortYear[2]),
      day: Number(shortYear[3]),
    }
  }
  return null
}

function normalizeDateInputValue(value: unknown) {
  const parts = parseDateParts(value)
  if (!parts) return ""
  return `${parts.year}-${padDatePart(parts.month)}-${padDatePart(parts.day)}`
}

function formatDisplayDate(value: unknown) {
  return normalizeDateInputValue(value).replace(/-/g, ".")
}

function getDateSortValue(value: unknown) {
  const parts = parseDateParts(value)
  if (!parts) return null
  return parts.year * 10000 + parts.month * 100 + parts.day
}

const optionCollator = new Intl.Collator("ko", { numeric: true, sensitivity: "base" })

function billingMonthKey(text: string) {
  const parts = text.match(/^(\d{4}|\d{2})[-./년\s]+(\d{1,2})(?!\d)/) ?? text.match(/^(\d{4})(\d{2})$/)
  if (!parts || +parts[2] < 1 || +parts[2] > 12) return null
  return (+parts[1] + (parts[1].length === 2 ? 2000 : 0)) * 100 + +parts[2]
}

function hasSignageDetails(row: OptionRecord) {
  return Boolean(String(row.note ?? "").trim() || String(row.billing_month ?? "").trim())
}

function columnAlign(key: string) {
  if (key === "quantity") return "text-right"
  if (key === "company_name" || key === "department" || key === "note" || key === "billing_details") return "text-left"
  return "text-center"
}

function statusClass(value: string) {
  switch (value.replace(/\s/g, "")) {
    case "계약완료":
    case "재계약완료":
    case "사용중":
    case "청구중":
      return "bg-emerald-50 text-emerald-800"
    case "진행중":
    case "중지":
      return "bg-amber-50 text-amber-800"
    default:
      return "bg-slate-100 text-slate-700"
  }
}

type SortKey = keyof OptionRecord | "billing_details"
type ListColumn = { key: SortKey | "row_no"; label: string; flexible?: boolean }

function SignageCharges({ charges }: { charges: ReturnType<typeof parseSignageBilling>["charges"] }) {
  if (!charges.length) return <span className="text-slate-400">-</span>
  return (
    <ul className="w-full max-w-[20rem] divide-y divide-slate-100 text-left text-xs leading-5 text-slate-600 min-[721px]:min-w-36">
      {charges.map(({ before, amount, after }, i) => (
        <li key={i} className="flex flex-wrap items-baseline gap-x-2 py-0.5 [overflow-wrap:anywhere]">
          {before && <span>{before}</span>}
          {amount && <strong className="text-[13px] font-semibold tabular-nums text-slate-900">{amount}</strong>}
          {after && <span>{after}</span>}
        </li>
      ))}
    </ul>
  )
}

export function OptionDetailTable({
  records,
  categories,
  search,
  selectedCategoryCode,
  idKind,
  onSearchChange,
  onSaveRecord,
  onDeleteRecord,
}: Props) {
  type ColumnDef = { key: keyof OptionRecord | "row_no"; label: string; flexible?: boolean }

  const [sort, setSort] = React.useState<{ category: string; key: SortKey; dir: "asc" | "desc" } | null>(null)
  const [editingId, setEditingId] = React.useState<string | null>(null)
  const [draft, setDraft] = React.useState<OptionRecord | null>(null)
  const [newRecord, setNewRecord] = React.useState<OptionRecord | null>(null)
  const [expandedNoteIds, setExpandedNoteIds] = React.useState<Set<string>>(new Set())
  const [createStatus, setCreateStatus] = React.useState<"idle" | "saving" | "success">("idle")
  const [createMessage, setCreateMessage] = React.useState<{ type: "success" | "error"; text: string } | null>(null)
  const [savingEditId, setSavingEditId] = React.useState<string | null>(null)
  const [deletingId, setDeletingId] = React.useState<string | null>(null)
  const [deleteTarget, setDeleteTarget] = React.useState<OptionRecord | null>(null)
  const [deleteReason, setDeleteReason] = React.useState<OptionRemovalReason | "">("")
  const [deleteError, setDeleteError] = React.useState("")
  const idKindLabel = idKind === "trial" ? "시험 ID" : idKind === "free" ? "무료 ID" : "계약 ID"

  const industryOptions = React.useMemo(
    () => [
      "국내증권",
      "국내은행",
      "외국계",
      "자산운용",
      "보험사",
      "일반기업",
      "공사/정부",
      "연기금",
      "기타금융",
    ],
    [],
  )

  const normalizeIndustry = React.useCallback(
    (value: unknown) => {
      const text = String(value ?? "").trim()
      if (!text) return ""
      if (text.includes("국내증권") || text.includes("증권")) return "국내증권"
      if (text.includes("외국계")) return "외국계"
      if (text.includes("국내은행") || (text.includes("은행") && !text.includes("외국계"))) return "국내은행"
      if (text.includes("자산운용")) return "자산운용"
      if (text.includes("보험")) return "보험사"
      if (text.includes("일반기업")) return "일반기업"
      if (text.includes("연기금")) return "연기금"
      if (text.includes("공제회")) return "연기금"
      if (text.includes("공사") || text.includes("정부") || text.includes("공공기관")) return "공사/정부"
      if (text.includes("중개") || text.includes("평가")) return "기타금융"
      if (text.includes("기타금융")) return "기타금융"
      return "기타금융"
    },
    [],
  )

  const categoryOptions = React.useMemo(
    () =>
      categories.map((cat) => ({
        value: cat.category_code,
        label: cat.category_name_ko,
      })),
    [categories],
  )

  const isBondView = selectedCategoryCode === "BOND"
  const isSignageView = selectedCategoryCode === "SIGNAGE"
  const searchLabel = isSignageView ? "회사명, ID, 부서, 청구월, 금액, 비고 검색" : "회사명, 사용자 ID, 부서 검색"
  const isSingleIdView = selectedCategoryCode === "SOFR" || selectedCategoryCode === "M365"
  const [limit, setLimit] = React.useState(60)
  const query = React.useDeferredValue(search.trim().toLowerCase())
  React.useEffect(() => setLimit(60), [selectedCategoryCode, idKind, query])
  const isStockView = selectedCategoryCode === "STOCK"
  const actionColumnClass = "sticky right-0 w-px whitespace-nowrap border-l border-slate-200"
  const actionButtonClass =
    "inline-flex h-8 min-w-[32px] items-center justify-center whitespace-nowrap rounded-md border px-1.5 text-[12px] font-semibold leading-none transition disabled:cursor-not-allowed disabled:opacity-50"
  const todayKoreaDate = React.useMemo(() => getTodayKoreaDate(), [])

  React.useEffect(() => {
    if (!newRecord && categoryOptions.length) {
      const fallback = categoryOptions[0]
      setNewRecord({
        record_id: `record-${Date.now()}`,
        id_kind: idKind,
        category_code: fallback?.value || "",
        category_name_ko: fallback?.label || "",
        sub_type: "",
        industry: "",
        company_name: "",
        user_id: "",
        department: "",
        requester_name: "",
        contact: "",
        request_date: todayKoreaDate,
        real_apply: "",
        billing_month: "",
        status: "",
        agreement: "",
        customer_type: "",
        tr_cd: "",
        dedicated: "",
        quantity: "",
        recommender: "",
        receiver: "",
        apply_count: "",
        apply_ids: "",
        amount: "",
        note: "",
        is_active: 1,
      })
    }
  }, [categoryOptions, idKind, newRecord, todayKoreaDate])

  React.useEffect(() => {
    if (!newRecord) return
    if (selectedCategoryCode && selectedCategoryCode !== "all") {
      const found = categoryOptions.find((option) => option.value === selectedCategoryCode)
      if (found && (newRecord.category_code !== found.value || newRecord.id_kind !== idKind)) {
        setNewRecord({ ...newRecord, id_kind: idKind, category_code: found.value, category_name_ko: found.label })
      } else if (newRecord.id_kind !== idKind) {
        setNewRecord({ ...newRecord, id_kind: idKind })
      }
    }
  }, [selectedCategoryCode, categoryOptions, idKind, newRecord])

  // Let names, departments and notes share the remaining width after compact fields.
  const columns = React.useMemo(() => {
    const columns: ColumnDef[] = [
      { key: "row_no", label: "NO" },
      { key: "request_date", label: "등록일" },
      { key: "sub_type", label: "업종" },
    ]
    if (isBondView) {
      columns.push({ key: "user_id", label: "아이디" }, { key: "company_name", label: "기관", flexible: true })
    } else {
      columns.push({ key: "company_name", label: "회사명", flexible: true }, { key: "user_id", label: "사용자ID" })
    }
    columns.push({ key: "department", label: "부서", flexible: true }, { key: "billing_month", label: "청구월" })
    if (isBondView) {
      columns.push(
        { key: "dedicated", label: "전용여부" },
        { key: "quantity", label: "수량" },
        { key: "recommender", label: "권유자" },
      )
    } else if (!isSingleIdView) {
      columns.push({ key: "status", label: "상태" })
    }
    columns.push({ key: "note", label: isStockView ? "상품명" : "비고", flexible: true })
    return columns
  }, [isBondView, isSingleIdView, isStockView])

  const billing = React.useMemo(() => {
    const lookup = new Map<OptionRecord, ReturnType<typeof parseSignageBilling>>()
    if (isSignageView) records.forEach(row => lookup.set(row, parseSignageBilling(row.billing_month)))
    return lookup
  }, [records, isSignageView])

  const listColumns = React.useMemo<ListColumn[]>(() => {
    if (!isSignageView) return columns
    const visible: ListColumn[] = columns.filter(({ key }) => {
      if (key === "request_date" || key === "sub_type") {
        return records.some(row => String(row[key] ?? "").trim())
      }
      return true
    })
    visible.splice(visible.findIndex(column => column.key === "billing_month") + 1, 0,
      { key: "billing_details", label: "금액·조건", flexible: true })
    return visible
  }, [columns, isSignageView, records])

  const currentSort = sort?.category === selectedCategoryCode && listColumns.some(col => col.key === sort.key) ? sort : null
  const sortKey = currentSort?.key ?? (isSignageView ? "company_name" : null)
  const sortDir = currentSort?.dir ?? "asc"

  const orderedRecords = React.useMemo(() => {
    if (!sortKey) return records
    const list = [...records]
    const direction = sortDir === "asc" ? 1 : -1
    list.sort((a, b) => {
      if (sortKey === "billing_details" || (isSignageView && sortKey === "billing_month")) {
        const key = sortKey === "billing_details" ? "firstPrice" : "monthKey"
        const left = billing.get(a)?.[key] ?? null
        const right = billing.get(b)?.[key] ?? null
        if (left === right) return optionCollator.compare(a.company_name || "", b.company_name || "")
        if (left === null || right === null) return left === null ? 1 : -1
        return direction * (left - right)
      }
      const left = String(a[sortKey] ?? "").trim()
      const right = String(b[sortKey] ?? "").trim()
      if (!left || !right) return Number(!left) - Number(!right)
      if (sortKey === "request_date" || sortKey === "billing_month") {
        const key = sortKey === "request_date" ? getDateSortValue : billingMonthKey
        const leftDate = key(left)
        const rightDate = key(right)
        if (leftDate !== null && rightDate !== null) return direction * (leftDate - rightDate)
        if (leftDate !== rightDate) return leftDate === null ? 1 : -1
      }
      if (sortKey === "quantity") {
        const diff = Number(left.replace(/,/g, "")) - Number(right.replace(/,/g, ""))
        if (Number.isFinite(diff)) return direction * diff
      }
      return direction * optionCollator.compare(left, right)
    })
    return list
  }, [records, sortKey, sortDir, isSignageView, billing])

  const normalizeUserId = React.useCallback((value: unknown) => {
    const match = String(value ?? "").match(/E\d{6}/i)
    return (match ? match[0] : String(value ?? "").trim()).toUpperCase()
  }, [])

  const sortedRecords = React.useMemo(() => !query ? orderedRecords : orderedRecords.filter(row =>
    `${row.company_name || ""} ${row.user_id || ""} ${row.department || ""}`.toLowerCase().includes(query)
    || (isSignageView && [row.billing_month, billing.get(row)?.monthLabel, row.note].some(value =>
      String(value ?? "").toLowerCase().replaceAll(",", "").includes(query.replaceAll(",", ""))))
  ), [orderedRecords, query, isSignageView, billing])

  // Search must not hide duplicates when validating a new or edited ID.
  const userIndex = React.useMemo(() => {
    const index = new Map<string, OptionRecord[]>()
    if (isStockView) return index
    for (const record of records) {
      const userId = normalizeUserId(record.user_id)
      if (!userId) continue
      const matches = index.get(userId)
      if (matches) matches.push(record)
      else index.set(userId, [record])
    }
    return index
  }, [isStockView, normalizeUserId, records])

  const duplicateTrackedUserIds = React.useMemo(() =>
    new Set(Array.from(userIndex).filter(([, matches]) => matches.length > 1).map(([id]) => id)),
    [userIndex],
  )
  const hasExistingUserId = React.useCallback(
    (userId: unknown, exceptRecordId?: string) =>
      userIndex.get(normalizeUserId(userId))?.some(record => !exceptRecordId || record.record_id !== exceptRecordId) ?? false,
    [normalizeUserId, userIndex],
  )

  const hasDuplicateUserId = React.useCallback(
    (userId: unknown, exceptRecordId?: string) => {
      if (!isSingleIdView) return false
      return hasExistingUserId(userId, exceptRecordId)
    },
    [hasExistingUserId, isSingleIdView],
  )

  const newRecordDuplicateUserId =
    newRecord && !isStockView && hasExistingUserId(newRecord.user_id) ? normalizeUserId(newRecord.user_id) : ""
  const draftDuplicateUserId =
    draft && !isStockView && hasExistingUserId(draft.user_id, draft.record_id) ? normalizeUserId(draft.user_id) : ""
  const duplicateInputClass =
    "border-rose-300 bg-rose-50 text-rose-700 ring-1 ring-inset ring-rose-200 placeholder:text-rose-300"

  const getRecordRowKey = React.useCallback((record: OptionRecord, index: number) => {
    return record.record_id || `${record.category_code}-${record.user_id}-${record.company_name}-${index}`
  }, [])

  const visibleSignageNoteIds = React.useMemo(() => {
    if (!isSignageView) return []
    return sortedRecords.flatMap((row, index) => hasSignageDetails(row) ? [getRecordRowKey(row, index)] : [])
  }, [getRecordRowKey, isSignageView, sortedRecords])

  const allSignageNotesExpanded =
    visibleSignageNoteIds.length > 0 && visibleSignageNoteIds.every((id) => expandedNoteIds.has(id))

  const toggleExpandedNote = React.useCallback((id: string) => {
    setExpandedNoteIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])

  const toggleAllSignageNotes = React.useCallback(() => {
    setExpandedNoteIds((prev) => {
      const next = new Set(prev)
      if (allSignageNotesExpanded) {
        visibleSignageNoteIds.forEach((id) => next.delete(id))
      } else {
        visibleSignageNoteIds.forEach((id) => next.add(id))
      }
      return next
    })
  }, [allSignageNotesExpanded, visibleSignageNoteIds])

  const startEdit = React.useCallback((record: OptionRecord) => {
    setEditingId(record.record_id || null)
    setDraft({ ...record })
  }, [])

  const startCreate = () => {
    const recordId = `record-${Date.now()}`
    setEditingId(recordId)
    setDraft({
      record_id: recordId,
      id_kind: idKind,
      category_code: categoryOptions[0]?.value || "BOND",
      category_name_ko: categoryOptions[0]?.label || "해외채권",
      sub_type: "",
      industry: "",
      company_name: "",
      user_id: "",
      department: "",
      requester_name: "",
      contact: "",
      request_date: todayKoreaDate,
      real_apply: "",
      billing_month: "",
      status: "",
      agreement: "",
      customer_type: "",
      tr_cd: "",
      dedicated: "",
      quantity: "",
      recommender: "",
      receiver: "",
      apply_count: "",
      apply_ids: "",
      amount: "",
      note: "",
      is_active: 1,
    })
  }

  const handleDraftChange = (key: keyof OptionRecord, value: string) => {
    if (!draft) return
    const next = { ...draft, [key]: value }
    if (key === "category_code") {
      const found = categoryOptions.find((option) => option.value === value)
      next.category_name_ko = found?.label || next.category_name_ko
    }
    next.id_kind = next.id_kind || idKind
    setDraft(next)
  }

  const handleNewChange = (key: keyof OptionRecord, value: string) => {
    if (!newRecord) return
    if (createStatus !== "idle") setCreateStatus("idle")
    if (createMessage) setCreateMessage(null)
    const next = { ...newRecord, [key]: value }
    if (key === "category_code") {
      const found = categoryOptions.find((option) => option.value === value)
      next.category_name_ko = found?.label || next.category_name_ko
    }
    next.id_kind = idKind
    setNewRecord(next)
  }

  const handleCreate = async () => {
    if (!newRecord) return
    if (createStatus === "saving") return
    const selectedCategory = categoryOptions.find((option) => option.value === selectedCategoryCode)
    const nextCategoryCode = selectedCategory?.value || newRecord.category_code
    const nextCategoryLabel = selectedCategory?.label || newRecord.category_name_ko
    if (!nextCategoryCode || selectedCategoryCode === "all") {
      setCreateMessage({ type: "error", text: "상단 카드에서 옵션을 먼저 선택해 주세요." })
      return
    }
    if (!String(newRecord.company_name || "").trim() || !String(newRecord.user_id || "").trim()) {
      setCreateMessage({ type: "error", text: "회사명과 사용자ID를 입력해 주세요." })
      return
    }
    if (hasDuplicateUserId(newRecord.user_id)) {
      setCreateMessage({ type: "error", text: `중복된 사용자ID가 존재합니다. (${normalizeUserId(newRecord.user_id)})` })
      return
    }
    setCreateStatus("saving")
    setCreateMessage(null)
    try {
      const recordToSave = {
        ...newRecord,
        id_kind: idKind,
        category_code: nextCategoryCode,
        category_name_ko: nextCategoryLabel,
        is_active: Number(newRecord.is_active ?? 1),
      }
      await onSaveRecord(recordToSave)
      setNewRecord({
        ...recordToSave,
        record_id: `record-${Date.now()}`,
        id_kind: idKind,
        sub_type: "",
        company_name: "",
        user_id: "",
        department: "",
        requester_name: "",
        request_date: todayKoreaDate,
        billing_month: "",
        status: "",
        note: "",
      })
      setCreateStatus("success")
      setCreateMessage({ type: "success", text: "등록&저장 완료" })
      window.setTimeout(() => setCreateStatus("idle"), 1200)
    } catch (error) {
      setCreateStatus("idle")
      setCreateMessage({ type: "error", text: error instanceof Error ? error.message : "옵션 저장에 실패했습니다." })
    }
  }

  const handleSave = async () => {
    if (!draft) return
    if (savingEditId) return
    if (hasDuplicateUserId(draft.user_id, draft.record_id)) {
      window.alert(`중복된 사용자ID가 존재합니다. (${normalizeUserId(draft.user_id)})`)
      return
    }
    const targetId = draft.record_id || ""
    setSavingEditId(targetId || "editing")
    try {
      await onSaveRecord({ ...draft, id_kind: draft.id_kind || idKind })
      setEditingId(null)
      setDraft(null)
    } catch (error) {
      window.alert(error instanceof Error ? error.message : "옵션 저장에 실패했습니다.")
    } finally {
      setSavingEditId(null)
    }
  }

  const requestDelete = React.useCallback((row: OptionRecord) => {
    setDeleteTarget(row)
    setDeleteReason("")
    setDeleteError("")
  }, [])

  const confirmDelete = async () => {
    const recordId = deleteTarget?.record_id
    if (!recordId || !deleteReason || deletingId) return
    setDeleteError("")
    setDeletingId(recordId)
    try {
      await onDeleteRecord(recordId, deleteReason)
      setDeleteTarget(null)
      if (editingId === recordId) {
        setEditingId(null)
        setDraft(null)
      }
    } catch (error) {
      setDeleteError(error instanceof Error ? error.message : "옵션 삭제에 실패했습니다.")
    } finally {
      setDeletingId(null)
    }
  }

  const renderInput = (key: keyof OptionRecord) => {
    if (!draft) return null
    const value = (draft as any)[key] ?? ""
    if (key === "sub_type") {
      const normalized = normalizeIndustry(draft.sub_type)
      return (
        <select
          value={normalized || draft.sub_type || ""}
          onChange={(event) => handleDraftChange("sub_type", event.target.value)}
          className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2 text-[13px]"
        >
          <option value="">업종 선택</option>
          {industryOptions.map((option) => (
            <option key={`industry-${option}`} value={option}>
              {option}
            </option>
          ))}
        </select>
      )
    }
    if (key === "category_code" || key === "category_name_ko") {
      return (
        <select
          value={draft.category_code}
          onChange={(event) => handleDraftChange("category_code", event.target.value)}
          className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2 text-[13px]"
        >
          {categoryOptions.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      )
    }
    if (key === "user_id") {
      return (
        <div className="space-y-1">
          <input
            value={value}
            onChange={(event) => handleDraftChange(key, event.target.value)}
            className={`h-9 w-full rounded-lg border border-slate-200 bg-white px-2 text-[13px] ${
              draftDuplicateUserId ? duplicateInputClass : ""
            }`}
          />
          {draftDuplicateUserId && (
            <div className="text-[11px] font-semibold text-rose-600">중복 ID {draftDuplicateUserId}</div>
          )}
        </div>
      )
    }
    if (key === "request_date") {
      return (
        <input
          type="date"
          value={normalizeDateInputValue(value)}
          onChange={(event) => handleDraftChange(key, event.target.value)}
          className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2 text-[13px]"
        />
      )
    }
    if (key === "note") {
      return (
        <textarea
          value={value}
          rows={5}
          onChange={(event) => handleDraftChange(key, event.target.value)}
          className="block min-h-32 w-full resize-y rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm leading-6 text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100"
        />
      )
    }
    return (
      <input
        value={value}
        onChange={(event) => handleDraftChange(key, event.target.value)}
        className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2 text-[13px]"
      />
    )
  }

  // Keep the table stable while editing the entry form or dialog.
  const tableBody = React.useMemo(() => (
    <tbody>
      {sortedRecords.length === 0 ? (
        <tr>
          <td colSpan={listColumns.length + 1} className="px-4 py-6 text-center text-[14px] text-slate-500">
            표시할 {idKindLabel} 데이터가 없습니다.
          </td>
        </tr>
      ) : (
        sortedRecords.slice(0, limit).map((row, index) => {
          const rowKey = getRecordRowKey(row, index)
          const rowUserId = normalizeUserId(row.user_id)
          const isDuplicateTrackedUserId = duplicateTrackedUserIds.has(rowUserId)
          const expandable = isSignageView && hasSignageDetails(row)
          const expanded = expandable && expandedNoteIds.has(rowKey)
          const charge = billing.get(row)
          return (
            <React.Fragment key={rowKey}>
              <tr className={isDuplicateTrackedUserId ? "bg-rose-50/70" : expanded ? "bg-blue-50/60" : "hover:bg-blue-50/50"}>
                {listColumns.map(({ key, flexible }) => {
                  const value = key === "row_no" ? index + 1
                    : key === "request_date" ? formatDisplayDate(row.request_date) || row.request_date
                    : key === "sub_type" ? normalizeIndustry(row.sub_type)
                    : key === "billing_details" ? null : row[key]
                  const cellClass = `${tdClass} ${columnAlign(key)} ${flexible ? "break-keep leading-5" : "whitespace-nowrap"} ${
                    isDuplicateTrackedUserId && key === "user_id"
                      ? "bg-rose-100 font-bold text-rose-700 ring-1 ring-inset ring-rose-200"
                      : ""
                  }`
                  return (
                    <td key={key} className={cellClass}>
                      {key === "note" && expandable ? (
                        <button
                          type="button"
                          onClick={() => toggleExpandedNote(rowKey)}
                          aria-expanded={expanded}
                          aria-label={`${row.company_name} ${row.user_id} 청구월 및 비고 ${expanded ? "접기" : "펼치기"}`}
                          className="group flex min-h-9 w-full min-w-32 max-w-[22rem] items-center gap-2 rounded-md px-1 text-left hover:bg-blue-50"
                        >
                          <span className="line-clamp-2 min-w-0 flex-1 whitespace-normal [overflow-wrap:anywhere]">{value || "청구 상세"}</span>
                          <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-blue-700 group-aria-expanded:rotate-180" />
                        </button>
                      ) : key === "note" ? (
                        <div className={`max-w-[38rem] whitespace-pre-wrap [overflow-wrap:anywhere] ${value ? "min-w-32" : ""}`}>{value}</div>
                      ) : key === "billing_month" && charge ? (
                        charge.monthLabel || <span className="text-slate-500" title="청구월 미기재">미기재</span>
                      ) : key === "billing_details" && charge ? (
                        <SignageCharges charges={charge.charges} />
                      ) : key === "company_name" ? (
                        <div className="flex w-max max-w-[21rem] items-center">
                          <span className="min-w-0 font-medium [overflow-wrap:anywhere]">{value}</span>
                          {!isSignageView && <OptionBadges labels={[row.category_name_ko]} />}
                        </div>
                      ) : key === "department" ? (
                        <div className="w-max max-w-[19rem] [overflow-wrap:anywhere]">{value}</div>
                      ) : key === "user_id" && isSignageView ? (
                        <div className="mx-auto w-max max-w-36 whitespace-normal break-keep [overflow-wrap:anywhere]">{value}</div>
                      ) : key === "status" && value ? (
                        <span className={`inline-block rounded px-1.5 py-0.5 text-xs font-medium ${statusClass(String(value))}`}>{value}</span>
                      ) : value}
                    </td>
                  )
                })}
                <td className={`${tdClass} ${actionColumnClass} bg-white align-middle`}>
                  <div
                    className="mx-auto flex w-fit flex-nowrap items-center justify-center gap-1"
                  >
                    <button
                      type="button"
                      className={`${actionButtonClass} border-slate-200 bg-white text-slate-600 hover:bg-slate-50`}
                      onClick={() => startEdit(row)}
                      disabled={Boolean(deletingId || savingEditId || createStatus === "saving")}
                    >
                      수정
                    </button>
                    <button
                      type="button"
                      className={`${actionButtonClass} border-rose-200 bg-rose-50 text-rose-600 hover:bg-rose-100`}
                      onClick={() => requestDelete(row)}
                      disabled={!row.record_id || Boolean(deletingId || savingEditId || createStatus === "saving")}
                    >
                      {deletingId === row.record_id ? "삭제 중..." : "삭제"}
                    </button>
                  </div>
                </td>
              </tr>
              {expanded && (
                <tr data-option-details="true">
                  <td colSpan={listColumns.length + 1} className="border-t border-blue-100 bg-blue-50/40 px-4 py-3 text-left">
                    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-[13px] leading-6 text-slate-800">
                      <dt className="font-semibold text-slate-600">청구 원문</dt>
                      <dd className="whitespace-pre-wrap [overflow-wrap:anywhere]">{row.billing_month || "미입력"}</dd>
                      <dt className="font-semibold text-slate-600">비고</dt>
                      <dd className="whitespace-pre-wrap [overflow-wrap:anywhere]">{row.note || "미입력"}</dd>
                    </dl>
                  </td>
                </tr>
              )}
            </React.Fragment>
          )
        })
      )}
    </tbody>
  ), [sortedRecords, listColumns, limit, idKindLabel, getRecordRowKey, normalizeUserId, duplicateTrackedUserIds,
    normalizeIndustry, isSignageView, billing, expandedNoteIds, toggleExpandedNote, actionColumnClass, actionButtonClass,
    startEdit, deletingId, savingEditId, createStatus, requestDelete])

  return (
    <div className="min-w-0 p-3 sm:p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="text-sm font-bold text-slate-900">{idKindLabel} 목록</div>
          <span role="status" className="text-[13px] font-semibold tabular-nums text-slate-600">
            {query ? `검색 ${sortedRecords.length} / ${records.length}건` : `${records.length}건`}
          </span>
          {duplicateTrackedUserIds.size > 0 && (
            <span className="rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-700">
              중복 ID {duplicateTrackedUserIds.size}개
            </span>
          )}
        </div>
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          {isSignageView && visibleSignageNoteIds.length > 0 && (
            <button
              type="button"
              onClick={toggleAllSignageNotes}
              className="h-9 rounded-xl border border-slate-200 bg-white px-3 text-[12px] font-semibold text-slate-700 transition hover:border-blue-200 hover:bg-blue-50 hover:text-blue-700"
            >
              {allSignageNotesExpanded ? "비고 전체 접기" : "비고 전체 펼치기"}
            </button>
          )}
          <div className="relative min-w-0 flex-1 basis-60 sm:w-72 sm:flex-none">
            <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-3 size-4 text-slate-400" />
            <input
              value={search}
              onChange={event => onSearchChange(event.target.value)}
              placeholder={searchLabel}
              aria-label={searchLabel}
              className="h-10 w-full rounded-lg border border-slate-200 bg-white px-9 text-[13px] text-slate-800 outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100"
            />
            {search && <button type="button" onClick={() => onSearchChange("")} title="검색 지우기" aria-label="검색 지우기"
              className="absolute right-0 top-0 grid size-10 place-items-center rounded-md text-slate-500 hover:text-slate-900">
              <X className="size-4" />
            </button>}
          </div>
        </div>
      </div>
      <fieldset disabled={createStatus === "saving" || Boolean(deletingId || savingEditId)} className="@container mb-3 min-w-0 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
        <div className="mb-3 text-[13px] font-semibold text-slate-700">{idKindLabel} 입력</div>
        {isBondView ? (
          <div className={entryGridClass}>
            <div>
              <div className={labelClass}>등록일</div>
              <input
                type="date"
                value={normalizeDateInputValue(newRecord?.request_date)}
                onChange={(event) => handleNewChange("request_date", event.target.value)}
                className={inputClass}
              />
            </div>
            <div>
              <div className={labelClass}>업종 선택</div>
              <select value={newRecord?.sub_type || ""} onChange={(event) => handleNewChange("sub_type", event.target.value)} className={inputClass}>
                <option value="">업종 선택</option>
                {industryOptions.map((option) => (
                  <option key={`new-industry-${option}`} value={option}>
                    {option}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <div className={labelClass}>아이디</div>
              <input
                value={newRecord?.user_id || ""}
                onChange={(event) => handleNewChange("user_id", event.target.value)}
                placeholder="아이디"
                className={`${inputClass} ${newRecordDuplicateUserId ? duplicateInputClass : ""}`}
              />
              {newRecordDuplicateUserId && (
                <div className="mt-1 text-[11px] font-semibold text-rose-600">중복 ID {newRecordDuplicateUserId}</div>
              )}
            </div>
            <div>
              <div className={labelClass}>기관</div>
              <input value={newRecord?.company_name || ""} onChange={(event) => handleNewChange("company_name", event.target.value)} placeholder="기관" className={inputClass} />
            </div>
            <div>
              <div className={labelClass}>부서</div>
              <input value={newRecord?.department || ""} onChange={(event) => handleNewChange("department", event.target.value)} placeholder="부서" className={inputClass} />
            </div>
            <div>
              <div className={labelClass}>청구월</div>
              <input value={newRecord?.billing_month || ""} onChange={(event) => handleNewChange("billing_month", event.target.value)} placeholder="청구월" className={inputClass} />
            </div>
            <div>
              <div className={labelClass}>전용여부</div>
              <input value={newRecord?.dedicated || ""} onChange={(event) => handleNewChange("dedicated", event.target.value)} placeholder="전용여부" className={inputClass} />
            </div>
            <div>
              <div className={labelClass}>수량</div>
              <input value={newRecord?.quantity || ""} onChange={(event) => handleNewChange("quantity", event.target.value)} placeholder="수량" className={inputClass} />
            </div>
            <div>
              <div className={labelClass}>권유자</div>
              <input value={newRecord?.recommender || ""} onChange={(event) => handleNewChange("recommender", event.target.value)} placeholder="권유자" className={inputClass} />
            </div>
            <div className="col-span-full @lg:col-span-2">
              <div className={labelClass}>비고</div>
              <input value={newRecord?.note || ""} onChange={(event) => handleNewChange("note", event.target.value)} placeholder="비고" className={inputClass} />
            </div>
            <div className="col-span-full flex items-end justify-end @lg:col-span-1">
              <button
                type="button"
                onClick={handleCreate}
                disabled={selectedCategoryCode.length === 0 || createStatus === "saving"}
                className="h-9 rounded-lg border border-blue-200 bg-blue-50 px-4 text-[12px] font-semibold text-blue-700 disabled:cursor-not-allowed disabled:border-slate-200 disabled:bg-slate-100 disabled:text-slate-400"
              >
                {createStatus === "saving" ? "등록&저장 중..." : createStatus === "success" ? "등록&저장 완료" : "등록&저장"}
              </button>
            </div>
          </div>
        ) : (
          <div className={entryGridClass}>
            <div>
              <div className={labelClass}>등록일</div>
              <input
                type="date"
                value={normalizeDateInputValue(newRecord?.request_date)}
                onChange={(event) => handleNewChange("request_date", event.target.value)}
                className={inputClass}
              />
            </div>
            <div>
              <div className={labelClass}>업종</div>
              <select value={newRecord?.sub_type || ""} onChange={(event) => handleNewChange("sub_type", event.target.value)} className={inputClass}>
                <option value="">업종 선택</option>
                {industryOptions.map((option) => (
                  <option key={`new-industry-${option}`} value={option}>
                    {option}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <div className={labelClass}>회사명</div>
              <input value={newRecord?.company_name || ""} onChange={(event) => handleNewChange("company_name", event.target.value)} placeholder="회사명" className={inputClass} />
            </div>
            <div>
              <div className={labelClass}>사용자ID</div>
              <input
                value={newRecord?.user_id || ""}
                onChange={(event) => handleNewChange("user_id", event.target.value)}
                placeholder="사용자ID"
                className={`${inputClass} ${newRecordDuplicateUserId ? duplicateInputClass : ""}`}
              />
              {newRecordDuplicateUserId && (
                <div className="mt-1 text-[11px] font-semibold text-rose-600">중복 ID {newRecordDuplicateUserId}</div>
              )}
            </div>
            <div>
              <div className={labelClass}>부서</div>
              <input value={newRecord?.department || ""} onChange={(event) => handleNewChange("department", event.target.value)} placeholder="부서" className={inputClass} />
            </div>
            <div>
              <div className={labelClass}>청구월</div>
              <input value={newRecord?.billing_month || ""} onChange={(event) => handleNewChange("billing_month", event.target.value)} placeholder="청구월" className={inputClass} />
            </div>
            {!isSingleIdView && (
              <div>
                <div className={labelClass}>상태</div>
                <input value={newRecord?.status || ""} onChange={(event) => handleNewChange("status", event.target.value)} placeholder="상태" className={inputClass} />
              </div>
            )}
            <div className={isSingleIdView ? "col-span-full @lg:col-span-2 @[58rem]:col-span-5" : "col-span-full @lg:col-span-1 @[58rem]:col-span-4"}>
              <div className={labelClass}>{isStockView ? "상품명" : "비고"}</div>
              <input value={newRecord?.note || ""} onChange={(event) => handleNewChange("note", event.target.value)} placeholder={isStockView ? "상품명" : "비고"} className={inputClass} />
            </div>
            <div className="col-span-full flex items-end justify-end @lg:col-span-1">
              <button
                type="button"
                onClick={handleCreate}
                disabled={!selectedCategoryCode || selectedCategoryCode === "all" || createStatus === "saving"}
                className="h-9 rounded-lg border border-blue-200 bg-blue-50 px-4 text-[12px] font-semibold text-blue-700 disabled:cursor-not-allowed disabled:border-slate-200 disabled:bg-slate-100 disabled:text-slate-400"
              >
                {createStatus === "saving" ? "등록&저장 중..." : createStatus === "success" ? "등록&저장 완료" : "등록&저장"}
              </button>
            </div>
          </div>
        )}
        {createMessage && (
          <div
            className={`mt-2 rounded-lg px-3 py-2 text-[12px] font-semibold ${
              createMessage.type === "success" ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700"
            }`}
          >
            {createMessage.text}
          </div>
        )}
        {(!selectedCategoryCode || selectedCategoryCode === "all") && (
          <div className="mt-2 text-[11px] text-slate-500">상단 카드에서 옵션을 먼저 선택해 주세요.</div>
        )}
      </fieldset>
      <Dialog
        open={Boolean(editingId && draft)}
        onOpenChange={(open) => {
          if (!open && !savingEditId && !deletingId) {
            setEditingId(null)
            setDraft(null)
          }
        }}
      >
        {draft && (
          <DialogContent
            className="flex max-h-[90dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl"
            showCloseButton={!savingEditId && !deletingId}
            onInteractOutside={(event) => event.preventDefault()}
          >
            <div className="border-b border-slate-200 px-5 py-4 pr-12">
              <DialogTitle>옵션 정보 수정</DialogTitle>
              <DialogDescription className="mt-1 break-words">
                {[draft.category_name_ko, draft.company_name, draft.user_id].filter(Boolean).join(" · ")}
              </DialogDescription>
            </div>
            <div className="min-h-0 overflow-y-auto p-5">
              <fieldset disabled={Boolean(savingEditId || deletingId)} className="grid min-w-0 grid-cols-2 gap-3 sm:grid-cols-3">
                {columns.filter(column => column.key !== "row_no").map(column => (
                  <label key={column.key} className={column.key === "note" ? "col-span-full min-w-0" : "min-w-0"}>
                    <span className={`block ${labelClass}`}>{column.label}</span>
                    {renderInput(column.key as keyof OptionRecord)}
                  </label>
                ))}
              </fieldset>
            </div>
            <div className="flex items-center gap-2 border-t border-slate-200 px-5 py-3 text-sm font-semibold">
              <button
                type="button"
                className="mr-auto min-h-10 px-1 text-rose-600 disabled:opacity-50"
                disabled={!draft.record_id || Boolean(savingEditId || deletingId)}
                onClick={() => {
                  const saved = records.find(row => row.record_id === draft.record_id)
                  if (saved) requestDelete(saved)
                }}
              >
                {deletingId ? "삭제 중..." : "삭제"}
              </button>
              <button
                type="button"
                className="min-h-10 rounded-lg border border-slate-200 px-3 text-slate-700 disabled:opacity-50"
                disabled={Boolean(savingEditId || deletingId)}
                onClick={() => {
                  setEditingId(null)
                  setDraft(null)
                }}
              >
                취소
              </button>
              <button
                type="button"
                className="min-h-10 rounded-lg bg-blue-600 px-4 text-white hover:bg-blue-700 disabled:opacity-50"
                disabled={Boolean(savingEditId || deletingId)}
                onClick={handleSave}
              >
                {savingEditId ? "저장 중..." : "저장"}
              </button>
            </div>
          </DialogContent>
        )}
      </Dialog>
      {deleteTarget && (
        <Dialog open onOpenChange={open => { if (!open && !deletingId) setDeleteTarget(null) }}>
          <DialogContent className="max-h-[90dvh] gap-4 overflow-y-auto bg-white p-5 [--radius:0.5rem] sm:max-w-md"
            showCloseButton={!deletingId} onInteractOutside={event => event.preventDefault()}>
            <div className="pr-6">
              <DialogTitle>옵션을 삭제할까요?</DialogTitle>
              <DialogDescription className="mt-2 text-slate-600">옵션과 사유는 해지 이력에 남습니다.</DialogDescription>
            </div>
            <div className="min-w-0 rounded-md bg-slate-50 px-3 py-3 text-sm [overflow-wrap:anywhere]">
              <div className="font-semibold text-slate-900">{deleteTarget.company_name || "회사명 미등록"} · {deleteTarget.category_name_ko || deleteTarget.category_code}</div>
              <div className="mt-1 text-slate-600">{[deleteTarget.department, deleteTarget.apply_ids || deleteTarget.user_id].filter(Boolean).join(" · ")}</div>
            </div>
            <fieldset disabled={!!deletingId}>
              <legend className="mb-2 text-sm font-semibold">해지 사유 <span className="text-xs text-rose-600">필수</span></legend>
              <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                {optionRemovalReasons.map(reason => (
                  <label key={reason} className="flex min-h-10 cursor-pointer items-center gap-2 rounded-md border border-slate-200 px-2 text-[13px] font-medium text-slate-700 hover:bg-slate-50 has-checked:border-blue-500 has-checked:bg-blue-50 has-checked:text-blue-700">
                    <input type="radio" name="option-removal-reason" required className="size-4 shrink-0 accent-blue-600"
                      checked={deleteReason === reason} onChange={() => setDeleteReason(reason)} />
                    {reason}
                  </label>
                ))}
              </div>
            </fieldset>
            {deleteError && <p role="alert" className="text-sm text-rose-700">{deleteError}</p>}
            <div className="flex justify-end gap-2 border-t border-slate-200 pt-4 text-sm font-semibold">
              <button type="button" disabled={!!deletingId} className="min-h-10 rounded-md border border-slate-200 px-4"
                onClick={() => setDeleteTarget(null)}>취소</button>
              <button type="button" disabled={!deleteReason || !!deletingId} onClick={confirmDelete}
                className="inline-flex min-h-10 items-center gap-2 rounded-md bg-rose-600 px-4 text-white hover:bg-rose-700 disabled:opacity-50">
                <Trash2 size={16} aria-hidden/>{deletingId ? "삭제 중..." : "옵션 삭제"}
              </button>
            </div>
          </DialogContent>
        </Dialog>
      )}
      <div className="mb-3 flex flex-wrap items-center gap-2 text-xs min-[721px]:hidden">
        <select
          aria-label="정렬 기준"
          className="h-11 min-w-28 flex-1 rounded-md border border-slate-200 bg-white px-2 text-[13px] font-medium text-slate-800"
          value={sortKey ?? ""}
          onChange={event => {
            const key = listColumns.find(column => column.key === event.target.value)?.key
            setSort(key && key !== "row_no" ? { category: selectedCategoryCode, key, dir: sortDir } : null)
          }}
        >
          {!isSignageView && <option value="">기본 순서</option>}
          {listColumns.map(({ key, label }) => key !== "row_no" && (
            <option key={key} value={key}>{key === "billing_details" ? "첫 금액" : label}</option>
          ))}
        </select>
        <div role="group" aria-label="정렬 방향" className="flex rounded-md bg-slate-100 p-0.5">
          {(["asc", "desc"] as const).map(dir => {
            const Icon = dir === "asc" ? ArrowUp : ArrowDown
            return (
              <button
                type="button" key={dir}
                aria-pressed={Boolean(sortKey) && sortDir === dir}
                disabled={!sortKey}
                onClick={() => sortKey && setSort({ category: selectedCategoryCode, key: sortKey, dir })}
                className="inline-flex h-10 items-center gap-1 whitespace-nowrap rounded px-2 font-semibold text-slate-600 aria-pressed:bg-white aria-pressed:text-blue-700 aria-pressed:shadow-sm disabled:opacity-50"
              >
                <Icon className="size-3.5" aria-hidden="true" />
                {dir === "asc" ? "오름차순" : "내림차순"}
              </button>
            )
          })}
        </div>
      </div>
      <div className="overflow-x-auto rounded-xl border border-slate-200">
        <table className={`w-full table-auto text-[14px] ${isBondView ? "[&_th]:px-1.5 [&_td]:px-1.5" : ""}`}>
          <thead>
            <tr>
              {listColumns.map(({ key, flexible, label }) => {
                const active = sortKey === key
                const Icon = !active ? ArrowUpDown : sortDir === "asc" ? ArrowUp : ArrowDown
                return (
                  <th
                    key={key}
                    scope="col"
                    aria-sort={active ? (sortDir === "asc" ? "ascending" : "descending") : undefined}
                    className={`${thClass} ${columnAlign(key)} ${flexible ? "" : "w-px"}`}
                  >
                    {key === "row_no" ? label : (
                      <button
                        type="button"
                        title={key === "billing_details" ? "첫 금액 기준으로 정렬" : undefined}
                        className={`inline-flex items-center gap-1 hover:text-blue-700 ${active ? "text-blue-700" : ""}`}
                        onClick={() => setSort({ key, category: selectedCategoryCode, dir: active && sortDir === "asc" ? "desc" : "asc" })}
                      >
                        {label}
                        <Icon aria-hidden="true" className={`size-3 ${active ? "" : "text-slate-400"}`} />
                      </button>
                    )}
                    {key === "billing_details" && active && <span className="block text-[11px] font-normal text-slate-500">첫 금액 기준</span>}
                  </th>
                )
              })}
              <th className={`${thClass} ${actionColumnClass} text-center`}>
                작업
              </th>
            </tr>
          </thead>
          {tableBody}
        </table>
      </div>
      {sortedRecords.length > limit && (
        <div className="flex justify-center gap-5 text-sm font-semibold text-blue-700">
          <button type="button" className="py-3" onClick={() => setLimit(n => n + 60)}>더 보기 ({limit} / {sortedRecords.length})</button>
          <button type="button" className="py-3" onClick={() => setLimit(sortedRecords.length)}>전체 보기</button>
        </div>
      )}
    </div>
  )
}
