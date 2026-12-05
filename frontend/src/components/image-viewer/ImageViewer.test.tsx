import { useState, type ComponentProps, type ReactNode } from "react"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { TooltipProvider } from "@/components/ui/tooltip"
import { flushTasks } from "@/test/settle"
import { ImageViewer, type ViewerImage } from "@/components/image-viewer"
import { fitScale, isOnContainedPicture } from "./geometry"
import { swipeStep } from "./swipe"

// jsdom has no PointerEvent: a MouseEvent that also carries pointerId / pointerType (fireEvent copies the init onto it).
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

const IMAGES: ViewerImage[] = [
  { key: "a", src: "/img/a.webp", alt: "A" },
  { key: "b", src: "/img/b.webp", alt: "B" },
  { key: "c", src: "/img/c.webp", alt: "C" },
]

function Harness({
  images = IMAGES,
  initialIndex = 0,
  startOpen = false,
  onOpenChange,
  actions,
  onInteractOutside,
  loop,
}: {
  images?: ViewerImage[]
  initialIndex?: number
  startOpen?: boolean
  onOpenChange?: (open: boolean) => void
  actions?: (current: ViewerImage, index: number) => ReactNode
  onInteractOutside?: ComponentProps<typeof ImageViewer>["onInteractOutside"]
  loop?: boolean
}) {
  const [open, setOpen] = useState(startOpen)
  return (
    <TooltipProvider>
      <button onClick={() => setOpen(true)}>open viewer</button>
      <span data-testid="open-state">{open ? "open" : "closed"}</span>
      <button data-testid="outside">outside</button>
      <ImageViewer
        images={images}
        initialIndex={initialIndex}
        open={open}
        onOpenChange={(o) => {
          onOpenChange?.(o)
          setOpen(o)
        }}
        label="Test images"
        actions={actions}
        onInteractOutside={onInteractOutside}
        loop={loop}
      />
    </TooltipProvider>
  )
}

const viewerImg = () => screen.getByTestId("image-viewer").querySelector("img")
const stage = () => screen.getByTestId("image-viewer-stage")
const counter = () => screen.queryByTestId("image-viewer-counter")?.textContent ?? null
const isOpen = () => screen.getByTestId("open-state").textContent === "open"

function touch(type: "pointerDown" | "pointerUp" | "pointerCancel", x: number, y: number, pointerId = 1, pointerType = "touch") {
  fireEvent[type](stage(), { clientX: x, clientY: y, pointerId, pointerType })
}
function swipe(dx: number, dy: number, pointerType = "touch") {
  touch("pointerDown", 200, 300, 1, pointerType)
  touch("pointerUp", 200 + dx, 300 + dy, 1, pointerType)
}

