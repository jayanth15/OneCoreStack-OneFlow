/**
 * Production server for the OneFlow TanStack Start frontend.
 *
 * The Vite build emits a fetch-style SSR handler (dist/server/server.js) and
 * static client assets (dist/client). This Node server:
 *   1. serves GET /health for liveness/readiness probes
 *   2. proxies /api/** to the backend (BACKEND_URL env)
 *   3. serves static files from dist/client when they exist
 *   4. forwards everything else to the SSR handler
 *
 * Environment:
 *   PORT                     listen port (default 3000)
 *   BACKEND_URL              FastAPI base URL (default http://localhost:8000)
 *   MAX_REQUEST_BYTES        max proxied request body in bytes (default 50 MiB)
 *   PROXY_TIMEOUT_MS         upstream connect/headers/idle timeout (default 60s)
 *
 * Usage:  npm run build && npm start
 */
import { createServer } from "node:http"
import { createReadStream, existsSync, statSync } from "node:fs"
import { extname, join, normalize, sep } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

const DEFAULT_PORT = 3000
const DEFAULT_BACKEND_URL = "http://localhost:8000"
const DEFAULT_MAX_REQUEST_BYTES = 50 * 1024 * 1024
const DEFAULT_PROXY_TIMEOUT_MS = 60_000

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".webmanifest": "application/manifest+json",
  ".txt": "text/plain; charset=utf-8",
}

const HOP_BY_HOP_REQUEST_HEADERS = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "host",
  "accept-encoding",
])

class PayloadTooLargeError extends Error {
  constructor(message = "Request body too large") {
    super(message)
    this.status = 413
  }
}

function respondJson(res, status, payload, extraHeaders = {}) {
  if (res.headersSent) {
    res.end()
    return
  }
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
    ...extraHeaders,
  })
  res.end(body)
}

function getSetCookies(headers) {
  if (typeof headers.getSetCookie === "function") return headers.getSetCookie()
  const raw = headers.get("set-cookie")
  return raw ? [raw] : []
}

function safeStaticPath(clientDir, pathname) {
  let decoded
  try {
    decoded = decodeURIComponent(pathname)
  } catch {
    return null
  }
  // Ignore NUL bytes and absolute/traversal attempts before resolving.
  if (decoded.includes("\0")) return null
  const relative = decoded.replace(/^\/+/, "")
  const candidate = normalize(join(clientDir, relative))
  if (candidate !== clientDir && !candidate.startsWith(clientDir + sep)) {
    return null
  }
  try {
    if (existsSync(candidate) && statSync(candidate).isFile()) {
      return candidate
    }
  } catch {
    /* ignore */
  }
  return null
}

function cacheControlFor(filePath) {
  const base = filePath.split(/[\\/]/).pop() ?? ""
  // Service workers, HTML and manifests must be revalidated so updates land.
  if (
    base.endsWith(".html") ||
    base === "sw.js" ||
    base === "manifest.webmanifest" ||
    base === "manifest.json"
  ) {
    return "no-cache"
  }
  return "public, max-age=31536000, immutable"
}

function serveFile(res, filePath, method = "GET") {
  const ext = extname(filePath).toLowerCase()
  res.writeHead(200, {
    "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
    "Cache-Control": cacheControlFor(filePath),
  })
  if (method === "HEAD") {
    res.end()
    return
  }
  createReadStream(filePath).pipe(res)
}

async function readRequestBody(req, maxBytes) {
  if (req.method === "GET" || req.method === "HEAD") return undefined
  const declared = Number(req.headers["content-length"])
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new PayloadTooLargeError()
  }
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > maxBytes) throw new PayloadTooLargeError()
    chunks.push(chunk)
  }
  return chunks.length > 0 ? Buffer.concat(chunks) : undefined
}

