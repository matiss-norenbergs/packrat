import { useState } from "react"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { TooltipProvider } from "@/components/ui/tooltip"
import { noteDropdownSelect, resetFocusReturn } from "@/lib/focusReturn"
import type { LibraryItem, ThumbnailGalleryImage } from "@/types/api"
import { ThumbnailGalleryDialog } from "./ThumbnailGalleryDialog"

// The gallery hooks are replaced so a test controls the data and sees the mutation calls; the grid, tiles, selection
// and viewer are the real ones.
const gallery = vi.hoisted(() => ({
  data: undefined as { images: unknown[] } | undefined,
  isLoading: false,
  apply: { mutate: vi.fn(), isPending: false },
  remove: { mutate: vi.fn(), isPending: false },
  favorite: { mutate: vi.fn(), isPending: false },
  favorites: { mutate: vi.fn(), isPending: false },
}))
vi.mock("@/hooks/useThumbnailGallery", () => ({
  useThumbnailGallery: () => ({ data: gallery.data, isLoading: gallery.isLoading }),
  useApplyThumbnailFromGallery: () => gallery.apply,
  useDeleteThumbnailGalleryImages: () => gallery.remove,
  useSetThumbnailGalleryFavorite: () => gallery.favorite,
  useSetThumbnailGalleryFavorites: () => gallery.favorites,
}))
vi.mock("@/hooks/useSettings", () => ({ useSettings: () => ({ data: {} }) }))
// Counts renders of a tile (its caption renders once per tile render).
const dimensionRenders = vi.hoisted(() => ({ count: 0 }))
vi.mock("@/components/ThumbnailDimensionsValue", () => ({
  ThumbnailDimensionsValue: () => {
    dimensionRenders.count++
    return null
  },
}))

// Radix Select (the sort and filter pickers) calls these; jsdom has neither.
Element.prototype.scrollIntoView ??= () => {}
Element.prototype.hasPointerCapture ??= () => false
Element.prototype.releasePointerCapture ??= () => {}

const item = { id: 7, title: "Some video" } as LibraryItem

function image(id: number, over: Partial<ThumbnailGalleryImage> = {}): ThumbnailGalleryImage {
  return { id, imagePath: `g/${id}.jpg`, width: 1280, height: 720, timestampSeconds: null, isFavorite: false, createdAt: "", enhancedMode: null, ...over }
}

// Displayed order under the default sort (frame time ascending, then date saved): 2, 5, 4, 1, 3.
const IMAGES = [
  image(1, { timestampSeconds: 30 }),
  image(2, { timestampSeconds: 10 }),
  image(3),
  image(4, { timestampSeconds: 20, isFavorite: true }),
  image(5, { timestampSeconds: 10 }),
]
const DEFAULT_ORDER = [2, 5, 4, 1, 3]

function renderDialog(libraryItem: LibraryItem = item) {
  const user = userEvent.setup()
  const ui = (it: LibraryItem) => (
    <TooltipProvider>
      <ThumbnailGalleryDialog item={it} open onOpenChange={() => {}} />
    </TooltipProvider>
  )
  const { rerender } = render(ui(libraryItem))
  return Object.assign(user, { rerenderItem: (it: LibraryItem) => rerender(ui(it)) })
}

// The ids of the tiles in the order they are in the DOM.
const tileIds = () => screen.getAllByAltText("Saved thumbnail").map((img) => Number(/g\/(\d+)\.jpg/.exec(decodeURIComponent(img.getAttribute("src") ?? ""))?.[1]))
const region = () => document.querySelector<HTMLElement>("[data-focus-region]")!
// In manage mode every tile is a checkbox, in displayed order.
const manageTiles = () => screen.getAllByRole("checkbox")
const selectedIds = () => manageTiles().flatMap((tile, i) => (tile.getAttribute("aria-checked") === "true" ? [DEFAULT_ORDER[i]] : []))

beforeEach(() => {
  gallery.data = { images: IMAGES }
  gallery.isLoading = false
  for (const m of [gallery.apply, gallery.remove, gallery.favorite, gallery.favorites]) {
    m.mutate.mockReset()
    m.isPending = false
  }
})

