import { useState } from "react"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { TooltipProvider } from "@/components/ui/tooltip"
import { imageUrl } from "@/lib/api"
import { flushTasks } from "@/test/settle"
import type { LibraryItem, ThumbnailGalleryImage } from "@/types/api"
import { ThumbnailGalleryDialog } from "./ThumbnailGalleryDialog"
import { ThumbnailGalleryViewerDialog } from "./ThumbnailGalleryViewerDialog"

// The integration tests use the real ThumbnailGalleryDialog (its delete confirmation is the parent's AlertDialog); its
// data comes from a tiny store, so a confirmed delete shrinks the list the way the real query refetch does.
const store = vi.hoisted(() => ({
  images: [] as unknown[],
  listeners: new Set<() => void>(),
  snapshot: { images: [] as unknown[] },
  set(images: unknown[]) {
    this.images = images
    this.snapshot = { images }
    for (const l of this.listeners) l()
  },
  apply: { mutate: (() => {}) as (v: unknown) => void, isPending: false },
  remove: { mutate: (() => {}) as (v: { galleryIds: number[] }) => void, isPending: false },
  favorite: { mutate: (() => {}) as (v: unknown) => void, isPending: false },
  favorites: { mutate: (() => {}) as (v: unknown) => void, isPending: false },
}))
vi.mock("@/hooks/useThumbnailGallery", async () => {
  const { useSyncExternalStore } = await import("react")
  const subscribe = (l: () => void) => {
    store.listeners.add(l)
    return () => void store.listeners.delete(l)
  }
  return {
    useThumbnailGallery: () => ({ data: useSyncExternalStore(subscribe, () => store.snapshot), isLoading: false }),
    useApplyThumbnailFromGallery: () => store.apply,
    useDeleteThumbnailGalleryImages: () => store.remove,
    useSetThumbnailGalleryFavorite: () => store.favorite,
    useSetThumbnailGalleryFavorites: () => store.favorites,
  }
})
vi.mock("@/hooks/useSettings", () => ({ useSettings: () => ({ data: {} }) }))

// Radix Select (the gallery's sort and filter pickers) calls these; jsdom has neither.
Element.prototype.scrollIntoView ??= () => {}
Element.prototype.hasPointerCapture ??= () => false
Element.prototype.releasePointerCapture ??= () => {}

// jsdom has no PointerEvent: a MouseEvent that also carries pointerId / pointerType, so a touch tap is told from a click.
beforeAll(() => {
  if (typeof window.PointerEvent === "undefined") {
    class PointerEventPolyfill extends MouseEvent {
      pointerId: number
      pointerType: string
      constructor(type: string, init: MouseEventInit & { pointerId?: number; pointerType?: string } = {}) {
        super(type, init)
        this.pointerId = init.pointerId ?? 1
        this.pointerType = init.pointerType ?? "mouse"
      }
    }
    window.PointerEvent = PointerEventPolyfill as unknown as typeof PointerEvent
  }
})

function image(id: number, over: Partial<ThumbnailGalleryImage> = {}): ThumbnailGalleryImage {
  return { id, imagePath: `g/${id}.jpg`, width: 1280, height: 720, timestampSeconds: null, isFavorite: false, createdAt: "", enhancedMode: null, ...over }
}

const viewer = () => screen.getByTestId("image-viewer")
const queryViewer = () => screen.queryByTestId("image-viewer")
const viewerSrc = () => viewer().querySelector("img")?.getAttribute("src")
const counter = () => screen.queryByTestId("image-viewer-counter")?.textContent ?? null
const inViewer = (name: string) => within(viewer()).getByRole("button", { name })

