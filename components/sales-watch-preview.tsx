"use client"

import "./sales-watch.css"
import { headlineInstitutionOwner, priorityInstitutionOwner } from "@/lib/sales-watch-employer"
import territories from "@/lib/sales-watch-territories.json"

import { useEffect, useMemo, useRef, useState } from "react"
import { Activity, ArrowDownUp, ArrowUpRight, Bell, BriefcaseBusiness, Building2, ChevronDown, CircleHelp, Clock3, FileSpreadsheet, Filter, LayoutDashboard, LoaderCircle, Newspaper, Search, Settings2, Users, X, Target, BadgeCheck, CircleDot, ExternalLink, CalendarDays, Lightbulb, Image as ImageIcon } from "lucide-react"
import type { SalesWatchCrmRecord } from "@/lib/shared-db-store"
import type { CrmSignal } from "@/lib/sales-watch-crm-index"

type NewsResult = { industrySource?: string; newsIndustry?: string; industry?: string; title: string; description: string; url: string; naverUrl: string; thumbnail?: string; publishedAt: string; kind: "인사·조직" | "채용" | "기타"; crmLabel?: string; crmStatus?: "matched" | "unmatched" | "unavailable" | "unregistered"; crmSignals?: CrmSignal[]; newsCompany?: string; newsDepartment?: string; matchedCompany?: string; assignedOwner?: string; aiScore?: number; aiReason?: string; aiSummary?: string; aiAction?: string; aiOwner?: string; aiOwnerReason?: string; aiSourceType?: "기사 원문" | "검색 설명"; aiSourceCharacters?: number; aiModel?: string; crmMatches?: { company: string; department: string; industry: string; product: string; registeredRows: number; departmentMentioned: boolean; departmentRelated: boolean }[] }

const crmStatusLabel: Record<CrmSignal["status"], string> = {
  matched: "",
  unregistered: "CRM 미등록업체",
  unavailable: "CRM 조회 실패",
  "missing-snapshot": "CRM 자료 미등록",
  unknown: "회사 확인 필요",
}

function CrmSignalBadges({ signals, fallback }: { signals?: CrmSignal[]; fallback?: string }) {
  if (!signals?.length) return <div className="sw-crm-labels">{fallback || "CRM 확인 결과 없음"}</div>
  const quantity = (count: number, unit: CrmSignal["unit"]) => unit === "explicit"
    ? `유료 ${count.toLocaleString("ko-KR")}대`
    : `유료 등록 ${count.toLocaleString("ko-KR")}행`

  if (signals.every(signal => signal.scope === "peer")) return <ul className="sw-crm-peers" aria-label="회사별 CRM 유료 계약">
    {signals.map(signal => <li key={signal.company} className="sw-crm-peer">
      <Building2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <strong>{signal.company}</strong>
      <span className={signal.count !== null ? "sw-crm-peer-paid" : "sw-crm-peer-status"} title={signal.count !== null && signal.unit === "row-count" ? "CRM 등록 행 수이며 실제 단말기 대수는 확인되지 않았습니다." : undefined}>
        {signal.count !== null ? quantity(signal.count, signal.unit) : crmStatusLabel[signal.status]}
      </span>
    </li>)}
  </ul>

  return <div className={signals.some(signal => signal.scope) ? "sw-crm-labels sw-crm-labels-context" : "sw-crm-labels"} aria-label="CRM 매칭 결과">
    {signals.map(signal => <div className="sw-crm-label-group" key={signal.company}>
      {signal.company && <span className="sw-crm-badge"><Building2 className="h-3.5 w-3.5 shrink-0" /><span className="text-slate-500">{signal.scope === "group" ? "그룹 참고" : signal.scope === "industry" ? "업종 참고" : "회사명(CRM 조회)"}</span><strong>{signal.company}</strong></span>}
      {signal.companyNote && <span className="sw-crm-badge">{signal.companyNote}</span>}
      {signal.scopeNote && <span className="sw-crm-badge">{signal.scopeNote}</span>}
      {signal.count !== null
        ? <span className="sw-crm-badge sw-crm-badge-paid" title={signal.unit === "row-count" ? "등록 행수입니다. 실제 단말기 대수는 확인되지 않았습니다." : undefined}>
          {signal.department && <><span>{signal.departmentSource === "ai" ? "AI 매칭부서" : "기사 확인 부서"}</span><strong>{signal.department}</strong></>}
          <strong>{quantity(signal.count, signal.unit)}</strong>{!signal.department && !signal.scope && <span>회사 전체</span>}
        </span>
        : signal.scope && signal.status === "unknown" ? null : <span className="sw-crm-badge">{(signal.scope === "group" || signal.scope === "industry") && signal.status === "unregistered" ? "조회 범위 내 계약 없음" : crmStatusLabel[signal.status]}</span>}
      {signal.confirmedDepartments?.map(dept => <span key={dept.name} className="sw-crm-badge sw-crm-badge-dept">
        <span>{dept.source === "ai" ? "AI 매칭부서" : "공고 확인 부서"}</span><strong>{dept.name}</strong><span>{quantity(dept.count, signal.unit)}</span>
      </span>)}
      {signal.unmatchedDepartments?.map(name => <span key={name} className="sw-crm-badge">
        <strong>{name}</strong><span>CRM 부서 미확인</span>
      </span>)}
      {signal.candidates.map(dept => <span key={dept.name} className="sw-crm-badge sw-crm-badge-dept">
        <span>유관 부서 예상</span><strong>{dept.name}</strong><span>{quantity(dept.count, signal.unit)}</span>
      </span>)}
    </div>)}
  </div>
}

const newsDateFormat = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul", month: "long", day: "numeric", hour: "numeric", minute: "2-digit", hourCycle: "h23",
})

const seoulDate = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul" })
function localDate(value: string | number) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? "" : seoulDate.format(date)
}

function formatNewsDate(value: string) {
  const timestamp = Date.parse(value)
  if (!Number.isFinite(timestamp)) return "날짜 정보 없음"
  const parts = newsDateFormat.formatToParts(timestamp)
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find(value => value.type === type)?.value ?? ""
  const hour = Number(part("hour"))
  const month = part("month").replace(/월$/, "")
  const day = part("day").replace(/일$/, "")
  const weekday = "일월화수목금토"[new Date(timestamp + 9 * 60 * 60 * 1000).getUTCDay()]
  return `${month}월 ${day}일(${weekday}) ${hour < 12 ? "오전" : "오후"} ${hour % 12 || 12}:${part("minute")}`
}

type CompanyOwner = { company: string; owner: string; sector?: boolean }
type CRMMetadata = { importedAt: string; sourceFileName: string; sourceRowCount: number; companyCount: number; departmentPairCount: number; missingDepartmentCount: number; quantitySource: "explicit" | "row-count" }
type CRMDraft = { sourceFileName: string; sourceRowCount: number; quantitySource: "explicit" | "row-count"; records: SalesWatchCrmRecord[] }

function parseCRMWorkbook(file: File, onProgress: (rows: number) => void) {
  return new Promise<Omit<CRMDraft, "sourceFileName">>((resolve, reject) => {
    const worker = new Worker(new URL("./sales-watch-crm-worker.ts", import.meta.url), { type: "module" })
    worker.onmessage = (event: MessageEvent<{ ok: boolean; result?: Omit<CRMDraft, "sourceFileName">; rows?: number; error?: string }>) => {
      if (event.data.rows != null) { onProgress(event.data.rows); return }
      worker.terminate()
      if (event.data.ok && event.data.result) resolve(event.data.result)
      else reject(new Error(event.data.error || "CRM 엑셀을 읽지 못했습니다."))
    }
    worker.onerror = () => { worker.terminate(); reject(new Error("CRM 엑셀을 읽는 중 오류가 발생했습니다.")) }
    void file.arrayBuffer().then((buffer) => worker.postMessage(buffer, [buffer])).catch((error) => { worker.terminate(); reject(error) })
  })
}

