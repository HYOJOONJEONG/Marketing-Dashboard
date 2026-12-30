import crypto from "crypto"
import { gzipSync, gunzipSync } from "node:zlib"
import type { AuditBatch } from "./workbook-audit"
import fs from "fs/promises"
import path from "path"
import { redisCommand } from "@/lib/redis-client"
import { CONTRACT_SELECTION_CAS, mergeContractSelectionJson, appendContractHistory } from "@/lib/contract-weekly-selection"
import { buildSalesWatchCrmIndex, type SalesWatchCrmIndex } from "@/lib/sales-watch-crm-index"

const DEFAULT_STORE_PATH = path.join(process.cwd(), "data", "shared-kv-store.json")
const CENTRAL_DB_API_URL = process.env.CENTRAL_DB_API_URL?.trim() || ""
const CENTRAL_DB_API_TOKEN = process.env.CENTRAL_DB_API_TOKEN?.trim() || ""
const SHARED_KV_API_KEY = process.env.SHARED_KV_API_KEY?.trim() || CENTRAL_DB_API_TOKEN
const CENTRAL_DB_SOURCE = process.env.CENTRAL_DB_SOURCE?.trim() || "unknown-client"
const KV_REST_API_URL =
  process.env.KV_REST_API_URL?.trim() ||
  process.env.UPSTASH_REDIS_REST_URL?.trim() ||
  ""
const KV_REST_API_TOKEN =
  process.env.KV_REST_API_TOKEN?.trim() ||
  process.env.UPSTASH_REDIS_REST_TOKEN?.trim() ||
  ""
const REDIS_URL = process.env.REDIS_URL?.trim() || ""
const SHARED_DB_READ_ONLY = process.env.SHARED_DB_READ_ONLY === "1"
export function salesWatchQueueEval(script:string,args:string[]) {
  return runQueueScript(script, ["saleswatch:{pull}:jobs","saleswatch:{pull}:pending"], args)
}

export function workbookReviewEval(script: string, ticket: string, args: string[]) {
  return runQueueScript(script, ["workbook:{review}:pending", "workbook:{review}:online", "workbook:{review}:job:" + ticket], args)
}

async function runQueueScript(script: string, keys: string[], args: string[]) {
  if(process.env.VERCEL!=="1" || SHARED_DB_READ_ONLY) throw Error("Queue disabled")
  const cmd=["EVAL",script,String(keys.length),...keys,...args]
  if(kvConfigured()) return kvCommand<string|null>(cmd)
  if(redisConfigured()) return redisCommand<string|null>(REDIS_URL,cmd)
  throw Error("Queue storage unavailable")
}
const SHARED_DB_REQUIRE_CENTRAL = process.env.SHARED_DB_REQUIRE_CENTRAL === "1"
const SHARED_DB_ALLOW_SEED =
  process.env.SHARED_DB_ALLOW_SEED == null
    ? process.env.VERCEL !== "1"
    : process.env.SHARED_DB_ALLOW_SEED !== "0"
const SHARED_DB_ALLOW_REMOTE_WRITE_FROM_LOCAL = process.env.SHARED_DB_ALLOW_REMOTE_WRITE_FROM_LOCAL === "1"
const CENTRAL_DB_TIMEOUT_MS = Number(process.env.CENTRAL_DB_TIMEOUT_MS || (process.env.VERCEL === "1" ? 5000 : 1500))
const AUDIT_SNAPSHOT_LIMIT = Math.max(0, Number(process.env.SHARED_KV_AUDIT_SNAPSHOT_LIMIT || 20000))
const AUDIT_RETAIN_LIMIT = Math.max(20, Math.min(500, Number(process.env.SHARED_KV_AUDIT_RETAIN_LIMIT || 200)))

const STORE_KEYS = {
  dashboard: "dashboard_state",
  dashboardUi: "dashboard_ui",
  dashboardCurrentYear: "dashboard_current_year",
  dashboardYears: "dashboard_years",
  dashboardAvailableYears: "dashboard_available_years",
  dashboardDailyReport: "dashboard_daily_report",
  dailyJournal: "dashboard_daily_journal",
  dashboardWeeklyReport: "dashboard_weekly_report",
  dashboardContracts: "dashboard_contracts",
  dashboardContractDeletions: "dashboard_contract_deletions",
  dashboardContractHistory: "dashboard_contract_history",
  dashboardContractUploads: "dashboard_contract_uploads",
  workbookAudit: "dashboard_workbook_audit",
  dashboardTypeAnalysis: "dashboard_type_analysis",
  dashboardCollection: "dashboard_collection",
  dashboardTermination: "dashboard_termination",
  dashboardPaidOptionSourceColumns: "dashboard_paid_option_source_columns",
  options: "options_mock",
  auth: "auth_system",
  annualReports: "dashboard_annual_reports",
  salesWatchCrm: "sales_watch_crm_snapshot",
} as const

type SharedKey = (typeof STORE_KEYS)[keyof typeof STORE_KEYS]

type WriteAuditMeta = {
  menuLabel?: string
  changeLabel?: string
}

export type SalesWatchCrmRecord = {
  company: string
  department: string
  industry: string
  customerCategory: string
  product: string
  recordCount: number
}

export type SalesWatchCrmSnapshot = {
  schemaVersion: 1
  importedAt: string
  sourceFileName: string
  sourceRowCount: number
  companyCount: number
  departmentPairCount: number
  missingDepartmentCount: number
  quantitySource: "explicit" | "row-count"
  records: SalesWatchCrmRecord[]
  matchIndex?: SalesWatchCrmIndex
}

const DASHBOARD_SLICE_KEYS = {
  ui: STORE_KEYS.dashboardUi,
  currentYear: STORE_KEYS.dashboardCurrentYear,
  years: STORE_KEYS.dashboardYears,
  availableYears: STORE_KEYS.dashboardAvailableYears,
  dailyReport: STORE_KEYS.dashboardDailyReport,
  weeklyReport: STORE_KEYS.dashboardWeeklyReport,
  contracts: STORE_KEYS.dashboardContracts,
  typeAnalysis: STORE_KEYS.dashboardTypeAnalysis,
  collection: STORE_KEYS.dashboardCollection,
  termination: STORE_KEYS.dashboardTermination,
  paidOptionSourceColumns: STORE_KEYS.dashboardPaidOptionSourceColumns,
} as const

type DashboardTopLevelKey = keyof typeof DASHBOARD_SLICE_KEYS

type StoreShape = {
  kv_store: Record<string, { value: string; updated_at: string }>
  kv_audit_log: Array<{
    id: number
    key: string
    actor: string
    action: string
    summary?: string
    menu_label?: string
    change_label?: string
    value_snapshot?: string
    prev_hash?: string
    row_hash?: string
    created_at: string
  }>
}

let writeQueue: Promise<void> = Promise.resolve()

function ensureWritableStoreConfigured() {
  if (SHARED_DB_REQUIRE_CENTRAL && !CENTRAL_DB_API_URL && !kvConfigured() && !redisConfigured()) {
    throw new Error("Persistent DB is not configured for writes. Configure Redis or KV environment variables.")
  }
}

