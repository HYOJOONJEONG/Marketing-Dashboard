const seoulDate = new Intl.DateTimeFormat("sv-SE", {
  year: "numeric", month: "2-digit", day: "2-digit", timeZone: "Asia/Seoul",
})
const oneDay = 86_400_000

export function sheetLabels(items: { id: string; at: string }[]) {
  const groups = new Map<string, string[]>()
  for (const item of [...items].sort((a,b) => Date.parse(a.at) - Date.parse(b.at))) {
    const day = seoulDate.format(new Date(item.at)).replace(/-/g, ".")
    const ids = groups.get(day) ?? []
    ids.push(item.id)
    groups.set(day, ids)
  }
  const labels = new Map<string, string>()
  for (const [day, ids] of groups) ids.forEach((id,i) => labels.set(id, ids.length > 1 ? `${day} (${i+1})` : day))
  return labels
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