function NewsThumbnail({ articleUrl, naverUrl, providedImage, kind }: {
  articleUrl: string; naverUrl: string; providedImage?: string; kind: NewsResult["kind"]
}) {
  const rootRef = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(false)
  const [images, setImages] = useState<string[]>(providedImage ? [providedImage] : [])
  const [finished, setFinished] = useState(false)
  const tried = useRef(new Set<string>())
  const sources = useRef([...new Set([articleUrl, naverUrl].filter(Boolean).map(url => url.replace(/^http:/i, "https:")))])
  const image = images[0]

  useEffect(() => {
    const node = rootRef.current
    if (!node || typeof IntersectionObserver === "undefined") { setVisible(true); return }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        observer.disconnect()
        setVisible(true)
      }
    }, { rootMargin: "240px" })
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (!visible || image) return
    const controller = new AbortController()
    async function load() {
      while (sources.current.length) {
        const source = sources.current[0]
        let candidates: string[] = []
        try {
          const response = await fetch(`/api/sales-watch/news/thumbnail?v=2&url=${encodeURIComponent(source)}`, {
            signal: AbortSignal.any([controller.signal, AbortSignal.timeout(6000)]),
          })
          if (response.ok) {
            const result = await response.json()
            candidates = (result.images ?? [result.image]).filter((url: unknown) =>
              typeof url === "string" && url.startsWith("https://") && !tried.current.has(url))
          }
        } catch { /* Try the alternate article if the publisher is unavailable. */ }
        if (controller.signal.aborted) return
        sources.current.shift()
        if (candidates.length) { setImages(candidates); return }
      }
      setFinished(true)
    }
    void load()
    return () => controller.abort()
  }, [visible, image])

  function nextImage() {
    tried.current.add(image)
    setImages(current => current.filter(url => url !== image))
  }

  const tone = kind === "인사·조직" ? "bg-violet-50 text-violet-400" : kind === "채용" ? "bg-sky-50 text-sky-500" : "bg-emerald-50 text-emerald-500"
  return <div ref={rootRef} className={`relative flex aspect-[16/10] w-full items-center justify-center overflow-hidden rounded-lg ${tone}`}>
    {image ? <img key={image} src={image} alt="기사 대표 이미지" loading="lazy" referrerPolicy="no-referrer"
      className="h-full w-full object-cover" onError={nextImage}
      onLoad={({ currentTarget }) => { if (currentTarget.naturalWidth < 40 || currentTarget.naturalHeight < 30) nextImage() }} />
      : finished ? <div className="flex flex-col items-center gap-1"><ImageIcon className="h-5 w-5" /><span className="text-[9px] font-semibold">이미지 없음</span></div>
      : <span role="status" aria-label="기사 사진 불러오는 중" className="absolute inset-0 motion-safe:animate-pulse bg-slate-100" />}
  </div>
}
type FinanceJob = { id: string; company: string; title: string; category: "시장·트레이딩" | "퀀트·리스크" | "금융데이터·디지털자산"; location: string; experience: string; employmentType: string; postedAt: string; deadline: string; active: boolean; url: string }
type TelegramJob = { crmSignals?: CrmSignal[]; crmLabel?: string; crmMatchLevel?: string; id: string; company: string; title: string; category: string; industry: string; assignedOwner: string; ownerReason: string; postedAt: string; deadline: string; url: string; telegramUrl: string }
type FinanceJobCategory = FinanceJob["category"] | "전체 금융 시그널"

type Signal = {
  id: number
  kind: "인사·조직" | "채용" | "공시"
  company: string
  title: string
  summary: string
  department: string
  publishedAt: string
  source: string
  url: string
  owner: string
  status: "미확인" | "대응중" | "완료"
  crm?: { department: string; devices: string; owner: string }
}

const initialSignals: Signal[] = [
  { id: 1, kind: "채용", company: "신한은행", title: "시장리스크·퀀트 모델링 전문인력 채용", summary: "시장리스크 측정 모델 고도화와 금융시장 데이터 분석을 담당할 경력 인력을 모집합니다.", department: "시장리스크부", publishedAt: "오늘 09:18", source: "채용 공고", url: "#", owner: "박혜리", status: "미확인", crm: { department: "S&T센터", devices: "단말기 40대 · 데이터피드 3종", owner: "홍길동" } },
  { id: 2, kind: "인사·조직", company: "우리은행", title: "자산관리그룹 내 디지털자산 전담 조직 신설", summary: "디지털자산 사업 추진을 위해 관련 조직을 신설하고 그룹 내 인력 재배치를 진행합니다.", department: "디지털자산부", publishedAt: "오늘 08:42", source: "인사 동정", url: "#", owner: "이홍민", status: "대응중", crm: { department: "자금시장그룹", devices: "단말기 26대 · 데이터피드 2종", owner: "이홍민" } },
  { id: 3, kind: "공시", company: "한화투자증권", title: "조직개편 및 주요 임원 보직 변경 공시", summary: "세일즈앤트레이딩 부문 산하 조직 개편과 본부장급 임원 인사가 공시됐습니다.", department: "세일즈앤트레이딩", publishedAt: "어제 17:36", source: "전자공시", url: "#", owner: "신무길", status: "미확인", crm: { department: "FICC파생운용팀", devices: "단말기 18대", owner: "신무길" } },
  { id: 4, kind: "채용", company: "케이뱅크", title: "디지털자산 사업전략 및 제휴 담당자 모집", summary: "가상자산 시장 분석, 제휴 전략 수립 및 관련 데이터 기반 신규 서비스를 담당합니다.", department: "신사업전략팀", publishedAt: "어제 15:10", source: "채용 공고", url: "#", owner: "정효준", status: "대응중", crm: undefined },
  { id: 5, kind: "인사·조직", company: "미래에셋증권", title: "글로벌마켓 사업부문 조직 확대", summary: "해외 파생상품 커버리지 확대를 위해 글로벌마켓 조직을 확장하고 담당 인력을 보강합니다.", department: "글로벌마켓부", publishedAt: "12월 1일", source: "언론 보도", url: "#", owner: "이상철", status: "완료", crm: { department: "글로벌마켓본부", devices: "단말기 32대 · 데이터피드 4종", owner: "이상철" } },
  { id: 6, kind: "공시", company: "가온데이터", title: "신규 금융데이터 플랫폼 사업 투자 결정", summary: "기업용 금융 데이터 플랫폼 구축을 위한 신규 투자와 전문인력 채용 계획을 발표했습니다.", department: "신사업추진실", publishedAt: "11월 30일", source: "전자공시", url: "#", owner: "미배정", status: "미확인", crm: undefined },
]

const kindStyles: Record<Signal["kind"], string> = {
  "인사·조직": "border-violet-200 bg-violet-50 text-violet-700",
  "채용": "border-sky-200 bg-sky-50 text-sky-700",
  "공시": "border-emerald-200 bg-emerald-50 text-emerald-700",
}

const statusStyles: Record<Signal["status"], string> = {
  "미확인": "border-slate-200 bg-white text-slate-600",
  "대응중": "border-amber-200 bg-amber-50 text-amber-700",
  "완료": "border-emerald-200 bg-emerald-50 text-emerald-700",
}