describe("ImageViewer", () => {
  it("names the dialog by its label and shows a single image without arrows or counter", () => {
    render(<Harness images={[IMAGES[0]!]} startOpen />)
    expect(screen.getByRole("dialog", { name: "Test images" })).toBeInTheDocument()
    expect(viewerImg()).toHaveAttribute("src", "/img/a.webp")
    // Positive sentinel: the chrome rendered (Close is there) before asserting what is absent.
    expect(screen.getByRole("button", { name: "Close" })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Previous image" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Next image" })).toBeNull()
    expect(counter()).toBeNull()
  })

  it("moves with the buttons and the arrow keys and clamps at both ends", async () => {
    const user = userEvent.setup()
    render(<Harness startOpen />)
    expect(counter()).toBe("1 / 3")
    expect(screen.queryByRole("button", { name: "Previous image" })).toBeNull()
    await user.keyboard("{ArrowLeft}")
    expect(counter()).toBe("1 / 3")

    await user.click(screen.getByRole("button", { name: "Next image" }))
    expect(counter()).toBe("2 / 3")
    expect(viewerImg()).toHaveAttribute("src", "/img/b.webp")
    await user.keyboard("{ArrowRight}")
    expect(counter()).toBe("3 / 3")
    expect(screen.queryByRole("button", { name: "Next image" })).toBeNull()
    await user.keyboard("{ArrowRight}")
    expect(counter()).toBe("3 / 3")

    await user.keyboard("{ArrowLeft}")
    expect(counter()).toBe("2 / 3")
    await user.click(screen.getByRole("button", { name: "Previous image" }))
    expect(counter()).toBe("1 / 3")
  })

  it("starts at initialIndex each time it opens", async () => {
    const user = userEvent.setup()
    render(<Harness initialIndex={2} />)
    await user.click(screen.getByText("open viewer"))
    expect(counter()).toBe("3 / 3")
    await user.keyboard("{ArrowLeft}")
    expect(counter()).toBe("2 / 3")
    await user.keyboard("{Escape}")
    await waitFor(() => expect(screen.queryByTestId("image-viewer")).toBeNull())
    await user.click(screen.getByText("open viewer"))
    expect(counter()).toBe("3 / 3")
  })

  it("closes on Escape", async () => {
    const user = userEvent.setup()
    render(<Harness startOpen />)
    await user.keyboard("{Escape}")
    expect(isOpen()).toBe(false)
  })

  it("closes on the Close button", async () => {
    const user = userEvent.setup()
    render(<Harness startOpen />)
    await user.click(screen.getByRole("button", { name: "Close" }))
    expect(isOpen()).toBe(false)
  })

  it("closes on a background click but not on a click on the image", async () => {
    const user = userEvent.setup()
    const onOpenChange = vi.fn()
    render(<Harness startOpen onOpenChange={onOpenChange} />)
    await user.click(viewerImg()!)
    // Sentinel: the viewer still reacts after the image click (it was handled, not swallowed by a close).
    await user.click(screen.getByRole("button", { name: "Next image" }))
    expect(counter()).toBe("2 / 3")
    expect(onOpenChange).not.toHaveBeenCalled()

    await user.click(stage())
    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(isOpen()).toBe(false)
  })

  it("renders the actions slot with the current image and index", async () => {
    const user = userEvent.setup()
    render(<Harness startOpen actions={(img, i) => <button>act {String(img.key)} at {i}</button>} />)
    expect(screen.getByRole("button", { name: "act a at 0" })).toBeInTheDocument()
    await user.keyboard("{ArrowRight}")
    expect(screen.getByRole("button", { name: "act b at 1" })).toBeInTheDocument()
  })

  it("clamps the index when the list shrinks and closes when it empties", async () => {
    const user = userEvent.setup()
    const onOpenChange = vi.fn()
    const { rerender } = render(<Harness startOpen onOpenChange={onOpenChange} />)
    await user.keyboard("{ArrowRight}{ArrowRight}")
    expect(counter()).toBe("3 / 3")

    rerender(<Harness startOpen onOpenChange={onOpenChange} images={IMAGES.slice(0, 2)} />)
    expect(counter()).toBe("2 / 2")
    expect(viewerImg()).toHaveAttribute("src", "/img/b.webp")

    rerender(<Harness startOpen onOpenChange={onOpenChange} images={[]} />)
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(isOpen()).toBe(false)
  })

  it("shows a loading state until the image loads, an error state when it fails, and resets per image", async () => {
    const user = userEvent.setup()
    render(<Harness startOpen />)
    expect(screen.getByRole("status")).toHaveTextContent("Loading image")
    fireEvent.load(viewerImg()!)
    expect(screen.queryByRole("status")).toBeNull()
    expect(viewerImg()).toHaveClass("opacity-100")

    await user.keyboard("{ArrowRight}")
    expect(screen.getByRole("status")).toHaveTextContent("Loading image")
    fireEvent.error(viewerImg()!)
    expect(screen.getByRole("alert")).toHaveTextContent("This image can't be loaded")
    expect(viewerImg()).toBeNull()

    // Moving on clears the error: the next image starts loading again.
    await user.keyboard("{ArrowRight}")
    expect(screen.queryByRole("alert")).toBeNull()
    expect(screen.getByRole("status")).toBeInTheDocument()
    expect(viewerImg()).toHaveAttribute("src", "/img/c.webp")

    // And back on the failed one it is tried again (a fresh <img>), not stuck on the error.
    await user.keyboard("{ArrowLeft}")
    expect(viewerImg()).toHaveAttribute("src", "/img/b.webp")
  })

  it("a clear horizontal swipe moves one image; small, vertical and mouse drags do not", () => {
    render(<Harness startOpen />)
    swipe(-30, 0) // too short
    swipe(-80, -60) // mostly vertical
    swipe(-20, -200) // vertical pan
    swipe(-120, 0, "mouse") // a mouse drag is not a swipe
    // Sentinel: a real swipe right after is handled, so the ones above reached the handlers and were rejected.
    expect(counter()).toBe("1 / 3")
    swipe(-120, 10)
    expect(counter()).toBe("2 / 3")
    swipe(120, 0)
    expect(counter()).toBe("1 / 3")
  })

  it("a second finger cancels the swipe (pinch zoom is left to the browser)", () => {
    render(<Harness startOpen />)
    touch("pointerDown", 200, 300, 1)
    touch("pointerDown", 260, 300, 2)
    touch("pointerUp", 60, 300, 1)
    touch("pointerUp", 60, 300, 2) // either finger alone travelled far enough to be a swipe
    expect(counter()).toBe("1 / 3")
    swipe(-120, 0)
    expect(counter()).toBe("2 / 3")
  })

  it("does not swipe with a single image", () => {
    render(<Harness startOpen images={[IMAGES[0]!]} />)
    swipe(-120, 0)
    expect(viewerImg()).toHaveAttribute("src", "/img/a.webp")
  })

  it("returns focus to the button that opened it", async () => {
    const user = userEvent.setup()
    render(<Harness />)
    const opener = screen.getByText("open viewer")
    await user.click(opener)
    expect(screen.getByRole("dialog")).toBeInTheDocument()
    await user.keyboard("{Escape}")
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    // Radix hands focus back on a zero-delay timer after the unmount.
    await waitFor(() => expect(opener).toHaveFocus())
  })

  it("a touch tap outside closes it, unless onInteractOutside prevents that", async () => {
    // On touch Radix judges a tap outside at its click. Without a layer above the viewer, that closes it by default.
    const tapOutside = async () => {
      await flushTasks() // Radix arms its outside-pointer listener on a zero-delay timer after opening
      fireEvent.pointerDown(screen.getByTestId("outside"), { pointerType: "touch" })
      fireEvent.click(screen.getByTestId("outside"))
      await flushTasks()
    }
    const kept = vi.fn()
    const { unmount } = render(<Harness startOpen onInteractOutside={(e) => e.preventDefault()} onOpenChange={kept} />)
    await tapOutside()
    expect(kept).not.toHaveBeenCalled()
    expect(isOpen()).toBe(true)
    unmount()

    // Sentinel: the same tap without the guard is seen and closes the viewer.
    const closed = vi.fn()
    render(<Harness startOpen onOpenChange={closed} />)
    await tapOutside()
    expect(closed).toHaveBeenCalledWith(false)
    expect(isOpen()).toBe(false)
  })

  it("the arrow keys still work when focus has fallen back to <body>", async () => {
    const user = userEvent.setup()
    render(<Harness startOpen />)
    ;(document.activeElement as HTMLElement | null)?.blur()
    expect(document.body).toHaveFocus()
    await user.keyboard("{ArrowRight}")
    expect(counter()).toBe("2 / 3")
    await user.keyboard("{ArrowLeft}")
    expect(counter()).toBe("1 / 3")
  })

  it("preloads the neighbouring images", () => {
    const set = vi.spyOn(HTMLImageElement.prototype, "src", "set")
    render(<Harness startOpen initialIndex={1} />)
    const srcs = set.mock.calls.map(([v]) => v)
    expect(srcs).toEqual(expect.arrayContaining(["/img/a.webp", "/img/c.webp"]))
    set.mockRestore()
  })
})

