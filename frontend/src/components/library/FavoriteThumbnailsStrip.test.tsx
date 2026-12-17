import { useState } from "react"
import { fireEvent, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"
import { TooltipProvider } from "@/components/ui/tooltip"
import { thumbnailGalleryQueryKey } from "@/hooks/useThumbnailGallery"
import { imageUrl } from "@/lib/api"
import { galleryImageCaption } from "@/lib/thumbnailGalleryView"
import { callsTo, mockFetch, renderWithProviders } from "@/test/mockApi"
import { settleQueries } from "@/test/settle"
import type { ThumbnailGalleryImage } from "@/types/api"
import { FavoriteThumbnailsStrip } from "./FavoriteThumbnailsStrip"

function image(id: number, over: Partial<ThumbnailGalleryImage> = {}): ThumbnailGalleryImage {
  return { id, imagePath: `g/${id}.jpg`, width: 1280, height: 720, timestampSeconds: null, isFavorite: false, createdAt: "", enhancedMode: null, ...over }
}

// The gallery's default order is earliest frame first (ties by date saved), untimed images after, oldest saved first.
// Favorites in that order: 4 (5 s), 2 (30 s), 1 (untimed), 5 (untimed); 3 is not a favorite.
const GALLERY = [
  image(1, { isFavorite: true }),
  image(2, { isFavorite: true, timestampSeconds: 30 }),
  image(3, { timestampSeconds: 5 }),
  image(4, { isFavorite: true, timestampSeconds: 5, width: null, height: null }),
  image(5, { isFavorite: true }),
]
const FAVORITE_ORDER = [4, 2, 1, 5]

const galleryPath = (id: number) => `/library/${id}/thumbnail/gallery`

function serveGalleries(byItem: Record<number, ThumbnailGalleryImage[] | "error">) {
  return mockFetch((url) => {
    const m = url.match(/\/library\/(\d+)\/thumbnail\/gallery$/)
    const entry = m ? byItem[Number(m[1])] : undefined
    if (entry === "error") return { status: 500, body: { error: "boom" } }
    if (entry) return { status: 200, body: { images: entry } }
    return { status: 404 }
  })
}

// The strip under test plus switches standing in for the page's reveal state.
function Harness({ id = 7, galleryCount = 5, startLocked = false }: { id?: number; galleryCount?: number; startLocked?: boolean }) {
  const [locked, setLocked] = useState(startLocked)
  return (
    <TooltipProvider>
      <button type="button" onClick={() => setLocked((l) => !l)}>
        toggle lock
      </button>
      <FavoriteThumbnailsStrip item={{ id, galleryCount }} locked={locked} />
    </TooltipProvider>
  )
}

const heading = () => screen.queryByRole("heading", { name: "Favorite thumbnails" })
const tiles = () => screen.queryAllByRole("button", { name: /^Favorite thumbnail \d+ of \d+$/ })
const viewer = () => screen.getByTestId("image-viewer")
const queryViewer = () => screen.queryByTestId("image-viewer")
const counter = () => screen.queryByTestId("image-viewer-counter")?.textContent ?? null
const viewerSrc = () => viewer().querySelector("img")?.getAttribute("src")

describe("FavoriteThumbnailsStrip", () => {
  it("doesn't request the gallery for an item without gallery images", async () => {
    const fetch = serveGalleries({ 8: GALLERY })
    renderWithProviders(
      <TooltipProvider>
        <FavoriteThumbnailsStrip item={{ id: 7, galleryCount: 0 }} locked={false} />
        <FavoriteThumbnailsStrip item={{ id: 8, galleryCount: 5 }} locked={false} />
      </TooltipProvider>,
    )
    // Sentinel: the neighbouring strip fetched and rendered, so the queries had their chance.
    expect(await screen.findByRole("heading", { name: "Favorite thumbnails" })).toBeInTheDocument()
    await settleQueries()
    expect(callsTo(fetch, galleryPath(8))).toHaveLength(1)
    expect(callsTo(fetch, galleryPath(7))).toHaveLength(0)
    expect(screen.getAllByRole("heading", { name: "Favorite thumbnails" })).toHaveLength(1)
  })

  it("doesn't request or show anything for a locked item, and appears once it is revealed", async () => {
    const user = userEvent.setup()
    const fetch = serveGalleries({ 7: GALLERY, 8: GALLERY })
    renderWithProviders(
      <>
        <Harness id={7} startLocked />
        <TooltipProvider>
          <FavoriteThumbnailsStrip item={{ id: 8, galleryCount: 5 }} locked={false} />
        </TooltipProvider>
      </>,
    )
    expect(await screen.findByRole("heading", { name: "Favorite thumbnails" })).toBeInTheDocument() // item 8's strip
    await settleQueries()
    expect(callsTo(fetch, galleryPath(7))).toHaveLength(0)
    expect(screen.getAllByRole("heading", { name: "Favorite thumbnails" })).toHaveLength(1)

    await user.click(screen.getByRole("button", { name: "toggle lock" })) // revealed
    await waitFor(() => expect(screen.getAllByRole("heading", { name: "Favorite thumbnails" })).toHaveLength(2))
    expect(callsTo(fetch, galleryPath(7))).toHaveLength(1)
  })

  it("renders nothing while the gallery is loading", async () => {
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => (release = resolve))
    const fetch = vi.fn(async () => {
      await gate
      return { ok: true, status: 200, statusText: "200", headers: { get: () => null }, json: async () => ({ images: GALLERY }) }
    })
    vi.stubGlobal("fetch", fetch)
    renderWithProviders(<Harness />)
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1)) // sentinel: the request is in flight
    expect(heading()).toBeNull()
    expect(tiles()).toHaveLength(0)
    release()
    expect(await screen.findByRole("heading", { name: "Favorite thumbnails" })).toBeInTheDocument()
  })

  it("renders nothing when the gallery request fails", async () => {
    const fetch = serveGalleries({ 7: "error" })
    renderWithProviders(<Harness />)
    await waitFor(() => expect(callsTo(fetch, galleryPath(7))).toHaveLength(1))
    await settleQueries()
    expect(heading()).toBeNull()
    expect(tiles()).toHaveLength(0)
  })

  it("renders nothing when no gallery image is a favorite", async () => {
    const fetch = serveGalleries({ 7: [image(1), image(2, { timestampSeconds: 3 })] })
    renderWithProviders(<Harness />)
    await waitFor(() => expect(callsTo(fetch, galleryPath(7))).toHaveLength(1))
    await settleQueries()
    expect(heading()).toBeNull()
    expect(tiles()).toHaveLength(0)
  })

  it("shows only the favorites, in the gallery's default order, with generic names", async () => {
    serveGalleries({ 7: GALLERY })
    renderWithProviders(<Harness />)
    await screen.findByRole("heading", { name: "Favorite thumbnails" })
    const shown = tiles()
    expect(shown.map((t) => t.getAttribute("aria-label"))).toEqual([1, 2, 3, 4].map((n) => `Favorite thumbnail ${n} of 4`))
    expect(shown.map((t) => t.querySelector("img")?.getAttribute("src"))).toEqual(FAVORITE_ORDER.map((id) => imageUrl(`g/${id}.jpg`)))
    for (const t of shown) {
      const img = t.querySelector("img")
      expect(img).toHaveAttribute("loading", "lazy")
      expect(img).toHaveAttribute("sizes", "(min-width: 640px) 160px, 144px")
      expect(img?.getAttribute("srcset")).toMatch(/ 320w, .* 480w, .* 720w$/)
    }
  })

  it("opens a read-only viewer over the favorites at the tapped one; Esc closes it and focus returns to the tile", async () => {
    const user = userEvent.setup()
    serveGalleries({ 7: GALLERY })
    renderWithProviders(<Harness />)
    await screen.findByRole("heading", { name: "Favorite thumbnails" })

    const third = screen.getByRole("button", { name: "Favorite thumbnail 3 of 4" })
    await user.click(third)
    expect(screen.getByRole("dialog", { name: "Favorite thumbnails" })).toBe(viewer())
    expect(counter()).toBe("3 / 4")
    expect(viewerSrc()).toBe(imageUrl("g/1.jpg")) // the original file, not a resize
    // Only the viewer's own chrome: none of the gallery's actions.
    const buttons = within(viewer()).getAllByRole("button").map((b) => b.getAttribute("aria-label"))
    expect(buttons.sort()).toEqual(["Close", "Next image", "Previous image"])
    expect(within(viewer()).queryByText(/Set as thumbnail/)).toBeNull()

    // Arrows move within the favorites only, clamped at the end.
    await user.keyboard("{ArrowRight}")
    expect(counter()).toBe("4 / 4")
    expect(viewerSrc()).toBe(imageUrl("g/5.jpg"))
    await user.keyboard("{ArrowRight}")
    expect(counter()).toBe("4 / 4")
    // It does not wrap (only the thumbnail gallery's viewer loops): no Next on the last image.
    expect(within(viewer()).queryByRole("button", { name: "Next image" })).toBeNull()
    expect(within(viewer()).getByRole("button", { name: "Previous image" })).toBeInTheDocument()
    await user.keyboard("{ArrowLeft}{ArrowLeft}{ArrowLeft}")
    expect(viewerSrc()).toBe(imageUrl("g/4.jpg"))

    await user.keyboard("{Escape}")
    await waitFor(() => expect(queryViewer()).toBeNull())
    await waitFor(() => expect(third).toHaveFocus())
  })

  it("captions an image exactly as the gallery viewer does (the shared helper)", async () => {
    const user = userEvent.setup()
    const timed = image(9, { isFavorite: true, timestampSeconds: 12.345 })
    serveGalleries({ 7: [timed, image(10, { isFavorite: true, width: null, height: null })] })
    renderWithProviders(<Harness />)
    await user.click(await screen.findByRole("button", { name: "Favorite thumbnail 1 of 2" }))
    expect(within(viewer()).getByText("1280×720 — frame at 0:12.345")).toBeInTheDocument()
    expect(galleryImageCaption(timed)).toBe("1280×720 — frame at 0:12.345")
  })

  it("closes the viewer and disappears when the last favorite goes while it is open", async () => {
    const user = userEvent.setup()
    serveGalleries({ 7: GALLERY })
    const { client } = renderWithProviders(<Harness />)
    await user.click(await screen.findByRole("button", { name: "Favorite thumbnail 2 of 4" }))
    expect(counter()).toBe("2 / 4")

    // One unfavorited while open: the viewer stays, clamped and over the remaining favorites.
    client.setQueryData(thumbnailGalleryQueryKey(7), { images: GALLERY.map((g) => (g.id === 5 ? { ...g, isFavorite: false } : g)) })
    await waitFor(() => expect(counter()).toBe("2 / 3"))

    client.setQueryData(thumbnailGalleryQueryKey(7), { images: GALLERY.map((g) => ({ ...g, isFavorite: false })) })
    await waitFor(() => expect(queryViewer()).toBeNull())
    expect(heading()).toBeNull()

    // A new favorite brings the strip back, with the viewer still closed.
    client.setQueryData(thumbnailGalleryQueryKey(7), { images: GALLERY })
    await screen.findByRole("heading", { name: "Favorite thumbnails" })
    expect(queryViewer()).toBeNull()
  })

  it("closes the viewer when the item locks while it is open, and doesn't reopen it on reveal", async () => {
    const user = userEvent.setup()
    serveGalleries({ 7: GALLERY })
    renderWithProviders(<Harness />)
    await user.click(await screen.findByRole("button", { name: "Favorite thumbnail 1 of 4" }))
    expect(queryViewer()).not.toBeNull()

    // The lock switch sits outside the (modal) viewer; fire it directly, as a re-blur from elsewhere would.
    fireEvent.click(screen.getByRole("button", { name: "toggle lock", hidden: true }))
    await waitFor(() => expect(queryViewer()).toBeNull())
    expect(heading()).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: "toggle lock" }))
    await screen.findByRole("heading", { name: "Favorite thumbnails" }) // sentinel: the strip is back
    expect(queryViewer()).toBeNull()
  })
})
