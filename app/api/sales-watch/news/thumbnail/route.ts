import { NextResponse } from "next/server"
import { salesWatchRequestAllowed } from "@/lib/sales-watch-access"
import dns from "node:dns/promises"
import { isIP } from "node:net"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

type CachedImage = { value: string; expiresAt: number }
const cache = new Map<string, CachedImage>()

function isPublicIpv4(address: string) {
  const parts = address.split(".").map(Number)
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return false
  const [a, b] = parts
  return !(a === 0 || a === 10 || a === 127 || a >= 224 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19)))
}

function decodeHtml(value: string) {
  return value.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
}

function getMetaContent(html: string, wanted: string) {
  for (const tag of html.match(/<meta\b[^>]*>/gi) || []) {
    const attrs = new Map<string, string>()
    for (const match of tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
      attrs.set(match[1].toLowerCase(), decodeHtml(match[2] ?? match[3] ?? match[4] ?? ""))
    }
    if ([attrs.get("property"), attrs.get("name"), attrs.get("itemprop")].some((value) => value?.toLowerCase() === wanted)) {
      return attrs.get("content") || ""
    }
  }
  return ""
}

function getArticleImage(html: string, article: URL) {
  const candidates: { url: string; score: number }[] = []
  for (const tag of html.match(/<img\b[^>]*>/gi) || []) {
    const attrs = new Map<string, string>()
    for (const match of tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
      attrs.set(match[1].toLowerCase(), decodeHtml(match[2] ?? match[3] ?? match[4] ?? ""))
    }
    const url = attrs.get("data-src") || attrs.get("data-original") || attrs.get("data-lazy-src") || attrs.get("src") || ""
    const context = [url, attrs.get("alt"), attrs.get("class"), attrs.get("id")].join(" ").toLowerCase()
    if (!url || /logo|icon|avatar|banner|ad[-_ ]?|pixel|blank|sprite|button|sns|profile/.test(context)) continue
    try {
      const imageUrl = new URL(url, article)
      if (!["https:", "http:"].includes(imageUrl.protocol)) continue
      const dimensions = Math.max(Number(attrs.get("width")) || 0, Number(attrs.get("height")) || 0)
      const score = (/article|news|content|photo|image|본문|기사/.test(context) ? 4 : 0) + (dimensions >= 240 ? 3 : 0) + (dimensions >= 120 ? 1 : 0)
      candidates.push({ url: imageUrl.toString(), score })
    } catch { /* Ignore malformed image URLs. */ }
  }
  return candidates.sort((a, b) => b.score - a.score)[0]?.url || ""
}

async function readLimitedText(response: Response, maxBytes: number) {
  const reader = response.body?.getReader()
  if (!reader) return ""
  const chunks: Uint8Array[] = []
  let total = 0
  while (total < maxBytes) {
    const { done, value } = await reader.read()
    if (done) break
    const remaining = maxBytes - total
    const chunk = value.subarray(0, remaining)
    chunks.push(chunk)
    total += chunk.byteLength
    if (chunk.byteLength < value.byteLength) break
  }
  await reader.cancel().catch(() => {})
  return new TextDecoder().decode(Buffer.concat(chunks))
}

export async function GET(request: Request) {
  if (!(await salesWatchRequestAllowed())) return NextResponse.json({ error: "로그인이 필요합니다." }, { status: 401 })
  const raw = new URL(request.url).searchParams.get("url") || ""
  let article: URL
  try { article = new URL(raw) } catch { return NextResponse.json({ image: "" }, { status: 400 }) }
  if (article.protocol !== "https:" || article.username || article.password || isIP(article.hostname)) return NextResponse.json({ image: "" }, { status: 400 })

  const cached = cache.get(article.href)
  if (cached && cached.expiresAt > Date.now()) return NextResponse.json({ image: cached.value }, { headers: { "Cache-Control": "private, max-age=21600" } })

  try {
    const records = await dns.lookup(article.hostname, { all: true, verbatim: true })
    if (!records.length || records.some((record) => record.family !== 4 || !isPublicIpv4(record.address))) return NextResponse.json({ image: "" })
    const allowHost = (globalThis as typeof globalThis & { __salesWatchAllowArticleHost?: (hostname: string, addresses: string[]) => void }).__salesWatchAllowArticleHost
    allowHost?.(article.hostname, records.map((record) => record.address))
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 4500)
    try {
      const response = await fetch(article, { signal: controller.signal, redirect: "manual", cache: "no-store", headers: { Accept: "text/html", "User-Agent": "Mozilla/5.0 (compatible; SalesWatchPreview/1.0)" } })
      const contentType = response.headers.get("content-type") || ""
      if (!response.ok || !contentType.toLowerCase().includes("text/html")) return NextResponse.json({ image: "" })
      const html = await readLimitedText(response, 1024 * 1024)
      const image = getMetaContent(html, "og:image") || getMetaContent(html, "twitter:image") || getArticleImage(html, article)
      let resolved = ""
      try {
        const imageUrl = new URL(image, article)
        if (["https:", "http:"].includes(imageUrl.protocol)) resolved = imageUrl.toString()
      } catch { /* Ignore malformed image metadata. */ }
      if (cache.size > 600) {
        for (const [key, value] of cache) if (value.expiresAt <= Date.now()) cache.delete(key)
        while (cache.size > 500) cache.delete(cache.keys().next().value!)
      }
      cache.set(article.href, { value: resolved, expiresAt: Date.now() + 6 * 60 * 60 * 1000 })
      return NextResponse.json({ image: resolved }, { headers: { "Cache-Control": "private, max-age=21600" } })
    } finally { clearTimeout(timeout) }
  } catch {
    return NextResponse.json({ image: "" }, { headers: { "Cache-Control": "private, max-age=600" } })
  }
}