describe("ImageViewer with loop", () => {
  const prevButton = () => screen.queryByRole("button", { name: "Previous image" })
  const nextButton = () => screen.queryByRole("button", { name: "Next image" })

  it("keeps both arrows at the ends and wraps with them, symmetrically", async () => {
    const user = userEvent.setup()
    render(<Harness startOpen loop initialIndex={2} />)
    expect(counter()).toBe("3 / 3")
    expect(prevButton()).toBeInTheDocument()
    await user.click(nextButton()!)
    expect(counter()).toBe("1 / 3")
    expect(viewerImg()).toHaveAttribute("src", "/img/a.webp")
    expect(prevButton()).toBeInTheDocument()
    expect(nextButton()).toBeInTheDocument()
    await user.click(prevButton()!)
    expect(counter()).toBe("3 / 3")
    expect(viewerImg()).toHaveAttribute("src", "/img/c.webp")
    // In the middle it is an ordinary step.
    await user.click(prevButton()!)
    expect(counter()).toBe("2 / 3")
  })

  it("wraps with the arrow keys, also when focus has fallen back to <body>", async () => {
    const user = userEvent.setup()
    render(<Harness startOpen loop />)
    await user.keyboard("{ArrowLeft}")
    expect(counter()).toBe("3 / 3")
    await user.keyboard("{ArrowRight}")
    expect(counter()).toBe("1 / 3")
    ;(document.activeElement as HTMLElement | null)?.blur()
    expect(document.body).toHaveFocus()
    await user.keyboard("{ArrowLeft}")
    expect(counter()).toBe("3 / 3")
    await user.keyboard("{ArrowRight}")
    expect(counter()).toBe("1 / 3")
  })

  it("wraps with a swipe", () => {
    render(<Harness startOpen loop />)
    swipe(120, 0) // a swipe to the right on the first image: previous, which wraps to the last
    expect(counter()).toBe("3 / 3")
    swipe(-120, 0)
    expect(counter()).toBe("1 / 3")
  })

  it("wraps both ways with two images", async () => {
    const user = userEvent.setup()
    render(<Harness startOpen loop images={IMAGES.slice(0, 2)} />)
    await user.click(prevButton()!)
    expect(counter()).toBe("2 / 2")
    await user.click(nextButton()!)
    expect(counter()).toBe("1 / 2")
    await user.click(nextButton()!)
    await user.click(nextButton()!)
    expect(counter()).toBe("1 / 2")
  })

  it("shows no arrows or counter with a single image", () => {
    render(<Harness startOpen loop images={[IMAGES[0]!]} />)
    expect(screen.getByRole("button", { name: "Close" })).toBeInTheDocument()
    expect(prevButton()).toBeNull()
    expect(nextButton()).toBeNull()
    expect(counter()).toBeNull()
    swipe(-120, 0)
    expect(viewerImg()).toHaveAttribute("src", "/img/a.webp")
  })

  it("still clamps (does not wrap) when the list shrinks under the last image", async () => {
    const user = userEvent.setup()
    const { rerender } = render(<Harness startOpen loop />)
    await user.keyboard("{ArrowLeft}")
    expect(counter()).toBe("3 / 3")
    rerender(<Harness startOpen loop images={IMAGES.slice(0, 2)} />)
    expect(counter()).toBe("2 / 2")
    expect(viewerImg()).toHaveAttribute("src", "/img/b.webp")
  })

  it("preloads the wrapped neighbours", () => {
    const set = vi.spyOn(HTMLImageElement.prototype, "src", "set")
    render(<Harness startOpen loop initialIndex={0} />)
    const srcs = set.mock.calls.map(([v]) => v)
    expect(srcs).toEqual(expect.arrayContaining(["/img/b.webp", "/img/c.webp"]))
    set.mockRestore()
  })
})