describe("states", () => {
  it("shows skeletons while loading, and neither tiles nor an empty message", () => {
    gallery.data = undefined
    gallery.isLoading = true
    renderDialog()
    expect(region().querySelectorAll('[data-slot="skeleton"]')).toHaveLength(4)
    expect(screen.queryByAltText("Saved thumbnail")).not.toBeInTheDocument()
    expect(screen.queryByText(/No images/)).not.toBeInTheDocument()
  })

  it("says nothing is saved yet for an empty gallery", () => {
    gallery.data = { images: [] }
    renderDialog()
    expect(screen.getByText(/No images saved yet — use "Save in Thumbnail Gallery"/)).toBeInTheDocument()
    expect(screen.queryByText("No images match this filter.")).not.toBeInTheDocument()
  })

  it("says no images match when the filter hides them all", async () => {
    gallery.data = { images: [image(1), image(2)] }
    const user = renderDialog()
    await user.click(screen.getByRole("combobox", { name: "Filter gallery" }))
    await user.click(await screen.findByRole("option", { name: "Favorites only" }))
    expect(await screen.findByText("No images match this filter.")).toBeInTheDocument()
    expect(screen.queryByText(/No images saved yet/)).not.toBeInTheDocument()
    expect(screen.queryByAltText("Saved thumbnail")).not.toBeInTheDocument()
  })
})

describe("order, filter and scroll", () => {
  it("renders the tiles in the sorted order, not the API order", () => {
    renderDialog()
    expect(tileIds()).toEqual(DEFAULT_ORDER)
  })

  it("reorders and goes back to the top when the direction changes", async () => {
    const user = renderDialog()
    region().scrollTop = 200
    await user.click(screen.getByRole("button", { name: "Ascending" }))
    expect(tileIds()).toEqual([1, 4, 5, 2, 3]) // descending: 30, 20, 10 (newest id first), the untimed one still last
    expect(region().scrollTop).toBe(0)
  })

  it("filters and goes back to the top when the filter changes", async () => {
    const user = renderDialog()
    region().scrollTop = 200
    await user.click(screen.getByRole("combobox", { name: "Filter gallery" }))
    await user.click(await screen.findByRole("option", { name: "Favorites only" }))
    expect(tileIds()).toEqual([4])
    expect(region().scrollTop).toBe(0)
  })

  it("goes back to the top when the sort changes", async () => {
    const user = renderDialog()
    region().scrollTop = 200
    await user.click(screen.getByRole("combobox", { name: "Sort gallery" }))
    await user.click(await screen.findByRole("option", { name: "Date saved" }))
    expect(tileIds()).toEqual([5, 4, 3, 2, 1]) // newest saved first
    expect(region().scrollTop).toBe(0)
  })

  it("keeps the scroll when only the selection changes", async () => {
    const user = renderDialog()
    await user.click(screen.getByRole("switch"))
    region().scrollTop = 200
    await user.click(manageTiles()[1])
    expect(selectedIds()).toEqual([5]) // positive sentinel: the click was handled
    expect(region().scrollTop).toBe(200)
  })
})

