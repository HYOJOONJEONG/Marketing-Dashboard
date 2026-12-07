"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { Activity, ArrowDownUp, ArrowUpRight, Bell, BriefcaseBusiness, Building2, ChevronDown, CircleHelp, Clock3, FileSpreadsheet, Filter, LayoutDashboard, LoaderCircle, Newspaper, Search, Settings2, Users, X, Target, BadgeCheck, CircleDot, ExternalLink, CalendarDays, Lightbulb, Image as ImageIcon } from "lucide-react"
import type { SalesWatchCrmRecord } from "@/lib/shared-db-store"

type NewsResult = { title: string; description: string; url: string; naverUrl: string; thumbnail?: string; publishedAt: string; kind: "인사·조직" | "채용" | "기타"; matchedCompany?: string; assignedOwner?: string; aiScore?: number; aiReason?: string; aiAction?: string; aiOwner?: string; aiOwnerReason?: string; crmMatches?: { company: string; department: string; industry: string; product: string; registeredRows: number; departmentMentioned: boolean; departmentRelated: boolean }[] }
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

function NewsThumbnail({ articleUrl, providedImage, kind }: { articleUrl: string; providedImage?: string; kind: NewsResult["kind"] }) {
  const rootRef = useRef<HTMLDivElement>(null)
  const [image, setImage] = useState(providedImage || "")
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (image || failed || !articleUrl) return
    const node = rootRef.current
    if (!node) return
    let cancelled = false
    const loadImage = async () => {
      try {
        const response = await fetch(`/api/sales-watch/news/thumbnail?url=${encodeURIComponent(articleUrl)}`, { cache: "force-cache" })
        if (!response.ok) return
        const result = await response.json()
        if (!cancelled && typeof result.image === "string" && result.image) setImage(result.image)
        else if (!cancelled) setFailed(true)
      } catch { if (!cancelled) setFailed(true) }
    }
    if (typeof IntersectionObserver === "undefined") { void loadImage(); return () => { cancelled = true } }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        observer.disconnect()
        void loadImage()
      }
    }, { rootMargin: "240px" })
    observer.observe(node)
    return () => { cancelled = true; observer.disconnect() }
  }, [articleUrl, failed, image])

  const tone = kind === "인사·조직" ? "bg-violet-50 text-violet-400" : kind === "채용" ? "bg-sky-50 text-sky-500" : "bg-emerald-50 text-emerald-500"
  return <div ref={rootRef} className={`relative flex aspect-[4/3] items-center justify-center overflow-hidden rounded-md ${tone}`}>
    {image && !failed ? <img src={image} alt="기사 대표 이미지" loading="lazy" className="h-full w-full object-cover" onError={() => setFailed(true)} /> : <div className="flex flex-col items-center gap-1"><ImageIcon className="h-5 w-5" /><span className="text-[9px] font-semibold">이미지 없음</span></div>}
    <span className="absolute left-1.5 top-1.5 rounded bg-white/95 px-1.5 py-0.5 text-[9px] font-semibold text-slate-700">{kind}</span>
  </div>
}
type FinanceJob = { id: string; company: string; title: string; category: "시장·트레이딩" | "퀀트·리스크" | "금융데이터·디지털자산"; location: string; experience: string; employmentType: string; postedAt: string; deadline: string; active: boolean; url: string }
type TelegramJob = { id: string; company: string; title: string; category: string; industry: string; assignedOwner: string; ownerReason: string; postedAt: string; deadline: string; url: string; telegramUrl: string }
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

let recentJobs: { userId: string; at: number; items: TelegramJob[] } | undefined

