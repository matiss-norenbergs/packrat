import { RouterProvider, createMemoryRouter } from "react-router-dom"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { TooltipProvider } from "@/components/ui/tooltip"
import { trackClient } from "@/test/clients"
import { expectControlsNamed, expectNoPrivateText } from "@/test/a11yNames"
import { mockFetch } from "@/test/mockApi"
import { settleQueries } from "@/test/settle"
import { hashText } from "@/lib/utils"
import type { GalleryPreviewImage, LibraryItem } from "@/types/api"
import { LibraryCardGrid } from "./LibraryCard"
import { LibraryCardsProvider } from "./LibraryCardsProvider"
import { moreCount } from "@/lib/libraryView"
import { LibraryShowcaseCard } from "./LibraryShowcaseCard"
import { RevealAllProvider } from "./RevealAllContext"
import { SelectionProvider } from "./SelectionContext"

// Radix Select/Dialog helpers jsdom lacks.
Element.prototype.scrollIntoView ??= () => {}
Element.prototype.hasPointerCapture ??= () => false
Element.prototype.releasePointerCapture ??= () => {}

const TITLE = "Zebra Private Title"
const ARTIST = "Zebra Private Artist"

beforeEach(() => {
  mockFetch((url) => {
    if (url.endsWith("/settings")) return { status: 200, body: { libraryMode: "manage", privacyEnabled: true, privacyBlurStrength: "default" } }
    if (url.endsWith("/artists")) return { status: 200, body: [{ id: 7, name: ARTIST, isPrivate: true, usageCount: 1 }] }
    if (url.endsWith("/thumbnail/gallery")) return { status: 200, body: { images: [] } }
    return { status: 200, body: [] }
  })
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }))
})

const image = (id: number, over: Partial<GalleryPreviewImage> = {}): GalleryPreviewImage => ({
  id,
  imagePath: `gal/${id}.jpg`,
  width: 1280,
  height: 720,
  timestampSeconds: id,
  isFavorite: false,
  ...over,
})

function makeItem(over: Partial<LibraryItem> = {}, images = 0, total = images): LibraryItem {
  return {
    id: 1,
    title: "Clip",
    filename: "f.mp4",
    path: "m/f.mp4",
    mediaType: "video",
    status: "completed",
    originalUrl: "https://x/y",
    thumbnail: "t.jpg",
    blurred: false,
    tags: [],
    artistId: null,
    artistName: "Some Artist",
    galleryCount: total,
    activeDownloadId: null,
    ...(images > 0 ? { galleryPreview: { images: Array.from({ length: Math.min(images, 8) }, (_, i) => image(i + 1)), total } } : {}),
    ...over,
  } as unknown as LibraryItem
}

function renderCard(item: LibraryItem) {
  const router = createMemoryRouter(
    [
      {
        path: "/",
        element: (
          <RevealAllProvider>
            <SelectionProvider>
              <LibraryCardsProvider items={[item]}>
                <LibraryCardGrid>
                  <LibraryShowcaseCard item={item} />
                </LibraryCardGrid>
              </LibraryCardsProvider>
            </SelectionProvider>
          </RevealAllProvider>
        ),
      },
    ],
    { initialEntries: ["/"] },
  )
  return render(
    <QueryClientProvider client={trackClient(new QueryClient({ defaultOptions: { queries: { retry: false } } }))}>
      <TooltipProvider>
        <RouterProvider router={router} />
      </TooltipProvider>
    </QueryClientProvider>,
  )
}

const tiles = () => screen.queryAllByRole("button", { name: /^View thumbnail \d+ of \d+$/ })
const galleryImgs = (c: HTMLElement) => c.querySelectorAll('img[src*="gal/"]')

describe("moreCount", () => {
  it.each([
    [0, 0],
    [3, 0],
    [8, 0],
    [9, 2],
    [12, 5],
  ])("a set of %i images has +%i", (total, more) => expect(moreCount(total)).toBe(more))
})