describe("manage mode", () => {
  async function manage() {
    const user = renderDialog()
    await user.click(screen.getByRole("switch"))
    return user
  }

  it("toggles a tile on click", async () => {
    const user = await manage()
    await user.click(manageTiles()[0])
    expect(selectedIds()).toEqual([2])
    expect(screen.getByText("1 selected")).toBeInTheDocument()
    await user.click(manageTiles()[0])
    expect(selectedIds()).toEqual([])
    expect(screen.getByText("0 selected")).toBeInTheDocument()
  })

  it("selects the range between two tiles on shift-click, in displayed order", async () => {
    const user = await manage()
    await user.click(manageTiles()[1])
    await user.keyboard("{Shift>}")
    await user.click(manageTiles()[3])
    await user.keyboard("{/Shift}")
    expect(selectedIds()).toEqual([5, 4, 1])
    expect(screen.getByText("3 selected")).toBeInTheDocument()
  })

  it("selects a backwards range too", async () => {
    const user = await manage()
    await user.click(manageTiles()[3])
    await user.keyboard("{Shift>}")
    await user.click(manageTiles()[1])
    await user.keyboard("{/Shift}")
    expect(selectedIds()).toEqual([5, 4, 1])
  })

  it("toggles with Space and Enter", async () => {
    const user = await manage()
    manageTiles()[2].focus()
    await user.keyboard(" ")
    expect(selectedIds()).toEqual([4])
    await user.keyboard("{Enter}")
    expect(selectedIds()).toEqual([])
    await user.keyboard("{Enter}")
    expect(selectedIds()).toEqual([4])
  })

  it("selects all and clears", async () => {
    const user = await manage()
    await user.click(screen.getByRole("button", { name: "Select all" }))
    expect(selectedIds()).toEqual(DEFAULT_ORDER)
    expect(screen.getByText("5 selected")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Deselect all" }))
    expect(selectedIds()).toEqual([])
    expect(screen.getByText("0 selected")).toBeInTheDocument()
  })

  it("does not open the viewer, and leaves the hover buttons out", async () => {
    const user = await manage()
    await user.click(manageTiles()[0])
    expect(screen.getAllByRole("checkbox")).toHaveLength(5) // still one dialog, no viewer
    expect(screen.queryByRole("button", { name: "Set as thumbnail" })).not.toBeInTheDocument()
  })
})

describe("viewing and per-tile actions", () => {
  it("opens the viewer at the clicked tile's place in the displayed list", async () => {
    const user = renderDialog()
    await user.click(screen.getAllByAltText("Saved thumbnail")[3]) // displayed 4th: image id 1
    expect(await screen.findByText(/^4 \/ 5/)).toBeInTheDocument()
    await user.keyboard("{ArrowRight}")
    expect(await screen.findByText(/^5 \/ 5/)).toBeInTheDocument()
  })

  it("opens the viewer at the right index after a re-sort", async () => {
    const user = renderDialog()
    await user.click(screen.getByRole("button", { name: "Ascending" }))
    await user.click(screen.getAllByAltText("Saved thumbnail")[0]) // descending: first is id 1
    expect(await screen.findByText(/^1 \/ 5/)).toBeInTheDocument()
  })

  it("sets the clicked tile as the thumbnail", async () => {
    const user = renderDialog()
    await user.click(screen.getAllByRole("button", { name: "Set as thumbnail" })[1]) // displayed 2nd: id 5
    expect(gallery.apply.mutate).toHaveBeenCalledExactlyOnceWith({ id: 7, galleryId: 5 })
  })

  it("favorites a tile, and unfavorites a favorite", async () => {
    const user = renderDialog()
    await user.click(screen.getAllByRole("button", { name: "Add to favorites" })[0]) // id 2
    expect(gallery.favorite.mutate).toHaveBeenLastCalledWith({ id: 7, galleryId: 2, isFavorite: true })
    await user.click(screen.getByRole("button", { name: "Remove from favorites" })) // id 4
    expect(gallery.favorite.mutate).toHaveBeenLastCalledWith({ id: 7, galleryId: 4, isFavorite: false })
    expect(gallery.favorite.mutate).toHaveBeenCalledTimes(2)
  })

  it("asks before removing a tile, and removes it on confirm", async () => {
    const user = renderDialog()
    await user.click(screen.getAllByRole("button", { name: "Remove from gallery" })[2]) // id 4
    const confirm = await screen.findByRole("alertdialog")
    expect(within(confirm).getByText("Remove this image from the gallery?")).toBeInTheDocument()
    expect(gallery.remove.mutate).not.toHaveBeenCalled()
    await user.click(within(confirm).getByRole("button", { name: "Remove" }))
    expect(gallery.remove.mutate).toHaveBeenCalledExactlyOnceWith({ id: 7, galleryIds: [4] })
  })

  it("does not remove when the confirmation is cancelled", async () => {
    const user = renderDialog()
    await user.click(screen.getAllByRole("button", { name: "Remove from gallery" })[0])
    const confirm = await screen.findByRole("alertdialog")
    await user.click(within(confirm).getByRole("button", { name: "Cancel" }))
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument() // sentinel: the dialog closed
    expect(gallery.remove.mutate).not.toHaveBeenCalled()
  })
})

describe("keyboard", () => {
  // A tile's image is its "view" button outside manage mode; n is its 1-based place in the displayed list.
  const view = (n: number) => screen.getByRole("button", { name: `View thumbnail ${n}` })
  const viewer = () => screen.queryByTestId("image-viewer")
  const counter = () => screen.getByTestId("image-viewer-counter").textContent

  it("names each tile image by its place, never by the item's title", () => {
    renderDialog()
    const views = screen.getAllByRole("button", { name: /^View thumbnail \d+$/ })
    expect(views.map((v) => v.getAttribute("aria-label"))).toEqual(["View thumbnail 1", "View thumbnail 2", "View thumbnail 3", "View thumbnail 4", "View thumbnail 5"])
    expect(views[0]).toHaveAttribute("tabindex", "0")
    expect(views[0].tagName).toBe("IMG") // the image itself: its box, object-fit and lazy loading are unchanged
    expect(views[0]).toHaveAttribute("loading", "lazy")
    expect(views[0]).toHaveClass("aspect-video", "w-full", "object-cover", "cursor-zoom-in")
    for (const v of views) expect(v.getAttribute("aria-label")).not.toContain(item.title)
  })

  it("Tab reaches the image first, then the tile's hover buttons, then the next tile", async () => {
    const user = renderDialog()
    for (let i = 0; i < 40 && document.activeElement !== view(1); i++) await user.tab()
    expect(view(1)).toHaveFocus()
    const tile = view(1).parentElement!
    await user.tab()
    expect(within(tile).getByRole("button", { name: "Set as thumbnail" })).toHaveFocus()
    await user.tab()
    expect(within(tile).getByRole("button", { name: "Add to favorites" })).toHaveFocus()
    await user.tab()
    const remove = within(tile).getByRole("button", { name: "Remove from gallery" })
    expect(remove).toHaveFocus()
    // Hidden until hover, but shown on keyboard focus.
    expect(remove).toHaveClass("opacity-0", "group-hover:opacity-100", "focus-visible:opacity-100")
    await user.tab()
    expect(view(2)).toHaveFocus()
  })

  it.each([
    ["Enter", "{Enter}"],
    ["Space", " "],
  ])("%s opens the viewer at that tile's place", async (_, key) => {
    const user = renderDialog()
    view(4).focus()
    await user.keyboard(key)
    expect(await screen.findByText(/^4 \/ 5/)).toBeInTheDocument()
  })

  it("Space does not scroll the dialog (its default is prevented), and other keys do nothing", () => {
    renderDialog()
    expect(fireEvent.keyDown(view(2), { key: "a" })).toBe(true) // not prevented
    expect(viewer()).toBeNull() // sentinel for the next line: the viewer only opens on Enter / Space
    expect(fireEvent.keyDown(view(2), { key: " " })).toBe(false) // prevented: no page / dialog scroll
    expect(viewer()).not.toBeNull()
  })

  it.each([
    ["Escape", async (user: ReturnType<typeof userEvent.setup>) => user.keyboard("{Escape}")],
    ["the Close button", async (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByRole("button", { name: "Close" }))],
    ["a background click", async (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByTestId("image-viewer-stage"))],
  ])("closing the viewer with %s returns focus to the tile image that opened it", async (_, close) => {
    const user = renderDialog()
    const opener = view(3)
    opener.focus()
    await user.keyboard("{Enter}")
    expect(await screen.findByText(/^3 \/ 5/)).toBeInTheDocument()
    expect(opener).not.toHaveFocus() // sentinel: focus moved into the viewer
    await close(user)
    await waitFor(() => expect(viewer()).toBeNull())
    await waitFor(() => expect(opener).toHaveFocus())
  })

  it("a mouse click on a tile also returns focus to it when the viewer closes", async () => {
    const user = renderDialog()
    await user.click(view(2))
    expect(await screen.findByText(/^2 \/ 5/)).toBeInTheDocument()
    await user.keyboard("{Escape}")
    await waitFor(() => expect(view(2)).toHaveFocus())
  })

  it("a tile opened right after the gallery was chosen from a menu still gets focus back (not the menu's trigger)", async () => {
    // The item's "⋮" menu: choosing "View Gallery…" leaves a pending focus origin (the trigger) for 1.5 s.
    document.body.insertAdjacentHTML("beforeend", '<button id="actions">Actions</button><div role="menu" aria-labelledby="actions"><div role="menuitem" id="view-gallery">View Gallery…</div></div>')
    try {
      noteDropdownSelect(document.getElementById("view-gallery"))
      const user = renderDialog()
      const opener = view(2)
      opener.focus()
      await user.keyboard("{Enter}") // well inside the 1.5 s
      expect(await screen.findByText(/^2 \/ 5/)).toBeInTheDocument()
      await user.keyboard("{Escape}")
      await waitFor(() => expect(viewer()).toBeNull())
      await waitFor(() => expect(opener).toHaveFocus())
    } finally {
      document.getElementById("actions")?.remove()
      document.querySelector("[role=menu][aria-labelledby=actions]")?.remove()
      resetFocusReturn()
    }
  })

  it("a tap that does not focus the image still returns focus to its tile", async () => {
    const user = renderDialog()
    const opener = view(4)
    fireEvent.click(opener) // a bare click event: no pointerdown, so nothing focuses the <img> on the way
    expect(await screen.findByText(/^4 \/ 5/)).toBeInTheDocument()
    await user.keyboard("{Escape}")
    await waitFor(() => expect(viewer()).toBeNull())
    await waitFor(() => expect(opener).toHaveFocus())
  })

  it("after a remove from the viewer, focus still returns to the opener tile", async () => {
    const user = renderDialog()
    view(2).focus()
    await user.keyboard("{Enter}")
    expect(await screen.findByText(/^2 \/ 5/)).toBeInTheDocument()
    await user.click(within(screen.getByTestId("image-viewer")).getByRole("button", { name: "Remove from gallery" }))
    const confirm = await screen.findByRole("alertdialog")
    await user.click(within(confirm).getByRole("button", { name: "Cancel" }))
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument())
    expect(viewer()).not.toBeNull() // Cancel closes only the confirmation
    // Focus is back on the viewer's Remove button, whose tooltip the first Escape dismisses; the second closes the viewer.
    await waitFor(() => expect(within(screen.getByTestId("image-viewer")).getByRole("button", { name: "Remove from gallery" })).toHaveFocus())
    await user.keyboard("{Escape}")
    await waitFor(() => expect(screen.queryByRole("tooltip")).not.toBeInTheDocument())
    await user.keyboard("{Escape}")
    await waitFor(() => expect(viewer()).toBeNull())
    await waitFor(() => expect(view(2)).toHaveFocus())
  })

  it("when the opener tile was removed, focus goes to the gallery's grid region", async () => {
    const user = userEvent.setup()
    // A new element each time, so the rerender reaches the dialog (an identical element would bail out).
    const ui = () => (
      <TooltipProvider>
        <ThumbnailGalleryDialog item={item} open onOpenChange={() => {}} />
      </TooltipProvider>
    )
    const { rerender } = render(ui())
    view(2).focus() // displayed 2nd: id 5
    await user.keyboard("{Enter}")
    expect(await screen.findByText(/^2 \/ 5/)).toBeInTheDocument()
    gallery.data = { images: IMAGES.filter((img) => img.id !== 5) } // removed (the server answered the delete)
    rerender(ui())
    await waitFor(() => expect(counter()).toMatch(/^2 \/ 4/)) // sentinel: the viewer moved on to the next image
    await user.keyboard("{Escape}")
    await waitFor(() => expect(viewer()).toBeNull())
    await waitFor(() => expect(region()).toHaveFocus())
  })

  it("manage mode keeps the tiles as checkboxes: no view buttons, Enter toggles instead of opening", async () => {
    const user = renderDialog()
    await user.click(screen.getByRole("switch"))
    expect(screen.queryAllByRole("button", { name: /^View thumbnail/ })).toHaveLength(0)
    expect(screen.getAllByAltText("Saved thumbnail")[0]).not.toHaveAttribute("tabindex")
    manageTiles()[1].focus()
    await user.keyboard("{Enter}")
    expect(selectedIds()).toEqual([5])
    expect(viewer()).toBeNull()
  })
})

