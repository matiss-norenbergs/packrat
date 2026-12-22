import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeMedia, type FakeMediaState } from "@/components/player/fakeMedia"
import { PLAYER_CLICK_DELAY_MS } from "@/components/player/playerTheme"
import { ComparePlayPage } from "./ComparePlayPage"

const h = vi.hoisted(() => ({ items: [] as unknown[] }))
vi.mock("@/hooks/useLibrary", () => ({ useLibraryItemsByIds: () => ({ items: h.items, isLoading: false }) }))

const item = (id: number, extra: Record<string, unknown> = {}) => ({
  id,
  title: `Clip ${id}`,
  filename: `clip${id}.mp4`,
  path: `clip${id}.mp4`,
  status: "ready",
  blurred: false,
  ...extra,
})

interface Cell {
  el: HTMLVideoElement
  s: FakeMediaState
}

// Renders the page and gives every mounted <video> controllable state (durations per cell).
function setup(durations: number[], extra: Record<number, Record<string, unknown>> = {}) {
  h.items = durations.map((_, i) => item(i + 1, extra[i + 1]))
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[`/compare/play?items=${durations.map((_, i) => i + 1).join(",")}`]}>
        <ComparePlayPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  const videos = Array.from(document.querySelectorAll("video")) as HTMLVideoElement[]
  const cells: Cell[] = videos.map((el, i) => ({ el, s: fakeMedia(el, { duration: durations[i] }) }))
  act(() => cells.forEach((c) => c.el.dispatchEvent(new Event("loadedmetadata"))))
  return cells
}

const globalBar = () => document.querySelector("[data-slot=compare-global-bar]") as HTMLElement
const bar = () => within(globalBar())
const frames = () => screen.getAllByRole("group")
const ready = (cells: Cell[]) => act(() => cells.forEach((c) => c.el.dispatchEvent(new Event("canplaythrough"))))
const rect = (w: number) => ({ left: 0, top: 0, right: w, bottom: 4, width: w, height: 4, x: 0, y: 0, toJSON() {} })

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem("packrat:compare-wait-for-ready", "false")
  localStorage.setItem("packrat:compare-preload", "true")
})
afterEach(() => {
  vi.restoreAllMocks()
})

