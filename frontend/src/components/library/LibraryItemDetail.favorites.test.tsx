import { screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { TooltipProvider } from "@/components/ui/tooltip"
import { callsTo, mockFetch, renderWithProviders } from "@/test/mockApi"
import { settleQueries } from "@/test/settle"
import type { LibraryItem } from "@/types/api"
import { LibraryItemDetail } from "./LibraryItemDetail"
import { RevealAllProvider } from "./RevealAllContext"

// The menu itself is covered elsewhere; here only the page's sections matter.
vi.mock("@/components/library/LibraryItemActionsMenu", () => ({
  LibraryItemActionsMenu: () => <button type="button">item actions</button>,
}))

function item(id: number, over: Partial<LibraryItem> = {}): LibraryItem {
  return {
    id,
    downloadId: id,
    title: `Item ${id}`,
    filename: `item${id}.mp4`,
    path: `c/item${id}.mp4`,
    collectionId: 1,
    collectionName: "Shows",
    folder: "c",
    originalUrl: null,
    uploader: null,
    duration: 60,
    resolution: null,
    mediaType: "video",
    thumbnail: null,
    thumbnailSmallPath: null,
    thumbnailMediumPath: null, hasWaveform: false, waveformPath: null,
    description: null,
    tags: [],
    status: "available",
    blurred: false,
    downloadedAt: "2026-01-01T00:00:00Z",
    generateNfo: false,
    nfoExists: false,
    galleryCount: 2,
    activeDownloadId: null,
    fileSizeBytes: null,
    playbackPositionSeconds: null,
    lastWatchedAt: null,
    ...over,
  } as LibraryItem
}

const GALLERY = [
  { id: 11, imagePath: "g/11.jpg", width: 1280, height: 720, timestampSeconds: 4, isFavorite: true, createdAt: "" },
  { id: 12, imagePath: "g/12.jpg", width: 1280, height: 720, timestampSeconds: null, isFavorite: false, createdAt: "" },
]

let fetchFn: ReturnType<typeof mockFetch>
beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {} }))
  window.HTMLMediaElement.prototype.play = () => Promise.resolve()
  window.HTMLMediaElement.prototype.pause = () => {}
  window.HTMLMediaElement.prototype.load = () => {}
  fetchFn = mockFetch((url) => {
    if (url.endsWith("/settings")) return { status: 200, body: { privacyEnabled: true, libraryAutoplay: false } }
    if (url.endsWith("/tags") || url.endsWith("/artists")) return { status: 200, body: [] }
    if (url.endsWith("/library/1/thumbnail/gallery")) return { status: 200, body: { images: GALLERY } }
    if (url.endsWith("/library/1/waveform")) return { status: 200, body: { peaks: [10, 200] } }
    if (url.includes("/library?")) return { status: 200, body: { items: [item(1), item(2), item(3)], total: 3 } }
    return { status: 404 }
  })
})

function renderDetail(subject: LibraryItem, props: { basePath?: string; ignorePrivacy?: boolean; showActions?: boolean } = {}) {
  return renderWithProviders(
    <TooltipProvider>
      <RevealAllProvider>
        <LibraryItemDetail item={subject} backTo="/back" playerHeightClass="h-96" {...props} />
      </RevealAllProvider>
    </TooltipProvider>,
  )
}

const favoritesHeading = () => screen.queryByRole("heading", { name: "Favorite thumbnails" })
const siblingsHeading = () => screen.queryByRole("heading", { name: "More from this collection" })
const galleryCalls = () => callsTo(fetchFn, "/library/1/thumbnail/gallery")

async function expectSectionAboveSiblings() {
  const favorites = await screen.findByRole("heading", { name: "Favorite thumbnails" })
  const siblings = await screen.findByRole("heading", { name: "More from this collection" })
  expect(favorites.compareDocumentPosition(siblings) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(screen.getByRole("button", { name: "Favorite thumbnail 1 of 1" })).toBeInTheDocument()
  // The siblings strip is unchanged: the other items of the collection, linked under the page's basePath.
  expect(screen.getAllByRole("link", { name: "Item 2" })[0]).toBeInTheDocument()
  expect(screen.getAllByRole("link", { name: "Item 3" })[0]).toBeInTheDocument()
}

describe("LibraryItemDetail favorite thumbnails", () => {
  it("shows the section above the siblings strip on the admin item page", async () => {
    renderDetail(item(1))
    await expectSectionAboveSiblings()
    expect(screen.getAllByRole("link", { name: "Item 2" })[0]).toHaveAttribute("href", "/library/2")
  })

  it("shows it on the Browse item page (basePath /browse, privacy ignored, no actions)", async () => {
    renderDetail(item(1, { blurred: true }), { basePath: "/browse", ignorePrivacy: true, showActions: false })
    await expectSectionAboveSiblings()
    expect(screen.getAllByRole("link", { name: "Item 2" })[0]).toHaveAttribute("href", "/browse/2")
  })

  it("is absent and not requested for a locked item, and appears after reveal", async () => {
    const user = userEvent.setup()
    renderDetail(item(1, { blurred: true }))
    // Sentinel: the rest of the page (the siblings strip) loaded.
    expect(await screen.findByText("This item is private")).toBeInTheDocument()
    await waitFor(() => expect(siblingsHeading()).not.toBeNull())
    await settleQueries()
    expect(galleryCalls()).toHaveLength(0)
    expect(favoritesHeading()).toBeNull()

    await user.click(screen.getByText("This item is private"))
    await expectSectionAboveSiblings()
    expect(galleryCalls()).toHaveLength(1)
  })

  it("is absent and not requested for an item without gallery images", async () => {
    renderDetail(item(1, { galleryCount: 0 }))
    await waitFor(() => expect(siblingsHeading()).not.toBeNull()) // sentinel
    await settleQueries()
    expect(galleryCalls()).toHaveLength(0)
    expect(favoritesHeading()).toBeNull()
  })
})

// Not about favorites, but this file already renders the page. downloadedAt is
// when the library row was created, so the line says "Added" for downloaded
// and imported items alike.
describe("LibraryItemDetail date line", () => {
  const date = new Date("2026-01-01T00:00:00Z").toLocaleDateString()

  it.each([
    ["a downloaded item", 1],
    ["an imported item", null],
  ])("reads Added <date> for %s", async (_name, downloadId) => {
    renderDetail(item(1, { downloadId }))
    expect(await screen.findByText(`Added ${date}`)).toBeInTheDocument()
    expect(screen.queryByText(/\b(Downloaded|Imported)\b/)).toBeNull()
  })
})

// Also not about favorites: which waveform style the page asks its player for.
describe("LibraryItemDetail waveform style", () => {
  it.each([
    ["video", "item1.mp4", "wave"],
    ["audio", "item1.mp3", "bars"],
  ])("draws a %s item's peaks as %s", async (_kind, filename, style) => {
    renderDetail(item(1, { filename, path: `c/${filename}`, hasWaveform: true, waveformPath: "library/1/waveform/a.json" }))
    await waitFor(() => expect(document.querySelectorAll("[data-slot=player-wave]")).toHaveLength(2))
    expect(!!document.querySelector("[data-slot=player-wave-area]")).toBe(style === "wave")
  })
})
