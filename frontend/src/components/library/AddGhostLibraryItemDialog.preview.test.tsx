import { act, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { AddGhostLibraryItemDialog } from "@/components/library/AddGhostLibraryItemDialog"
import { callsTo, mockFetch, renderWithProviders } from "@/test/mockApi"

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  Element.prototype.scrollIntoView ??= () => {}
  Element.prototype.hasPointerCapture ??= () => false
  Element.prototype.releasePointerCapture ??= () => {}
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {} }))
})

function serve() {
  return mockFetch((url) => {
    if (url.endsWith("/collections") || url.endsWith("/artists") || url.endsWith("/tags")) return { status: 200, body: [] }
    if (url.endsWith("/downloads/preview")) return { status: 200, body: { title: "Fetched title", isPlaylist: false, uploader: "Up", duration: 0, thumbnail: "" } }
    return { status: 404 }
  })
}

const url = () => screen.getByLabelText("Source URL (optional)") as HTMLInputElement
const title = () => screen.getByLabelText("Title") as HTMLInputElement

describe("Add item: URL preview", () => {
  it("prefills the title once the preview resolves, and not again once the user edited it", async () => {
    const fetchMock = serve()
    renderWithProviders(<AddGhostLibraryItemDialog open onOpenChange={() => {}} />)
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await user.type(url(), "https://example.com/a")
    await act(() => vi.advanceTimersByTimeAsync(600))
    await waitFor(() => expect(title()).toHaveValue("Fetched title"))

    await user.clear(title())
    await user.type(title(), "Mine")
    // Same URL again: the cached preview is the same object, so nothing re-prefills.
    await user.type(url(), "x")
    await act(() => vi.advanceTimersByTimeAsync(600))
    await waitFor(() => expect(callsTo(fetchMock, "/downloads/preview")).toHaveLength(2))
    expect(title()).toHaveValue("Mine")
  })

  it("keeps a title the user typed before the preview came back", async () => {
    const fetchMock = serve()
    renderWithProviders(<AddGhostLibraryItemDialog open onOpenChange={() => {}} />)
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await user.type(title(), "Typed first")
    await user.type(url(), "https://example.com/a")
    await act(() => vi.advanceTimersByTimeAsync(600))
    await waitFor(() => expect(callsTo(fetchMock, "/downloads/preview")).toHaveLength(1))
    await screen.findByText("Fetched title")
    expect(title()).toHaveValue("Typed first")
  })

  it("shows the skeleton, not the old preview, when a URL is typed again right after an invalid value", async () => {
    serve()
    renderWithProviders(<AddGhostLibraryItemDialog open onOpenChange={() => {}} />)
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await user.type(url(), "https://example.com/a")
    await act(() => vi.advanceTimersByTimeAsync(600))
    expect(await screen.findByText("Up")).toBeInTheDocument()
    await user.clear(url())
    await user.type(url(), "nope")
    expect(screen.queryByText("Up")).toBeNull()
    // Valid again before the debounce fires: the previous URL's preview must not come back.
    await user.clear(url())
    await user.type(url(), "https://example.com/b")
    expect(screen.queryByText("Up")).toBeNull()
    await act(() => vi.advanceTimersByTimeAsync(600))
    expect(await screen.findByText("Up")).toBeInTheDocument()
  })
})