describe("ComparePlayPage keyboard scopes", () => {
  it("Space with nothing focused toggles all cells", () => {
    const cells = setup([10, 20, 5])
    fireEvent.keyDown(document.body, { key: " " })
    for (const c of cells) expect(c.el.play).toHaveBeenCalledTimes(1)
    fireEvent.keyDown(document.body, { key: "k" })
    for (const c of cells) expect(c.el.pause).toHaveBeenCalledTimes(1)
  })

  it("Space with a cell focused toggles that cell alone", () => {
    const cells = setup([10, 20])
    frames()[1].focus()
    fireEvent.keyDown(document.activeElement!, { key: " " })
    expect(cells[1].el.play).toHaveBeenCalledTimes(1)
    expect(cells[0].el.play).not.toHaveBeenCalled()
  })

  it("a cell's other keys stay in the cell: arrows seek only it", () => {
    const cells = setup([60, 60])
    cells[0].s.currentTime = 20
    cells[1].s.currentTime = 20
    frames()[0].focus()
    fireEvent.keyDown(document.activeElement!, { key: "ArrowRight" })
    expect(cells[0].s.currentTime).toBe(25)
    expect(cells[1].s.currentTime).toBe(20)
  })

  it("with the global bar's button focused the button handles Space, once", async () => {
    const cells = setup([10, 20])
    const user = userEvent.setup()
    bar().getByRole("button", { name: "Play all" }).focus()
    await user.keyboard(" ")
    for (const c of cells) expect(c.el.play).toHaveBeenCalledTimes(1)
  })

  it("never acts while typing, or with Ctrl/Alt/Meta", () => {
    const cells = setup([10])
    const input = document.createElement("input")
    document.body.appendChild(input)
    input.focus()
    fireEvent.keyDown(input, { key: " " })
    fireEvent.keyDown(document.body, { key: " ", ctrlKey: true })
    fireEvent.keyDown(document.body, { key: "m", metaKey: true })
    expect(cells[0].el.play).not.toHaveBeenCalled()
    expect(cells[0].s.muted).toBe(false)
    input.remove()
  })

  it("global arrows seek every cell relative to its own time (Shift: 10 s), keeping offsets and clamping", () => {
    const cells = setup([60, 30])
    cells[0].s.currentTime = 10
    cells[1].s.currentTime = 28
    fireEvent.keyDown(document.body, { key: "ArrowRight" })
    expect([cells[0].s.currentTime, cells[1].s.currentTime]).toEqual([15, 30]) // the shorter clip clamps at its end
    fireEvent.keyDown(document.body, { key: "ArrowLeft", shiftKey: true })
    expect([cells[0].s.currentTime, cells[1].s.currentTime]).toEqual([5, 20])
    expect(screen.getByRole("status").textContent).toBe("−10s")
  })

  it("global up/down, M and </> act on every cell and the bar", () => {
    const cells = setup([10, 10])
    for (const c of cells) c.s.volume = 0.5
    fireEvent.keyDown(document.body, { key: "ArrowDown" }) // master shows 1 -> 0.95
    for (const c of cells) expect(c.s.volume).toBe(0.95)
    fireEvent.keyDown(document.body, { key: "m" })
    for (const c of cells) expect(c.s.muted).toBe(true)
    fireEvent.keyDown(document.body, { key: "m" })
    for (const c of cells) expect(c.s.muted).toBe(false)
    fireEvent.keyDown(document.body, { key: ">" })
    for (const c of cells) expect(c.s.playbackRate).toBe(1.25)
    expect(bar().getByRole("button", { name: /Playback speed, 1.25×/ })).toBeTruthy()
    fireEvent.keyDown(document.body, { key: "<" })
    fireEvent.keyDown(document.body, { key: "<" })
    for (const c of cells) expect(c.s.playbackRate).toBe(0.75)
  })

  it("F toggles page fullscreen on the container", () => {
    setup([10])
    const container = frames()[0].closest("[tabindex='-1']") as HTMLElement
    container.requestFullscreen = vi.fn(() => Promise.resolve())
    fireEvent.keyDown(document.body, { key: "f" })
    expect(container.requestFullscreen).toHaveBeenCalledTimes(1)
  })

  it("ignores a key an inner component already handled (defaultPrevented)", () => {
    const cells = setup([10])
    const el = document.createElement("div")
    document.body.appendChild(el)
    el.addEventListener("keydown", (e) => e.preventDefault())
    fireEvent.keyDown(el, { key: " " })
    expect(cells[0].el.play).not.toHaveBeenCalled()
    el.remove()
  })
})