describe("focus around the remove confirmation and the dialog itself", () => {
  const view = (n: number) => screen.getByRole("button", { name: `View thumbnail ${n}` })
  const viewer = () => screen.queryByTestId("image-viewer")
  const viewerRemove = () => within(screen.getByTestId("image-viewer")).getByRole("button", { name: "Remove from gallery" })

  // The viewer open on the 2nd displayed image, its Remove button focused and pressed with the keyboard.
  async function openConfirmFromViewer(user: ReturnType<typeof userEvent.setup>) {
    view(2).focus()
    await user.keyboard("{Enter}")
    expect(await screen.findByText(/^2 \/ 5/)).toBeInTheDocument()
    viewerRemove().focus()
    await user.keyboard("{Enter}")
    const confirm = await screen.findByRole("alertdialog")
    expect(within(confirm).getByRole("button", { name: "Cancel" })).toHaveFocus() // sentinel: focus moved into the confirm
    return confirm
  }

  it.each([
    ["Cancel", async (user: ReturnType<typeof userEvent.setup>) => user.keyboard("{Enter}")], // Enter on the focused Cancel
    ["Escape", async (user: ReturnType<typeof userEvent.setup>) => user.keyboard("{Escape}")],
  ])("%s on the confirm opened from the viewer returns focus to the viewer's Remove button", async (_, dismiss) => {
    const user = renderDialog()
    await openConfirmFromViewer(user)
    await dismiss(user)
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument())
    expect(viewer()).not.toBeNull() // only the confirm closed
    await waitFor(() => expect(viewerRemove()).toHaveFocus())
    expect(gallery.remove.mutate).not.toHaveBeenCalled()
  })

  it("a confirmed remove from the viewer leaves focus inside the viewer, never on <body>", async () => {
    const user = renderDialog()
    const confirm = await openConfirmFromViewer(user)
    await user.click(within(confirm).getByRole("button", { name: "Remove" }))
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument())
    expect(gallery.remove.mutate).toHaveBeenCalledWith({ id: 7, galleryIds: [5] }) // sentinel: the delete was sent
    await waitFor(() => expect(screen.getByTestId("image-viewer")).toHaveFocus())
    expect(document.activeElement).not.toBe(document.body)
  })

  it("Cancel on the confirm opened from a tile's Remove returns focus to that button", async () => {
    const user = renderDialog()
    const remove = within(view(3).parentElement!).getByRole("button", { name: "Remove from gallery" })
    remove.focus()
    await user.keyboard("{Enter}")
    expect(await screen.findByRole("alertdialog")).toBeInTheDocument()
    await user.keyboard("{Escape}")
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument())
    await waitFor(() => expect(remove).toHaveFocus())
  })

  it("opening moves focus into the dialog, and closing returns it to the menu trigger it came from", async () => {
    // The item's "⋮" menu: choosing "View Gallery…" leaves the trigger as the pending focus origin (lib/focusReturn).
    document.body.insertAdjacentHTML("beforeend", '<button id="actions">Actions</button><div role="menu" aria-labelledby="actions"><div role="menuitem" id="view-gallery">View Gallery…</div></div>')
    const trigger = document.getElementById("actions")!
    function Host() {
      const [open, setOpen] = useState(false)
      return (
        <TooltipProvider>
          <button type="button" onClick={() => {
            noteDropdownSelect(document.getElementById("view-gallery"))
            setOpen(true)
          }}>
            open gallery
          </button>
          <ThumbnailGalleryDialog item={item} open={open} onOpenChange={setOpen} />
        </TooltipProvider>
      )
    }
    try {
      const user = userEvent.setup()
      render(<Host />)
      trigger.focus()
      fireEvent.click(screen.getByRole("button", { name: "open gallery" })) // no focus move: the trigger keeps it, as a real menu leaves it
      const dialog = await screen.findByRole("dialog")
      await waitFor(() => expect(dialog).toHaveFocus())
      expect(screen.queryByRole("tooltip")).not.toBeInTheDocument() // opening popped no tooltip (focus is on no control)
      await user.tab()
      expect(screen.getByRole("button", { name: "About this gallery" })).toHaveFocus() // Tab walks the dialog, not the page behind
      await user.keyboard("{Escape}") // dismisses the focused button's tooltip
      await waitFor(() => expect(screen.queryByRole("tooltip")).not.toBeInTheDocument())
      await user.keyboard("{Escape}")
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
      await waitFor(() => expect(trigger).toHaveFocus())
    } finally {
      document.getElementById("actions")?.remove()
      document.querySelector("[role=menu][aria-labelledby=actions]")?.remove()
      resetFocusReturn()
    }
  })
})

