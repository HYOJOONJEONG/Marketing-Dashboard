import { NextResponse } from "next/server"
import { salesWatchRequestAllowed } from "@/lib/sales-watch-access"
import { articleImages } from "@/lib/sales-watch-images"
import { articleUrl, fetchArticlePage } from "@/lib/sales-watch-article-page"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const cache = new Map<string, { images: string[]; expiresAt: number }>()
const ttl = 6 * 60 * 60 * 1000

function result(images: string[], status = 200) {
  return NextResponse.json({ image: images[0] ?? "", images }, {
    status, headers: { "Cache-Control": images.length ? "private, max-age=21600" : "private, no-store" },
  })
}

export async function GET(request: Request) {
  if (!(await salesWatchRequestAllowed())) return NextResponse.json({ error: "로그인이 필요합니다." }, { status: 401 })
  const article = articleUrl(new URL(request.url).searchParams.get("url") || "")
  if (!article) return result([], 400)
  const cached = cache.get(article.href)
  if (cached && cached.expiresAt > Date.now()) return result(cached.images)

  try {
    const page = await fetchArticlePage(article)
    const images = page ? articleImages(page.html, page.url) : []
    if (images.length) {
      if (cache.size >= 600) cache.delete(cache.keys().next().value!)
      cache.set(article.href, { images, expiresAt: Date.now() + ttl })
    }
    return result(images)
  } catch {
    return result([])
  }
}
