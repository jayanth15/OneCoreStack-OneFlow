import { useCallback, useEffect, useRef, useState } from "react"
import { X, Plus, Minus, Info, LockKeyhole, Search } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import * as SelectUI from "@/components/ui/select"
import { SearchCombobox } from "@/components/ui/search-combobox"
import { apiFetchJson } from "@/lib/api"
import { notifyError } from "@/lib/toast"
import { isAdminOrAbove } from "@/lib/user"

// ── Types ─────────────────────────────────────────────────────────────────────

export interface DispatchAPIItem {
  id: number
  item_name: string
  inv_type: string | null
  inv_item_id: number | null
  quantity: number
  unit: string | null
}

export interface Dispatch {
  id: number
  dispatch_number: string
  party_type: string
  vendor_name: string | null
  supplier_name: string | null
  customer_name: string | null
  schedule_id: number | null
  schedule_number: string | null
  receipt_id: number | null
  receipt_number: string | null
  product_name: string
  quantity: number
  unit: string | null
  dispatch_date: string | null
  vehicle_number: string | null
  driver_name: string | null
  bill_no: string | null
  transport: string | null
  notes: string | null
  status: string
  created_by: string | null
  created_at: string | null
  items: DispatchAPIItem[]
}

export interface DispatchItemForm {
  _key: string
  inv_type: string
  inv_item_id: number | null
  item_name: string
  quantity: string
  unit: string
}

export interface DispatchFormState {
  party_type: "vendor" | "supplier"
  vendor_name: string
  supplier_name: string
  customer_name: string
  items: DispatchItemForm[]
  dispatch_date: string
  vehicle_number: string
  driver_name: string
  bill_no: string
  transport: string
  notes: string
  status: string
  receipt_id: number | null
  receipt_number: string
}

export interface CompanyInfo {
  company_name: string
  company_address: string
  company_city: string
  company_state: string
  company_country: string
  company_pincode: string
  company_phone: string
  company_email: string
  company_gstin: string
}

export interface NameOption { id: number; name: string }
export interface TransportOption { id: number; name: string }
export interface ReceiptOption {
  id: number
  receipt_number: string
  status: string
  request_sn_no?: string | null
  items?: Array<{
    item_name: string | null; item_code: string | null; item_type: string | null
    inventory_item_id: number | null; unit_id: number | null; unit_name: string | null
    quantity_delivered: number; quantity_signed_off: number | null
  }>
}
export interface DispatchHistoryEntry {
  id: number
  dispatch_id: number
  changed_by_username: string | null
  changed_at: string
  change_type: string
  old_status: string | null
  new_status: string | null
  notes: string | null
}

export interface DispatchListResponse {
  items: Dispatch[]
  total: number
}

export const HISTORY_PAGE_SIZE = 10

export const STATUS_COLORS: Record<string, string> = {
  pending:    "bg-warning/15 text-warning",
  ready:      "bg-primary/10 text-primary",
  dispatched: "bg-primary/10 text-primary",
  delivered:  "bg-success/10 text-success",
  cancelled:  "bg-destructive/10 text-destructive",
}
export const STATUSES = ["pending", "ready", "dispatched", "delivered", "cancelled"]
// Allowed transitions mirror backend DISPATCH_TRANSITIONS.
export const STATUS_TRANSITIONS: Record<string, string[]> = {
  pending: ["ready", "dispatched", "delivered", "cancelled"],
  ready: ["dispatched", "cancelled"],
  dispatched: ["delivered"],
  delivered: [],
  cancelled: [],
}

export interface StatusOption {
  value: string
  label: string
  disabled: boolean
  muted: boolean       // shown but greyed — receives a warning instead of being hidden
  reason?: string      // why it's muted (hover tooltip)
}