function shouldBlockRemoteWriteFromLocal() {
  const isLocalRuntime = process.env.NODE_ENV !== "production" && process.env.VERCEL !== "1"
  const hasRemoteWritableStore = Boolean(CENTRAL_DB_API_URL) || kvConfigured() || redisConfigured()
  return isLocalRuntime && hasRemoteWritableStore && !SHARED_DB_ALLOW_REMOTE_WRITE_FROM_LOCAL
}

export function getSharedDbEnvironmentStatus() {
  const isLocalRuntime = process.env.NODE_ENV !== "production" && process.env.VERCEL !== "1"
  const hasCentralApi = Boolean(CENTRAL_DB_API_URL)
  const hasKv = kvConfigured()
  const hasRedis = redisConfigured()
  const hasRemoteStore = hasCentralApi || hasKv || hasRedis
  const writeBlockedFromLocal = shouldBlockRemoteWriteFromLocal()
  const canWrite = !SHARED_DB_READ_ONLY && (!isLocalRuntime || !writeBlockedFromLocal)

  return {
    isLocalRuntime,
    hasCentralApi,
    hasKv,
    hasRedis,
    hasRemoteStore,
    readOnly: SHARED_DB_READ_ONLY || writeBlockedFromLocal,
    canWrite,
    source: CENTRAL_DB_SOURCE,
    label: isLocalRuntime
      ? writeBlockedFromLocal || SHARED_DB_READ_ONLY
        ? "로컬 읽기전용"
        : "로컬 쓰기 가능"
      : canWrite
        ? "운영 DB 연결"
        : "운영 읽기전용",
    tone: isLocalRuntime
      ? writeBlockedFromLocal || SHARED_DB_READ_ONLY
        ? "safe"
        : "warn"
      : canWrite
        ? "live"
        : "muted",
  } as const
}

export function isSharedDbSeedingAllowed() {
  return SHARED_DB_ALLOW_SEED
}

function kvConfigured() {
  return Boolean(KV_REST_API_URL && KV_REST_API_TOKEN)
}

function redisConfigured() {
  return Boolean(REDIS_URL)
}