function buildUpstreamHeaders(req, body) {
  const headers = {}
  for (const [key, value] of Object.entries(req.headers)) {
    if (value === undefined) continue
    const lower = key.toLowerCase()
    if (HOP_BY_HOP_REQUEST_HEADERS.has(lower)) continue
    headers[lower] = value
  }
  // Ask for an uncompressed stream so we can forward bytes as-is.
  headers["accept-encoding"] = "identity"
  if (body) {
    headers["content-length"] = String(body.length)
  } else {
    delete headers["content-length"]
  }

  const remote = req.socket?.remoteAddress
  const existingFor = req.headers["x-forwarded-for"]
  if (remote) {
    headers["x-forwarded-for"] = existingFor ? `${existingFor}, ${remote}` : remote
  }
  headers["x-forwarded-proto"] = req.headers["x-forwarded-proto"] || "http"
  headers["x-forwarded-host"] = req.headers["x-forwarded-host"] || req.headers.host || ""
  return headers
}

async function proxyApi(req, res, url, cfg) {
  let body
  try {
    body = await readRequestBody(req, cfg.maxRequestBytes)
  } catch (err) {
    if (err instanceof PayloadTooLargeError) {
      respondJson(res, 413, { detail: err.message }, { Connection: "close" })
    } else {
      respondJson(res, 400, { detail: "Invalid request body" })
    }
    return
  }

  const controller = new AbortController()
  let timedOut = false
  let timer = null
  const armTimeout = () => {
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, cfg.proxyTimeoutMs)
  }

  armTimeout()
  try {
    const target = new URL(url.pathname + url.search, cfg.backendUrl).toString()
    const upstream = await fetch(target, {
      method: req.method,
      headers: buildUpstreamHeaders(req, body),
      body,
      redirect: "manual",
      signal: controller.signal,
    })

    const headers = {}
    for (const [key, value] of upstream.headers.entries()) {
      const lower = key.toLowerCase()
      // Node sets transfer-encoding itself when streaming a body.
      if (lower === "transfer-encoding") continue
      headers[key] = value
    }
    const setCookies = getSetCookies(upstream.headers)
    if (setCookies.length > 0) headers["set-cookie"] = setCookies

    const contentEncoding = upstream.headers.get("content-encoding")
    const isEncoded = Boolean(contentEncoding && contentEncoding.toLowerCase() !== "identity")

    if (isEncoded) {
      // fetch() transparently decodes compressed bodies; buffer and fix headers.
      delete headers["content-encoding"]
      delete headers["content-length"]
      const responseBuffer = Buffer.from(await upstream.arrayBuffer())
      headers["content-length"] = String(responseBuffer.length)
      clearTimeout(timer)
      if (req.method === "HEAD") {
        res.writeHead(upstream.status, headers)
        res.end()
      } else {
        res.writeHead(upstream.status, headers)
        res.end(responseBuffer)
      }
      return
    }

    // Preserve upstream Content-Length (if any) and stream the body so large
    // downloads never have to be buffered in memory.
    res.writeHead(upstream.status, headers)
    if (req.method === "HEAD" || !upstream.body) {
      clearTimeout(timer)
      res.end()
      return
    }

    const reader = upstream.body.getReader()
    const onClientClose = () => {
      if (!res.writableEnded) {
        controller.abort()
        void reader.cancel().catch(() => {})
      }
    }
    res.once("close", onClientClose)
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        armTimeout()
        if (value && value.length > 0) {
          res.write(Buffer.from(value))
        }
      }
      clearTimeout(timer)
      res.end()
    } finally {
      res.off("close", onClientClose)
    }
  } catch (err) {
    clearTimeout(timer)
    if (res.headersSent) {
      res.destroy(err instanceof Error ? err : undefined)
      return
    }
    if (timedOut) {
      respondJson(res, 504, { detail: "Backend timed out" })
    } else {
      respondJson(res, 502, { detail: "Backend unreachable" })
    }
  }
}

function toWebRequest(req, url) {
  const headers = new Headers()
  for (const [key, value] of Object.entries(req.headers)) {
    if (value === undefined) continue
    if (Array.isArray(value)) value.forEach((v) => headers.append(key, v))
    else headers.append(key, value)
  }
  // Stream the response uncompressed so we can relay it byte-for-byte.
  headers.set("accept-encoding", "identity")
  return new Request(url, {
    method: req.method,
    headers,
  })
}

