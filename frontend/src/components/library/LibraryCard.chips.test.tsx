import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter } from "react-router-dom"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { TooltipProvider } from "@/components/ui/tooltip"
import type { LibraryItem, Settings } from "@/types/api"
import { LibraryCard, LibraryCardGrid } from "./LibraryCard"
import { LibraryCardChips } from "./LibraryCardChips"
import { LibraryCardsProvider } from "./LibraryCardsProvider"
import { RevealAllProvider } from "./RevealAllContext"
import { SelectionProvider } from "./SelectionContext"

const TIERS = {
  libraryMode: "details",
  resolutionTierMediumEnabled: true,
  resolutionThresholdLow: 480,
  resolutionThresholdHigh: 1080,
  thumbnailResolutionTierMediumEnabled: true,
  thumbnailResolutionThresholdLow: 360,
  thumbnailResolutionThresholdHigh: 720,
} as unknown as Settings

const state = vi.hoisted(() => ({ settings: undefined as unknown }))
vi.mock("@/hooks/useSettings", () => ({ useSettings: () => ({ data: state.settings }) }))
vi.mock("@/hooks/useTagNameMask", () => ({ useTagNameMask: () => (t: { name: string }) => t.name }))
vi.mock("@/hooks/useArtistNameMask", () => ({ useArtistNameMask: () => (n: string) => n }))
vi.mock("./LibraryItemActionsMenu", () => ({ LibraryItemActionsMenu: () => null }))

beforeEach(() => {
  state.settings = TIERS
})

function item(over: Partial<LibraryItem> = {}): LibraryItem {
  return {
    id: 1, title: "Clip", filename: "f.mp4", path: "m/f.mp4", mediaType: "video", status: "completed", thumbnail: null,
    thumbnailMediumPath: null, blurred: false, tags: [], activeDownloadId: null, downloadedAt: "2026-03-05T10:00:00Z",
    resolution: "1920x1080", thumbnailWidth: 1280, thumbnailHeight: 720, galleryCount: 0, nfoExists: false, hasWaveform: false,
    thumbnailEnhancedMode: null,
    ...over,
  } as unknown as LibraryItem
}

function renderCard(i: LibraryItem) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <TooltipProvider>
          <RevealAllProvider>
            <SelectionProvider>
              <LibraryCardsProvider items={[i]}>
                <LibraryCardGrid>
                  <LibraryCard item={i} />
                </LibraryCardGrid>
              </LibraryCardsProvider>
            </SelectionProvider>
          </RevealAllProvider>
        </TooltipProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const CHIP = /resolution|enhanced|gallery|NFO file|Waveform/
const chipNames = () => screen.queryAllByRole("button", { name: CHIP }).map((b) => b.getAttribute("aria-label"))
const chip = (name: string | RegExp) => screen.getByRole("button", { name })
// A tap = touch pointerdown + pointerup on the element (user-event also dispatches the compatibility mouse events and click).
const tap = (el: Element) => userEvent.pointer([{ keys: "[TouchA>]", target: el }, { keys: "[/TouchA]", target: el }])

