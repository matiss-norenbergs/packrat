import { act, fireEvent, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { NewDownloadDialog } from "@/components/downloads/NewDownloadDialog"
import { AddSubscriptionDialog } from "@/components/subscriptions/AddSubscriptionDialog"
import { mockFetch, renderWithProviders } from "@/test/mockApi"

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  Element.prototype.scrollIntoView ??= () => {}
  Element.prototype.hasPointerCapture ??= () => false
  Element.prototype.releasePointerCapture ??= () => {}
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {} }))
})

const IMAGE_COLLECTION = {
  id: 1, name: "Pictures", parentId: null, rootPath: "", path: "Pictures", defaultQuality: "best", defaultDownloadType: "image",
  filenameTemplate: "", isPrivate: false, seasonNumber: null, year: null, sequenceMin: null, sequenceMax: null, artistId: null,
}

describe("NewDownloadDialog image preview", () => {
  it("a failed image preview gets a fresh chance when the URL changes", async () => {
    mockFetch((url) => {
      if (url.endsWith("/collections")) return { status: 200, body: [IMAGE_COLLECTION] }
      if (url.endsWith("/settings")) return { status: 200, body: {} }
      if (url.endsWith("/tags") || url.endsWith("/artists")) return { status: 200, body: [] }
      return { status: 404 }
    })
    renderWithProviders(<NewDownloadDialog />)
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await user.click(screen.getByRole("button", { name: /New Download/ }))
    await user.click(screen.getAllByRole("combobox")[0]!)
    await user.click(await screen.findByRole("option", { name: "Pictures" }))
    await user.type(screen.getByLabelText("URL"), "https://example.com/a.png")

    fireEvent.error(document.querySelector("img")!)
    expect(await screen.findByText(/Couldn't load a preview for this URL/)).toBeInTheDocument()

    await user.type(screen.getByLabelText("URL"), "x")
    expect(screen.queryByText(/Couldn't load a preview for this URL/)).toBeNull()
    expect(screen.getByText("https://example.com/a.pngx")).toBeInTheDocument()
    expect(document.querySelector("img")).not.toBeNull()
  })
})

describe("AddSubscriptionDialog preview", () => {
  it("never brings back the previous URL's preview when a valid URL follows an invalid value", async () => {
    mockFetch((url) => {
      if (url.endsWith("/collections") || url.endsWith("/tags")) return { status: 200, body: [] }
      if (url.endsWith("/downloads/preview")) return { status: 200, body: { title: "t", isPlaylist: true, playlistTitle: "Channel One", playlistCount: 3 } }
      return { status: 404 }
    })
    renderWithProviders(<AddSubscriptionDialog open onOpenChange={() => {}} />)
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    const url = () => screen.getByLabelText("Channel or playlist URL")
    await user.type(url(), "https://example.com/a")
    await act(() => vi.advanceTimersByTimeAsync(600))
    expect(await screen.findByText("Channel One")).toBeInTheDocument()

    await user.clear(url())
    await user.type(url(), "nope")
    await user.clear(url())
    await user.type(url(), "https://example.com/b")
    expect(screen.queryByText("Channel One")).toBeNull() // pending skeleton, not the old preview
    await act(() => vi.advanceTimersByTimeAsync(600))
    expect(await screen.findByText("Channel One")).toBeInTheDocument()
  })
})
