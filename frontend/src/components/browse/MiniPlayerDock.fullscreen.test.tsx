import { act, fireEvent, render, screen } from "@testing-library/react"
import { useEffect } from "react"
import { MemoryRouter } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeMedia } from "@/components/player/fakeMedia"
import { TooltipProvider } from "@/components/ui/tooltip"
import type { LibraryItem } from "@/types/api"
import { MiniPlayerProvider, useMiniPlayer } from "./MiniPlayerContext"
import { MiniPlayerDock } from "./MiniPlayerDock"

// The Browse mini player is the other compact skin: it must not pick up the compare cells' opt-in fullscreen.
function Minimized({ filename = "clip.webm" }: { filename?: string }) {
  const { minimize } = useMiniPlayer()
  useEffect(() => {
    minimize({ id: 3, title: "Clip", filename, path: filename, status: "ready" } as LibraryItem, 0, true)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- minimize once on mount
  }, [])
  return null
}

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

describe("MiniPlayerDock (compact, no opt-in)", () => {
  it("has no fullscreen button; double-click and F do nothing and a click plays at once", () => {
    render(
      <MemoryRouter>
        <TooltipProvider>
          <MiniPlayerProvider>
            <Minimized />
            <MiniPlayerDock />
          </MiniPlayerProvider>
        </TooltipProvider>
      </MemoryRouter>,
    )
    const el = document.querySelector("video") as HTMLVideoElement
    fakeMedia(el, { duration: 30 })
    act(() => void el.dispatchEvent(new Event("loadedmetadata")))
    const frame = screen.getByRole("group", { name: "Video player" })
    expect(screen.queryByRole("button", { name: /fullscreen/i })).toBeNull()
    const surface = frame.querySelector("[data-slot=player-surface]") as HTMLElement
    fireEvent.click(surface)
    expect(el.play).toHaveBeenCalledTimes(1) // no click delay: the sentinel that the surface handler ran
    fireEvent.doubleClick(surface)
    frame.focus()
    fireEvent.keyDown(document.activeElement!, { key: "f" })
    fireEvent.keyDown(document.activeElement!, { key: "m" }) // sentinel: the focused skin handled the next key
    expect(el.muted).toBe(true)
    expect(request).not.toHaveBeenCalled()
  })
})

describe("MiniPlayerDock bar style", () => {
  const dock = (filename: string) =>
    render(
      <MemoryRouter>
        <TooltipProvider>
          <MiniPlayerProvider>
            <Minimized filename={filename} />
            <MiniPlayerDock />
          </MiniPlayerProvider>
        </TooltipProvider>
      </MemoryRouter>,
    )
  const bar = () => document.querySelector("[data-slot=player-bar]") as HTMLElement

  it("a video item uses the minimal bar", () => {
    dock("clip.webm")
    expect(screen.getByRole("group", { name: "Video player" })).toBeTruthy()
    expect(bar().getAttribute("data-bar-style")).toBe("minimal")
    expect(bar().querySelector(".player-pill")).not.toBeNull()
  })

  it("an audio item keeps the panel", () => {
    dock("song.mp3")
    expect(screen.getByRole("group", { name: "Audio player" })).toBeTruthy() // sentinel: the audio skin rendered
    expect(bar().getAttribute("data-bar-style")).toBeNull()
    expect(bar().querySelector(".player-pill")).toBeNull()
  })
})
