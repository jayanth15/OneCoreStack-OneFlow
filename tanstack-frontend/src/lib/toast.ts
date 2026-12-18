export const TOAST_EVENT = "oneflow:notify-error"

/** Dispatch a non-blocking error toast (rendered by `AppToaster`). */
export function notifyError(message: string): void {
  if (typeof window === "undefined") return
  window.dispatchEvent(new CustomEvent<string>(TOAST_EVENT, { detail: String(message || "Something went wrong") }))
}
