import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { apiFetch, apiFetchJson } from "./api"
import { clearAccessToken, getAccessToken, setAccessToken } from "./auth"

const store = new Map<string, string>()
const sessionStorageMock = {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => {
    store.set(key, String(value))
  },
  removeItem: (key: string) => {
    store.delete(key)
  },
  clear: () => {
    store.clear()
  },
}
const locationMock = { href: "" }

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

describe("apiFetch", () => {
  beforeEach(() => {
    store.clear()
    locationMock.href = ""
    vi.stubGlobal("sessionStorage", sessionStorageMock)
    vi.stubGlobal("window", { sessionStorage: sessionStorageMock, location: locationMock })
    clearAccessToken()
    vi.restoreAllMocks()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("attaches the bearer token and does not add JSON content-type for FormData", async () => {
    setAccessToken("token-1")
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => jsonResponse({ ok: true }))
    vi.stubGlobal("fetch", fetchMock)

    await apiFetch("/api/v1/test")
    const [, init] = fetchMock.mock.calls[0]
    expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer token-1")
    expect((init?.headers as Record<string, string>)["Content-Type"]).toBe("application/json")
    expect(init?.credentials).toBe("include")

    const form = new FormData()
    await apiFetch("/api/v1/upload", { method: "POST", body: form })
    const [, formInit] = fetchMock.mock.calls[1]
    expect((formInit?.headers as Record<string, string>)["Content-Type"]).toBeUndefined()
  })

  it("single-flights refresh for concurrent 401s and retries with the new token", async () => {
    setAccessToken("stale")
    let refreshCalls = 0
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url === "/api/v1/auth/refresh") {
        refreshCalls += 1
        await new Promise((resolve) => setTimeout(resolve, 5))
        return jsonResponse({ access_token: "fresh" })
      }
      const headers = (init?.headers ?? {}) as Record<string, string>
      if (headers.Authorization === "Bearer fresh") return jsonResponse({ ok: true })
      return jsonResponse({ detail: "expired" }, 401)
    })
    vi.stubGlobal("fetch", fetchMock)

    const [a, b] = await Promise.all([
      apiFetchJson<{ ok: boolean }>("/api/v1/a"),
      apiFetchJson<{ ok: boolean }>("/api/v1/b"),
    ])

    expect(a).toEqual({ ok: true })
    expect(b).toEqual({ ok: true })
    expect(refreshCalls).toBe(1)
    expect(getAccessToken()).toBe("fresh")
  })

  it("clears the session, redirects to /login, and rejects after a failed refresh", async () => {
    setAccessToken("stale")
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      jsonResponse({ detail: "no" }, 401),
    )
    vi.stubGlobal("fetch", fetchMock)

    await expect(apiFetch("/api/v1/a")).rejects.toThrow("Session expired")
    expect(getAccessToken()).toBeNull()
    expect(locationMock.href).toBe("/login")
  })
})

describe("apiFetchJson", () => {
  beforeEach(() => {
    store.clear()
    vi.stubGlobal("sessionStorage", sessionStorageMock)
    vi.stubGlobal("window", { sessionStorage: sessionStorageMock, location: locationMock })
    vi.restoreAllMocks()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("returns parsed JSON and handles 204 responses", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) =>
        String(input).includes("empty") ? new Response(null, { status: 204 }) : jsonResponse({ id: 1 }),
      ),
    )
    await expect(apiFetchJson("/api/v1/item")).resolves.toEqual({ id: 1 })
    await expect(apiFetchJson("/api/v1/empty")).resolves.toBeUndefined()
  })

  it("extracts string validation errors and FastAPI array errors", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) =>
        String(input).includes("array")
          ? jsonResponse({ detail: [{ msg: "field required", loc: ["body", "name"] }] }, 422)
          : jsonResponse({ detail: "Bad request" }, 400),
      ),
    )

    await expect(apiFetchJson("/api/v1/string")).rejects.toThrow("Bad request")
    await expect(apiFetchJson("/api/v1/array")).rejects.toThrow("field required")
  })

  it("falls back to status text when no detail is provided", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({}, 500)))
    await expect(apiFetchJson("/api/v1/boom")).rejects.toThrow("Request failed: 500")
  })
})