describe("ComparePlayPage sync mode (time / percent)", () => {
  const SYNC_KEY = "packrat:compare-sync-mode"
  const radio = (name: string) => bar().getByRole("radio", { name })
  const scrub = (clientX: number) => {
    const slider = bar().getByRole("slider", { name: "Seek" })
    ;(slider.firstElementChild as HTMLElement).getBoundingClientRect = () => rect(200)
    fireEvent.pointerDown(slider, { clientX, pointerId: 1 })
    fireEvent.pointerUp(slider, { pointerId: 1 })
  }

  it("has a Time | Percent toggle that defaults to time and stores nothing until used", () => {
    setup([60, 120])
    expect(bar().getByRole("radiogroup", { name: "Seek sync mode" })).toBeTruthy()
    expect(radio("Sync by time").getAttribute("aria-checked")).toBe("true")
    expect(radio("Sync by percent").getAttribute("aria-checked")).toBe("false")
    expect(localStorage.getItem(SYNC_KEY)).toBeNull()
  })

  it("falls back to time for an invalid stored value", () => {
    localStorage.setItem(SYNC_KEY, "bogus")
    setup([60])
    expect(radio("Sync by time").getAttribute("aria-checked")).toBe("true")
  })

  it("persists the choice and restores it after a remount", () => {
    setup([60, 120])
    fireEvent.click(radio("Sync by percent"))
    expect(localStorage.getItem(SYNC_KEY)).toBe("percent")
    expect(radio("Sync by percent").getAttribute("aria-checked")).toBe("true")
    cleanup()
    setup([60, 120])
    expect(radio("Sync by percent").getAttribute("aria-checked")).toBe("true")
    fireEvent.click(radio("Sync by time"))
    expect(localStorage.getItem(SYNC_KEY)).toBe("time")
  })

  it("time mode puts every cell at the same timestamp (clamped) and reads current / duration", () => {
    const cells = setup([60, 120])
    scrub(100) // 50% of the longest (120 s) = 60 s
    expect(cells.map((c) => c.s.currentTime)).toEqual([60, 60])
    expect(bar().getByRole("slider", { name: "Seek" }).getAttribute("aria-valuemax")).toBe("120")
    expect(bar().getByText("1:00 / 2:00")).toBeTruthy()
  })

  it("percent mode puts every cell at the same fraction of its own length and reads a percentage", () => {
    vi.useFakeTimers()
    const cells = setup([60, 120, NaN])
    fireEvent.click(radio("Sync by percent"))
    scrub(100) // 50 %
    expect(cells.map((c) => c.s.currentTime)).toEqual([30, 60, 0]) // the unknown-duration cell is skipped
    expect(bar().getByText("50%")).toBeTruthy()
    const slider = bar().getByRole("slider", { name: "Seek" })
    expect(slider.getAttribute("aria-valuemax")).toBe("100")
    expect(slider.getAttribute("aria-valuetext")).toBe("50%")
    act(() => void vi.advanceTimersByTime(50)) // let the seek throttle's frame pass
    scrub(200) // the far end: never past a cell's end
    expect(cells.map((c) => c.s.currentTime)).toEqual([60, 120, 0])
    expect(bar().getByText("100%")).toBeTruthy()
    vi.useRealTimers()
  })

  it("percent mode shows the reference cell's own fraction, and 0 while its duration is unknown", () => {
    const cells = setup([60, 120])
    fireEvent.click(radio("Sync by percent"))
    cells[0].s.currentTime = 15
    cells[1].s.currentTime = 90
    act(() => void cells[0].el.dispatchEvent(new Event("timeupdate")))
    expect(bar().getByText("25%")).toBeTruthy()
    act(() => void cells[1].el.play()) // the first playing cell becomes the reference
    expect(bar().getByText("75%")).toBeTruthy()
    cleanup()
    const unknown = setup([NaN, 120])
    expect(bar().getByText("0%")).toBeTruthy()
    scrub(100)
    expect(unknown.map((c) => c.s.currentTime)).toEqual([0, 60])
  })

  it("switching modes only changes the mapping: no seek, no pause", () => {
    const cells = setup([60, 120])
    cells[0].s.currentTime = 15
    cells[1].s.currentTime = 90
    act(() => void cells.forEach((c) => c.el.play()))
    const seeks = vi.fn()
    for (const c of cells) c.el.addEventListener("timeupdate", seeks) // fakeMedia fires it on every currentTime write
    fireEvent.click(radio("Sync by percent"))
    expect(bar().getByText("25%")).toBeTruthy()
    fireEvent.click(radio("Sync by time"))
    expect(bar().getByText("0:15 / 2:00")).toBeTruthy()
    expect(seeks).not.toHaveBeenCalled()
    expect(cells.map((c) => c.s.currentTime)).toEqual([15, 90])
    for (const c of cells) {
      expect(c.s.paused).toBe(false)
      expect(c.el.pause).not.toHaveBeenCalled()
    }
  })

  it("arrow keys stay relative to each cell's own time in percent mode", () => {
    const cells = setup([60, 30])
    fireEvent.click(radio("Sync by percent"))
    cells[0].s.currentTime = 10
    cells[1].s.currentTime = 28
    fireEvent.keyDown(document.body, { key: "ArrowRight" })
    expect(cells.map((c) => c.s.currentTime)).toEqual([15, 30])
  })
})

