import type { ReactNode } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, renderHook, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { trackClient } from "@/test/clients"
import { settleQueries } from "@/test/settle"
import type { Download } from "@/types/api"
import { downloadsQueryKey, useDownloads } from "./useDownloads"
import { useBulkRetryHistoryItems } from "./useHistory"
import { useBulkRedownloadLibraryItems, useRedownloadLibraryItem, useRedownloadLibraryItemFromUrl } from "./useLibrary"
import { useBulkAddSubscriptionEntries } from "./useSubscriptions"

// The real hooks against a fake server (a stubbed fetch): a Library-side mutation that queues a download refreshes the
// cached, unobserved Downloads list in the background, so the Downloads page already has the new row when it mounts.

const toast = vi.hoisted(() => ({ success: vi.fn(), warning: vi.fn(), error: vi.fn(), info: vi.fn() }))
vi.mock("sonner", () => ({ toast }))

const download = (id: number): Download =>
  ({ id, url: `https://example.test/${id}.mp4`, status: "queued", title: `video ${id}`, percent: 0 }) as Download

type Reply = { status: number; body?: unknown }

// Every request the fake server got, and the list it serves. `holdDownloads` makes the next GET /downloads wait
// until the test releases it.
function fakeServer() {
  const server = {
    list: [download(1)] as Download[],
    calls: [] as { method: string; path: string }[],
    failDownloads: false,
    held: null as null | (() => void),
    holdDownloads: false,
  }
  const reply = async (path: string, method: string): Promise<Reply> => {
    if (path === "/api/downloads" && method === "GET") {
      if (server.holdDownloads) {
        server.holdDownloads = false
        await new Promise<void>((resolve) => (server.held = resolve))
      }
      return server.failDownloads ? { status: 500, body: { error: "boom" } } : { status: 200, body: [...server.list] }
    }
    // Every mutation below queues one download on the server.
    server.list = [download(server.list.length + 1), ...server.list]
    if (path === "/api/library/7/redownload" || path === "/api/library/7/redownload/from-url") return { status: 202, body: { id: server.list[0]!.id } }
    if (path === "/api/library/bulk-redownload") return { status: 200, body: { queued: 1, skipped: 0, skippedDownloading: 0 } }
    return { status: 200, body: { results: [{ id: 1, ok: true }], succeeded: 1, failed: 0 } } // subscription add / history retry
  }
  const fn = vi.fn(async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? "GET"
    const path = new URL(url, "http://x").pathname
    server.calls.push({ method, path })
    const r = await reply(path, method)
    return {
      ok: r.status >= 200 && r.status < 300,
      status: r.status,
      statusText: String(r.status),
      headers: { get: () => null },
      json: async () => r.body ?? {},
    }
  })
  vi.stubGlobal("fetch", fn)
  return { server, downloadGets: () => server.calls.filter((c) => c.method === "GET" && c.path === "/api/downloads").length }
}

function setup() {
  const client = trackClient(new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } }))
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  return { client, wrapper }
}

// The Downloads page was visited once: the list is cached, and nothing observes it now.
async function visitDownloadsPage(wrapper: (p: { children: ReactNode }) => ReactNode) {
  const page = renderHook(() => useDownloads(), { wrapper })
  await waitFor(() => expect(page.result.current.data).toHaveLength(1))
  page.unmount()
}

const ids = (list: Download[] | undefined) => list?.map((d) => d.id)

beforeEach(() => vi.clearAllMocks())

// One table drives five hooks with different variable types.
type MutationHook = () => { mutate: (variables: never) => void; isSuccess: boolean }
const mutations: [string, MutationHook, unknown][] = [
  ["Redownload / Download now", () => useRedownloadLibraryItem(), 7],
  ["Redownload from a different URL", () => useRedownloadLibraryItemFromUrl(), { id: 7, url: "https://example.test/other.mp4", overwriteFields: [] }],
  ["bulk Download file(s)", () => useBulkRedownloadLibraryItems(), { itemIds: [7] }],
  ["a subscription's Queue download", () => useBulkAddSubscriptionEntries(), { subscriptionId: 3, sourceIds: ["a"], mode: "download" }],
  ["a History retry", () => useBulkRetryHistoryItems(), [1]],
]

describe("Downloads list refreshed in the background after a download is queued elsewhere", () => {
  it.each(mutations)("%s: the cached list is refetched, and the page's first render already has the new row", async (_, hook, variables) => {
    const { server, downloadGets } = fakeServer()
    const { client, wrapper } = setup()
    await visitDownloadsPage(wrapper)
    expect(downloadGets()).toBe(1)

    const m = renderHook(hook, { wrapper })
    await act(async () => (m.result.current.mutate as (v: unknown) => void)(variables))
    await waitFor(() => expect(m.result.current.isSuccess).toBe(true))
    // Positive sentinel: the background refetch reached the server and filled the cache.
    await waitFor(() => expect(downloadGets()).toBe(2))
    await waitFor(() => expect(ids(client.getQueryData<Download[]>(downloadsQueryKey))).toEqual([2, 1]))

    // The page mounts again: its own fetch is held, and its first render shows the new row anyway.
    server.holdDownloads = true
    const page = renderHook(() => useDownloads(), { wrapper })
    expect(ids(page.result.current.data)).toEqual([2, 1])
    await waitFor(() => expect(downloadGets()).toBe(3)) // the mount still asks the server (refetchOnMount: "always")
    await act(async () => server.held?.())
    await settleQueries(client)
  })

  it("makes no downloads request when the list was never loaded", async () => {
    const { downloadGets, server } = fakeServer()
    const { client, wrapper } = setup()
    const m = renderHook(() => useRedownloadLibraryItem(), { wrapper })
    await act(async () => m.result.current.mutate(7))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Redownload queued")) // sentinel: the mutation finished
    await settleQueries(client)
    expect(server.calls.map((c) => c.path)).toEqual(["/api/library/7/redownload"])
    expect(downloadGets()).toBe(0)
    expect(client.getQueryData(downloadsQueryKey)).toBeUndefined()
  })

  it("only a subscription's Queue download refreshes it, not Add as ghost", async () => {
    const { downloadGets } = fakeServer()
    const { client, wrapper } = setup()
    await visitDownloadsPage(wrapper)
    const m = renderHook(() => useBulkAddSubscriptionEntries(), { wrapper })
    await act(async () => m.result.current.mutate({ subscriptionId: 3, sourceIds: ["a"], mode: "ghost" }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Added 1 item")) // sentinel: the mutation finished
    await settleQueries(client)
    expect(downloadGets()).toBe(1)
  })

  it("a failing background refresh changes nothing about the mutation: success, its toast, no error toast", async () => {
    const { server, downloadGets } = fakeServer()
    const { client, wrapper } = setup()
    await visitDownloadsPage(wrapper)
    server.failDownloads = true
    const m = renderHook(() => useRedownloadLibraryItem(), { wrapper })
    await act(async () => m.result.current.mutate(7))
    await waitFor(() => expect(downloadGets()).toBe(2)) // sentinel: the background refresh ran (and failed)
    await settleQueries(client)
    expect(m.result.current.isSuccess).toBe(true)
    expect(toast.success).toHaveBeenCalledWith("Redownload queued")
    expect(toast.error).not.toHaveBeenCalled()
    expect(ids(client.getQueryData<Download[]>(downloadsQueryKey))).toEqual([1]) // the cached list is kept
  })
})