async function handleSsr(req, res, cfg) {
  const fetchHandler =
    typeof cfg.ssrHandler === "function" ? cfg.ssrHandler : cfg.ssrHandler?.fetch
  if (!fetchHandler) {
    res.writeHead(503, { "Content-Type": "text/plain" })
    res.end("SSR handler unavailable")
    return
  }
  try {
    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`)
    const webRequest = toWebRequest(req, url)
    const response = await fetchHandler(webRequest)
    const headers = {}
    for (const [key, value] of response.headers.entries()) {
      if (key.toLowerCase() === "transfer-encoding") continue
      headers[key] = value
    }
    res.writeHead(response.status, headers)
    if (response.body) {
      const reader = response.body.getReader()
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        res.write(Buffer.from(value))
      }
    }
    res.end()
  } catch (err) {
    console.error("SSR handler error:", err)
    if (!res.headersSent) {
      res.writeHead(500, { "Content-Type": "text/plain" })
      res.end("Internal server error")
    } else {
      res.destroy()
    }
  }
}

/**
 * Create the HTTP server without listening. Exported for tests.
 */
export function createOneFlowServer(options = {}) {
  const cfg = {
    backendUrl: (options.backendUrl || process.env.BACKEND_URL || DEFAULT_BACKEND_URL).replace(/\/+$/, ""),
    clientDir: normalize(
      options.clientDir || fileURLToPath(new URL("./dist/client/", import.meta.url)),
    ).replace(/[\\/]+$/, ""),
    ssrHandler: options.ssrHandler || null,
    maxRequestBytes:
      options.maxRequestBytes ?? (Number(process.env.MAX_REQUEST_BYTES) || DEFAULT_MAX_REQUEST_BYTES),
    proxyTimeoutMs:
      options.proxyTimeoutMs ?? (Number(process.env.PROXY_TIMEOUT_MS) || DEFAULT_PROXY_TIMEOUT_MS),
  }

  return createServer((req, res) => {
    let url
    try {
      url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`)
    } catch {
      respondJson(res, 400, { detail: "Bad request" })
      return
    }

    if (url.pathname === "/health") {
      if (req.method !== "GET" && req.method !== "HEAD") {
        respondJson(res, 405, { detail: "Method not allowed" }, { Allow: "GET, HEAD" })
        return
      }
      const payload = { status: "ok", app: "OneFlow" }
      const body = JSON.stringify(payload)
      res.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Length": Buffer.byteLength(body),
        "Cache-Control": "no-store",
      })
      res.end(req.method === "HEAD" ? undefined : body)
      return
    }

    if (url.pathname.startsWith("/api/")) {
      proxyApi(req, res, url, cfg).catch(() => {
        if (!res.headersSent) respondJson(res, 500, { detail: "Internal server error" })
        else res.end()
      })
      return
    }

    const staticFile = safeStaticPath(cfg.clientDir, url.pathname)
    if (staticFile) {
      serveFile(res, staticFile, req.method)
      return
    }

    handleSsr(req, res, cfg)
  })
}

async function main() {
  const port = Number(process.env.PORT || DEFAULT_PORT)
  const { default: ssrHandler } = await import("./dist/server/server.js")
  const server = createOneFlowServer({ ssrHandler })
  const shutdown = (signal) => {
    console.log(`[server] ${signal} received, shutting down`)
    server.close(() => process.exit(0))
    setTimeout(() => process.exit(1), 10_000).unref()
  }
  process.on("SIGTERM", () => shutdown("SIGTERM"))
  process.on("SIGINT", () => shutdown("SIGINT"))
  server.listen(port, "0.0.0.0", () => {
    console.log(`OneFlow frontend listening on http://0.0.0.0:${port}`)
    console.log(`Proxying /api -> ${(process.env.BACKEND_URL || DEFAULT_BACKEND_URL).replace(/\/+$/, "")}`)
  })
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href
if (isMain) {
  main().catch((err) => {
    console.error("Failed to start OneFlow frontend server:", err)
    process.exit(1)
  })
}
