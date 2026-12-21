export const SALES_GRANULARITIES = [
  { value: "daily", label: "Daily" },
  { value: "monthly", label: "Monthly" },
  { value: "yearly", label: "Yearly" },
] as const

export type SalesGranularity = (typeof SALES_GRANULARITIES)[number]["value"]

export const SALES_INV_TYPES = [
  { value: "raw_material", label: "Raw Materials" },
  { value: "finished_good", label: "Finished Goods" },
  { value: "semi_finished", label: "Semi-Finished" },
  { value: "scrap", label: "Scrap" },
  { value: "spare", label: "Spares" },
  { value: "consumable", label: "Consumables" },
  { value: "attachment", label: "Attachments" },
  { value: "weeder", label: "Weeders" },
] as const

export function salesInventoryTypeLabel(value: string | null | undefined): string {
  if (!value) return "All inventory"
  return (
    SALES_INV_TYPES.find((type) => type.value === value)?.label ??
    value.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase())
  )
}

export function salesItemKey(invType: string, itemId: number): string {
  return `${invType}:${itemId}`
}

export function buildSalesGraphUrl(params: {
  granularity: SalesGranularity
  invType?: string | null
  itemId?: number | null
}): string {
  const search = new URLSearchParams({ granularity: params.granularity })
  if (params.invType) search.set("inv_type", params.invType)
  if (params.itemId != null) search.set("item_id", String(params.itemId))
  return `/api/v1/dashboard/sales-graph?${search.toString()}`
}

export function formatSalesNumber(value: number | null | undefined): string {
  if (value == null) return "—"
  return Number.isInteger(value)
    ? value.toLocaleString("en-IN")
    : value.toLocaleString("en-IN", { maximumFractionDigits: 2 })
}

export function formatSalesCurrency(value: number | null | undefined): string {
  if (value == null) return "—"
  return `₹${value.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`
}
