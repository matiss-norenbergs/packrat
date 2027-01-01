import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { installRootScrollKeys } from "./rootScrollKeys"

// jsdom neither lays out nor scrolls: #root gets a fixed size and a recording scrollTo. That the keys really
// move the page is checked in a browser (desktop/TESTING.md).
let root: HTMLDivElement
let scrollTo: ReturnType<typeof vi.fn>
let stop: () => void

const size = (scrollHeight: number) => {
  Object.defineProperty(root, "scrollHeight", { configurable: true, value: scrollHeight })
  Object.defineProperty(root, "clientHeight", { configurable: true, value: 500 })
}

beforeEach(() => {
  root = document.createElement("div")
  root.id = "root"
  root.innerHTML = `<p>text</p><input aria-label="field" /><button>inside</button>`
  document.body.append(root)
  size(2000)
  root.scrollTop = 600
  scrollTo = vi.fn()
  root.scrollTo = scrollTo as unknown as typeof root.scrollTo
  stop = installRootScrollKeys()
})

afterEach(() => {
  stop()
  document.body.replaceChildren()
  document.body.removeAttribute("style")
})

const press = (key: string, target: EventTarget = document.body, init: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init })
  target.dispatchEvent(e)
  return e
}

describe("scroll keys with the title bar", () => {
  it.each([
    ["PageDown", {}, 1037.5],
    ["PageUp", {}, 162.5],
    [" ", {}, 1037.5],
    [" ", { shiftKey: true }, 162.5],
    ["ArrowDown", {}, 640],
    ["ArrowUp", {}, 560],
    ["Home", {}, 0],
    ["End", {}, 2000],
    ["End", { ctrlKey: true }, 2000],
  ])("scrolls #root for %s %o with nothing focused, and leaves focus alone", (key, init, top) => {
    const e = press(key, document.body, init)
    expect(scrollTo).toHaveBeenCalledWith({ top })
    expect(e.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(document.body)
  })

  it("leaves keys that have somewhere to go", () => {
    press("PageDown", root.querySelector("input")!)
    press(" ", root.querySelector("button")!)
    press("a")
    press("ArrowDown", document.body, { altKey: true })
    press("PageDown", document.body, { ctrlKey: true })
    // A handler in the app claimed it.
    const claim = (e: Event) => e.preventDefault()
    document.addEventListener("keydown", claim)
    press("PageDown")
    document.removeEventListener("keydown", claim)
    expect(scrollTo).not.toHaveBeenCalled()
    press("PageDown")
    expect(scrollTo).toHaveBeenCalledTimes(1)
  })

  it("stays out while a modal is open, and when #root has nothing to scroll", () => {
    document.body.style.pointerEvents = "none"
    press("PageDown")
    document.body.style.pointerEvents = ""
    size(500)
    expect(press("PageDown").defaultPrevented).toBe(false)
    expect(scrollTo).not.toHaveBeenCalled()
  })

  it("leaves a press inside #root to the browser until that element is gone", () => {
    const text = root.querySelector("p")!
    text.dispatchEvent(new Event("pointerdown", { bubbles: true }))
    press("PageDown")
    expect(scrollTo).not.toHaveBeenCalled()
    text.remove() // navigated away
    press("PageDown")
    expect(scrollTo).toHaveBeenCalledTimes(1)
  })

  it("scrolls from the title bar, except for Space which presses the button", () => {
    const bar = document.createElement("header")
    bar.setAttribute("data-slot", "titlebar")
    const back = document.createElement("button")
    bar.append(back)
    document.body.prepend(bar)
    back.focus()
    back.dispatchEvent(new Event("pointerdown", { bubbles: true }))
    press(" ", back)
    expect(scrollTo).not.toHaveBeenCalled()
    press("PageDown", back)
    expect(scrollTo).toHaveBeenCalledTimes(1)
    expect(document.activeElement).toBe(back)
  })

  it("does nothing once stopped", () => {
    stop()
    press("PageDown")
    expect(scrollTo).not.toHaveBeenCalled()
  })
})
