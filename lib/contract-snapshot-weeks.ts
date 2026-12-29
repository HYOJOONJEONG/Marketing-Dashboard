const seoulDate = new Intl.DateTimeFormat("sv-SE", {
  year: "numeric", month: "2-digit", day: "2-digit", timeZone: "Asia/Seoul",
})
const oneDay = 86_400_000

type TabGroup = "contracts" | "pending"
type Tab = { id: string; at: string; tabNames?: Partial<Record<TabGroup, string>> }

export function sheetLabels(items: Tab[], group: TabGroup = "contracts") {
  const groups = new Map<string, string[]>()
  for (const item of [...items].sort((a,b) => Date.parse(a.at) - Date.parse(b.at))) {
    const day = seoulDate.format(new Date(item.at)).replace(/-/g, ".")
    const ids = groups.get(day) ?? []
    ids.push(item.id)
    groups.set(day, ids)
  }
  const labels = new Map<string, string>()
  for (const [day, ids] of groups) ids.forEach((id,i) => labels.set(id, ids.length > 1 ? `${day} (${i+1})` : day))
  for (const item of items) {
    const name = item.tabNames?.[group]
    if (name) labels.set(item.id, name)
  }
  return labels
}

// Keep custom names distinct from automatically numbered dates and importer sheet names.
export function sheetNameError(name: string, others: Iterable<string>) {
  if (!name) return "시트 이름을 입력해주세요."
  if (name.length > 31) return "시트 이름은 31자까지 입력할 수 있습니다."
  if (/[\\/:*?[\]\x00-\x1f\ufffe\uffff]|^'|'$/u.test(name))
    return "시트 이름에 \\ / : * ? [ ] 또는 양끝의 작은따옴표를 사용할 수 없습니다."
  const key = name.replace(/\s/g, "").toUpperCase()
  if (/^(현재목록|변경이력|HISTORY|해지·청구보류|(신규계약|해지|청구보류)(리스트)?|(?:20)?\d{2}[.-]\d{2}[.-]\d{2}(\(\d+\))?)$/.test(key))
    return "목록명과 날짜 형식은 자동 시트용입니다. 다른 이름을 입력해주세요."
  for (const other of others) {
    if (other.toUpperCase() === name.toUpperCase()) return "같은 이름의 시트가 있습니다."
  }
  return ""
}

export function snapshotWeek(at: string) {
  const date = new Date(at)
  if (Number.isNaN(date.getTime())) return null
  const [year, month, day] = seoulDate.format(date).split("-").map(Number)
  const calendarDay = new Date(Date.UTC(year, month - 1, day))
  const monday = new Date(calendarDay.getTime() - ((calendarDay.getUTCDay() + 6) % 7) * oneDay)
  const sunday = new Date(monday.getTime() + 6 * oneDay)
  const thursday = new Date(monday.getTime() + 3 * oneDay)
  const weekYear = thursday.getUTCFullYear()
  const week = Math.ceil(((thursday.getTime() - Date.UTC(weekYear, 0, 1)) / oneDay + 1) / 7)
  const short = (value: Date) => `${value.getUTCMonth() + 1}.${value.getUTCDate()}`
  return { key: monday.toISOString().slice(0, 10), label: `${weekYear}년 ${week}주차 (${short(monday)} ~ ${short(sunday)})` }
}

export function groupSnapshotsByWeek<T extends { at: string }>(snapshots: T[]) {
  const weeks = new Map<string, { key: string; label: string; snapshots: T[] }>()
  for (const item of [...snapshots].sort((a, b) => Date.parse(b.at) - Date.parse(a.at))) {
    const week = snapshotWeek(item.at) ?? { key: "unknown", label: "날짜 미확인" }
    const bucket = weeks.get(week.key)
    if (bucket) bucket.snapshots.push(item)
    else weeks.set(week.key, { ...week, snapshots: [item] })
  }
  return Array.from(weeks.values())
}
