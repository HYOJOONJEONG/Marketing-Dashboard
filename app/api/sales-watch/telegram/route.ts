import { readSalesWatchCrmSnapshot } from "@/lib/shared-db-store"
import { NextResponse } from "next/server"
import { salesWatchRequestAllowed } from "@/lib/sales-watch-access"
import { createCrmCompanyLookup, createCrmSignal, crmAmount, crmCompanyTotal, getSalesWatchCrmIndex, matchCrmJobDepartments } from "@/lib/sales-watch-crm-index"

const { parse } = require("next/dist/compiled/node-html-parser") as { parse: (html: string) => Document }

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

type TelegramJob = {
  id: string
  company: string
  title: string
  category: string
  industry: string
  assignedOwner: string
  ownerReason: string
  postedAt: string
  deadline: string
  url: string
  description: string
  telegramUrl: string
}

function clean(value: string) {
  return value.replace(/\s+/g, " ").replace(/&nbsp;/g, " ").trim()
}

function ownerFor(company: string) {
  const value = company.toLocaleLowerCase()
  if (/디지털자산|가상자산|블록체인|토큰증권|암호화폐|crypto|digital asset/i.test(value)) return { owner: "정효준", industry: "디지털자산", reason: "디지털자산 담당영역 · 정효준 배정 기준" }
  if (/정부기관|금융위원회|금융감독원|한국거래소|예탁결제원/.test(value)) return { owner: "신무길", industry: "정부기관", reason: "정부·금융 유관기관 담당영역" }
  if (/공기업|공사|한국전력|한국수자원|한국도로|한국철도/.test(value)) return { owner: "이상철", industry: "공기업", reason: "공기업 담당영역" }
  if (/저축\s*은행/.test(value)) return { owner: "정진영", industry: "기타금융", reason: "저축은행 담당영역" }
  if (/은행/.test(value)) return { owner: "정효준", industry: "은행", reason: "은행 담당영역" }
  if (/보험|생명|손해보험/.test(value)) return { owner: "박혜리", industry: "보험", reason: "보험 담당영역" }
  if (/자산운용|투자신탁운용|연기금|연금/.test(value)) return { owner: "조홍희", industry: /연기금|연금/.test(value) ? "연기금" : "자산운용", reason: "자산운용·연기금 담당영역" }
  if (/증권/.test(value)) {
    const firstHangul = [...company].find((char) => /[가-힣]/.test(char)) || ""
    const group = firstHangul && Math.floor((firstHangul.charCodeAt(0) - 0xac00) / 588) <= 10 ? "국내증권 가~사" : "국내증권 아~하"
    return group === "국내증권 가~사"
      ? { owner: "이상철", industry: group, reason: "증권사명 초성 ㄱ~ㅅ 담당영역" }
      : { owner: "신무길", industry: group, reason: "증권사명 초성 ㅇ~ㅎ 담당영역" }
  }
  if (/외국계|글로벌|해외|foreign|global|mufg|jpmorgan|goldman|bloomberg|citi|hsbc|nomura|mizuho/i.test(value)) return { owner: "정진영", industry: "외국계", reason: "외국계 금융회사 담당영역" }
  if (/중개|선물|카드|캐피탈|신용평가|신용정보|투자자문|벤처투자|금융투자|핀테크|거래소/.test(value)) return { owner: "정진영", industry: "기타금융", reason: "기타금융 담당영역" }
  if (/기업|법인|제조|it|데이터|플랫폼/.test(value)) return { owner: "이홍민", industry: "기업", reason: "기업 담당영역" }
  return { owner: "미배정", industry: "", reason: "회사 업종 확인 필요" }
}

function isLikelyJob(title: string, body: string) {
  const text = `${title} ${body}`
  if (/소개팅|미팅 신청|광고문의|광고\]|협찬|구독자 이벤트/.test(text)) return false
  return /(채용|모집|공고|경력직|신입|인턴|입사지원|채용공고|hire|hiring|career|analyst|associate|manager|trader|researcher|recruitment)/i.test(text)
}