describe("swipeStep", () => {
  it("needs enough horizontal travel, clearly more than vertical", () => {
    expect(swipeStep(-50, 0)).toBe(1)
    expect(swipeStep(60, 10)).toBe(-1)
    expect(swipeStep(-49, 0)).toBe(0)
    expect(swipeStep(-100, 50)).toBe(0)
    expect(swipeStep(-100, 49)).toBe(1)
  })
})

describe("isOnContainedPicture", () => {
  const box = { width: 1000, height: 500 }
  it("tells the drawn picture from the letterbox bars", () => {
    // A square picture in a 1000x500 box is drawn 500x500 at x 250..750.
    const square = { width: 2000, height: 2000 }
    expect(isOnContainedPicture(box, square, 500, 250)).toBe(true)
    expect(isOnContainedPicture(box, square, 251, 10)).toBe(true)
    expect(isOnContainedPicture(box, square, 100, 250)).toBe(false)
    expect(isOnContainedPicture(box, square, 900, 250)).toBe(false)
    // A very wide one (10:1) is drawn 1000x100 at y 200..300.
    const wide = { width: 4000, height: 400 }
    expect(isOnContainedPicture(box, wide, 500, 250)).toBe(true)
    expect(isOnContainedPicture(box, wide, 500, 50)).toBe(false)
  })

  it("treats an unknown natural size as on the picture", () => {
    expect(isOnContainedPicture(box, { width: 0, height: 0 }, 1, 1)).toBe(true)
  })
})