export function SalesWatchPreview({ embedded = false, currentUser: embeddedUser }: { embedded?: boolean; currentUser?: { id: string; name: string; role: string; assignedIndustries: string[] } }) {
  const [signals, setSignals] = useState<Signal[]>(embedded ? [] : initialSignals)
  const [query, setQuery] = useState("")
  const [owner, setOwner] = useState("전체 담당자")
  const [tab, setTab] = useState("전체")
  const [kind, setKind] = useState("전체 유형")
  const [notice, setNotice] = useState("")
  const [newsQuery, setNewsQuery] = useState("")
  const [newsResults, setNewsResults] = useState<NewsResult[]>([])
  const [newsTotal, setNewsTotal] = useState(0)
  const [newsCategory, setNewsCategory] = useState<"인사·조직" | "채용" | "전체">("전체")
  const [newsError, setNewsError] = useState("")
  const [newsLoading, setNewsLoading] = useState(false)
  const [newsAiLoading, setNewsAiLoading] = useState(false)
  const [newsAiError, setNewsAiError] = useState("")
  const newsRequestId = useRef(0)
  const [selectedNews, setSelectedNews] = useState<NewsResult | null>(null)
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
  const [jobOwnerFilter, setJobOwnerFilter] = useState<"mine" | "all">("all")
  const [currentUser, setCurrentUser] = useState<{ id: string; name: string; role?: string; assignedIndustries: string[] } | null>(embeddedUser || null)
  const [sessionReady, setSessionReady] = useState(false)
  const [crmSnapshot, setCrmSnapshot] = useState<CRMMetadata | null>(null)
  const [crmDraft, setCrmDraft] = useState<CRMDraft | null>(null)
  const [crmBusy, setCrmBusy] = useState(false)
  const [crmMessage, setCrmMessage] = useState("")
  const [crmError, setCrmError] = useState("")
  const crmFileRef = useRef<HTMLInputElement>(null)
  const canManageCrm = currentUser?.role === "admin" || currentUser?.role === "director" || /관리자|임원/.test(currentUser?.role || "")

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
    fetch("/api/sales-watch/crm", { cache: "no-store" }).then((response) => response.json()).then((payload) => {
      if (!cancelled && payload?.available && payload.snapshot) setCrmSnapshot(payload.snapshot)
    }).catch(() => {})
    return () => { cancelled = true }
  }, [])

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
      const latest = await fetch("/api/sales-watch/crm", { cache: "no-store" }).then((result) => result.json())
      if (latest?.snapshot) setCrmSnapshot(latest.snapshot)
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
    if (term.trim().length === 1) { setNewsError("검색어를 두 글자 이상 입력해주세요."); return }
    setNewsLoading(true)
    setNewsError("")
    try {
      const response = await fetch(`/api/sales-watch/news?query=${encodeURIComponent(searchTerm)}&display=100`, { cache: "no-store" })
      const payload = await response.json()
      if (!response.ok) throw new Error(payload.error || "뉴스를 불러오지 못했습니다.")
      const items: NewsResult[] = (payload.items || []).map((item: NewsResult, index: number) => ({ ...item, aiId: index }))
      setNewsResults(items)
      setNewsTotal(payload.total || 0)
      const pullMode = payload.localPull === true
      setNewsAiLoading(items.length > 0 && !pullMode)
      setNewsAiError("")
      if (items.length && !pullMode) {
        void fetch("/api/sales-watch/news/analyze", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ items: items.slice(0, 5).map((item, id) => ({ id, title: item.title, description: item.description, knownOwner: matchNewsOwner(item)?.owner })) }),
        }).then(async (analysisResponse) => {
          if (!analysisResponse.ok) {
            const payload = await analysisResponse.json().catch(() => ({}))
            throw new Error(payload.error || "AI 분석 서버에 연결하지 못했습니다.")
          }
          return analysisResponse.json()
        }).then((analysis) => {
          if (requestId !== newsRequestId.current || !Array.isArray(analysis?.items)) return
          type NewsAnalysis = { id: number; kind: NewsResult["kind"]; score: number; reason: string; action: string; owner: string; ownerReason: string; crmMatches: NewsResult["crmMatches"] }
          const byId = new Map<number, NewsAnalysis>(analysis.items.map((item: NewsAnalysis) => [item.id, item]))
          setNewsResults((current) => current.map((item, id) => {
            const result = byId.get(id)
            return result ? { ...item, kind: result.kind, aiScore: result.score, aiReason: result.reason, aiAction: result.action, aiOwner: result.owner, aiOwnerReason: result.ownerReason, crmMatches: result.crmMatches } : item
          }))
        }).catch((error) => {
          if (requestId === newsRequestId.current) setNewsAiError(error instanceof Error ? error.message : "AI 분석 서버에 연결하지 못했습니다.")
        }).finally(() => {
          if (requestId === newsRequestId.current) setNewsAiLoading(false)
        })
      }
    } catch (error) {
      setNewsError(error instanceof Error ? error.message : "뉴스를 불러오지 못했습니다.")
      setNewsResults([])
      setNewsTotal(0)
      setNewsAiLoading(false)
    } finally { setNewsLoading(false) }
  }

  useEffect(() => { void requestNews("금융") }, [])

  const searchNews = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    void requestNews(newsQuery.trim())
  }

  const changeNewsCategory = (category: "인사·조직" | "채용" | "전체") => {
    setNewsCategory(category)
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

  const categorizedNews = newsResults.filter((item) => newsCategory === "전체" || item.kind === newsCategory)
  const matchNewsOwner = (item: NewsResult) => {
    const rawText = `${item.title} ${item.description}`
    const articleText = rawText.replace(/[\s·.,()（）]/g, "").toLocaleLowerCase()
    if (/디지털자산|가상자산|블록체인|토큰증권|암호화폐|crypto|digital asset/i.test(rawText)) return { company: "디지털자산", owner: "정효준", sector: true }
    const matchedCompany = [...companyOwners].sort((a, b) => b.company.length - a.company.length).find(({ company }) => {
      const normalizedCompany = company.replace(/[\s·.,()（）]/g, "").toLocaleLowerCase()
      return normalizedCompany.length >= 2 && articleText.includes(normalizedCompany)
    })
    if (matchedCompany) return matchedCompany
    if (/은행|저축은행/.test(rawText)) return { company: "은행", owner: "정효준", sector: true }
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
  const visibleFinanceJobs = financeJobs.filter((job) => financeCategory === "전체 금융 시그널" || job.category === financeCategory)
  const visibleTelegramJobs = telegramJobs.map((job) => {
    const text = `${job.company} ${job.title}`
    const employer = job.company.trim()
    const digitalRole = /디지털자산|가상자산|블록체인|토큰증권|암호화폐|crypto|digital asset/i.test(job.title)
    if (!digitalRole && /자산운용|투자신탁운용/.test(employer)) {
      return { ...job, industry: "자산운용", assignedOwner: "조홍희", ownerReason: "채용회사 기준 · 자산운용 담당" }
    }
    if (!digitalRole && /증권(?:주식회사|\(주\))?$/.test(employer)) {
      const initial = employer.replace(/주식회사|㈜|\(주\)/g, "").match(/[가-힣]/)?.[0]
      if (initial) {
        const early = Math.floor((initial.charCodeAt(0) - 0xac00) / 588) <= 10
        return { ...job, industry: "국내증권", assignedOwner: early ? "이상철" : "신무길", ownerReason: "채용회사 기준 · 증권사명 초성 배정" }
      }
    }
    if (job.industry === "일반기업" && job.assignedOwner === "이홍민") return job
    const sectorOwner = /디지털자산|가상자산|블록체인|토큰증권|암호화폐|crypto|digital asset/i.test(text)
      ? { assignedOwner: "정효준", industry: "디지털자산", ownerReason: "디지털자산 담당영역 · 정효준 배정 기준" }
      : null
    const matchedCompany = [...companyOwners].sort((a, b) => b.company.length - a.company.length).find(({ company }) => {
      const normalizedText = text.replace(/[\s·.,()（）]/g, "").toLocaleLowerCase()
      return company.replace(/[\s·.,()（）]/g, "").length >= 2 && normalizedText.includes(company.replace(/[\s·.,()（）]/g, "").toLocaleLowerCase())
    })
    return sectorOwner ? { ...job, ...sectorOwner } : matchedCompany ? { ...job, assignedOwner: matchedCompany.owner, ownerReason: "유형분석의 업체별 기존 담당자 매칭" } : job
  }).filter((job) => {
    if (!sessionReady && jobOwnerFilter === "mine") return false
    if (jobOwnerFilter === "all" || !currentUser?.name) return true
    return job.assignedOwner === currentUser.name
  })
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

  return (
    <div className={`${embedded ? "" : "min-h-screen"} bg-[#f5f6f8] text-[#202124]`}>
      <div className={`${embedded ? "" : "flex min-h-screen"}`}>
        {!embedded && <aside className="hidden w-[248px] shrink-0 flex-col border-r border-[#e4e5e8] bg-[#f5f6f8] px-4 py-5 lg:flex">
          <div className="flex items-center gap-3 px-2">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#172554] text-white"><Activity className="h-5 w-5" /></div>
            <div><div className="text-[15px] font-bold">인포Biz 영업지원</div><div className="mt-0.5 text-[11px] text-slate-500">SALES INTELLIGENCE</div></div>
          </div>
          <div className="mt-9 px-2 text-[11px] font-semibold text-slate-400">영업지원</div>
          <nav className="mt-2 space-y-1">
            <a className="flex h-10 items-center gap-3 rounded-lg px-3 text-[13px] text-slate-600 hover:bg-white" href="#"><LayoutDashboard className="h-4 w-4" />영업지원 홈</a>
            <a className="flex h-10 items-center gap-3 rounded-lg bg-[#e9e8f2] px-3 text-[13px] font-semibold text-[#5141a5]" href="#"><Activity className="h-4 w-4" />세일즈워치</a>
          </nav>
          <div className="mt-auto rounded-lg border border-[#e4e5e8] bg-white p-3">
            <div className="flex items-center gap-2 text-[12px] font-semibold"><span className="h-2 w-2 rounded-full bg-emerald-500" />수집 시스템 정상</div>
            <p className="mt-2 text-[11px] leading-5 text-slate-500">마지막 업데이트<br /><span className="font-medium text-slate-700">오늘 09:20</span></p>
          </div>
        </aside>}

        <main className="min-w-0 flex-1">
          {!embedded && <header className="sticky top-0 z-20 flex min-h-[62px] items-center justify-between border-b border-[#e4e5e8] bg-[#f5f6f8]/95 px-4 backdrop-blur sm:px-7">
            <div className="flex min-w-0 items-center gap-2 text-[12px] text-slate-500"><span>영업지원</span><span>/</span><span className="truncate font-semibold text-slate-800">세일즈워치</span><span className="ml-1 rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700">미리보기</span></div>
            <div className="flex items-center gap-2"><button className="relative inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[#e4e5e8] bg-white text-slate-600" aria-label="알림"><Bell className="h-4 w-4" /><span className="absolute right-2 top-2 h-1.5 w-1.5 rounded-full bg-rose-500" /></button><div className="hidden h-8 items-center gap-2 border-l border-[#e4e5e8] pl-3 sm:flex"><div className="flex h-7 w-7 items-center justify-center rounded-full bg-slate-200 text-[11px] font-bold">{currentUser?.name.slice(0, 1) || "영"}</div><span className="text-[12px] font-medium">{currentUser?.name || "영업 담당자"}</span><ChevronDown className="h-3.5 w-3.5 text-slate-400" /></div></div>
          </header>}

          <div className={`mx-auto max-w-[1440px] ${embedded ? "px-0 py-0" : "px-4 py-6 sm:px-7 sm:py-8"}`}>
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div><div className="text-[11px] font-semibold tracking-[0.12em] text-slate-400">SIGNAL MONITOR</div><h1 className="mt-1 text-[24px] font-bold tracking-[-0.02em]">세일즈워치</h1><p className="mt-1.5 text-[13px] text-slate-500">고객사의 변화 신호를 먼저 발견하고 영업 기회로 연결합니다.</p></div>
              <div className="flex flex-wrap gap-2">{canManageCrm && <><input ref={crmFileRef} type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="hidden" onChange={selectCRMFile} /><button disabled={crmBusy} onClick={() => crmFileRef.current?.click()} className="inline-flex h-9 items-center gap-2 rounded-lg border border-[#dfe1e5] bg-white px-3 text-[12px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"><FileSpreadsheet className="h-4 w-4 text-emerald-700" />{crmBusy ? "처리 중" : crmSnapshot ? "CRM 갱신" : "CRM 등록"}</button></>}</div>
            </div>

            {notice && <div role="status" className="mt-4 flex items-center justify-between rounded-lg border border-slate-200 bg-white px-3 py-2 text-[12px] text-slate-600">{notice}<button onClick={() => setNotice("")} aria-label="알림 닫기"><X className="h-4 w-4" /></button></div>}
            {(crmMessage || crmError || crmDraft) && <div className={`mt-3 flex flex-wrap items-center justify-between gap-3 rounded-md border px-3 py-2.5 text-[11px] ${crmError ? "border-rose-200 bg-rose-50 text-rose-700" : "border-emerald-200 bg-emerald-50 text-emerald-800"}`}>
              <span role={crmError ? "alert" : "status"}>{crmError || crmMessage}{crmDraft && <span className="ml-1 text-emerald-700">· 현재 CRM 데이터는 저장 전까지 유지됩니다.</span>}</span>
              {crmDraft && <div className="flex shrink-0 items-center gap-2"><button type="button" disabled={crmBusy} onClick={() => { setCrmDraft(null); setCrmMessage("") }} className="h-8 rounded-md border border-slate-200 bg-white px-3 font-semibold text-slate-600 disabled:opacity-60">취소</button><button type="button" disabled={crmBusy} onClick={() => void saveCRM()} className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#087f5b] px-3 font-semibold text-white disabled:opacity-60">{crmBusy && <LoaderCircle className="h-3.5 w-3.5 animate-spin" />}{crmBusy ? "DB 저장 중" : "DB에 저장"}</button></div>}
            </div>}

            <section aria-label="오늘의 현황" className="mt-6 grid grid-cols-2 gap-3 xl:grid-cols-4">
              <Kpi icon={<Activity className="h-4 w-4" />} label="오늘 신규 시그널" value={`${todayCount}건`} hint="최근 24시간" accent="blue" />
              <Kpi icon={<Building2 className="h-4 w-4" />} label="CRM 매칭" value={`${matchedCount}건`} hint={`전체 ${signals.length}건 중`} accent="violet" />
              <Kpi icon={<Users className="h-4 w-4" />} label="담당자 확인 대기" value={`${signals.filter((item) => item.status === "미확인").length}건`} hint="미확인 시그널" accent="amber" />
              <div className="rounded-lg border border-[#e4e5e8] bg-white p-4">
                <div className="flex items-center gap-2 text-[11px] font-medium text-slate-500"><Clock3 className="h-4 w-4" />CRM 기준일</div><div className="mt-2 text-[19px] font-bold tabular-nums">{crmSnapshot ? new Date(crmSnapshot.importedAt).toLocaleDateString("ko-KR", { timeZone: "Asia/Seoul" }) : "미등록"}</div><div className={`mt-1 text-[11px] ${crmSnapshot ? "text-emerald-700" : "text-amber-700"}`}>{crmSnapshot ? `DB 저장 · ${crmSnapshot.companyCount.toLocaleString()}개 고객사 · 단말기 등록 ${crmSnapshot.sourceRowCount.toLocaleString()}건` : "CRM 등록 후 부서별 보유현황을 연결합니다."}</div>
              </div>
            </section>

            <section aria-label="네이버 뉴스" className="mt-7 border-y border-[#e4e5e8] bg-white">
              <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-5">
                <div className="flex items-center gap-2"><Newspaper className="h-4 w-4 text-emerald-700" /><h2 className="text-[14px] font-bold">뉴스 시그널</h2><span className="text-[10px] text-slate-400">{newsLoading ? "불러오는 중" : `${categorizedNews.length}건`}</span>{newsAiLoading && <span className="inline-flex items-center gap-1 rounded border border-violet-100 bg-violet-50 px-1.5 py-0.5 text-[9px] font-semibold text-violet-700"><LoaderCircle className="h-3 w-3 animate-spin" />AI 분석 중</span>}</div>
                <div role="tablist" aria-label="뉴스 유형" className="inline-flex items-center rounded-md bg-slate-100 p-1">
                  {(["인사·조직", "채용", "전체"] as const).map((category) => <button key={category} type="button" role="tab" aria-selected={newsCategory === category} onClick={() => changeNewsCategory(category)} className={`h-7 rounded px-3 text-[11px] ${newsCategory === category ? "bg-white font-semibold text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-800"}`}>{category}</button>)}
                </div>
              </div>
              {newsAiError && <p role="status" className="border-t border-amber-100 bg-amber-50 px-4 py-2 text-[11px] text-amber-800 sm:px-5">Ollama 분석 대기 · {newsAiError}</p>}
              <form onSubmit={searchNews} className="flex gap-2 px-4 pb-3 sm:px-5">
                <label className="relative min-w-0 flex-1"><Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" /><input value={newsQuery} onChange={(event) => setNewsQuery(event.target.value)} placeholder="회사·뉴스 키워드 검색" aria-label="네이버 뉴스 검색어" className="h-9 w-full rounded-md border border-[#dfe1e5] bg-white pl-8 pr-3 text-[11px] outline-none focus:border-emerald-600" /></label>
                <button type="submit" disabled={newsLoading} className="inline-flex h-9 items-center justify-center gap-2 rounded-md bg-[#087f5b] px-3 text-[11px] font-semibold text-white disabled:opacity-60">{newsLoading ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}{newsLoading ? "불러오는 중" : "검색"}</button>
              </form>
              {newsError && <p role="alert" className="mx-4 mb-3 text-[12px] text-rose-700 sm:mx-5">{newsError}</p>}
              {!!newsResults.length && <div className="border-t border-slate-100">
                <div className="flex flex-wrap items-center justify-between gap-1 border-t border-slate-100 px-4 py-2 text-[10px] text-slate-500 sm:px-5"><span>{newsQuery.trim() ? `‘${newsQuery.trim()}’ 검색 결과` : "최신 금융 뉴스"} · {newsTotal || newsResults.length}건</span><span>최신순</span></div>
                <div className="divide-y divide-slate-100">{categorizedNews.map((item, index) => {
                const safeUrl = (value: string) => { try { const url = new URL(value); return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : undefined } catch { return undefined } }
                const imageUrl = safeUrl(item.thumbnail || "")
                const ownerMatch = matchNewsOwner(item)
                return <button key={`${item.naverUrl}-${index}`} type="button" onClick={() => setSelectedNews(item)} className="grid w-full grid-cols-[92px_minmax(0,1fr)] gap-3 px-4 py-3 text-left transition-colors hover:bg-slate-50 sm:grid-cols-[120px_minmax(0,1fr)] sm:gap-4 sm:px-5">
                  <NewsThumbnail articleUrl={item.url || item.naverUrl} providedImage={imageUrl} kind={item.kind} />
                  <div className="min-w-0 self-center"><div className="flex flex-wrap items-center gap-x-2 gap-y-1"><span className="text-[10px] font-medium text-emerald-700">{item.kind}</span>{typeof item.aiScore === "number" && <span className="rounded border border-violet-100 bg-violet-50 px-1.5 py-0.5 text-[9px] font-semibold text-violet-700">AI 영업적합 {item.aiScore}</span>}<span className="inline-flex items-center gap-1 text-[10px] text-slate-400"><CalendarDays className="h-3 w-3" />{item.publishedAt || "날짜 정보 없음"}</span>{ownerMatch ? <span className="rounded border border-blue-100 bg-blue-50 px-1.5 py-0.5 text-[9px] font-semibold text-blue-700">{ownerMatch.sector ? `${ownerMatch.company} 업종` : ownerMatch.company} · 담당 {ownerMatch.owner}</span> : item.aiOwner && item.aiOwner !== "미배정" ? <span className="rounded border border-amber-100 bg-amber-50 px-1.5 py-0.5 text-[9px] font-semibold text-amber-800">AI 추천 · {item.aiOwner}</span> : <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[9px] text-slate-500">{newsAiLoading ? "AI 담당 분석 중" : "담당 확인 필요"}</span>}</div><h3 className="mt-1 line-clamp-2 text-[12px] font-semibold leading-5 text-slate-800 sm:text-[13px]">{item.title}</h3><p className="mt-1 line-clamp-2 text-[10px] leading-4 text-slate-600 sm:text-[11px]">{item.description}</p>{!!item.crmMatches?.length && <p className="mt-1 text-[10px] leading-4 text-emerald-800">CRM 부서 후보: {item.crmMatches.slice(0, 2).map((match) => `${match.company} · ${match.department || "부서 미기재"} · ${match.product || "상품 미기재"} 등록 행 ${match.registeredRows}${match.departmentMentioned ? " · 부서명 정확히 일치" : " · 부서명 유사"}`).join(" / ")} <span className="text-slate-500">(실제 단말기 대수 아님)</span></p>}<span className="mt-1.5 inline-flex items-center gap-1 text-[10px] font-semibold text-[#087f5b]">핵심 요약 보기 <ArrowUpRight className="h-3 w-3" /></span></div>
                </button>
              })}</div>
                {!categorizedNews.length && <p className="px-4 py-8 text-center text-[12px] text-slate-500 sm:px-5">이 검색어에서 {newsCategory} 기사로 분류된 결과가 없습니다. 회사명을 확인하거나 전체 탭을 살펴보세요.</p>}
              </div>}
              {!newsError && !newsResults.length && !newsLoading && <p className="px-4 py-5 text-center text-[11px] text-slate-500 sm:px-5">표시할 뉴스가 없습니다. 검색어를 바꿔 다시 찾아보세요.</p>}
            </section>

            {selectedNews && (() => {
              const cleanSummary = selectedNews.description.replace(/\s+/g, " ").trim()
              const normalizedTitle = selectedNews.title.replace(/\s+/g, " ").trim()
              const salesAngle = selectedNews.aiAction || (selectedNews.kind === "인사·조직"
                ? "조직 개편이나 인사 이동으로 담당 업무·예산·데이터 사용자가 바뀌었는지 확인해 보세요."
                : selectedNews.kind === "채용"
                  ? "신규 채용 인력의 단말 배정, 시장 데이터 이용 범위, 팀 증원 계획을 확인해 보세요."
                  : "투자·신사업 추진 과정에서 신규 데이터 소스나 분석 인프라 도입 계획이 있는지 확인해 보세요.")
              const safeArticleUrl = (value: string) => { try { const url = new URL(value); return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : undefined } catch { return undefined } }
              const articleHref = safeArticleUrl(selectedNews.url) || safeArticleUrl(selectedNews.naverUrl)
              const ownerMatch = matchNewsOwner(selectedNews)
              return <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) setSelectedNews(null) }}>
                <section role="dialog" aria-modal="true" aria-labelledby="news-summary-title" className="max-h-[min(88vh,720px)] w-full max-w-[620px] overflow-y-auto rounded-lg bg-white shadow-2xl">
                  <div className="flex items-start justify-between gap-4 border-b border-slate-100 px-5 py-4"><div><div className="flex items-center gap-2"><span className="rounded border border-emerald-100 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">{selectedNews.kind}</span><span className="text-[10px] text-slate-400">{selectedNews.publishedAt || "날짜 정보 없음"}</span></div><h2 id="news-summary-title" className="mt-2 text-[16px] font-bold leading-6 text-slate-900">{normalizedTitle}</h2></div><button type="button" onClick={() => setSelectedNews(null)} aria-label="요약 닫기" className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100"><X className="h-4 w-4" /></button></div>
                  <div className="space-y-4 px-5 py-4">{ownerMatch ? <div className="flex flex-wrap items-center gap-2 rounded-md border border-blue-100 bg-blue-50 px-3 py-2 text-[11px]"><Building2 className="h-4 w-4 text-blue-700" /><span className="font-semibold text-blue-900">{ownerMatch.sector ? "담당 업종" : "업체 매칭"}: {ownerMatch.company}</span><span className="text-blue-700">담당자: {ownerMatch.owner}</span></div> : selectedNews.aiOwner && selectedNews.aiOwner !== "미배정" ? <div className="rounded-md border border-amber-100 bg-amber-50 px-3 py-2 text-[11px] text-amber-900"><span className="font-semibold">Ollama 담당 추천: {selectedNews.aiOwner}</span><p className="mt-1">{selectedNews.aiOwnerReason}</p></div> : <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-600">담당자를 확정하기에 근거가 부족합니다. 담당자 확인이 필요합니다.</div>}{selectedNews.aiReason && <div className="rounded-md border border-violet-100 bg-violet-50 px-3 py-2 text-[11px] text-violet-900"><span className="font-bold">Ollama 영업 판단 · {selectedNews.aiScore}/100</span><p className="mt-1">{selectedNews.aiReason}</p></div>}<div><div className="flex items-center gap-2 text-[11px] font-bold text-slate-800"><Newspaper className="h-4 w-4 text-emerald-700" />기사 핵심</div><p className="mt-2 rounded-md bg-slate-50 p-3 text-[12px] leading-6 text-slate-700">{cleanSummary || "검색 결과에 기사 요약이 제공되지 않았습니다. 원문을 확인해주세요."}</p></div><div className="rounded-md border border-[#dcebe5] bg-[#f6fbf8] p-3"><div className="flex items-center gap-2 text-[11px] font-bold text-emerald-800"><Lightbulb className="h-4 w-4" />영업 관점 확인 포인트</div><p className="mt-1.5 text-[11px] leading-5 text-slate-700">{salesAngle}</p><p className="mt-2 border-t border-emerald-100 pt-2 text-[10px] leading-4 text-slate-500">뉴스만으로 실제 구매 의사를 단정할 수 없습니다. 담당자와 고객 확인이 필요한 영업 가설입니다.</p></div></div>
                  <div className="flex justify-end gap-2 border-t border-slate-100 px-5 py-3"><button type="button" onClick={() => setSelectedNews(null)} className="h-9 rounded-md border border-slate-200 px-3 text-[11px] font-semibold text-slate-600">닫기</button>{articleHref && <a href={articleHref} target="_blank" rel="noopener noreferrer" className="inline-flex h-9 items-center gap-1.5 rounded-md bg-[#087f5b] px-3 text-[11px] font-semibold text-white">기사 원문 <ExternalLink className="h-3.5 w-3.5" /></a>}</div>
                </section>
              </div>
            })()}

            <section aria-label="텔레그램 금융권 채용공고" className="mt-7 overflow-hidden rounded-lg border border-[#dfe5ef] bg-white">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#e8edf4] bg-[#f8faff] px-4 py-4 sm:px-5">
                <div className="min-w-0"><div className="flex items-center gap-2"><BriefcaseBusiness className="h-4 w-4 text-[#2456a6]" /><span className="text-[10px] font-bold uppercase tracking-wide text-[#2456a6]">TELEGRAM · FINANCE JOBS</span></div><h2 className="mt-1 text-[17px] font-bold text-slate-900">금융권 채용공고</h2><p className="mt-1 text-[11px] text-slate-600">KrFinJobPostings 최신 게시글 · {currentUser?.name ? `${currentUser.name} 담당영역 우선` : sessionReady ? "로그인 정보 없음 · 전체 담당영역 표시" : "로그인 사용자 확인 중"}</p></div>
                <div className="flex items-center gap-2"><div className="text-right"><div className="text-[16px] font-bold tabular-nums text-slate-900">{visibleTelegramJobs.length}<span className="ml-1 text-[10px] font-medium">건</span></div><div className="text-[10px] text-slate-500">{telegramLoading ? "새 공고 확인 중" : jobOwnerFilter === "mine" && currentUser ? "내 담당영역" : "전체 공고"}</div></div><div role="group" aria-label="채용공고 담당영역 필터" className="inline-flex rounded-md bg-slate-100 p-1"><button type="button" aria-pressed={jobOwnerFilter === "mine"} onClick={() => setJobOwnerFilter("mine")} className={`h-8 rounded px-2.5 text-[10px] font-semibold ${jobOwnerFilter === "mine" ? "bg-white text-slate-900 shadow-sm" : "text-slate-500"}`}>내 담당</button><button type="button" aria-pressed={jobOwnerFilter === "all"} onClick={() => setJobOwnerFilter("all")} className={`h-8 rounded px-2.5 text-[10px] font-semibold ${jobOwnerFilter === "all" ? "bg-white text-slate-900 shadow-sm" : "text-slate-500"}`}>전체</button></div></div>
              </div>
              {telegramError && <div role="alert" className="border-b border-rose-100 bg-rose-50 px-4 py-3 text-[11px] text-rose-700 sm:px-5">{telegramError}<span className="ml-2 text-rose-600">잠시 후 자동으로 다시 확인합니다.</span></div>}
              {telegramLoading && !telegramJobs.length && <div className="flex items-center justify-center gap-2 px-4 py-10 text-[12px] text-slate-500"><LoaderCircle className="h-4 w-4 animate-spin" />텔레그램 채용공고를 불러오는 중입니다.</div>}
              {!telegramLoading && !telegramError && !visibleTelegramJobs.length && <div className="px-4 py-10 text-center text-[12px] text-slate-500">{!sessionReady ? "로그인 담당영역을 확인하고 있습니다." : jobOwnerFilter === "mine" && currentUser ? "내 담당영역에 해당하는 최신 공고가 없습니다. 전체 공고에서 확인할 수 있습니다." : "현재 확인할 채용공고가 없습니다."}</div>}
              {!!visibleTelegramJobs.length && <div className="divide-y divide-slate-100">{visibleTelegramJobs.map((job) => <article key={job.id} className="grid gap-3 px-4 py-4 sm:grid-cols-[minmax(0,1fr)_minmax(210px,0.55fr)] sm:px-5">
                <div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><span className="rounded border border-sky-100 bg-sky-50 px-2 py-0.5 text-[10px] font-semibold text-sky-700">{job.category}</span>{job.industry && <span className="text-[10px] text-slate-500">{job.industry}</span>}<span className="text-[10px] text-slate-400">{job.postedAt ? new Date(job.postedAt).toLocaleString("ko-KR", { timeZone: "Asia/Seoul", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "게시일 미표기"}</span></div><h3 className="mt-2 text-[14px] font-bold text-slate-900">{job.company}</h3><p className="mt-1 text-[12px] font-semibold leading-5 text-slate-800">{job.title}</p>{job.deadline && <p className="mt-1 text-[10px] text-slate-500">공고 내 마감 표기: {job.deadline}</p>}</div>
                <div className="flex flex-col justify-between gap-3 rounded-md border border-[#e7ebf2] bg-[#fafbfd] p-3"><div><div className="text-[10px] font-bold text-[#2456a6]">담당자 배정</div><p className="mt-1 text-[12px] font-bold text-slate-900">{job.assignedOwner === "미배정" ? "담당 확인 필요" : `${job.assignedOwner === "이홍민" ? "이홍민 부장" : job.assignedOwner}${job.assignedOwner === currentUser?.name ? " · 내 담당" : ""}`}</p><p className="mt-1 text-[10px] leading-4 text-slate-600">{job.ownerReason}</p></div><div className="flex items-center justify-between gap-2 border-t border-slate-200 pt-2"><a href={job.telegramUrl} target="_blank" rel="noopener noreferrer" className="text-[10px] font-semibold text-slate-600 hover:underline">텔레그램 원문</a><a href={job.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-[10px] font-bold text-[#2456a6] hover:underline">채용 원문 <ArrowUpRight className="h-3 w-3" /></a></div></div>
              </article>)}</div>}
              <div className="flex items-center justify-between border-t border-slate-100 px-4 py-2 text-[10px] text-slate-400 sm:px-5"><a href="https://t.me/KrFinJobPostings" target="_blank" rel="noopener noreferrer" className="font-semibold text-slate-500 hover:underline">@KrFinJobPostings</a><span>15분마다 새 게시글 확인</span></div>
            </section>

            <section aria-label="금융권 영업기회" className="mt-7 overflow-hidden rounded-lg border border-[#dfe5ef] bg-white">
              <div className="border-b border-[#e8edf4] bg-[#f8faff] px-4 py-4 sm:px-5">
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <div><div className="flex items-center gap-2"><Target className="h-4 w-4 text-[#2456a6]" /><span className="text-[10px] font-bold uppercase tracking-wide text-[#2456a6]">SALES OPPORTUNITIES</span></div><h2 className="mt-1 text-[17px] font-bold text-slate-900">금융권 영업기회</h2><p className="mt-1 text-[11px] text-slate-600">채용 직무에서 시장 데이터·단말 수요 신호를 찾아 먼저 접촉할 회사를 고릅니다.</p></div>
                  <div className="flex gap-2"><div className="min-w-[86px] rounded-md border border-slate-200 bg-white px-3 py-2"><div className="text-[10px] text-slate-500">검색된 기회</div><div className="mt-0.5 text-[18px] font-bold text-slate-900">{financeJobs.length}<span className="ml-1 text-[11px] font-medium">건</span></div></div><div className="min-w-[86px] rounded-md border border-rose-100 bg-white px-3 py-2"><div className="text-[10px] text-slate-500">우선 접촉</div><div className="mt-0.5 text-[18px] font-bold text-rose-700">{financeJobs.filter((job) => assessFinanceOpportunity(job).level === "우선 접촉").length}<span className="ml-1 text-[11px] font-medium">건</span></div></div></div>
                </div>
                <form onSubmit={searchFinanceJobs} className="mt-4 flex gap-2">
                  <label className="relative min-w-0 flex-1"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" /><input value={financeQuery} onChange={(event) => setFinanceQuery(event.target.value)} placeholder="회사 또는 영업 신호 검색 (예: 증권사 FICC, 은행 퀀트)" aria-label="금융권 영업기회 검색어" className="h-10 w-full rounded-md border border-[#d8deea] bg-white pl-9 pr-3 text-[12px] outline-none focus:border-[#2456a6]" /></label>
                  <button type="submit" disabled={financeLoading} className="inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-md bg-[#2456a6] px-4 text-[11px] font-semibold text-white disabled:opacity-60">{financeLoading ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}{financeLoading ? "검색 중" : "기회 찾기"}</button>
                </form>
                <div role="tablist" aria-label="금융 직무 유형" className="flex max-w-full gap-1 overflow-x-auto rounded-md bg-slate-100 p-1">
                  {(["시장·트레이딩", "퀀트·리스크", "금융데이터·디지털자산", "전체 금융 시그널"] as const).map((category) => <button key={category} type="button" role="tab" aria-selected={financeCategory === category} onClick={() => setFinanceCategory(category)} className={`h-7 shrink-0 rounded px-2.5 text-[10px] sm:px-3 sm:text-[11px] ${financeCategory === category ? "bg-white font-semibold text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-800"}`}>{category}</button>)}
                </div>
              </div>
              {financeError && <p role="alert" className="border-b border-rose-100 bg-rose-50 px-4 py-2 text-[11px] text-rose-700 sm:px-5">{financeError}</p>}
              {!!financeJobs.length && <div>
                <div className="flex flex-wrap items-center justify-between gap-1 border-b border-slate-100 px-4 py-2 text-[10px] text-slate-500 sm:px-5"><span>‘{financeQuery.trim()}’ 검색 결과 · {financeJobs.length}개 공고에서 기회 분석</span><span>{financeCategory} {visibleFinanceJobs.length}건</span></div>
                <div className="divide-y divide-slate-100">{visibleFinanceJobs.map((job) => { const opportunity = assessFinanceOpportunity(job); return <article key={job.id} className="grid gap-3 px-4 py-4 sm:grid-cols-[minmax(0,1fr)_minmax(230px,0.62fr)] sm:px-5">
                  <div className="min-w-0"><div className="flex flex-wrap items-center gap-x-2 gap-y-1"><span className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[10px] font-bold ${opportunity.tone}`}><CircleDot className="h-3 w-3" />{opportunity.level}</span><span className="text-[10px] font-semibold text-[#2456a6]">{job.category}</span><span className="text-[10px] text-slate-400">{job.postedAt.slice(0, 10).replace("T", " ")}</span></div><div className="mt-2 flex flex-wrap items-baseline gap-x-2"><h3 className="text-[14px] font-bold text-slate-900">{job.company}</h3><span className="text-[10px] text-slate-500">{job.location || "근무지 미표기"}</span></div><p className="mt-1 text-[12px] font-semibold leading-5 text-slate-800">{job.title}</p><div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[10px] text-slate-500"><span>{job.experience || "경력 무관"}</span><span>{job.employmentType || "고용형태 확인"}</span><span>마감 {job.deadline.slice(0, 10).replace("T", " ") || "상시/미표기"}</span></div></div>
                  <div className="rounded-md border border-[#e7ebf2] bg-[#fafbfd] p-3"><div className="text-[10px] font-bold text-[#2456a6]">영업 포인트</div><p className="mt-1 text-[11px] font-semibold leading-4 text-slate-800">{opportunity.reason}</p><p className="mt-1 text-[10px] leading-4 text-slate-600"><span className="font-semibold text-slate-700">첫 확인:</span> {opportunity.action}</p><div className="mt-2 flex items-center justify-between gap-2 border-t border-slate-200 pt-2"><span className="inline-flex items-center gap-1 text-[9px] text-slate-500"><BadgeCheck className="h-3 w-3" />채용 신호 기반 가설 · 담당자 확인 필요</span><a href={job.url} target="_blank" rel="noopener noreferrer" className="inline-flex shrink-0 items-center gap-1 text-[10px] font-bold text-[#2456a6] hover:underline">공고 확인 <ArrowUpRight className="h-3 w-3" /></a></div></div>
                </article>})}</div>
                {!visibleFinanceJobs.length && <p className="px-4 py-8 text-center text-[12px] text-slate-500 sm:px-5">이 유형으로 분류된 금융권 공고가 없습니다. 다른 직무 탭이나 검색어를 확인해주세요.</p>}
              </div>}
              {!financeJobs.length && !financeLoading && !embedded && <div className="px-4 py-4 sm:px-5">
                {financeError ? <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2"><span className="text-[10px] leading-4 text-amber-800">실제 공고 조회는 API 연결 후 표시됩니다. 아래는 기회 판단 방식 예시입니다.</span><span className="shrink-0 text-[9px] font-bold text-amber-800">분석 예시 · 실제 공고 아님</span></div> : <p className="mb-3 text-[10px] text-slate-500">검색 전 미리보기 · 실제 공고가 아닌 영업기회 분석 예시</p>}
                <article className="grid gap-3 rounded-md border border-slate-200 p-3 sm:grid-cols-[minmax(0,1fr)_minmax(230px,0.62fr)]"><div><div className="flex flex-wrap items-center gap-2"><span className="rounded border border-rose-200 bg-rose-50 px-2 py-0.5 text-[9px] font-bold text-rose-700">우선 접촉</span><span className="text-[9px] font-semibold text-[#2456a6]">시장·트레이딩</span><span className="text-[9px] text-slate-400">분석 예시</span></div><h3 className="mt-2 text-[14px] font-bold text-slate-900">예시 증권사</h3><p className="mt-1 text-[12px] font-semibold text-slate-800">FICC·채권 트레이더 채용</p><p className="mt-1 text-[10px] leading-4 text-slate-500">시장 데이터를 직접 다루는 조직의 인력 충원 신호</p></div><div className="rounded-md bg-[#f7f9fc] p-3"><div className="text-[10px] font-bold text-[#2456a6]">영업 포인트</div><p className="mt-1 text-[11px] font-semibold text-slate-800">시세 단말·실시간 데이터 추가 수요 가능성</p><p className="mt-1 text-[10px] leading-4 text-slate-600">첫 확인: 팀의 단말 수와 사용 중인 데이터 범위, 신규 입사자 배정 계획</p></div></article>
              </div>}
            </section>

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
