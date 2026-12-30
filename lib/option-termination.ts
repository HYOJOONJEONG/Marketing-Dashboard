export function optionCustomerIds(value: unknown): string[] {
  return [...new Set((String(value || "").match(/\bE\d{6}\b/gi) || []).map((id) => id.toUpperCase()))]
}

function dateKey(value: unknown) {
  const digits = String(value || "").replace(/\D/g, "")
  return digits.length === 8 ? digits : digits.length === 6 ? `20${digits}` : ""
}

function latestConfirmed(termination: any) {
  const sheets = Array.isArray(termination?.sheets) ? termination.sheets : []
  const sheet = sheets.find((item: any) => item.id === termination?.currentSheetId) || sheets[0]
  const confirmed = new Map<string, string>()
  for (const row of sheet?.confirmedItems || []) {
    for (const id of optionCustomerIds(row.customerId || row.idCode)) {
      const date = dateKey(row.terminationDate || row.reflectedDate)
      if (!confirmed.has(id) || date > confirmed.get(id)!) confirmed.set(id, date)
    }
  }
  return confirmed
}

function applicableIds(row: any) {
  const applied = optionCustomerIds(row.apply_ids)
  return applied.length ? applied : optionCustomerIds(row.user_id)
}

function removedIds(row: any, confirmed: Map<string, string>) {
  const requested = dateKey(row.request_date)
  return applicableIds(row).filter(id => {
    const ended = confirmed.get(id)
    return ended !== undefined && (!requested || !ended || requested <= ended)
  })
}

export function filterConfirmedOptions(records: any[], termination: any) {
  const confirmed = latestConfirmed(termination)
  if (!confirmed.size) return records
  return records.flatMap((row) => {
    const removed = removedIds(row, confirmed)
    if (!removed.length) return [row]
    const remaining = applicableIds(row).filter(id => !removed.includes(id))
    if (!remaining.length) return []
    return [{ ...row, user_id: remaining.join(", "), ...(row.apply_ids ? { apply_ids: remaining.join(", "), apply_count: String(remaining.length) } : {}) }]
  })
}

export type OptionHistoryEntry = {
  reason?: import("./termination-reasons").OptionRemovalReason
  note?: string
  category: string
  kind: string
  company: string
  department: string
  userId: string
  billingMonth: string
  date: string
  actor: string
  source: "deleted" | "confirmed" | "reported" | "legacy"
}

// Keep the saved business memo, never the requester or contact fields.
export function optionDeletion(row: any, kind: string, actor: string, date: string): OptionHistoryEntry {
  return {
    category: String(row.category_code || "").trim().toUpperCase(),
    kind, company: String(row.company_name || ""), department: String(row.department || ""),
    userId: String(row.apply_ids || row.user_id || ""), billingMonth: String(row.billing_month || ""),
    note: typeof row.note === "string" ? row.note : "",
    date, actor, source: "deleted",
  }
}

// Only explicitly verified removals can be linked to the old ledger. A missing row alone is not proof.
const reportedRemovals = new Map([
  ["signage-e177531a-d359-459f-ab3d-0ca620ec2ed7", "2026-12-29"],
])

export function optionHistory(mock: any, termination: any, priorRows: any[], kindOf: (row: any) => string) {
  const entries: OptionHistoryEntry[] = []
  const recorded = new Set<string>()
  for (const event of mock.optionDeletions ?? []) {
    entries.push(event)
    for (const id of optionCustomerIds(event.userId)) recorded.add(event.category + ":" + id)
  }
  const confirmed = latestConfirmed(termination)
  for (const row of mock.optionRecords) {
    if (row.category_code === "API") continue
    for (const id of removedIds(row, confirmed)) {
      const day = confirmed.get(id)!
      const date = day ? [day.slice(0, 4), day.slice(4, 6), day.slice(6)].join("-") : ""
      entries.push({ ...optionDeletion(row, kindOf(row), "", date), source: "confirmed", userId: id })
    }
  }
  const priorByUser = new Map<string, any>()
  for (const row of priorRows) {
    const date = reportedRemovals.get(row.record_id)
    if (date) entries.push({ ...optionDeletion(row, kindOf(row), "", date), source: "reported" })
    if ((row.category_code === "SOFR" || row.category_code === "INDEX") && kindOf(row) === "contract") {
      for (const id of applicableIds(row)) {
        const key = row.category_code + ":" + id
        // A legacy marker has no record ID to distinguish multiple original contracts.
        priorByUser.set(key, priorByUser.has(key) ? null : row)
      }
    }
  }
  for (const [category, ids] of [["SOFR", mock.sofrDeletedUserIds], ["INDEX", mock.indexDeletedUserIds]] as const) {
    if (!Array.isArray(ids)) continue
    for (const id of new Set(ids.map(value => String(value).trim().toUpperCase()).filter(Boolean))) {
      if (recorded.has(category + ":" + id)) continue
      const row = priorByUser.get(category + ":" + id)
      const entry = optionDeletion(row || { category_code: category }, "contract", "", "")
      entries.push({ ...entry, source: "legacy", userId: id })
    }
  }
  // Date-only records refer to Korean calendar days, not midnight UTC.
  const time = (value: string) => Date.parse(value.length === 10 ? value + "T00:00:00+09:00" : value) || 0
  return entries.sort((a, b) => time(b.date) - time(a.date))
}

export function buildOptionLabels(records: any[], labels: Record<string, string>, includeInactive = false) {
  const result: Record<string, string[]> = {}
  for (const row of records) {
    if (row.category_code === "API" || (!includeInactive && row.category_code !== "BOND" && Number(row.is_active) !== 1)) continue
    const label = labels[row.category_code] || row.category_name_ko
    if (!label) continue
    for (const id of [...optionCustomerIds(row.user_id), ...optionCustomerIds(row.apply_ids)]) {
      const values = result[id] || (result[id] = [])
      if (!values.includes(label)) values.push(label)
    }
  }
  return result
}