// Backend rule (dispatch.py): a SUPPLIER dispatch requires a linked receipt
// for dispatched/delivered ONLY when it carries NO inventory items. Item-based
// supplier dispatches (inv_type + inv_item_id set) complete like vendors.
// Blocked transitions are shown MUTED (not hidden) with a warning reason, so
// the user sees what is possible but understands why it is disabled.
export function statusOptions(
  current: string | undefined,
  d?: Dispatch,
  canCancel: boolean = isAdminOrAbove(),
): StatusOption[] {
  const cur = current || d?.status || ""
  let base = (d ? STATUS_TRANSITIONS[d.status] : STATUS_TRANSITIONS[cur]) ?? []
  // Cancelling a dispatch is an admin-only action.
  if (!canCancel) base = base.filter((s) => s !== "cancelled")
  const hasInventoryItems = (d?.items ?? []).some(
    i => !!i.inv_type && i.inv_item_id != null,
  )
  const needsReceipt =
    d?.party_type === "supplier" && !hasInventoryItems && !d.receipt_id

  const opts = base.map(s => {
      const blocked = needsReceipt && (s === "dispatched" || s === "delivered")
      return {
        value: s,
        label: s.charAt(0).toUpperCase() + s.slice(1),
        disabled: blocked,
        muted: blocked,
        reason: blocked ? "Receipt reference required to complete" : undefined,
      }
    })

  // Include the current status where it isn't already a target of itself.
  const list = opts.some(o => o.value === cur) ? opts : [
    { value: cur, label: cur.charAt(0).toUpperCase() + cur.slice(1), disabled: true, muted: false, reason: undefined },
    ...opts,
  ]
  return list
}

// Styled status dropdown. `pill` = compact badge-like (list rows);
// `full` = wide form field (edit dialog). Shows muted/disabled options with a
// lock + tooltip reason so the user sees the blocked transition and why.
export function StatusSelect({
  options, value, onChange, disabled, variant = "pill",
}: {
  options: StatusOption[]
  value: string
  onChange: (v: string) => void
  disabled?: boolean
  variant?: "pill" | "full"
}) {
  const pill = variant === "pill"
  return (
    <SelectUI.Select
      value={value}
      onValueChange={(v) => onChange(String(v))}
      disabled={disabled}
    >
      <SelectUI.SelectTrigger
        size={pill ? "sm" : "default"}
        className={pill
          ? `h-6 rounded-full px-2.5 text-xs font-medium border border-transparent ${STATUS_COLORS[value] ?? "bg-muted text-muted-foreground"} focus-visible:ring-1 focus-visible:ring-ring`
          : "w-full rounded-md border border-input bg-background px-3 py-2 text-sm"}
      >
        <span className="capitalize">{value}</span>
      </SelectUI.SelectTrigger>
      <SelectUI.SelectContent align="start" alignOffset={-4}>
        {options.map(o => (
          <SelectUI.SelectItem
            key={o.value}
            value={o.value}
            disabled={o.disabled}
            className={o.muted ? "opacity-40" : undefined}
          >
            <span className="flex items-center gap-1.5 capitalize">
              {o.muted && <LockKeyhole className="size-3 text-muted-foreground" />}
              <span className={pill ? "" : "capitalize"}>{o.label}</span>
              {o.muted && o.reason && (
                <span className="ml-1 inline-flex items-center gap-0.5 text-[10px] font-normal text-muted-foreground">
                  <Info className="size-3" /> {o.reason}
                </span>
              )}
            </span>
          </SelectUI.SelectItem>
        ))}
      </SelectUI.SelectContent>
    </SelectUI.Select>
  )
}

export const DISPATCH_INV_TYPES = [
  { value: "raw_material",  label: "Raw Material" },
  { value: "finished_good", label: "Finished Goods" },
  { value: "semi_finished", label: "Semi-Finished" },
  { value: "scrap",         label: "Scrap" },
  { value: "weeder",        label: "Weeder" },
  { value: "attachment",    label: "Attachment" },
  { value: "spare",         label: "Spares" },
  { value: "consumable",    label: "Consumable" },
]