describe("ComparePlayPage global bar", () => {
  it("global seek puts every cell at the same absolute time, clamped per item, skipping unknown durations", () => {
    const cells = setup([10, 20, 5, NaN])
    const slider = bar().getByRole("slider", { name: "Seek" })
    expect(slider.getAttribute("aria-valuemax")).toBe("20") // the longest known duration
    ;(slider.firstElementChild as HTMLElement).getBoundingClientRect = () => rect(200)
    fireEvent.pointerDown(slider, { clientX: 150, pointerId: 1 }) // 75% of 20 s = 15 s
    expect(cells.map((c) => c.s.currentTime)).toEqual([10, 15, 5, 0])
  })

  it("throttles a drag: the first move applies at once, the rest coalesce", () => {
    vi.useFakeTimers()
    const cells = setup([100])
    const slider = bar().getByRole("slider", { name: "Seek" })
    ;(slider.firstElementChild as HTMLElement).getBoundingClientRect = () => rect(200)
    fireEvent.pointerDown(slider, { clientX: 20, pointerId: 1 })
    fireEvent.pointerMove(slider, { clientX: 60, pointerId: 1 })
    fireEvent.pointerMove(slider, { clientX: 100, pointerId: 1 })
    expect(cells[0].s.currentTime).toBe(10)
    act(() => void vi.advanceTimersByTime(50))
    expect(cells[0].s.currentTime).toBe(50)
    vi.useRealTimers()
  })

  it("shows the reference position (first playing cell, else the first) over the longest duration", () => {
    const cells = setup([60, 120])
    cells[0].s.currentTime = 5
    cells[1].s.currentTime = 70
    act(() => void cells[0].el.dispatchEvent(new Event("timeupdate")))
    expect(bar().getByText("0:05 / 2:00")).toBeTruthy()
    act(() => void cells[1].el.play())
    expect(bar().getByText("1:10 / 2:00")).toBeTruthy()
  })

  it("the speed menu sets every cell", async () => {
    const cells = setup([10, 10])
    const user = userEvent.setup()
    await user.click(bar().getByRole("button", { name: /Playback speed, 1×/ }))
    await user.click(await screen.findByRole("menuitemradio", { name: "1.5×" }))
    for (const c of cells) expect(c.s.playbackRate).toBe(1.5)
    expect(bar().getByRole("button", { name: /Playback speed, 1.5×/ })).toBeTruthy()
  })

  it("the master volume sets every cell's volume and unmutes it", () => {
    const cells = setup([10, 10])
    cells[0].s.muted = true
    fireEvent.change(bar().getByRole("slider", { name: "Volume" }), { target: { value: "0.3" } })
    for (const c of cells) expect(c.s.volume).toBe(0.3)
    expect(cells[0].s.muted).toBe(false)
  })

  it("the Play/Pause-all label follows the cells' real state", () => {
    const cells = setup([10, 10])
    expect(bar().getByRole("button", { name: "Play all" })).toBeTruthy()
    fireEvent.click(bar().getByRole("button", { name: "Play all" }))
    expect(bar().getByRole("button", { name: "Pause all" })).toBeTruthy()
    act(() => void cells[0].el.pause()) // one paused by hand: another still plays
    expect(bar().getByRole("button", { name: "Pause all" })).toBeTruthy()
    act(() => void cells[1].el.pause())
    expect(bar().getByRole("button", { name: "Play all" })).toBeTruthy()
    act(() => void cells[0].el.play())
    expect(bar().getByRole("button", { name: "Pause all" })).toBeTruthy()
  })

  it("Wait for ready blocks the button and Space until every cell can play through, but never blocks pausing", () => {
    localStorage.setItem("packrat:compare-wait-for-ready", "true")
    const cells = setup([10, 10])
    fireEvent.click(bar().getByRole("button", { name: "Play all" }))
    fireEvent.keyDown(document.body, { key: " " })
    for (const c of cells) expect(c.el.play).not.toHaveBeenCalled()
    expect(bar().getByRole("button", { name: "Play all" }).getAttribute("aria-disabled")).toBe("true")
    ready([cells[0]])
    fireEvent.keyDown(document.body, { key: " " })
    for (const c of cells) expect(c.el.play).not.toHaveBeenCalled()
    ready([cells[1]])
    expect(bar().getByRole("button", { name: "Play all" }).getAttribute("aria-disabled")).toBeNull()
    fireEvent.keyDown(document.body, { key: " " })
    for (const c of cells) expect(c.el.play).toHaveBeenCalledTimes(1)
    act(() => void cells[0].el.dispatchEvent(new Event("waiting"))) // one stalls: pausing still works
    fireEvent.keyDown(document.body, { key: " " })
    for (const c of cells) expect(c.el.pause).toHaveBeenCalledTimes(1)
  })

  it("keeps the Preload and Wait for ready switches and their storage keys", async () => {
    setup([10])
    const user = userEvent.setup()
    const wait = bar().getByRole("switch", { name: "Wait for ready" })
    expect(wait.getAttribute("aria-checked")).toBe("false")
    await user.click(wait)
    expect(localStorage.getItem("packrat:compare-wait-for-ready")).toBe("true")
    await user.click(bar().getByRole("switch", { name: "Preload" }))
    expect(localStorage.getItem("packrat:compare-preload")).toBe("false")
  })

  it("skips private (locked) cells in every global control and counts them ready", () => {
    localStorage.setItem("packrat:compare-wait-for-ready", "true")
    h.items = []
    const cells = setup([10, 10, 10], { 2: { blurred: true } })
    expect(cells).toHaveLength(2) // the locked cell mounts no element
    expect(screen.getByText("This item is private")).toBeTruthy()
    ready(cells)
    fireEvent.keyDown(document.body, { key: " " })
    for (const c of cells) expect(c.el.play).toHaveBeenCalledTimes(1)
    fireEvent.keyDown(document.body, { key: "ArrowRight" })
    for (const c of cells) expect(c.s.currentTime).toBe(5)
  })

  it("a private cell revealed later adopts the global speed, and the master volume only once it was moved", async () => {
    const cells = setup([10, 10], { 2: { blurred: true } })
    expect(cells).toHaveLength(1)
    const user = userEvent.setup()
    await user.click(bar().getByRole("button", { name: /Playback speed, 1×/ }))
    await user.click(await screen.findByRole("menuitemradio", { name: "0.5×" }))
    fireEvent.change(bar().getByRole("slider", { name: "Volume" }), { target: { value: "0.4" } })
    await user.click(screen.getByText("This item is private"))
    const videos = Array.from(document.querySelectorAll("video"))
    expect(videos).toHaveLength(2)
    expect(videos[1].playbackRate).toBe(0.5)
    expect(videos[1].volume).toBe(0.4)
  })
})

