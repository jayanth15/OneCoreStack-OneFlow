import { describe, expect, it } from "vitest"
import {
  buildSalesGraphUrl,
  formatSalesCurrency,
  formatSalesNumber,
  salesInventoryTypeLabel,
  salesItemKey,
} from "./sales-graph"

describe("sales graph helpers", () => {
  it("builds the sales-graph URL with optional type and item filters", () => {
    expect(buildSalesGraphUrl({ granularity: "monthly" })).toBe(
      "/api/v1/dashboard/sales-graph?granularity=monthly",
    )
    expect(
      buildSalesGraphUrl({ granularity: "daily", invType: "finished_good", itemId: 12 }),
    ).toBe(
      "/api/v1/dashboard/sales-graph?granularity=daily&inv_type=finished_good&item_id=12",
    )
  })

  it("formats labels, numbers, and currency", () => {
    expect(salesInventoryTypeLabel(null)).toBe("All inventory")
    expect(salesInventoryTypeLabel("semi_finished")).toBe("Semi-Finished")
    expect(salesItemKey("spare", 4)).toBe("spare:4")
    expect(formatSalesNumber(12)).toBe("12")
    expect(formatSalesNumber(12.5)).toBe("12.5")
    expect(formatSalesNumber(null)).toBe("—")
    expect(formatSalesCurrency(1500)).toContain("1,500")
    expect(formatSalesCurrency(null)).toBe("—")
  })
})
