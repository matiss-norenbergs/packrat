import { act, fireEvent, render, screen } from "@testing-library/react"
import { useRef } from "react"
import { describe, expect, it, vi } from "vitest"
import { syncMediaOnReady } from "@/lib/mediaSeek"
import type { LibraryItem } from "@/types/api"
import { useVideoQuality } from "./useVideoQuality"

const tiers = (...heights: number[]) => heights.map((height) => ({ height, width: height, sizeBytes: 1 }))
const item = (over: Partial<LibraryItem> = {}) => ({ id: 7, path: "m/a.mp4", tiers: tiers(720, 480), ...over }) as LibraryItem

function Player({ item }: { item: LibraryItem }) {
  const ref = useRef<HTMLVideoElement>(null)
  const quality = useVideoQuality(ref, item, item.path)
  return (
    <div>
      <video ref={ref} />
      <output>{quality ? String(quality.value) : "none"}</output>
      {[null, 720, 480].map((h) => (
        <button key={String(h)} onClick={() => quality?.onChange(h)}>
          pick {String(h)}
        </button>
      ))}
    </div>
  )
}

// jsdom loads nothing: stand in for what the element would report.
function media(state: { readyState: number; currentTime: number; paused: boolean; playbackRate: number }) {
  const el = document.querySelector("video")!
  for (const key of ["readyState", "currentTime", "paused", "playbackRate"] as const) {
    Object.defineProperty(el, key, { configurable: true, get: () => state[key], set: (v) => { state[key] = v as never } })
  }
  const play = vi.fn(async () => void (state.paused = false))
  el.play = play
  /** What setting `src` does in a browser. */
  const reload = () => Object.assign(state, { readyState: 0, currentTime: 0, paused: true, playbackRate: 1 })
  const loaded = () => {
    state.readyState = 1
    act(() => void fireEvent(el, new Event("loadedmetadata")))
  }
  return { el, state, play, reload, loaded }
}

const pick = (label: string) => act(() => screen.getByRole("button", { name: `pick ${label}` }).click())
const src = () => document.querySelector("video")!.getAttribute("src")

describe("useVideoQuality", () => {
  it("plays the original by default, the remembered height or the nearest lower one otherwise", () => {
    const view = render(<Player item={item()} />)
    expect(src()).toBe("/media-files/m/a.mp4")
    view.unmount()

    localStorage.setItem("packrat:player-quality", "720")
    const second = render(<Player item={item()} />)
    expect(src()).toBe("/api/library/7/tiers/720")
    second.unmount()

    const third = render(<Player item={item({ tiers: tiers(480) })} />)
    expect(src()).toBe("/api/library/7/tiers/480")
    third.unmount()

    render(<Player item={item({ tiers: [] })} />)
    expect(src()).toBe("/media-files/m/a.mp4")
    expect(screen.getByRole("status")).toHaveTextContent("none")
  })

  it("keeps the time, play state and speed across a switch, and remembers the choice", () => {
    render(<Player item={item()} />)
    const m = media({ readyState: 4, currentTime: 33, paused: false, playbackRate: 1.5 })
    const element = m.el
    pick("480")
    expect(src()).toBe("/api/library/7/tiers/480")
    expect(localStorage.getItem("packrat:player-quality")).toBe("480")
    m.reload()
    m.loaded()
    expect(m.state).toMatchObject({ currentTime: 33, paused: false, playbackRate: 1.5 })
    expect(document.querySelector("video")).toBe(element)

    // A paused video stays paused.
    m.state.paused = true
    m.play.mockClear()
    pick("null")
    expect(src()).toBe("/media-files/m/a.mp4")
    expect(localStorage.getItem("packrat:player-quality")).toBeNull()
    m.reload()
    m.loaded()
    expect(m.state.currentTime).toBe(33)
    expect(m.play).not.toHaveBeenCalled()
  })

  it("keeps the first position when a second switch overtakes the load", () => {
    render(<Player item={item()} />)
    const m = media({ readyState: 4, currentTime: 50, paused: true, playbackRate: 1 })
    pick("720")
    m.reload()
    pick("480")
    m.reload()
    m.loaded()
    expect(m.state.currentTime).toBe(50)
  })

  it("falls back when the tier being played is deleted, and ignores a newly generated one", () => {
    localStorage.setItem("packrat:player-quality", "720")
    const view = render(<Player item={item({ tiers: tiers(480) })} />)
    view.rerender(<Player item={item({ tiers: tiers(720, 480) })} />)
    expect(src()).toBe("/api/library/7/tiers/480")
    view.rerender(<Player item={item({ tiers: [] })} />)
    expect(src()).toBe("/media-files/m/a.mp4")
  })

  it("does not repeat the page's first resume seek after a switch", () => {
    render(<Player item={item()} />)
    const m = media({ readyState: 0, currentTime: 0, paused: true, playbackRate: 1 })
    syncMediaOnReady(m.el, 40, false)
    m.loaded()
    expect(m.state.currentTime).toBe(40)
    m.state.currentTime = 90
    pick("480")
    m.reload()
    m.loaded()
    expect(m.state.currentTime).toBe(90)
  })
})