describe("ComparePlayPage cell fullscreen", () => {
  const container = () => frames()[0].closest("[tabindex='-1']") as HTMLElement
  const setFullscreenElement = (node: Element | null) => {
    Object.defineProperty(document, "fullscreenElement", { configurable: true, get: () => node })
    act(() => void document.dispatchEvent(new Event("fullscreenchange")))
  }
  // One spy on the prototype sees requestFullscreen on any element; mock.contexts says which one.
  let request: ReturnType<typeof vi.fn<(this: Element) => Promise<void>>>
  let exit: ReturnType<typeof vi.fn<() => Promise<void>>>
  beforeEach(() => {
    request = vi.fn(function (this: Element) {
      return Promise.resolve()
    })
    exit = vi.fn(() => Promise.resolve())
    Object.defineProperty(Element.prototype, "requestFullscreen", { configurable: true, writable: true, value: request })
    Object.defineProperty(document, "exitFullscreen", { configurable: true, value: exit })
  })
  afterEach(() => {
    setFullscreenElement(null)
    Reflect.deleteProperty(Element.prototype, "requestFullscreen")
    Reflect.deleteProperty(document, "exitFullscreen")
  })
  const pageButton = () => bar().getByRole("button", { name: /full screen/i })

  it("every video cell has its own fullscreen button, separate from the page's", () => {
    setup([10, 20, 5])
    expect(screen.getAllByRole("button", { name: "Fullscreen" })).toHaveLength(3)
    expect(pageButton().getAttribute("aria-label")).toBe("Full screen")
  })

  it("F with a cell focused fullscreens that cell, not the page, and the global scope stays out", () => {
    const cells = setup([60, 60])
    cells[0].s.currentTime = 20
    cells[1].s.currentTime = 20
    frames()[1].focus()
    fireEvent.keyDown(document.activeElement!, { key: "f" })
    expect(request).toHaveBeenCalledTimes(1)
    expect(request.mock.contexts[0]).toBe(frames()[1])
    expect(exit).not.toHaveBeenCalled()
    setFullscreenElement(frames()[1])
    // Still focused in the cell: the cell's keys act on it alone (Space plays only it, arrows seek only it).
    expect(frames()[1].contains(document.activeElement)).toBe(true)
    fireEvent.keyDown(document.activeElement!, { key: " " })
    fireEvent.keyDown(document.activeElement!, { key: "ArrowRight" })
    expect(cells[1].el.play).toHaveBeenCalledTimes(1)
    expect(cells[0].el.play).not.toHaveBeenCalled()
    expect([cells[0].s.currentTime, cells[1].s.currentTime]).toEqual([20, 25])
    fireEvent.keyDown(document.activeElement!, { key: "f" }) // F again leaves the cell's fullscreen, once
    expect(exit).toHaveBeenCalledTimes(1)
    expect(request).toHaveBeenCalledTimes(1)
  })

  it("after a click on a cell's button, Space and arrows act on that cell alone", async () => {
    const cells = setup([60, 60])
    const user = userEvent.setup()
    await user.click(within(frames()[0]).getByRole("button", { name: "Fullscreen" }))
    setFullscreenElement(frames()[0])
    await user.keyboard(" ")
    await user.keyboard("{ArrowRight}")
    expect(cells[0].el.play).toHaveBeenCalledTimes(1)
    expect(cells[1].el.play).not.toHaveBeenCalled()
    expect([cells[0].s.currentTime, cells[1].s.currentTime]).toEqual([5, 0])
    expect(request).toHaveBeenCalledTimes(1) // Space did not press the button again
    expect(exit).not.toHaveBeenCalled()
  })

  it("F with nothing focused fullscreens the page container", () => {
    setup([10, 10])
    fireEvent.keyDown(document.body, { key: "f" })
    expect(request).toHaveBeenCalledTimes(1)
    expect(request.mock.contexts[0]).toBe(container())
  })

  it("a cell's button and double-click fullscreen that cell; the other cells keep playing, unmuted", () => {
    const cells = setup([10, 10])
    act(() => void cells.forEach((c) => c.el.play()))
    fireEvent.click(within(frames()[0]).getByRole("button", { name: "Fullscreen" }))
    fireEvent.doubleClick(frames()[1].querySelector("[data-slot=player-surface]")!)
    expect(request.mock.contexts).toEqual([frames()[0], frames()[1]])
    setFullscreenElement(frames()[0])
    for (const c of cells) {
      expect(c.s.paused).toBe(false)
      expect(c.s.muted).toBe(false)
      expect(c.el.pause).not.toHaveBeenCalled()
    }
  })

  it("page fullscreen, then a cell on top of it, then back: the page button's state follows each step", () => {
    setup([10, 10])
    fireEvent.click(pageButton())
    expect(request.mock.contexts[0]).toBe(container())
    setFullscreenElement(container())
    expect(pageButton().getAttribute("aria-label")).toBe("Exit full screen")
    frames()[0].focus()
    fireEvent.keyDown(document.activeElement!, { key: "f" })
    expect(request.mock.contexts[1]).toBe(frames()[0]) // nested on top of the page, not an exit
    expect(exit).not.toHaveBeenCalled()
    setFullscreenElement(frames()[0])
    expect(within(frames()[0]).getByRole("button", { name: "Exit fullscreen" })).toBeTruthy()
    setFullscreenElement(container()) // the cell exits: back to the page's fullscreen
    expect(pageButton().getAttribute("aria-label")).toBe("Exit full screen")
    expect(within(frames()[0]).getByRole("button", { name: "Fullscreen" })).toBeTruthy()
    setFullscreenElement(null) // Esc: out of both
    expect(pageButton().getAttribute("aria-label")).toBe("Full screen")
  })

  it("a cell fullscreened first, then left: the page button never claimed fullscreen", () => {
    setup([10, 10])
    fireEvent.click(within(frames()[1]).getByRole("button", { name: "Fullscreen" }))
    setFullscreenElement(frames()[1])
    expect(pageButton().getAttribute("aria-label")).toBe("Full screen")
    setFullscreenElement(null)
    expect(pageButton().getAttribute("aria-label")).toBe("Full screen")
    expect(within(frames()[1]).getByRole("button", { name: "Fullscreen" })).toBeTruthy()
  })
})

