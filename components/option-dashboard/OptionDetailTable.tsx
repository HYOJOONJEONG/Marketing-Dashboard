import React from "react"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { OptionBadges } from "./OptionBadges"
import { OptionRecord, OptionCategory } from "../../hooks/use-option-dashboard-data"

type Props = {
  records: OptionRecord[]
  categories: OptionCategory[]
  search: string
  selectedCategoryCode: string
  idKind: "contract" | "trial" | "free"
  onSearchChange: (value: string) => void
  onSaveRecord: (record: OptionRecord) => Promise<void>
  onDeleteRecord: (recordId: string) => Promise<void>
}

const tableBaseClass = "w-full table-fixed text-[14px]"
const thClass =
  "border-b border-slate-200 bg-slate-50 px-2 py-2 text-center text-[13px] font-semibold text-slate-600 whitespace-nowrap"
const tdClass = "border-t border-slate-200 px-2 py-2 text-center text-[14px] text-slate-800"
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
  type ColumnDef = {
    key: string
    label: string
    headerClass?: string
    cellClass?: string
    valueClass?: string
  }

  const [sortKey, setSortKey] = React.useState<string>("category_name_ko")
  const [sortDir, setSortDir] = React.useState<"asc" | "desc">("asc")
  const [editingId, setEditingId] = React.useState<string | null>(null)
  const [draft, setDraft] = React.useState<OptionRecord | null>(null)
  const [newRecord, setNewRecord] = React.useState<OptionRecord | null>(null)
  const [expandedNoteIds, setExpandedNoteIds] = React.useState<Set<string>>(new Set())
  const [createStatus, setCreateStatus] = React.useState<"idle" | "saving" | "success">("idle")
  const [createMessage, setCreateMessage] = React.useState<{ type: "success" | "error"; text: string } | null>(null)
  const [savingEditId, setSavingEditId] = React.useState<string | null>(null)
  const [deletingId, setDeletingId] = React.useState<string | null>(null)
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
  const isSingleIdView = selectedCategoryCode === "SOFR" || selectedCategoryCode === "M365"
  const [limit, setLimit] = React.useState(60)
  React.useEffect(() => setLimit(60), [selectedCategoryCode, idKind, search])
  const isStockView = selectedCategoryCode === "STOCK"
  const tableClass = `${tableBaseClass} ${isSingleIdView ? "min-w-[1080px]" : "min-w-[1180px]"}`
  const actionColumnClass = "sticky right-0 w-[104px] border-l border-slate-200"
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

  const columns: Array<ColumnDef> = isBondView
    ? [
        { key: "row_no", label: "NO", headerClass: "w-[4%]", cellClass: "whitespace-nowrap text-center" },
        { key: "request_date", label: "등록일", headerClass: "w-[8%]", cellClass: "whitespace-nowrap text-center" },
        { key: "sub_type", label: "업종", headerClass: "w-[8%]", cellClass: "whitespace-nowrap text-center" },
        { key: "user_id", label: "아이디", headerClass: "w-[10%]", cellClass: "whitespace-nowrap" },
        { key: "company_name", label: "기관", headerClass: "w-[14%]", cellClass: "whitespace-normal break-all leading-4" },
        { key: "department", label: "부서", headerClass: "w-[12%]", cellClass: "whitespace-normal break-all leading-4" },
        { key: "billing_month", label: "청구월", headerClass: "w-[7%]", cellClass: "whitespace-nowrap text-center" },
        { key: "dedicated", label: "전용여부", headerClass: "w-[7%]", cellClass: "whitespace-nowrap text-center" },
        { key: "quantity", label: "수량", headerClass: "w-[5%]", cellClass: "whitespace-nowrap text-center" },
        { key: "recommender", label: "권유자", headerClass: "w-[7%]", cellClass: "whitespace-nowrap text-center" },
        {
          key: "note",
          label: "비고",
          headerClass: "w-[14%]",
          cellClass: "whitespace-normal break-words align-middle",
          valueClass: "leading-4",
        },
      ]
    : isSignageView
      ? [
          { key: "row_no", label: "NO", headerClass: "w-[4%]", cellClass: "whitespace-nowrap text-center" },
          { key: "request_date", label: "등록일", headerClass: "w-[8%]", cellClass: "whitespace-nowrap text-center" },
          { key: "sub_type", label: "업종", headerClass: "w-[7%]", cellClass: "whitespace-normal break-all" },
          { key: "company_name", label: "회사명", headerClass: "w-[12%]", cellClass: "whitespace-normal break-all" },
          { key: "user_id", label: "사용자ID", headerClass: "w-[12%]", cellClass: "whitespace-normal break-all" },
          { key: "department", label: "부서", headerClass: "w-[16%]", cellClass: "whitespace-normal break-all" },
          { key: "billing_month", label: "청구월", headerClass: "w-[10%]", cellClass: "whitespace-normal break-all" },
          { key: "status", label: "상태", headerClass: "w-[7%]", cellClass: "whitespace-nowrap text-center" },
          {
            key: "note",
            label: "비고",
            headerClass: "w-[13%]",
            cellClass: "whitespace-normal break-all align-middle",
            valueClass: "leading-4",
          },
        ]
      : isSingleIdView
        ? [
            { key: "row_no", label: "NO", headerClass: "w-14", cellClass: "whitespace-nowrap text-center" },
            { key: "request_date", label: "등록일", headerClass: "w-28", cellClass: "whitespace-nowrap text-center" },
            { key: "sub_type", label: "업종", headerClass: "w-28", cellClass: "whitespace-nowrap" },
            {
              key: "company_name",
              label: "회사명",
              headerClass: "w-[16%]",
              cellClass: "whitespace-normal break-words text-left leading-5",
              valueClass: "leading-5",
            },
            { key: "user_id", label: "사용자ID", headerClass: "w-36", cellClass: "whitespace-nowrap" },
            { key: "department", label: "부서", headerClass: "w-36", cellClass: "whitespace-normal break-words leading-5" },
            { key: "billing_month", label: "청구월", headerClass: "w-28", cellClass: "whitespace-nowrap" },
            {
              key: "note",
              label: "비고",
              headerClass: "min-w-[280px]",
              cellClass: "whitespace-normal break-words align-middle",
              valueClass: "leading-5",
            },
          ]
        : isStockView
          ? [
              { key: "row_no", label: "NO", headerClass: "w-14", cellClass: "whitespace-nowrap text-center" },
              { key: "request_date", label: "등록일", headerClass: "w-28", cellClass: "whitespace-nowrap text-center" },
              { key: "sub_type", label: "업종", headerClass: "w-28", cellClass: "whitespace-nowrap" },
              { key: "company_name", label: "회사명", headerClass: "w-36", cellClass: "whitespace-nowrap" },
              { key: "user_id", label: "사용자ID", headerClass: "w-36", cellClass: "whitespace-nowrap" },
              { key: "department", label: "부서", headerClass: "w-36", cellClass: "whitespace-nowrap" },
              { key: "billing_month", label: "청구월", headerClass: "w-28", cellClass: "whitespace-nowrap" },
              { key: "status", label: "상태", headerClass: "w-24", cellClass: "whitespace-nowrap text-center" },
              {
                key: "note",
                label: "상품명",
                headerClass: "min-w-[280px]",
                cellClass: "whitespace-normal break-words align-middle",
                valueClass: "leading-5",
              },
            ]
      : [
          { key: "row_no", label: "NO", headerClass: "w-14", cellClass: "whitespace-nowrap text-center" },
          { key: "request_date", label: "등록일", headerClass: "w-28", cellClass: "whitespace-nowrap text-center" },
          { key: "sub_type", label: "업종", headerClass: "w-28", cellClass: "whitespace-nowrap" },
          { key: "company_name", label: "회사명", headerClass: "w-36", cellClass: "whitespace-nowrap" },
          { key: "user_id", label: "사용자ID", headerClass: "w-36", cellClass: "whitespace-nowrap" },
          { key: "department", label: "부서", headerClass: "w-36", cellClass: "whitespace-nowrap" },
          { key: "billing_month", label: "청구월", headerClass: "w-28", cellClass: "whitespace-nowrap" },
          { key: "status", label: "상태", headerClass: "w-24", cellClass: "whitespace-nowrap text-center" },
          {
            key: "note",
            label: "비고",
            headerClass: "min-w-[280px]",
            cellClass: "whitespace-normal break-words align-middle",
            valueClass: "leading-5",
          },
        ]

  const sortedRecords = React.useMemo(() => {
    const list = [...records]
    list.sort((a, b) => {
      const left = (a as any)[sortKey] ?? ""
      const right = (b as any)[sortKey] ?? ""
      if (sortKey === "request_date") {
        const leftDate = getDateSortValue(left)
        const rightDate = getDateSortValue(right)
        if (leftDate !== null && rightDate !== null) {
          return sortDir === "asc" ? leftDate - rightDate : rightDate - leftDate
        }
        if (leftDate === null && rightDate === null) return 0
        return leftDate === null ? 1 : -1
      }
      const leftRaw = String(left).trim()
      const rightRaw = String(right).trim()
      const leftNum = Number(leftRaw.replace(/[^0-9.-]/g, ""))
      const rightNum = Number(rightRaw.replace(/[^0-9.-]/g, ""))
      if (/^-?[\d,.]+$/.test(leftRaw) && /^-?[\d,.]+$/.test(rightRaw) && !Number.isNaN(leftNum) && !Number.isNaN(rightNum)) {
        return sortDir === "asc" ? leftNum - rightNum : rightNum - leftNum
      }
      const text = String(left).localeCompare(String(right))
      return sortDir === "asc" ? text : -text
    })
    return list
  }, [records, sortKey, sortDir])

  const normalizeUserId = React.useCallback((value: unknown) => {
    const match = String(value ?? "").match(/E\d{6}/i)
    return (match ? match[0] : String(value ?? "").trim()).toUpperCase()
  }, [])

  const duplicateTrackedUserIds = React.useMemo(() => {
    if (isStockView) return new Set<string>()
    const counts = new Map<string, number>()
    records.forEach((record) => {
      const userId = normalizeUserId(record.user_id)
      if (!userId) return
      counts.set(userId, (counts.get(userId) ?? 0) + 1)
    })
    return new Set(Array.from(counts.entries()).filter(([, count]) => count > 1).map(([userId]) => userId))
  }, [isStockView, normalizeUserId, records])

  const hasExistingUserId = React.useCallback(
    (userId: unknown, exceptRecordId?: string) => {
      const normalized = normalizeUserId(userId)
      if (!normalized) return false
      return records.some((record) => {
        if (exceptRecordId && record.record_id === exceptRecordId) return false
        return normalizeUserId(record.user_id) === normalized
      })
    },
    [normalizeUserId, records],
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
    return sortedRecords
      .map((record, index) => ({
        id: getRecordRowKey(record, index),
        note: String(record.note ?? "").trim(),
      }))
      .filter((item) => item.note.length > 0)
      .map((item) => item.id)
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

  const startEdit = (record: OptionRecord) => {
    setEditingId(record.record_id || null)
    setDraft({ ...record })
  }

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

  const handleDelete = async (recordId?: string) => {
    if (!recordId) return
    if (deletingId) return
    setDeletingId(recordId)
    try {
      await onDeleteRecord(recordId)
      if (editingId === recordId) {
        setEditingId(null)
        setDraft(null)
      }
    } catch (error) {
      window.alert(error instanceof Error ? error.message : "옵션 삭제에 실패했습니다.")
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

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <div className="text-[15px] font-bold text-slate-900">{idKindLabel} 목록</div>
          <span className="text-[12px] text-slate-500">{records.length}건</span>
          {duplicateTrackedUserIds.size > 0 && (
            <span className="rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-700">
              중복 ID {duplicateTrackedUserIds.size}개
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {isSignageView && visibleSignageNoteIds.length > 0 && (
            <button
              type="button"
              onClick={toggleAllSignageNotes}
              className="h-9 rounded-xl border border-slate-200 bg-white px-3 text-[12px] font-semibold text-slate-700 transition hover:border-blue-200 hover:bg-blue-50 hover:text-blue-700"
            >
              {allSignageNotesExpanded ? "비고 전체 접기" : "비고 전체 펼치기"}
            </button>
          )}
          <input
            value={search}
            onChange={(event) => onSearchChange(event.target.value)}
            placeholder="검색: 회사명, 사용자ID"
            className="h-9 w-48 rounded-xl border border-slate-200 bg-white px-3 text-[12px] text-slate-700 outline-none transition focus:border-blue-400 focus:ring-2 focus:ring-blue-100"
          />
        </div>
      </div>
      <div className="mb-4 rounded-xl border border-slate-200 bg-slate-50/60 p-4">
        <div className="mb-3 text-[13px] font-semibold text-slate-700">{idKindLabel} 입력</div>
        {isBondView ? (
          <div className="grid grid-cols-12 gap-2.5">
            <div className="col-span-2">
              <div className={labelClass}>등록일</div>
              <input
                type="date"
                value={normalizeDateInputValue(newRecord?.request_date)}
                onChange={(event) => handleNewChange("request_date", event.target.value)}
                className={inputClass}
              />
            </div>
            <div className="col-span-2">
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
            <div className="col-span-2">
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
            <div className="col-span-2">
              <div className={labelClass}>기관</div>
              <input value={newRecord?.company_name || ""} onChange={(event) => handleNewChange("company_name", event.target.value)} placeholder="기관" className={inputClass} />
            </div>
            <div className="col-span-2">
              <div className={labelClass}>부서</div>
              <input value={newRecord?.department || ""} onChange={(event) => handleNewChange("department", event.target.value)} placeholder="부서" className={inputClass} />
            </div>
            <div className="col-span-2">
              <div className={labelClass}>청구월</div>
              <input value={newRecord?.billing_month || ""} onChange={(event) => handleNewChange("billing_month", event.target.value)} placeholder="청구월" className={inputClass} />
            </div>
            <div className="col-span-2">
              <div className={labelClass}>전용여부</div>
              <input value={newRecord?.dedicated || ""} onChange={(event) => handleNewChange("dedicated", event.target.value)} placeholder="전용여부" className={inputClass} />
            </div>
            <div className="col-span-2">
              <div className={labelClass}>수량</div>
              <input value={newRecord?.quantity || ""} onChange={(event) => handleNewChange("quantity", event.target.value)} placeholder="수량" className={inputClass} />
            </div>
            <div className="col-span-2">
              <div className={labelClass}>권유자</div>
              <input value={newRecord?.recommender || ""} onChange={(event) => handleNewChange("recommender", event.target.value)} placeholder="권유자" className={inputClass} />
            </div>
            <div className="col-span-6">
              <div className={labelClass}>비고</div>
              <input value={newRecord?.note || ""} onChange={(event) => handleNewChange("note", event.target.value)} placeholder="비고" className={inputClass} />
            </div>
            <div className="col-span-2 flex items-end justify-end">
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
          <div className="grid grid-cols-12 gap-2.5">
            <div className="col-span-2">
              <div className={labelClass}>등록일</div>
              <input
                type="date"
                value={normalizeDateInputValue(newRecord?.request_date)}
                onChange={(event) => handleNewChange("request_date", event.target.value)}
                className={inputClass}
              />
            </div>
            <div className="col-span-2">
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
            <div className={isSingleIdView ? "col-span-3" : "col-span-2"}>
              <div className={labelClass}>회사명</div>
              <input value={newRecord?.company_name || ""} onChange={(event) => handleNewChange("company_name", event.target.value)} placeholder="회사명" className={inputClass} />
            </div>
            <div className="col-span-2">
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
            <div className="col-span-2">
              <div className={labelClass}>부서</div>
              <input value={newRecord?.department || ""} onChange={(event) => handleNewChange("department", event.target.value)} placeholder="부서" className={inputClass} />
            </div>
            <div className="col-span-2">
              <div className={labelClass}>청구월</div>
              <input value={newRecord?.billing_month || ""} onChange={(event) => handleNewChange("billing_month", event.target.value)} placeholder="청구월" className={inputClass} />
            </div>
            {!isSingleIdView && (
              <div className="col-span-2">
                <div className={labelClass}>상태</div>
                <input value={newRecord?.status || ""} onChange={(event) => handleNewChange("status", event.target.value)} placeholder="상태" className={inputClass} />
              </div>
            )}
            <div className="col-span-8">
              <div className={labelClass}>{isStockView ? "상품명" : "비고"}</div>
              <input value={newRecord?.note || ""} onChange={(event) => handleNewChange("note", event.target.value)} placeholder={isStockView ? "상품명" : "비고"} className={inputClass} />
            </div>
            <div className="col-span-2 flex items-end justify-end">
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
      </div>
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
                disabled={Boolean(savingEditId || deletingId)}
                onClick={() => handleDelete(draft.record_id)}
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
      <div className="overflow-x-auto rounded-xl border border-slate-200">
        <table className={tableClass}>
          <thead>
            <tr>
              {columns.map((column) => (
                <th
                  key={column.key}
                  className={`${thClass} ${column.headerClass || ""} ${
                    isSignageView
                      ? "px-2 py-2 text-[13px] whitespace-normal break-all text-center leading-tight"
                      : isBondView
                        ? "px-2 py-2 text-[13px] whitespace-normal break-all text-center leading-tight"
                        : ""
                  }`}
                >
                  <button
                    type="button"
                    className="inline-flex items-center gap-1"
                    onClick={() => {
                      if (sortKey === column.key) {
                        setSortDir(sortDir === "asc" ? "desc" : "asc")
                      } else {
                        setSortKey(column.key)
                        setSortDir("asc")
                      }
                    }}
                  >
                    {column.label}
                    {sortKey === column.key && <span className="text-[10px]">{sortDir === "asc" ? "▲" : "▼"}</span>}
                  </button>
                </th>
              ))}
              <th className={`${thClass} ${actionColumnClass}`}>
                작업
              </th>
            </tr>
          </thead>
          <tbody>
            {records.length === 0 ? (
              <tr>
                <td colSpan={columns.length + 1} className="px-4 py-6 text-center text-[14px] text-slate-500">
                  표시할 {idKindLabel} 데이터가 없습니다.
                </td>
              </tr>
            ) : (
              sortedRecords.slice(0, limit).map((row, index) => {
                const rowKey = getRecordRowKey(row, index)
                const rowUserId = normalizeUserId(row.user_id)
                const isDuplicateTrackedUserId = duplicateTrackedUserIds.has(rowUserId)
                return (
                  <tr key={row.record_id || `${row.user_id}-${index}`} className={isDuplicateTrackedUserId ? "bg-rose-50/70" : undefined}>
                    {columns.map((column) => {
                      const value =
                        column.key === "row_no"
                          ? index + 1
                          : column.key === "request_date"
                            ? formatDisplayDate((row as any)[column.key])
                          : column.key === "sub_type"
                            ? normalizeIndustry((row as any)[column.key])
                            : (row as any)[column.key]
                      const cellClass = `${tdClass} ${column.cellClass || "whitespace-nowrap"} ${
                        isSignageView ? "px-2 py-2 text-[14px]" : isBondView ? "px-2 py-2 text-[14px]" : ""
                      } ${
                        isDuplicateTrackedUserId && column.key === "user_id"
                          ? "bg-rose-100 font-bold text-rose-700 ring-1 ring-inset ring-rose-200"
                          : ""
                      }`
                      if (column.key === "row_no") {
                        return (
                          <td key={column.key} className={cellClass}>
                            {index + 1}
                          </td>
                        )
                      }
                      return (
                        <td key={column.key} className={cellClass}>
                          {column.key === "note" ? (
                            (() => {
                              const noteText = String(value ?? "")
                              const isExpandableNote = isSignageView && noteText.trim().length > 0
                              const isExpanded = isExpandableNote && expandedNoteIds.has(rowKey)
                              return (
                                <div
                                  className={`flex flex-col justify-center gap-1 text-center ${
                                    isSignageView ? "min-h-[44px]" : "min-h-0"
                                  } ${
                                    isExpanded ? "items-stretch" : "items-center"
                                  }`}
                                >
                                  <div
                                    className={`${column.valueClass || ""} whitespace-pre-wrap break-all ${isExpanded ? "text-left" : ""}`}
                                    title={noteText}
                                    style={
                                      isExpanded
                                        ? undefined
                                        : {
                                            display: "-webkit-box",
                                            WebkitLineClamp: 2,
                                            WebkitBoxOrient: "vertical",
                                            overflow: "hidden",
                                          }
                                    }
                                  >
                                    {noteText}
                                  </div>
                                  {isExpandableNote && (
                                    <button
                                      type="button"
                                      onClick={() => toggleExpandedNote(rowKey)}
                                      className="mx-auto rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[10.5px] font-semibold text-slate-600 transition hover:border-blue-200 hover:bg-blue-50 hover:text-blue-700"
                                    >
                                      {isExpanded ? "접기" : "펼치기"}
                                    </button>
                                  )}
                                </div>
                              )
                            })()
                          ) : (
                            <div className={`${column.valueClass || ""} ${column.key === "company_name" ? "whitespace-normal break-words" : ""}`}>
                              {value}
                              {column.key === "company_name" && <OptionBadges labels={[row.category_name_ko]} />}
                            </div>
                          )}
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
                          disabled={Boolean(deletingId || savingEditId)}
                        >
                          수정
                        </button>
                        <button
                          type="button"
                          className={`${actionButtonClass} border-rose-200 bg-rose-50 text-rose-600 hover:bg-rose-100`}
                          onClick={() => handleDelete(row.record_id)}
                          disabled={Boolean(deletingId || savingEditId)}
                        >
                          {deletingId === row.record_id ? "삭제 중..." : "삭제"}
                        </button>
                      </div>
                    </td>
                  </tr>
                )
              })
            )}
          </tbody>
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