const recentNews = new Map<string, { at: number; items: NewsResult[] }>()
let recentJobs: { userId: string; at: number; items: TelegramJob[] } | undefined

export function SalesWatchPreview({ embedded = false, currentUser: embeddedUser }: { embedded?: boolean; currentUser?: { id: string; name: string; role: string; assignedIndustries: string[] } }) {
  const [signals, setSignals] = useState<Signal[]>(embedded ? [] : initialSignals)
  const [query, setQuery] = useState("")
  const [owner, setOwner] = useState("전체 담당자")
  const [tab, setTab] = useState("전체")
  const [kind, setKind] = useState("전체 유형")
  const [notice, setNotice] = useState("")
  const [newsQuery, setNewsQuery] = useState("")
  const [jobQuery, setJobQuery] = useState("")
  const [newsVisibleCount, setNewsVisibleCount] = useState(30)
  const [jobsVisibleCount, setJobsVisibleCount] = useState(30)
  const [newsResults, setNewsResults] = useState<NewsResult[]>(() => {
    const saved = embeddedUser?.id ? recentNews.get(embeddedUser.id+"|금융") : undefined
    return saved && Date.now()-saved.at < 120000 ? saved.items : []
  })
  const [newsTotal, setNewsTotal] = useState(0)
  const [newsError, setNewsError] = useState("")
  const [newsLoading, setNewsLoading] = useState(false)
  const [newsAiLoading, setNewsAiLoading] = useState(false)
  const [newsAiError, setNewsAiError] = useState("")
  const newsRequestId = useRef(0)
  const activeNewsQuery = useRef("금융")
  const [companyOwners, setCompanyOwners] = useState<CompanyOwner[]>([])
  const [financeQuery, setFinanceQuery] = useState("")
  const [financeJobs, setFinanceJobs] = useState<FinanceJob[]>([])
  const [financeCategory, setFinanceCategory] = useState<FinanceJobCategory>("퀀트·리스크")
  const [financeLoading, setFinanceLoading] = useState(false)
  const [financeError, setFinanceError] = useState("")
  const userId = embeddedUser?.id
  const cached = userId && recentJobs?.userId === userId && Date.now() - recentJobs.at < 120000 ? recentJobs : undefined
  const [telegramJobs, setTelegramJobs] = useState<TelegramJob[]>(() => cached?.items ?? [])
  const [telegramLoading, setTelegramLoading] = useState(true)
  const [telegramError, setTelegramError] = useState("")
  const [jobOwnerFilter, setJobOwnerFilter] = useState<"mine" | "all">("mine")
  const [currentUser, setCurrentUser] = useState<{ id: string; name: string; role?: string; assignedIndustries: string[] } | null>(embeddedUser || null)
  const [sessionReady, setSessionReady] = useState(false)
  useEffect(() => { setNewsVisibleCount(30) }, [newsQuery, jobOwnerFilter])
  useEffect(() => { setJobsVisibleCount(30) }, [jobQuery, jobOwnerFilter])
  const [crmSnapshot, setCrmSnapshot] = useState<CRMMetadata | null>(null)
  const [crmLookup, setCrmLookup] = useState<"loading" | "ready" | "empty" | "error">("loading")
  const [crmLookupVersion, setCrmLookupVersion] = useState(0)
  const [crmDraft, setCrmDraft] = useState<CRMDraft | null>(null)
  const [crmBusy, setCrmBusy] = useState(false)
  const [crmMessage, setCrmMessage] = useState("")
  const [crmError, setCrmError] = useState("")
  const crmFileRef = useRef<HTMLInputElement>(null)
  const [canManageCrm, setCanManageCrm] = useState(false)

  useEffect(() => {
    let cancelled = false
    fetch("/api/sales-watch/owners", { cache: "no-store" }).then(async (response) => {
      if (!response.ok) return null
      return response.json()
    }).then((payload) => {
      if (!cancelled && Array.isArray(payload?.companies)) {
        setCompanyOwners(payload.companies)
      }
    }).catch(() => {})
    return () => { cancelled = true }
  }, [])

  useEffect(() => {
    let cancelled = false
    setCrmLookup("loading")
    fetch("/api/sales-watch/crm", { cache: "no-store" }).then(async (response) => {
      if (!response.ok) throw new Error("CRM lookup failed")
      const payload = await response.json()
      if (cancelled) return
      if (payload?.available === true && payload.snapshot && localDate(payload.snapshot.importedAt)) {
        setCrmSnapshot(payload.snapshot)
        setCrmLookup("ready")
      } else if (payload?.available === false && payload.snapshot === null) {
        setCrmSnapshot(null)
        setCrmLookup("empty")
      } else {
        throw new Error("Invalid CRM response")
      }
      setCanManageCrm(payload.canManage === true)
    }).catch(() => { if (!cancelled) setCrmLookup("error") })
    return () => { cancelled = true }
  }, [crmLookupVersion])

  const selectCRMFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ""
    if (!file) return
    setCrmError("")
    setCrmMessage("")
    setCrmBusy(true)
    try {
      if (!file.name.toLocaleLowerCase().endsWith(".xlsx")) throw new Error(".xlsx 파일을 선택해주세요.")
      if (file.size > 30 * 1024 * 1024) throw new Error("파일은 30MB 이하만 등록할 수 있습니다.")
      setCrmMessage("CRM 엑셀을 백그라운드에서 읽고 있습니다.")
      const parsed = await parseCRMWorkbook(file, (rows) => setCrmMessage(`CRM 엑셀 확인 중 · ${rows.toLocaleString()}행 처리`))
      setCrmDraft({ ...parsed, sourceFileName: file.name })
      const uniqueCompanies = new Set(parsed.records.map((record) => record.company.toLocaleLowerCase().replace(/[\s·.,()（）\-_/]/g, "")))
      setCrmMessage(`미리보기 완료 · 단말기 등록 ${parsed.sourceRowCount.toLocaleString()}건 · 고객사 ${uniqueCompanies.size.toLocaleString()}곳 · 부서/상품 묶음 ${parsed.records.length.toLocaleString()}건`)
    } catch (error) {
      setCrmDraft(null)
      setCrmError(error instanceof Error ? error.message : "CRM 엑셀을 읽지 못했습니다.")
    } finally { setCrmBusy(false) }
  }

  const saveCRM = async () => {
    if (!crmDraft) return
    setCrmBusy(true)
    setCrmError("")
    try {
      const response = await fetch("/api/sales-watch/crm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(crmDraft),
      })
      const payload = await response.json()
      if (!response.ok) throw new Error(payload.error || "CRM DB 저장에 실패했습니다.")
      setCrmLookupVersion(version => version + 1)
      setCrmMessage(`CRM DB 저장 완료 · ${Number(payload.companyCount).toLocaleString()}개 고객사 · ${Number(payload.departmentPairCount).toLocaleString()}개 부서 조합`)
      setCrmDraft(null)
    } catch (error) {
      setCrmError(error instanceof Error ? error.message : "CRM DB 저장에 실패했습니다.")
    } finally { setCrmBusy(false) }
  }

  useEffect(() => {
    let cancelled = false
    if (embeddedUser) { setCurrentUser(embeddedUser); setSessionReady(true); return }
    fetch("/api/auth/session", { cache: "no-store" }).then((response) => response.json()).then((payload) => {
      if (cancelled) return
      if (payload?.authenticated && payload.user) {
        setCurrentUser({ id: String(payload.user.id || ""), name: String(payload.user.name || ""), role: String(payload.user.role || ""), assignedIndustries: Array.isArray(payload.user.assignedIndustries) ? payload.user.assignedIndustries : [] })
        if (!payload.user.name) setJobOwnerFilter("all")
      } else {
        setJobOwnerFilter("all")
      }
      setSessionReady(true)
    }).catch(() => { if (!cancelled) { setJobOwnerFilter("all"); setSessionReady(true) } })
    return () => { cancelled = true }
  }, [embeddedUser])

  useEffect(() => {
    let cancelled = false
    const loadTelegramJobs = async () => {
      setTelegramLoading(true)
      setTelegramError("")
      try {
        const response = await fetch("/api/sales-watch/telegram", { cache: "no-store" })
        const payload = await response.json()
        if (!response.ok) throw new Error(payload.error || "텔레그램 채용공고를 불러오지 못했습니다.")
        if (!cancelled) {
          const items = Array.isArray(payload.items) ? payload.items : []
          if (userId) recentJobs = { userId, at: Date.now(), items }
          setTelegramJobs(items)
        }
      } catch (error) {
        if (!cancelled) setTelegramError(error instanceof Error ? error.message : "텔레그램 채용공고를 불러오지 못했습니다.")
      } finally { if (!cancelled) setTelegramLoading(false) }
    }
    void loadTelegramJobs()
    const timer = window.setInterval(() => { void loadTelegramJobs() }, 15 * 60 * 1000)
    return () => { cancelled = true; window.clearInterval(timer) }
  }, [userId])

  const requestNews = async (term: string) => {
    const requestId = ++newsRequestId.current
    const searchTerm = term.trim() || "금융"
    activeNewsQuery.current = searchTerm
    if (term.trim().length === 1) { setNewsError("검색어를 두 글자 이상 입력해주세요."); return }
    setNewsLoading(true)
    setNewsError("")
    const saved = userId ? recentNews.get(userId+"|"+searchTerm) : undefined
    if (saved && Date.now()-saved.at < 120000) { setNewsResults(saved.items); setNewsLoading(false) }
    try {
      const terms = !term.trim() || term === "금융" ? ["금융", "금융 인사", "은행 조직개편"] : [searchTerm]
      const unique = new Map<string, NewsResult>()
      let succeeded = 0
      await Promise.allSettled(terms.map(async query => {
        const response = await fetch(`/api/sales-watch/news?query=${encodeURIComponent(query)}&display=100`, { cache: "no-store", signal: AbortSignal.timeout(12000) })
        const payload = await response.json()
        if (!response.ok) throw new Error(payload.error || "뉴스 조회 실패")
        if (requestId !== newsRequestId.current) return
        succeeded++
        for (const item of payload.items || []) unique.set(item.url || item.naverUrl, item)
        const items = [...unique.values()].sort((a,b)=>Date.parse(b.publishedAt)-Date.parse(a.publishedAt))
        if (userId) {
          if (recentNews.size > 10) recentNews.delete(recentNews.keys().next().value!)
          recentNews.set(userId+"|"+searchTerm,{at:Date.now(),items})
        }
        setNewsResults(items)
        setNewsTotal(items.length)
        setNewsLoading(false)
      }))
      if (requestId !== newsRequestId.current) return
      if (!succeeded) throw new Error("뉴스를 불러오지 못했습니다. 기존 결과가 있으면 유지합니다.")

    } catch (error) {
      setNewsError(error instanceof Error ? error.message : "뉴스를 불러오지 못했습니다.")

      setNewsAiLoading(false)
    } finally { if (requestId === newsRequestId.current) setNewsLoading(false) }
  }

  useEffect(() => {
    void requestNews("금융")
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void requestNews(activeNewsQuery.current) }, 60000)
    return () => window.clearInterval(timer)
  }, [userId])

  const searchNews = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    void requestNews(newsQuery.trim())
  }

  const searchFinanceJobs = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const term = financeQuery.trim()
    if (term.length < 2) { setFinanceError("직무나 회사 검색어를 두 글자 이상 입력해주세요."); return }
    setFinanceLoading(true)
    setFinanceError("")
    try {
      const response = await fetch(`/api/sales-watch/jobs?query=${encodeURIComponent(term)}`, { cache: "no-store" })
      const payload = await response.json()
      if (!response.ok) throw new Error(payload.error || "채용 공고를 불러오지 못했습니다.")
      setFinanceJobs(payload.items || [])
    } catch (error) {
      setFinanceError(error instanceof Error ? error.message : "채용 공고를 불러오지 못했습니다.")
      setFinanceJobs([])
    } finally { setFinanceLoading(false) }
  }

  const matchNewsOwner = (item: NewsResult & { headlineIndustry?: "기업" | "기타금융"; newsIndustry?: string }) => {
    const explicitCompanies = item.crmSignals?.filter(signal => signal.company && !signal.scope) ?? []
    const priority = explicitCompanies.length === 1 ? priorityInstitutionOwner(explicitCompanies[0].company) : headlineInstitutionOwner(item.title)
    if (priority) return priority
    const rawText = item.title
    const articleText = rawText.replace(/[\s·.,()（）]/g, "").toLocaleLowerCase()
    if (item.headlineIndustry) return { company: item.headlineIndustry, owner: item.headlineIndustry === "기업" ? "이홍민" : "정진영", sector: true }
    if (item.crmSignals?.some(signal => signal.companyNote === "이우성 대표 소속 후보")) return { company: "기업", owner: "이홍민", sector: true }
    if (/한투\s*운용|한국투자\s*신탁운용/.test(item.title)) return { company: "자산운용", owner: "조홍희", sector: true }
    if (/디지털자산|가상자산|블록체인|토큰증권|암호화폐|crypto|digital asset/i.test(rawText)) return { company: "디지털자산", owner: "정효준", sector: true }
    if (/(?:SK|에스케이)\s*케미칼|(?:SGC|에스지씨)\s*(?:에너지|이앤씨|E\s*&\s*C)|한미약품|(?:HK|에이치케이)\s*이노엔/i.test(item.title)) return { company: "기업", owner: "이홍민", sector: true }
    if (/신협재단|신협사회공헌재단|신협중앙회/.test(item.title)) return { company: "신협", owner: "정진영", sector: true }
    if (/신한\s*(?:라이프|생명)/.test(item.title)) return { company: "보험", owner: "박혜리", sector: true }
    if (/(?:나이스|NICE)\s*신용\s*평가/i.test(item.title)) return { company: "기타금융", owner: "정진영", sector: true }
    if (/저축\s*은행/.test(item.title)) return { company: "기타금융", owner: "정진영", sector: true }
    if (/SC\s*제일은행|스탠다드\s*차타드|한국씨티은행|씨티은행|HSBC|외국계|외은\s*지점/i.test(rawText) ||
        /외국계|외은지점/.test(item.newsIndustry ?? "")) return { company: "외국계", owner: "정진영", sector: true }
    const companyPattern = /[가-힣A-Za-z0-9]+(?:카드|은행|증권|보험|생명|캐피탈|자산운용)/
    const namedCompany = item.title.match(companyPattern)?.[0]
    if (namedCompany) {
      const exactOwner = [...companyOwners].sort((a, b) => b.company.length - a.company.length).find(({ company }) => namedCompany.includes(company) || company.includes(namedCompany))
      if (exactOwner) return exactOwner
      if (/카드/.test(namedCompany)) return { company: "카드", owner: "정진영", sector: true }
      if (/은행/.test(namedCompany)) return { company: namedCompany, owner: "정효준" }
      if (/보험|생명/.test(namedCompany)) return { company: namedCompany, owner: "박혜리" }
      if (/증권/.test(namedCompany)) return { company: namedCompany, owner: /^[가-사]/.test(namedCompany) ? "이상철" : "신무길" }
    }
    const matchedCompany = [...companyOwners].sort((a, b) => b.company.length - a.company.length).find(({ company }) => {
      const normalizedCompany = company.replace(/[\s·.,()（）]/g, "").toLocaleLowerCase()
      return normalizedCompany.length >= 2 && articleText.includes(normalizedCompany)
    })
    if (matchedCompany) return matchedCompany
    if (/저축\s*은행/.test(rawText)) return { company: "기타금융", owner: "정진영", sector: true }
    if (/은행/.test(rawText)) return { company: "은행", owner: "정효준", sector: true }
    if (/보험|생명보험|손해보험/.test(rawText)) return { company: "보험", owner: "박혜리", sector: true }
    if (/자산운용|연기금|연금/.test(rawText)) return { company: "자산운용·연기금", owner: "조홍희", sector: true }
    if (/금융위원회|금융감독원|한국거래소|예탁결제원|정부기관/.test(rawText)) return { company: "정부기관", owner: "신무길", sector: true }
    if (/공기업|한국전력|한국수자원|한국도로|한국철도|공사/.test(rawText)) return { company: "공기업", owner: "이상철", sector: true }
    if (/증권/.test(rawText)) {
      const companyText = rawText.slice(0, rawText.indexOf("증권") + 2)
      const firstHangul = [...companyText].find((char) => /[가-힣]/.test(char)) || ""
      return { company: "증권", owner: firstHangul >= "가" && firstHangul <= "사" ? "이상철" : "신무길", sector: true }
    }
    if (/외국계|글로벌|해외|foreign|global|mufg|jpmorgan|goldman|bloomberg|citi|hsbc|nomura|mizuho/i.test(rawText)) return { company: "외국계", owner: "정진영", sector: true }
    if (/중개|선물|카드|캐피탈|신용평가|신용정보|투자자문|벤처투자|금융투자|핀테크/.test(rawText)) return { company: "기타금융", owner: "정진영", sector: true }
    if (/기업|법인|제조|it|데이터|플랫폼/i.test(rawText)) return { company: "기업", owner: "이홍민", sector: true }
    return undefined
  }
  const resolveNewsOwner = (item: NewsResult) => matchNewsOwner(item)?.owner || item.aiOwner || item.assignedOwner
  const inOwnerView = (assignedOwner?: string) => jobOwnerFilter === "all" ||
    (Boolean(currentUser?.name) && assignedOwner !== "미배정" && assignedOwner === currentUser?.name)
  const categorizedNews = newsResults.filter(item => inOwnerView(resolveNewsOwner(item)))
  const visibleFinanceJobs = financeJobs.filter((job) => financeCategory === "전체 금융 시그널" || job.category === financeCategory)
  const visibleTelegramJobs = telegramJobs.map((job) => {
    const text = `${job.company} ${job.title}`
    const priority = priorityInstitutionOwner(job.company)
    if (priority) return { ...job, industry: priority.industry, assignedOwner: priority.owner, ownerReason: priority.reason }
    if (job.industry === "일반기업" && job.assignedOwner === "이홍민") return job
    const sectorOwner = /디지털자산|가상자산|블록체인|토큰증권|암호화폐|crypto|digital asset/i.test(text)
      ? { assignedOwner: "정효준", industry: "디지털자산", ownerReason: "디지털자산 담당영역 · 정효준 배정 기준" }
      : null
    const matchedCompany = [...companyOwners].sort((a, b) => b.company.length - a.company.length).find(({ company }) => {
      const normalizedText = text.replace(/[\s·.,()（）]/g, "").toLocaleLowerCase()
      return company.replace(/[\s·.,()（）]/g, "").length >= 2 && normalizedText.includes(company.replace(/[\s·.,()（）]/g, "").toLocaleLowerCase())
    })
    return sectorOwner ? { ...job, ...sectorOwner } : matchedCompany ? { ...job, assignedOwner: matchedCompany.owner, ownerReason: "유형분석의 업체별 기존 담당자 매칭" } : job
  }).filter(job => inOwnerView(job.assignedOwner) && (!jobQuery.trim() || [job.company, job.title, job.assignedOwner].join(" ").toLowerCase().includes(jobQuery.trim().toLowerCase())))
  const assessFinanceOpportunity = (job: FinanceJob) => {
    const highIntent = /S&T|트레이딩|FICC|파생|채권|외환|시장조성|마켓메이킹/i.test(`${job.title} ${job.category}`)
    const mediumIntent = /퀀트|리스크|데이터|디지털자산|애널리스트|시세/i.test(`${job.title} ${job.category}`)
    return {
      level: highIntent ? "우선 접촉" : mediumIntent ? "기회 탐색" : "추가 확인",
      tone: highIntent ? "border-rose-200 bg-rose-50 text-rose-700" : mediumIntent ? "border-amber-200 bg-amber-50 text-amber-700" : "border-slate-200 bg-slate-50 text-slate-600",
      reason: highIntent ? "시장·트레이딩 업무 확대 신호" : mediumIntent ? "시장 데이터·분석 인프라 수요 가능성" : "금융 직무 연관성 확인 필요",
      action: highIntent ? "사용 중인 시세 단말·데이터 범위와 추가 좌석 계획 확인" : mediumIntent ? "분석 데이터 출처와 현재 사용 중인 데이터 도구 확인" : "채용 부서의 실제 시장 데이터 사용 여부부터 확인",
    }
  }

  const filtered = useMemo(() => signals.filter((signal) => {
    const matchesQuery = !query || [signal.company, signal.title, signal.summary, signal.department].join(" ").toLowerCase().includes(query.toLowerCase())
    const matchesOwner = owner === "전체 담당자" || signal.owner === owner
    const matchesTab = tab === "전체" || (tab === "CRM 매칭" ? Boolean(signal.crm) : !signal.crm)
    const matchesKind = kind === "전체 유형" || signal.kind === kind
    return matchesQuery && matchesOwner && matchesTab && matchesKind
  }), [signals, query, owner, tab, kind])

  const todayCount = signals.filter((signal) => signal.publishedAt.startsWith("오늘")).length
  const matchedCount = signals.filter((signal) => signal.crm).length
  const updateStatus = (id: number, status: Signal["status"]) => setSignals((rows) => rows.map((row) => row.id === id ? { ...row, status } : row))
  const today = localDate(Date.now())
  const newItems = useMemo(() => newsResults.filter(item => localDate(item.publishedAt) === today).length + telegramJobs.filter(item => localDate(item.postedAt) === today).length, [newsResults, telegramJobs, today])
  const territory = currentUser ? territories[currentUser.name as keyof typeof territories] ?? currentUser.assignedIndustries ?? [] : []

  return (
    <div className={`sales-watch-ui ${embedded ? "" : "min-h-screen"} bg-[#f5f6f8] text-[#202124]`}>
      <div className={`${embedded ? "" : "flex min-h-screen"}`}>
        {!embedded && <aside className="hidden w-[248px] shrink-0 flex-col border-r border-[#e4e5e8] bg-[#f5f6f8] px-4 py-5 lg:flex">
          <div className="flex items-center gap-3 px-2">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#172554] text-white"><Activity className="h-5 w-5" /></div>
            <div><div className="text-[15px] font-bold">인포Biz 영업지원</div><div className="mt-0.5 text-[11px] text-slate-500">SALES INTELLIGENCE</div></div>
          </div>
          <div className="mt-9 px-2 text-[11px] font-semibold text-slate-400">영업지원</div>
          <nav className="mt-2 space-y-1">
            <a className="flex h-10 items-center gap-3 rounded-lg px-3 text-[13px] text-slate-600 hover:bg-white" href="#"><LayoutDashboard className="h-4 w-4" />영업지원 홈</a>
            <a className="flex h-10 items-center gap-3 rounded-lg bg-[#e9e8f2] px-3 text-[13px] font-semibold text-[#5141a5]" href="#"><Activity className="h-4 w-4" />AI 세일즈 워치</a>
          </nav>
          <div className="mt-auto rounded-lg border border-[#e4e5e8] bg-white p-3">
            <div className="flex items-center gap-2 text-[12px] font-semibold"><span className="h-2 w-2 rounded-full bg-emerald-500" />수집 시스템 정상</div>
            <p className="mt-2 text-[11px] leading-5 text-slate-500">마지막 업데이트<br /><span className="font-medium text-slate-700">오늘 09:20</span></p>
          </div>
        </aside>}

        <main className="min-w-0 flex-1">
          {!embedded && <header className="sticky top-0 z-20 flex min-h-[62px] items-center justify-between border-b border-[#e4e5e8] bg-[#f5f6f8]/95 px-4 backdrop-blur sm:px-7">
            <div className="flex min-w-0 items-center gap-2 text-[12px] text-slate-500"><span>영업지원</span><span>/</span><span className="truncate font-semibold text-slate-800">AI 세일즈 워치</span><span className="ml-1 rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700">미리보기</span></div>
            <div className="flex items-center gap-2"><button className="relative inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[#e4e5e8] bg-white text-slate-600" aria-label="알림"><Bell className="h-4 w-4" /><span className="absolute right-2 top-2 h-1.5 w-1.5 rounded-full bg-rose-500" /></button><div className="hidden h-8 items-center gap-2 border-l border-[#e4e5e8] pl-3 sm:flex"><div className="flex h-7 w-7 items-center justify-center rounded-full bg-slate-200 text-[11px] font-bold">{currentUser?.name.slice(0, 1) || "영"}</div><span className="text-[12px] font-medium">{currentUser?.name || "영업 담당자"}</span><ChevronDown className="h-3.5 w-3.5 text-slate-400" /></div></div>
          </header>}

          <div className={`mx-auto max-w-[1440px] ${embedded ? "px-0 py-0" : "px-4 py-6 sm:px-7 sm:py-8"}`}>
            <header className="sw-overview" aria-label="AI 세일즈 워치 현황">
              {!embedded && <h1 className="text-xl font-bold">AI 세일즈 워치</h1>}
              <div className="sw-territory">
                <div className="min-w-0">
                  <div className="sw-territory-heading"><span>내 담당영역</span><strong>{currentUser?.name ?? "담당자 확인 중"}</strong></div>
                  {currentUser && <p>{territory.length ? territory.join(" · ") : "등록된 담당 업종 없음"}</p>}
                </div>
              </div>
              <div className="sw-overview-stats">
                <div><span>오늘 신규</span><strong>{newItems}</strong></div>
                <div><span>CRM 매칭 기사</span><strong>{newsResults.filter(item => item.crmStatus === "matched").length}</strong></div>
                <div><span>CRM 기준일</span>
                  <strong className="sw-crm-date" role="status">{crmLookup === "loading" ? "조회 중" : crmLookup === "error" ? "조회 실패" : crmLookup === "empty" ? "미등록" : crmSnapshot && localDate(crmSnapshot.importedAt)}</strong>
                  {crmLookup === "error" && <button type="button" className="sw-crm-retry" onClick={() => setCrmLookupVersion(version => version + 1)}>다시 조회</button>}
                </div>
              </div>
              {canManageCrm && <><input ref={crmFileRef} type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="hidden" onChange={selectCRMFile} /><button type="button" disabled={crmBusy || crmLookup === "loading" || crmLookup === "error"} onClick={() => crmFileRef.current?.click()} className="sw-upload"><FileSpreadsheet className="h-4 w-4 shrink-0" />{crmBusy ? "처리 중" : crmSnapshot ? "CRM 갱신" : crmLookup === "empty" ? "CRM 등록" : "CRM 관리"}</button></>}
            </header>
            {notice && <div role="status" className="mt-4 flex items-center justify-between rounded-lg border border-slate-200 bg-white px-3 py-2 text-[12px] text-slate-600">{notice}<button onClick={() => setNotice("")} aria-label="알림 닫기"><X className="h-4 w-4" /></button></div>}
            {(crmMessage || crmError || crmDraft) && <div className={`mt-3 flex flex-wrap items-center justify-between gap-3 rounded-md border px-3 py-2.5 text-[11px] ${crmError ? "border-rose-200 bg-rose-50 text-rose-700" : "border-emerald-200 bg-emerald-50 text-emerald-800"}`}>
              <span role={crmError ? "alert" : "status"}>{crmError || crmMessage}{crmDraft && <span className="ml-1 text-emerald-700">· 현재 CRM 데이터는 저장 전까지 유지됩니다.</span>}</span>
              {crmDraft && <div className="flex shrink-0 items-center gap-2"><button type="button" disabled={crmBusy} onClick={() => { setCrmDraft(null); setCrmMessage("") }} className="h-8 rounded-md border border-slate-200 bg-white px-3 font-semibold text-slate-600 disabled:opacity-60">취소</button><button type="button" disabled={crmBusy} onClick={() => void saveCRM()} className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#087f5b] px-3 font-semibold text-white disabled:opacity-60">{crmBusy && <LoaderCircle className="h-3.5 w-3.5 animate-spin" />}{crmBusy ? "DB 저장 중" : "DB에 저장"}</button></div>}
            </div>}



            <div className="sw-scope"><div role="group" aria-label="뉴스와 채용 담당영역 필터" className="sw-segments">
              <button type="button" aria-pressed={jobOwnerFilter === "mine"} onClick={() => setJobOwnerFilter("mine")}><Target className="h-3.5 w-3.5" />내 담당</button>
              <button type="button" aria-pressed={jobOwnerFilter === "all"} onClick={() => setJobOwnerFilter("all")}><Users className="h-3.5 w-3.5" />전체</button>
            </div></div>
            <div className="flex flex-col gap-6">
            <section aria-label="네이버 뉴스" className="sw-feed">
              <div className="sw-feed-head">
                <div className="sw-feed-title"><h2>{jobOwnerFilter === "mine" ? "내 영역 뉴스" : "전체 뉴스"}</h2><span className="sw-feed-count">{newsLoading ? "불러오는 중" : `${categorizedNews.length}건`}</span>{newsAiLoading && <span className="sw-feed-count inline-flex items-center gap-1"><LoaderCircle className="h-3 w-3 animate-spin" />AI 분석 중</span>}</div>
              </div>
              {newsAiError && <p role="status" className="border-t border-amber-100 bg-amber-50 px-4 py-2 text-[11px] text-amber-800 sm:px-5">AI 분석 대기 · {newsAiError}</p>}
              <span className="sr-only" role="status">{newsLoading ? "뉴스 불러오는 중" : newsError ? "" : `뉴스 ${categorizedNews.length}건`}</span>
              <form onSubmit={searchNews} className="sw-search">
                <label className="relative min-w-0 flex-1"><Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" /><input value={newsQuery} onChange={(event) => setNewsQuery(event.target.value)} placeholder="회사·뉴스 키워드 검색" aria-label="네이버 뉴스 검색어" className="h-9 w-full rounded-md border border-[#dfe1e5] bg-white pl-8 pr-3 text-[11px] outline-none focus:border-emerald-600" /></label>
                <button type="submit" disabled={newsLoading} className="sw-search-button">{newsLoading ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}{newsLoading ? "검색 중" : "검색"}</button>
              </form>
              {newsError && <p role="alert" className="mx-4 mb-3 text-[12px] text-rose-700 sm:mx-5">{newsError}</p>}
              {!!newsResults.length && <div className="border-t border-slate-100">
                <div className="sw-results-bar"><span>{newsQuery.trim() ? `‘${newsQuery.trim()}’ 검색 결과` : "최신 금융 뉴스"} · {jobOwnerFilter === "mine" ? categorizedNews.length : newsTotal || newsResults.length}건</span><span>{jobOwnerFilter === "all" ? "미배정 포함 · 최신순" : "최신순"}</span></div>
                <div className="sw-feed-list">{categorizedNews.slice(0, newsVisibleCount).map((item, index) => {
                const safeUrl = (value: string) => { try { const url = new URL(value); return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : undefined } catch { return undefined } }
                const imageUrl = safeUrl(item.thumbnail || "")?.replace(/^http:/i, "https:")
                const ownerMatch = matchNewsOwner(item)
                const analyzedIndustry = item.industry?.trim() || item.newsIndustry?.trim()
                const industryLabel = analyzedIndustry && !["기타", "미분류", "unknown"].includes(analyzedIndustry) ? analyzedIndustry : "업종 미확인"
                const articleHref = safeUrl(item.url) || safeUrl(item.naverUrl)
                return <article key={`${item.naverUrl}-${index}`} className="sw-news-row grid w-full items-start text-left">
                  <div className="sw-news-image"><NewsThumbnail key={JSON.stringify([item.url, item.naverUrl, imageUrl])} articleUrl={item.url} naverUrl={item.naverUrl} providedImage={imageUrl} kind={item.kind} /></div>
                  <div className="min-w-0">
                    <h3 className="sw-article-title">{item.title}</h3>
                    <div className="sw-news-byline">
                    <div className="sw-news-meta"><span className="sw-kind" title={item.kind === "기타" ? item.industrySource || "업종 분류" : undefined}>{item.kind === "기타" ? industryLabel : item.kind}</span><span>{formatNewsDate(item.publishedAt)}</span>
                      {ownerMatch ? <span className="sw-owner">{jobOwnerFilter === "all" ? `${ownerMatch.company} · ${ownerMatch.owner}` : ownerMatch.company}</span> : item.aiOwner && item.aiOwner !== "미배정" ? <span className="sw-owner">{jobOwnerFilter === "all" ? `담당 ${item.aiOwner}` : "담당 확인 중"}</span> : <span className="sw-owner sw-owner-unassigned">담당 확인 필요</span>}
                    </div>
                    {articleHref && <a href={articleHref} target="_blank" rel="noopener noreferrer" className="sw-source">기사 원문 <ArrowUpRight className="h-3.5 w-3.5 shrink-0" /></a>}
                  </div>
                    {item.description && <p className="mt-1 line-clamp-2 text-sm leading-5 text-slate-600">{item.description}</p>}
                    <CrmSignalBadges signals={item.crmSignals} fallback={item.crmLabel} />
                  </div>
                </article>
              })}</div>
                {categorizedNews.length > newsVisibleCount && <button type="button" className="w-full border-t border-slate-100 px-4 py-3 text-xs font-semibold text-slate-600 hover:bg-slate-50" onClick={() => setNewsVisibleCount(count => count + 30)}>뉴스 더 보기 ({newsVisibleCount} / {categorizedNews.length})</button>}
                {!categorizedNews.length && <p className="px-4 py-8 text-center text-[12px] text-slate-500 sm:px-5">내 담당영역에 해당하는 기사가 없습니다.</p>}
              </div>}
              {!newsError && !newsResults.length && !newsLoading && <p className="px-4 py-5 text-center text-[11px] text-slate-500 sm:px-5">표시할 뉴스가 없습니다. 검색어를 바꿔 다시 찾아보세요.</p>}
            </section>


            <section aria-label="텔레그램 금융권 채용공고" className="sw-feed sw-jobs">
              <div className="sw-feed-head">
                <div className="sw-feed-title"><h2>{jobOwnerFilter === "mine" ? "내 영역 채용공고" : "전체 채용공고"}</h2><span className="sw-feed-count">{telegramLoading ? "불러오는 중" : `${visibleTelegramJobs.length}건`}</span></div>
              </div>
              <div className="sw-search"><label className="relative min-w-0 flex-1"><Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" /><input value={jobQuery} onChange={event => setJobQuery(event.target.value)} aria-label="채용회사·직무 검색" placeholder="채용회사·직무·담당자 검색" className="h-9 w-full rounded-md border border-[#dfe1e5] bg-white pl-8 pr-3 text-[11px] outline-none focus:border-emerald-600" /></label></div>
              {telegramError && <div role="alert" className="border-b border-rose-100 bg-rose-50 px-4 py-3 text-[11px] text-rose-700 sm:px-5">{telegramError}<span className="ml-2 text-rose-600">잠시 후 자동으로 다시 확인합니다.</span></div>}
              {telegramLoading && !telegramJobs.length && <div className="flex items-center justify-center gap-2 px-4 py-10 text-[12px] text-slate-500"><LoaderCircle className="h-4 w-4 animate-spin" />텔레그램 채용공고를 불러오는 중입니다.</div>}
              {!telegramLoading && !telegramError && !visibleTelegramJobs.length && <div className="px-4 py-10 text-center text-[12px] text-slate-500">{!sessionReady ? "로그인 담당영역을 확인하고 있습니다." : jobOwnerFilter === "mine" && currentUser ? "내 담당영역에 해당하는 최신 공고가 없습니다. 전체 공고에서 확인할 수 있습니다." : "현재 확인할 채용공고가 없습니다."}</div>}
              {!!visibleTelegramJobs.length && <div className="sw-feed-list">{visibleTelegramJobs.slice(0, jobsVisibleCount).map((job) => <article key={job.id} className="sw-job-row">
                <div className="sw-news-byline">
                  <div className="sw-news-meta"><span className="sw-kind">채용</span><span>{formatNewsDate(job.postedAt)}</span>
                    <span className="sw-owner">{[job.industry, jobOwnerFilter === "all" && job.assignedOwner !== "미배정" ? job.assignedOwner : ""].filter(Boolean).join(" · ") || "담당 확인 필요"}</span></div>
                  <a href={job.url} target="_blank" rel="noopener noreferrer" className="sw-source">채용 원문 <ArrowUpRight className="h-3.5 w-3.5 shrink-0" /></a>
                </div>
                <h3 className="mt-1 font-semibold text-slate-900">{job.company} · {job.title}</h3>
                <p className="mt-0.5 text-xs text-slate-600">{[job.category, job.deadline ? `마감 ${job.deadline}` : ""].filter(Boolean).join(" · ")}</p>
                <CrmSignalBadges signals={job.crmSignals} fallback={job.crmLabel} />
              </article>)}</div>}
              {visibleTelegramJobs.length > jobsVisibleCount && <button type="button" className="w-full border-t border-slate-100 px-4 py-3 text-xs font-semibold text-slate-600 hover:bg-slate-50" onClick={() => setJobsVisibleCount(count => count + 30)}>채용공고 더 보기 ({jobsVisibleCount} / {visibleTelegramJobs.length})</button>}
              <div className="flex items-center justify-between border-t border-slate-100 px-4 py-2 text-[10px] text-slate-400 sm:px-5"><a href="https://t.me/KrFinJobPostings" target="_blank" rel="noopener noreferrer" className="font-semibold text-slate-500 hover:underline">@KrFinJobPostings</a><span>15분마다 새 게시글 확인</span></div>
            </section>



            </div>
            {!embedded && <section className="mt-6 overflow-hidden rounded-lg border border-[#e4e5e8] bg-white">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#ececef] px-4 py-3 sm:px-5">
                <div><h2 className="text-[14px] font-bold">영업 시그널</h2><p className="mt-0.5 text-[11px] text-slate-500">뉴스·공시·채용에서 감지한 잠재 수요</p></div>
                <div className="flex flex-wrap items-center gap-2">
                  <label className="relative"><Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="회사·부서·키워드 검색" className="h-9 w-[220px] max-w-[62vw] rounded-md border border-[#dfe1e5] pl-8 pr-3 text-[12px] outline-none focus:border-violet-400" /></label>
                  <select aria-label="담당자 필터" value={owner} onChange={(event) => setOwner(event.target.value)} className="h-9 rounded-md border border-[#dfe1e5] bg-white px-2 text-[12px] text-slate-700"><option>전체 담당자</option>{[...new Set(signals.map((item) => item.owner))].map((name) => <option key={name}>{name}</option>)}</select>
                  <select aria-label="유형 필터" value={kind} onChange={(event) => setKind(event.target.value)} className="hidden h-9 rounded-md border border-[#dfe1e5] bg-white px-2 text-[12px] text-slate-700 sm:block"><option>전체 유형</option><option>인사·조직</option><option>채용</option><option>공시</option></select>
                  <button aria-label="필터 설정" onClick={() => setNotice("현재 미리보기에서는 검색·담당자·유형 필터를 사용할 수 있습니다.")} className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-[#dfe1e5] text-slate-600 sm:hidden"><Filter className="h-4 w-4" /></button>
                </div>
              </div>
              <div className="flex items-center justify-between gap-3 border-b border-[#ececef] px-4 sm:px-5">
                <div role="tablist" aria-label="CRM 매칭 필터" className="flex gap-5">{["전체", "CRM 매칭", "미매칭"].map((item) => <button key={item} role="tab" aria-selected={tab === item} onClick={() => setTab(item)} className={`relative h-10 text-[12px] ${tab === item ? "font-semibold text-[#5141a5] after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:bg-[#6750d8]" : "text-slate-500 hover:text-slate-800"}`}>{item}<span className="ml-1.5 text-[10px] text-slate-400">{item === "전체" ? signals.length : item === "CRM 매칭" ? matchedCount : signals.length - matchedCount}</span></button>)}</div>
                <button onClick={() => { setQuery(""); setOwner("전체 담당자"); setKind("전체 유형"); setTab("전체") }} className="hidden items-center gap-1 text-[11px] text-slate-500 hover:text-slate-800 sm:flex"><ArrowDownUp className="h-3.5 w-3.5" />초기화</button>
              </div>

              <div className="divide-y divide-[#ececef]">
                {filtered.map((signal) => <article key={signal.id} className="px-4 py-4 transition hover:bg-[#fcfcfd] sm:px-5">
                  <div className="flex items-start gap-3">
                    <div className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${signal.kind === "채용" ? "bg-sky-50 text-sky-700" : signal.kind === "공시" ? "bg-emerald-50 text-emerald-700" : "bg-violet-50 text-violet-700"}`}>{signal.kind === "채용" ? <BriefcaseBusiness className="h-4 w-4" /> : signal.kind === "공시" ? <FileSpreadsheet className="h-4 w-4" /> : <Newspaper className="h-4 w-4" />}</div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2"><span className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${kindStyles[signal.kind]}`}>{signal.kind}</span><span className="text-[12px] font-semibold text-slate-800">{signal.company}</span><span className="text-[10px] text-slate-400">{signal.department}</span><span className="ml-auto text-[10px] text-slate-400">{signal.publishedAt} · {signal.source}</span></div>
                      <a href={signal.url} onClick={(event) => event.preventDefault()} className="mt-2 inline-flex max-w-full items-center gap-1 text-[14px] font-semibold leading-6 text-slate-900 hover:text-[#5141a5]">{signal.title}<ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-slate-400" /></a>
                      <p className="mt-1 max-w-4xl text-[12px] leading-5 text-slate-600">{signal.summary}</p>
                      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-dashed border-slate-200 pt-3">
                        {signal.crm ? <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-[11px]"><span className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-2 py-1 font-semibold text-slate-800"><Building2 className="h-3 w-3 text-slate-500" />{signal.company} {signal.crm.department}</span><span className="text-slate-400">|</span><span className="text-slate-600">{signal.crm.devices}</span><span className="text-slate-400">|</span><span className="text-slate-600">담당: <b className="font-semibold text-slate-800">{signal.crm.owner}</b></span></div> : <div className="inline-flex items-center gap-1.5 text-[11px] text-slate-400"><CircleHelp className="h-3.5 w-3.5" />CRM 미매칭 · 담당 고객 여부 확인 필요</div>}
                        <label className="relative ml-auto"><select aria-label={`${signal.company} 영업 확인 상태`} value={signal.status} onChange={(event) => updateStatus(signal.id, event.target.value as Signal["status"])} className={`h-8 appearance-none rounded-md border py-0 pl-2.5 pr-7 text-[11px] font-semibold outline-none ${statusStyles[signal.status]}`}><option>미확인</option><option>대응중</option><option>완료</option></select><ChevronDown className="pointer-events-none absolute right-2 top-1/2 h-3 w-3 -translate-y-1/2 opacity-60" /></label>
                      </div>
                    </div>
                  </div>
                </article>)}
                {!filtered.length && <div className="px-6 py-16 text-center text-[13px] text-slate-500">조건에 맞는 시그널이 없습니다.</div>}
              </div>
              <footer className="flex items-center justify-between border-t border-[#ececef] bg-[#fafafb] px-4 py-3 text-[11px] text-slate-500 sm:px-5"><span>더미 데이터 · 상태 변경은 이 화면에서만 유지됩니다</span><span>{filtered.length}건 표시</span></footer>
            </section>}
            {!embedded && <div className="mt-3 text-[10px] text-slate-400">레이아웃 검토용 로컬 미리보기입니다.</div>}
          </div>
        </main>
      </div>
    </div>
  )
}

function Kpi({ icon, label, value, hint, accent }: { icon: React.ReactNode; label: string; value: string; hint: string; accent: "blue" | "violet" | "amber" }) {
  const styles = { blue: "bg-sky-50 text-sky-700", violet: "bg-violet-50 text-violet-700", amber: "bg-amber-50 text-amber-700" }[accent]
  return <div className="rounded-lg border border-[#e4e5e8] bg-white p-4"><div className="flex items-center justify-between"><span className="text-[11px] font-medium text-slate-500">{label}</span><span className={`flex h-7 w-7 items-center justify-center rounded-md ${styles}`}>{icon}</span></div><div className="mt-2 text-[22px] font-bold tabular-nums">{value}</div><div className="mt-0.5 text-[10px] text-slate-400">{hint}</div></div>
}
