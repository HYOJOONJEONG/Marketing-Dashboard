import { createHash, randomUUID } from "node:crypto"
import { previewReview, readReview } from "@/lib/workbook-review-queue"
import { after, NextResponse } from "next/server"
import { getContractAccessScope, hasPermission } from "@/lib/auth/permissions"
import { getRequestIp, requireApiPermission } from "@/lib/auth/server"
import { appendActivityLog, updateAuthState } from "@/lib/auth/store"
import { archiveKinds, WorkbookRowError, parseContractWorkbook, snapshotSummary } from "@/lib/contract-workbook"
import { sheetNameError } from "@/lib/contract-snapshot-weeks"
import { auditList, failedBatch, listNames, type AuditLine, type AuditMeta } from "@/lib/workbook-audit"
import { workbookPreviewLists, archiveDifferences, archiveSheetLabels, pendingComparisons, contractChangeDetails, contractComparisons, matchesWorkbookCodes, missingWorkbookRows, planPendingLists, removeArchiveSheet } from "@/lib/contract-snapshot-plan"
import { appendCarryovers, buildCarryoverCorrection, buildContractSnapshotPlan, getCarryoverCandidates, getCarryoverCorrections, importRevision, replaceArchiveSnapshot } from "@/lib/contract-snapshot-plan"
import { commitContractUpload, recordWorkbookFailure, readContractUploadSnapshots, readContractUploadState } from "@/lib/shared-db-store"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
const maxBytes = 3 * 1024 * 1024

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } })
}

async function failedResponse(meta: AuditMeta, error: string, status: number,
  upload: ReturnType<typeof parseContractWorkbook>, lines: AuditLine[]) {
  const uncertain = status >= 500 && error.includes("결과를 확인")
  try {
    await recordWorkbookFailure(failedBatch(meta, error, upload, lines, uncertain))
  } catch {
    console.error("workbook_audit_unavailable", meta.batch, status)
    return json({ error: error + " 활동로그도 저장하지 못했습니다." }, status)
  }
  return json({ error }, status)
}

async function validationFailure(meta: AuditMeta, lines: AuditLine[]) {
  const conflicts = lines.filter(line => line.action === "충돌")
  await recordWorkbookFailure(failedBatch(meta, "충돌로 반영 불가", {}, conflicts))
}

