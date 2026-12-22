import { act, fireEvent, render, screen } from "@testing-library/react"
import { useRef } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { syncMediaOnReady } from "@/lib/mediaSeek"
import { probeThroughput } from "@/lib/qualityProbe"
import type { LibraryItem } from "@/types/api"
import { useVideoQuality } from "./useVideoQuality"

vi.mock("@/lib/qualityProbe", () => ({ probeThroughput: vi.fn() }))

const tiers = (...heights: number[]) => heights.map((height) => ({ height, width: height, sizeBytes: 1 }))
const item = (over: Partial<LibraryItem> = {}) => ({ id: 7, path: "m/a.mp4", tiers: tiers(720, 480), ...over }) as LibraryItem

function Player({ item }: { item: LibraryItem }) {
  const ref = useRef<HTMLVideoElement>(null)
  const quality = useVideoQuality(ref, item, item.path)
  return (
    <div>
      <video ref={ref} />
      <output>{quality ? `${quality.auto ? "auto " : ""}${String(quality.value)}` : "none"}</output>
      {([null, 720, 480, "auto"] as const).map((h) => (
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

// 480p 1, 720p 2 and the original 8 Mbit/s.
const measured = () =>
  item({
    tiers: [
      { height: 720, width: 1280, sizeBytes: 25_000_000 },
      { height: 480, width: 854, sizeBytes: 12_500_000 },
    ],
    duration: 100,
    fileSizeBytes: 100_000_000,
    resolution: "1920x1080",
  })

const shown = () => screen.getByRole("status").textContent
const probe = vi.mocked(probeThroughput)
const flush = () => act(async () => {})

describe("useVideoQuality: auto", () => {
  beforeEach(() => {
    probe.mockReset()
    localStorage.setItem("packrat:player-quality", "auto")
  })

  it("sets no source until the probe has picked a file", async () => {
    probe.mockResolvedValue(4e6)
    render(<Player item={measured()} />)
    expect(src()).toBeNull()
    expect(shown()).toBe("auto undefined")
    await flush()
    expect(src()).toBe("/api/library/7/tiers/720")
    expect(shown()).toBe("auto 720")
    expect(probe).toHaveBeenCalledWith("/api/library/7/tiers/480", expect.any(AbortSignal))
    expect(localStorage.getItem("packrat:player-quality")).toBe("auto")
  })

  it("plays the original when the probe fails, and without tiers measures nothing", async () => {
    probe.mockResolvedValue(null)
    const view = render(<Player item={measured()} />)
    await flush()
    expect(src()).toBe("/media-files/m/a.mp4")
    expect(shown()).toBe("auto null")
    view.unmount()

    probe.mockClear()
    render(<Player item={item({ tiers: [] })} />)
    expect(src()).toBe("/media-files/m/a.mp4")
    expect(shown()).toBe("auto null")
    expect(probe).not.toHaveBeenCalled()
  })

  it("takes the smallest file on a save-data connection, without probing", async () => {
    vi.stubGlobal("navigator", { connection: { saveData: true } })
    render(<Player item={measured()} />)
    await flush()
    expect(src()).toBe("/api/library/7/tiers/480")
    expect(probe).not.toHaveBeenCalled()
  })

  it("is switched off by a manual choice and on again by choosing it, without restarting the video", async () => {
    probe.mockResolvedValue(100e6)
    render(<Player item={measured()} />)
    await flush()
    const m = media({ readyState: 4, currentTime: 33, paused: false, playbackRate: 1.5 })
    pick("480")
    expect(shown()).toBe("480")
    expect(localStorage.getItem("packrat:player-quality")).toBe("480")
    m.reload()
    m.loaded()

    pick("auto")
    // The current file keeps playing while the connection is measured.
    expect(src()).toBe("/api/library/7/tiers/480")
    expect(localStorage.getItem("packrat:player-quality")).toBe("auto")
    await flush()
    expect(src()).toBe("/media-files/m/a.mp4")
    m.reload()
    m.loaded()
    expect(m.state).toMatchObject({ currentTime: 33, paused: false, playbackRate: 1.5 })
  })

  it("steps down after a stall, keeping time, play state, speed and the saved choice", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    probe.mockResolvedValue(100e6)
    render(<Player item={measured()} />)
    await flush()
    expect(src()).toBe("/media-files/m/a.mp4")
    const m = media({ readyState: 4, currentTime: 33, paused: false, playbackRate: 1.5 })
    Object.defineProperty(m.el, "buffered", { configurable: true, get: () => ({ length: 0 }) })
    act(() => {
      fireEvent(m.el, new Event("playing"))
      fireEvent(m.el, new Event("waiting"))
    })
    await act(() => vi.advanceTimersByTimeAsync(3000))
    expect(src()).toBe("/api/library/7/tiers/720")
    expect(shown()).toBe("auto 720")
    expect(localStorage.getItem("packrat:player-quality")).toBe("auto")
    m.reload()
    m.loaded()
    expect(m.state).toMatchObject({ currentTime: 33, paused: false, playbackRate: 1.5 })
    expect(document.querySelector("video")).toBe(m.el)
  })
})