describe("LibraryShowcaseCard mosaic", () => {
  it("12 images: 7 tiles and a +5 cell", async () => {
    const { container } = renderCard(makeItem({}, 12))
    await settleQueries()
    expect(tiles()).toHaveLength(7)
    expect(tiles()[2]).toHaveAccessibleName("View thumbnail 3 of 12")
    expect(screen.getByRole("button", { name: "View gallery" })).toHaveTextContent("+5")
    expect(galleryImgs(container)).toHaveLength(7)
  })

  it("exactly 8 images: 8 tiles and no +N", async () => {
    renderCard(makeItem({}, 8))
    await settleQueries()
    expect(tiles()).toHaveLength(8)
    expect(screen.queryByText(/^\+\d+$/)).toBeNull()
  })

  it("3 images: 3 tiles", async () => {
    renderCard(makeItem({}, 3))
    await settleQueries()
    expect(tiles()).toHaveLength(3)
    expect(screen.queryByText(/^\+\d+$/)).toBeNull()
  })

  it("uses the resized image URLs, not the originals", async () => {
    const { container } = renderCard(makeItem({}, 2))
    await settleQueries()
    const img = galleryImgs(container)[0]
    expect(img.getAttribute("srcset")).toMatch(/320w.*480w/)
  })

  it("no gallery images: a dashed box with the item's card still shown", async () => {
    renderCard(makeItem())
    await settleQueries()
    expect(screen.getByText("No gallery images")).toHaveClass("border-dashed")
    expect(screen.getByText("Clip")).toBeInTheDocument()
    expect(tiles()).toHaveLength(0)
  })

  it("the current thumbnail is the only gallery image: no preview, \"No other gallery images\"", async () => {
    renderCard(makeItem({ galleryCount: 1, thumbnailGalleryId: 5 }))
    await settleQueries()
    expect(screen.getByText("No other gallery images")).toHaveClass("border-dashed")
    expect(screen.queryByText("No gallery images")).toBeNull()
    expect(tiles()).toHaveLength(0)
  })

  it("an image item has no gallery, so it gets the dashed box", async () => {
    renderCard(makeItem({ mediaType: "image" }))
    await settleQueries()
    expect(screen.getByText("No gallery images")).toBeInTheDocument()
  })

  it("an audio item uses the same card", async () => {
    renderCard(makeItem({ mediaType: "audio", thumbnail: null as unknown as string }, 2))
    await settleQueries()
    expect(tiles()).toHaveLength(2)
  })

  it("a ghost shows a placeholder hero and no mosaic at all", async () => {
    const { container } = renderCard(makeItem({ status: "ghost", thumbnail: null as unknown as string }, 3))
    await settleQueries()
    expect(screen.getByText("Ghost item")).toBeInTheDocument()
    expect(tiles()).toHaveLength(0)
    expect(screen.queryByText("No gallery images")).toBeNull()
    expect(galleryImgs(container)).toHaveLength(0)
  })

  it("shows only the title and the artist as text", async () => {
    renderCard(makeItem({ tags: ["t1"], year: 1999 } as Partial<LibraryItem>, 1))
    await settleQueries()
    expect(screen.getByText("Clip")).toBeInTheDocument()
    expect(screen.getByText("Some Artist")).toBeInTheDocument()
    expect(screen.queryByText("t1")).toBeNull()
    expect(screen.queryByText("1999")).toBeNull()
  })
})

