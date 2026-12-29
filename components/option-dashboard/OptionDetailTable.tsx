import React from "react"
import { Search, X } from "lucide-react"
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

const entryGridClass = "grid grid-cols-1 gap-2.5 @[19rem]:grid-cols-2 @lg:grid-cols-3 @[58rem]:grid-cols-6 [&>div]:min-w-0"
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
  type ColumnDef = { key: keyof OptionRecord | "row_no"; label: string; flexible?: boolean }

  const [sortKey, setSortKey] = React.useState<string>("category_name_ko")
  const [sortDir, setSortDir] = React.useState<"asc" | "desc">("asc")
  const [editingId, setEditingId] = React.useState<string | null>(null)
  const [draft, setDraft] = React.useState<OptionRecord | null>(null)
  const [newRecord, setNewRecord] = React.useState<OptionRecord | null>(null)
  const [collapsedNoteIds, setCollapsedNoteIds] = React.useState<Set<string>>(new Set())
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

  const orderedRecords = React.useMemo(() => {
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

  const sortedRecords = React.useMemo(() => !query ? orderedRecords : orderedRecords.filter(row =>
    `${row.company_name || ""} ${row.user_id || ""} ${row.department || ""}`.toLowerCase().includes(query)
  ), [orderedRecords, query])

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
    return sortedRecords
      .map((record, index) => ({
        id: getRecordRowKey(record, index),
        note: String(record.note ?? "").trim(),
      }))
      .filter((item) => item.note.length > 0)
      .map((item) => item.id)
  }, [getRecordRowKey, isSignageView, sortedRecords])

  const allSignageNotesExpanded =
    visibleSignageNoteIds.length > 0 && visibleSignageNoteIds.every((id) => !collapsedNoteIds.has(id))

  const toggleExpandedNote = React.useCallback((id: string) => {
    setCollapsedNoteIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])

  const toggleAllSignageNotes = React.useCallback(() => {
    setCollapsedNoteIds((prev) => {
      const next = new Set(prev)
      if (!allSignageNotesExpanded) {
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

  const handleDelete = React.useCallback(async (recordId?: string) => {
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
  }, [deletingId, editingId, onDeleteRecord])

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
            <tr key={row.record_id || `${row.user_id}-${index}`} className={isDuplicateTrackedUserId ? "bg-rose-50/70" : "hover:bg-blue-50/50"}>
              {columns.map((column) => {
                const value =
                  column.key === "row_no"
                    ? index + 1
                    : column.key === "request_date"
                      ? formatDisplayDate((row as any)[column.key])
                    : column.key === "sub_type"
                      ? normalizeIndustry((row as any)[column.key])
                      : (row as any)[column.key]
                const cellClass = `${tdClass} ${column.flexible ? "break-keep leading-5" : "whitespace-nowrap"} ${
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
                      <div className={`mx-auto max-w-[38rem] ${value ? "min-w-32 text-left" : ""}`}>
                        <div
                          className={`whitespace-pre-wrap [overflow-wrap:anywhere] ${
                            isSignageView && collapsedNoteIds.has(rowKey) ? "line-clamp-2" : ""
                          }`}
                          title={String(value ?? "")}
                        >
                          {value}
                        </div>
                        {isSignageView && String(value ?? "").trim() && (
                          <button
                            type="button"
                            onClick={() => toggleExpandedNote(rowKey)}
                            aria-expanded={!collapsedNoteIds.has(rowKey)}
                            className="mt-1 rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-600 hover:bg-blue-50"
                          >
                            {collapsedNoteIds.has(rowKey) ? "펼치기" : "접기"}
                          </button>
                        )}
                      </div>
                    ) : column.key === "company_name" ? (
                      <div className="mx-auto flex w-max max-w-[21rem] items-center">
                        <span className="min-w-0 [overflow-wrap:anywhere]">{value}</span>
                        <OptionBadges labels={[row.category_name_ko]} />
                      </div>
                    ) : column.key === "department" ? (
                      <div className="mx-auto w-max max-w-[19rem] [overflow-wrap:anywhere]">{value}</div>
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
                    onClick={() => handleDelete(row.record_id)}
                    disabled={Boolean(deletingId || savingEditId || createStatus === "saving")}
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
  ), [sortedRecords, columns, limit, idKindLabel, getRecordRowKey, normalizeUserId, duplicateTrackedUserIds,
    normalizeIndustry, isSignageView, collapsedNoteIds, toggleExpandedNote, actionColumnClass, actionButtonClass,
    startEdit, deletingId, savingEditId, createStatus, handleDelete])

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
          <div className="relative min-w-0 flex-1 sm:w-64">
            <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-3 size-4 text-slate-400" />
            <input
              value={search}
              onChange={event => onSearchChange(event.target.value)}
              placeholder="회사명, 사용자 ID, 부서 검색"
              aria-label="회사명, 사용자 ID, 부서 검색"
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
        <table className={`w-full table-auto text-[14px] ${isBondView ? "[&_th]:px-1.5 [&_td]:px-1.5" : ""}`}>
          <thead>
            <tr>
              {columns.map((column) => (
                <th
                  key={column.key}
                  className={`${thClass} ${column.flexible ? "" : "w-px"}`}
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
                    <span aria-hidden="true" className="w-2 text-[10px]">{sortKey === column.key ? (sortDir === "asc" ? "▲" : "▼") : null}</span>
                  </button>
                </th>
              ))}
              <th className={`${thClass} ${actionColumnClass}`}>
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
