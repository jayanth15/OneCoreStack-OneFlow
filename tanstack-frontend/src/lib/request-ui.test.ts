import { describe, expect, it } from "vitest"
import type { RequestListItem } from "./requests"
import type { CurrentUser } from "./user"
import {
  normalizeRequestTab,
  REQUEST_STATUS_BADGES,
  REQUEST_TYPE_LABELS,
  requestDirectionForUser,
} from "./request-ui"

const user: CurrentUser = {
  id: 7,
  username: "priya",
  role: "manager",
  inventory_access: [],
  inventory_edit: [],
  request_departments: [],
  request_inventory: [],
  department_codes: ["QA"],
}

function req(overrides: Partial<RequestListItem> = {}): RequestListItem {
  return {
    id: 1,
    sn_no: "REQ-001",
    request_type: "internal_transfer",
    department: "PROD",
    quantity: 1,
    status: "pending",
    created_at: "2026-12-18T00:00:00Z",
    is_active: true,
    requested_by_username: "ramesh",
    ...overrides,
  }
}

describe("request UI helpers", () => {
  it("normalises tab query values and aliases", () => {
    expect(normalizeRequestTab(undefined)).toBe("all")
    expect(normalizeRequestTab("internal")).toBe("internal_transfer")
    expect(normalizeRequestTab("customer")).toBe("customer_dispatch")
    expect(normalizeRequestTab("inbox")).toBe("inbox")
    expect(normalizeRequestTab("unknown-tab")).toBe("all")
  })

  it("classifies incoming, outgoing, both, and unrelated requests", () => {
    expect(requestDirectionForUser(req({ target_departments: ["QA"] }), user).label).toBe("To your dept")
    expect(requestDirectionForUser(req({ from_department: "QA" }), user).label).toBe("From your dept")
    expect(
      requestDirectionForUser(req({ from_department: "QA", target_departments: ["QA"] }), user).label,
    ).toBe("In & out")
    expect(
      requestDirectionForUser(
        req({ from_department: "PROD", target_departments: ["STORE"], requested_by_username: "ramesh" }),
        user,
      ).label,
    ).toBe("Related")
    expect(
      requestDirectionForUser(
        req({ from_department: "PROD", target_departments: ["STORE"], requested_by_username: "priya" }),
        user,
      ).label,
    ).toBe("From your dept")
  })

  it("provides labels and status badge styles for every status", () => {
    expect(REQUEST_TYPE_LABELS.internal_transfer).toBe("Internal transfer")
    for (const status of [
      "pending",
      "approved",
      "in_progress",
      "awaiting_signoff",
      "received",
      "not_approved",
      "cancelled",
    ]) {
      expect(REQUEST_STATUS_BADGES[status]).toBeTruthy()
    }
  })
})
