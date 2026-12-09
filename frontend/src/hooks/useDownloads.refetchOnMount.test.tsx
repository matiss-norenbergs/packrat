import type { ReactNode } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, render, renderHook, screen, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { INVALIDATION_WINDOW_MS } from "@/lib/queryInvalidation"
import { queryClient as appQueryClient } from "@/lib/queryClient"
import { settleQueries } from "@/test/settle"
import { trackClient } from "@/test/clients"
import type { Download, ThumbnailEnhancementEligibleItem } from "@/types/api"
import type { WSEvent } from "@/types/ws"
import { downloadsQueryKey, useDownloads } from "./useDownloads"
import { useDownloadsSocket } from "./useDownloadsSocket"
import { thumbnailEnhancementEligibleQueryKey, useThumbnailEnhancementEligible } from "./useThumbnailEnhancement"

// The real socket hook with a mock WebSocket: `progress` / `enhance_progress` events patch the cache
// with setQueryData while no page observes it. Those writes clear an invalidation and refresh the
// cache's age, so a page mounting right after must still ask the server.

let emit: (e: WSEvent) => void = () => {}
let openSocket: () => void = () => {}
vi.mock("@/lib/ws", () => ({
  connectDownloadsSocket: (onEvent: (e: WSEvent) => void) => {
    emit = onEvent
    return {
      readyState: 1,
      addEventListener: (type: string, fn: () => void) => {
        if (type === "open") openSocket = fn
      },
      close: () => {},
    }
  },
}))
vi.mock("@/lib/notify", () => ({
  notifyDesktop: vi.fn(),
  notifyDesktopAsync: vi.fn(),
  notifyEvent: vi.fn(),
  notifyEventAsync: vi.fn(),
}))
vi.mock("@/lib/connection", () => ({ reportNetworkFailure: vi.fn(), reportReachable: vi.fn() }))

const fetchDownloads = vi.fn<() => Promise<Download[]>>()
const listEligible = vi.fn<() => Promise<ThumbnailEnhancementEligibleItem[]>>()
vi.mock("@/lib/api", async (orig) => ({
  ...(await orig<typeof import("@/lib/api")>()),
  fetchDownloads: () => fetchDownloads(),
  listThumbnailEnhancementEligible: () => listEligible(),
}))

const download = (id: number, status: Download["status"], percent: number): Download => ({
  id,
  url: `https://example.test/${id}.mp4`,
  collectionId: null,
  collectionName: null,
  folder: "",
  filename: `${id}.mp4`,
  downloadType: "video",
  quality: "best",
  audioFormat: null,
  status,
  title: `video ${id}`,
  uploader: null,
  duration: null,
  thumbnail: null,
  errorMessage: null,
  createdAt: "2026-12-04T10:00:00Z",
  updatedAt: "2026-12-04T10:00:00Z",
  completedAt: null,
  percent,
  speedBytesPerSec: 0,
  etaSeconds: 0,
  downloadedBytes: 0,
  totalBytes: 0,
  blurred: false,
})

const progress = (downloadId: number, percent: number): WSEvent => ({
  type: "progress",
  payload: { downloadId, status: "downloading", percent, speedBytesPerSec: 16_000, etaSeconds: 30, downloadedBytes: 1, totalBytes: 2 },
})

let client: QueryClient
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>

// The Downloads page's view of the list, small enough to assert on: one line per row.
function Rows() {
  const { data } = useDownloads()
  return (
    <ul>
      {data?.map((d) => (
        <li key={d.id}>{`${d.id}:${d.status}:${d.percent}`}</li>
      ))}
    </ul>
  )
}

// The app-wide socket, already open, with its open-time refresh flushed (the app shell keeps it mounted).
async function openAppSocket() {
  renderHook(() => useDownloadsSocket(), { wrapper })
  act(() => openSocket())
  await act(() => vi.advanceTimersByTimeAsync(INVALIDATION_WINDOW_MS))
}

const downloadsState = () => client.getQueryState(downloadsQueryKey)

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  fetchDownloads.mockReset()
  listEligible.mockReset()
  // The app's real query defaults (staleTime 5 s): with staleTime 0 every mount would refetch anyway
  // and the bug could not show.
  client = trackClient(
    new QueryClient({ defaultOptions: { queries: { ...appQueryClient.getDefaultOptions().queries, retry: false } } }),
  )
})

