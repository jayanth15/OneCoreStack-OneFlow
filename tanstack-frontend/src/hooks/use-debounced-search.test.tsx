// @vitest-environment jsdom
import { act, renderHook, waitFor } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { useDebouncedSearch } from "./use-debounced-search"

describe("useDebouncedSearch", () => {
  it("debounces blank and typed queries and exposes results", async () => {
    const fetcher = vi.fn(async (q: string) => [`result:${q}`])
    const { result } = renderHook(() => useDebouncedSearch(fetcher, { debounceMs: 20 }))

    act(() => result.current.setQuery("a"))
    act(() => result.current.setQuery("ab"))

    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1), { timeout: 1000 })
    expect(fetcher).toHaveBeenCalledWith("ab")

    await waitFor(() => expect(result.current.results).toEqual(["result:ab"]), { timeout: 1000 })
    expect(result.current.busy).toBe(false)
  })

  it("reset clears query/results and cancels pending work", async () => {
    vi.useFakeTimers()
    const fetcher = vi.fn(async (q: string) => [q])
    const { result } = renderHook(() => useDebouncedSearch(fetcher, { debounceMs: 50 }))

    act(() => {
      result.current.setQuery("pending")
      result.current.setOpen(true)
      result.current.reset()
    })
    act(() => {
      vi.advanceTimersByTime(100)
    })

    expect(result.current.query).toBe("")
    expect(result.current.results).toEqual([])
    expect(result.current.open).toBe(false)
    expect(fetcher).not.toHaveBeenCalled()
    vi.useRealTimers()
  })

  it("ignores stale responses from earlier searches", async () => {
    let resolveFirst: (value: string[]) => void = () => {}
    let resolveSecond: (value: string[]) => void = () => {}
    const fetcher = vi
      .fn<(q: string) => Promise<string[]>>()
      .mockImplementationOnce(() => new Promise((resolve) => { resolveFirst = resolve }))
      .mockImplementationOnce(() => new Promise((resolve) => { resolveSecond = resolve }))

    const { result } = renderHook(() => useDebouncedSearch(fetcher, { debounceMs: 0 }))

    act(() => result.current.setQuery("first"))
    await waitFor(() => expect(fetcher).toHaveBeenCalledWith("first"), { timeout: 1000 })

    act(() => result.current.setQuery("second"))
    await waitFor(() => expect(fetcher).toHaveBeenCalledWith("second"), { timeout: 1000 })

    await act(async () => {
      resolveSecond(["second-result"])
    })
    await waitFor(() => expect(result.current.results).toEqual(["second-result"]))

    await act(async () => {
      resolveFirst(["stale-result"])
    })
    expect(result.current.results).toEqual(["second-result"])
  })
})
