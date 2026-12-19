import { screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { TooltipProvider } from "@/components/ui/tooltip"
import { mockFetch, renderWithProviders } from "@/test/mockApi"
import type { LibraryItem } from "@/types/api"
import { LibraryItemDetail } from "./LibraryItemDetail"
import { RevealAllProvider } from "./RevealAllContext"

// The menu itself is covered elsewhere; here only the info card matters.
vi.mock("@/components/library/LibraryItemActionsMenu", () => ({ LibraryItemActionsMenu: () => null }))

const SETTINGS = {
  privacyEnabled: true,
  libraryAutoplay: false,
  // Cards would hide their chips in this mode; the item page shows them regardless.
  libraryMode: "manage",
  resolutionTierMediumEnabled: true,
  resolutionThresholdLow: 480,
  resolutionThresholdHigh: 1080,
  thumbnailResolutionTierMediumEnabled: true,
  thumbnailResolutionThresholdLow: 360,
  thumbnailResolutionThresholdHigh: 720,
}

function item(over: Partial<LibraryItem> = {}): LibraryItem {
  return {
    id: 1, title: "Clip", filename: "f.mp4", path: "m/f.mp4", mediaType: "video", status: "available", collectionId: null,
    collectionName: null, tags: [], blurred: false, thumbnail: null, thumbnailMediumPath: null, description: "About this clip",
    originalUrl: "https://example.com/clip", downloadedAt: "2026-01-01T00:00:00Z", fileSizeBytes: null, year: null,
    seasonNumber: null, sequenceNumber: null, playbackPositionSeconds: null, resolution: "1920x1080", thumbnailWidth: 1280,
    thumbnailHeight: 720, galleryCount: 0, generateNfo: false, nfoExists: false, hasWaveform: false, waveformPath: null,
    thumbnailEnhancedMode: null,
    ...over,
  } as unknown as LibraryItem
}

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {} }))
  window.HTMLMediaElement.prototype.play = () => Promise.resolve()
  window.HTMLMediaElement.prototype.pause = () => {}
  window.HTMLMediaElement.prototype.load = () => {}
  mockFetch((url) => {
    if (url.endsWith("/settings")) return { status: 200, body: SETTINGS }
    if (url.endsWith("/tags") || url.endsWith("/artists")) return { status: 200, body: [] }
    if (url.endsWith("/library/1/waveform")) return { status: 200, body: { peaks: [10, 200] } }
    return { status: 404 }
  })
})

function renderDetail(subject: LibraryItem) {
  return renderWithProviders(
    <TooltipProvider>
      <RevealAllProvider>
        <LibraryItemDetail item={subject} backTo="/back" playerHeightClass="h-96" />
      </RevealAllProvider>
    </TooltipProvider>,
  )
}

const CHIP = /resolution|enhanced|gallery|NFO file|Waveform/
const chipNames = () => screen.queryAllByRole("button", { name: CHIP }).map((b) => b.getAttribute("aria-label"))
const chip = (name: string | RegExp) => screen.getByRole("button", { name })
const follows = (a: Node, b: Node) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)

describe("LibraryItemDetail info chips", () => {
  it("shows every chip for a video, tier-coloured once the settings load", async () => {
    renderDetail(item({ galleryCount: 3, nfoExists: true, hasWaveform: true }))
    expect(chipNames()).toEqual([
      "Video resolution 1920x1080",
      "Thumbnail resolution 1280x720",
      "3 gallery images",
      "NFO file present",
      "Waveform present",
    ])
    expect(chip("Video resolution 1920x1080")).toHaveTextContent("1080p")
    await waitFor(() => expect(chip("Video resolution 1920x1080")).toHaveAttribute("data-tier", "high"))
    expect(chip("Video resolution 1920x1080")).toHaveClass("text-success-text")
  })

  it("sits under the summary line and above the description and source link", () => {
    renderDetail(item())
    const summary = screen.getByText(/^Added /)
    const row = chip(/^Video resolution/).parentElement!
    expect(summary.nextElementSibling).toBe(row)
    expect(follows(row, screen.getByText("About this clip"))).toBe(true)
    expect(follows(row, screen.getByRole("link", { name: "https://example.com/clip" }))).toBe(true)
  })

  it("has no resolution chip for audio", () => {
    renderDetail(item({ mediaType: "audio", filename: "f.mp3", path: "m/f.mp3", nfoExists: true }))
    expect(chipNames()).toEqual(["Thumbnail resolution 1280x720", "No gallery images", "NFO file present"])
  })

  it("has no thumbnail chip for an image", () => {
    renderDetail(item({ mediaType: "image", filename: "f.jpg", path: "m/f.jpg", resolution: "800x600", thumbnailWidth: 800, thumbnailHeight: 600 }))
    expect(chipNames()).toEqual(["Image resolution 800x600", "No gallery images"])
  })

  it("shows a leftover NFO file of an item with Generate NFO off", () => {
    renderDetail(item({ generateNfo: false, nfoExists: true }))
    expect(chip("NFO file present")).toHaveTextContent("NFO")
  })

  it("shows the waveform chip only when the item has one", () => {
    renderDetail(item({ hasWaveform: true }))
    expect(chip("Waveform present")).toBeInTheDocument()
  })

  it("shows the enhanced chip after the thumbnail chip, with the mode in its tooltip", async () => {
    renderDetail(item({ thumbnailEnhancedMode: "sharpen" }))
    expect(chipNames()).toEqual([
      "Video resolution 1920x1080",
      "Thumbnail resolution 1280x720",
      "Thumbnail enhanced (sharpened)",
      "No gallery images",
    ])
    await userEvent.hover(chip("Thumbnail enhanced (sharpened)"))
    expect(await screen.findByRole("dialog", { name: "Thumbnail enhanced (sharpened)" })).toHaveTextContent("Thumbnail enhanced (sharpened)")
  })

  it("shows no enhanced chip for an item that was not enhanced", () => {
    renderDetail(item({ thumbnailEnhancedMode: null, galleryCount: 2 }))
    // Sentinel: the rest of the chips rendered, so the absence below is not a render that never happened.
    expect(chipNames()).toEqual(["Video resolution 1920x1080", "Thumbnail resolution 1280x720", "2 gallery images"])
    expect(screen.queryByRole("button", { name: /enhanced/i })).toBeNull()
  })

  it("shows a chip's tooltip on keyboard focus", async () => {
    renderDetail(item())
    const gallery = chip("No gallery images")
    for (let i = 0; i < 20 && document.activeElement !== gallery; i++) await userEvent.tab()
    expect(gallery).toHaveFocus()
    expect(await screen.findByRole("dialog", { name: "No gallery images" })).toBeInTheDocument()
  })
})