describe("useDownloads refetches on mount after live socket patches", () => {
  it("fetches on mount and shows a download that started while the page was closed", async () => {
    await openAppSocket()
    // The Downloads page was visited before: its list is cached, with no observer now.
    client.setQueryData<Download[]>(downloadsQueryKey, [download(1, "downloading", 10)])
    // A Library redownload's mutation invalidates the list.
    await client.invalidateQueries({ queryKey: downloadsQueryKey })
    expect(downloadsState()?.isInvalidated).toBe(true)
    // Progress ticks for the running download and the new one. The patch only maps existing rows,
    // so B is not added, but the write still clears the invalidation and refreshes the age.
    act(() => {
      emit(progress(1, 20))
      emit(progress(2, 5))
    })
    expect(downloadsState()?.isInvalidated).toBe(false)
    expect(client.getQueryData<Download[]>(downloadsQueryKey)?.map((d) => d.id)).toEqual([1])
    expect(fetchDownloads).not.toHaveBeenCalled()

    fetchDownloads.mockResolvedValue([download(1, "downloading", 21), download(2, "downloading", 6)])
    render(<Rows />, { wrapper })

    await waitFor(() => expect(fetchDownloads).toHaveBeenCalledTimes(1))
    expect(await screen.findByText("2:downloading:6")).toBeInTheDocument()
    expect(screen.getByText("1:downloading:21")).toBeInTheDocument()
  })

  it("shows the server's status for a download that finished while the page was closed, not the stale percent", async () => {
    await openAppSocket()
    client.setQueryData<Download[]>(downloadsQueryKey, [download(1, "downloading", 90)])
    await client.invalidateQueries({ queryKey: downloadsQueryKey })
    // Last tick before it finished; its `completed` refresh fell into the cleared invalidation.
    act(() => emit(progress(1, 98.7)))
    expect(client.getQueryData<Download[]>(downloadsQueryKey)?.[0]?.percent).toBe(98.7)
    expect(downloadsState()?.isInvalidated).toBe(false)

    fetchDownloads.mockResolvedValue([download(1, "completed", 100)])
    render(<Rows />, { wrapper })

    await waitFor(() => expect(fetchDownloads).toHaveBeenCalledTimes(1))
    expect(await screen.findByText("1:completed:100")).toBeInTheDocument()
    expect(screen.queryByText("1:downloading:98.7")).not.toBeInTheDocument()
  })

  it("dedupes mounts while a fetch is in flight, and fetches again on every later mount", async () => {
    client.setQueryData<Download[]>(downloadsQueryKey, [download(1, "downloading", 10)])
    let resolve: (rows: Download[]) => void = () => {}
    fetchDownloads.mockImplementation(() => new Promise((r) => (resolve = r)))

    // Two observers mounting in the same commit (StrictMode, a layout remount) share one request.
    const first = render(
      <>
        <Rows />
        <Rows />
      </>,
      { wrapper },
    )
    await waitFor(() => expect(fetchDownloads).toHaveBeenCalledTimes(1))
    act(() => resolve([download(1, "completed", 100)]))
    expect(await screen.findAllByText("1:completed:100")).toHaveLength(2)
    await settleQueries(client)
    expect(fetchDownloads).toHaveBeenCalledTimes(1)

    // A later mount refetches even though the data is seconds old: that is what "always" means.
    first.unmount()
    fetchDownloads.mockResolvedValue([download(1, "completed", 100)])
    render(<Rows />, { wrapper })
    await waitFor(() => expect(fetchDownloads).toHaveBeenCalledTimes(2))
    await settleQueries(client)
    expect(fetchDownloads).toHaveBeenCalledTimes(2)
  })
})

describe("useThumbnailEnhancementEligible refetches when the dialog opens after live socket patches", () => {
  const eligible = (libraryItemId: number): ThumbnailEnhancementEligibleItem => ({
    libraryItemId,
    itemTitle: `item ${libraryItemId}`,
    width: 320,
    height: 180,
    artistName: null,
    collectionName: null,
    recentlyFailedAt: null,
  })

  function EligibleList({ open }: { open: boolean }) {
    const { data } = useThumbnailEnhancementEligible(open)
    return open ? <ul>{data?.map((i) => <li key={i.libraryItemId}>{`item-${i.libraryItemId}${i.isProcessing ? ":processing" : ""}`}</li>)}</ul> : null
  }

  it("fetches on open although an enhance_progress patch just cleared the invalidation", async () => {
    await openAppSocket()
    listEligible.mockResolvedValue([eligible(1)])
    // The dialog lives on the AI Enhancement page, mounted with its query disabled until it opens.
    const view = render(<EligibleList open />, { wrapper })
    expect(await screen.findByText("item-1")).toBeInTheDocument()
    view.rerender(<EligibleList open={false} />)

    // "Upscale Selected" invalidates the list; then the socket patches it.
    await client.invalidateQueries({ queryKey: thumbnailEnhancementEligibleQueryKey })
    act(() => emit({ type: "enhance_progress", payload: { libraryItemId: 1, itemTitle: "item 1", status: "processing" } }))
    expect(client.getQueryState(thumbnailEnhancementEligibleQueryKey)?.isInvalidated).toBe(false)
    expect(listEligible).toHaveBeenCalledTimes(1)

    listEligible.mockResolvedValue([eligible(1), eligible(2)])
    view.rerender(<EligibleList open />)

    await waitFor(() => expect(listEligible).toHaveBeenCalledTimes(2))
    expect(await screen.findByText("item-2")).toBeInTheDocument()
  })
})
