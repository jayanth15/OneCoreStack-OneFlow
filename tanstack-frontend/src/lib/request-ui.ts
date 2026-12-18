import type { RequestListItem } from "./requests"
import type { CurrentUser } from "./user"
import type { TypeTabsValue } from "@/components/requests/type-tabs"

export const REQUEST_STATUS_BADGES: Record<string, string> = {
  pending: "bg-muted text-slate-700",
  approved: "bg-primary/10 text-primary",
  in_progress: "bg-warning/15 text-warning",
  awaiting_signoff: "bg-purple-100 text-purple-700",
  received: "bg-success/10 text-success",
  not_approved: "bg-destructive/10 text-destructive",
  cancelled: "bg-muted text-muted-foreground",
}

export const REQUEST_TYPE_LABELS: Record<string, string> = {
  internal_transfer: "Internal transfer",
  vendor_purchase: "Purchase request",
  customer_dispatch: "Customer dispatch",
}

export const VALID_REQUEST_TABS: TypeTabsValue[] = [
  "all",
  "inbox",
  "internal_transfer",
  "vendor_purchase",
  "customer_dispatch",
]

export const REQUEST_TAB_ALIASES: Record<string, TypeTabsValue> = {
  internal: "internal_transfer",
  customer: "customer_dispatch",
}

export function normalizeRequestTab(raw: string | undefined): TypeTabsValue {
  if (!raw) return "all"
  const aliased = REQUEST_TAB_ALIASES[raw]
  if (aliased) return aliased
  return VALID_REQUEST_TABS.includes(raw as TypeTabsValue) ? (raw as TypeTabsValue) : "all"
}

export function requestDirectionForUser(request: RequestListItem, user: CurrentUser) {
  const userDeptCodes = new Set(user.department_codes ?? [])
  const targetDepartments = request.target_departments?.length
    ? request.target_departments
    : [request.department].filter((code): code is string => Boolean(code))
  const isIncoming = targetDepartments.some((code) => userDeptCodes.has(code))
  const isOutgoing = Boolean(
    (request.from_department && userDeptCodes.has(request.from_department))
    || request.requested_by_username === user.username,
  )

  if (isIncoming && isOutgoing) {
    return { label: "In & out", className: "border-amber-200 bg-amber-50 text-amber-700" }
  }
  if (isIncoming) {
    return { label: "To your dept", className: "border-emerald-200 bg-emerald-50 text-emerald-700" }
  }
  if (isOutgoing) {
    return { label: "From your dept", className: "border-sky-200 bg-sky-50 text-sky-700" }
  }
  return { label: "Related", className: "border-border bg-muted text-muted-foreground" }
}
