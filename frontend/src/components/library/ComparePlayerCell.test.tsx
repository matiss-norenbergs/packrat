import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeMedia } from "@/components/player/fakeMedia"
import { mockFetch } from "@/test/mockApi"
import { PLAYER_CLICK_DELAY_MS } from "@/components/player/playerTheme"
import type { LibraryItem } from "@/types/api"
import { ComparePlayerCell } from "./ComparePlayerCell"
import { RevealAllProvider } from "./RevealAllContext"

const item = (extra: Partial<LibraryItem> = {}) =>
  ({ id: 7, title: "Secret clip", filename: "clip.webm", path: "clip.webm", status: "ready", blurred: false, ...extra }) as LibraryItem

function setup(extra: Partial<LibraryItem> = {}) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <RevealAllProvider>
          <ComparePlayerCell item={item(extra)} registerMedia={() => {}} preload={false} onReadyChange={() => {}} preferredQuality={null} onQualityChange={() => {}} />
        </RevealAllProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const cell = () => document.querySelector("[data-slot=compare-cell]") as HTMLElement
const frame = () => screen.getByRole("group", { name: "Video player" })
const surface = () => frame().querySelector("[data-slot=player-surface]") as HTMLElement
const fsButton = () => screen.queryByRole("button", { name: /fullscreen/i })
// jsdom has no Element.prototype.requestFullscreen: each test gets one spy on the prototype, so a call on any element
// (the cell, the frame) is seen, and `mock.contexts` says which element it was called on.
let request: ReturnType<typeof vi.fn<(this: Element) => Promise<void>>>
beforeEach(() => {
  request = vi.fn(function (this: Element) {
    return Promise.resolve()
  })
  Object.defineProperty(Element.prototype, "requestFullscreen", { configurable: true, writable: true, value: request })
})
afterEach(() => {
  Reflect.deleteProperty(Element.prototype, "requestFullscreen")
})
const mountMedia = () => {
  const el = document.querySelector("video") as HTMLVideoElement
  const s = fakeMedia(el, { duration: 30 })
  act(() => void el.dispatchEvent(new Event("loadedmetadata")))
  return { el, s }
}

describe("ComparePlayerCell fullscreen", () => {
  it("an unlocked video cell has the fullscreen button, and it requests fullscreen on the cell's frame", () => {
    setup()
    mountMedia()
    fireEvent.click(fsButton()!)
    expect(request).toHaveBeenCalledTimes(1)
    expect(request.mock.contexts[0]).toBe(frame())
  })

  it("F on the focused cell and a double-click enter fullscreen", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    setup()
    const { el } = mountMedia()
    frame().focus()
    fireEvent.keyDown(document.activeElement!, { key: "f" })
    expect(request).toHaveBeenCalledTimes(1)
    fireEvent.click(surface(), { detail: 1 })
    fireEvent.click(surface(), { detail: 2 })
    fireEvent.doubleClick(surface(), { detail: 2 })
    await vi.advanceTimersByTimeAsync(PLAYER_CLICK_DELAY_MS * 3)
    expect(request).toHaveBeenCalledTimes(2)
    expect(el.play).not.toHaveBeenCalled()
  })

  it("a locked (private) cell offers no fullscreen: no button, no player to double-click or press F on", () => {
    setup({ blurred: true })
    expect(screen.getByText("This item is private")).toBeTruthy() // sentinel: the locked overlay rendered
    expect(fsButton()).toBeNull()
    expect(screen.queryByRole("group", { name: "Video player" })).toBeNull()
    const reveal = screen.getByRole("button", { name: /This item is private/ })
    reveal.focus()
    fireEvent.keyDown(reveal, { key: "f" })
    fireEvent.doubleClick(cell(), { detail: 2 })
    expect(request).not.toHaveBeenCalled()
    expect(document.querySelector("video")).toBeNull()
  })

  it("a double-click on the locked overlay only reveals the cell: no fullscreen and no playback from its second click", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    setup({ blurred: true })
    fireEvent.click(screen.getByRole("button", { name: /This item is private/ }), { detail: 1 })
    const { el } = mountMedia() // revealed: the skin is now under the pointer
    fireEvent.click(surface(), { detail: 2 })
    fireEvent.doubleClick(surface(), { detail: 2 })
    await vi.advanceTimersByTimeAsync(PLAYER_CLICK_DELAY_MS * 3)
    expect(request).not.toHaveBeenCalled()
    expect(el.play).not.toHaveBeenCalled()
    // Sentinel: the next, separate click and double-click work normally.
    fireEvent.click(surface(), { detail: 1 })
    await vi.advanceTimersByTimeAsync(PLAYER_CLICK_DELAY_MS + 10)
    expect(el.play).toHaveBeenCalledTimes(1)
    fireEvent.click(surface(), { detail: 1 })
    fireEvent.click(surface(), { detail: 2 })
    fireEvent.doubleClick(surface(), { detail: 2 })
    expect(request).toHaveBeenCalledTimes(1)
  })

  it("after a reveal the button, double-click and F work", () => {
    setup({ blurred: true })
    fireEvent.click(screen.getByRole("button", { name: /This item is private/ }))
    mountMedia()
    fireEvent.click(fsButton()!)
    frame().focus()
    fireEvent.keyDown(document.activeElement!, { key: "f" })
    fireEvent.doubleClick(surface(), { detail: 2 })
    expect(request).toHaveBeenCalledTimes(3)
  })

  it("an audio cell has no fullscreen button", () => {
    setup({ filename: "song.mp3", path: "song.mp3" })
    expect(screen.getByRole("group", { name: "Audio player" })).toBeTruthy()
    expect(fsButton()).toBeNull()
  })
})

describe("ComparePlayerCell waveform", () => {
  const has = { hasWaveform: true, waveformPath: "library/7/waveform/a.json" }
  const serve = () => mockFetch(() => ({ status: 200, body: { peaks: [10, 200] } }))
  const bars = () => document.querySelectorAll("[data-slot=player-wave]")

  it.each([
    ["video", "clip.webm", "wave"],
    ["audio", "song.mp3", "bars"],
  ])("draws the item's peaks in a compact %s cell as %s", async (_kind, filename, style) => {
    const fetch = serve()
    setup({ ...has, filename, path: filename })
    await waitFor(() => expect(bars()).toHaveLength(2))
    expect(!!document.querySelector("[data-slot=player-wave-area]")).toBe(style === "wave")
    expect(fetch.mock.calls[0]![0]).toContain("/library/7/waveform")
  })

  it("fetches nothing while locked", () => {
    const fetch = serve()
    setup({ ...has, blurred: true })
    expect(screen.getByText("This item is private")).toBeTruthy() // sentinel: rendered, locked
    expect(fetch).not.toHaveBeenCalled()
  })
})

describe("ComparePlayerCell bar style", () => {
  const bar = () => document.querySelector("[data-slot=player-bar]") as HTMLElement

  it("a video cell uses the minimal bar", () => {
    setup()
    expect(bar().getAttribute("data-bar-style")).toBe("minimal")
    expect(bar().querySelector(".player-pill")).not.toBeNull()
  })

  it("an audio cell keeps the panel", () => {
    setup({ filename: "song.mp3", path: "song.mp3" })
    expect(screen.getByRole("group", { name: "Audio player" })).toBeTruthy() // sentinel: the audio skin rendered
    expect(bar().getAttribute("data-bar-style")).toBeNull()
    expect(bar().querySelector(".player-pill")).toBeNull()
  })
})
