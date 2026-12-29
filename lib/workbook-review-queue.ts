import { randomUUID } from "node:crypto"
import { readSalesWatchCrmSnapshot, workbookReviewEval as run } from "./shared-db-store"
import { filterCrmCompanyFlags, inspectWorkbook, type ReviewResult } from "./workbook-review"

const uuid = (id: unknown): id is string => typeof id === "string" && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)

// Ephemeral jobs only. No review state is ever included in a workbook revision or commit.
export async function previewReview(actor: string, ...args: Parameters<typeof inspectWorkbook>) {
  try {
    const { review, input } = inspectWorkbook(...args)
    if (!input.length) return review
    const id = randomUUID()
    const queued = run(`
      if redis.call('EXISTS', KEYS[2]) == 0 or redis.call('ZCARD',KEYS[1]) >= 32 then return nil end
      redis.call('HSET',KEYS[3],'actor',ARGV[1],'rows',ARGV[2],'size',ARGV[3],'pendingList',ARGV[4])
      redis.call('EXPIRE',KEYS[3],360)
      redis.call('ZADD',KEYS[1],ARGV[5],ARGV[6])
      redis.call('EXPIRE',KEYS[1],370)
      return 'ok'`, id, [actor, JSON.stringify(input), String(input.length), args[0].contracts ? "0" : "1", String(Date.now()), id])
    if (await Promise.race([queued.catch(() => null), new Promise<null>(resolve => setTimeout(resolve, 1200, null))])) {
      review.ticket = id
    }
    return review
  } catch {
    return undefined
  }
}

export async function claimReview() {
  const now = String(Date.now())
  const id = await run(`
    redis.call('SET',KEYS[2],'1','EX',45)
    return redis.call('ZRANGEBYSCORE',KEYS[1],'-inf',ARGV[1],'LIMIT',0,1)[1]`, "", [now])
  if (!uuid(id)) return null
  const token = randomUUID()
  const rows = await run(`
    local score = redis.call('ZSCORE',KEYS[1],ARGV[1])
    if not score or tonumber(score) > tonumber(ARGV[2]) then return nil end
    local rows = redis.call('HGET',KEYS[3],'rows')
    if not rows then redis.call('ZREM',KEYS[1],ARGV[1]); return nil end
    redis.call('HSET',KEYS[3],'token',ARGV[3])
    redis.call('ZADD',KEYS[1],tonumber(ARGV[2])+85000,ARGV[1])
    return rows`, id, [id, now, token])
  return rows ? { id, token, payload: { kind: "workbook-review-v1", rows: JSON.parse(rows) } } : null
}

// Renew only the active claim, without extending the lifetime of the review data.
export async function renewReview(id: string, token: string) {
  if (!uuid(id) || !uuid(token)) return false
  return !!await run(`
    if redis.call('HGET',KEYS[3],'token') ~= ARGV[2] then return nil end
    redis.call('SET',KEYS[2],'1','EX',45)
    redis.call('ZADD',KEYS[1],ARGV[3],ARGV[1])
    return 'ok'`, id, [id, token, String(Date.now() + 85000)])
}

export async function finishReview(id: string, token: string, result: ReviewResult) {
  if (!uuid(id) || !uuid(token) || !Number.isInteger(result?.checked) || result.checked < 0 ||
      result.checked > 48 || !Array.isArray(result.flags) || result.flags.length > result.checked * 3) return false
  const flags: ReviewResult["flags"] = []
  for (const flag of result.flags) {
    if (!Number.isInteger(flag?.index) || flag.index < 0 || flag.index >= result.checked ||
        !["company", "department", "industry"].includes(flag.field)) return false
    flags.push({ index: flag.index, field: flag.field })
  }
  let verified: ReviewResult = { checked: result.checked, flags }
  if (flags.some(flag => flag.field === "company")) {
    try {
      const raw = await run(`
        if redis.call('HGET',KEYS[3],'token') ~= ARGV[1] then return nil end
        return redis.call('HGET',KEYS[3],'rows')`, id, [token])
      if (!raw) return false
      const snapshot = await Promise.race([
        readSalesWatchCrmSnapshot(),
        new Promise<null>(resolve => setTimeout(resolve, 3000, null)),
      ])
      verified = filterCrmCompanyFlags(verified, JSON.parse(raw), snapshot?.records)
    } catch {
      verified.crmUnavailable = true
    }
  }
  return !!await run(`
    if redis.call('HGET',KEYS[3],'token') ~= ARGV[2] then return nil end
    if tonumber(redis.call('HGET',KEYS[3],'size')) < tonumber(ARGV[3]) then return nil end
    redis.call('HDEL',KEYS[3],'rows','token')
    redis.call('HSET',KEYS[3],'result',ARGV[4])
    redis.call('ZREM',KEYS[1],ARGV[1])
    return 'ok'`, id, [id, token, String(result.checked), JSON.stringify(verified)])
}

export async function readReview(id: string, actor: string, canEditPending: boolean) {
  if (!uuid(id)) return { state: "unavailable" }
  const raw = await run(`
    if redis.call('HGET',KEYS[3],'actor') ~= ARGV[1] then return nil end
    if redis.call('HGET',KEYS[3],'pendingList') == '1' and ARGV[2] ~= '1' then return nil end
    return redis.call('HGET',KEYS[3],'result') or 'waiting'`, id, [actor, canEditPending ? "1" : "0"])
  if (!raw) return { state: "unavailable" }
  return raw === "waiting" ? { state: raw } : { state: "done", result: JSON.parse(raw) as ReviewResult }
}
