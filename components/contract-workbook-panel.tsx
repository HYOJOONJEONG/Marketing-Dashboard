"use client"

import { useEffect, useRef, useState } from "react"
import { Download, FileSpreadsheet, Trash2, Upload } from "lucide-react"
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import type { ArchiveKind, ArchiveRow, ContractSnapshot, SnapshotSummary } from "@/lib/contract-workbook"
import { groupSnapshotsByWeek } from "@/lib/contract-snapshot-weeks"

const endpoint = "/api/contract-workbooks"
const tabs = [
  ["contracts", "신규계약"], ["termination", "해지"], ["hold", "청구보류"],
] as const
const date = new Intl.DateTimeFormat("ko-KR", { dateStyle: "short", timeStyle: "short", timeZone: "Asia/Seoul" })
const fields = ["고객번호", "회사명", "부서", "업종", "계약월·일자", "담당자", "상태", "대체여부", "비고"]
const extraFields = { contracts: [], termination: ["접수일", "위약금"], hold: ["접수일", "종료월"] }
const button = "inline-flex min-h-9 items-center gap-2 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium hover:bg-slate-50 disabled:opacity-50"
type Preview = {
  revision: string
  termination?: Record<string, unknown>
  summary: { added: number; updated: number; unchanged: number; alreadyIntegrated: number; conflicts: string[]
    skipped?: string[]; counts?: Record<"termination" | "hold", { added: number; updated: number; unchanged: number; total: number }> }
  snapshot: SnapshotSummary
  carryovers: { code: string; company: string; department: string }[]
  carryoverYear?: number
  carried?: number
}

async function responseData<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => null)
  if (!response.ok || !body) throw new Error(body?.error || "엑셀 요청을 처리하지 못했습니다.")
  return body
}
const values = (row: ContractSnapshot["sheets"]["contracts"][number], kind: ArchiveKind) =>
  [row.code, row.company, row.department, row.industry, row.month, row.owner, row.status, row.replacement, row.note,
    ...(kind === "contracts" ? [] : [row.receivedDate || "", (kind === "termination" ? row.penalty : row.endDate) || ""])]

const asText = (value: unknown) => String(value ?? "")
function liveExportRow(row: Record<string, unknown>, kind: ArchiveKind): ArchiveRow {
  const contract = kind === "contracts"
  return {
    code: asText(contract ? row.idCode : row.customerId), company: asText(row.companyName),
    department: asText(row.departmentName), industry: asText(row.industry),
    month: asText(contract ? row.contractMonth : kind === "hold" ? row.startDate : row.terminationDate),
    owner: asText(contract ? row.recommender : row.manager),
    status: contract ? asText(row.documentStatus) : kind === "hold" ? "청구보류" : "해지 진행",
    replacement: contract ? asText(row.replacementType) : "",
    note: [contract ? "" : asText(row.reason), asText(row.note)].filter(Boolean).join(" · "),
    receivedDate: asText(row.receivedDate), endDate: asText(row.endDate), penalty: asText(row.penalty),
  }
}

