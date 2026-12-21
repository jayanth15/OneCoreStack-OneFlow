import { useMemo, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { BarChart3, Printer } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { openPrintWindow } from "@/lib/print-report"
import {
  buildSalesGraphUrl,
  formatSalesCurrency,
  formatSalesNumber,
  SALES_GRANULARITIES,
  SALES_INV_TYPES,
  salesInventoryTypeLabel,
  salesItemKey,
} from "@/lib/sales-graph"
import type { SalesGranularity } from "@/lib/sales-graph"

interface SalesSeriesPoint {
  period: string
  label: string
  quantity: number
  value: number | null
  dispatch_count: number
}

interface SalesItemSummary {
  inv_type: string
  item_id: number
  item_name: string
  quantity: number
  value: number | null
  dispatch_count: number
}

interface SalesDetailRow {
  dispatch_id: number
  dispatch_number: string
  dispatch_date: string | null
  party_type: string
  party_name: string | null
  customer_name: string | null
  item_name: string
  inv_type: string
  inv_item_id: number
  quantity: number
  unit: string | null
  value: number | null
}

interface SalesGraphData {
  granularity: SalesGranularity
  inv_type: string | null
  item_id: number | null
  total_quantity: number
  total_value: number | null
  series: SalesSeriesPoint[]
  items: SalesItemSummary[]
  details: SalesDetailRow[]
}

export interface SalesGraphPanelProps {
  /** Fixed inventory type (when embedded on an item detail page). */
  invType?: string
  /** Fixed inventory item id (when embedded on an item detail page). */
  itemId?: number
  /** Display name for the fixed item. */
  itemName?: string
  title?: string
  description?: string
  /** Show overall / inventory type / individual item selectors. */
  showControls?: boolean
  defaultGranularity?: SalesGranularity
}

function shortPeriodLabel(label: string, granularity: SalesGranularity): string {
  if (granularity === "daily") return label.replace(/\s\d{4}$/, "")
  return label
}

export function SalesGraphPanel({
  invType,
  itemId,
  itemName,
  title = "Sales Graph",
  description = "Completed dispatches (dispatched / delivered) by inventory item.",
  showControls = false,
  defaultGranularity = "monthly",
}: SalesGraphPanelProps) {
  const [granularity, setGranularity] = useState<SalesGranularity>(defaultGranularity)
  const [typeFilter, setTypeFilter] = useState(invType ?? "")
  const [selectedItem, setSelectedItem] = useState<{ inv_type: string; item_id: number } | null>(() =>
    invType && itemId != null ? { inv_type: invType, item_id: itemId } : null,
  )

  const effectiveItem = invType && itemId != null
    ? { inv_type: invType, item_id: itemId }
    : selectedItem
  const effectiveType = invType ?? selectedItem?.inv_type ?? typeFilter
  const url = buildSalesGraphUrl({
    granularity,
    invType: effectiveType || undefined,
    itemId: effectiveItem?.item_id ?? null,
  })

  const query = useQuery<SalesGraphData>({
    queryKey: [url],
    staleTime: 30_000,
  })

  const data = query.data
  const series = data?.series ?? []
  const details = data?.details ?? []
  const items = data?.items ?? []
  const loading = query.isLoading || query.isFetching
  const error = query.error instanceof Error ? query.error.message : null

  const maxQty = useMemo(
    () => series.reduce((max, point) => Math.max(max, point.quantity), 0),
    [series],
  )
  const totalDispatches = useMemo(
    () => series.reduce((sum, point) => sum + point.dispatch_count, 0),
    [series],
  )
  const hasValue = data?.total_value != null
  const selectedItemLabel = useMemo(() => {
    if (effectiveItem) {
      const match = items.find(
        (entry) => entry.inv_type === effectiveItem.inv_type && entry.item_id === effectiveItem.item_id,
      )
      return itemName ?? match?.item_name ?? selectedItemLabelFallback(effectiveItem.inv_type, effectiveItem.item_id)
    }
    return null
  }, [effectiveItem, itemName, items])

  const scopeLabel = effectiveItem
    ? (selectedItemLabel ?? "Selected item")
    : salesInventoryTypeLabel(effectiveType || null)
  const granularityLabel =
    SALES_GRANULARITIES.find((option) => option.value === granularity)?.label ?? granularity

  function handleTypeChange(value: string) {
    setTypeFilter(value)
    setSelectedItem(null)
  }

  function handleItemChange(value: string) {
    if (!value) {
      setSelectedItem(null)
      return
    }
    const match = items.find((entry) => salesItemKey(entry.inv_type, entry.item_id) === value)
    if (match) {
      setSelectedItem({ inv_type: match.inv_type, item_id: match.item_id })
      setTypeFilter(match.inv_type)
    }
  }

  function handlePrint() {
    if (!data || details.length === 0) return
    const columns = [
      "Dispatch #",
      "Date",
      "Party",
      "Customer Name",
      "Item",
      "Type",
      "Qty",
      "Unit",
      ...(hasValue ? ["Value"] : []),
    ]
    openPrintWindow({
      title: `${title} — ${scopeLabel}`,
      subtitle: `${granularityLabel} · Generated ${new Date().toLocaleString("en-IN")}`,
      mode: "audit-snapshot",
      documentLabel: "Sales Report",
      columns,
      rows: details.map((detail) => ({
        "Dispatch #": detail.dispatch_number,
        "Date": detail.dispatch_date ?? "—",
        "Party": detail.party_name ?? "—",
        "Customer Name": detail.customer_name ?? "—",
        "Item": detail.item_name,
        "Type": salesInventoryTypeLabel(detail.inv_type),
        "Qty": formatSalesNumber(detail.quantity),
        "Unit": detail.unit ?? "—",
        ...(hasValue ? { "Value": formatSalesCurrency(detail.value) } : {}),
      })),
      metadata: [
        { label: "Scope", value: scopeLabel },
        { label: "Grouping", value: granularityLabel },
        { label: "Total Quantity", value: formatSalesNumber(data.total_quantity) },
        ...(hasValue ? [{ label: "Total Value", value: formatSalesCurrency(data.total_value) }] : []),
        { label: "Dispatch Lines", value: String(details.length) },
      ],
    })
  }

  return (
    <section className="rounded-xl border bg-card p-4 md:p-5 shadow-sm space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-2">
          <div className="flex size-8 items-center justify-center rounded-lg bg-primary/10 text-primary shrink-0">
            <BarChart3 className="size-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">{title}</h2>
            <p className="text-xs text-muted-foreground mt-0.5">{description}</p>
            <p className="text-xs font-medium text-foreground mt-1">{scopeLabel}</p>
          </div>
        </div>
        <Button
          variant="outline"
          size="sm"
          className="gap-1.5"
          onClick={handlePrint}
          disabled={loading || details.length === 0}
        >
          <Printer className="size-3.5" /> Print
        </Button>
      </div>

      {showControls && (
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1">
            <label htmlFor="sales-inv-type" className="text-xs text-muted-foreground">Inventory Type</label>
            <select
              id="sales-inv-type"
              value={typeFilter}
              onChange={(e) => handleTypeChange(e.target.value)}
              disabled={loading && !data}
              className="h-8 rounded-md border border-input bg-background px-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
            >
              <option value="">All inventory</option>
              {SALES_INV_TYPES.map((type) => (
                <option key={type.value} value={type.value}>{type.label}</option>
              ))}
            </select>
          </div>
          <div className="space-y-1 min-w-44">
            <label htmlFor="sales-inv-item" className="text-xs text-muted-foreground">Item</label>
            <select
              id="sales-inv-item"
              value={effectiveItem ? salesItemKey(effectiveItem.inv_type, effectiveItem.item_id) : ""}
              onChange={(e) => handleItemChange(e.target.value)}
              disabled={loading && !data}
              className="h-8 w-full max-w-72 rounded-md border border-input bg-background px-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
            >
              <option value="">All items (overall)</option>
              {items.map((entry) => (
                <option key={salesItemKey(entry.inv_type, entry.item_id)} value={salesItemKey(entry.inv_type, entry.item_id)}>
                  {salesInventoryTypeLabel(entry.inv_type)} · {entry.item_name}
                </option>
              ))}
            </select>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-md border p-0.5 bg-muted/30" role="group" aria-label="Sales grouping">
          {SALES_GRANULARITIES.map((option) => (
            <button
              key={option.value}
              type="button"
              onClick={() => setGranularity(option.value)}
              aria-pressed={granularity === option.value}
              className={`rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                granularity === option.value
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {option.label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-4 text-xs">
          <span className="text-muted-foreground">
            Total sold: <strong className="text-foreground text-sm tabular-nums">{formatSalesNumber(data?.total_quantity ?? 0)}</strong>
          </span>
          <span className="text-muted-foreground">
            Dispatches: <strong className="text-foreground text-sm tabular-nums">{totalDispatches}</strong>
          </span>
          {hasValue && (
            <span className="text-muted-foreground">
              Value: <strong className="text-foreground text-sm tabular-nums">{formatSalesCurrency(data?.total_value)}</strong>
            </span>
          )}
        </div>
      </div>

      {error && (
        <p role="alert" className="text-sm text-destructive">{error}</p>
      )}

      {loading && !data ? (
        <Skeleton className="h-44 w-full rounded-lg" />
      ) : !data || data.total_quantity === 0 ? (
        <div className="rounded-lg border border-dashed py-10 text-center text-sm text-muted-foreground">
          No completed sales recorded for this selection yet.
        </div>
      ) : (
        <>
          <div className="rounded-lg border bg-muted/10 p-3">
            <div className="flex items-end gap-1.5 overflow-x-auto pb-1" role="img" aria-label={`${title} bar chart`}>
              {series.map((point) => {
                const height = maxQty > 0 ? Math.max(point.quantity > 0 ? 3 : 0, (point.quantity / maxQty) * 100) : 0
                return (
                  <div
                    key={point.period}
                    className="flex min-w-[2.5rem] flex-1 flex-col items-center gap-1"
                    title={`${point.label}: ${formatSalesNumber(point.quantity)} qty · ${point.dispatch_count} dispatch${point.dispatch_count === 1 ? "" : "es"}${point.value != null ? ` · ${formatSalesCurrency(point.value)}` : ""}`}
                  >
                    <div className="flex h-36 w-full items-end justify-center">
                      <div
                        className={`relative w-full max-w-8 rounded-t transition-colors ${
                          point.quantity > 0 ? "bg-primary/80 hover:bg-primary" : "bg-muted"
                        }`}
                        style={{ height: `${height}%` }}
                      >
                        {point.quantity > 0 && (
                          <span className="absolute -top-4 left-1/2 -translate-x-1/2 whitespace-nowrap text-[10px] font-medium tabular-nums text-muted-foreground">
                            {formatSalesNumber(point.quantity)}
                          </span>
                        )}
                      </div>
                    </div>
                    <span className="max-w-[4.75rem] truncate text-[10px] text-muted-foreground" title={point.label}>
                      {shortPeriodLabel(point.label, granularity)}
                    </span>
                  </div>
                )
              })}
            </div>
          </div>

          {!effectiveItem && items.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Item Breakdown</h3>
              <div className="max-h-56 overflow-auto rounded-lg border">
                <table className="w-full text-sm">
                  <thead className="sticky top-0 bg-muted/60">
                    <tr className="border-b text-xs text-muted-foreground">
                      <th className="px-3 py-2 text-left font-medium">Type</th>
                      <th className="px-3 py-2 text-left font-medium">Item</th>
                      <th className="px-3 py-2 text-right font-medium">Dispatches</th>
                      <th className="px-3 py-2 text-right font-medium">Qty Sold</th>
                      {hasValue && <th className="px-3 py-2 text-right font-medium">Value</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {items.map((entry) => {
                      const key = salesItemKey(entry.inv_type, entry.item_id)
                      const selectable = showControls && !invType
                      return (
                        <tr
                          key={key}
                          className={selectable ? "cursor-pointer hover:bg-muted/40" : undefined}
                          onClick={selectable ? () => handleItemChange(key) : undefined}
                        >
                          <td className="px-3 py-2 text-xs text-muted-foreground">{salesInventoryTypeLabel(entry.inv_type)}</td>
                          <td className="px-3 py-2 font-medium">{entry.item_name}</td>
                          <td className="px-3 py-2 text-right tabular-nums">{entry.dispatch_count}</td>
                          <td className="px-3 py-2 text-right tabular-nums">{formatSalesNumber(entry.quantity)}</td>
                          {hasValue && (
                            <td className="px-3 py-2 text-right tabular-nums">{formatSalesCurrency(entry.value)}</td>
                          )}
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {details.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Sales Details</h3>
              <div className="max-h-72 overflow-auto rounded-lg border">
                <table className="w-full text-sm">
                  <thead className="sticky top-0 bg-muted/60">
                    <tr className="border-b text-xs text-muted-foreground">
                      <th className="px-3 py-2 text-left font-medium">Dispatch #</th>
                      <th className="px-3 py-2 text-left font-medium">Date</th>
                      <th className="px-3 py-2 text-left font-medium">Party</th>
                      <th className="px-3 py-2 text-left font-medium">Customer</th>
                      <th className="px-3 py-2 text-left font-medium">Item</th>
                      <th className="px-3 py-2 text-right font-medium">Qty</th>
                      {hasValue && <th className="px-3 py-2 text-right font-medium">Value</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {details.map((detail, index) => (
                      <tr key={`${detail.dispatch_id}-${detail.inv_type}-${detail.inv_item_id}-${index}`} className="hover:bg-muted/30">
                        <td className="px-3 py-2 font-mono text-xs">{detail.dispatch_number}</td>
                        <td className="px-3 py-2 whitespace-nowrap text-xs">{detail.dispatch_date ?? "—"}</td>
                        <td className="px-3 py-2 text-xs">
                          <span className="font-medium">{detail.party_name ?? "—"}</span>
                          <span className="block text-[10px] capitalize text-muted-foreground">{detail.party_type}</span>
                        </td>
                        <td className="px-3 py-2 text-xs">{detail.customer_name ?? "—"}</td>
                        <td className="px-3 py-2 text-xs">
                          <span className="font-medium">{detail.item_name}</span>
                          <span className="block text-[10px] text-muted-foreground">
                            {salesInventoryTypeLabel(detail.inv_type)}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap">
                          {formatSalesNumber(detail.quantity)}{detail.unit ? ` ${detail.unit}` : ""}
                        </td>
                        {hasValue && (
                          <td className="px-3 py-2 text-right tabular-nums">{formatSalesCurrency(detail.value)}</td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  )
}

function selectedItemLabelFallback(invType: string, itemId: number): string {
  return `${salesInventoryTypeLabel(invType)} #${itemId}`
}