export async function GET() {
  if (!(await salesWatchRequestAllowed())) return NextResponse.json({ error: "로그인이 필요합니다." }, { status: 401 })

  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 12000)
  try {
    const response = await fetch("https://t.me/s/KrFinJobPostings", {
      headers: { "User-Agent": "Mozilla/5.0 (compatible; SalesWatch/1.0)", Accept: "text/html" },
      signal: controller.signal,
      next: { revalidate: 120 },
    })
    if (!response.ok) return NextResponse.json({ error: `텔레그램 채널을 읽지 못했습니다. (HTTP ${response.status})` }, { status: 502 })
    const html = await response.text()
    const document = parse(html)
    const items: TelegramJob[] = []
    const seen = new Set<string>()

    for (const wrap of Array.from(document.querySelectorAll<HTMLElement>(".tgme_widget_message_wrap"))) {
      const message = wrap.querySelector<HTMLElement>(".tgme_widget_message")
      const messageText = clean(wrap.querySelector<HTMLElement>(".tgme_widget_message_text")?.textContent || "")
      const postId = message?.getAttribute("data-post") || ""
      if (!postId || !messageText) continue
      const telegramUrl = `https://t.me/${postId}`
      const time = wrap.querySelector<HTMLTimeElement>(".tgme_widget_message_date time")
      const postedAt = time?.getAttribute("datetime") || ""
      const anchors = Array.from(wrap.querySelectorAll<HTMLAnchorElement>(".tgme_widget_message_text a[href], .tgme_widget_message_link_preview a[href]"))
      const outbound = anchors.filter((anchor) => {
        try {
          const url = new URL((anchor.getAttribute("href") || ""))
          return ["http:", "https:"].includes(url.protocol) && !/(^|\.)t\.me$|telegram\.me$/i.test(url.hostname)
        } catch { return false }
      })
      const candidates = outbound.length ? outbound : [null]

      for (const [index, anchor] of candidates.entries()) {
        const anchorTitle = clean(anchor?.textContent || "")
        const generic = /^(기간연장|재공고|수정공고|지원하기|바로가기|원문보기|채용공고|https?:)/i.test(anchorTitle)
        const firstLine = clean(messageText.split(/\n+/)[0] || messageText).slice(0, 180)
        const title = !generic && anchorTitle.length >= 5 ? anchorTitle : firstLine
        if (!isLikelyJob(title, messageText)) continue
        if (outbound.length > 1 && !generic && !isLikelyJob(anchorTitle, anchorTitle) && !/^\[[^\]]+\]/.test(anchorTitle)) continue
        const key = anchor?.getAttribute("href") || `${postId}:${title}`
        if (seen.has(key)) continue
        seen.add(key)
        const sourceText = outbound.length > 1 ? title : `${title} ${messageText}`
        const bracketAt = sourceText.indexOf("[")
        const bracketEnd = bracketAt >= 0 ? sourceText.indexOf("]", bracketAt + 1) : -1
        const bracketCompany = bracketEnd - bracketAt > 2 && bracketEnd - bracketAt <= 62 ? sourceText.slice(bracketAt + 1, bracketEnd) : ""
        const namedCompany = sourceText.match(/([가-힣A-Za-z0-9&().\s-]{2,40}?(?:증권|은행|자산운용|투자신탁운용|보험|생명|캐피탈|금융|외국환중개|거래소))/)?.[1]
        const company = clean(bracketCompany || namedCompany || title.split(/[|｜]/)[0] || "금융권 채용")
        const titleBracketAt = title.indexOf("[")
        const titleBracketEnd = titleBracketAt >= 0 ? title.indexOf("]", titleBracketAt + 1) : -1
        const cleanTitle = titleBracketEnd >= 0 ? title.slice(titleBracketEnd + 1).trim() : title
        const owner = ownerFor(company)
        const deadline = messageText.match(/(?:~|마감\s*)?(\d{1,2}[./]\d{1,2}(?:\([^)]*\))?|채용\s*시까지)/)?.[1] || ""
        const marketSignal = /(트레이딩|trading|채권|주식운용|파생|ficc|외환|시장리스크|퀀트|데이터|디지털자산|리서치|market|quant)/i.test(`${title} ${messageText}`)
        items.push({
          id: `${postId}:${index}`,
          company,
          title: cleanTitle || title,
          category: marketSignal ? "시장·데이터·분석" : "금융권 채용",
          industry: owner.industry,
          assignedOwner: owner.owner,
          ownerReason: owner.reason,
          postedAt,
          deadline,
          url: anchor?.getAttribute("href") || telegramUrl,
          description: outbound.length > 1 ? title : messageText.slice(0, 6500),
          telegramUrl,
        })
      }
    }

    let crmUnavailable = false
    const snapshot = await readSalesWatchCrmSnapshot().catch(() => { crmUnavailable = true; return null })
    const lookup = createCrmCompanyLookup(getSalesWatchCrmIndex(snapshot))
    const sorted = items.sort((a, b) => b.postedAt.localeCompare(a.postedAt)).slice(0, 120)
    const unresolved = sorted.filter(item => !lookup(item.company)).slice(0, 2)
    const analyzed = await localPull("job", unresolved)
    const byId = new Map(analyzed.map(item => [item.id,item]))
    const withCrm = sorted.map(original => {
      const item = byId.get(original.id) ?? original
      const evidence = item as typeof item & { newsCompany?: string; newsDepartment?: string }
      const aiCompany = evidence.newsCompany ? lookup(evidence.newsCompany) : undefined
      const company = lookup(item.company) ?? aiCompany
      if (!company) return { ...item, crmSignals: [createCrmSignal(item.company, undefined, snapshot, { unavailable: crmUnavailable })] }
      const unit = snapshot?.quantitySource
      const { confirmed, candidates, unmatchedDepartments } = matchCrmJobDepartments(company, item.title, aiCompany === company ? evidence.newsDepartment : undefined)
      const similar = candidates.map(dept => `${dept.name} · ${crmAmount(dept.count, unit)}`).join(" / ")
      const crmLabel = confirmed.length
        ? confirmed.map(dept => `${company.name} · ${dept.name} · ${crmAmount(dept.count, unit)}`).join(" / ")
        : crmCompanyTotal(company, unit) + (similar ? ` / 유사 부서 후보: ${similar}` : "")
      const crmSignals = [{
        ...createCrmSignal(company.name, company, snapshot, { candidates }),
        confirmedDepartments: confirmed,
        unmatchedDepartments,
      }]
      return { ...item, crmSignals, crmLabel, crmMatchLevel: confirmed.length ? "부서 매칭" : similar ? "유사 부서 후보" : "회사 매칭" }
    })
    return NextResponse.json({ source: "금융권 채용공고 텔레그램", channel: "https://t.me/KrFinJobPostings", fetchedAt: new Date().toISOString(), items: withCrm }, {
      headers: { "Cache-Control": "no-store" },
    })
  } catch (error) {
    const message = error instanceof Error && error.name === "AbortError" ? "텔레그램 응답 시간이 초과됐습니다." : "텔레그램 채널에 연결하지 못했습니다. 네트워크 상태를 확인해주세요."
    return NextResponse.json({ error: message }, { status: 502 })
  } finally {
    clearTimeout(timeout)
  }
}
import { localPull } from "@/lib/sales-watch-local-pull"