describe("renderItem stability", () => {
  it("re-renders only the tile whose selection changed", async () => {
    const user = renderDialog()
    await user.click(screen.getByRole("switch")) // manage mode: every tile re-renders once
    const afterModeChange = dimensionRenders.count
    await user.click(manageTiles()[0])
    expect(selectedIds()).toEqual([2]) // sentinel: the click was handled
    expect(dimensionRenders.count - afterModeChange).toBe(1)
  })
})

describe("current thumbnail marker", () => {
  const withCurrent = (id: number | null) => ({ ...item, thumbnailGalleryId: id }) as LibraryItem
  const chips = () => screen.queryAllByText("Current thumbnail")

  it("rings and labels only the tile whose id is the item's thumbnailGalleryId", () => {
    renderDialog(withCurrent(4))
    // Displayed order 2, 5, 4, 1, 3: the third tile is image 4.
    const tiles = screen.getAllByRole("button", { name: /^View thumbnail/ })
    expect(tiles.map((t) => t.getAttribute("aria-label"))).toEqual([
      "View thumbnail 1",
      "View thumbnail 2",
      "View thumbnail 3 (current thumbnail)",
      "View thumbnail 4",
      "View thumbnail 5",
    ])
    expect(chips()).toHaveLength(1)
    const ring = tiles[2].closest(".ring-ring")
    expect(ring).not.toBeNull()
    expect(document.querySelectorAll(".ring-ring")).toHaveLength(1)
    // Not hover-only: no opacity-0 on the chip or its wrapper.
    expect(chips()[0].closest("[class*=opacity-0]")).toBeNull()
  })

  it.each([null, undefined, 99])("marks nothing for %s", (id) => {
    renderDialog(id === undefined ? item : withCurrent(id))
    // Sentinel: the tiles rendered.
    expect(screen.getAllByRole("button", { name: /^View thumbnail/ })).toHaveLength(5)
    expect(chips()).toHaveLength(0)
    expect(screen.queryByLabelText(/current thumbnail/)).toBeNull()
  })

  it("names the marked tile in manage mode through its content, and follows a changed item", async () => {
    const user = renderDialog(withCurrent(2))
    await user.click(screen.getByRole("switch"))
    expect(within(manageTiles()[0]).getByText("Current thumbnail")).toBeInTheDocument()
    expect(chips()).toHaveLength(1)

    user.rerenderItem(withCurrent(null)) // e.g. the highlighted image was deleted and the item refetched
    await waitFor(() => expect(chips()).toHaveLength(0))
    expect(manageTiles()).toHaveLength(5)
  })

  it("keeps the selection ring on a tile that is both selected and current", async () => {
    const user = renderDialog(withCurrent(2))
    await user.click(screen.getByRole("switch"))
    const [current, other] = manageTiles() // displayed order 2, 5, ...: the first tile is image 2
    expect(current).toHaveClass("ring-ring")
    expect(current).not.toHaveClass("outline-ring")

    await user.click(current)
    await user.click(other)
    expect(selectedIds()).toEqual([2, 5]) // sentinel: both clicks were handled
    // ring-primary and ring-ring are both ring colors (the last class wins), so the current marker moves to an outline.
    expect(current).toHaveClass("ring-primary", "outline-ring")
    expect(current).not.toHaveClass("ring-ring")
    expect(other).toHaveClass("ring-primary")
    expect(other).not.toHaveClass("outline-ring")
  })

  it("shows the chip in the viewer for the current image only", async () => {
    const user = renderDialog(withCurrent(5))
    await user.click(screen.getAllByAltText("Saved thumbnail")[0]) // image 2
    const viewer = await screen.findByTestId("image-viewer")
    expect(within(viewer).queryByText("Current thumbnail")).toBeNull()
    expect(within(viewer).getByText(/^1 \/ 5/)).toBeInTheDocument() // sentinel: the viewer is on the first image
    expect(viewer.querySelector("img")).toHaveAttribute("alt", "Saved thumbnail")

    await user.keyboard("{ArrowRight}") // image 5
    expect(await within(viewer).findByText(/^2 \/ 5/)).toBeInTheDocument()
    expect(within(viewer).getByText("Current thumbnail")).toBeInTheDocument()
    expect(viewer.querySelector("img")).toHaveAttribute("alt", "Saved thumbnail (current thumbnail)")
  })

  it("re-renders only the tiles whose current flag changed", async () => {
    const user = renderDialog(withCurrent(2))
    expect(chips()).toHaveLength(1)
    const before = dimensionRenders.count
    user.rerenderItem(withCurrent(4)) // 2 loses it, 4 gains it; the other three keep equal props
    await waitFor(() => expect(screen.getByRole("button", { name: "View thumbnail 3 (current thumbnail)" })).toBeInTheDocument())
    expect(dimensionRenders.count - before).toBe(2)
  })
})
