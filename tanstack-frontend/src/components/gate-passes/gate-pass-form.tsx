import { useCallback, useEffect, useRef, useState } from "react"
import type { FormEvent } from "react"
import { Plus, Minus } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { apiFetchJson } from "@/lib/api"

// ── Types ─────────────────────────────────────────────────────────────────────

export interface GatePassAPIItem {
  id: number;
  item_name: string;
  inv_type: string | null;
  inv_item_id: number | null;
  quantity: number;
  unit: string | null;
}

export interface GatePass {
  id: number;
  gate_pass_number: string;
  pass_type: string;
  party_type: "vendor" | "supplier";
  vendor_name: string | null;
  supplier_name: string | null;
  material: string;
  quantity: number;
  unit: string | null;
  purpose: string | null;
  vehicle_number: string | null;
  date: string | null;
  notes: string | null;
  status: string;
  created_by: string | null;
  created_at: string | null;
  items: GatePassAPIItem[];
  purchase_request_id: number | null;
  purchase_request_number: string | null;
  purchase_order_id: number | null;
  purchase_order_number: string | null;
}

export interface GatePassHistoryEntry {
  id: number;
  change_type: string;
  changed_by_username: string | null;
  changed_at: string;
  old_status: string | null;
  new_status: string | null;
  details?: string[] | string | Record<string, unknown>;
}

export interface GPItemForm {
  _key: string;
  inv_type: string;
  inv_item_id: number | null;
  item_name: string;
  quantity: string;
  unit: string;
}

export interface GPFormState {
  pass_type: "in" | "out";
  party_type: "vendor" | "supplier";
  vendor_name: string;
  supplier_name: string;
  items: GPItemForm[];
  purpose: string;
  vehicle_number: string;
  date: string;
  notes: string;
  status: string;
  purchase_request_id: number | null;
  purchase_request_number: string;
  purchase_order_id: number | null;
  purchase_order_number: string;
}

export interface CompanyInfo {
  company_name: string;
  company_address: string;
  company_city: string;
  company_state: string;
  company_country: string;
  company_pincode: string;
  company_phone: string;
  company_email: string;
  company_gstin: string;
}

export interface NameOption { id: number; name: string; }

export interface PurchaseOrderOption {
  id: number;
  po_number: string;
  supplier_name: string | null;
  vendor_name: string | null;
  party_type: string;
}

// ── Constants ─────────────────────────────────────────────────────────────────

export const STATUS_COLORS: Record<string, string> = {
  open:   "bg-success/10 text-success",
  closed: "bg-muted text-muted-foreground",
};

export const PASS_TYPE_COLORS: Record<string, string> = {
  out: "bg-warning/15 text-warning",
  in:  "bg-primary/10 text-primary",
};

export const GP_INV_TYPES = [
  { value: "finished_good", label: "Finished Goods" },
  { value: "weeder",        label: "Weeder" },
  { value: "attachment",    label: "Attachment" },
  { value: "spare",         label: "Spares" },
  { value: "consumable",    label: "Consumable" },
  { value: "raw_material",  label: "Raw Material" },
];

export function blankGPItem(): GPItemForm {
  return {
    _key: Math.random().toString(36).slice(2),
    inv_type: "", inv_item_id: null, item_name: "", quantity: "", unit: "",
  };
}

export function BLANK_FORM(): GPFormState {
  return {
    pass_type: "out",
    party_type: "vendor",
    vendor_name: "", supplier_name: "",
    items: [blankGPItem()],
    purpose: "", vehicle_number: "", date: "", notes: "", status: "open",
    purchase_request_id: null,
    purchase_request_number: "",
    purchase_order_id: null,
    purchase_order_number: "",
  };
}


// ── Form ──────────────────────────────────────────────────────────────────────