describe("LibraryCard chips", () => {
  it("shows every chip for a video that has everything, in order", () => {
    renderCard(item({ galleryCount: 3, nfoExists: true, hasWaveform: true }))
    expect(chipNames()).toEqual([
      "Video resolution 1920x1080",
      "Thumbnail resolution 1280x720",
      "3 gallery images",
      "NFO file present",
      "Waveform present",
    ])
    expect(chip("Video resolution 1920x1080")).toHaveTextContent("1080p")
    expect(chip("Thumbnail resolution 1280x720")).toHaveTextContent("720p")
    expect(chip("3 gallery images")).toHaveTextContent("3")
    expect(chip("NFO file present")).toHaveTextContent("NFO")
    expect(chip("Waveform present")).toHaveTextContent("")
  })

  it.each([
    ["upscale", "Thumbnail enhanced (upscaled)"],
    ["sharpen", "Thumbnail enhanced (sharpened)"],
  ] as const)("adds an icon-only chip after the thumbnail chip for an %s result", (thumbnailEnhancedMode, name) => {
    renderCard(item({ thumbnailEnhancedMode }))
    expect(chipNames()).toEqual(["Video resolution 1920x1080", "Thumbnail resolution 1280x720", name, "No gallery images"])
    expect(chip(name)).toHaveTextContent("")
    expect(chip(name)).not.toHaveAttribute("data-tier")
    expect(chip(name)).toHaveClass("bg-secondary", "pointer-coarse:after:size-11")
  })

  it("has no enhanced chip for an image, though the mode is recorded", () => {
    renderCard(item({ mediaType: "image", resolution: "800x600", thumbnailEnhancedMode: "upscale" }))
    expect(chipNames()).toEqual(["Image resolution 800x600", "No gallery images"])
  })

  it("gives audio a thumbnail chip but no resolution chip, even when a resolution is stored", () => {
    renderCard(item({ mediaType: "audio", resolution: "600x600" }))
    expect(chipNames()).toEqual(["Thumbnail resolution 1280x720", "No gallery images"])
  })

  it("gives an image its resolution but no thumbnail chip", () => {
    renderCard(item({ mediaType: "image", resolution: "800x600", thumbnailWidth: 800, thumbnailHeight: 600 }))
    expect(chipNames()).toEqual(["Image resolution 800x600", "No gallery images"])
  })

  it("uses an image's thumbnail size when its resolution is empty", () => {
    renderCard(item({ mediaType: "image", resolution: null, thumbnailWidth: 1080, thumbnailHeight: 1920 }))
    expect(chipNames()).toEqual(["Image resolution 1080x1920", "No gallery images"])
    expect(chip("Image resolution 1080x1920")).toHaveTextContent("1080p")
  })

  it("leaves out what an item does not have", () => {
    renderCard(item({ resolution: null, thumbnailWidth: null, thumbnailHeight: null }))
    expect(chipNames()).toEqual(["No gallery images"])
  })

  it.each([
    [0, "No gallery images"],
    [1, "1 gallery image"],
    [4, "4 gallery images"],
  ])("counts %i gallery images", (galleryCount, name) => {
    renderCard(item({ galleryCount }))
    expect(chip(name)).toHaveTextContent(String(galleryCount))
  })

  it("has no chip row, and no removed list rows, when details mode is off", () => {
    state.settings = { ...TIERS, libraryMode: "manage" }
    renderCard(item({ nfoExists: true, hasWaveform: true }))
    expect(screen.getByText("Clip")).toBeInTheDocument() // the card rendered
    expect(chipNames()).toEqual([])
  })

  it("no longer lists Resolution, Thumbnail resolution or Gallery as rows", () => {
    renderCard(item())
    expect(screen.getByText("Source URL")).toBeInTheDocument() // the list rendered
    for (const label of ["Resolution", "Thumbnail resolution", "Gallery"]) expect(screen.queryByText(label)).toBeNull()
  })

  const variants = () => [chip(/^Video resolution/), chip(/^Thumbnail resolution/)].map((b) => b.getAttribute("data-tier"))

  it.each([
    ["high", "1920x1080", 1280, 720],
    ["medium", "1280x720", 854, 480],
    ["low", "640x480", 640, 360],
  ])("colours both resolution chips %s", (tier, resolution, thumbnailWidth, thumbnailHeight) => {
    renderCard(item({ resolution, thumbnailWidth, thumbnailHeight }))
    expect(variants()).toEqual([tier, tier])
  })

  it("colours nothing until the settings are loaded", () => {
    state.settings = undefined // details mode comes from the same settings, so render the row on its own
    render(<LibraryCardChips item={item()} />)
    expect(variants()).toEqual([null, null])
    expect(chip(/^Video resolution/)).toHaveClass("bg-secondary")
  })
})

describe("LibraryCard chips: tooltip and tap", () => {
  const tooltip = (name: string) => screen.queryByRole("dialog", { name })

  it("a tap opens the tooltip and does not toggle the card's selection", async () => {
    renderCard(item())
    const box = screen.getByRole("checkbox", { name: "Select Clip" })
    await userEvent.click(box) // a selection is active: a click on the card now toggles this card
    expect(box).toBeChecked()

    await tap(chip("No gallery images"))
    await waitFor(() => expect(tooltip("No gallery images")).toBeTruthy())
    expect(box).toBeChecked()
    // A click inside the tooltip is portaled but bubbles through React to the card.
    fireEvent.click(within(tooltip("No gallery images")!).getByText("No gallery images"))
    expect(box).toBeChecked()

    await userEvent.click(screen.getByText("Source URL")) // the control: the card itself does toggle
    expect(box).not.toBeChecked()
  })

  it("opens on keyboard focus and closes on Escape without reopening", async () => {
    renderCard(item({ mediaType: "audio", thumbnailWidth: null }))
    const gallery = chip("No gallery images")
    for (let i = 0; i < 10 && document.activeElement !== gallery; i++) await userEvent.tab()
    expect(gallery).toHaveFocus()
    await waitFor(() => expect(tooltip("No gallery images")).toBeTruthy())
    await userEvent.keyboard("{Escape}")
    await waitFor(() => expect(tooltip("No gallery images")).toBeNull())
    expect(gallery).toHaveFocus()
  })

  it("opens on a mouse hover", async () => {
    renderCard(item())
    await userEvent.hover(chip("No gallery images"))
    await waitFor(() => expect(tooltip("No gallery images")).toBeTruthy())
  })

  it("gives each chip a 44 px tap area on touch and keeps it from being clipped", () => {
    renderCard(item({ hasWaveform: true }))
    const wave = chip("Waveform present")
    expect(wave).toHaveClass("pointer-coarse:after:size-11", "pointer-coarse:min-w-8", "overflow-visible")
    expect(wave).not.toHaveClass("overflow-hidden")
    expect(wave.parentElement).toHaveClass("flex-wrap", "pointer-coarse:gap-x-3", "pointer-coarse:gap-y-6")
  })
})
