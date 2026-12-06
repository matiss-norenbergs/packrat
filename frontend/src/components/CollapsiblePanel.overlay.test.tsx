import { useState } from "react"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { CollapsiblePanel } from "@/components/CollapsiblePanel"
import { panelRowClass } from "@/lib/panelRow"

// matchMedia that answers from `width` and lets a test cross the md breakpoint (48rem = 768px).
let width = 375
const listeners = new Set<() => void>()
const setWidth = (w: number) => {
  width = w
  act(() => listeners.forEach((l) => l()))
}

beforeEach(() => {
  width = 375
  listeners.clear()
  vi.stubGlobal("matchMedia", (query: string) => {
    const mql = {
      media: query,
      get matches() {
        return width >= 768
      },
      addEventListener: (_: string, l: () => void) => listeners.add(l),
      removeEventListener: (_: string, l: () => void) => listeners.delete(l),
      addListener: () => {},
      removeListener: () => {},
    }
    return mql
  })
})

function Harness({ initial = true }: { initial?: boolean }) {
  const [open, setOpen] = useState(initial)
  return (
    <div>
      <button>before</button>
      <div className={panelRowClass(open)}>
        <CollapsiblePanel open={open} onOpenChange={setOpen} label="details panel" widthStorageKey="test:overlay-width">
          <button>inside</button>
        </CollapsiblePanel>
      </div>
    </div>
  )
}

const scrim = () => screen.queryByRole("button", { name: "Close details panel", hidden: true })
const notch = () => screen.getByRole("button", { name: /^(Collapse|Expand) details panel$/, hidden: true })

describe("CollapsiblePanel below md", () => {
  it("is an overlay with a scrim, takes no layout width and no row gap", () => {
    const { container } = render(<Harness />)
    expect(scrim()).toBeInTheDocument()
    expect(scrim()).toHaveAttribute("tabindex", "-1")
    const root = notch().parentElement!
    expect(root).toHaveClass("max-md:fixed", "max-md:h-dvh", "max-md:bg-background", "max-md:translate-x-0")
    expect(root.className).not.toContain("max-md:invisible")
    expect(root.className).toContain("max-md:w-[min(20rem,85vw)]")
    expect(container.firstElementChild!.children[1]).not.toHaveClass("gap-4")
    expect(panelRowClass(true)).toContain("gap-0 md:gap-6")
    expect(screen.getByRole("separator", { name: "Resize details panel" })).toHaveClass("hidden", "md:block")
  })

  it("closes on a scrim tap, returning focus to the notch, and releases the scroll lock", async () => {
    const user = userEvent.setup()
    render(<Harness />)
    expect(document.body.style.overflow).toBe("hidden")
    await user.click(scrim()!)
    expect(scrim()).not.toBeInTheDocument()
    expect(document.body.style.overflow).toBe("")
    expect(notch()).toHaveAttribute("aria-expanded", "false")
    expect(notch()).toHaveFocus()
    expect(notch().parentElement).toHaveClass("max-md:invisible", "max-md:translate-x-full")
  })

  it("closes on Escape and on the notch, both back to the notch", async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await user.keyboard("{Escape}")
    expect(scrim()).not.toBeInTheDocument()
    expect(notch()).toHaveFocus()

    await user.click(notch())
    expect(scrim()).toBeInTheDocument()
    expect(notch()).toHaveAttribute("aria-expanded", "true")
    await waitFor(() => expect(screen.getByRole("button", { name: "inside" }).closest("[tabindex='-1']")).toHaveFocus())

    await user.click(notch())
    expect(scrim()).not.toBeInTheDocument()
    expect(notch()).toHaveFocus()
  })

  it("leaves Escape to a dialog that is on top", () => {
    render(
      <>
        <Harness />
        <div role="dialog" />
      </>,
    )
    fireEvent.keyDown(document, { key: "Escape" })
    expect(scrim()).toBeInTheDocument()
  })

  it("does not steal focus when it first renders open", () => {
    render(<Harness />)
    expect(document.body).toHaveFocus()
  })

  it("releases the scroll lock on unmount", () => {
    document.body.style.overflow = "auto"
    const { unmount } = render(<Harness />)
    expect(document.body.style.overflow).toBe("hidden")
    unmount()
    expect(document.body.style.overflow).toBe("auto")
    document.body.style.overflow = ""
  })

  it("switches to docked and back across md with nothing stuck, keeping the open state and width", () => {
    const { container } = render(<Harness />)
    const widthVar = () => container.querySelector<HTMLElement>(".relative.shrink-0")!.style.getPropertyValue("--panel-w")
    const before = widthVar()
    setWidth(1024)
    expect(scrim()).not.toBeInTheDocument()
    expect(document.body.style.overflow).toBe("")
    expect(notch()).toHaveAttribute("aria-expanded", "true")
    expect(widthVar()).toBe(before)
    expect(screen.getByRole("separator", { name: "Resize details panel" })).toBeInTheDocument()
    setWidth(375)
    expect(scrim()).toBeInTheDocument()
    expect(document.body.style.overflow).toBe("hidden")
  })
})

describe("CollapsiblePanel from md up", () => {
  it("has no scrim, no scroll lock and ignores Escape", () => {
    width = 1280
    render(<Harness />)
    expect(scrim()).not.toBeInTheDocument()
    expect(document.body.style.overflow).toBe("")
    fireEvent.keyDown(document, { key: "Escape" })
    expect(notch()).toHaveAttribute("aria-expanded", "true")
    expect(notch().parentElement).toHaveClass("md:contents")
  })
})

describe("the notch", () => {
  it("has a 44 px touch hit area that grows inward, not off-screen, and aria-expanded", () => {
    render(<Harness initial={false} />)
    expect(notch()).toHaveAttribute("aria-expanded", "false")
    expect(notch()).toHaveClass("h-14", "w-5", "pointer-coarse:after:-left-6", "pointer-coarse:after:right-0", "pointer-coarse:after:inset-y-0")
  })
})
