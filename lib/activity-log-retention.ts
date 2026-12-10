const RETENTION_MS = 365 * 24 * 60 * 60 * 1000

export function retainActivityLogs<T extends { createdAt: string }>(rows: T[], now = Date.now()) {
  const cutoff = now - RETENTION_MS
  return rows.filter(row => Date.parse(row.createdAt) >= cutoff)
}
