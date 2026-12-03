import http from "node:http"

const token = process.env.SALES_WATCH_OLLAMA_PROXY_TOKEN
if (!token || token.length < 32) throw new Error("SALES_WATCH_OLLAMA_PROXY_TOKEN must be a random secret of at least 32 characters")

const server = http.createServer(async (request, response) => {
  if (request.method === "GET" && request.url === "/health") {
    response.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" })
    response.end(JSON.stringify({ ok: true }))
    return
  }

  const authorization = request.headers.authorization || ""
  if (authorization !== `Bearer ${token}`) {
    response.writeHead(401, { "content-type": "application/json", "cache-control": "no-store" })
    response.end(JSON.stringify({ error: "Unauthorized" }))
    return
  }
  if (request.method !== "POST" || request.url !== "/api/chat") {
    response.writeHead(404)
    response.end()
    return
  }

  const chunks = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if (size > 1024 * 1024) {
      response.writeHead(413)
      response.end()
      return
    }
    chunks.push(chunk)
  }

  try {
    const upstream = await fetch("http://127.0.0.1:11434/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: Buffer.concat(chunks),
      signal: AbortSignal.timeout(100_000),
    })
    response.writeHead(upstream.status, {
      "content-type": upstream.headers.get("content-type") || "application/json",
      "cache-control": "no-store",
    })
    response.end(Buffer.from(await upstream.arrayBuffer()))
  } catch {
    response.writeHead(503, { "content-type": "application/json", "cache-control": "no-store" })
    response.end(JSON.stringify({ error: "Ollama is unavailable" }))
  }
})

server.listen(11435, "127.0.0.1", () => process.stdout.write("Ollama auth proxy listening on 127.0.0.1:11435\n"))
