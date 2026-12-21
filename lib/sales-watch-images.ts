import { parse, type DefaultTreeAdapterMap } from "parse5"

type Element = DefaultTreeAdapterMap["element"]
const decoration = /(?:^|[^\da-z])(?:ads?\d*|adserver|adimg|logo\w*|icon\w*|avatar|banner\w*|pixel|blank|sprite|button|sns|profile|placeholder|spacer|no[-_]?image|default|qr[-_]?code)(?:$|[^\da-z])/i
const articleArea = /article[-_]?(body|view|content|text)|news[-_]?(body|view|content)|story[-_]?body|본문|dic_area|img_desc|end_photo_org/i

export function articleImages(html: string, article: URL) {
  const candidates = new Map<string, number>()
  let hasArticleBody = false
  let base = article
  function add(raw: string | undefined, score: number) {
    if (!raw?.trim() || raw.length > 4096 || /^[?#]/.test(raw.trim())) return
    try {
      const url = new URL(raw.trim(), base)
      if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.port) return
      if (url.hostname === "localhost" || !url.hostname.includes(".") || /(?:\.local|\.internal|\.localhost|\.\d+)$/.test(url.hostname)) return
      url.protocol = "https:"
      url.hash = ""
      if (url.href === article.href || decoration.test(url.pathname) || /\.svg$/i.test(url.pathname)) return
      candidates.set(url.href, Math.max(score, candidates.get(url.href) ?? 0))
    } catch { /* Ignore malformed publisher metadata. */ }
  }

  function jsonImage(value: unknown, depth = 0) {
    if (!value || depth > 4) return
    if (typeof value === "string") add(value, 92)
    else if (Array.isArray(value)) value.slice(0, 4).forEach(item => jsonImage(item, depth + 1))
    else if (typeof value === "object") {
      const obj = value as Record<string, unknown>
      jsonImage(obj.url ?? obj.contentUrl, depth + 1)
    }
  }

  function visit(node: Element, inArticle: boolean, inPicture: boolean, depth: number) {
    if (depth > 160) return
    const name = node.tagName
    if (["footer", "nav", "aside", "style", "template"].includes(name)) return
    const attrs = Object.fromEntries(node.attrs.map(({ name, value }) => [name, value]))
    const context = [attrs.class, attrs.id, attrs.itemprop].join(" ")
    if (/(?:^|[\s_-])(?:related|recommend|ranking|advertisement)(?:$|[\s_-])/i.test(context)) return
    const body = inArticle || name === "article" || articleArea.test(context)
    if (body) hasArticleBody = true
    if (name === "base" && attrs.href) {
      try { base = new URL(attrs.href, article) } catch { /* Keep the final article URL. */ }
    } else if (name === "meta") {
      const key = (attrs.property || attrs.name || attrs.itemprop || "").trim().toLowerCase()
      if (/^og:image(?::(?:url|secure_url))?$/.test(key)) add(attrs.content, 100)
      if (/^(?:twitter:image(?::src)?|image|thumbnailurl)$/.test(key)) add(attrs.content, 90)
    } else if (name === "link" && attrs.rel?.toLowerCase() === "image_src") {
      add(attrs.href, 89)
    } else if (name === "script" && attrs.type?.toLowerCase() === "application/ld+json") {
      const text = node.childNodes[0]
      if (text && "value" in text) {
        try {
          const data = JSON.parse(text.value)
          for (const item of Array.isArray(data) ? data : Array.isArray(data?.["@graph"]) ? data["@graph"] : [data]) {
            if (/article|news|report|posting/i.test(String(item?.["@type"]))) jsonImage(item.image ?? item.thumbnailUrl)
          }
        } catch { /* Some outlets embed incomplete structured data. */ }
      }
    } else if (name === "img" || (name === "source" && inPicture)) {
      const size = Math.max(parseInt(attrs.width) || 0, parseInt(attrs.height) || 0)
      if (decoration.test(context) || /로고|광고|QR\s*코드/.test(attrs.alt || "")) return
      const score = (body ? 65 : 0) + (size >= 180 ? 6 : 0) +
        (/photo|article|기사|사진/i.test(context + " " + attrs.src) ? 5 : 0)
      if (!body && !score) return
      for (const key of ["data-src", "data-original", "data-lazy-src", "data-original-src", "data-url", "data-image", "data-src-original"]) {
        add(attrs[key], score + 4)
      }
      for (const set of [attrs["data-srcset"], attrs.srcset]) {
        if (!set || set.startsWith("data:")) continue
        for (const entry of set.split(",").slice(0, 5)) {
          const [url, width] = entry.trim().split(/\s+/)
          add(url, score + (parseInt(width) >= 240 ? 3 : 1))
        }
      }
      if (!size || size >= 80) add(attrs.src, score + 2)
    }
    for (const child of node.childNodes) if ("tagName" in child) visit(child, body, name === "picture", depth + 1)
  }

  const doc = parse(html, { scriptingEnabled: false })
  for (const node of doc.childNodes) if ("tagName" in node) visit(node, false, false, 0)
  // Once the article is identifiable, never borrow a thumbnail from the surrounding feed.
  return [...candidates].filter(([, score]) => !hasArticleBody || score >= 65)
    .sort((a, b) => b[1] - a[1]).slice(0, 5).map(([url]) => url)
}