async function authorize(edit = false) {
  const auth = await requireApiPermission("newContractsList", edit ? "edit" : "view")
  if (!auth.ok) return auth
  const { user, permissionIndex } = auth.context
  if (!hasPermission(permissionIndex, "newContractsList", "view") ||
      !hasPermission(permissionIndex, "terminationManagement", "view") ||
      getContractAccessScope(user, permissionIndex) !== "all") {
    return { ok: false as const, response: json({ error: "전체 계약과 해지 목록을 조회할 수 있는 계정만 사용할 수 있습니다." }, 403) }
  }
  return auth
}

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams
  const ticket = params.get("review")
  if (ticket !== null) {
    const auth = await authorize(true)
    if (!auth.ok) return auth.response
    const { user, permissionIndex } = auth.context
    return json(await readReview(ticket, user.id, hasPermission(permissionIndex, "terminationManagement", "edit"))
      .catch(() => ({ state: "unavailable" })))
  }
  const kind = params.get("sheet")
  if (kind === "contracts" || kind === "termination" || kind === "hold") {
    const auth = await requireApiPermission(kind === "contracts" ? "newContractsList" : "terminationManagement", "view")
    if (!auth.ok) return auth.response
    const { user, state, permissionIndex } = auth.context
    // Only the read-only sheet viewer and its client-side export share this exception.
    const scope = kind === "contracts" && user.loginId !== "이홍민"
      ? getContractAccessScope(user, permissionIndex)
      : "all"
    // Archived workbooks identify owners by name only. Never guess between namesakes.
    const allowed = new Set(state.users.filter(person => !person.deletedAt &&
      (scope === "team" ? person.teamId === user.teamId : person.id === user.id) &&
      person.name.trim() && state.users.filter(other => other.name.trim() === person.name.trim()).length === 1
    ).map(person => person.name.trim()))
    try {
      const id = params.get("id")
      const snapshots = await readContractUploadSnapshots()
      const changes = archiveDifferences(snapshots, kind)
      const labels = archiveSheetLabels(snapshots, kind)
      const compare = contractComparisons(snapshots, kind, scope === "all" ? undefined : allowed, labels)
      const history = snapshots.filter(item =>
        !item.deletedAt && item.sources[kind] === "excel" && (!id || item.id === id))
      history.sort((a,b) => Date.parse(b.at) - Date.parse(a.at))
      // Keep bundled responses below the platform payload limit. Larger sheets
      // remain available through the same permission-filtered single-ID route.
      let budget = params.get("bundle") === "1" ? 3 * 1024 * 1024 : 0
      const sheets = history.map((item, index) => {
        const rows = scope === "all" ? item.sheets[kind] : item.sheets[kind].filter(row => allowed.has(row.owner.trim()))
        const cancellations = item.cancellations?.filter(row => row.kind === kind && (scope === "all" || allowed.has(row.owner.trim())))
        const comparison = index === 0 || budget > 0 ? compare(item.sheets[kind], item) : undefined
        const bytes = budget > 0 ? Buffer.byteLength(JSON.stringify({ rows, comparison })) : Infinity
        const include = index === 0 || bytes <= budget
        if (include) budget -= bytes
        const differences = changes.get(item.id)?.filter(row => scope === "all" || allowed.has(row.owner.trim()))
        const paired = kind !== "contracts" && item.sources.termination === "excel" && item.sources.hold === "excel"
        return { id: item.id, paired, comparison: include ? comparison : undefined, label: labels.get(item.id), at: item.at, updatedAt: item.updatedAt, cancellations, differences, count: rows.length, rows: include ? rows : undefined }
      })
      return json({ sheets, scope })
    } catch {
      return json({ error: "과거 시트를 불러오지 못했습니다." }, 503)
    }
  }
  const auth = await authorize()
  if (!auth.ok) return auth.response
  try {
    const snapshots = (await readContractUploadSnapshots()).filter(item => !item.deletedAt)
    const id = new URL(request.url).searchParams.get("id")
    if (id === "carryover-corrections") {
      const allowed = hasPermission(auth.context.permissionIndex, "typeAnalysis", "edit") && hasPermission(auth.context.permissionIndex, "newContractsList", "edit")
      if (!allowed) return json({ candidates: [] })
      const current = await readContractUploadState()
      return json({ candidates: getCarryoverCorrections(current.annual, current.state, current.snapshots) })
    }
    if (!id) {
      const changes = (["contracts", "termination", "hold"] as const).map(kind => archiveDifferences(snapshots, kind))
      return json({ snapshots: snapshots.map(item => ({
        ...snapshotSummary(item), differences: changes.flatMap(map => map.get(item.id) ?? []),
      })) })
    }
    const snapshot = snapshots.find(item => item.id === id)
    return snapshot ? json({ snapshot }) : json({ error: "스냅샷을 찾을 수 없습니다." }, 404)
  } catch {
    return json({ error: "스냅샷을 불러오지 못했습니다." }, 503)
  }
}

export async function PATCH(request: Request) {
  const auth = await authorize(true)
  if (!auth.ok) return auth.response
  if (!hasPermission(auth.context.permissionIndex, "typeAnalysis", "edit")) return json({ error: "유형분석 수정 권한이 없습니다." }, 403)
  const data = await request.json().catch(() => null)
  if (!Array.isArray(data?.codes) || !data.codes.length || data.codes.length > 100 || data.codes.some((code: unknown) => typeof code !== "string")) {
    return json({ error: "정정할 계약을 선택해주세요." }, 400)
  }
  try {
    const current = await readContractUploadState()
    const codes = new Set<string>(data.codes)
    const rows = getCarryoverCorrections(current.annual, current.state, current.snapshots).filter(row => codes.has(row.code))
    if (!current.annual || rows.length !== codes.size) return json({ error: "정정 대상이 바뀌었습니다. 다시 확인해주세요." }, 409)
    const { user, state, sessionId } = auth.context
    const at = new Date().toISOString()
    const correction = buildCarryoverCorrection(current.annual, current.state, rows, {
      id: randomUUID(), at, actor: user.name, filename: "",
    }, user, state.users.filter(owner => !owner.deletedAt))
    if (!await commitContractUpload(current, null, correction.contracts, correction.annual)) return json({ error: "다른 변경이 발생했습니다. 다시 확인해주세요." }, 409)
    const ipAddress = getRequestIp(request)
    after(async () => {
      await updateAuthState(authState => {
        for (const contract of correction.contracts.slice(0, rows.length)) appendActivityLog(authState, {
          actorUserId: user.id, actorName: user.name, actionType: "contract_create", targetType: "contract",
          targetId: contract.id, pageKey: "newContractsList", beforeValue: "",
          afterValue: JSON.stringify({ idCode: contract.idCode, companyName: contract.companyName, reason: "유형분석 이월을 신규계약으로 정정" }),
          ipAddress, sessionId, success: true,
        })
      }).catch(() => console.error("carryover_correction_audit_failed", { count: rows.length }))
    })
    return json({ count: rows.length })
  } catch {
    return json({ error: "정정 결과를 확인하지 못했습니다. 두 목록을 새로고침해 확인해주세요." }, 503)
  }
}