// jsdom has no layout: the stage's size comes from this ResizeObserver (the mechanism the viewer measures it with), and
// an image's natural size is stubbed on the <img> before its load event.
const stageObservers = new Set<{ cb: ResizeObserverCallback; el: Element; self: ResizeObserver }>()
let stageBox = { width: 1000, height: 800 } // 984 x 784 after the 8 px inset
function reportStage(o: { cb: ResizeObserverCallback; el: Element; self: ResizeObserver }) {
  o.cb([{ target: o.el, contentRect: { ...stageBox } } as unknown as ResizeObserverEntry], o.self)
}
class FakeStageObserver {
  private readonly cb: ResizeObserverCallback
  private entry: { cb: ResizeObserverCallback; el: Element; self: ResizeObserver } | null = null
  constructor(cb: ResizeObserverCallback) {
    this.cb = cb
  }
  observe(el: Element) {
    this.entry = { cb: this.cb, el, self: this as unknown as ResizeObserver }
    stageObservers.add(this.entry)
    reportStage(this.entry)
  }
  unobserve() {}
  disconnect() {
    if (this.entry) stageObservers.delete(this.entry)
  }
}
function resizeStage(width: number, height: number) {
  stageBox = { width, height }
  act(() => {
    for (const o of stageObservers) reportStage(o)
  })
}
function loadImage(width: number, height: number) {
  const img = viewerImg()!
  Object.defineProperty(img, "naturalWidth", { value: width, configurable: true })
  Object.defineProperty(img, "naturalHeight", { value: height, configurable: true })
  fireEvent.load(img)
}
const sizeToggle = () => screen.queryByRole("button", { name: /^(Fit to screen|Actual size)$/ })
const FIT_CLASSES = ["absolute", "top-2", "left-2", "h-[calc(100%-1rem)]", "w-[calc(100%-1rem)]", "object-contain"]
const ACTUAL_CLASSES = ["absolute", "inset-2", "m-auto", "max-h-[calc(100%-1rem)]", "max-w-[calc(100%-1rem)]", "object-contain"]
function expectActualSizing() {
  const img = viewerImg()!
  expect(img).toHaveAttribute("data-mode", "actual")
  expect(img).toHaveClass(...ACTUAL_CLASSES)
  // Never stretched to the stage: no fill width/height (a small picture stays at its natural size).
  expect(img).not.toHaveClass("w-[calc(100%-1rem)]")
  expect(img).not.toHaveClass("h-[calc(100%-1rem)]")
}
function expectFitSizing() {
  const img = viewerImg()!
  expect(img).toHaveAttribute("data-mode", "fit")
  expect(img).toHaveClass(...FIT_CLASSES)
}

