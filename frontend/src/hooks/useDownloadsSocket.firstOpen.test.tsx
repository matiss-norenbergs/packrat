import type { ReactNode } from "react"
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query"
import { renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { INVALIDATION_WINDOW_MS } from "@/lib/queryInvalidation"
import { collectionsQueryKey, libraryQueryKey } from "@/lib/queryKeys"
import type { WSEvent } from "@/types/ws"
import { FIRST_OPEN_SKIP_FRESHER_THAN_MS, useDownloadsSocket, WAKE_AFTER_HIDDEN_MS } from "./useDownloadsSocket"

// The first socket open of a page must not re-download the big lists that were fetched a moment
// ago; every later open (reconnect, wake) refetches regardless of age.

type Listener = () => void
class FakeSocket {
  readyState: number = WebSocket.CONNECTING
  private listeners = new Map<string, Listener[]>()
  addEventListener(type: string, fn: Listener, opts?: { once?: boolean }) {
    const wrapped = opts?.once ? () => { this.listeners.set(type, (this.listeners.get(type) ?? []).filter((l) => l !== wrapped)); fn() } : fn
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), wrapped])
  }
  fire(type: string) {
    for (const fn of this.listeners.get(type) ?? []) fn()
  }
  open() {
    this.readyState = WebSocket.OPEN
    this.fire("open")
  }
  close() {
    this.readyState = WebSocket.CLOSED
    this.fire("close")
  }
}

const sockets: FakeSocket[] = []
vi.mock("@/lib/ws", () => ({
  connectDownloadsSocket: (_onEvent: (e: WSEvent) => void) => {
    const s = new FakeSocket()
    sockets.push(s)
    return s
  },
}))
vi.mock("@/lib/authRecheck", () => ({ recheckAuthAfterSocketDrop: vi.fn() }))
vi.mock("@/lib/notify", () => ({ notifyDesktop: vi.fn(), notifyDesktopAsync: vi.fn(), notifyEvent: vi.fn(), notifyEventAsync: vi.fn() }))
vi.mock("@/lib/connection", () => ({ reportNetworkFailure: vi.fn(), reportReachable: vi.fn() }))

const calls = { list: 0, collections: 0 }
let failNextList = false
let client: QueryClient
let invalidate: ReturnType<typeof vi.spyOn>

// The page: the socket hook plus the two big queries it would refetch, both on screen.
function usePage() {
  useDownloadsSocket()
  useQuery({
    queryKey: [...libraryQueryKey, "query", {}],
    queryFn: () => {
      calls.list += 1
      if (failNextList) {
        failNextList = false
        return Promise.reject(new Error("boom"))
      }
      return Promise.resolve({ items: [] })
    },
  })
  useQuery({ queryKey: collectionsQueryKey, queryFn: () => Promise.resolve(++calls.collections) })
}

function mount() {
  return renderHook(() => usePage(), {
    wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  })
}
const settle = () => vi.advanceTimersByTimeAsync(0)
const flushWindow = () => vi.advanceTimersByTimeAsync(INVALIDATION_WINDOW_MS)
// The library key group was flushed (the positive sentinel for "nothing refetched").
const libraryFlushed = () => invalidate.mock.calls.some((c: unknown[]) => JSON.stringify((c[0] as { queryKey: unknown }).queryKey) === JSON.stringify(libraryQueryKey))

function setHidden(hidden: boolean) {
  Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden })
  document.dispatchEvent(new Event("visibilitychange"))
}

beforeEach(() => {
  vi.useFakeTimers()
  sockets.length = 0
  calls.list = 0
  calls.collections = 0
  failNextList = false
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 60_000 } } })
  invalidate = vi.spyOn(client, "invalidateQueries")
  setHidden(false)
})
afterEach(() => setHidden(false))

describe("first socket open of the page", () => {
  it("does not refetch lists that were fetched moments ago", async () => {
    mount()
    await settle()
    expect(calls).toEqual({ list: 1, collections: 1 })
    sockets[0].open()
    await flushWindow()
    expect(libraryFlushed()).toBe(true) // the refresh ran…
    await settle()
    expect(calls).toEqual({ list: 1, collections: 1 }) // …and found nothing to refetch
  })

  it("refetches data older than the threshold", async () => {
    mount()
    await settle()
    await vi.advanceTimersByTimeAsync(FIRST_OPEN_SKIP_FRESHER_THAN_MS + 1)
    sockets[0].open()
    await flushWindow()
    expect(calls).toEqual({ list: 2, collections: 2 })
  })

  it("refetches a query that failed, even if it just ran, and leaves the healthy one alone", async () => {
    failNextList = true
    mount()
    await settle()
    expect(calls).toEqual({ list: 1, collections: 1 })
    sockets[0].open()
    await flushWindow()
    expect(calls).toEqual({ list: 2, collections: 1 })
  })

  // StrictMode's mount, unmount, mount (RTL's renderHook does not double-invoke effects, so it is
  // played out by hand): two sockets exist, the first is retired before it ever opens.
  it("is not fooled by StrictMode's double mount: the first real open skips, the retired socket's open does nothing", async () => {
    mount().unmount()
    mount()
    await settle()
    const fetchedBefore = { ...calls }
    expect(sockets).toHaveLength(2)
    sockets[0].open() // the retired socket finishes connecting and is closed quietly
    await flushWindow()
    expect(invalidate).not.toHaveBeenCalled() // nothing from a retired socket
    sockets[1].open() // the live one: the first open of the page
    await flushWindow()
    expect(libraryFlushed()).toBe(true)
    await settle()
    expect(calls).toEqual(fetchedBefore)
    // And its next open is a reconnect, with just-fetched data refetched all the same.
    sockets[1].close()
    await vi.advanceTimersByTimeAsync(1000)
    expect(sockets).toHaveLength(3)
    sockets[2].open()
    await flushWindow()
    await settle()
    expect(calls.list).toBe(fetchedBefore.list + 1)
  })
})

describe("later opens refetch regardless of age", () => {
  it("a reconnect after the first open refetches data that was fetched a moment ago", async () => {
    mount()
    await settle()
    sockets[0].open() // first open: skipped
    await flushWindow()
    await settle()
    expect(calls).toEqual({ list: 1, collections: 1 })
    sockets[0].close() // the connection drops, backoff 1 s, then a new socket
    await vi.advanceTimersByTimeAsync(1000)
    expect(sockets).toHaveLength(2)
    sockets[1].open()
    await flushWindow()
    await settle()
    expect(calls).toEqual({ list: 2, collections: 2 })
  })

  it("a wake before the first open turns the replacement's open into a full refetch", async () => {
    mount()
    await settle()
    window.dispatchEvent(new Event("online")) // wake while the first socket is still connecting
    await flushWindow() // the wake's own refetch
    await settle()
    expect(calls).toEqual({ list: 2, collections: 2 })
    sockets[sockets.length - 1].open() // a reconnect now, not "the first open"
    await flushWindow()
    await settle()
    expect(calls).toEqual({ list: 3, collections: 3 })
  })

  it("after sleep/wake the refresh still happens", async () => {
    mount()
    await settle()
    sockets[0].open()
    await flushWindow()
    await settle()
    setHidden(true)
    await vi.advanceTimersByTimeAsync(WAKE_AFTER_HIDDEN_MS)
    setHidden(false)
    await flushWindow()
    await settle()
    expect(calls).toEqual({ list: 2, collections: 2 })
    sockets[sockets.length - 1].open()
    await flushWindow()
    await settle()
    expect(calls).toEqual({ list: 3, collections: 3 })
  })
})