export async function POST(request: Request) {
  const auth = await authorize(true)
  if (!auth.ok) return auth.response
  const meta: AuditMeta = { actorId: auth.context.user.id, actorName: auth.context.user.name,
    batch: randomUUID(), createdAt: new Date().toISOString(), filename: "", task: "미리보기" }
  let upload: ReturnType<typeof parseContractWorkbook> = {}
  let lines: AuditLine[] = []
  const fail = (reason: string, status: number) => failedResponse(meta, reason, status, upload, lines)
  const length = Number(request.headers.get("content-length")) || 0
  if (length > maxBytes + 65536) return fail("3MB 이하의 엑셀만 올릴 수 있습니다.", 413)
  const form = await request.formData().catch(() => null)
  const file = form?.get("file")
  const mode = form?.get("mode")
  if (file instanceof File) meta.filename = file.name.slice(0, 160)
  if (mode === "commit") meta.task = "엑셀 반영"
  if (mode === "replace-commit") meta.task = "시트 교체"
  if (!(file instanceof File) || !/\.xls[mx]$/i.test(file.name) || !["preview", "commit", "replace-preview", "replace-commit"].includes(String(mode))) {
    return fail(".xlsx 또는 .xlsm 파일을 선택해주세요.", 400)
  }
  if (file.size > maxBytes) return fail("3MB 이하의 엑셀만 올릴 수 있습니다.", 413)
  const bytes = new Uint8Array(await file.arrayBuffer())
  try { upload = parseContractWorkbook(bytes) } catch (error) {
    if (error instanceof WorkbookRowError) lines.push({ list: listNames[error.kind], code: error.code,
      company: error.company, action: "형식 오류", reason: error.message })
    return fail(error instanceof Error && /[가-힣]/.test(error.message) ? error.message : "엑셀 형식을 읽을 수 없습니다.", 400)
  }
  try {
    const current = await readContractUploadState()
    const snapshotId = String(form?.get("snapshotId") || "")
    const replacing = mode === "replace-preview" || mode === "replace-commit"
    const pending = !replacing && form?.get("scope") === "termination"
    if (pending) {
      if (!hasPermission(auth.context.permissionIndex, "terminationManagement", "edit")) return fail("해지 수정 권한이 필요합니다.", 403)
      delete upload.contracts
      if (!upload.termination?.length && !upload.hold?.length) return fail("해지·청구보류 행이 없습니다.", 400)
    } else if (!replacing && form?.get("scope") === "contracts") {
      delete upload.termination
      delete upload.hold
      if (!upload.contracts?.length) return fail("신규계약 행이 없습니다. 해지 파일은 해지 진행사항에서 올려주세요.", 400)
    } else if (!replacing) return fail("새로고침한 후 다시 파일을 선택해주세요.", 400)
    const revision = createHash("sha256").update(importRevision(current.raw)).update(replacing ? snapshotId : pending ? "termination" : "contracts").update(bytes).digest("hex")
    const { user, state } = auth.context
    if (replacing) {
      const existing = current.snapshots.find(item => item.id === snapshotId && !item.deletedAt)
      if (!existing) return fail("교체할 스냅샷이 없습니다.", 404)
      if (!Object.values(upload).some(rows => rows?.length)) return fail("교체할 데이터가 있는 시트를 찾지 못했습니다.", 400)
      const replacement = replaceArchiveSnapshot(existing, upload, { at: new Date().toISOString(), actor: user.name, filename: file.name.slice(0, 160) })
      lines = archiveKinds.flatMap(key => upload[key]?.length ? auditList(key,
        existing.sources[key] === "excel" ? existing.sheets[key] : [], replacement.sheets[key]) : [])
      const comparison = upload.contracts?.length && existing.sources.contracts === "excel"
        ? contractComparisons(current.snapshots)(replacement.sheets.contracts, existing, true) : undefined
      const comparisons = pendingComparisons(current.snapshots, upload, existing)
      if (mode === "replace-preview") return json({ revision, snapshot: snapshotSummary(replacement), comparison, comparisons })
      if (form?.get("revision") !== revision || !await commitContractUpload(current, replacement, undefined, undefined, true, undefined, { ...meta, lines })) {
        return fail("미리보기 이후 목록이 바뀌었습니다. 다시 확인해주세요.", 409)
      }
      return json({ snapshot: snapshotSummary(replacement), comparison, comparisons })
    }
    const id = randomUUID()
    const plan = buildContractSnapshotPlan(current.state, upload, {
      id, at: new Date().toISOString(), actor: user.name, filename: file.name.slice(0, 160),
    }, user, state.users.filter(owner => !owner.deletedAt))
    const candidates = missingWorkbookRows(current.state, upload, pending)
    const canRemove = hasPermission(auth.context.permissionIndex, pending ? "terminationManagement" : "newContractsList", "delete")
    const cancelled = new Set(form?.getAll("cancelId").map(String))
    const cancelledHolds = new Set(form?.getAll("cancelHoldId").map(String))
    const removals = candidates.filter(row => (row.kind === "hold" ? cancelledHolds : cancelled).has(row.id))
    const requested = cancelled.size + cancelledHolds.size
    if (requested && !canRemove) return fail("삭제 권한이 필요합니다.", 403)
    if (requested !== removals.length) return fail("삭제 후보가 변경됐습니다. 다시 확인해주세요.", 409)
    if (mode === "commit" && removals.length !== candidates.length) {
      return fail("엑셀에 없는 항목의 제거 확인이 필요합니다. 새로고침 후 다시 검토해주세요.", 409)
    }
    if (removals.length) plan.snapshot.cancellations = removals
    if (pending) {
      const changes = planPendingLists(current.state.termination as Record<string, any>, upload, id, cancelled, cancelledHolds)
      const { counts, skipped, conflicts, termination, adjustments } = changes
      const moved = new Set(adjustments.filter(a => a.move).map(a => a.code))
      const before = (current.state.termination as Record<string, any>).sheets[0]
      const next = termination.sheets[0]
      lines = (["termination", "hold"] as const).flatMap(kind => {
        const key = kind === "hold" ? "holdItems" : "items"
        if (!upload[kind]?.length) return []
        return auditList(kind, before[key] ?? [], next[key] ?? [], changes.issues[kind]).map(line =>
          line.code && moved.has(line.code) && (line.action === "삭제" || line.action === "추가")
            ? { ...line, action: kind === "hold" ? "해지로 이동" : "청구보류에서 이동" } : line)
      })
      const summary = { ...plan.summary, counts, skipped, conflicts, adjustments }
      const result = { revision, summary, snapshot: snapshotSummary(plan.snapshot), carryovers: [],
        comparisons: pendingComparisons(current.snapshots, upload) }
      if (mode === "preview" && conflicts.length) await validationFailure(meta, lines)
      if (mode === "preview") return json({
        review: await previewReview(user.id, upload, lines, candidates, current.state, current.snapshots),
        ...result, lists: workbookPreviewLists(lines), candidates, canRemove })
      if (conflicts.length) return fail("충돌 항목을 먼저 확인해주세요.", 409)
      if (moved.size && !canRemove) return fail("청구보류에서 해지로 이동하려면 삭제 권한이 필요합니다.", 403)
      if (skipped.length || !matchesWorkbookCodes(upload, { termination: next.items, hold: next.holdItems })) {
        return fail("해지·청구보류 고객번호가 엑셀과 일치하지 않아 반영하지 않았습니다.", 409)
      }
      if (adjustments.length && form?.get("reviewedAdjustments") !== revision) {
        return fail("회사명 정정과 해지 이동 내역을 미리보기에서 확인해주세요.", 409)
      }
      if (form?.get("revision") !== revision || !await commitContractUpload(current, plan.snapshot, undefined, undefined, false, termination, { ...meta, lines })) {
        return fail("목록이 변경됐습니다. 파일을 다시 선택해주세요.", 409)
      }
      return json({ ...result, termination })
    }
    const canCarry = hasPermission(auth.context.permissionIndex, "typeAnalysis", "edit")
    const carryovers = canCarry ? getCarryoverCandidates(current.annual, current.state, upload) : []
    if (removals.length) plan.contracts = plan.contracts.filter(row => !cancelled.has(String(row.id).trim()))
    lines = auditList("contracts", Array.isArray(current.state.contracts) ? current.state.contracts : [], plan.contracts, plan.issues)
    if (mode === "preview" && plan.summary.conflicts.length) await validationFailure(meta, lines)
    const report = {
      comparison: contractComparisons(current.snapshots)(plan.snapshot.sheets.contracts),
      dashboardChanges: contractChangeDetails(lines),
    }
    if (mode === "preview") return json({
      review: await previewReview(user.id, upload, lines, candidates, current.state, current.snapshots),
      comparison: report.comparison, lists: workbookPreviewLists(lines), revision, summary: plan.summary, snapshot: snapshotSummary(plan.snapshot), candidates, canRemove, carryovers, carryoverYear: current.annual?.activeYear })
    if (form?.get("revision") !== revision) return fail("미리보기 이후 목록이 바뀌었습니다. 다시 미리보기로 확인해주세요.", 409)
    if (plan.summary.conflicts.length) return fail("서로 다른 회사의 같은 고객번호를 먼저 확인해주세요.", 409)
    if (!matchesWorkbookCodes(upload, { contracts: plan.contracts })) {
      return fail("신규계약 고객번호가 엑셀과 일치하지 않아 반영하지 않았습니다.", 409)
    }
    const changed = plan.summary.added + plan.summary.updated + removals.length > 0
    const selected = new Set(form?.getAll("carryover").map(String))
    const carryRows = carryovers.filter(row => selected.has(row.code))
    if (carryRows.length !== selected.size) return fail("이월 후보가 변경되었거나 권한이 없습니다. 다시 확인해주세요.", 409)
    const annual = carryRows.length && current.annual ? appendCarryovers(current.annual, carryRows, plan.snapshot.at) : undefined
    const written = await commitContractUpload(current, plan.snapshot, changed ? plan.contracts : undefined, annual, false, undefined, { ...meta, lines })
    if (!written) return fail("다른 사용자가 목록을 저장했습니다. 다시 미리보기로 확인해주세요.", 409)
    return json({ ...report, summary: plan.summary, snapshot: snapshotSummary(plan.snapshot), carried: carryRows.length })
  } catch (error) {
    const detail = error instanceof Error ? error.message : ""
    console.error("contract_workbook_save_failed", detail)
    return fail(detail.startsWith("스냅샷 보관 용량") || detail.startsWith("현재 ") ? detail : "엑셀 저장 결과를 확인하지 못했습니다. 스냅샷 목록을 확인해주세요.", 503)
  }
}

