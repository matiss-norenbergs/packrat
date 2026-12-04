import type { ReactNode } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, renderHook, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { queryClient as appQueryClient } from "@/lib/queryClient"
import { trackClient } from "@/test/clients"
import type { LibraryItem, LibraryListResponse, LibraryQueryParams } from "@/types/api"
import { libraryQueryKey, useLibraryQuery, useUpdateLibraryProgress } from "./useLibrary"

// The playback autosave patches the cached library list and item while the Library page has no
// observer on them. Those writes must not make the entries look freshly fetched: a pending
// invalidation (library_changed while the video played) and the entry's age must survive, so the
// Library refetches when the user goes back to it.

const fetchLibraryQuery = vi.fn<(params: LibraryQueryParams) => Promise<LibraryListResponse>>()
const updateLibraryItemProgress = vi.fn(async () => {})
vi.mock("@/lib/api", async (orig) => ({
  ...(await orig<typeof import("@/lib/api")>()),
  fetchLibraryQuery: (params: LibraryQueryParams) => fetchLibraryQuery(params),
  updateLibraryItemProgress: () => updateLibraryItemProgress(),
}))

const params: LibraryQueryParams = { page: 1, pageSize: 50 }
const listKey = [...libraryQueryKey, "query", params]
const itemKey = [...libraryQueryKey, "item", 7]

const item = (id: number, title: string, pos = 0) =>
  ({ id, title, playbackPositionSeconds: pos, lastWatchedAt: null }) as unknown as LibraryItem
const list = (...items: LibraryItem[]): LibraryListResponse => ({ items, total: items.length }) as LibraryListResponse

let client: QueryClient
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>

async function autosave(positionSeconds: number) {
  const { result } = renderHook(() => useUpdateLibraryProgress(), { wrapper })
  await act(() => result.current.mutateAsync({ id: 7, positionSeconds }))
}

const positionIn = (data: LibraryListResponse | undefined) => data?.items.find((i) => i.id === 7)?.playbackPositionSeconds

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  fetchLibraryQuery.mockReset()
  updateLibraryItemProgress.mockClear()
  // The app's real defaults (staleTime 5 s): with staleTime 0 every mount refetches and the bug hides.
  client = trackClient(
    new QueryClient({ defaultOptions: { queries: { ...appQueryClient.getDefaultOptions().queries, retry: false } } }),
  )
})

describe("useUpdateLibraryProgress keeps cache freshness", () => {
  it("an invalidation that arrived before the autosave still makes the Library refetch on mount", async () => {
    // The Library list and the item were fetched; the user is on the item page (no list observer).
    client.setQueryData(listKey, list(item(7, "seven"), item(8, "eight")))
    client.setQueryData(itemKey, item(7, "seven"))
    // A library_changed (item 8 deleted elsewhere) marks them stale; nothing observes the list.
    await client.invalidateQueries({ queryKey: libraryQueryKey })
    expect(client.getQueryState(listKey)?.isInvalidated).toBe(true)

    await autosave(42)
    expect(updateLibraryItemProgress).toHaveBeenCalledTimes(1)
    // The patch is in both entries, which stay invalidated.
    expect(positionIn(client.getQueryData<LibraryListResponse>(listKey))).toBe(42)
    expect(client.getQueryData<LibraryItem>(itemKey)?.playbackPositionSeconds).toBe(42)
    expect(client.getQueryState(listKey)?.isInvalidated).toBe(true)
    expect(client.getQueryState(itemKey)?.isInvalidated).toBe(true)
    expect(fetchLibraryQuery).not.toHaveBeenCalled()

    // Back to the Library within staleTime of the tick: it must ask the server.
    fetchLibraryQuery.mockResolvedValue(list(item(7, "seven", 42)))
    const { result } = renderHook(() => useLibraryQuery(params), { wrapper })
    await waitFor(() => expect(fetchLibraryQuery).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(result.current.data?.items.map((i) => i.id)).toEqual([7]))
  })

  it("an entry that was not invalidated keeps its old age, so a mount after staleTime refetches", async () => {
    client.setQueryData(listKey, list(item(7, "seven"), item(8, "eight")))
    const fetchedAt = client.getQueryState(listKey)?.dataUpdatedAt
    vi.advanceTimersByTime(6_000) // past the 5 s staleTime

    await autosave(30)
    expect(positionIn(client.getQueryData<LibraryListResponse>(listKey))).toBe(30)
    expect(client.getQueryState(listKey)?.dataUpdatedAt).toBe(fetchedAt)
    expect(client.getQueryState(listKey)?.isInvalidated).toBe(false)

    fetchLibraryQuery.mockResolvedValue(list(item(7, "seven", 30)))
    const { result } = renderHook(() => useLibraryQuery(params), { wrapper })
    await waitFor(() => expect(fetchLibraryQuery).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(result.current.data?.items.map((i) => i.id)).toEqual([7]))
  })

  it("Continue Watching shows the new position when it mounts on a fresh, valid entry", async () => {
    const cw: LibraryQueryParams = { inProgress: true, sortKey: "lastWatchedAt", sortDir: "desc", page: 1, pageSize: 20, hideGhosts: true }
    const cwKey = [...libraryQueryKey, "query", cw]
    client.setQueryData(cwKey, list(item(7, "seven", 10)))
    await autosave(55)
    // Still fresh (fetched just now, not invalidated): mounting serves the patched cache, no request.
    const { result } = renderHook(() => useLibraryQuery(cw), { wrapper })
    expect(positionIn(result.current.data)).toBe(55)
    // Positive sentinel: the observer settled on its cached result without starting a fetch.
    await waitFor(() => expect(result.current.isFetching).toBe(false))
    expect(result.current.isStale).toBe(false)
    expect(fetchLibraryQuery).not.toHaveBeenCalled()
  })
})
