import { useEffect, useMemo, useRef, useState } from "react"
import { notifyError } from "@/lib/toast"
import { createFileRoute } from "@tanstack/react-router"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { PageHeader } from "@/components/layout/page-header"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog"
import { apiFetchJson } from "@/lib/api"
import { getCurrentUser, isAdminOrAbove, refreshCurrentUser } from "@/lib/user"
import { PackageCheck, Plus, Search, Pencil, Printer, Trash2, History, AlertTriangle, LockKeyhole } from "lucide-react"
import { openPrintWindow } from "@/lib/print-report"
import { DispatchForm, StatusSelect, statusOptions, STATUSES, HISTORY_PAGE_SIZE, BLANK_FORM, blankDispatchItem        } from "@/components/dispatch/dispatch-form"
import type {Dispatch, DispatchFormState, DispatchItemForm, DispatchHistoryEntry, DispatchListResponse, NameOption, CompanyInfo, TransportOption} from "@/components/dispatch/dispatch-form";

export const Route = createFileRoute("/_auth/dashboard/dispatch")({
  component: DispatchPage,
})

// ── Page ──────────────────────────────────────────────────────────────────────

function DispatchPage() {
  const navigate = Route.useNavigate()
  const queryClient = useQueryClient()

  useEffect(() => {
    async function verifyAccess() {
      const cached = getCurrentUser()
      if (!cached) { navigate({ href: "/login", replace: true }); return }
      const user = (await refreshCurrentUser()) ?? cached
      const admin = user.role === "admin" || user.role === "super_admin"
      if (!admin && !user.dispatch_access) navigate({ href: "/dashboard", replace: true })
    }
    void verifyAccess()
     
  }, [])

  const [search, setSearch] = useState("")
  const [statusFilter, setStatusFilter] = useState("")

  const [showCreate, setShowCreate] = useState(false)
  const [createForm, setCreateForm] = useState<DispatchFormState>(BLANK_FORM())
  const [createError, setCreateError] = useState<string | null>(null)

  const [editTarget, setEditTarget] = useState<Dispatch | null>(null)
  const [editForm, setEditForm] = useState<DispatchFormState>(BLANK_FORM())
  const [editError, setEditError] = useState<string | null>(null)

  const searchRef = useRef<HTMLInputElement>(null)
  const [statusUpdatingId, setStatusUpdatingId] = useState<number | null>(null)
  const [statusError, setStatusError] = useState<string | null>(null)
  const [admin] = useState(() => isAdminOrAbove())
  const [deletingId, setDeletingId] = useState<number | null>(null)
  const [historyTarget, setHistoryTarget] = useState<Dispatch | null>(null)
  const [historyPage, setHistoryPage] = useState(1)

  // ── Fetch ───────────────────────────────────────────────────────────────────

  const listUrl = useMemo(() => {
    const params = new URLSearchParams()
    if (search) params.set("search", search)
    if (statusFilter) params.set("status_filter", statusFilter)
    params.set("page_size", "100")
    return `/api/v1/dispatch?${params}`
  }, [search, statusFilter])

  const listQuery = useQuery({
    queryKey: [listUrl],
    staleTime: 0,
  })

  const companyQuery = useQuery({
    queryKey: ["/api/v1/settings/company"],
    staleTime: Infinity,
  })

  const vendorsQuery = useQuery({
    queryKey: ["/api/v1/vendors/names"],
    staleTime: Infinity,
  })

  const transportsQuery = useQuery<TransportOption[]>({
    queryKey: ["/api/v1/dispatch/transport-options"],
    staleTime: 5 * 60_000,
  })

  const historyQuery = useQuery({
    queryKey: [
      `/api/v1/dispatch/${historyTarget?.id}/history?limit=${HISTORY_PAGE_SIZE}&offset=${(historyPage - 1) * HISTORY_PAGE_SIZE}`,
    ],
    enabled: historyTarget !== null,
    staleTime: 0,
  })

  // ── Mutations ───────────────────────────────────────────────────────────────

  const createMutation = useMutation({
    mutationFn: (body: ReturnType<typeof buildPayload>) =>
      apiFetchJson("/api/v1/dispatch", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    onSuccess: () => {
      setShowCreate(false)
      setCreateForm(BLANK_FORM())
      void queryClient.invalidateQueries({ queryKey: ["/api/v1/dispatch"] })
    },
    onError: (e: unknown) => {
      setCreateError(e instanceof Error ? e.message : "Failed to create")
    },
  })

  const editMutation = useMutation({
    mutationFn: (body: ReturnType<typeof buildPayload>) =>
      apiFetchJson(`/api/v1/dispatch/${editTarget!.id}`, {
        method: "PUT",
        body: JSON.stringify(body),
      }),
    onSuccess: () => {
      setEditTarget(null)
      void queryClient.invalidateQueries({ queryKey: ["/api/v1/dispatch"] })
    },
    onError: (e: unknown) => {
      setEditError(e instanceof Error ? e.message : "Failed to update")
    },
  })

  const statusMutation = useMutation({
    mutationFn: ({ id, status }: { id: number; status: string }) =>
      apiFetchJson(`/api/v1/dispatch/${id}`, {
        method: "PUT",
        body: JSON.stringify({ status }),
      }),
    onMutate: ({ id, status }) => {
      setStatusUpdatingId(id)
      const current = queryClient.getQueryData<DispatchListResponse>([listUrl])
      if (current) {
        queryClient.setQueryData<DispatchListResponse>([listUrl], {
          ...current,
          items: current.items.map(it => it.id === id ? { ...it, status } : it),
        })
      }
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["/api/v1/dispatch"] })
    },
    onError: (e: unknown) => {
      setStatusError(e instanceof Error ? e.message : "Failed to update dispatch status")
      void queryClient.invalidateQueries({ queryKey: ["/api/v1/dispatch"] })
    },
    onSettled: () => setStatusUpdatingId(null),
  })

  const deleteMutation = useMutation({
    mutationFn: (id: number) => apiFetchJson(`/api/v1/dispatch/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      setDeletingId(null)
      void queryClient.invalidateQueries({ queryKey: ["/api/v1/dispatch"] })
    },
    onError: (e: unknown) => {
      setDeletingId(null)
      notifyError(e instanceof Error ? e.message : "Failed to delete dispatch")
    },
  })

  const addTransportMutation = useMutation({
    mutationFn: (name: string) =>
      apiFetchJson<TransportOption>("/api/v1/dispatch/transport-options", {
        method: "POST",
        body: JSON.stringify({ name }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["/api/v1/dispatch/transport-options"] })
    },
  })

  async function addTransport(name: string): Promise<string> {
    const option = await addTransportMutation.mutateAsync(name)
    return option.name
  }

  // ── Handlers ────────────────────────────────────────────────────────────────

  function buildPayload(form: DispatchFormState) {
    const vendor = vendors.find(v => v.name === form.vendor_name)
    const validItems = form.items.filter(it => it.item_name.trim())
    const first = validItems[0]
    return {
      party_type: form.party_type,
      vendor_id: form.party_type === "vendor" ? (vendor?.id ?? null) : undefined,
      vendor_name: form.party_type === "vendor" ? form.vendor_name || null : undefined,
      supplier_name: form.party_type === "supplier" ? form.supplier_name || null : undefined,
      customer_name: form.customer_name.trim() || null,
      receipt_id: form.receipt_id,
      product_name: first?.item_name ?? "",
      quantity: parseFloat(first?.quantity ?? "0") || 0,
      unit: first?.unit || null,
      dispatch_date: form.dispatch_date || null,
      vehicle_number: form.vehicle_number || null,
      driver_name: form.driver_name || null,
      bill_no: form.bill_no.trim() || null,
      transport: form.transport.trim() || null,
      notes: form.notes || null,
      status: form.status,
      items: validItems.map(it => ({
        item_name: it.item_name.trim(),
        inv_type: it.inv_type || null,
        inv_item_id: it.inv_item_id,
        quantity: parseFloat(it.quantity) || 0,
        unit: it.unit || null,
      })),
    }
  }

  function handleCreate(e: React.FormEvent) {
    e.preventDefault()
    const validItems = createForm.items.filter(it => it.item_name.trim())
    if (validItems.length === 0) { setCreateError("At least one item is required"); return }
    setCreateError(null)
    createMutation.mutate(buildPayload(createForm))
  }

  function openEdit(d: Dispatch) {
    setEditTarget(d)
    const partyType = (d.party_type as "vendor" | "supplier") ?? (d.supplier_name ? "supplier" : "vendor")
    const formItems: DispatchItemForm[] =
      d.items && d.items.length > 0
        ? d.items.map(i => ({
            _key: Math.random().toString(36).slice(2),
            inv_type: i.inv_type ?? "",
            inv_item_id: i.inv_item_id,
            item_name: i.item_name,
            quantity: String(i.quantity),
            unit: i.unit ?? "",
          }))
        : [{ ...blankDispatchItem(), item_name: d.product_name || "", quantity: String(d.quantity), unit: d.unit ?? "" }]
    setEditForm({
      party_type: partyType,
      vendor_name: d.vendor_name ?? "",
      supplier_name: d.supplier_name ?? "",
      customer_name: d.customer_name ?? "",
      items: formItems,
      dispatch_date: d.dispatch_date ?? "",
      vehicle_number: d.vehicle_number ?? "",
      driver_name: d.driver_name ?? "",
      bill_no: d.bill_no ?? "",
      transport: d.transport ?? "",
      notes: d.notes ?? "",
      status: d.status,
      receipt_id: d.receipt_id,
      receipt_number: d.receipt_number ?? "",
    })
    setEditError(null)
  }

  function handleEdit(e: React.FormEvent) {
    e.preventDefault()
    if (!editTarget) return
    const validItems = editForm.items.filter(it => it.item_name.trim())
    if (validItems.length === 0) { setEditError("At least one item is required"); return }
    setEditError(null)
    editMutation.mutate(buildPayload(editForm))
  }

  function handleStatusChange(dispatchId: number, newStatus: string) {
    setStatusError(null)
    statusMutation.mutate({ id: dispatchId, status: newStatus })
  }

  function deleteDispatch(dispatch: Dispatch) {
    if (!window.confirm(`Delete dispatch ${dispatch.dispatch_number}? This action is restricted to admins.`)) return
    setDeletingId(dispatch.id)
    deleteMutation.mutate(dispatch.id)
  }

  function openHistory(d: Dispatch, page = 1) {
    setHistoryTarget(d)
    setHistoryPage(page)
  }

  function changeHistoryPage(newPage: number) {
    if (!historyTarget) return
    setHistoryPage(newPage)
  }

  function printDispatchHistory() {
    if (!historyTarget) return
    openPrintWindow({
      title: `Dispatch History — ${historyTarget.dispatch_number}`,
      subtitle: `${historyRows.length} audit events · Page ${historyPage}`,
      companyName: companyInfo?.company_name,
      mode: "audit-history",
      columns: ["Action", "Timestamp", "User", "Status Change", "Notes"],
      rows: historyRows.map(row => ({
        "Action": row.change_type.replaceAll("_", " "),
        "Timestamp": new Date(row.changed_at).toLocaleString("en-IN"),
        "User": row.changed_by_username ?? "System",
        "Status Change": row.old_status || row.new_status ? (row.old_status ?? "—") + " → " + (row.new_status ?? "—") : "",
        "Notes": row.notes ?? "",
      })),
    })
  }

  function printDispatch(d: Dispatch) {
    const items = d.items && d.items.length > 0
      ? d.items
      : [{ item_name: d.product_name, quantity: d.quantity, unit: d.unit, inv_type: null }]
    const partyName = d.party_type === "supplier" ? d.supplier_name : d.vendor_name
    const partyLabel = d.party_type === "vendor" ? "Vendor" : "Supplier"
    const receiptRef = d.receipt_number ? `Receipt: ${d.receipt_number}` : ""
    const extraRefs = [receiptRef].filter(Boolean).join(" | ")
    openPrintWindow({
      title: `Dispatch — ${d.dispatch_number}`,
      subtitle: `${partyLabel}: ${partyName ?? "—"}`,
      companyName: companyInfo?.company_name,
      companyAddress: [companyInfo?.company_address, companyInfo?.company_city, companyInfo?.company_state].filter(Boolean).join(", "),
      mode: "audit-snapshot",
      documentLabel: "Dispatch",
      metadata: [
        { label: "Status", value: d.status.replaceAll("_", " ") },
        { label: partyLabel, value: partyName ?? "—" },
        { label: "Customer Name", value: d.customer_name ?? "—" },
        { label: "Receipt", value: d.receipt_number ?? "—" },
        { label: "Dispatch date", value: d.dispatch_date ?? "—" },
        { label: "Vehicle", value: d.vehicle_number ?? "—" },
        { label: "Driver", value: d.driver_name ?? "—" },
        { label: "Bill No.", value: d.bill_no ?? "—" },
        { label: "Transport", value: d.transport ?? "—" },
        { label: "Created by", value: d.created_by ?? "—" },
        { label: "Created at", value: d.created_at ? new Date(d.created_at).toLocaleString("en-IN") : "—" },
        { label: "Notes", value: d.notes ?? "—" },
      ],
      columns: ["#", "Item", "Type", "Qty", "Unit"],
      rows: items.map((it, i) => ({
        "#": String(i + 1),
        "Item": it.item_name ?? "",
        "Type": it.inv_type ?? "—",
        "Qty": String(it.quantity),
        "Unit": it.unit ?? "",
      })),
      extraHeader: extraRefs || undefined,
    })
  }

  // ── Derived ─────────────────────────────────────────────────────────────────

  const listData = listQuery.data as DispatchListResponse | undefined
  const loading = listQuery.isLoading || listQuery.isFetching
  const items = listData?.items ?? []
  const total = listData?.total ?? 0
  const companyInfo = (companyQuery.data as CompanyInfo | null) ?? null
  const vendors = (vendorsQuery.data as NameOption[] | undefined) ?? []
  const transportOptions = (transportsQuery.data ?? []).map(t => t.name)
  const historyRows = (historyQuery.data as DispatchHistoryEntry[] | undefined) ?? []
  const historyLoading = historyQuery.isLoading
  const historyHasMore = historyRows.length === HISTORY_PAGE_SIZE
  const createSaving = createMutation.isPending
  const editSaving = editMutation.isPending

  return (
    <>
      <PageHeader
        title="Dispatch"
        breadcrumbs={[{ label: "Dispatch" }]}
        actions={
          <>
            <div className="relative">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 size-3.5 text-muted-foreground pointer-events-none" />
              <Input ref={searchRef} className="pl-8 h-8 w-40 text-sm" placeholder="Search…"
                value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}
              className="h-8 rounded-md border border-input bg-background px-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring">
              <option value="">All statuses</option>
              {STATUSES.map(s => <option key={s} value={s}>{s.charAt(0).toUpperCase() + s.slice(1)}</option>)}
            </select>
            <Button size="sm" onClick={() => { setCreateForm(BLANK_FORM()); setCreateError(null); setShowCreate(true); }}>
              <Plus className="size-4 mr-1.5" />New Dispatch
            </Button>
          </>
        }
      />

      {/* Create Dialog */}
      <Dialog open={showCreate} onOpenChange={setShowCreate}>
        <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader><DialogTitle>New Dispatch</DialogTitle></DialogHeader>
          <DispatchForm form={createForm} vendors={vendors} transportOptions={transportOptions}
            onAddTransport={addTransport} isAdmin={admin} saving={createSaving}
            error={createError} onChange={setCreateForm} onSubmit={handleCreate} isCreate />
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setShowCreate(false)} disabled={createSaving}>Cancel</Button>
            <Button disabled={createSaving} onClick={handleCreate}>
              {createSaving ? "Creating…" : "Create Dispatch"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Edit Dialog */}
      <Dialog open={!!editTarget} onOpenChange={(o) => { if (!o) setEditTarget(null); }}>
        <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader><DialogTitle>Edit Dispatch</DialogTitle></DialogHeader>
          <DispatchForm form={editForm} vendors={vendors} transportOptions={transportOptions}
            onAddTransport={addTransport} isAdmin={admin} saving={editSaving}
            error={editError} onChange={setEditForm} onSubmit={handleEdit} isCreate={false}
            currentStatus={editTarget?.status}
            dispatch={editTarget ? {
              ...editTarget,
              party_type: editForm.party_type,
              receipt_id: editForm.receipt_id,
              items: editForm.items
                .filter(it => it.item_name.trim())
                .map((it, i) => ({
                  id: -(i + 1),
                  item_name: it.item_name.trim(),
                  inv_type: it.inv_type || null,
                  inv_item_id: it.inv_item_id,
                  quantity: parseFloat(it.quantity) || 0,
                  unit: it.unit || null,
                })),
            } : undefined} />
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setEditTarget(null)} disabled={editSaving}>Cancel</Button>
            <Button disabled={editSaving} onClick={handleEdit}>
              {editSaving ? "Saving…" : "Save Changes"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* History Dialog */}
      <Dialog open={historyTarget !== null} onOpenChange={(o) => { if (!o) setHistoryTarget(null); }}>
        <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center justify-between gap-2">
              <span>History — {historyTarget?.dispatch_number}</span>
              <Button size="sm" variant="outline" onClick={printDispatchHistory} disabled={historyRows.length === 0}>
                <Printer className="size-3.5 mr-1" />Print
              </Button>
            </DialogTitle>
          </DialogHeader>
          <div className="px-4 pb-2 space-y-2">
            {historyLoading ? (
              <Skeleton className="h-24 w-full" />
            ) : historyRows.length === 0 ? (
              <p className="py-8 text-center text-sm text-muted-foreground">No history recorded.</p>
            ) : (
              historyRows.map(row => (
                <div key={row.id} className="rounded-lg border bg-muted/40 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                      {row.change_type.replaceAll("_", " ")}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {new Date(row.changed_at).toLocaleString("en-IN")}
                    </span>
                  </div>
                  {(row.old_status || row.new_status) && (
                    <p className="mt-1 text-sm font-medium">
                      {(row.old_status ?? "—")} → {row.new_status}
                    </p>
                  )}
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    by {row.changed_by_username ?? "System"}
                    {row.notes ? ` · ${row.notes}` : ""}
                  </p>
                </div>
              ))
            )}
            {(historyPage > 1 || historyHasMore) && (
              <div className="flex items-center justify-between gap-3 pt-2">
                <Button size="sm" variant="outline" disabled={historyPage <= 1 || historyLoading}
                  onClick={() => changeHistoryPage(historyPage - 1)}>← Prev</Button>
                <span className="text-sm text-muted-foreground">Page {historyPage}</span>
                <Button size="sm" variant="outline" disabled={!historyHasMore || historyLoading}
                  onClick={() => changeHistoryPage(historyPage + 1)}>Next →</Button>
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>

      <div className="p-4 md:p-6 max-w-5xl mx-auto">
        {statusError && (
          <div className="mb-4 rounded-md border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive flex items-start gap-2">
            <AlertTriangle className="size-4 mt-0.5 shrink-0" />
            <span>{statusError}</span>
          </div>
        )}
        {!loading && (
          <p className="mb-4 text-sm text-muted-foreground">
            <strong className="text-foreground">{total}</strong> dispatch{total !== 1 ? "es" : ""}
          </p>
        )}
        {loading && (
          <div className="space-y-3">
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} className="h-20 w-full rounded-xl" />
            ))}
          </div>
        )}
        {!loading && items.length === 0 && (
          <div className="text-center py-16 text-muted-foreground">
            <PackageCheck className="size-12 mx-auto mb-3 opacity-20" />
            <p className="mb-4">No dispatches found.</p>
            <Button size="sm" onClick={() => { setCreateForm(BLANK_FORM()); setCreateError(null); setShowCreate(true); }}>
              <Plus className="size-4 mr-1.5" />Create First Dispatch
            </Button>
          </div>
        )}
        {!loading && items.length > 0 && (
          <div className="space-y-3">
            {items.map((d) => {
              const partyName = d.party_type === "supplier" ? d.supplier_name : d.vendor_name
              const partyLabel = d.party_type === "vendor" ? "Vendor" : "Supplier"
              const itemSummary =
                d.items && d.items.length > 0
                  ? d.items.length === 1
                    ? d.items[0].item_name
                    : `${d.items.length} items`
                  : d.product_name
              return (
                <div key={d.id} className="rounded-xl border bg-card p-4 flex items-start gap-4">
                  <div className="flex size-9 items-center justify-center rounded-lg bg-primary/10 text-primary shrink-0">
                    <PackageCheck className="size-4" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono font-semibold text-sm">{d.dispatch_number}</span>
                      <StatusSelect
                        options={statusOptions(d.status, d, admin)}
                        value={d.status}
                        onChange={(v) => handleStatusChange(d.id, v)}
                        disabled={statusUpdatingId === d.id}
                        variant="pill"
                      />
                      {d.party_type === "supplier" &&
                        !(d.items ?? []).some(i => !!i.inv_type && i.inv_item_id != null) &&
                        !d.receipt_id && (
                          <span
                            className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded bg-warning/10 text-amber-700 border border-warning/20"
                            title="Receipt reference required before this dispatch can be marked Dispatched or Delivered"
                          >
                            <LockKeyhole className="size-2.5" /> Receipt required
                          </span>
                        )}
                    </div>
                    <p className="text-sm font-medium mt-0.5">{itemSummary}</p>
                    <div className="flex flex-wrap gap-x-4 gap-y-0 text-xs text-muted-foreground mt-1">
                      {partyName && <span>{partyLabel}: {partyName}</span>}
                      {d.customer_name && <span>Customer: {d.customer_name}</span>}
                      {d.items && d.items.length === 1 && (
                        <span>Qty: {d.items[0].quantity}{d.items[0].unit ? ` ${d.items[0].unit}` : ""}</span>
                      )}
                      {d.items && d.items.length > 1 && (
                        <span className="line-clamp-1">
                          {d.items.map(i => `${i.quantity}${i.unit ? ` ${i.unit}` : ""} ${i.item_name}`).join(" · ")}
                        </span>
                      )}
                      {(!d.items || d.items.length === 0) && (
                        <span>Qty: {d.quantity}{d.unit ? ` ${d.unit}` : ""}</span>
                      )}
                      {d.dispatch_date && <span>Date: {d.dispatch_date}</span>}
                      {d.vehicle_number && <span>Vehicle: {d.vehicle_number}</span>}
                      {d.driver_name && <span>Driver: {d.driver_name}</span>}
                      {d.bill_no && <span>Bill No: {d.bill_no}</span>}
                      {d.transport && <span>Transport: {d.transport}</span>}
                      {d.schedule_number && <span>Schedule: {d.schedule_number}</span>}
                      {d.receipt_number && <span>Receipt: {d.receipt_number}</span>}
                    </div>
                    {d.notes && <p className="text-xs text-muted-foreground mt-1 line-clamp-1">{d.notes}</p>}
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <Button size="icon" variant="ghost" className="size-8" onClick={() => printDispatch(d)} title="Print dispatch">
                      <Printer className="size-3.5" />
                    </Button>
                    <Button size="icon" variant="ghost" className="size-8" onClick={() => openHistory(d)} title="History">
                      <History className="size-3.5" />
                    </Button>
                    <Button size="icon" variant="ghost" className="size-8" onClick={() => openEdit(d)}>
                      <Pencil className="size-3.5" />
                    </Button>
                    {admin && (
                      <Button
                        size="icon"
                        variant="ghost"
                        className="size-8 text-destructive hover:text-destructive"
                        aria-label={`Delete dispatch ${d.dispatch_number}`}
                        disabled={deletingId === d.id}
                        onClick={() => deleteDispatch(d)}
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </>
  )
}