describe("ThumbnailGalleryViewerDialog", () => {
  const handlers = () => ({ onSetAsThumbnail: vi.fn(), onDelete: vi.fn(), onToggleFavorite: vi.fn(), onOpenChange: vi.fn() })

  function Harness({
    images,
    initialIndex = 0,
    isApplying = false,
    fns,
  }: {
    images: ThumbnailGalleryImage[]
    initialIndex?: number
    isApplying?: boolean
    fns: ReturnType<typeof handlers>
  }) {
    const [open, setOpen] = useState(true)
    return (
      <TooltipProvider>
        <span data-testid="open-state">{open ? "open" : "closed"}</span>
        {/* Stands in for the parent's confirm dialog: an element outside the viewer's DOM subtree. */}
        <button data-testid="outside">outside</button>
        <ThumbnailGalleryViewerDialog
          images={images}
          initialIndex={initialIndex}
          open={open}
          onOpenChange={(o) => {
            fns.onOpenChange(o)
            setOpen(o)
          }}
          isApplying={isApplying}
          onSetAsThumbnail={fns.onSetAsThumbnail}
          onDelete={fns.onDelete}
          onToggleFavorite={fns.onToggleFavorite}
        />
      </TooltipProvider>
    )
  }

  const THREE = [image(1, { timestampSeconds: 12.345 }), image(2, { isFavorite: true }), image(3, { width: null, height: null })]

  it("opens at initialIndex on the original gallery file, with a generic label", () => {
    render(<Harness images={THREE} initialIndex={1} fns={handlers()} />)
    expect(screen.getByRole("dialog", { name: "Thumbnail gallery" })).toBe(viewer())
    expect(counter()).toBe("2 / 3")
    expect(viewerSrc()).toBe(imageUrl("g/2.jpg"))
    expect(viewer().querySelector("img")).toHaveAttribute("alt", "Saved thumbnail")
  })

  it("captions the size and the frame time when known, and leaves out what is missing", async () => {
    const user = userEvent.setup()
    render(<Harness images={THREE} fns={handlers()} />)
    expect(within(viewer()).getByText("1280×720 — frame at 0:12.345")).toBeInTheDocument()

    await user.keyboard("{ArrowRight}")
    expect(counter()).toBe("2 / 3")
    expect(within(viewer()).getByText("1280×720")).toBeInTheDocument()
    expect(within(viewer()).queryByText(/frame at/)).toBeNull()

    // No size and no frame time: no caption at all, only the counter (the sentinel that the bar rendered).
    await user.keyboard("{ArrowRight}")
    expect(counter()).toBe("3 / 3")
    expect(within(viewer()).queryByText(/×|frame at/)).toBeNull()
  })

  it("shows the counter only for more than one image, and only once", () => {
    const { unmount } = render(<Harness images={THREE} fns={handlers()} />)
    expect(within(viewer()).getAllByText(/\d \/ \d/)).toHaveLength(1)
    unmount()

    render(<Harness images={[image(1)]} fns={handlers()} />)
    expect(within(viewer()).getByText("1280×720")).toBeInTheDocument() // sentinel: the bar is there
    expect(counter()).toBeNull()
    expect(within(viewer()).queryByText(/\d \/ \d/)).toBeNull()
  })

  it("sets the current image as the thumbnail, and is disabled while one is being applied", async () => {
    const user = userEvent.setup()
    const fns = handlers()
    const { rerender } = render(<Harness images={THREE} initialIndex={2} fns={fns} />)
    await user.click(inViewer("Set as thumbnail"))
    expect(fns.onSetAsThumbnail).toHaveBeenCalledExactlyOnceWith(3)

    rerender(<Harness images={THREE} initialIndex={2} isApplying fns={fns} />)
    expect(inViewer("Set as thumbnail")).toBeDisabled()
  })

  it("the heart follows isFavorite and toggles it", async () => {
    const user = userEvent.setup()
    const fns = handlers()
    render(<Harness images={THREE} fns={fns} />)
    const add = inViewer("Add to favorites")
    expect(add.querySelector("svg")).not.toHaveClass("fill-current")
    await user.click(add)
    expect(fns.onToggleFavorite).toHaveBeenLastCalledWith(1, true)

    await user.keyboard("{ArrowRight}")
    const remove = inViewer("Remove from favorites")
    expect(remove.querySelector("svg")).toHaveClass("fill-current")
    await user.click(remove)
    expect(fns.onToggleFavorite).toHaveBeenLastCalledWith(2, false)
    expect(fns.onToggleFavorite).toHaveBeenCalledTimes(2)
  })

  it("Remove from gallery asks the parent to delete the current image", async () => {
    const user = userEvent.setup()
    const fns = handlers()
    render(<Harness images={THREE} initialIndex={1} fns={fns} />)
    await user.click(inViewer("Remove from gallery"))
    expect(fns.onDelete).toHaveBeenCalledExactlyOnceWith(2)
  })

  it("Enter and Space activate a focused action button (the viewer does not eat them)", async () => {
    const user = userEvent.setup()
    const fns = handlers()
    render(<Harness images={THREE} fns={fns} />)
    inViewer("Add to favorites").focus()
    await user.keyboard("{Enter}")
    expect(fns.onToggleFavorite).toHaveBeenCalledExactlyOnceWith(1, true)
    inViewer("Remove from gallery").focus()
    await user.keyboard(" ")
    expect(fns.onDelete).toHaveBeenCalledExactlyOnceWith(1)
    expect(counter()).toBe("1 / 3")
  })

  it("the arrow keys keep working after an action button was clicked", async () => {
    const user = userEvent.setup()
    render(<Harness images={THREE} fns={handlers()} />)
    await user.click(inViewer("Add to favorites"))
    expect(inViewer("Add to favorites")).toHaveFocus()
    await user.keyboard("{ArrowRight}")
    expect(counter()).toBe("2 / 3")
    await user.keyboard("{ArrowLeft}")
    expect(counter()).toBe("1 / 3")
  })

  it("the arrow keys keep working when the focused Set as thumbnail button gets disabled", async () => {
    const user = userEvent.setup()
    const fns = handlers()
    const { rerender } = render(<Harness images={THREE} fns={fns} />)
    await user.click(inViewer("Set as thumbnail"))
    rerender(<Harness images={THREE} isApplying fns={fns} />)
    // What a browser does with a focused control that gets disabled: focus falls back to <body>.
    inViewer("Set as thumbnail").blur()
    expect(document.body).toHaveFocus()
    await user.keyboard("{ArrowRight}")
    expect(counter()).toBe("2 / 3")
  })

  it("wraps around at both ends (the gallery viewer loops)", async () => {
    const user = userEvent.setup()
    render(<Harness images={THREE} initialIndex={2} fns={handlers()} />)
    await user.click(inViewer("Next image"))
    expect(counter()).toBe("1 / 3")
    expect(viewerSrc()).toBe(imageUrl("g/1.jpg"))
    await user.click(inViewer("Previous image"))
    expect(counter()).toBe("3 / 3")
    expect(viewerSrc()).toBe(imageUrl("g/3.jpg"))
  })

  it("clamps after the list shrinks and closes when it empties", async () => {
    const user = userEvent.setup()
    const fns = handlers()
    const { rerender } = render(<Harness images={THREE} initialIndex={2} fns={fns} />)
    expect(counter()).toBe("3 / 3")
    rerender(<Harness images={THREE.slice(0, 2)} initialIndex={2} fns={fns} />)
    expect(counter()).toBe("2 / 2")
    expect(viewerSrc()).toBe(imageUrl("g/2.jpg"))
    await user.click(inViewer("Remove from gallery")) // the actions follow the clamped image
    expect(fns.onDelete).toHaveBeenCalledExactlyOnceWith(2)

    rerender(<Harness images={[]} initialIndex={2} fns={fns} />)
    await waitFor(() => expect(fns.onOpenChange).toHaveBeenCalledWith(false))
    expect(screen.getByTestId("open-state")).toHaveTextContent("closed")
    expect(queryViewer()).toBeNull()
  })

  it("a touch tap outside it (the parent's confirmation, judged at its click) does not close it", async () => {
    const fns = handlers()
    render(<Harness images={THREE} fns={fns} />)
    await flushTasks() // Radix arms its outside-pointer listener on a zero-delay timer after opening
    // On touch Radix waits for the tap's click; by then a confirmation that the tap closed has already unmounted
    // (a real browser flushes React between listeners), so nothing above the viewer is left to absorb it.
    const outside = screen.getByTestId("outside")
    fireEvent.pointerDown(outside, { pointerType: "touch" })
    fireEvent.click(outside)
    await flushTasks()
    expect(fns.onOpenChange).not.toHaveBeenCalled()
    expect(queryViewer()).toBeInTheDocument()
    // Sentinel: the viewer still reacts, and Escape (handled by the same layer) does close it.
    fireEvent.keyDown(viewer(), { key: "Escape" })
    expect(fns.onOpenChange).toHaveBeenCalledExactlyOnceWith(false)
  })

  it("its action buttons are 44 px on touch and keep their mouse size", () => {
    render(<Harness images={THREE} fns={handlers()} />)
    expect(inViewer("Set as thumbnail")).toHaveClass("h-8", "pointer-coarse:min-h-11")
    for (const name of ["Add to favorites", "Remove from gallery"]) {
      expect(inViewer(name)).toHaveClass("size-8", "pointer-coarse:size-11")
    }
  })
})

