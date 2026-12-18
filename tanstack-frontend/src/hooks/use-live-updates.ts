import { useEffect } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { apiFetchJson } from "@/lib/api"

/**
 * Shared live counters for the layout shell.
 *
 * Every consumer (desktop sidebar, mobile bottom nav, notification bell) uses
 * the same TanStack Query keys, so concurrent mounts dedupe to a single HTTP
 * request instead of polling separately. `refetchIntervalInBackground: false`
 * keeps hidden tabs from polling.
 */

export const INBOX_COUNT_URL = "/api/v1/requests/inbox-count"
export const UNREAD_COUNT_URL = "/api/v1/notifications/unread-count"
export const NOTIFICATIONS_URL = "/api/v1/notifications"
export const LIVE_REFETCH_INTERVAL_MS = 30_000

export function useInboxCount() {
  return useQuery<{ count: number }>({
    queryKey: [INBOX_COUNT_URL],
    queryFn: () => apiFetchJson<{ count: number }>(INBOX_COUNT_URL),
    refetchInterval: LIVE_REFETCH_INTERVAL_MS,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
  })
}

export function useUnreadNotificationCount() {
  return useQuery<{ count: number }>({
    queryKey: [UNREAD_COUNT_URL],
    queryFn: () => apiFetchJson<{ count: number }>(UNREAD_COUNT_URL),
    refetchInterval: LIVE_REFETCH_INTERVAL_MS,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
  })
}

/**
 * Mount once in the authenticated layout: refreshes shared counters and the
 * notification list on app events, window focus, and tab visibility changes.
 */
export function useLiveQueryRefresh() {
  const queryClient = useQueryClient()

  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === "hidden") return
      void queryClient.invalidateQueries({ queryKey: [NOTIFICATIONS_URL] })
      const inboxPrefix = INBOX_COUNT_URL
      void queryClient.invalidateQueries({ queryKey: [inboxPrefix], exact: true })
    }
    const onVisibility = () => {
      if (document.visibilityState === "visible") refresh()
    }

    window.addEventListener("notifications-updated", refresh)
    window.addEventListener("focus", refresh)
    document.addEventListener("visibilitychange", onVisibility)
    return () => {
      window.removeEventListener("notifications-updated", refresh)
      window.removeEventListener("focus", refresh)
      document.removeEventListener("visibilitychange", onVisibility)
    }
  }, [queryClient])
}