describe("ComparePlayPage quality", () => {
  const KEY = "packrat:compare-quality"
  const tiers = (...heights: number[]) => heights.map((height) => ({ height, width: height, sizeBytes: height * 1000 }))
  const chips = () => Array.from(document.querySelectorAll<HTMLElement>("[data-slot=compare-quality-chip]"))
  const chip = (id: number) => screen.queryByRole("button", { name: new RegExp(`^Quality of Clip ${id}:`) })
  const pill = () => bar().queryByRole("button", { name: /^Quality · / })
  const sources = () => Array.from(document.querySelectorAll("video"), (v) => v.getAttribute("src"))
  const original = (id: number) => `/media-files/clip${id}.mp4`
  const tier = (id: number, height: number) => `/api/library/${id}/tiers/${height}`
  const rows = () => screen.getAllByRole("menuitemradio").map((r) => [r.textContent, r.getAttribute("aria-checked")])

  async function choose(user: ReturnType<typeof userEvent.setup>, trigger: HTMLElement, name: RegExp) {
    await user.click(trigger)
    await user.click(await screen.findByRole("menuitemradio", { name }))
  }

  // Cells 1 and 2 have lower resolutions, cell 3 has none.
  const three = (extra: Record<number, Record<string, unknown>> = {}) =>
    setup([60, 120, 30], { 1: { tiers: tiers(720, 480), fileSizeBytes: 9_000_000 }, 2: { tiers: tiers(480, 360) }, ...extra })

  it("starts on the original everywhere, with a chip only on videos that have lower resolutions", () => {
    three()
    expect(sources()).toEqual([original(1), original(2), original(3)])
    expect(chips().map((c) => c.textContent)).toEqual(["Original", "Original"])
    expect(chip(3)).toBeNull()
    expect(pill()!.textContent).toBe("Quality · Original")
    expect(document.querySelector("source")).toBeNull()
  })

  it("has no pill and no chip without any lower resolution, and no chip on an audio cell", () => {
    setup([10, 10], { 1: { filename: "a.mp3", path: "a.mp3", tiers: tiers(720) } })
    expect(bar().getByRole("button", { name: "Play all" })).toBeTruthy() // sentinel: the bar rendered
    expect(pill()).toBeNull()
    expect(chips()).toHaveLength(0)
  })

  it("a cell's menu lists the original and its resolutions with sizes, and switches that cell only", async () => {
    const user = userEvent.setup()
    three()
    await user.click(chip(1)!)
    expect(await screen.findByText("This video")).toBeTruthy()
    expect(rows()).toEqual([
      ["Original8.6 MB", "true"],
      ["720p703.1 KB", "false"],
      ["480p468.8 KB", "false"],
    ])
    await user.click(screen.getByRole("menuitemradio", { name: /480p/ }))
    expect(sources()).toEqual([tier(1, 480), original(2), original(3)])
    expect(chip(1)!.textContent).toBe("480p")
    expect(chip(1)!.getAttribute("aria-label")).toBe("Quality of Clip 1: 480p")
    expect(pill()!.textContent).toBe("Quality · Mixed")
    expect(localStorage.getItem(KEY)).toBeNull()
  })

  it("a chip on a lower resolution stays visible with the bar hidden; the Original one follows the bar", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    const cells = three()
    await choose(user, chip(1)!, /480p/)
    act(() => void cells.forEach((c) => c.el.play()))
    await act(() => vi.advanceTimersByTimeAsync(10_000))
    expect(chip(2)!.className).toContain("opacity-0")
    expect(chip(1)!.className).toContain("opacity-100")
    expect(chip(1)!.className).not.toContain("opacity-0")
    vi.useRealTimers()
  })

  it("the chip is not a click or double-click on the video", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const request = vi.fn(() => Promise.resolve())
    Object.defineProperty(Element.prototype, "requestFullscreen", { configurable: true, writable: true, value: request })
    const cells = three()
    fireEvent.click(chip(1)!, { detail: 1 })
    fireEvent.click(chip(1)!, { detail: 2 })
    fireEvent.doubleClick(chip(1)!, { detail: 2 })
    await act(() => vi.advanceTimersByTimeAsync(PLAYER_CLICK_DELAY_MS * 3))
    expect(cells[0].el.play).not.toHaveBeenCalled()
    expect(request).not.toHaveBeenCalled()
    fireEvent.click(frames()[0].querySelector("[data-slot=player-surface]")!) // sentinel: the video itself does play
    await act(() => vi.advanceTimersByTimeAsync(PLAYER_CLICK_DELAY_MS * 3))
    expect(cells[0].el.play).toHaveBeenCalledTimes(1)
    Reflect.deleteProperty(Element.prototype, "requestFullscreen")
    vi.useRealTimers()
  })

  it("gives the cell the focus after a mouse choice, and keeps it on the chip after a keyboard one", async () => {
    const user = userEvent.setup()
    three()
    await choose(user, chip(1)!, /480p/)
    await waitFor(() => expect(document.activeElement).toBe(frames()[0]))
    chip(1)!.focus()
    await user.keyboard("{Enter}")
    await screen.findByText("This video")
    await user.keyboard("{Escape}")
    await waitFor(() => expect(document.activeElement).toBe(chip(1)))
  })

  it("the pill lists every resolution with how many videos have it, sets all cells and clears their own choices", async () => {
    const user = userEvent.setup()
    three()
    await choose(user, chip(2)!, /360p/)
    await user.click(pill()!)
    expect(await screen.findByText("All videos")).toBeTruthy()
    expect(rows()).toEqual([
      ["Original", "false"], // nothing is checked while Mixed
      ["720p1 of 3", "false"],
      ["480p2 of 3", "false"],
      ["360p1 of 3", "false"],
    ])
    expect(screen.getByText(/use the next lower one/)).toBeTruthy()
    await user.click(screen.getByRole("menuitemradio", { name: /720p/ }))
    // Cell 2 has no 720p: the next lower one. Cell 3 has none: the original.
    expect(sources()).toEqual([tier(1, 720), tier(2, 480), original(3)])
    expect(chips().map((c) => c.textContent)).toEqual(["720p", "480p"])
    expect(pill()!.textContent).toBe("Quality · 720p")
    await choose(user, pill()!, /Original/)
    expect(sources()).toEqual([original(1), original(2), original(3)])
    expect(localStorage.getItem(KEY)).toBeNull()
  })

  it("remembers the global choice only, and leaves the item player's preference alone", async () => {
    localStorage.setItem("packrat:player-quality", "auto")
    const user = userEvent.setup()
    three()
    expect(sources()).toEqual([original(1), original(2), original(3)])
    await choose(user, pill()!, /480p/)
    await choose(user, chip(1)!, /720p/)
    expect(localStorage.getItem(KEY)).toBe("480")
    expect(localStorage.getItem("packrat:player-quality")).toBe("auto")
    cleanup()
    three()
    expect(sources()).toEqual([tier(1, 480), tier(2, 480), original(3)])
    expect(pill()!.textContent).toBe("Quality · 480p")
  })

  it("reads an invalid stored value as the original", () => {
    localStorage.setItem(KEY, "999")
    three()
    expect(sources()).toEqual([original(1), original(2), original(3)])
    expect(pill()!.textContent).toBe("Quality · Original")
  })

  it("gives a private cell no chip until it is revealed, then the global value", async () => {
    localStorage.setItem(KEY, "480")
    const user = userEvent.setup()
    three({ 2: { tiers: tiers(480), blurred: true } })
    expect(chip(1)).toBeTruthy() // sentinel: chips rendered
    expect(chips()).toHaveLength(1)
    await user.click(screen.getByText("This item is private"))
    expect(chip(2)!.textContent).toBe("480p")
    expect(sources()).toEqual([tier(1, 480), tier(2, 480), original(3)])
    expect(pill()!.textContent).toBe("Quality · 480p")
  })

  it("a switching cell blocks Play all until it can play again", async () => {
    localStorage.setItem("packrat:compare-wait-for-ready", "true")
    const user = userEvent.setup()
    const cells = three()
    ready(cells)
    const play = () => bar().getByRole("button", { name: "Play all" }).getAttribute("aria-disabled")
    expect(play()).toBeNull()
    await choose(user, pill()!, /480p/)
    act(() => void cells[0].el.dispatchEvent(new Event("emptied"))) // what a new src does in a browser
    expect(play()).toBe("true")
    ready([cells[0]])
    expect(play()).toBeNull()
  })

  it("keeps the seek bar's range while a cell has no duration, and can still seek that cell", () => {
    const cells = three()
    const slider = bar().getByRole("slider", { name: "Seek" })
    expect(slider.getAttribute("aria-valuemax")).toBe("120")
    cells[1].s.duration = NaN // the longest one is reloading
    cells[0].s.currentTime = 7
    act(() => void cells[1].el.dispatchEvent(new Event("emptied")))
    expect(bar().getByText("0:07 / 2:00")).toBeTruthy()
    ;(slider.firstElementChild as HTMLElement).getBoundingClientRect = () => rect(200)
    fireEvent.pointerDown(slider, { clientX: 100, pointerId: 1 })
    expect(cells.map((c) => c.s.currentTime)).toEqual([60, 60, 30])
  })

  it("mounts a cell's menu outside the cell (neighbours would paint over it), inside whatever is fullscreen", async () => {
    const user = userEvent.setup()
    three()
    await user.click(chip(1)!)
    expect(frames()[0].contains(await screen.findByRole("menu"))).toBe(false)
    await user.keyboard("{Escape}")
    Object.defineProperty(document, "fullscreenElement", { configurable: true, get: () => frames()[0] })
    await user.click(chip(1)!)
    expect(frames()[0].contains(await screen.findByRole("menu"))).toBe(true)
    Reflect.deleteProperty(document, "fullscreenElement")
  })
})