describe("inside ThumbnailGalleryDialog (the parent's delete confirmation)", () => {
  const item = { id: 7, title: "Some video", blurred: false } as LibraryItem
  // Displayed order under the default sort (frame time ascending): 1, 2, 3.
  const IMAGES = [image(1, { timestampSeconds: 10 }), image(2, { timestampSeconds: 20 }), image(3, { timestampSeconds: 30 })]

  beforeEach(() => {
    store.set(IMAGES)
    store.remove.mutate = vi.fn(({ galleryIds }: { galleryIds: number[] }) => {
      store.set(store.images.filter((img) => !galleryIds.includes((img as ThumbnailGalleryImage).id)))
    })
  })

  async function openViewerAt(tile: number, it: LibraryItem = item) {
    const user = userEvent.setup()
    render(
      <TooltipProvider>
        <ThumbnailGalleryDialog item={it} open onOpenChange={() => {}} />
      </TooltipProvider>,
    )
    await user.click(screen.getAllByAltText("Saved thumbnail")[tile]!)
    expect(await screen.findByTestId("image-viewer")).toBeInTheDocument()
    return user
  }

  it("Cancel (a click or a touch tap) keeps the viewer open", async () => {
    const user = await openViewerAt(1)
    await user.click(inViewer("Remove from gallery"))
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Cancel" }))
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
    expect(counter()).toBe("2 / 3")

    // A touch tap too. (jsdom runs React's commit only after the whole click dispatch, so here the confirmation is still
    // registered when Radix judges the tap; the race a real browser has is covered by the "touch tap outside" test.)
    await user.click(inViewer("Remove from gallery"))
    const cancel = within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Cancel" })
    await user.pointer({ keys: "[TouchA]", target: cancel })
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
    expect(queryViewer()).toBeInTheDocument()
    expect(counter()).toBe("2 / 3")
    expect(store.remove.mutate).not.toHaveBeenCalled()
  })

  it("Escape in the confirmation closes only the confirmation; the viewer closes on a later Escape", async () => {
    const user = await openViewerAt(0)
    await user.click(inViewer("Remove from gallery"))
    expect(await screen.findByRole("alertdialog")).toBeInTheDocument()
    await user.keyboard("{Escape}")
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
    expect(queryViewer()).toBeInTheDocument()
    expect(counter()).toBe("1 / 3")

    // Focus is back on the Remove button that opened the confirmation, so its tooltip shows: the next Escape dismisses
    // the tooltip (Radix, as for any focused tooltip button) and the one after closes the viewer.
    await waitFor(() => expect(inViewer("Remove from gallery")).toHaveFocus())
    await user.keyboard("{Escape}")
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull())
    expect(queryViewer()).toBeInTheDocument()
    await user.keyboard("{Escape}")
    await waitFor(() => expect(queryViewer()).toBeNull())
    // Only the viewer closed: the gallery dialog underneath is still open.
    expect(screen.getByRole("dialog", { name: /Thumbnail gallery — Some video/ })).toBeInTheDocument()
  })

  it("arrow keys pressed in the confirmation do not move the viewer underneath", async () => {
    const user = await openViewerAt(0)
    await user.click(inViewer("Remove from gallery"))
    await screen.findByRole("alertdialog")
    await user.keyboard("{ArrowRight}")
    await user.keyboard("{Escape}")
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
    expect(counter()).toBe("1 / 3")
    await user.keyboard("{ArrowRight}") // sentinel: arrows do reach the viewer once it is on top again
    expect(counter()).toBe("2 / 3")
  })

  it("Next on the last tile's image shows the first one, Previous on the first shows the last", async () => {
    const user = await openViewerAt(2)
    expect(counter()).toBe("3 / 3")
    await user.click(inViewer("Next image"))
    expect(counter()).toBe("1 / 3")
    expect(viewerSrc()).toBe(imageUrl("g/1.jpg"))
    await user.keyboard("{ArrowLeft}")
    expect(counter()).toBe("3 / 3")
    expect(viewerSrc()).toBe(imageUrl("g/3.jpg"))
  })

  it("confirming a middle image (by touch) moves the viewer on to the next one", async () => {
    const user = await openViewerAt(1)
    expect(viewerSrc()).toBe(imageUrl("g/2.jpg"))
    await user.click(inViewer("Remove from gallery"))
    const confirm = within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Remove" })
    await user.pointer({ keys: "[TouchA]", target: confirm })
    expect(store.remove.mutate).toHaveBeenCalledExactlyOnceWith({ id: 7, galleryIds: [2] })
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
    expect(counter()).toBe("2 / 2")
    expect(viewerSrc()).toBe(imageUrl("g/3.jpg"))
  })

  it("confirming the end image moves back one; confirming the last remaining one closes the viewer", async () => {
    store.set([image(1, { timestampSeconds: 10 }), image(2, { timestampSeconds: 20 })])
    const user = await openViewerAt(1)
    await user.click(inViewer("Remove from gallery"))
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Remove" }))
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
    expect(viewerSrc()).toBe(imageUrl("g/1.jpg"))
    expect(counter()).toBeNull()

    await user.click(inViewer("Remove from gallery"))
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Remove" }))
    await waitFor(() => expect(queryViewer()).toBeNull())
    expect(store.remove.mutate).toHaveBeenCalledTimes(2)
    expect(screen.getByText(/No images saved yet/)).toBeInTheDocument()
  })

  it("never puts a blurred item's title in the viewer's name", async () => {
    await openViewerAt(0, { id: 7, title: "Secret title", blurred: true } as LibraryItem)
    const dialog = screen.getByRole("dialog", { name: "Thumbnail gallery" })
    expect(dialog).toBe(viewer())
    expect(dialog.textContent).not.toContain("Secret title")
  })
})