describe("LibraryShowcaseCard clicks", () => {
  it("a tile opens the viewer at that image, over the images the card shows", async () => {
    const user = userEvent.setup()
    renderCard(makeItem({}, 12))
    await settleQueries()
    await user.click(tiles()[2])
    const viewer = await screen.findByRole("dialog")
    expect(within(viewer).getByText("3 / 7")).toBeInTheDocument()
    expect(within(viewer).getByRole("img")).toHaveAttribute("src", expect.stringContaining("gal/3.jpg"))
  })

  it("the +N cell opens the item's thumbnail gallery dialog", async () => {
    const user = userEvent.setup()
    renderCard(makeItem({ title: "Gallery Item" }, 12))
    await settleQueries()
    await user.click(screen.getByRole("button", { name: "View gallery" }))
    expect(await screen.findByText(/Thumbnail gallery — Gallery Item/)).toBeInTheDocument()
  })

  it("ticking the checkbox selects the item and a click on a card then toggles it instead of opening a tile", async () => {
    const user = userEvent.setup()
    renderCard(makeItem({}, 3))
    await settleQueries()
    const box = screen.getByRole("checkbox", { name: "Select Clip" })
    await user.click(box)
    expect(box).toBeChecked()
    await user.click(tiles()[0])
    expect(screen.queryByRole("dialog")).toBeNull()
    // The click fell through to the card: it toggled the selection off.
    expect(box).not.toBeChecked()
  })

  it("the ⋮ menu offers the item actions", async () => {
    const user = userEvent.setup()
    renderCard(makeItem({}, 3))
    await settleQueries()
    await user.click(screen.getByRole("button", { name: "Actions" }))
    expect(await screen.findByRole("menuitem", { name: /Edit/ })).toBeInTheDocument()
  })
})

describe("LibraryShowcaseCard touch", () => {
  it("enlarges the checkbox, the ⋮ button and the tiles under pointer-coarse", async () => {
    renderCard(makeItem({}, 12))
    await settleQueries()
    expect(screen.getByRole("checkbox", { name: "Select Clip" })).toHaveClass("pointer-coarse:after:-inset-3.5")
    expect(screen.getByRole("button", { name: "Actions" })).toHaveClass("pointer-coarse:size-11")
    expect(tiles()[0]).toHaveClass("pointer-coarse:min-h-11")
    expect(screen.getByRole("button", { name: "View gallery" })).toHaveClass("pointer-coarse:min-h-11")
  })
})

describe("LibraryShowcaseCard private item", () => {
  const privateItem = () =>
    makeItem({ title: TITLE, blurred: true, artistId: 7, artistName: ARTIST }, 12)

  it("locked: masked text, no gallery image requested, nothing clickable, +5 still counted", async () => {
    const { container } = renderCard(privateItem())
    await settleQueries()
    expectControlsNamed(container)
    expectNoPrivateText(container, TITLE, ARTIST)
    expect(screen.getByRole("checkbox", { name: `Select ${hashText(TITLE)}` })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Reveal title" })).toHaveTextContent(hashText(TITLE))
    // Positive sentinel: the mosaic is rendered (the +5 count shows), yet no gallery image is in the DOM, as an <img> or anywhere.
    expect(screen.getByText("+5")).toBeInTheDocument()
    expect(container.innerHTML).not.toContain("gal/")
    expect(tiles()).toHaveLength(0)
    expect(screen.queryByRole("button", { name: /View gallery/ })).toBeNull()
  })

  it("revealed (click on the title): the real text and the real tiles", async () => {
    const user = userEvent.setup()
    const { container } = renderCard(privateItem())
    await settleQueries()
    await user.click(screen.getByRole("button", { name: "Reveal title" }))
    expect(await screen.findByText(TITLE)).toBeInTheDocument()
    await waitFor(() => expect(tiles()).toHaveLength(7))
    expect(galleryImgs(container)).toHaveLength(7)
    expect(screen.getByRole("button", { name: "View gallery" })).toBeInTheDocument()
    // The tiles' names stay generic.
    expect(tiles().every((t) => !t.getAttribute("aria-label")!.includes(TITLE))).toBe(true)
    // Hiding again takes the images away.
    await user.click(screen.getByRole("button", { name: "Hide title" }))
    await waitFor(() => expect(tiles()).toHaveLength(0))
    expect(container.innerHTML).not.toContain("gal/")
  })
})
