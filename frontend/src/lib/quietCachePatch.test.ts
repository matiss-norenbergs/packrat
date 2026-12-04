import { QueryClient, QueryObserver } from "@tanstack/react-query"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { patchCachedQueriesQuietly } from "./quietCachePatch"

type Row = { id: number; pos: number }
const key = ["things", "query", { page: 1 }] as const
const bump = (old: Row[]) => old.map((r) => ({ ...r, pos: r.pos + 1 }))

let client: QueryClient
beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 5_000 } } })
})

const state = () => client.getQueryState(key)

describe("patchCachedQueriesQuietly", () => {
  it("writes the patch but keeps the entry's dataUpdatedAt", () => {
    client.setQueryData<Row[]>(key, [{ id: 1, pos: 0 }])
    const seededAt = state()?.dataUpdatedAt
    vi.advanceTimersByTime(3_000)
    expect(patchCachedQueriesQuietly<Row[]>(client, { queryKey: ["things"] }, bump)).toBe(1)
    expect(client.getQueryData<Row[]>(key)).toEqual([{ id: 1, pos: 1 }])
    expect(state()?.dataUpdatedAt).toBe(seededAt)
    expect(Date.now()).toBeGreaterThan(seededAt ?? Infinity)
  })

  it("keeps an invalidated entry invalidated", async () => {
    client.setQueryData<Row[]>(key, [{ id: 1, pos: 0 }])
    await client.invalidateQueries({ queryKey: key, refetchType: "none" })
    patchCachedQueriesQuietly<Row[]>(client, { queryKey: ["things"] }, bump)
    expect(client.getQueryData<Row[]>(key)).toEqual([{ id: 1, pos: 1 }])
    expect(state()?.isInvalidated).toBe(true)
  })

  it("does not mark an entry that was not invalidated", () => {
    client.setQueryData<Row[]>(key, [{ id: 1, pos: 0 }])
    const invalidate = vi.spyOn(client, "invalidateQueries")
    patchCachedQueriesQuietly<Row[]>(client, { queryKey: ["things"] }, bump)
    expect(client.getQueryData<Row[]>(key)).toEqual([{ id: 1, pos: 1 }])
    expect(state()?.isInvalidated).toBe(false)
    expect(invalidate).not.toHaveBeenCalled()
  })

  it("re-marks only the entries that were invalidated, each exactly", async () => {
    const other = ["things", "query", { page: 2 }] as const
    client.setQueryData<Row[]>(key, [{ id: 1, pos: 0 }])
    client.setQueryData<Row[]>(other, [{ id: 2, pos: 0 }])
    await client.invalidateQueries({ queryKey: key, exact: true, refetchType: "none" })
    expect(patchCachedQueriesQuietly<Row[]>(client, { queryKey: ["things"] }, bump)).toBe(2)
    expect(state()?.isInvalidated).toBe(true)
    expect(client.getQueryState(other)?.isInvalidated).toBe(false)
    expect(client.getQueryData<Row[]>(other)).toEqual([{ id: 2, pos: 1 }])
  })

  it("skips a query with no data and creates nothing for an unknown key", () => {
    const updater = vi.fn(bump)
    // A query that exists (pending, fetching) but has no data yet.
    void client.prefetchQuery({ queryKey: key, queryFn: () => new Promise<Row[]>(() => {}) })
    expect(state()?.data).toBeUndefined()
    expect(patchCachedQueriesQuietly<Row[]>(client, { queryKey: ["things"] }, updater)).toBe(0)
    expect(patchCachedQueriesQuietly<Row[]>(client, { queryKey: ["nothing"] }, updater)).toBe(0)
    expect(updater).not.toHaveBeenCalled()
    expect(state()?.status).toBe("pending")
    expect(client.getQueryCache().find({ queryKey: ["nothing"] })).toBeUndefined()
  })

  it("never starts a fetch, even for an invalidated query with an active observer", async () => {
    const queryFn = vi.fn(async (): Promise<Row[]> => [{ id: 1, pos: 100 }])
    const observer = new QueryObserver<Row[]>(client, { queryKey: key, queryFn, staleTime: Infinity })
    const unsubscribe = observer.subscribe(() => {})
    await vi.waitFor(() => expect(observer.getCurrentResult().data).toEqual([{ id: 1, pos: 100 }]))
    expect(queryFn).toHaveBeenCalledTimes(1)

    await client.invalidateQueries({ queryKey: key, refetchType: "none" })
    patchCachedQueriesQuietly<Row[]>(client, { queryKey: ["things"] }, bump)
    // Positive sentinel: the observer saw the patched data, so the write and its notifications ran.
    await vi.waitFor(() => expect(observer.getCurrentResult().data).toEqual([{ id: 1, pos: 101 }]))
    await vi.advanceTimersByTimeAsync(0)
    expect(state()?.fetchStatus).toBe("idle")
    expect(queryFn).toHaveBeenCalledTimes(1)
    unsubscribe()
  })

  it("does not cancel a fetch already in flight; its answer replaces the patch", async () => {
    client.setQueryData<Row[]>(key, [{ id: 1, pos: 0 }])
    let resolve: (rows: Row[]) => void = () => {}
    const queryFn = vi.fn(() => new Promise<Row[]>((r) => (resolve = r)))
    const inFlight = client.fetchQuery({ queryKey: key, queryFn, staleTime: 0 })
    expect(state()?.fetchStatus).toBe("fetching")

    patchCachedQueriesQuietly<Row[]>(client, { queryKey: ["things"] }, bump)
    expect(client.getQueryData<Row[]>(key)).toEqual([{ id: 1, pos: 1 }])
    expect(state()?.fetchStatus).toBe("fetching")

    resolve([{ id: 1, pos: 50 }])
    await expect(inFlight).resolves.toEqual([{ id: 1, pos: 50 }])
    expect(client.getQueryData<Row[]>(key)).toEqual([{ id: 1, pos: 50 }])
    expect(queryFn).toHaveBeenCalledTimes(1)
  })
})
