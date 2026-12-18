import { beforeEach, describe, expect, it, vi } from "vitest"
import { apiFetchJson } from "./api"
import { requestsApi } from "./requests"

vi.mock("./api", () => ({
  apiFetchJson: vi.fn(),
}))

const mockedFetch = vi.mocked(apiFetchJson)

describe("requestsApi", () => {
  beforeEach(() => {
    mockedFetch.mockReset()
    mockedFetch.mockResolvedValue([])
  })

  it("serialises list filters into query parameters", async () => {
    await requestsApi.list({
      request_type: "internal_transfer",
      status: "pending",
      department: "QA",
      search: "steel rods",
      only_active: false,
      limit: 20,
      offset: 40,
    })

    expect(mockedFetch).toHaveBeenCalledWith(
      "/api/v1/requests?request_type=internal_transfer&status=pending&department=QA&search=steel+rods&only_active=false&limit=20&offset=40",
    )
  })

  it("omits query string when no list filters are supplied", async () => {
    await requestsApi.list()
    expect(mockedFetch).toHaveBeenCalledWith("/api/v1/requests")
  })

  it("builds inbox search URL", async () => {
    await requestsApi.inbox({ search: "welding", limit: 10, offset: 0 })
    expect(mockedFetch).toHaveBeenCalledWith("/api/v1/requests/inbox?search=welding&limit=10&offset=0")
  })

  it("builds accept and review payloads", async () => {
    await requestsApi.accept(7, "QA", "ok")
    expect(mockedFetch).toHaveBeenCalledWith(
      "/api/v1/requests/7/accept?department=QA&note=ok",
      { method: "POST" },
    )

    await requestsApi.review(7, "approve", {
      note: "looks good",
      item_quantities: [{ item_id: 1, quantity: 5 }],
    })
    expect(mockedFetch).toHaveBeenLastCalledWith("/api/v1/requests/7/review", {
      method: "POST",
      body: JSON.stringify({
        decision: "approve",
        note: "looks good",
        item_quantities: [{ item_id: 1, quantity: 5 }],
      }),
    })
  })

  it("normalises deliver payloads", async () => {
    await requestsApi.deliver(3, "handed over")
    expect(mockedFetch).toHaveBeenLastCalledWith("/api/v1/requests/3/deliver", {
      method: "POST",
      body: JSON.stringify({ delivery_note: "handed over" }),
    })

    await requestsApi.deliver(3)
    expect(mockedFetch).toHaveBeenLastCalledWith("/api/v1/requests/3/deliver", {
      method: "POST",
      body: JSON.stringify({}),
    })
  })
})