async function kvCommand<T = unknown>(command: unknown[]) {
  const resp = await fetch(`${KV_REST_API_URL.replace(/\/$/, "")}/pipeline`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${KV_REST_API_TOKEN}`,
      "content-type": "application/json",
    },
    body: JSON.stringify([command]),
    cache: "no-store",
  })
  if (!resp.ok) throw new Error(`KV command failed (${resp.status})`)
  const json = await resp.json()
  const first = Array.isArray(json) ? json[0] : null
  if (first?.error) throw new Error(String(first.error))
  return first?.result as T
}

async function kvPipeline(commands: unknown[][]) {
  const resp = await fetch(`${KV_REST_API_URL.replace(/\/$/, "")}/pipeline`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${KV_REST_API_TOKEN}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(commands),
    cache: "no-store",
  })
  if (!resp.ok) throw new Error(`KV pipeline failed (${resp.status})`)
  const json = await resp.json()
  if (!Array.isArray(json)) throw new Error("Invalid KV pipeline response")
  const failed = json.find((item) => item?.error)
  if (failed?.error) throw new Error(String(failed.error))
  return json
}

function kvValueKey(key: SharedKey) {
  return `shared-kv:value:${key}`
}

function buildCentralApiHeaders(extra?: Record<string, string>) {
  const authHeaders: Record<string, string> = {
    ...(extra || {}),
  }
  if (SHARED_KV_API_KEY) {
    authHeaders["x-api-key"] = SHARED_KV_API_KEY
    authHeaders.authorization = `Bearer ${SHARED_KV_API_KEY}`
  }
  if (CENTRAL_DB_API_TOKEN) {
    authHeaders["x-central-token"] = CENTRAL_DB_API_TOKEN
  }
  return Object.keys(authHeaders).length ? authHeaders : undefined
}

async function fetchWithTimeout(input: string, init?: RequestInit) {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), CENTRAL_DB_TIMEOUT_MS)
  try {
    return await fetch(input, {
      ...init,
      signal: controller.signal,
    })
  } finally {
    clearTimeout(timeout)
  }
}

function resolveStorePath() {
  const envPath = process.env.SHARED_DB_PATH?.trim()
  if (!envPath) return DEFAULT_STORE_PATH
  if (envPath.toLowerCase().endsWith(".json")) return path.resolve(envPath)
  return path.join(path.resolve(envPath), "shared-kv-store.json")
}

async function loadStore(): Promise<StoreShape> {
  const storePath = resolveStorePath()
  await fs.mkdir(path.dirname(storePath), { recursive: true })
  try {
    const raw = await fs.readFile(storePath, "utf8")
    const parsed = JSON.parse(raw.replace(/^\uFEFF/, ""))
    const kv = parsed?.kv_store && typeof parsed.kv_store === "object" ? parsed.kv_store : {}
    const audit = Array.isArray(parsed?.kv_audit_log) ? parsed.kv_audit_log : []
    return { kv_store: kv, kv_audit_log: audit }
  } catch {
    return { kv_store: {}, kv_audit_log: [] }
  }
}

async function saveStore(store: StoreShape) {
  const storePath = resolveStorePath()
  await fs.mkdir(path.dirname(storePath), { recursive: true })
  await fs.writeFile(storePath, JSON.stringify(store), "utf8")
}

function nextAuditId(store: StoreShape) {
  return store.kv_audit_log.reduce((max, row) => Math.max(max, Number(row.id || 0)), 0) + 1
}

function lastHash(store: StoreShape) {
  return String(store.kv_audit_log[store.kv_audit_log.length - 1]?.row_hash || "")
}

function buildHash(prevHash: string, key: string, actor: string, action: string, size: number, now: string) {
  return crypto.createHash("sha256").update(`${prevHash}|${key}|${actor}|${action}|${size}|${now}`).digest("hex")
}

function makeAuditSnapshot(value: string) {
  if (!AUDIT_SNAPSHOT_LIMIT) return ""
  if (value.length > AUDIT_SNAPSHOT_LIMIT) return ""
  return value
}

function trimAuditLog(store: StoreShape) {
  if (store.kv_audit_log.length > AUDIT_RETAIN_LIMIT) {
    store.kv_audit_log = store.kv_audit_log.slice(-AUDIT_RETAIN_LIMIT)
  }
}

function defaultMenuLabelByKey(key: SharedKey) {
  if (key === STORE_KEYS.dashboard) return "Dashboard"
  if (key === STORE_KEYS.options) return "Options"
  if (key === STORE_KEYS.auth) return "Auth"
  return "System"
}

function defaultChangeLabelByKey(key: SharedKey) {
  if (key === STORE_KEYS.dashboard) return "Save dashboard state"
  if (key === STORE_KEYS.options) return "Save options data"
  if (key === STORE_KEYS.auth) return "Save auth system"
  return "Save data"
}

function parseJsonObject<T>(raw: string | null): T | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw.replace(/^\uFEFF/, "")) as T
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null
    return parsed
  } catch {
    return null
  }
}

function parseJsonValue<T>(raw: string | null): T | null {
  if (!raw) return null
  try {
    return JSON.parse(raw.replace(/^\uFEFF/, "")) as T
  } catch {
    return null
  }
}

async function readRawValue(key: SharedKey) {
  if (kvConfigured() && !CENTRAL_DB_API_URL) {
    const value = await kvCommand<string | null>(["GET", kvValueKey(key)])
    return value == null ? null : String(value)
  }

  if (redisConfigured() && !CENTRAL_DB_API_URL) {
    const value = await redisCommand<string | null>(REDIS_URL, ["GET", kvValueKey(key)])
    return value == null ? null : String(value)
  }

  if (CENTRAL_DB_API_URL) {
    try {
      const baseUrl = CENTRAL_DB_API_URL.replace(/\/$/, "")
      const sharedUrl = `${baseUrl}/api/shared-kv?key=${encodeURIComponent(key)}`
      const sharedResp = await fetchWithTimeout(sharedUrl, {
        headers: buildCentralApiHeaders(),
        cache: "no-store",
      })
      if (sharedResp.ok) {
        const json = await sharedResp.json().catch(() => null)
        if (json?.ok && json.value != null) return String(json.value)
      }

      // Backward-compatible read-only mode for the current production app,
      // which exposes dashboard/options APIs but may not expose /api/shared-kv yet.
      const legacyPathByKey: Partial<Record<SharedKey, string>> = {
        [STORE_KEYS.dashboard]: "/api/dashboard",
        [STORE_KEYS.options]: "/api/options",
        [STORE_KEYS.auth]: "/api/auth/session",
      }
      const legacyPath = legacyPathByKey[key]
      if (legacyPath) {
        const legacyResp = await fetchWithTimeout(`${baseUrl}${legacyPath}`, {
          headers: buildCentralApiHeaders(),
          cache: "no-store",
        })
        if (legacyResp.ok) {
          const legacyJson = await legacyResp.json().catch(() => null)
          if (legacyJson != null) return JSON.stringify(legacyJson)
        }
      }
    } catch (error) {
      if (SHARED_DB_REQUIRE_CENTRAL) {
        throw error
      }
    }
    if (SHARED_DB_REQUIRE_CENTRAL) return null
  }

  const store = await loadStore()
  return store.kv_store[key]?.value ?? null
}

async function readRawValues(keys: SharedKey[]) {
  const uniqueKeys = keys.filter((key, index, array) => array.indexOf(key) === index)
  const result = new Map<SharedKey, string | null>()
  if (!uniqueKeys.length) return result

  if (kvConfigured() && !CENTRAL_DB_API_URL) {
    const rows = await kvPipeline(uniqueKeys.map((key) => ["GET", kvValueKey(key)]))
    uniqueKeys.forEach((key, index) => {
      const value = rows[index]?.result
      result.set(key, value == null ? null : String(value))
    })
    return result
  }

  if (redisConfigured() && !CENTRAL_DB_API_URL) {
    const values = await redisCommand<Array<string | null>>(REDIS_URL, ["MGET", ...uniqueKeys.map(kvValueKey)])
    uniqueKeys.forEach((key, index) => {
      const value = values?.[index]
      result.set(key, value == null ? null : String(value))
    })
    return result
  }

  if (!CENTRAL_DB_API_URL) {
    const store = await loadStore()
    uniqueKeys.forEach((key) => {
      result.set(key, store.kv_store[key]?.value ?? null)
    })
    return result
  }

  await Promise.all(
    uniqueKeys.map(async (key) => {
      result.set(key, await readRawValue(key))
    }),
  )
  return result
}

async function writeRawValue(key: SharedKey, raw: string, meta?: WriteAuditMeta, deletedContractIds: string[] = [], expected?: string | null) {
  ensureWritableStoreConfigured()
  const menuLabel = String(meta?.menuLabel || defaultMenuLabelByKey(key))
  const changeLabel = String(meta?.changeLabel || defaultChangeLabelByKey(key))

  if (SHARED_DB_READ_ONLY) {
    throw new Error("Shared DB is mounted read-only in this environment.")
  }

  if (shouldBlockRemoteWriteFromLocal()) {
    throw new Error(
      "Remote shared DB writes are blocked in local development. Set SHARED_DB_ALLOW_REMOTE_WRITE_FROM_LOCAL=1 only if you intentionally want local changes to affect the shared production data.",
    )
  }

  if (expected !== undefined && !CENTRAL_DB_API_URL && (kvConfigured() || redisConfigured())) {
    const script = "if (redis.call('GET',KEYS[1]) or '') ~= ARGV[1] then return 0 end; redis.call('SET',KEYS[1],ARGV[2]); return 1"
    const command = ["EVAL", script, 1, kvValueKey(key), expected ?? "", raw]
    const saved = kvConfigured() ? await kvCommand<number>(command) : await redisCommand<number>(REDIS_URL, command)
    if (saved !== 1) throw new OptionConflictError()
    return
  }

  if (kvConfigured() && !CENTRAL_DB_API_URL) {
    await kvCommand(["SET", kvValueKey(key), raw])
    return
  }

  if (redisConfigured() && !CENTRAL_DB_API_URL) {
    await redisCommand(REDIS_URL, ["SET", kvValueKey(key), raw])
    return
  }

  if (CENTRAL_DB_API_URL) {
    try {
      const url = `${CENTRAL_DB_API_URL.replace(/\/$/, "")}/api/shared-kv`
      const resp = await fetchWithTimeout(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(buildCentralApiHeaders({ "content-type": "application/json" }) || {}),
        },
        body: JSON.stringify({
          key,
          value: raw,
          actor: CENTRAL_DB_SOURCE,
          menuLabel,
          changeLabel,
          ...(key === STORE_KEYS.dashboardContracts ? { deletedContractIds } : {}),
        }),
        cache: "no-store",
      })
      if (!resp.ok) throw new Error(`central db write failed (${resp.status})`)
      return
    } catch (error) {
      if (SHARED_DB_REQUIRE_CENTRAL) {
        throw error
      }
    }
  }

  const pending = writeQueue.then(async () => {
    const now = new Date().toISOString()
    const store = await loadStore()
    if (expected !== undefined && (store.kv_store[key]?.value ?? null) !== expected) throw new OptionConflictError()
    const prevHash = lastHash(store)
    const rowHash = buildHash(prevHash, key, CENTRAL_DB_SOURCE, "upsert", raw.length, now)
    store.kv_store[key] = { value: raw, updated_at: now }
    store.kv_audit_log.push({
      id: nextAuditId(store),
      key,
      actor: CENTRAL_DB_SOURCE,
      action: "upsert",
      summary: `${menuLabel} > ${changeLabel}`,
      menu_label: menuLabel,
      change_label: changeLabel,
      value_snapshot: makeAuditSnapshot(raw),
      prev_hash: prevHash,
      row_hash: rowHash,
      created_at: now,
    })
    trimAuditLog(store)
    await saveStore(store)
  })
  writeQueue = pending.catch(() => undefined)
  await pending
}

async function writeRawValues(entries: Array<readonly [SharedKey, string]>, meta?: WriteAuditMeta, deletedContractIds: string[] = [], appendContractOnly = false) {
  const uniqueEntries = Array.from(
    entries.reduce((map, [key, raw]) => map.set(key, raw), new Map<SharedKey, string>()).entries(),
  )
  if (!uniqueEntries.length) return

  ensureWritableStoreConfigured()
  if (SHARED_DB_READ_ONLY) {
    throw new Error("Shared DB is mounted read-only in this environment.")
  }
  if (shouldBlockRemoteWriteFromLocal()) {
    throw new Error(
      "Remote shared DB writes are blocked in local development. Set SHARED_DB_ALLOW_REMOTE_WRITE_FROM_LOCAL=1 only if you intentionally want local changes to affect the shared production data.",
    )
  }

  const contractsEntry = uniqueEntries.find(([key]) => key === STORE_KEYS.dashboardContracts)
  if (contractsEntry && !CENTRAL_DB_API_URL && (kvConfigured() || redisConfigured())) {
    for (let attempt = 0; attempt < 8; attempt++) {
      const snapshot = await readRawValues([STORE_KEYS.dashboardContracts, STORE_KEYS.dashboardContractDeletions, STORE_KEYS.dashboardContractHistory])
      const current = snapshot.get(STORE_KEYS.dashboardContracts) ?? null
      const deletedRaw = snapshot.get(STORE_KEYS.dashboardContractDeletions) ?? null
      const deleted = Array.from(new Set<string>([...JSON.parse(deletedRaw || "[]"), ...deletedContractIds]))
      let incoming = contractsEntry[1]
      if (appendContractOnly && current) {
        const [row] = JSON.parse(incoming)
        const existing: Array<{ id: string; idCode: string }> = JSON.parse(current)
        if (existing.some(previous => previous.id === row.id)) return
        const normalizeCode = (code: unknown) => String(code ?? "").replace(/\s+/g, "").toUpperCase()
        if (existing.some(previous => normalizeCode(previous.idCode) === normalizeCode(row.idCode))) {
          throw new Error("중복된 ID가 존재합니다.")
        }
        incoming = JSON.stringify([row])
      }
      const merged = mergeContractSelectionJson(current, incoming, deleted)
      const guardedEntries = [
        [STORE_KEYS.dashboardContracts, merged] as const,
        [STORE_KEYS.dashboardContractDeletions, JSON.stringify(deleted)] as const,
        [STORE_KEYS.dashboardContractHistory, appendContractHistory(
          snapshot.get(STORE_KEYS.dashboardContractHistory) ?? null, current, merged, meta?.changeLabel || "Save contracts",
        )] as const,
        ...uniqueEntries.filter(([key]) => key !== STORE_KEYS.dashboardContracts),
      ]
      const command = ["EVAL", CONTRACT_SELECTION_CAS, guardedEntries.length,
        ...guardedEntries.map(([key]) => kvValueKey(key)), current ?? "", deletedRaw ?? "",
        ...guardedEntries.map(([, raw]) => raw)]
      const saved = kvConfigured()
        ? await kvCommand<number>(command)
        : await redisCommand<number>(REDIS_URL, command)
      if (saved === 1) return
    }
    throw new Error("다른 사용자가 계약을 수정 중입니다. 잠시 후 다시 저장해주세요.")
  }

  if (kvConfigured() && !CENTRAL_DB_API_URL) {
    await kvPipeline(uniqueEntries.map(([key, raw]) => ["SET", kvValueKey(key), raw]))
    return
  }

  if (redisConfigured() && !CENTRAL_DB_API_URL) {
    await redisCommand(REDIS_URL, ["MSET", ...uniqueEntries.flatMap(([key, raw]) => [kvValueKey(key), raw])])
    return
  }

  if (CENTRAL_DB_API_URL) {
    await Promise.all(uniqueEntries.map(([key, raw]) => writeRawValue(key, raw, meta, deletedContractIds)))
    return
  }

  writeQueue = writeQueue.catch(() => undefined).then(async () => {
    const store = await loadStore()
    const deleted = Array.from(new Set<string>([
      ...JSON.parse(store.kv_store[STORE_KEYS.dashboardContractDeletions]?.value || "[]"), ...deletedContractIds,
    ]))
    if (contractsEntry) {
      store.kv_store[STORE_KEYS.dashboardContractDeletions] = {
        value: JSON.stringify(deleted), updated_at: new Date().toISOString(),
      }
    }
    for (const [key, incomingRaw] of uniqueEntries) {
      const raw = key === STORE_KEYS.dashboardContracts
        ? mergeContractSelectionJson(store.kv_store[key]?.value ?? null, incomingRaw, deleted)
        : incomingRaw
      const now = new Date().toISOString()
      if (key === STORE_KEYS.dashboardContracts) {
        store.kv_store[STORE_KEYS.dashboardContractHistory] = {
          value: appendContractHistory(store.kv_store[STORE_KEYS.dashboardContractHistory]?.value ?? null,
            store.kv_store[key]?.value ?? null, raw, meta?.changeLabel || "Save contracts"),
          updated_at: now,
        }
      }
      const menuLabel = String(meta?.menuLabel || defaultMenuLabelByKey(key))
      const changeLabel = String(meta?.changeLabel || defaultChangeLabelByKey(key))
      const prevHash = lastHash(store)
      const rowHash = buildHash(prevHash, key, CENTRAL_DB_SOURCE, "upsert", raw.length, now)
      store.kv_store[key] = { value: raw, updated_at: now }
      store.kv_audit_log.push({
        id: nextAuditId(store),
        key,
        actor: CENTRAL_DB_SOURCE,
        action: "upsert",
        summary: `${menuLabel} > ${changeLabel}`,
        menu_label: menuLabel,
        change_label: changeLabel,
        value_snapshot: makeAuditSnapshot(raw),
        prev_hash: prevHash,
        row_hash: rowHash,
        created_at: now,
      })
    }
    trimAuditLog(store)
    await saveStore(store)
  })
  await writeQueue
}

async function seedFromFileIfMissing<T>(key: SharedKey, filePath: string): Promise<T | null> {
  const existing = await readRawValue(key)
  const parsedExisting = parseJsonObject<T>(existing)
  if (parsedExisting) return parsedExisting
  if (!SHARED_DB_ALLOW_SEED) return null

  try {
    const raw = (await fs.readFile(filePath, "utf8")).replace(/^\uFEFF/, "")
    const parsed = parseJsonObject<T>(raw)
    if (!parsed) return null
    await writeRawValue(key, raw)
    return parsed
  } catch {
    return null
  }
}

function parseDashboardSlices<T>(rawValues: Map<SharedKey, string | null>): T | null {
  const sliceEntries = Object.entries(DASHBOARD_SLICE_KEYS)
  const entries = sliceEntries.map(([sliceKey, storeKey]) => {
    const parsed = parseJsonValue<unknown>(rawValues.get(storeKey) ?? null)
    return parsed === null ? null : [sliceKey, parsed] as const
  })
  const filtered = entries.filter(Boolean) as Array<readonly [string, unknown]>
  if (!filtered.length) return null
  return Object.fromEntries(filtered) as T
}

export async function readDashboardStateSlices<T>(
  keys: DashboardTopLevelKey[],
  fallbackFilePath?: string,
  preserveLegacyValues = false,
): Promise<T | null> {
  const uniqueKeys = keys.filter((key, index, array) => DASHBOARD_SLICE_KEYS[key] && array.indexOf(key) === index)
  if (!uniqueKeys.length) return null

  const rawValues = await readRawValues([...uniqueKeys.map((key) => DASHBOARD_SLICE_KEYS[key]), STORE_KEYS.annualReports])
  const annualRaw = rawValues.get(STORE_KEYS.annualReports)
  const entries = uniqueKeys.map((key) => {
    const parsed = parseJsonValue<unknown>(rawValues.get(DASHBOARD_SLICE_KEYS[key]) ?? null)
    return parsed === null ? null : [key, parsed] as const
  })
  const filtered = entries.filter(Boolean) as Array<readonly [string, unknown]>
  if (preserveLegacyValues && filtered.length < uniqueKeys.length) {
    const base = parseJsonObject<Record<string, unknown>>(await readRawValue(STORE_KEYS.dashboard))
    if (base) {
      const merged = Object.fromEntries(filtered)
      for (const key of uniqueKeys) if (!Object.hasOwn(merged, key)) merged[key] = base[key] ?? null
      return overlayAnnualReports(merged, annualRaw, uniqueKeys) as T
    }
  }
  if (filtered.length) return overlayAnnualReports(Object.fromEntries(filtered), annualRaw, uniqueKeys) as T

  const fallback = fallbackFilePath ? await readDashboardState<Record<string, unknown>>(fallbackFilePath) : null
  if (!fallback) return null
  return Object.fromEntries(uniqueKeys.map((key) => [key, fallback[key] ?? null])) as T
}

export async function readDashboardState<T>(fallbackFilePath?: string): Promise<T | null> {
  const rawValues = await readRawValues([STORE_KEYS.dashboard, ...Object.values(DASHBOARD_SLICE_KEYS), STORE_KEYS.annualReports])
  const annualRaw = rawValues.get(STORE_KEYS.annualReports)
  const raw = rawValues.get(STORE_KEYS.dashboard) ?? null
  const base = parseJsonObject<Record<string, unknown>>(raw)
  const sliced = parseDashboardSlices<T>(rawValues)
  if (base && sliced && typeof sliced === "object" && !Array.isArray(sliced)) {
    return overlayAnnualReports({ ...base, ...(sliced as Record<string, unknown>) }, annualRaw) as T
  }
  if (base) return overlayAnnualReports(base, annualRaw) as T
  if (sliced) return overlayAnnualReports(sliced, annualRaw) as T
  const seeded = fallbackFilePath
    ? await seedFromFileIfMissing<Record<string, unknown>>(STORE_KEYS.dashboard, fallbackFilePath)
    : null
  if (seeded) return seeded as T
  return null
}

export async function writeDashboardState(value: unknown, meta?: WriteAuditMeta & { expectedManualVersion?: string }, changedKeys?: DashboardTopLevelKey[], deletedContractIds: string[] = [], appendContractOnly = false) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Dashboard state must be a JSON object.")
  }
  const source = value as Record<string, unknown>
  const targetKeys = Array.isArray(changedKeys) && changedKeys.length
    ? changedKeys.filter((key, index, array) => array.indexOf(key) === index)
    : (Object.keys(DASHBOARD_SLICE_KEYS) as DashboardTopLevelKey[])

  if (targetKeys.includes("dailyReport")) throw new Error("업무일지는 개인별 저장만 가능합니다.")
  const reportKeys = targetKeys.filter((key) => key === "weeklyReport" || key === "typeAnalysis")
  let storedAnnually = false
  if (reportKeys.length) {
    const expectedVersion = meta?.expectedManualVersion
    const snapshot = await readAnnualReportsSnapshot(expectedVersion !== undefined)
    if (expectedVersion !== undefined) {
      const book = snapshot.book
      const current = book ? book.years[String(book.activeYear)]?.data.weeklyReport : JSON.parse(snapshot.guards[0][1] || "null")
      if (current && String(current.manualSaveVersion || current.manualLastSavedAt || "") !== expectedVersion) {
        throw new Error("다른 사용자가 먼저 저장했습니다. 변경 내용을 확인한 뒤 다시 저장해주세요.")
      }
    }
    if (snapshot.book) {
      const book = snapshot.book
      const year = book.activeYear
      const entry = book.years[String(year)]
      if (!entry || entry.closedAt) throw new Error("마감된 연도는 저장할 수 없습니다.")
      for (const key of reportKeys) {
        const patch = source[key] as any
        if (Number(patch?.reportingYear) !== year) throw new Error("보고서 연도가 변경되었거나 마감됐습니다. 새로고침 후 다시 저장해주세요.")
        entry.data[key] = patch
      }
      book.revision++
      await compareAndSetAnnualReports(snapshot.raw, book)
      storedAnnually = true
    } else if (!CENTRAL_DB_API_URL && (kvConfigured() || redisConfigured()) && !targetKeys.includes("contracts")) {
      ensureWritableStoreConfigured()
      if (SHARED_DB_READ_ONLY || shouldBlockRemoteWriteFromLocal()) throw new Error("현재 환경은 데이터 변경을 허용하지 않습니다.")
      const entries = targetKeys.map((key) => [kvValueKey(DASHBOARD_SLICE_KEYS[key]), JSON.stringify(source[key] ?? null)])
      const guardWeekly = expectedVersion !== undefined && targetKeys.includes("weeklyReport")
      const script = "if redis.call('EXISTS',KEYS[1])==1 then return 0 end; if ARGV[#KEYS] and (redis.call('GET',KEYS[tonumber(ARGV[#KEYS])]) or '')~=ARGV[#KEYS+1] then return 0 end; for i=2,#KEYS do redis.call('SET',KEYS[i],ARGV[i-1]) end; return 1"
      const command = ["EVAL", script, entries.length + 1, kvValueKey(STORE_KEYS.annualReports), ...entries.map(([key]) => key), ...entries.map(([, raw]) => raw)]
      if (guardWeekly) command.push(targetKeys.indexOf("weeklyReport") + 2, snapshot.guards[0][1])
      const saved = kvConfigured() ? await kvCommand<number>(command) : await redisCommand<number>(REDIS_URL, command)
      if (saved !== 1) throw new Error("연간 마감 상태가 변경됐습니다. 새로고침 후 저장해주세요.")
      return
    }
  }
  const remainingKeys = storedAnnually ? targetKeys.filter((key) => key !== "weeklyReport" && key !== "typeAnalysis") : targetKeys
  if (!remainingKeys.length) return
  await writeRawValues(
    remainingKeys.map((key) => [DASHBOARD_SLICE_KEYS[key], JSON.stringify(source[key] ?? null)] as const),
    meta,
    deletedContractIds,
    appendContractOnly,
  )
}

// A missing or malformed slice is not an empty team. Never seed a write from a fallback.
export async function readDailySnapshot() {
  const raw = await readRawValue(STORE_KEYS.dashboardDailyReport)
  if (!raw) throw new Error("Daily report unavailable")
  const state = JSON.parse(raw) as import("./daily-report").DailyReportState
  if (!Array.isArray(state?.reports) || state.reports.some(row => !row || typeof row !== "object")) {
    throw new Error("Invalid daily report")
  }
  return { raw, state }
}

const dailyJournalKey = kvValueKey(STORE_KEYS.dailyJournal)
type DailyEvent = import("./daily-save").DailyEvent
const dailyRetention = 365 * 86400000

export async function readDailyJournal(since = Date.now() - dailyRetention) {
  if (CENTRAL_DB_API_URL) throw new Error("Daily journal unavailable")
  const command = ["ZREVRANGEBYSCORE", dailyJournalKey, "+inf", since]
  const rows: string[] = kvConfigured() ? await kvCommand<string[]>(command)
    : redisConfigured() ? await redisCommand<string[]>(REDIS_URL, command)
    : (JSON.parse((await loadStore()).kv_store[STORE_KEYS.dailyJournal]?.value || "[]") as [number,string][])
        .filter(([stamp]) => stamp >= since).map(([,item]) => item)
  return rows.map(item => JSON.parse(gunzipSync(Buffer.from(item, "base64")).toString()) as DailyEvent)
}

// Never read, merge and blindly SET the team. Check the exact input and verify the
// write and activity receipt in the same Redis operation. A stale writer must re-read.
export async function commitDailyEvent(event: DailyEvent, change?: { expected: string; next: string }) {
  ensureWritableStoreConfigured()
  if (CENTRAL_DB_API_URL || SHARED_DB_READ_ONLY || shouldBlockRemoteWriteFromLocal()) throw new Error("Daily writes unavailable")
  const stamp = Date.parse(event.createdAt)
  const packed = gzipSync(JSON.stringify(event)).toString("base64")
  if (kvConfigured() || redisConfigured()) {
    const script = `
      if ARGV[1] ~= '' and redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
      redis.call('ZADD', KEYS[2], ARGV[3], ARGV[4])
      if ARGV[1] ~= '' then
        local saved = redis.pcall('SET', KEYS[1], ARGV[2])
        if saved.err then redis.call('ZREM', KEYS[2], ARGV[4]); return redis.error_reply(saved.err) end
        if redis.call('GET', KEYS[1]) ~= ARGV[2] then return -1 end
      end
      redis.call('ZREMRANGEBYSCORE', KEYS[2], '-inf', ARGV[5])
      if not redis.call('ZSCORE', KEYS[2], ARGV[4]) then return -1 end
      return 1`
    const command = ["EVAL", script, 2, kvValueKey(STORE_KEYS.dashboardDailyReport), dailyJournalKey,
      change?.expected || "", change?.next || "", stamp, packed, stamp - dailyRetention]
    const result = kvConfigured() ? await kvCommand<number>(command) : await redisCommand<number>(REDIS_URL, command)
    if (result === 0) return false
    if (result !== 1) throw new Error("Daily verification failed")
    return true
  }
  const pending = writeQueue.catch(() => undefined).then(async () => {
    const store = await loadStore()
    const live = STORE_KEYS.dashboardDailyReport
    if (!store.kv_store[live]?.value) throw new Error("Daily report unavailable")
    if (change && store.kv_store[live].value !== change.expected) return false
    const previous: [number, string][] = JSON.parse(store.kv_store[STORE_KEYS.dailyJournal]?.value || "[]")
    const journal = JSON.stringify([[stamp, packed], ...previous.filter(([time]) => time > stamp - dailyRetention)])
    if (change) store.kv_store[live] = { value: change.next, updated_at: event.createdAt }
    store.kv_store[STORE_KEYS.dailyJournal] = { value: journal, updated_at: event.createdAt }
    await saveStore(store)
    const written = (await loadStore()).kv_store
    if ((change && written[live]?.value !== change.next) || written[STORE_KEYS.dailyJournal]?.value !== journal) {
      throw new Error("Daily verification failed")
    }
    return true
  })
  writeQueue = pending.then(() => undefined)
  return pending
}

export async function readTerminationWriteSnapshot() {
  const raw = await readRawValue(STORE_KEYS.dashboardTermination)
  return { raw, data: parseJsonObject(raw) }
}

const uploadGuardKeys = [
  STORE_KEYS.dashboardContractUploads, STORE_KEYS.dashboardContracts, STORE_KEYS.dashboardTermination,
  STORE_KEYS.dashboardCollection, STORE_KEYS.dashboard, STORE_KEYS.dashboardContractDeletions,
  STORE_KEYS.dashboardContractHistory,
  STORE_KEYS.annualReports,
] as const

export async function readContractUploadSnapshots() {
  return parseJsonValue<import("@/lib/contract-workbook").ContractSnapshot[]>(await readRawValue(STORE_KEYS.dashboardContractUploads)) ?? []
}

export async function readContractUploadState() {
  const values = await readRawValues([...uploadGuardKeys])
  const raw = Object.fromEntries(uploadGuardKeys.map(key => [key, values.get(key) ?? null])) as Record<typeof uploadGuardKeys[number], string | null>
  const fallback = parseJsonObject<Record<string, unknown>>(raw.dashboard_state) ?? {}
  const state = {
    contracts: parseJsonValue<unknown[]>(raw.dashboard_contracts) ?? fallback.contracts,
    termination: parseJsonObject(raw.dashboard_termination) ?? fallback.termination,
    collection: parseJsonObject(raw.dashboard_collection) ?? fallback.collection,
  }
  return { raw, state, annual: parseJsonObject<import("@/lib/annual-report").AnnualBook>(raw.dashboard_annual_reports),
    snapshots: parseJsonValue<import("@/lib/contract-workbook").ContractSnapshot[]>(raw.dashboard_contract_uploads) ?? [] }
}

const auditRetention = 365 * 86400000
const auditRedisKey = () => kvValueKey(STORE_KEYS.workbookAudit) + ":journal"

export async function readWorkbookAudits(since = 0): Promise<AuditBatch[]> {
  const min = Math.max(since, Date.now() - auditRetention)
  let entries: string[]
  if (kvConfigured() || redisConfigured()) {
    const cmd = ["ZREVRANGEBYSCORE", auditRedisKey(), "+inf", min]
    entries = kvConfigured() ? await kvCommand<string[]>(cmd) : await redisCommand<string[]>(REDIS_URL, cmd)
  } else {
    const values: [number, string][] = JSON.parse(await readRawValue(STORE_KEYS.workbookAudit) || "[]")
    entries = values.filter(([time]) => time >= min).map(([, value]) => value)
  }
  const batches = new Map<string, AuditBatch>()
  for (const entry of entries) {
    const batch: AuditBatch = JSON.parse(gunzipSync(Buffer.from(entry, "base64")).toString())
    // A timed-out client can report an unknown result after Redis has already committed.
    if (!batches.has(batch.batch) || !batch.error) batches.set(batch.batch, batch)
  }
  return [...batches.values()]
}

export async function commitContractUpload(
  expected: Awaited<ReturnType<typeof readContractUploadState>>,
  snapshot: import("@/lib/contract-workbook").ContractSnapshot | null,
  contracts?: unknown[],
  annual?: import("@/lib/annual-report").AnnualBook,
  replaceExisting = false,
  termination?: Record<string, unknown>,
  audit?: AuditBatch,
) {
  ensureWritableStoreConfigured()
  if (SHARED_DB_READ_ONLY || shouldBlockRemoteWriteFromLocal()) throw new Error("현재 환경은 데이터 변경을 허용하지 않습니다.")
  if (CENTRAL_DB_API_URL) throw new Error("현재 중앙 DB 연결은 엑셀 일괄 반영을 지원하지 않습니다.")
  const writes: [SharedKey, string][] = []
  if (snapshot) {
    const archive = JSON.stringify(replaceExisting
      ? expected.snapshots.map(item => item.id === snapshot.id ? snapshot : item)
      : [snapshot, ...expected.snapshots])
    if (Buffer.byteLength(archive) > 6 * 1024 * 1024) throw new Error("스냅샷 보관 용량을 초과했습니다. 기존 백업은 변경되지 않았습니다.")
    writes.push([STORE_KEYS.dashboardContractUploads, archive])
  }
  if (termination) writes.push([STORE_KEYS.dashboardTermination, JSON.stringify(termination)])
  if (annual) writes.push([STORE_KEYS.annualReports, JSON.stringify(annual)])
  if (contracts) {
    const next = JSON.stringify(contracts)
    const removed = snapshot?.cancellations?.filter(row => row.kind === "contracts").map(row => row.id)
    if (removed?.length) {
      const prior = JSON.parse(expected.raw.dashboard_contract_deletions || "[]")
      writes.push([STORE_KEYS.dashboardContractDeletions, JSON.stringify([...new Set([...prior, ...removed])])])
    }
    writes.push([STORE_KEYS.dashboardContracts, next], [
      STORE_KEYS.dashboardContractHistory,
      appendContractHistory(expected.raw.dashboard_contract_history, expected.raw.dashboard_contracts ?? JSON.stringify(expected.state.contracts ?? []), next, "신규계약 엑셀 반영"),
    ])
  }
  return writeUploadBatch(expected, writes, audit)
}

export async function recordWorkbookFailure(audit: AuditBatch) {
  ensureWritableStoreConfigured()
  if (!audit.error || CENTRAL_DB_API_URL || SHARED_DB_READ_ONLY || shouldBlockRemoteWriteFromLocal()) throw new Error("감사 기록 저장 불가")
  return writeUploadBatch(null, [], audit)
}

// Compare revisions before touching either business data or its append-only journal.
async function writeUploadBatch(expected: Awaited<ReturnType<typeof readContractUploadState>> | null,
  writes: [SharedKey, string][], audit?: AuditBatch) {
  const guards = expected ? uploadGuardKeys : []
  const stamp = Date.now()
  const entry = audit ? gzipSync(JSON.stringify(audit)).toString("base64") : ""
  if (kvConfigured() || redisConfigured()) {
    const script = `
      local n = tonumber(ARGV[1])
      local last = #KEYS
      for i=1,n do
        if (redis.call('GET',KEYS[i]) or '') ~= ARGV[i+1] then return 0 end
      end
      if ARGV[#ARGV] ~= '' then
        redis.call('ZADD', KEYS[last], ARGV[#ARGV-2], ARGV[#ARGV])
        redis.call('ZREMRANGEBYSCORE', KEYS[last], '-inf', ARGV[#ARGV-1])
        last = last - 1
      end
      for i=n+1,last do redis.call('SET',KEYS[i],ARGV[i+1]) end
      return 1`
    const command = ["EVAL", script, guards.length + writes.length + (audit ? 1 : 0), ...guards.map(kvValueKey),
      ...writes.map(([key]) => kvValueKey(key)), ...(audit ? [auditRedisKey()] : []),
      guards.length, ...guards.map(key => expected!.raw[key] ?? ""),
      ...writes.map(([, value]) => value), stamp, stamp - auditRetention, entry]
    return (kvConfigured() ? await kvCommand<number>(command) : await redisCommand<number>(REDIS_URL, command)) === 1
  }
  const pending = writeQueue.catch(() => undefined).then(async () => {
    const store = await loadStore()
    if (expected && guards.some(key => (store.kv_store[key]?.value ?? null) !== expected.raw[key])) return false
    if (audit) {
      const previous: [number, string][] = JSON.parse(store.kv_store[STORE_KEYS.workbookAudit]?.value || "[]")
      writes.push([STORE_KEYS.workbookAudit, JSON.stringify([[stamp, entry], ...previous.filter(([t]) => t >= stamp - auditRetention)])])
    }
    const updatedAt = new Date(stamp).toISOString()
    for (const [key, value] of writes) store.kv_store[key] = { value, updated_at: updatedAt }
    await saveStore(store)
    return true
  })
  writeQueue = pending.then(() => undefined)
  return pending
}

export async function writeTerminationDashboardState(expected: string | null, value: Record<string, unknown>, keys: DashboardTopLevelKey[], meta?: WriteAuditMeta) {
  if (!keys.includes("termination") || keys.some(key => key !== "termination" && key !== "ui")) {
    throw new Error("해지 저장 요청 범위가 올바르지 않습니다.")
  }
  if (CENTRAL_DB_API_URL || (!kvConfigured() && !redisConfigured())) {
    await writeDashboardState(value, meta, keys)
    return true
  }
  ensureWritableStoreConfigured()
  if (SHARED_DB_READ_ONLY || shouldBlockRemoteWriteFromLocal()) throw new Error("Shared DB is mounted read-only.")
  const entries = keys.map(key => [kvValueKey(DASHBOARD_SLICE_KEYS[key]), JSON.stringify(value[key] ?? null)] as const)
  const script = "local v=redis.call('GET',KEYS[1]); if (v or '')~=ARGV[1] then return 0 end; for i=2,#KEYS do redis.call('SET',KEYS[i],ARGV[i]) end; return 1"
  const command = ["EVAL", script, entries.length + 1, kvValueKey(STORE_KEYS.dashboardTermination),
    ...entries.map(([key]) => key), expected ?? "", ...entries.map(([, raw]) => raw)]
  return (kvConfigured() ? await kvCommand<number>(command) : await redisCommand<number>(REDIS_URL, command)) === 1
}

export async function readAnnualReportsSnapshot(includeLegacyGuards = false) {
  const snapshot = await readRawValues(includeLegacyGuards ? [STORE_KEYS.annualReports, STORE_KEYS.dashboardWeeklyReport, STORE_KEYS.dashboardTypeAnalysis] : [STORE_KEYS.annualReports])
  const raw = snapshot.get(STORE_KEYS.annualReports) ?? null
  const guards = [STORE_KEYS.dashboardWeeklyReport, STORE_KEYS.dashboardTypeAnalysis].map((key) => [key, snapshot.get(key) ?? ""] as const)
  return { raw, book: raw ? JSON.parse(raw) as import("@/lib/annual-report").AnnualBook : null, guards }
}

export async function compareAndSetAnnualReports(expected: string | null, book: import("@/lib/annual-report").AnnualBook, guards: ReadonlyArray<readonly [SharedKey, string]> = []) {
  ensureWritableStoreConfigured()
  if (SHARED_DB_READ_ONLY || shouldBlockRemoteWriteFromLocal()) throw new Error("현재 환경은 운영 데이터 변경을 허용하지 않습니다.")
  if (CENTRAL_DB_API_URL) throw new Error("중앙 DB의 원자적 연간 마감 저장 기능을 먼저 구성해주세요.")
  const raw = JSON.stringify(book)
  if (kvConfigured() || redisConfigured()) {
    const activeGuards = expected ? [] : guards
    const script = "local old=redis.call('GET',KEYS[1]); if (old or '')~=ARGV[1] then return 0 end; for i=2,#KEYS do if (redis.call('GET',KEYS[i]) or '')~=ARGV[i+1] then return 0 end end; redis.call('SET',KEYS[1],ARGV[2]); return 1"
    const command = ["EVAL", script, 1 + activeGuards.length, kvValueKey(STORE_KEYS.annualReports), ...activeGuards.map(([key]) => kvValueKey(key)), expected || "", raw, ...activeGuards.map(([, value]) => value)]
    const saved = kvConfigured() ? await kvCommand<number>(command) : await redisCommand<number>(REDIS_URL, command)
    if (saved !== 1) throw new Error("다른 사용자가 보고서를 변경했습니다. 새로고침 후 다시 시도해주세요.")
    return
  }
  const pending = writeQueue.catch(() => undefined).then(async () => {
    const store = await loadStore()
    if ((store.kv_store[STORE_KEYS.annualReports]?.value || null) !== expected) throw new Error("다른 사용자가 보고서를 변경했습니다. 새로고침 후 다시 시도해주세요.")
    if (!expected && guards.some(([key, value]) => (store.kv_store[key]?.value || "") !== value)) throw new Error("보고서가 변경됐습니다. 다시 시도해주세요.")
    store.kv_store[STORE_KEYS.annualReports] = { value: raw, updated_at: new Date().toISOString() }
    await saveStore(store)
  })
  writeQueue = pending
  await pending
}

function overlayAnnualReports(data: any, annualRaw: string | null | undefined, keys?: readonly string[]) {
  const book = annualRaw ? JSON.parse(annualRaw) as import("@/lib/annual-report").AnnualBook : null
  if (!book) return data
  const entry = book.years[String(book.activeYear)]
  if (!entry) throw new Error("활성 보고서 연도 자료를 찾을 수 없습니다.")
  const next = { ...data }
  for (const key of ["weeklyReport", "typeAnalysis"]) if (!keys || keys.includes(key)) next[key] = entry.data[key]
  if (!keys || keys.includes("ui")) next.ui = { ...data.ui, reportingYear: book.activeYear }
  next.annual = { activeYear: book.activeYear, selectedYear: book.activeYear, closedAt: null, years: Object.keys(book.years), revision: book.revision }
  return next
}

// Option counts only depend on the live termination ledger, not the annual report book.
export async function readOptionDashboardSnapshot(optionsPath: string, dashboardPath: string) {
  const values = await readRawValues([STORE_KEYS.options, STORE_KEYS.dashboardTermination])
  const readOnlyFallback = async (key: SharedKey, file: string) => {
    const raw = values.has(key) ? values.get(key) : await readRawValue(key)
    if (raw == null && SHARED_DB_ALLOW_SEED) return fs.readFile(file, "utf8")
    return raw ?? null
  }
  const mock = parseJsonObject<any>(await readOnlyFallback(STORE_KEYS.options, optionsPath))
  if (!Array.isArray(mock?.optionRecords)) throw new Error("옵션 원장을 확인할 수 없습니다.")
  const rawTermination = values.get(STORE_KEYS.dashboardTermination)
  const termination = rawTermination == null
    ? parseJsonObject<any>(await readOnlyFallback(STORE_KEYS.dashboard, dashboardPath))?.termination
    : parseJsonObject<any>(rawTermination)
  if (!Array.isArray(termination?.sheets)) throw new Error("해지 원장을 확인할 수 없습니다.")
  return { mock, termination }
}

export async function readOptionsMock<T>(fallbackFilePath?: string): Promise<T | null> {
  const raw = await readRawValue(STORE_KEYS.options)
  const parsed = parseJsonObject<T>(raw)
  if (parsed) return parsed
  if (!fallbackFilePath) return null
  return seedFromFileIfMissing<T>(STORE_KEYS.options, fallbackFilePath)
}

export class OptionConflictError extends Error {
  constructor() { super("옵션 목록이 변경되었습니다. 새로고침 후 다시 시도해주세요.") }
}

export async function readOptionsForUpdate(filePath: string) {
  const raw = await readRawValue(STORE_KEYS.options)
  const source = raw ?? (SHARED_DB_ALLOW_SEED ? await fs.readFile(filePath, "utf8") : null)
  const mock = parseJsonObject<any>(source)
  if (!Array.isArray(mock?.optionRecords)) throw new Error("옵션 원장을 확인할 수 없습니다.")
  return { mock, raw: raw ?? null }
}

export async function writeOptionsMock(value: unknown, meta?: WriteAuditMeta, expected?: string | null) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Options data must be a JSON object.")
  }
  await writeRawValue(STORE_KEYS.options, JSON.stringify(value), meta, [], expected)
}

export async function readAuthSystem<T>(fallbackValue?: T): Promise<T | null> {
  const raw = await readRawValue(STORE_KEYS.auth)
  const parsed = parseJsonObject<T>(raw)
  if (parsed) return parsed
  return fallbackValue ?? null
}

export async function writeAuthSystem(value: unknown, meta?: WriteAuditMeta) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Auth system must be a JSON object.")
  }
  await writeRawValue(STORE_KEYS.auth, JSON.stringify(value), meta)
}

export async function readSalesWatchCrmSnapshot() {
  const raw = await readRawValue(STORE_KEYS.salesWatchCrm)
  return raw ? parseJsonObject<SalesWatchCrmSnapshot>(raw) : null
}

export async function writeSalesWatchCrmSnapshot(snapshot: SalesWatchCrmSnapshot) {
  await writeRawValue(STORE_KEYS.salesWatchCrm, JSON.stringify({ ...snapshot, matchIndex: buildSalesWatchCrmIndex(snapshot.records) }), {
    menuLabel: "영업지원 > 세일즈워치",
    changeLabel: "CRM 스냅샷 가져오기",
  })
}
