"use client"

import { useEffect, useRef, useState } from "react"
import { Eye, EyeOff, KeyRound, LockKeyhole, Settings, Target, X } from "lucide-react"

function AnnualPasswordInput({ label, value, onChange, newPassword = false }: { label: string; value: string; onChange: (value: string) => void; newPassword?: boolean }) {
  const [visible, setVisible] = useState(false)
  return <label className="grid gap-2 text-sm font-semibold">{label}<span className="relative block">
    <input className="h-11 w-full rounded-lg border border-slate-200 bg-white pl-3 pr-12 text-sm font-normal outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100" type={visible ? "text" : "password"} autoComplete={newPassword ? "new-password" : "current-password"} minLength={newPassword ? 8 : undefined} maxLength={128} required value={value} onChange={(event) => onChange(event.target.value)} />
    <button type="button" title={visible ? "비밀번호 숨기기" : "비밀번호 보기"} aria-label={`${label} ${visible ? "숨기기" : "보기"}`} aria-pressed={visible} onClick={() => setVisible((old) => !old)} className="absolute right-1 top-1 inline-flex h-9 w-9 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100">{visible ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}</button>
  </span></label>
}

export function AnnualReportSettings({ year, beforeAction, onYearChange }: { year: number; beforeAction: () => boolean; onYearChange?: (year: number) => void | Promise<void> }) {
  const [open, setOpen] = useState(false)
  const [panel, setPanel] = useState<"home" | "targets" | "password" | "close">("home")
  const [snapshot, setSnapshot] = useState<any>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [password, setPassword] = useState("")
  const [nextPassword, setNextPassword] = useState("")
  const [confirmPassword, setConfirmPassword] = useState("")
  const [opening, setOpening] = useState("")
  const [targets, setTargets] = useState<string[]>([])
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = dialog.current
    if (!element) return
    if (open && !element.open) element.showModal()
    else if (!open && element.open) element.close()
  }, [open])
  function close() {
    if (busy) return
    setOpen(false); setPassword(""); setNextPassword(""); setConfirmPassword("")
  }
  const control = "h-11 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
  async function show() {
    setSnapshot(null)
    setOpen(true); setBusy(true); setError(""); setPanel("home"); setPassword(""); setNextPassword(""); setConfirmPassword("")
    try {
      const response = await fetch(`/api/annual-reports?year=${year}`, { cache: "no-store" })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || "설정을 불러오지 못했습니다.")
      setSnapshot(result)
      setOpening(String(result.weeklyReport.openingContracts ?? result.weeklyReport.manualSummary?.totalContracts ?? 0))
      setTargets(Array.from({ length: 12 }, (_, index) => String(result.weeklyReport.goalRows?.[index]?.netTarget ?? 0)))
    } catch (e) { setError(e instanceof Error ? e.message : "조회 실패") } finally { setBusy(false) }
  }
  function changeYear(value: number) {
    if (!beforeAction()) return
    if (onYearChange) { void onYearChange(value); return }
    const url = new URL(location.href); url.searchParams.set("view", "manual-input"); url.searchParams.set("reportYear", String(value)); location.assign(url.href)
  }
  async function submit() {
    if (!snapshot || !beforeAction()) return
    setBusy(true); setError("")
    try {
      const response = await fetch("/api/annual-reports", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: panel, year, revision: snapshot.annual.revision, password, newPassword: nextPassword, confirmPassword, opening: Number(opening), targets: targets.map(Number) }) })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || "저장 실패")
      setPassword(""); setNextPassword(""); setConfirmPassword("")
      if (onYearChange) { await onYearChange(panel === "close" ? result.activeYear : year); setOpen(false); return }
      const url = new URL(location.href)
      url.searchParams.set("view", "manual-input")
      url.searchParams.set("reportYear", String(panel === "close" ? result.activeYear : year))
      location.assign(url.href)
    } catch (e) { setError(e instanceof Error ? e.message : "저장 실패") } finally { setBusy(false) }
  }
  const closed = Boolean(snapshot?.annual?.closedAt)
  return <>
    <button type="button" title="연간 실적 설정" aria-label="연간 실적 설정" onClick={() => void show()} className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"><Settings className="h-5 w-5" /></button>
    <dialog ref={dialog} aria-labelledby="annual-settings-title" aria-describedby="annual-settings-description" onCancel={(event) => { event.preventDefault(); close() }} onClose={close} className={`fixed inset-0 m-auto max-h-[85dvh] w-[calc(100%-2rem)] space-y-4 overflow-y-auto rounded-lg border border-slate-200 bg-white p-6 text-slate-950 shadow-xl backdrop:bg-black/50 ${panel === "targets" ? "max-w-3xl" : "max-w-lg"}`}>
        <div className="space-y-2 pr-8"><h2 id="annual-settings-title" className="text-lg font-semibold">{panel === "home" ? "연간 실적 설정" : panel === "targets" ? `${year}년 판매목표` : panel === "password" ? "마감 비밀번호 변경" : `${year}년 연간 마감`}</h2><p id="annual-settings-description" className="text-sm text-slate-500">{panel === "close" ? `마감 후 ${year}년은 읽기 전용으로 보존하고 ${year + 1}년을 생성합니다. 마감은 되돌릴 수 없습니다.` : "연도별 보고서와 판매목표, 마감 상태를 관리합니다."}</p></div>
        <button type="button" aria-label="연간 설정 닫기" disabled={busy} onClick={close} className="absolute right-4 top-4 inline-flex h-8 w-8 items-center justify-center rounded-md hover:bg-slate-100 disabled:opacity-40"><X className="h-4 w-4" /></button>
        {busy && !snapshot && <p role="status">불러오는 중입니다.</p>}
        {snapshot && panel === "home" && <>
          <label className="grid gap-2 text-sm font-semibold">보고서 연도<select className={control} value={year} disabled={busy} onChange={(e) => changeYear(Number(e.target.value))}>{snapshot.annual.years.map((value: string) => <option key={value} value={value}>{value}년</option>)}</select></label>
          <p className="rounded-lg bg-slate-50 p-3 text-sm text-slate-600">{closed ? `마감 · 읽기 전용 (${new Date(snapshot.annual.closedAt).toLocaleDateString("ko-KR")})` : "작성 가능"}</p>
          <div className="divide-y rounded-lg border border-slate-200">
            {!closed && <button type="button" disabled={busy} onClick={() => setPanel("targets")} className="flex w-full items-center gap-3 p-4 text-left text-sm font-semibold hover:bg-slate-50"><Target className="h-5 w-5 text-blue-600" />판매목표 설정</button>}
            <button type="button" disabled={busy} onClick={() => setPanel("password")} className="flex w-full items-center gap-3 p-4 text-left text-sm font-semibold hover:bg-slate-50"><KeyRound className="h-5 w-5" />마감 비밀번호 변경</button>
            {!closed && <button type="button" disabled={busy} onClick={() => setPanel("close")} className="flex w-full items-center gap-3 p-4 text-left text-sm font-semibold text-rose-700 hover:bg-rose-50"><LockKeyhole className="h-5 w-5" />연간 마감</button>}
          </div>
        </>}
        {snapshot && panel !== "home" && <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void submit() }}>
          {panel === "targets" ? <>
            <label className="grid gap-2 text-sm font-semibold">연초 계약대수<input className={control} type="number" min={0} step={1} required value={opening} onChange={(e) => setOpening(e.target.value)} /></label>
            <div className="grid grid-cols-3 gap-3 sm:grid-cols-6">{targets.map((value, index) => <label key={index} className="grid gap-2 text-sm">{index + 1}월 순증<input className={control} type="number" step={1} required value={value} onChange={(e) => setTargets((old) => old.map((v, i) => i === index ? e.target.value : v))} /></label>)}</div>
            <p className="rounded-lg bg-blue-50 p-3 text-sm text-blue-800">연간 순증 {targets.reduce((sum, value) => sum + Number(value), 0)}대 · 연말 목표 {Number(opening) + targets.reduce((sum, value) => sum + Number(value), 0)}대</p>
          </> : <>
            <AnnualPasswordInput key={panel} label={panel === "password" ? "현재 마감 비밀번호" : "마감 비밀번호"} value={password} onChange={setPassword} />
            {panel === "password" && <><AnnualPasswordInput label="새 비밀번호" value={nextPassword} onChange={setNextPassword} newPassword /><AnnualPasswordInput label="새 비밀번호 확인" value={confirmPassword} onChange={setConfirmPassword} newPassword /></>}
          </>}
          <div className="flex justify-end gap-2"><button type="button" disabled={busy} onClick={() => { setPanel("home"); setError(""); setPassword(""); setNextPassword(""); setConfirmPassword("") }} className="h-10 rounded-lg border px-4">뒤로</button><button type="submit" disabled={busy} className={`h-10 rounded-lg px-4 font-semibold text-white ${panel === "close" ? "bg-rose-600" : "bg-blue-600"}`}>{busy ? "처리 중…" : panel === "close" ? "마감 확정" : "저장"}</button></div>
        </form>}
        {error && <p role="alert" className="rounded-md bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
    </dialog>
  </>
}