export async function PUT(request: Request) {
  const auth = await authorize(true)
  if (!auth.ok) return auth.response
  const { user, permissionIndex } = auth.context
  const body = await request.json().catch(() => null)
  const kind: unknown = body?.sheet
  if (!body?.id || typeof body.name !== "string" ||
      (kind !== "contracts" && kind !== "termination" && kind !== "hold"))
    return json({ error: "변경할 시트와 이름을 확인해주세요." }, 400)
  if (kind !== "contracts" && !hasPermission(permissionIndex, "terminationManagement", "edit"))
    return json({ error: "해지 시트 관리 권한이 없습니다." }, 403)
  const meta: AuditMeta = { actorId: user.id, actorName: user.name, batch: randomUUID(),
    createdAt: new Date().toISOString(), filename: "", task: "시트 이름 변경" }
  const lines: AuditLine[] = []
  const fail = (reason: string, status: number) => failedResponse(meta, reason, status, {}, lines)
  try {
    const current = await readContractUploadState()
    const snapshot = current.snapshots.find(item => item.id === body.id && !item.deletedAt)
    if (!snapshot) return fail("해당 시트가 없습니다.", 404)
    meta.filename = snapshot.filename
    const labels = archiveSheetLabels(current.snapshots, kind)
    const before = labels.get(snapshot.id)
    if (!before || snapshot.sources[kind] !== "excel" || body.label !== before ||
        body.version !== (snapshot.updatedAt || snapshot.at))
      return fail("시트가 변경되었습니다. 창을 다시 열어주세요.", 409)
    const name = body.name.trim().normalize("NFC")
    if (name === before) return json({ name })
    labels.delete(snapshot.id)
    const error = sheetNameError(name, labels.values())
    if (error) return fail(error, 400)
    const group = kind === "contracts" ? "contracts" : "pending"
    const next = { ...snapshot, tabNames: { ...snapshot.tabNames, [group]: name },
      updatedAt: new Date().toISOString(), updatedBy: user.name }
    const paired = group === "pending" && snapshot.sources.termination === "excel" && snapshot.sources.hold === "excel"
    lines.push({ list: paired ? "해지·청구보류" : listNames[kind], action: meta.task, changes: [["시트명", before, name]] })
    if (!await commitContractUpload(current, next, undefined, undefined, true, undefined, { ...meta, lines }))
      return fail("다른 변경이 있습니다. 창을 다시 열어주세요.", 409)
    return json({ name })
  } catch {
    return fail("시트 이름 변경 결과를 확인하지 못했습니다. 목록을 다시 열어주세요.", 503)
  }
}