export function GPForm({
  form, vendors, suppliers, saving, error, onChange, onSubmit, isCreate,
  purchaseOrders = [],
}: {
  form: GPFormState;
  vendors: NameOption[];
  suppliers: NameOption[];
  saving: boolean;
  error: string | null;
  onChange: (f: GPFormState) => void;
  onSubmit: (e: FormEvent) => void;
  isCreate: boolean;
  purchaseOrders?: PurchaseOrderOption[];
}) {
  function updateItem(key: string, patch: Partial<GPItemForm>) {
    onChange({ ...form, items: form.items.map(i => i._key === key ? { ...i, ...patch } : i) });
  }
  function addItem() {
    onChange({ ...form, items: [...form.items, blankGPItem()] });
  }
  function removeItem(key: string) {
    if (form.items.length === 1) return;
    onChange({ ...form, items: form.items.filter(i => i._key !== key) });
  }

  return (
    <form onSubmit={onSubmit} className="px-4 space-y-4">
      {/* Pass Type */}
      <div className="space-y-1.5">
        <Label>Pass Type</Label>
        <div className="flex gap-2">
          <button type="button"
            className={`flex-1 rounded-md border px-3 py-1.5 text-sm font-medium transition-colors ${
              form.pass_type === "out"
                ? "bg-primary text-primary-foreground border-primary"
                : "bg-background text-foreground border-input hover:bg-muted"
            }`}
            onClick={() => onChange({ ...form, pass_type: "out" })} disabled={saving}>
            Outward
          </button>
          <button type="button"
            className={`flex-1 rounded-md border px-3 py-1.5 text-sm font-medium transition-colors ${
              form.pass_type === "in"
                ? "bg-primary text-primary-foreground border-primary"
                : "bg-background text-foreground border-input hover:bg-muted"
            }`}
            onClick={() => onChange({ ...form, pass_type: "in" })} disabled={saving}>
            Inward
          </button>
        </div>
      </div>

      {/* Party Type */}
      <div className="space-y-1.5">
        <Label>Party</Label>
        <div className="flex gap-2">
          <button type="button"
            className={`flex-1 rounded-md border px-3 py-1.5 text-sm font-medium transition-colors ${
              form.party_type === "vendor"
                ? "bg-primary text-primary-foreground border-primary"
                : "bg-background text-foreground border-input hover:bg-muted"
            }`}
            onClick={() => onChange({ ...form, party_type: "vendor", supplier_name: "" })}
            disabled={saving}>
            Vendor
          </button>
          <button type="button"
            className={`flex-1 rounded-md border px-3 py-1.5 text-sm font-medium transition-colors ${
              form.party_type === "supplier"
                ? "bg-primary text-primary-foreground border-primary"
                : "bg-background text-foreground border-input hover:bg-muted"
            }`}
            onClick={() => onChange({ ...form, party_type: "supplier", vendor_name: "", purchase_order_id: null, purchase_order_number: "" })}
            disabled={saving}>
            Supplier
          </button>
        </div>
      </div>

      {/* Party selector */}
      {form.party_type === "vendor" ? (
        <div className="space-y-1.5">
          <Label htmlFor="gp-vendor">Vendor</Label>
          <select id="gp-vendor" value={form.vendor_name}
            onChange={(e) => onChange({ ...form, vendor_name: e.target.value })}
            disabled={saving}
            className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring disabled:opacity-50">
            <option value="">— Select vendor —</option>
            {vendors.map(v => <option key={v.id} value={v.name}>{v.name}</option>)}
          </select>
        </div>
      ) : (
        <div className="space-y-1.5">
          <Label htmlFor="gp-supplier">Supplier</Label>
          <select id="gp-supplier" value={form.supplier_name}
            onChange={(e) => onChange({ ...form, supplier_name: e.target.value })}
            disabled={saving}
            className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring disabled:opacity-50">
            <option value="">— Select supplier —</option>
            {suppliers.map(s => <option key={s.id} value={s.name}>{s.name}</option>)}
          </select>
        </div>
      )}

      {/* Items */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <Label>Items <span className="text-destructive">*</span></Label>
          <Button type="button" size="sm" variant="outline" className="h-7 text-xs gap-1"
            onClick={addItem} disabled={saving}>
            <Plus className="size-3" /> Add Item
          </Button>
        </div>
        {form.items.map((item, idx) => (
          <div key={item._key} className="rounded-lg border p-3 space-y-2 bg-muted/20">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-muted-foreground">Item {idx + 1}</span>
              {form.items.length > 1 && (
                <Button type="button" size="icon" variant="ghost"
                  className="size-6 text-destructive hover:text-destructive"
                  onClick={() => removeItem(item._key)} disabled={saving}>
                  <Minus className="size-3.5" />
                </Button>
              )}
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Inventory Type</Label>
              <select value={item.inv_type}
                onChange={(e) => updateItem(item._key, { inv_type: e.target.value, inv_item_id: null, item_name: "" })}
                disabled={saving}
                className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring disabled:opacity-50">
                <option value="">— Select type —</option>
                {GP_INV_TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
              </select>
            </div>
            {item.inv_type ? (
              <div className="space-y-1.5">
                <Label className="text-xs">Item <span className="text-destructive">*</span></Label>
                <GPInvCombobox
                  invType={item.inv_type}
                  value={item.item_name}
                  disabled={saving}
                  onSelect={(name, id) => updateItem(item._key, { item_name: name, inv_item_id: id })}
                />
              </div>
            ) : (
              <div className="space-y-1.5">
                <Label className="text-xs">Item name <span className="text-destructive">*</span></Label>
                <Input placeholder="e.g. Steel rods, Motor part…" value={item.item_name}
                  onChange={(e) => updateItem(item._key, { item_name: e.target.value })} disabled={saving} />
              </div>
            )}
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1.5">
                <Label className="text-xs">Quantity</Label>
                <Input type="number" step="any" placeholder="0" value={item.quantity}
                  onChange={(e) => updateItem(item._key, { quantity: e.target.value })} disabled={saving} />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Unit</Label>
                <Input placeholder="pcs / kg" value={item.unit}
                  onChange={(e) => updateItem(item._key, { unit: e.target.value })} disabled={saving} />
              </div>
            </div>
          </div>
        ))}
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="gp-purpose">Purpose</Label>
        <Input id="gp-purpose" placeholder="Reason for gate pass" value={form.purpose}
          onChange={(e) => onChange({ ...form, purpose: e.target.value })} disabled={saving} />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <Label htmlFor="gp-date">Date</Label>
          <Input id="gp-date" type="date" value={form.date}
            onChange={(e) => onChange({ ...form, date: e.target.value })} disabled={saving} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="gp-vehicle">Vehicle No.</Label>
          <Input id="gp-vehicle" placeholder="e.g. MH12AB1234" value={form.vehicle_number}
            onChange={(e) => onChange({ ...form, vehicle_number: e.target.value })} disabled={saving} />
        </div>
      </div>
      {!isCreate && (
        <div className="space-y-1.5">
          <Label htmlFor="gp-status">Status</Label>
          <select id="gp-status" value={form.status}
            onChange={(e) => onChange({ ...form, status: e.target.value })}
            disabled={saving}
            className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring disabled:opacity-50">
            <option value="open">Open</option>
            <option value="closed">Closed</option>
          </select>
        </div>
      )}
      <div className="space-y-1.5">
        <Label htmlFor="gp-notes">Notes</Label>
        <textarea id="gp-notes" rows={2} placeholder="Remarks…" value={form.notes}
          onChange={(e) => onChange({ ...form, notes: e.target.value })} disabled={saving}
          className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring disabled:opacity-50 resize-none" />
      </div>
      {form.party_type === "vendor" && (
      <div className="space-y-1.5">
        <Label htmlFor="gp-po">Purchase Number <span className="text-xs text-muted-foreground">(optional)</span></Label>
        <select id="gp-po" value={form.purchase_order_id ?? ""}
          onChange={async (e) => {
            const poId = parseInt(e.target.value);
            if (!poId) {
              onChange({ ...form, purchase_order_id: null, purchase_order_number: "" });
              return;
            }
            try {
              const po = await apiFetchJson<{
                id: number; po_number: string; party_type: string;
                supplier_name: string | null; vendor_name: string | null;
                po_date: string | null; expected_delivery: string | null;
                items: { item_name: string; quantity: number; unit: string | null }[];
              }>(`/api/v1/purchase-orders/${poId}`);
              const items: GPItemForm[] = po.items.length > 0
                ? po.items.map(it => ({
                    _key: Math.random().toString(36).slice(2),
                    inv_type: "", inv_item_id: null,
                    item_name: it.item_name,
                    quantity: String(it.quantity),
                    unit: it.unit ?? "",
                  }))
                : [blankGPItem()];
              const partyType = "vendor" as const;
              onChange({
                ...form,
                party_type: partyType,
                vendor_name: po.vendor_name ?? "",
                supplier_name: po.supplier_name ?? "",
                items,
                date: po.po_date || po.expected_delivery || form.date,
                purchase_order_id: po.id,
                purchase_order_number: po.po_number,
              });
            } catch { /* ignore */ }
          }}
          disabled={saving}
          className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring disabled:opacity-50">
          <option value="">— None —</option>
          {purchaseOrders.filter(po => po.party_type === "vendor").map(po => (
            <option key={po.id} value={po.id}>
              {po.po_number}{po.supplier_name ? ` — ${po.supplier_name}` : po.vendor_name ? ` — ${po.vendor_name}` : ""}
            </option>
          ))}
        </select>
      </div>
      )}
      {error && <p className="text-sm text-destructive">{error}</p>}
    </form>
  );
}

// ── Inventory Combobox ────────────────────────────────────────────────────────

export type InvItem = { id: number; name: string; code: string };

export function GPInvCombobox({ invType, value, disabled, onSelect }: {
  invType: string;
  value: string;
  disabled: boolean;
  onSelect: (name: string, id: number) => void;
}) {
  const [query, setQuery] = useState(value);
  const [results, setResults] = useState<InvItem[]>([]);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    function handler(e: PointerEvent) {
      const target = e.target as Node | null;
      if (target && rootRef.current && !rootRef.current.contains(target)) {
        setOpen(false);
      }
    }
    document.addEventListener("pointerdown", handler);
    return () => document.removeEventListener("pointerdown", handler);
  }, []);

   
  useEffect(() => { setQuery(value); }, [value]);
   
  useEffect(() => { setResults([]); setQuery(""); }, [invType]);

  const doSearch = useCallback((q: string) => {
    if (!invType) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      setBusy(true);
      try {
        const qs = q.trim() ? `&search=${encodeURIComponent(q)}` : "";
        let invItems: InvItem[] = [];
        if (invType === "finished_good") {
          const d = await apiFetchJson<{ items: { id: number; code: string; name: string }[] }>(
            `/api/v1/inventory?page_size=12&include_inactive=false&item_type=finished_good${qs}`
          );
          invItems = d.items.map(i => ({ id: i.id, code: i.code, name: i.name }));
        } else if (invType === "raw_material") {
          const d = await apiFetchJson<{ items: { id: number; code: string; name: string }[] }>(
            `/api/v1/inventory?page_size=12&include_inactive=false&item_type=raw_material${qs}`
          );
          invItems = d.items.map(i => ({ id: i.id, code: i.code, name: i.name }));
        } else if (invType === "weeder") {
          const d = await apiFetchJson<{ items: { id: number; sn_no: string | null; name: string | null }[] }>(
            `/api/v1/weeders?page_size=12${qs}`
          );
          invItems = d.items.map(w => ({ id: w.id, code: w.sn_no ?? "", name: w.name ?? w.sn_no ?? "—" }));
        } else if (invType === "attachment") {
          const d = await apiFetchJson<{ items: { id: number; sn_no: string | null; description: string | null }[] }>(
            `/api/v1/attachments?page_size=12${qs}`
          );
          invItems = d.items.map(a => ({ id: a.id, code: a.sn_no ?? "", name: a.description ?? a.sn_no ?? "—" }));
        } else if (invType === "consumable") {
          const d = await apiFetchJson<{ items: { id: number; code: string | null; name: string }[] }>(
            `/api/v1/consumables?page_size=12${qs}`
          );
          invItems = d.items.map(c => ({ id: c.id, code: c.code ?? "", name: c.name }));
        } else if (invType === "spare") {
          const d = await apiFetchJson<{ items: { id: number; part_number: string | null; name: string }[] }>(
            `/api/v1/spares?page_size=12${qs}`
          );
          invItems = d.items.map(s => ({ id: s.id, code: s.part_number ?? "", name: s.name }));
        }
        setResults(invItems);
        setOpen(invItems.length > 0);
      } catch {
        setResults([]);
      } finally { setBusy(false); }
    }, 250);
  }, [invType]);

  return (
    <div className="relative" ref={rootRef}>
      <Input
        placeholder={`Search ${invType.replace("_", " ")}…`}
        value={query}
        disabled={disabled}
        onChange={(e) => { setQuery(e.target.value); doSearch(e.target.value); }}
        onFocus={() => { if (!query) doSearch(""); }}
        className="text-sm"
      />
      {busy && (
        <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">…</span>
      )}
      {open && results.length > 0 && (
        <div className="absolute z-50 mt-1 w-full rounded-md border bg-popover shadow-md max-h-48 overflow-y-auto">
          {results.map(item => (
            <button
              key={item.id}
              type="button"
              className="w-full text-left px-3 py-2 text-sm hover:bg-accent flex items-center gap-2"
              onMouseDown={() => { onSelect(item.name, item.id); setOpen(false); }}
            >
              {item.code && <span className="text-xs font-mono text-muted-foreground shrink-0">{item.code}</span>}
              <span className="truncate">{item.name}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
