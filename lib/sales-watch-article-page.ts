import dns from "node:dns/promises"
import { get } from "node:https"
import { isIP } from "node:net"
import type { IncomingMessage } from "node:http"

export function articleUrl(raw: string, base?: URL) {
  try {
    const url = new URL(raw, base)
    if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.port ||
      !url.hostname.includes(".") || isIP(url.hostname) || url.hostname.startsWith("[")) return
    url.protocol = "https:"
    url.hash = ""
    return url
  } catch { return }
}

function publicIpv4(address: string) {
  const [a, b] = address.split(".").map(Number)
  return isIP(address) === 4 && !(a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && (b === 168 || b === 0)) || (a === 100 && b >= 64 && b <= 127) ||
    (a === 198 && (b === 18 || b === 19)))
}

async function openPage(url: URL, signal: AbortSignal) {
  // Pin the connection to a checked public IPv4, even on dual-stack hosts.
  const records = await dns.lookup(url.hostname, { family: 4, all: true })
  signal.throwIfAborted()
  if (!records.length || records.some(record => !publicIpv4(record.address))) throw new Error("Invalid article host")
  const allowHost = (globalThis as typeof globalThis & { __salesWatchAllowArticleHost?: (hostname: string, addresses: string[]) => void }).__salesWatchAllowArticleHost
  allowHost?.(url.hostname, records.map(record => record.address))
  return new Promise<IncomingMessage>((resolve, reject) => {
    get(url, {
      signal, agent: false, family: 4,
      lookup: (_host, _options, done) => done(null, records[0].address, 4),
      headers: { Accept: "text/html", "Accept-Encoding": "identity", "User-Agent": "Mozilla/5.0 (compatible; SalesWatchPreview/1.0)" },
    }, resolve).on("error", reject)
  })
}

export async function fetchArticlePage(start: URL) {
  const signal = AbortSignal.timeout(4500)
  let url = start
  const seen = new Set<string>()
  while (seen.size < 4 && !seen.has(url.href)) {
    seen.add(url.href)
    const res = await openPage(url, signal)
    try {
      if ([301, 302, 303, 307, 308].includes(res.statusCode ?? 0) && res.headers.location) {
        const next = articleUrl(res.headers.location, url)
        if (!next) return
        url = next
        continue
      }
      const type = res.headers["content-type"] || ""
      if (res.statusCode !== 200 || !/text\/html|application\/xhtml\+xml/i.test(type)) return
      const chunks: Buffer[] = []
      let remaining = 1024 * 1024
      for await (const chunk of res) {
        chunks.push(chunk.subarray(0, remaining))
        remaining -= chunk.length
        if (remaining <= 0) break
      }
      const buffer = Buffer.concat(chunks)
      const legacy = /charset\s*=\s*["']?(euc-kr|ks_c_5601|cp949)/i.test(type + " " + buffer.toString("latin1", 0, 2048))
      return { url, html: new TextDecoder(legacy ? "euc-kr" : "utf-8").decode(buffer) }
    } finally { res.destroy() }
  }
}