export async function DELETE(request: Request) {
  const auth = await authorize(true)
  if (!auth.ok) return auth.response
  const meta: AuditMeta = { actorId: auth.context.user.id, actorName: auth.context.user.name,
    batch: randomUUID(), createdAt: new Date().toISOString(), filename: "", task: "시트 삭제" }
  let lines: AuditLine[] = []
  const fail = (reason: string, status: number) => failedResponse(meta, reason, status, {}, lines)
  const params = new URL(request.url).searchParams
  const id = params.get("id")
  const kind = params.get("sheet")
  if (!id || (kind !== "contracts" && kind !== "termination" && kind !== "hold"))
    return fail("삭제할 시트를 다시 선택해주세요.", 400)
  if (kind !== "contracts" && !hasPermission(auth.context.permissionIndex, "terminationManagement", "edit"))
    return fail("해지 시트 관리 권한이 없습니다.", 403)
  try {
    const current = await readContractUploadState()
    const snapshot = current.snapshots.find(item => item.id === id && !item.deletedAt)
    if (!snapshot) return fail("삭제할 스냅샷을 찾을 수 없습니다.", 404)
    meta.filename = snapshot.filename
    const label = archiveSheetLabels(current.snapshots, kind).get(snapshot.id)
    if (!label || params.get("label") !== label || snapshot.sources[kind] !== "excel" || params.get("version") !== (snapshot.updatedAt || snapshot.at))
      return fail("시트가 변경되었습니다. 창을 다시 열어주세요.", 409)
    const together = params.get("together") === "1"
    const paired = kind !== "contracts" && snapshot.sources.termination === "excel" && snapshot.sources.hold === "excel"
    // Never expand a single-list request from an older client into a whole-tab deletion.
    if (together !== paired) return fail("삭제 범위가 다릅니다. 새로고침 후 시트를 다시 확인해주세요.", 409)
    meta.sheetLabel = label
    const next = removeArchiveSheet(snapshot, kind, new Date().toISOString(), auth.context.user.name, together)
    lines = archiveKinds.filter(key => key === kind || (together && key !== "contracts"))
      .flatMap(key => auditList(key, snapshot.sheets[key], []))
    if (!await commitContractUpload(current, next, undefined, undefined, true, undefined, { ...meta, lines })) {
      return fail("스냅샷이 다른 곳에서 변경되었습니다. 목록을 다시 열어주세요.", 409)
    }
    return json({ ok: true, remaining: next.deletedAt ? null : snapshotSummary(next) })
  } catch {
    return fail("스냅샷을 삭제하지 못했습니다.", 503)
  }
}