export function inventoryTypeLabel(value: string): string {
  if (!value) return "Not specified"
  return DISPATCH_INV_TYPES.find((type) => type.value === value)?.label
    ?? value.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase())
}

export function blankDispatchItem(): DispatchItemForm {
  return {
    _key: Math.random().toString(36).slice(2),
    inv_type: "", inv_item_id: null, item_name: "", quantity: "", unit: "",
  }
}

export function BLANK_FORM(): DispatchFormState {
  return {
    party_type: "vendor",
    vendor_name: "", supplier_name: "", customer_name: "",
    items: [blankDispatchItem()],
    dispatch_date: "",
    vehicle_number: "", driver_name: "", bill_no: "", transport: "", notes: "", status: "pending",
    receipt_id: null,
    receipt_number: "",
  }
}


// ── Form ──────────────────────────────────────────────────────────────────────

export function DispatchForm({
  form, vendors, transportOptions = [], onAddTransport, saving, error, onChange, onSubmit,
  isCreate, currentStatus, dispatch, isAdmin = isAdminOrAbove(),
}: {
  form: DispatchFormState
  vendors: NameOption[]
  transportOptions?: string[]
  onAddTransport?: (name: string) => Promise<string | void>
  saving: boolean
  error: string | null
  onChange: (f: DispatchFormState | ((prev: DispatchFormState) => DispatchFormState)) => void
  onSubmit: (e: React.FormEvent) => void
  isCreate: boolean
  currentStatus?: string
  dispatch?: Dispatch
  isAdmin?: boolean
}) {
  const receiptItemsLocked = form.receipt_id !== null
  const [addingTransport, setAddingTransport] = useState(false)
  const [newTransportName, setNewTransportName] = useState("")
  const [transportError, setTransportError] = useState<string | null>(null)
  const [transportSaving, setTransportSaving] = useState(false)

  async function handleAddTransport() {
    const name = newTransportName.trim()
    if (!name) {
      setTransportError("Enter a transport name")
      return
    }
    const existing = transportOptions.find((t) => t.toLowerCase() === name.toLowerCase())
    if (existing) {
      onChange({ ...form, transport: existing })
      setAddingTransport(false)
      setNewTransportName("")
      setTransportError(null)
      return
    }
    if (!onAddTransport) {
      onChange({ ...form, transport: name })
      setAddingTransport(false)
      setNewTransportName("")
      return
    }
    setTransportSaving(true)
    setTransportError(null)
    try {
      const saved = await onAddTransport(name)
      const resolved = typeof saved === "string" && saved.trim() ? saved : name
      onChange({ ...form, transport: resolved })
      setAddingTransport(false)
      setNewTransportName("")
    } catch (err: unknown) {
      setTransportError(err instanceof Error ? err.message : "Failed to add transport")
    } finally {
      setTransportSaving(false)
    }
  }

  function updateItem(key: string, patch: Partial<DispatchItemForm>) {
    onChange({ ...form, items: form.items.map(i => i._key === key ? { ...i, ...patch } : i) })
  }

  async function applyReceipt(receiptOption: ReceiptOption) {
    try {
      const receipt = receiptOption.items
        ? receiptOption
        : await apiFetchJson<ReceiptOption>(`/api/v1/receipts/${receiptOption.id}`)
      const items: DispatchItemForm[] = (receipt.items ?? []).map(it => ({
        _key: Math.random().toString(36).slice(2),
        inv_type: it.item_type || "",
        inv_item_id: it.inventory_item_id,
        item_name: it.item_name || it.item_code || "",
        quantity: String(it.quantity_signed_off ?? it.quantity_delivered ?? ""),
        unit: it.unit_name ?? "",
      }))
      if (items.length === 0) throw new Error("Selected receipt has no items to dispatch")
      onChange(current => ({
        ...current,
        receipt_id: receipt.id,
        receipt_number: receipt.receipt_number,
        items,
      }))
    } catch (err: unknown) {
      notifyError(err instanceof Error ? err.message : "Failed to prefill from receipt")
    }
  }
  function addItem() {
    onChange({ ...form, items: [...form.items, blankDispatchItem()] })
  }
  function removeItem(key: string) {
    if (form.items.length === 1) return
    onChange({ ...form, items: form.items.filter(i => i._key !== key) })
  }

  return (
    <form onSubmit={onSubmit} className="px-4 space-y-4">
      {/* Party Type toggle */}
      <div className="space-y-1.5">
        <Label>Party Type</Label>
        <div className="flex gap-2">
          <button type="button"
            className={`flex-1 rounded-md border px-3 py-1.5 text-sm font-medium transition-colors ${
              form.party_type === "vendor"
                ? "bg-primary text-primary-foreground border-primary"
                : "bg-background text-foreground border-input hover:bg-muted"
            }`}
            onClick={() => onChange({ ...form, party_type: "vendor", supplier_name: "" })}
            disabled={saving}>
            Vendor (OEM)
          </button>
          <button type="button"
            className={`flex-1 rounded-md border px-3 py-1.5 text-sm font-medium transition-colors ${
              form.party_type === "supplier"
                ? "bg-primary text-primary-foreground border-primary"
                : "bg-background text-foreground border-input hover:bg-muted"
            }`}
            onClick={() => onChange({ ...form, party_type: "supplier", vendor_name: "" })}
            disabled={saving}>
            Dealer / Supplier
          </button>
        </div>
      </div>

      {/* Party selector */}
      {form.party_type === "vendor" ? (
        <div className="space-y-1.5">
          <Label htmlFor="d-vendor">Vendor (OEM Client)</Label>
          <select id="d-vendor" value={form.vendor_name}
            onChange={(e) => onChange({ ...form, vendor_name: e.target.value })}
            disabled={saving}
            className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring disabled:opacity-50">
            <option value="">— Select vendor —</option>
            {vendors.map(v => <option key={v.id} value={v.name}>{v.name}</option>)}
          </select>
        </div>
      ) : (
        <div className="space-y-1.5">
          <Label htmlFor="d-customer-type">Dealer / Supplier</Label>
          <select id="d-customer-type" value={form.supplier_name}
            onChange={(e) => onChange({ ...form, supplier_name: e.target.value })}
            disabled={saving}
            className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring disabled:opacity-50">
            <option value="">— Select customer type —</option>
            <option value="Dealer">Dealer</option>
            <option value="Distributors">Distributors</option>
            <option value="Walk-in customers">Walk-in customers</option>
          </select>
        </div>
      )}

      <div className="space-y-1.5">
        <Label htmlFor="d-customer-name">Customer Name</Label>
        <Input
          id="d-customer-name"
          placeholder="Enter customer name"
          value={form.customer_name}
          onChange={(e) => onChange({ ...form, customer_name: e.target.value })}
          disabled={saving}
        />
      </div>

      {/* Items list */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <Label>Items <span className="text-destructive">*</span></Label>
          <Button type="button" size="sm" variant="outline" className="h-7 text-xs gap-1"
            onClick={addItem} disabled={saving || receiptItemsLocked}>
            <Plus className="size-3" /> Add Item
          </Button>
        </div>
        {receiptItemsLocked && (
          <p className="text-xs text-muted-foreground">
            Items are filled from the selected receipt and cannot be changed in dispatch.
          </p>
        )}
        {form.items.map((item, idx) => (
          <div key={item._key} className="rounded-lg border p-3 space-y-2 bg-muted/20">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-muted-foreground">Item {idx + 1}</span>
              {form.items.length > 1 && !receiptItemsLocked && (
                <Button type="button" size="icon" variant="ghost"
                  className="size-6 text-destructive hover:text-destructive"
                  onClick={() => removeItem(item._key)} disabled={saving}>
                  <Minus className="size-3.5" />
                </Button>
              )}
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Inventory Type <span className="text-destructive">*</span></Label>
              {receiptItemsLocked ? (
                <div className="w-full rounded-md border border-input bg-muted/40 px-3 py-2 text-sm font-medium">
                  {inventoryTypeLabel(item.inv_type)}
                </div>
              ) : (
                <select value={item.inv_type}
                  onChange={(e) => updateItem(item._key, { inv_type: e.target.value, inv_item_id: null, item_name: "" })}
                  disabled={saving}
                  className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring disabled:opacity-50">
                  <option value="">— Select type —</option>
                  {DISPATCH_INV_TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
                </select>
              )}
            </div>
            {item.inv_type ? (
              <div className="space-y-1.5">
                <Label className="text-xs">Item <span className="text-destructive">*</span></Label>
                <DispatchInvCombobox
                  invType={item.inv_type}
                  value={item.item_name}
                  disabled={saving || receiptItemsLocked}
                  onSelect={(name, id) => updateItem(item._key, { item_name: name, inv_item_id: id })}
                />
              </div>
            ) : (
              <div className="space-y-1.5">
                <Label className="text-xs">Item name</Label>
                <Input placeholder="Select type above to search items" value={item.item_name}
                  onChange={(e) => updateItem(item._key, { item_name: e.target.value })} disabled={saving || receiptItemsLocked} />
              </div>
            )}
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1.5">
                <Label className="text-xs">Quantity</Label>
                <Input type="number" step="any" placeholder="0" value={item.quantity}
                  onChange={(e) => updateItem(item._key, { quantity: e.target.value })} disabled={saving || receiptItemsLocked} />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Unit</Label>
                <Input placeholder="pcs / kg" value={item.unit}
                  onChange={(e) => updateItem(item._key, { unit: e.target.value })} disabled={saving || receiptItemsLocked} />
              </div>
            </div>
          </div>
        ))}
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="d-date">Dispatch Date</Label>
        <Input id="d-date" type="date" value={form.dispatch_date}
          onChange={(e) => onChange({ ...form, dispatch_date: e.target.value })} disabled={saving} />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <Label htmlFor="d-vehicle">Vehicle No.</Label>
          <Input id="d-vehicle" placeholder="e.g. MH12AB1234" value={form.vehicle_number}
            onChange={(e) => onChange({ ...form, vehicle_number: e.target.value })} disabled={saving} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="d-driver">Driver Name</Label>
          <Input id="d-driver" placeholder="Driver name" value={form.driver_name}
            onChange={(e) => onChange({ ...form, driver_name: e.target.value })} disabled={saving} />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <Label htmlFor="d-bill-no">Bill No.</Label>
          <Input id="d-bill-no" placeholder="e.g. INV-1024" value={form.bill_no}
            onChange={(e) => onChange({ ...form, bill_no: e.target.value })} disabled={saving} />
        </div>
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor="d-transport">Transport</Label>
            {!addingTransport && (
              <button
                type="button"
                className="text-xs font-medium text-primary hover:underline disabled:opacity-50"
                onClick={() => { setAddingTransport(true); setTransportError(null) }}
                disabled={saving}
              >
                + Add new
              </button>
            )}
          </div>
          {addingTransport ? (
            <div className="flex gap-1.5">
              <Input
                autoFocus
                placeholder="Transport name"
                value={newTransportName}
                onChange={(e) => setNewTransportName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault()
                    void handleAddTransport()
                  }
                }}
                disabled={saving || transportSaving}
              />
              <Button type="button" size="sm" onClick={() => void handleAddTransport()} disabled={saving || transportSaving || !newTransportName.trim()}>
                {transportSaving ? "Adding…" : "Add"}
              </Button>
              <Button type="button" size="sm" variant="outline" onClick={() => { setAddingTransport(false); setNewTransportName(""); setTransportError(null) }} disabled={transportSaving}>
                Cancel
              </Button>
            </div>
          ) : (
            <select
              id="d-transport"
              value={form.transport}
              onChange={(e) => onChange({ ...form, transport: e.target.value })}
              disabled={saving}
              className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring disabled:opacity-50"
            >
              <option value="">— Select transport —</option>
              {transportOptions.map((name) => (
                <option key={name} value={name}>{name}</option>
              ))}
              {form.transport && !transportOptions.includes(form.transport) && (
                <option value={form.transport}>{form.transport}</option>
              )}
            </select>
          )}
          {transportError && <p className="text-xs text-destructive" role="alert">{transportError}</p>}
        </div>
      </div>
      {!isCreate && (
        <div className="space-y-1.5">
          <Label htmlFor="d-status">Status</Label>
          <div id="d-status" className="flex items-center gap-2">
            <StatusSelect
              options={dispatch ? statusOptions(currentStatus ?? dispatch.status, dispatch, isAdmin) : statusOptions(form.status, undefined, isAdmin)}
              value={form.status}
              onChange={(v) => onChange({ ...form, status: v })}
              disabled={saving}
              variant="full"
            />
          </div>
          {currentStatus && (
            <p className="text-[11px] text-muted-foreground">
              Only valid status changes from <strong>{currentStatus}</strong> are listed
              {dispatch?.party_type === "supplier" &&
                !(dispatch.items ?? []).some(i => !!i.inv_type && i.inv_item_id != null) &&
                !dispatch.receipt_id && (
                  <span className="text-amber-600"> — link a receipt to enable Dispatched/Delivered</span>
                )}
              .
            </p>
          )}
        </div>
      )}
      {/* Receipt linkage */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <Label htmlFor="d-receipt">Receipt <span className="text-xs text-muted-foreground">(required to complete)</span></Label>
          {form.receipt_id && (
            <button type="button"
              className="text-xs text-destructive hover:text-destructive/80 disabled:opacity-50 flex items-center gap-0.5"
              onClick={() => onChange({ ...form, receipt_id: null, receipt_number: "" })}
              disabled={saving}>
              <X className="size-3" /> Clear
            </button>
          )}
        </div>
        <SearchCombobox<ReceiptOption>
          value={form.receipt_number}
          placeholder="Search receipt (RCP-…)…"
          disabled={saving}
          fetcher={async (q) => {
            const search = q.trim() ? `&search=${encodeURIComponent(q.trim())}` : ""
            return apiFetchJson<ReceiptOption[]>(`/api/v1/receipts/dispatchable?limit=50${search}`)
          }}
          getItemKey={(r) => r.id}
          getItemLabel={(r) => r.receipt_number}
          onSelect={(r) => { void applyReceipt(r) }}
          emptyText="No dispatchable receipts found"
          renderItem={(r) => (
            <div className="flex min-w-0 flex-col">
              <span className="truncate font-mono text-sm font-medium">{r.receipt_number}</span>
              {r.request_sn_no && (
                <span className="truncate text-xs text-muted-foreground">{r.request_sn_no}</span>
              )}
            </div>
          )}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="d-notes">Notes</Label>
        <textarea id="d-notes" rows={2} placeholder="Remarks…" value={form.notes}
          onChange={(e) => onChange({ ...form, notes: e.target.value })} disabled={saving}
          className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring disabled:opacity-50 resize-none" />
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
    </form>
  )
}

// ── Inventory Combobox ────────────────────────────────────────────────────────

export type InvItem = { id: number; name: string; code: string }

export function DispatchInvCombobox({ invType, value, disabled, onSelect }: {
  invType: string
  value: string
  disabled: boolean
  onSelect: (name: string, id: number) => void
}) {
  const [query, setQuery] = useState(value)
  const [results, setResults] = useState<InvItem[]>([])
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const rootRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    function handler(e: PointerEvent) {
      const target = e.target as Node | null
      if (target && rootRef.current && !rootRef.current.contains(target)) {
        setOpen(false)
      }
    }
    document.addEventListener("pointerdown", handler)
    return () => document.removeEventListener("pointerdown", handler)
  }, [])

   
  useEffect(() => { setQuery(value) }, [value])
   
  useEffect(() => { setResults([]) }, [invType])

  const doSearch = useCallback((q: string) => {
    if (!invType) return
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(async () => {
      setBusy(true)
      try {
        const qs = q.trim() ? `&search=${encodeURIComponent(q)}` : ""
        let invItems: InvItem[] = []
        if (["raw_material", "finished_good", "semi_finished", "scrap"].includes(invType)) {
          const d = await apiFetchJson<{ items: { id: number; code: string; name: string }[] }>(
            `/api/v1/inventory?page_size=12&include_inactive=false&item_type=${encodeURIComponent(invType)}${qs}`
          )
          invItems = d.items.map(i => ({ id: i.id, code: i.code, name: i.name }))
        } else if (invType === "weeder") {
          const d = await apiFetchJson<{ items: { id: number; sn_no: string | null; name: string | null }[] }>(
            `/api/v1/weeders?page_size=12${qs}`
          )
          invItems = d.items.map(w => ({ id: w.id, code: w.sn_no ?? "", name: w.name ?? w.sn_no ?? "—" }))
        } else if (invType === "attachment") {
          const d = await apiFetchJson<{ items: { id: number; sn_no: string | null; description: string | null }[] }>(
            `/api/v1/attachments?page_size=12${qs}`
          )
          invItems = d.items.map(a => ({ id: a.id, code: a.sn_no ?? "", name: a.description ?? a.sn_no ?? "—" }))
        } else if (invType === "consumable") {
          const d = await apiFetchJson<{ items: { id: number; code: string | null; name: string }[] }>(
            `/api/v1/consumables?page_size=12${qs}`
          )
          invItems = d.items.map(c => ({ id: c.id, code: c.code ?? "", name: c.name }))
        } else if (invType === "spare") {
          const qParam = q.trim() ? `&q=${encodeURIComponent(q)}` : ""
          const variants = await apiFetchJson<{
            variant_id: number; item_name: string
            variant_color: string | null; serial_number: string | null; part_number: string | null
          }[]>(`/api/v1/spares/variants/search?limit=12${qParam}`)
          invItems = variants.map(v => {
            const label = [v.variant_color, v.serial_number].filter(Boolean).join(" / ")
            return { id: v.variant_id, code: v.part_number ?? "", name: label ? `${v.item_name} — ${label}` : v.item_name }
          })
        }
        setResults(invItems)
      } catch { /* ignore */ }
      finally { setBusy(false) }
    }, q.trim() ? 300 : 0)
  }, [invType])

  return (
    <div className="relative" ref={rootRef}>
      <div className="relative">
        <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 size-3.5 text-muted-foreground pointer-events-none" />
        <Input
          className="pl-8"
          placeholder="Search items…"
          title={query}
          value={query}
          disabled={disabled}
          onFocus={() => { setOpen(true); doSearch(query) }}
          onChange={e => { setQuery(e.target.value); doSearch(e.target.value); setOpen(true) }}
        />
        {busy && (
          <span className="absolute right-2.5 top-1/2 -translate-y-1/2 size-3.5 animate-spin rounded-full border-2 border-muted-foreground border-t-transparent" />
        )}
      </div>
      {open && results.length > 0 && (
        <div className="absolute z-[200] left-0 w-max min-w-full max-w-[min(40rem,85vw)] rounded-md border bg-popover shadow-lg mt-1 max-h-56 overflow-y-auto">
          {results.map(item => (
            <button key={item.id} type="button"
              title={item.name}
              className="w-full text-left px-3 py-2 text-sm hover:bg-muted flex items-start gap-2"
              onMouseDown={() => { onSelect(item.name, item.id); setQuery(item.name); setOpen(false) }}>
              <span className="flex-1 min-w-0 whitespace-normal break-words leading-snug">{item.name}</span>
              {item.code && <span className="text-xs text-muted-foreground shrink-0 mt-0.5">{item.code}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
