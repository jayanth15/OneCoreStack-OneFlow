// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest"
import {
  ALL_INVENTORY_TYPES,
  canAccessInventory,
  canEditInventory,
  canRequestFromDept,
  canRequestInventory,
  clearCurrentUser,
  getCurrentUser,
  isAdmin,
  isManager,
  isSuperAdmin,
  isWorker,
  setCurrentUser,
} from "./user"

function makeUser(overrides: Partial<Parameters<typeof setCurrentUser>[0]> = {}) {
  return {
    id: 1,
    username: "tester",
    role: "worker",
    inventory_access: [],
    inventory_edit: [],
    request_departments: [],
    request_inventory: [],
    ...overrides,
  }
}

describe("user permission helpers", () => {
  beforeEach(() => {
    sessionStorage.clear()
    clearCurrentUser()
  })

  it("persists and reads the current user from sessionStorage", () => {
    const user = makeUser({ username: "alice" })
    setCurrentUser(user)
    expect(getCurrentUser()).toEqual(user)
    clearCurrentUser()
    expect(getCurrentUser()).toBeNull()
  })

  it("recognises roles and returns false with no user", () => {
    expect(isAdmin()).toBe(false)
    expect(isSuperAdmin()).toBe(false)
    expect(isManager()).toBe(false)
    expect(isWorker()).toBe(false)
    expect(canAccessInventory("raw_material")).toBe(false)
    expect(canEditInventory("raw_material")).toBe(false)

    setCurrentUser(makeUser({ role: "admin" }))
    expect(isAdmin()).toBe(true)
    expect(isSuperAdmin()).toBe(false)

    setCurrentUser(makeUser({ role: "super_admin" }))
    expect(isAdmin()).toBe(true)
    expect(isSuperAdmin()).toBe(true)

    setCurrentUser(makeUser({ role: "manager" }))
    expect(isManager()).toBe(true)
    expect(isAdmin()).toBe(false)

    setCurrentUser(makeUser({ role: "worker" }))
    expect(isWorker()).toBe(true)
  })

  it("grants all inventory access/edit to admins", () => {
    setCurrentUser(makeUser({ role: "admin", inventory_access: [], inventory_edit: [] }))
    for (const type of ALL_INVENTORY_TYPES) {
      expect(canAccessInventory(type)).toBe(true)
      expect(canEditInventory(type)).toBe(true)
      expect(canRequestInventory(type)).toBe(true)
    }
    expect(canRequestFromDept(99)).toBe(true)
  })

  it("treats empty inventory_access as all types, but empty inventory_edit as no edit", () => {
    setCurrentUser(makeUser({ role: "worker", inventory_access: [], inventory_edit: [] }))
    expect(canAccessInventory("raw_material")).toBe(true)
    expect(canAccessInventory("spare")).toBe(true)
    expect(canEditInventory("raw_material")).toBe(false)
  })

  it("honours explicit access/edit lists for non-admins", () => {
    setCurrentUser(
      makeUser({
        role: "manager",
        inventory_access: ["raw_material", "spare"],
        inventory_edit: ["raw_material"],
      }),
    )
    expect(canAccessInventory("raw_material")).toBe(true)
    expect(canAccessInventory("spare")).toBe(true)
    expect(canAccessInventory("finished_good")).toBe(false)
    expect(canEditInventory("raw_material")).toBe(true)
    expect(canEditInventory("spare")).toBe(false)
  })

  it("honours request department / inventory restrictions", () => {
    setCurrentUser(
      makeUser({
        role: "worker",
        request_departments: [2, 4],
        request_inventory: ["consumable"],
      }),
    )
    expect(canRequestFromDept(2)).toBe(true)
    expect(canRequestFromDept(3)).toBe(false)
    expect(canRequestInventory("consumable")).toBe(true)
    expect(canRequestInventory("raw_material")).toBe(false)

    setCurrentUser(makeUser({ role: "worker", request_departments: [], request_inventory: [] }))
    expect(canRequestFromDept(123)).toBe(true)
    expect(canRequestInventory("raw_material")).toBe(true)
  })
})