export function ContractWorkbookPanel({ canUpload, canViewArchives, initialKind, currentRows, onPendingSaved, saving }: {
  onPendingSaved: (termination: Record<string, unknown>) => void
  saving: boolean
  canUpload: boolean
  canViewArchives: boolean
  initialKind: "contracts" | "termination"
  currentRows: Partial<Record<ArchiveKind, Record<string, unknown>[]>>
}) {
  const contextTabs = tabs.filter(([key]) => initialKind === "contracts" ? key === "contracts" : key !== "contracts")
  const input = useRef<HTMLInputElement>(null)
  const [open, setOpen] = useState(false)
  const [mode, setMode] = useState<"upload" | "download">("download")
  const [kind, setKind] = useState<ArchiveKind>(initialKind)
  const [snapshots, setSnapshots] = useState<SnapshotSummary[]>([])
  const [selected, setSelected] = useState<Record<string, ContractSnapshot>>({})
  const [loadingId, setLoadingId] = useState("")
  const [historyLoading, setHistoryLoading] = useState(false)
  const [file, setFile] = useState<File | null>(null)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [carrySelection, setCarrySelection] = useState<string[]>([])
  const [replacement, setReplacement] = useState<SnapshotSummary | null>(null)
  const [corrections, setCorrections] = useState<Preview["carryovers"]>([])
  const [correctionCodes, setCorrectionCodes] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")

  useEffect(() => {
    if (!open || mode !== "download" || !canViewArchives) return
    const controller = new AbortController()
    setHistoryLoading(true)
    fetch(endpoint, { cache: "no-store", signal: controller.signal })
      .then(responseData<{ snapshots: SnapshotSummary[] }>)
      .then(body => setSnapshots(body.snapshots))
      .catch(reason => { if (!controller.signal.aborted) setError(reason.message) })
      .finally(() => { if (!controller.signal.aborted) setHistoryLoading(false) })
    if (canUpload && initialKind === "contracts") fetch(`${endpoint}?id=carryover-corrections`, { cache: "no-store", signal: controller.signal })
      .then(responseData<{ candidates: Preview["carryovers"] }>)
      .then(body => setCorrections(body.candidates))
      .catch(() => {})
    return () => controller.abort()
  }, [open, mode, canUpload, canViewArchives, initialKind])

  async function correctCarryovers() {
    if (!window.confirm(`선택한 ${correctionCodes.length}건을 신규계약 리스트에 추가하고, 올해 유형분석의 기존 이월 행만 취소할까요?`)) return
    setBusy(true); setError(""); setNotice("")
    try {
      const result = await responseData<{ count: number }>(await fetch(endpoint, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ codes: correctionCodes }),
      }))
      setNotice(`신규계약 리스트로 ${result.count}건 정정했습니다.`)
      setCorrections(prev => prev.filter(row => !correctionCodes.includes(row.code)))
      setCorrectionCodes([])
    } catch (reason) { setError(reason instanceof Error ? reason.message : "이월 정정에 실패했습니다.") }
    finally { setBusy(false) }
  }

  async function upload(mode: "preview" | "commit", source: File) {
    setBusy(true)
    setError("")
    setNotice("")
    if (mode === "preview") { setOpen(true); setFile(source); setPreview(null); setCarrySelection([]) }
    const form = new FormData()
    form.set("file", source)
    form.set("scope", initialKind)
    form.set("mode", replacement ? `replace-${mode}` : mode)
    if (replacement) form.set("snapshotId", replacement.id)
    if (mode === "commit" && preview) {
      form.set("revision", preview.revision)
      for (const code of carrySelection) form.append("carryover", code)
    }
    try {
      const result = await responseData<Preview>(await fetch(endpoint, { method: "POST", body: form }))
      if (mode === "preview") setPreview(result)
      else {
        setSnapshots(prev => [result.snapshot, ...prev.filter(item => item.id !== result.snapshot.id)])
        setSelected(prev => Object.fromEntries(Object.entries(prev).filter(([id]) => id !== result.snapshot.id)))
        setPreview(null)
        setFile(null)
        if (result.termination) onPendingSaved(result.termination)
        setNotice(result.summary?.counts ? `반영 완료 · 해지 ${result.summary.counts.termination.total}건 · 청구보류 ${result.summary.counts.hold.total}건 · 제외 ${result.summary.skipped?.length ?? 0}건`
          : replacement ? "스냅샷을 교체했습니다. 기존 계약과 유형분석은 변경되지 않았습니다."
          : `신규 ${result.summary.added}건 추가, ${result.summary.updated}건 갱신 · 유형분석 이월 ${result.carried ?? 0}건 · 스냅샷 저장 완료`)
        setReplacement(null)
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "파일을 처리하지 못했습니다.")
    } finally { setBusy(false) }
  }

  async function deleteSnapshot(snapshot: SnapshotSummary) {
    if (!window.confirm(`${snapshot.filename} 스냅샷을 목록에서 삭제할까요? 이미 반영된 계약과 유형분석은 그대로 유지됩니다.`)) return
    setBusy(true)
    setError("")
    try {
      await responseData(await fetch(`${endpoint}?id=${encodeURIComponent(snapshot.id)}`, { method: "DELETE" }))
      setSnapshots(prev => prev.filter(item => item.id !== snapshot.id))
      setSelected(prev => Object.fromEntries(Object.entries(prev).filter(([id]) => id !== snapshot.id)))
    } catch (reason) { setError(reason instanceof Error ? reason.message : "스냅샷을 삭제하지 못했습니다.") }
    finally { setBusy(false) }
  }

  async function toggle(id: string) {
    if (selected[id]) {
      setSelected(prev => Object.fromEntries(Object.entries(prev).filter(([key]) => key !== id)))
      return
    }
    setError("")
    setLoadingId(id)
    try {
      const { snapshot } = await responseData<{ snapshot: ContractSnapshot }>(await fetch(`${endpoint}?id=${encodeURIComponent(id)}`, { cache: "no-store" }))
      setSelected(prev => ({ ...prev, [id]: snapshot }))
    } catch (reason) { setError(reason instanceof Error ? reason.message : "스냅샷을 불러오지 못했습니다.") }
    finally { setLoadingId("") }
  }

  async function download(rows: ArchiveRow[], list: ArchiveKind, snapshotAt?: string) {
    try {
      const { buildWorksheetsXlsx } = await import("@/lib/contract-activity-xlsx")
      const title = tabs.find(([key]) => key === list)?.[1] ?? "계약"
      const data = buildWorksheetsXlsx([{
        name: title,
        values: [[...fields, ...extraFields[list]], ...rows.map(row => values(row, list))],
        widths: [16, 27, 28, 16, 18, 15, 15, 14, 40, ...extraFields[list].map(() => 17)],
      }])
      const url = URL.createObjectURL(new Blob([new Uint8Array(data)], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }))
      const link = document.createElement("a")
      link.href = url
      const stamp = new Intl.DateTimeFormat("sv-SE", { dateStyle: "short", timeStyle: "medium", timeZone: "Asia/Seoul" }).format(snapshotAt ? new Date(snapshotAt) : new Date()).replace(/:/g, "-").replace(" ", "_")
      link.download = `${title}_${snapshotAt ? "스냅샷" : "현재목록"}_${stamp}.xlsx`
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch { setError("엑셀을 만들지 못했습니다.") }
  }

  return <Dialog open={open} onOpenChange={setOpen}>
    <div className="mb-3 flex justify-end">
      <DialogTrigger asChild>
        <button type="button" className={button}><FileSpreadsheet size={16} aria-hidden="true" /> 엑셀</button>
      </DialogTrigger>
    </div>
    <DialogContent className="flex max-h-[85dvh] min-w-0 flex-col gap-0 overflow-hidden bg-white p-0 sm:max-w-4xl">
      <header className="border-b border-slate-200 px-5 pb-3 pt-5 pr-12">
        <DialogTitle>{initialKind === "contracts" ? "신규계약 엑셀" : "해지 진행사항 엑셀"}</DialogTitle>
        <DialogDescription className="sr-only">계약 엑셀 올리기 및 주차별 스냅샷 내리기</DialogDescription>
        <div className="mt-4 flex gap-2" aria-label="엑셀 작업">
          {canUpload && <button type="button" className={`${button} ${mode === "upload" ? "border-blue-600 text-blue-700" : ""}`} aria-pressed={mode === "upload"} disabled={busy} onClick={() => { if (mode !== "upload") { setReplacement(null); setPreview(null); setFile(null) }; setError(""); setMode("upload") }}>
            <Upload size={15} aria-hidden="true" /> 올리기
          </button>}
          <button type="button" className={`${button} ${mode === "download" ? "border-blue-600 text-blue-700" : ""}`} aria-pressed={mode === "download"} onClick={() => { setError(""); setMode("download") }}>
            <Download size={15} aria-hidden="true" /> 내리기
          </button>
        </div>
      </header>
      <div className="min-h-0 min-w-0 overflow-y-auto overscroll-contain px-5 py-4">
        {error && <p role="alert" className="mb-3 text-sm text-rose-700">{error}</p>}
        {mode === "upload" ? <div className="space-y-3">
          {replacement && <p className="break-all text-sm font-medium">스냅샷 교체: {replacement.filename}</p>}
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <input ref={input} type="file" accept=".xlsx,.xlsm" className="hidden" onChange={event => {
              const source = event.target.files?.[0]
              event.target.value = ""
              if (source) void upload("preview", source)
            }} />
            <button type="button" className={button} disabled={busy} onClick={() => input.current?.click()}><FileSpreadsheet size={15} aria-hidden="true" /> 파일 선택</button>
            <span className="break-all text-slate-600">{file?.name ?? ".xlsx, .xlsm · 최대 3MB"}</span>
          </div>
          {notice && <p role="status" className="text-sm text-emerald-800">{notice}</p>}
          {busy && <p role="status" className="text-sm text-slate-700">엑셀 처리 중…</p>}
          {preview && file && <div className="space-y-2 border-t border-slate-200 pt-3 text-sm">
            {!replacement && !preview.summary.counts && <p className="font-semibold">신규 추가 {preview.summary.added}건 · 갱신 {preview.summary.updated}건 · 유지 {preview.summary.unchanged}건 · 통합관리 중복 제외 {preview.summary.alreadyIntegrated}건</p>}
            <p>{contextTabs.map(([key, title]) => `${title} ${preview.snapshot.counts[key]}건 (${preview.snapshot.sources[key] === "excel" ? "엑셀" : "현재 목록"})`).join(" · ")}</p>
            {replacement && <p>스냅샷만 교체합니다. 현재 목록은 유지됩니다.</p>}
            {preview.summary?.counts && <>
              {(["termination", "hold"] as const).map(key => {
                const count = preview.summary.counts![key]
                return <p key={key}>{key === "termination" ? "해지" : "청구보류"} 추가 {count.added} · 갱신 {count.updated} · 동일 {count.unchanged} · 반영 후 총 {count.total}건</p>
              })}
              <p>기존 행은 삭제하지 않습니다. 해지확정은 별도 처리합니다.</p>
              {!!preview.summary.skipped?.length && <p className="text-amber-800">타 목록·확정·보류 해제 이력으로 제외: {preview.summary.skipped.join(", ")}</p>}
              {saving && <p>현재 입력 내용을 먼저 저장해주세요.</p>}
            </>}
            {!!preview.carryovers?.length && <fieldset className="space-y-1 border-y border-slate-200 py-2">
              <legend className="font-semibold">{preview.carryoverYear}년 유형분석에 이월할 계약</legend>
              <p className="text-slate-600">계약서통합관리에는 있지만 전년도 최종본과 올해 유형분석에 없는 계약입니다. 체크한 건만 유형분석에 반영됩니다.</p>
              {preview.carryovers.map(row => <label key={row.code} className="flex min-h-8 items-center gap-2">
                <input type="checkbox" disabled={busy} checked={carrySelection.includes(row.code)} onChange={event => {
                  const checked = event.target.checked
                  setCarrySelection(prev => checked ? [...prev, row.code] : prev.filter(code => code !== row.code))
                }} />
                <span>{row.code} · {row.company}{row.department && ` · ${row.department}`}</span>
              </label>)}
            </fieldset>}
            {!!preview.summary?.conflicts.length && <p className="break-all text-rose-700">반영 전 확인 필요: {preview.summary.conflicts.join(", ")}</p>}
            <div className="flex flex-wrap gap-2">
              <button className={button} type="button" disabled={busy || !!preview.summary?.conflicts.length || (!!preview.summary?.counts && saving)} onClick={() => void upload("commit", file)}>{replacement ? "스냅샷 교체 저장" : "반영 및 스냅샷 저장"}</button>
              <button className={button} type="button" disabled={busy} onClick={() => { setPreview(null); setFile(null); setError("") }}>선택 취소</button>
            </div>
          </div>}
        </div> : <div className="space-y-3">
          {notice && <p role="status" className="text-sm text-emerald-800">{notice}</p>}
          <div className="space-y-2 border-b border-slate-200 pb-3">
            <h3 className="text-sm font-semibold text-slate-900">현재 대시보드 목록</h3>
            <div className="flex flex-wrap gap-2">
              {contextTabs.map(([key, title]) => <button className={button} type="button" key={key} onClick={() => void download((currentRows[key] ?? []).map(row => liveExportRow(row, key)), key)}>
                <Download size={15} aria-hidden="true" /> {title} 다운로드 ({currentRows[key]?.length ?? 0}건)
              </button>)}
            </div>
          </div>
          {canUpload && corrections.length > 0 && <fieldset className="space-y-1 border-b border-slate-200 pb-3 text-sm">
            <legend className="font-semibold">신규계약 리스트로 이월 정정</legend>
            {corrections.map(row => <label key={row.code} className="flex min-h-8 items-center gap-2">
              <input type="checkbox" disabled={busy} checked={correctionCodes.includes(row.code)} onChange={event => {
                const checked = event.target.checked
                setCorrectionCodes(prev => checked ? [...prev, row.code] : prev.filter(code => code !== row.code))
              }} />{row.code} · {row.company} · {row.department}
            </label>)}
            <button type="button" className={button} disabled={busy || !correctionCodes.length} onClick={() => void correctCarryovers()}>선택 건 정정</button>
          </fieldset>}
          {canViewArchives && <>
          <h3 className="text-sm font-semibold text-slate-900">과거 스냅샷</h3>
          {contextTabs.length > 1 && <div className="flex flex-wrap gap-2" aria-label="과거 스냅샷 목록">
            {contextTabs.map(([key, title]) => <button type="button" key={key} aria-pressed={kind === key} className={`${button} ${kind === key ? "border-blue-600 text-blue-700" : ""}`} onClick={() => setKind(key)}>{title}</button>)}
          </div>}
          {historyLoading && <p role="status" className="text-sm">주차별 목록 불러오는 중…</p>}
          {!historyLoading && snapshots.length === 0 && !error && <p className="py-2 text-sm text-slate-500">저장된 스냅샷이 없습니다.</p>}
          {groupSnapshotsByWeek(snapshots).map(week => <section key={week.key} className="border-t border-slate-200 pt-3" aria-label={week.label}>
            <h3 className="mb-1 text-sm font-bold text-slate-800">{week.label}</h3>
            <ul className="divide-y divide-slate-100">
              {week.snapshots.map(item => {
                const snapshot = selected[item.id]
                return <li key={item.id} className="py-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2"><label className="flex min-h-9 cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                    <input type="checkbox" checked={Boolean(snapshot)} disabled={!!loadingId} onChange={() => void toggle(item.id)} />
                    <time dateTime={item.at} className="font-medium">{date.format(new Date(item.at))}</time>
                    <span className="min-w-0 break-all text-slate-600">{item.filename}</span>
                    <span className="text-slate-600">{item.actor} · {item.counts[kind]}건</span>
                  </label>{canUpload && <div className="flex gap-2">
                    <button type="button" className={button} disabled={busy} onClick={() => { setError(""); setNotice(""); setPreview(null); setFile(null); setReplacement(item); setMode("upload") }}>교체</button>
                    <button type="button" className={button} aria-label={`${item.filename} 스냅샷 삭제`} title="스냅샷 삭제" disabled={busy} onClick={() => void deleteSnapshot(item)}><Trash2 size={15} aria-hidden="true" /></button>
                  </div>}</div>
                  {snapshot && <div className="mb-2 mt-1 space-y-2 border-l-2 border-slate-200 pl-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                      <span className="text-slate-600">{snapshot.sources[kind] === "excel" ? "업로드한 엑셀" : "저장 당시 목록"}</span>
                      <div className="flex flex-wrap gap-2">
                        <button type="button" className={button} onClick={() => void download(snapshot.sheets[kind], kind, snapshot.at)}><Download size={15} aria-hidden="true" /> 스냅샷 다운로드</button>
                      </div>
                    </div>
                    {snapshot.sheets[kind].length ? <div className="max-h-56 overflow-auto rounded-md border border-slate-200">
                      <table className="w-full min-w-[760px] text-left text-xs">
                        <thead className="sticky top-0 bg-slate-100"><tr>{[...fields, ...extraFields[kind]].map(field => <th key={field} scope="col" className="px-2 py-2">{field}</th>)}</tr></thead>
                        <tbody>{snapshot.sheets[kind].map((row, i) => <tr key={`${row.code}-${i}`} className="border-b border-slate-100">{values(row, kind).map((value, j) => <td key={j} className="px-2 py-2">{value || "-"}</td>)}</tr>)}</tbody>
                      </table>
                    </div> : <p className="text-sm text-slate-500">이 스냅샷에 해당 목록의 기록이 없습니다.</p>}
                  </div>}
                </li>
              })}
            </ul>
          </section>)}
          </>}
        </div>}
      </div>
    </DialogContent>
  </Dialog>
}
