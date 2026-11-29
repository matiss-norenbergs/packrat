import type { ReactNode } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { renderHook, waitFor } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { isLibraryItemNotFound, LIBRARY_LIST_GC_TIME_MS, libraryQueryKey, useLibraryItem, useLibraryItemsByIds, useLibraryQuery } from "./useLibrary"

function wrapper(client = new QueryClient()) {
  return ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

function mockFetch(items: Record<number, object>) {
  const fetchMock = vi.fn(async (url: string) => {
    const id = Number(url.split("/").pop())
    const item = items[id]
    if (!item) return new Response(JSON.stringify({ error: "library item not found" }), { status: 404 })
    return new Response(JSON.stringify(item), { status: 200 })
  })
  vi.stubGlobal("fetch", fetchMock)
  return fetchMock
}

describe("useLibraryItem", () => {

  it("fetches just the one item, not the whole library", async () => {
    const fetchMock = mockFetch({ 7: { id: 7, title: "seven" } })
    const { result } = renderHook(() => useLibraryItem(7), { wrapper: wrapper() })
    await waitFor(() => expect(result.current.data).toEqual({ id: 7, title: "seven" }))
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][0]).toBe("/api/library/7")
  })

  it("reports a missing item as not-found without retrying", async () => {
    const fetchMock = mockFetch({})
    const { result } = renderHook(() => useLibraryItem(99), { wrapper: wrapper() })
    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(isLibraryItemNotFound(result.current.error)).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})

describe("useLibraryItemsByIds", () => {

  it("keeps id order and drops ids that no longer exist", async () => {
    mockFetch({ 3: { id: 3 }, 1: { id: 1 } })
    const { result } = renderHook(() => useLibraryItemsByIds([3, 2, 1]), { wrapper: wrapper() })
    await waitFor(() => expect(result.current.isLoading).toBe(false))
    expect(result.current.items.map((i) => i.id)).toEqual([3, 1])
  })
})

describe("useLibraryItem seeded from a cached list", () => {

  const cachedList = { items: [{ id: 7, title: "cached seven", status: "completed" }], total: 1 }

  it("renders the cached copy with no loading state, then refetches", async () => {
    const client = new QueryClient()
    client.setQueryData(["library", "query", { collectionId: 1 }], cachedList)
    const fetchMock = mockFetch({ 7: { id: 7, title: "fresh seven" } })
    const { result } = renderHook(() => useLibraryItem(7), { wrapper: wrapper(client) })

    expect(result.current.isLoading).toBe(false)
    expect(result.current.data).toMatchObject({ id: 7, title: "cached seven" })
    expect(result.current.isPlaceholderData).toBe(true)

    await waitFor(() => expect(result.current.data).toMatchObject({ title: "fresh seven" }))
    expect(result.current.isPlaceholderData).toBe(false)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it("still loads normally when no cached list contains the id", async () => {
    const client = new QueryClient()
    client.setQueryData(["library", "query", { collectionId: 1 }], cachedList)
    mockFetch({ 8: { id: 8, title: "eight" } })
    const { result } = renderHook(() => useLibraryItem(8), { wrapper: wrapper(client) })

    expect(result.current.isLoading).toBe(true)
    expect(result.current.data).toBeUndefined()
    await waitFor(() => expect(result.current.data).toMatchObject({ id: 8 }))
  })

  it("ends in not-found when the background refetch 404s", async () => {
    const client = new QueryClient()
    client.setQueryData(["library", "query", { collectionId: 1 }], cachedList)
    mockFetch({})
    const { result } = renderHook(() => useLibraryItem(7), { wrapper: wrapper(client) })

    expect(result.current.data).toMatchObject({ id: 7 })
    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(isLibraryItemNotFound(result.current.error)).toBe(true)
    expect(result.current.data).toBeUndefined()
  })
})

describe("useLibraryQuery cache lifetime", () => {
  it("drops an unobserved list after LIBRARY_LIST_GC_TIME_MS, not the 5-minute default", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ items: [], total: 0 }), { status: 200 })))
    const client = new QueryClient()
    const params = { q: "x" } as never
    const view = renderHook(() => useLibraryQuery(params), { wrapper: wrapper(client) })
    await waitFor(() => expect(view.result.current.data).toBeDefined())
    const find = () => client.getQueryCache().find({ queryKey: [...libraryQueryKey, "query", params] })
    expect(find()?.options.gcTime).toBe(LIBRARY_LIST_GC_TIME_MS)
    view.unmount()
    await vi.advanceTimersByTimeAsync(LIBRARY_LIST_GC_TIME_MS - 1000)
    expect(find()).toBeDefined() // a quick trip elsewhere and back still hits the cache
    await vi.advanceTimersByTimeAsync(2000)
    expect(find()).toBeUndefined()
    expect(LIBRARY_LIST_GC_TIME_MS).toBeLessThan(5 * 60_000)
  })
})
