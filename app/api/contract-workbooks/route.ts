import { createHash, randomUUID } from "node:crypto"
import { after, NextResponse } from "next/server"
import { getContractAccessScope, hasPermission } from "@/lib/auth/permissions"
import { getRequestIp, requireApiPermission } from "@/lib/auth/server"
import { appendActivityLog, updateAuthState } from "@/lib/auth/store"
import { sheetLabels } from "@/lib/contract-snapshot-weeks"
import { parseContractWorkbook, snapshotSummary } from "@/lib/contract-workbook"
import { archiveDifferences, missingWorkbookRows, planPendingLists, removeArchiveSheet } from "@/lib/contract-snapshot-plan"
import { appendCarryovers, buildCarryoverCorrection, buildContractSnapshotPlan, getCarryoverCandidates, getCarryoverCorrections, importRevision, replaceArchiveSnapshot } from "@/lib/contract-snapshot-plan"
import { commitContractUpload, readContractUploadSnapshots, readContractUploadState } from "@/lib/shared-db-store"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
const maxBytes = 3 * 1024 * 1024

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } })
}

function auditWorkbook(request: Request, actor: { user: { id: string; name: string }; sessionId: string },
  actionType: string, targetId: string, detail: string, pageKey: string) {
  const ipAddress = getRequestIp(request)
  after(async () => {
    await updateAuthState(state => appendActivityLog(state, {
      actorUserId: actor.user.id, actorName: actor.user.name, sessionId: actor.sessionId,
      actionType, targetId, targetType: "workbook", beforeValue: "", afterValue: JSON.stringify({ detail }),
      pageKey, ipAddress, success: true,
    })).catch(() => console.error("workbook_audit_failed", { targetId, actionType }))
  })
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
      const labels = sheetLabels(snapshots.filter(s => !s.deletedAt && (kind === "contracts"
        ? s.sources.contracts === "excel" : s.sources.termination === "excel" || s.sources.hold === "excel")))
      const history = snapshots.filter(item =>
        !item.deletedAt && item.sources[kind] === "excel" && (!id || item.id === id))
      history.sort((a,b) => Date.parse(b.at) - Date.parse(a.at))
      // Keep bundled responses below the platform payload limit. Larger sheets
      // remain available through the same permission-filtered single-ID route.
      let budget = params.get("bundle") === "1" ? 3 * 1024 * 1024 : 0
      const sheets = history.map((item, index) => {
        const rows = scope === "all" ? item.sheets[kind] : item.sheets[kind].filter(row => allowed.has(row.owner.trim()))
        const cancellations = item.cancellations?.filter(row => row.kind === kind && (scope === "all" || allowed.has(row.owner.trim())))
        const bytes = budget > 0 ? Buffer.byteLength(JSON.stringify(rows)) : Infinity
        const include = index === 0 || bytes <= budget
        if (include) budget -= bytes
        const differences = changes.get(item.id)?.filter(row => scope === "all" || allowed.has(row.owner.trim()))
        const paired = kind !== "contracts" && item.sources.termination === "excel" && item.sources.hold === "excel"
        return { id: item.id, paired, label: labels.get(item.id), at: item.at, updatedAt: item.updatedAt, cancellations, differences, count: rows.length, rows: include ? rows : undefined }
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
  const length = Number(request.headers.get("content-length")) || 0
  if (length > maxBytes + 65536) return json({ error: "3MB 이하의 엑셀만 올릴 수 있습니다." }, 413)
  const form = await request.formData().catch(() => null)
  const file = form?.get("file")
  const mode = form?.get("mode")
  if (!(file instanceof File) || !/\.xls[mx]$/i.test(file.name) || !["preview", "commit", "replace-preview", "replace-commit"].includes(String(mode))) {
    return json({ error: ".xlsx 또는 .xlsm 파일을 선택해주세요." }, 400)
  }
  if (file.size > maxBytes) return json({ error: "3MB 이하의 엑셀만 올릴 수 있습니다." }, 413)
  const bytes = new Uint8Array(await file.arrayBuffer())
  let upload: ReturnType<typeof parseContractWorkbook>
  try { upload = parseContractWorkbook(bytes) } catch (error) {
    return json({ error: error instanceof Error && /[가-힣]/.test(error.message) ? error.message : "엑셀 형식을 읽을 수 없습니다." }, 400)
  }
  try {
    const current = await readContractUploadState()
    const snapshotId = String(form?.get("snapshotId") || "")
    const replacing = mode === "replace-preview" || mode === "replace-commit"
    const pending = !replacing && form?.get("scope") === "termination"
    if (pending) {
      if (!hasPermission(auth.context.permissionIndex, "terminationManagement", "edit")) return json({ error: "해지 수정 권한이 필요합니다." }, 403)
      delete upload.contracts
      if (!upload.termination?.length && !upload.hold?.length) return json({ error: "해지·청구보류 행이 없습니다." }, 400)
    } else if (!replacing && form?.get("scope") === "contracts") {
      delete upload.termination
      delete upload.hold
      if (!upload.contracts?.length) return json({ error: "신규계약 행이 없습니다. 해지 파일은 해지 진행사항에서 올려주세요." }, 400)
    } else if (!replacing) return json({ error: "새로고침한 후 다시 파일을 선택해주세요." }, 400)
    const revision = createHash("sha256").update(importRevision(current.raw)).update(replacing ? snapshotId : pending ? "termination" : "contracts").update(bytes).digest("hex")
    const { user, state, sessionId } = auth.context
    if (replacing) {
      const existing = current.snapshots.find(item => item.id === snapshotId && !item.deletedAt)
      if (!existing) return json({ error: "교체할 스냅샷이 없습니다." }, 404)
      if (!Object.values(upload).some(rows => rows?.length)) return json({ error: "교체할 데이터가 있는 시트를 찾지 못했습니다." }, 400)
      const replacement = replaceArchiveSnapshot(existing, upload, { at: new Date().toISOString(), actor: user.name, filename: file.name.slice(0, 160) })
      if (mode === "replace-preview") return json({ revision, snapshot: snapshotSummary(replacement) })
      if (form?.get("revision") !== revision || !await commitContractUpload(current, replacement, undefined, undefined, true)) {
        return json({ error: "미리보기 이후 목록이 바뀌었습니다. 다시 확인해주세요." }, 409)
      }
      const names = [upload.contracts && "신규계약", upload.termination && "해지", upload.hold && "청구보류"].filter(Boolean)
      auditWorkbook(request, auth.context, "workbook_replace", snapshotId,
        names.join("·") + " · " + sheetLabels([existing]).get(existing.id), upload.contracts ? "newContractsList" : "terminationManagement")
      return json({ snapshot: snapshotSummary(replacement) })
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
    if (requested && !canRemove) return json({ error: "삭제 권한이 필요합니다." }, 403)
    if (requested !== removals.length) return json({ error: "삭제 후보가 변경됐습니다. 다시 확인해주세요." }, 409)
    if (removals.length) plan.snapshot.cancellations = removals
    if (pending) {
      const changes = planPendingLists(current.state.termination as Record<string, any>, upload, id, cancelled, cancelledHolds)
      const { counts, skipped, conflicts, addedRows, addedHolds, termination } = changes
      const summary = { ...plan.summary, counts, skipped, conflicts }
      const result = { revision, summary, snapshot: snapshotSummary(plan.snapshot), carryovers: [] }
      if (mode === "preview") return json({ ...result, candidates, canRemove })
      if (conflicts.length) return json({ error: "충돌 항목을 먼저 확인해주세요." }, 409)
      if (form?.get("revision") !== revision || !await commitContractUpload(current, plan.snapshot, undefined, undefined, false, termination)) {
        return json({ error: "목록이 변경됐습니다. 파일을 다시 선택해주세요." }, 409)
      }
      {
        const ipAddress = getRequestIp(request)
        after(async () => {
          await updateAuthState(authState => {
            const detail = (["termination", "hold"] as const).filter(key => upload[key]).map(key =>
              `${key === "hold" ? "청구보류" : "해지"} 추가 ${counts[key].added}건 · 갱신 ${counts[key].updated}건 · 삭제 ${removals.filter(row => row.kind === key).length}건`
            ).join(" / ")
            appendActivityLog(authState, {
              actorUserId: user.id, actorName: user.name, actionType: "workbook_import", targetType: "workbook",
              targetId: id, pageKey: "terminationManagement", beforeValue: "", afterValue: JSON.stringify({ detail }),
              ipAddress, sessionId, success: true,
            })
            for (const row of addedHolds) appendActivityLog(authState, {
              actorUserId: user.id, actorName: user.name, actionType: "billing_hold_create", targetType: "hold",
              targetId: row.id, pageKey: "terminationManagement", beforeValue: "",
              afterValue: JSON.stringify({ idCode: row.customerId, companyName: row.companyName, source: "excel", snapshotId: id }),
              ipAddress, sessionId, success: true,
            })
            for (const row of addedRows) appendActivityLog(authState, {
              actorUserId: user.id, actorName: user.name, actionType: "termination_create", targetType: "termination",
              targetId: row.id, pageKey: "terminationManagement", beforeValue: "",
              afterValue: JSON.stringify({ idCode: row.customerId, companyName: row.companyName, outcome: "등록 확인", source: "excel", snapshotId: id }),
              ipAddress, sessionId, success: true,
            })
            for (const row of removals) appendActivityLog(authState, {
              actorUserId: user.id, actorName: user.name, actionType: row.kind === "hold" ? "billing_hold_delete" : "termination_delete", targetType: row.kind,
              targetId: row.id, pageKey: "terminationManagement", beforeValue: "",
              afterValue: JSON.stringify({ idCode: row.code, companyName: row.company, outcome: row.kind === "hold" ? "청구보류 삭제" : "해지취소", source: "excel", snapshotId: id }),
              ipAddress, sessionId, success: true,
            })
          }).catch(() => console.error("termination_workbook_audit_failed", { id }))
        })
      }
      return json({ ...result, termination })
    }
    const canCarry = hasPermission(auth.context.permissionIndex, "typeAnalysis", "edit")
    const carryovers = canCarry ? getCarryoverCandidates(current.annual, current.state, upload) : []
    if (mode === "preview") return json({ revision, summary: plan.summary, snapshot: snapshotSummary(plan.snapshot), candidates, canRemove, carryovers, carryoverYear: current.annual?.activeYear })
    if (form?.get("revision") !== revision) return json({ error: "미리보기 이후 목록이 바뀌었습니다. 다시 미리보기로 확인해주세요." }, 409)
    if (plan.summary.conflicts.length) return json({ error: "서로 다른 회사의 같은 고객번호를 먼저 확인해주세요." }, 409)
    const changed = plan.summary.added + plan.summary.updated + removals.length > 0
    if (removals.length) plan.contracts = plan.contracts.filter(row => !cancelled.has(String(row.id).trim()))
    const selected = new Set(form?.getAll("carryover").map(String))
    const carryRows = carryovers.filter(row => selected.has(row.code))
    if (carryRows.length !== selected.size) return json({ error: "이월 후보가 변경되었거나 권한이 없습니다. 다시 확인해주세요." }, 409)
    const annual = carryRows.length && current.annual ? appendCarryovers(current.annual, carryRows, plan.snapshot.at) : undefined
    const written = await commitContractUpload(current, plan.snapshot, changed ? plan.contracts : undefined, annual)
    if (!written) return json({ error: "다른 사용자가 목록을 저장했습니다. 다시 미리보기로 확인해주세요." }, 409)
    const added = plan.contracts.slice(0, plan.summary.added)
    {
      const ipAddress = getRequestIp(request)
      after(async () => {
        await updateAuthState(authState => {
          const detail = `신규계약 추가 ${added.length}건 · 갱신 ${plan.summary.updated}건 · 삭제 ${removals.length}건`
          appendActivityLog(authState, {
            actorUserId: user.id, actorName: user.name, actionType: "workbook_import", targetType: "workbook",
            targetId: id, pageKey: "newContractsList", beforeValue: "", afterValue: JSON.stringify({ detail }),
            ipAddress, sessionId, success: true,
          })
          for (const row of removals) appendActivityLog(authState, {
            actorUserId: user.id, actorName: user.name, actionType: "contract_delete", targetType: "contract",
            targetId: row.id, pageKey: "newContractsList", beforeValue: "",
            afterValue: JSON.stringify({ idCode: row.code, companyName: row.company, source: "excel", snapshotId: id }),
            ipAddress, sessionId, success: true,
          })
          for (const row of added) appendActivityLog(authState, {
            actorUserId: user.id, actorName: user.name, actionType: "contract_create",
            targetType: "contract", targetId: row.id, pageKey: "newContractsList", beforeValue: "",
            afterValue: JSON.stringify({ idCode: row.idCode, companyName: row.companyName, outcome: "등록 확인", source: "excel", snapshotId: id }),
            ipAddress, sessionId, success: true,
          })
        }).catch(() => console.error("contract_workbook_audit_failed", { snapshotId: id, count: added.length }))
      })
    }
    return json({ summary: plan.summary, snapshot: snapshotSummary(plan.snapshot), carried: carryRows.length })
  } catch (error) {
    const detail = error instanceof Error ? error.message : ""
    console.error("contract_workbook_save_failed", detail)
    return json({ error: detail.startsWith("스냅샷 보관 용량") || detail.startsWith("현재 ") ? detail : "엑셀 저장 결과를 확인하지 못했습니다. 스냅샷 목록을 확인해주세요." }, 503)
  }
}

export async function DELETE(request: Request) {
  const auth = await authorize(true)
  if (!auth.ok) return auth.response
  const params = new URL(request.url).searchParams
  const id = params.get("id")
  const kind = params.get("sheet")
  if (!id || (kind !== "contracts" && kind !== "termination" && kind !== "hold"))
    return json({ error: "삭제할 시트를 다시 선택해주세요." }, 400)
  if (kind !== "contracts" && !hasPermission(auth.context.permissionIndex, "terminationManagement", "edit"))
    return json({ error: "해지 시트 관리 권한이 없습니다." }, 403)
  try {
    const current = await readContractUploadState()
    const snapshot = current.snapshots.find(item => item.id === id && !item.deletedAt)
    if (!snapshot) return json({ error: "삭제할 스냅샷을 찾을 수 없습니다." }, 404)
    if (snapshot.sources[kind] !== "excel" || params.get("version") !== (snapshot.updatedAt || snapshot.at))
      return json({ error: "시트가 변경되었습니다. 창을 다시 열어주세요." }, 409)
    const together = params.get("together") === "1"
    if (together && (kind === "contracts" || snapshot.sources.termination !== "excel" || snapshot.sources.hold !== "excel"))
      return json({ error: "같은 업로드에 두 시트가 모두 남아 있지 않습니다." }, 409)
    const next = removeArchiveSheet(snapshot, kind, new Date().toISOString(), auth.context.user.name, together)
    if (!await commitContractUpload(current, next, undefined, undefined, true)) {
      return json({ error: "스냅샷이 다른 곳에서 변경되었습니다. 목록을 다시 열어주세요." }, 409)
    }
    const name = together ? "해지·청구보류" : { contracts: "신규계약", termination: "해지", hold: "청구보류" }[kind]
    auditWorkbook(request, auth.context, "workbook_delete", id, name + " · " + sheetLabels([snapshot]).get(id),
      kind === "contracts" ? "newContractsList" : "terminationManagement")
    return json({ ok: true, remaining: next.deletedAt ? null : snapshotSummary(next) })
  } catch {
    return json({ error: "스냅샷을 삭제하지 못했습니다." }, 503)
  }
}