describe("ImageViewer size toggle (actual size / fit to screen)", () => {
  beforeEach(() => {
    stageBox = { width: 1000, height: 800 }
    stageObservers.clear()
    vi.stubGlobal("ResizeObserver", FakeStageObserver)
  })

  it("starts at actual size every time it opens, even after switching to fit", async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await user.click(screen.getByText("open viewer"))
    loadImage(400, 400)
    expectActualSizing()
    await user.click(screen.getByRole("button", { name: "Fit to screen" }))
    expectFitSizing()
    await user.keyboard("{Escape}")
    await waitFor(() => expect(screen.queryByTestId("image-viewer")).toBeNull())

    await user.click(screen.getByText("open viewer"))
    loadImage(400, 400)
    expectActualSizing()
    expect(screen.getByRole("button", { name: "Fit to screen" })).toBeInTheDocument()
  })

  it("a small image offers the toggle, which switches between actual size and fit and back", async () => {
    const user = userEvent.setup()
    render(<Harness startOpen images={[IMAGES[0]!]} />)
    // Not before the image has loaded: the natural size is unknown until then.
    expect(screen.getByRole("button", { name: "Close" })).toBeInTheDocument()
    expect(sizeToggle()).toBeNull()
    loadImage(400, 400)
    const toggle = screen.getByRole("button", { name: "Fit to screen" })
    expect(toggle).not.toHaveAttribute("aria-pressed")
    expectActualSizing()

    await user.click(toggle)
    expectFitSizing()
    expect(screen.getByRole("button", { name: "Actual size" })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Fit to screen" })).toBeNull()

    await user.click(screen.getByRole("button", { name: "Actual size" }))
    expectActualSizing()
    expect(screen.getByRole("button", { name: "Fit to screen" })).toBeInTheDocument()
  })

  it("keeps the chosen mode across next, previous, swipe and loop", async () => {
    const user = userEvent.setup()
    render(<Harness startOpen loop />)
    loadImage(400, 400)
    await user.click(screen.getByRole("button", { name: "Fit to screen" }))

    await user.click(screen.getByRole("button", { name: "Next image" }))
    expect(counter()).toBe("2 / 3")
    expectFitSizing()
    loadImage(300, 200)
    expect(screen.getByRole("button", { name: "Actual size" })).toBeInTheDocument()

    swipe(-120, 0)
    expect(counter()).toBe("3 / 3")
    expectFitSizing()

    await user.keyboard("{ArrowRight}") // wraps
    expect(counter()).toBe("1 / 3")
    expectFitSizing()

    await user.click(screen.getByRole("button", { name: "Previous image" })) // wraps back
    expect(counter()).toBe("3 / 3")
    expectFitSizing()
    loadImage(64, 64)
    expect(screen.getByRole("button", { name: "Actual size" })).toBeInTheDocument()
  })

  it("offers no toggle for an image as large as the stage or larger; it shrinks to fit in both modes", async () => {
    const user = userEvent.setup()
    const images: ViewerImage[] = [IMAGES[0]!, IMAGES[1]!, IMAGES[2]!, { key: "d", src: "/img/d.webp" }]
    render(<Harness startOpen images={images} />)
    loadImage(3000, 300) // wider than the stage
    // Sentinel: the image has loaded and the chrome is up, so the missing toggle was decided, not pending.
    expect(viewerImg()).toHaveClass("opacity-100")
    expect(screen.getByRole("button", { name: "Close" })).toBeInTheDocument()
    expect(sizeToggle()).toBeNull()
    // Actual size with max-width/max-height to the stage: shrunk to fit, the same as fit would show it.
    expectActualSizing()

    await user.keyboard("{ArrowRight}")
    loadImage(400, 400)
    await user.click(screen.getByRole("button", { name: "Fit to screen" }))
    expectFitSizing()

    await user.keyboard("{ArrowRight}")
    loadImage(984, 784) // exactly the stage: fit would not enlarge it
    expect(viewerImg()).toHaveClass("opacity-100")
    expect(sizeToggle()).toBeNull()
    expectFitSizing() // the mode is kept; the picture is fitted (shrunk / not enlarged) either way

    await user.keyboard("{ArrowRight}")
    loadImage(64, 64)
    expect(screen.getByRole("button", { name: "Actual size" })).toBeInTheDocument()
    expectFitSizing()
  })

  it("offers no toggle when the natural size is unknown", () => {
    render(<Harness startOpen images={[IMAGES[0]!]} />)
    loadImage(0, 0)
    expect(viewerImg()).toHaveClass("opacity-100")
    expect(sizeToggle()).toBeNull()
  })

  it("follows the stage's size: a resize shows or hides the toggle", () => {
    render(<Harness startOpen images={[IMAGES[0]!]} />)
    loadImage(400, 400)
    expect(sizeToggle()).toHaveAccessibleName("Fit to screen")
    resizeStage(375, 400) // 359 px wide after the inset: the picture is now larger than the stage
    expect(screen.getByRole("button", { name: "Close" })).toBeInTheDocument()
    expect(sizeToggle()).toBeNull()
    resizeStage(1920, 1000)
    expect(sizeToggle()).toHaveAccessibleName("Fit to screen")
  })

  it("actual size: a click on the picture does not close, a click on the background does", async () => {
    const user = userEvent.setup()
    const onOpenChange = vi.fn()
    render(<Harness startOpen onOpenChange={onOpenChange} />)
    loadImage(400, 400)
    // Even where the fit-mode letterbox maths would see a bar: in actual mode the image box is the picture.
    const img = viewerImg()!
    img.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1000, height: 500, right: 1000, bottom: 500, x: 0, y: 0, toJSON: () => ({}) })
    await user.pointer({ keys: "[MouseLeft]", target: img, coords: { clientX: 20, clientY: 250 } })
    // Sentinel: the viewer still works after that click.
    await user.click(screen.getByRole("button", { name: "Next image" }))
    expect(counter()).toBe("2 / 3")
    expect(onOpenChange).not.toHaveBeenCalled()

    await user.click(stage())
    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(isOpen()).toBe(false)
  })

  it("fit: a click on the letterbox bar beside the picture closes, a click on the picture does not", async () => {
    const user = userEvent.setup()
    const onOpenChange = vi.fn()
    render(<Harness startOpen onOpenChange={onOpenChange} />)
    loadImage(100, 100)
    await user.click(screen.getByRole("button", { name: "Fit to screen" }))
    const img = viewerImg()!
    img.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1000, height: 500, right: 1000, bottom: 500, x: 0, y: 0, toJSON: () => ({}) })
    await user.pointer({ keys: "[MouseLeft]", target: img, coords: { clientX: 500, clientY: 250 } })
    // Sentinel: that click on the picture was handled and did not close; the next one, on the bar, does.
    expect(onOpenChange).not.toHaveBeenCalled()
    await user.pointer({ keys: "[MouseLeft]", target: img, coords: { clientX: 50, clientY: 250 } })
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it.each(["actual", "fit"] as const)("%s: a click right after a swipe does not close, a later one does", async (mode) => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    const onOpenChange = vi.fn()
    render(<Harness startOpen onOpenChange={onOpenChange} />)
    loadImage(400, 400)
    if (mode === "fit") await user.click(screen.getByRole("button", { name: "Fit to screen" }))
    swipe(-120, 0)
    expect(counter()).toBe("2 / 3")
    fireEvent.click(stage())
    expect(onOpenChange).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(500)
    fireEvent.click(stage())
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it("arrow keys, Escape and swipe keep working after pressing the toggle", async () => {
    const user = userEvent.setup()
    render(<Harness startOpen />)
    loadImage(400, 400)
    await user.click(screen.getByRole("button", { name: "Fit to screen" }))
    expect(screen.getByRole("button", { name: "Actual size" })).toHaveFocus()
    await user.keyboard("{ArrowRight}")
    expect(counter()).toBe("2 / 3")
    // The focused toggle unmounted while the next image loads: focus went to the viewer, not to <body>.
    expect(screen.getByRole("dialog")).toHaveFocus()
    loadImage(400, 400)
    expect(screen.getByRole("button", { name: "Actual size" })).not.toHaveFocus() // appearing never steals focus
    await user.keyboard("{ArrowLeft}")
    expect(counter()).toBe("1 / 3")
    swipe(-120, 0)
    expect(counter()).toBe("2 / 3")
    await user.keyboard("{Escape}")
    expect(isOpen()).toBe(false)
  })

  it("sits left of Close, before it in Tab order, with the chrome sizes and a focus ring", async () => {
    const user = userEvent.setup()
    render(<Harness startOpen images={[IMAGES[0]!]} />)
    loadImage(400, 400)
    const toggle = screen.getByRole("button", { name: "Fit to screen" })
    const close = screen.getByRole("button", { name: "Close" })
    expect(toggle.compareDocumentPosition(close) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(toggle).toHaveClass("size-10", "pointer-coarse:size-11", "top-4", "right-17", "pointer-coarse:right-18", "focus-visible:ring-white/70")
    expect(close).toHaveClass("top-4", "right-4", "size-10", "pointer-coarse:size-11")
    await user.tab()
    expect(toggle).toHaveFocus()
    await user.tab()
    expect(close).toHaveFocus()
  })

  it("its label never carries the image's alt text or caption", async () => {
    const user = userEvent.setup()
    render(<Harness startOpen images={[{ key: "p", src: "/img/p.webp", alt: "Private artist", caption: "Private caption" }]} />)
    loadImage(400, 400)
    expect(sizeToggle()).toHaveAccessibleName("Fit to screen")
    await user.click(sizeToggle()!)
    expect(sizeToggle()).toHaveAccessibleName("Actual size")
  })
})

describe("fitScale", () => {
  it("is the fit-to-stage scale after the 8 px inset, or null when a size is unknown", () => {
    expect(fitScale({ width: 1016, height: 816 }, { width: 500, height: 400 })).toBe(2)
    expect(fitScale({ width: 1016, height: 816 }, { width: 1000, height: 800 })).toBe(1)
    expect(fitScale({ width: 1016, height: 816 }, { width: 3000, height: 300 })).toBeCloseTo(1000 / 3000)
    expect(fitScale({ width: 1016, height: 816 }, { width: 0, height: 0 })).toBeNull()
    expect(fitScale({ width: 0, height: 0 }, { width: 400, height: 400 })).toBeNull()
  })
})
