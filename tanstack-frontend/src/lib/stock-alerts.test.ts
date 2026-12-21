import { describe, expect, it } from "vitest"
import { auxInventoryDisplayCode, auxInventoryDisplayName } from "./stock-alerts"

describe("stock alert aux inventory display", () => {
  it("shows the attachment/weeder description as the name when present", () => {
    expect(auxInventoryDisplayName("SN-100", "Cutter blade", 7)).toBe("Cutter blade")
    expect(auxInventoryDisplayName("SN-100", "  Cutter blade  ", 7)).toBe("Cutter blade")
  })

  it("falls back to the serial number and then to the item id", () => {
    expect(auxInventoryDisplayName("SN-100", null, 7)).toBe("SN-100")
    expect(auxInventoryDisplayName("", "  ", 7)).toBe("Item #7")
  })

  it("keeps the serial code only when it differs from the displayed name", () => {
    expect(auxInventoryDisplayCode("SN-100", "Cutter blade")).toBe("SN-100")
    expect(auxInventoryDisplayCode("SN-100", "SN-100")).toBeNull()
    expect(auxInventoryDisplayCode(null, "Cutter blade")).toBeNull()
  })
})
