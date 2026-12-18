import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { createServer } from "node:http"
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createOneFlowServer } from "./server.mjs"

function listen(server) {
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address()
      resolve(address.port)
    })
  })
}

function close(server) {
  return new Promise((resolve) => server.close(() => resolve()))
}

describe("OneFlow production server", () => {
  let backend
  let backendPort
  let clientDir
  let ssrCalls = []
  let backendHits = []
  let upstreamReceived = []

  beforeAll(async () => {
    clientDir = mkdtempSync(join(tmpdir(), "oneflow-client-"))
    mkdirSync(join(clientDir, "assets"), { recursive: true })
    writeFileSync(join(clientDir, "assets", "app.js"), "console.log('oneflow')")
    writeFileSync(join(clientDir, "sw.js"), "self.addEventListener('fetch', () => {})")
    writeFileSync(join(clientDir, "index.html"), "<!doctype html><div id=root></div>")

    backend = createServer((req, res) => {
      const chunks = []
      req.on("data", (chunk) => chunks.push(chunk))
      req.on("end", () => {
        const body = Buffer.concat(chunks)
        if (req.url === "/api/slow") {
          setTimeout(() => {
            res.writeHead(200, { "Content-Type": "application/json" })
            res.end(JSON.stringify({ slow: true }))
          }, 500)
          return
        }
        if (req.url === "/api/binary") {
          const payload = Buffer.alloc(256 * 1024, 7)
          res.writeHead(200, {
            "Content-Type": "application/octet-stream",
            "Content-Length": String(payload.length),
          })
          res.end(payload)
          return
        }
        backendHits.push({ url: req.url, method: req.method })
        upstreamReceived.push(body)
        const payload = JSON.stringify({
          ok: true,
          url: req.url,
          method: req.method,
          contentType: req.headers["content-type"] ?? null,
          body: body.toString("utf8"),
          xff: req.headers["x-forwarded-for"] ?? null,
          xfp: req.headers["x-forwarded-proto"] ?? null,
          xfh: req.headers["x-forwarded-host"] ?? null,
        })
        res.writeHead(201, {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Length": String(Buffer.byteLength(payload)),
          "Set-Cookie": "refresh_token=abc123; Path=/; HttpOnly; SameSite=Lax",
        })
        res.end(payload)
      })
    })
    backendPort = await listen(backend)
  })

  afterAll(async () => {
    await close(backend)
    rmSync(clientDir, { recursive: true, force: true })
  })

  async function startApp(overrides = {}) {
    const app = createOneFlowServer({
      backendUrl: `http://127.0.0.1:${backendPort}`,
      clientDir,
      ssrHandler: async (request) => {
        const url = new URL(request.url)
        ssrCalls.push(url.pathname)
        return new Response(`ssr:${url.pathname}`, {
          status: 200,
          headers: { "Content-Type": "text/plain" },
        })
      },
      ...overrides,
    })
    const port = await listen(app)
    return { app, baseUrl: `http://127.0.0.1:${port}` }
  }

  it("serves /health with JSON and supports HEAD", async () => {
    const { app, baseUrl } = await startApp()
    try {
      const res = await fetch(`${baseUrl}/health`)
      expect(res.status).toBe(200)
      expect(res.headers.get("cache-control")).toBe("no-store")
      expect(await res.json()).toEqual({ status: "ok", app: "OneFlow" })

      const head = await fetch(`${baseUrl}/health`, { method: "HEAD" })
      expect(head.status).toBe(200)
      expect(await head.text()).toBe("")
    } finally {
      await close(app)
    }
  })

  it("proxies multipart bodies, forwarding headers and preserving set-cookie/content-length", async () => {
    const { app, baseUrl } = await startApp()
    try {
      const boundary = "----oneflowboundary"
      const fileBody = "fake-pdf-bytes".repeat(100)
      const multipart = [
        `--${boundary}`,
        'Content-Disposition: form-data; name="file"; filename="test.pdf"',
        "Content-Type: application/pdf",
        "",
        fileBody,
        `--${boundary}--`,
        "",
      ].join("\r\n")

      upstreamReceived = []
      const res = await fetch(`${baseUrl}/api/v1/attachments/upload`, {
        method: "POST",
        headers: {
          "Content-Type": `multipart/form-data; boundary=${boundary}`,
          "X-Forwarded-Proto": "https",
        },
        body: multipart,
      })

      expect(res.status).toBe(201)
      expect(res.headers.get("set-cookie")).toContain("refresh_token=abc123")
      const data = await res.json()
      expect(data.ok).toBe(true)
      expect(data.contentType).toBe(`multipart/form-data; boundary=${boundary}`)
      expect(data.body).toBe(multipart)
      expect(data.xff).toBeTruthy()
      expect(data.xfp).toBe("https")
      expect(data.xfh).toContain("127.0.0.1")
      expect(upstreamReceived[0].toString("utf8")).toBe(multipart)
    } finally {
      await close(app)
    }
  })

  it("streams binary responses with the correct content-length", async () => {
    const { app, baseUrl } = await startApp()
    try {
      const res = await fetch(`${baseUrl}/api/binary`)
      expect(res.status).toBe(200)
      expect(res.headers.get("content-length")).toBe(String(256 * 1024))
      const body = Buffer.from(await res.arrayBuffer())
      expect(body.length).toBe(256 * 1024)
      expect(body[0]).toBe(7)
      expect(body[body.length - 1]).toBe(7)
    } finally {
      await close(app)
    }
  })

  it("rejects oversized request bodies with 413", async () => {
    const { app, baseUrl } = await startApp({ maxRequestBytes: 32 })
    try {
      backendHits = []
      const res = await fetch(`${baseUrl}/api/v1/upload`, {
        method: "POST",
        headers: { "Content-Type": "text/plain" },
        body: "x".repeat(64),
      })
      expect(res.status).toBe(413)
      expect(await res.json()).toEqual({ detail: "Request body too large" })
      expect(backendHits).toHaveLength(0)
    } finally {
      await close(app)
    }
  })

  it("returns 502 when the backend is unreachable and 504 when it times out", async () => {
    const offline = await startApp({ backendUrl: "http://127.0.0.1:1" })
    try {
      const res = await fetch(`${offline.baseUrl}/api/v1/ping`)
      expect(res.status).toBe(502)
      expect(await res.json()).toEqual({ detail: "Backend unreachable" })
    } finally {
      await close(offline.app)
    }

    const slow = await startApp({ proxyTimeoutMs: 80 })
    try {
      const res = await fetch(`${slow.baseUrl}/api/slow`)
      expect(res.status).toBe(504)
      expect(await res.json()).toEqual({ detail: "Backend timed out" })
    } finally {
      await close(slow.app)
    }
  })

  it("serves static files with cache rules, blocks traversal, and falls back to SSR", async () => {
    const { app, baseUrl } = await startApp()
    try {
      ssrCalls = []
      const asset = await fetch(`${baseUrl}/assets/app.js`)
      expect(asset.status).toBe(200)
      expect(asset.headers.get("content-type")).toContain("text/javascript")
      expect(asset.headers.get("cache-control")).toContain("immutable")
      expect(await asset.text()).toContain("oneflow")

      const sw = await fetch(`${baseUrl}/sw.js`)
      expect(sw.headers.get("cache-control")).toBe("no-cache")

      const traversal = await fetch(`${baseUrl}/..%2F..%2Fetc%2Fpasswd`)
      expect(await traversal.text()).toContain("ssr:")

      const page = await fetch(`${baseUrl}/dashboard/requests`)
      expect(await page.text()).toBe("ssr:/dashboard/requests")
      expect(ssrCalls).toContain("/dashboard/requests")
    } finally {
      await close(app)
    }
  })
})
