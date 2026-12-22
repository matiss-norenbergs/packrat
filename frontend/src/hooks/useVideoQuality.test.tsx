import { act, fireEvent, render, screen } from "@testing-library/react"
import { useRef } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { syncMediaOnReady } from "@/lib/mediaSeek"
import { PROBE_REUSE_MS } from "@/lib/autoQuality"
import { forgetThroughput, probeThroughput } from "@/lib/qualityProbe"
import type { LibraryItem } from "@/types/api"
import { useVideoQuality } from "./useVideoQuality"

vi.mock("@/lib/qualityProbe", async (original) => ({ ...(await original<typeof import("@/lib/qualityProbe")>()), probeThroughput: vi.fn() }))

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
const speed = (bps: number) => ({ bps, complete: true })

/** jsdom has no layout: give every video element this short side. */
const screenSide = (side: number) => {
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(side * 2)
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(side)
}

/** Plays into a stall, which steps Auto down. Needs fake timers. */
async function stall() {
  const m = media({ readyState: 4, currentTime: 33, paused: false, playbackRate: 1.5 })
  Object.defineProperty(m.el, "buffered", { configurable: true, get: () => ({ length: 0 }) })
  act(() => {
    fireEvent(m.el, new Event("playing"))
    fireEvent(m.el, new Event("waiting"))
  })
  await act(() => vi.advanceTimersByTimeAsync(3000))
  return m
}

describe("useVideoQuality: auto", () => {
  beforeEach(() => {
    // The clock and layout spies of one test must not reach the next.
    vi.restoreAllMocks()
    probe.mockReset()
    forgetThroughput()
    localStorage.setItem("packrat:player-quality", "auto")
  })

  it("sets no source until the probe has picked a file", async () => {
    probe.mockResolvedValue(speed(4e6))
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
    await flush()
    expect(src()).toBe("/media-files/m/a.mp4")
    expect(shown()).toBe("none")
    expect(probe).not.toHaveBeenCalled()
    expect(localStorage.getItem("packrat:player-quality")).toBe("auto")
  })

  it("offers Auto once a tier appears, without restarting the video", async () => {
    const second = render(<Player item={{ ...measured(), tiers: [] }} />)
    const m = media({ readyState: 4, currentTime: 33, paused: false, playbackRate: 1.5 })
    second.rerender(<Player item={measured()} />)
    await flush()
    expect(shown()).toBe("auto null")
    expect(src()).toBe("/media-files/m/a.mp4")
    expect(m.state).toMatchObject({ currentTime: 33, paused: false })
    expect(probe).not.toHaveBeenCalled()
  })

  it("falls back to the original when the last tier goes away", async () => {
    probe.mockResolvedValue(speed(4e6))
    const view = render(<Player item={measured()} />)
    await flush()
    const m = media({ readyState: 4, currentTime: 33, paused: false, playbackRate: 1.5 })
    view.rerender(<Player item={{ ...measured(), tiers: [] }} />)
    expect(src()).toBe("/media-files/m/a.mp4")
    expect(shown()).toBe("none")
    m.reload()
    m.loaded()
    expect(m.state).toMatchObject({ currentTime: 33, paused: false, playbackRate: 1.5 })
    expect(document.querySelector("video")).toBe(m.el)
    expect(localStorage.getItem("packrat:player-quality")).toBe("auto")
  })

  it("plays the original when the tiers go away during the probe", async () => {
    probe.mockReturnValue(new Promise(() => {}))
    const view = render(<Player item={measured()} />)
    view.rerender(<Player item={{ ...measured(), tiers: [] }} />)
    expect(src()).toBe("/media-files/m/a.mp4")
    expect(probe.mock.calls[0]?.[1].aborted).toBe(true)
  })

  it("takes the smallest file on a save-data connection, without probing", async () => {
    vi.stubGlobal("navigator", { connection: { saveData: true } })
    render(<Player item={measured()} />)
    await flush()
    expect(src()).toBe("/api/library/7/tiers/480")
    expect(probe).not.toHaveBeenCalled()
  })

  it("is switched off by a manual choice and on again by choosing it, without restarting the video", async () => {
    probe.mockResolvedValue(speed(100e6))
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
    probe.mockResolvedValue(speed(100e6))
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

  const other = () => ({ ...measured(), id: 8, path: "m/b.mp4" })
  /** Plays one video and leaves it, so that its measurement is remembered. */
  async function watch() {
    const view = render(<Player item={measured()} />)
    await flush()
    view.unmount()
    probe.mockClear()
  }

  it("starts the next video from a recent measurement, without probing", async () => {
    probe.mockResolvedValue(speed(4e6))
    await watch()
    render(<Player item={other()} />)
    // No flush: there is nothing to wait for.
    expect(src()).toBe("/api/library/8/tiers/720")
    expect(shown()).toBe("auto 720")
    expect(probe).not.toHaveBeenCalled()
  })

  it("measures again once the measurement is old", async () => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(1_000_000)
    probe.mockResolvedValue(speed(4e6))
    await watch()
    clock.mockReturnValue(1_000_000 + PROBE_REUSE_MS)
    render(<Player item={other()} />)
    expect(shown()).toBe("auto undefined")
    expect(probe).toHaveBeenCalledOnce()
    await flush()
  })

  it("measures when Auto is chosen in the menu, however recent the last measurement", async () => {
    probe.mockResolvedValue(speed(4e6))
    await watch()
    render(<Player item={other()} />)
    pick("480")
    pick("auto")
    expect(probe).toHaveBeenCalledOnce()
    await flush()
  })

  it("applies the screen size to each video, from the same measurement", async () => {
    screenSide(1080)
    probe.mockResolvedValue(speed(100e6))
    await watch()
    screenSide(400)
    render(<Player item={other()} />)
    expect(src()).toBe("/api/library/8/tiers/480")
    expect(probe).not.toHaveBeenCalled()
  })

  it("does not remember a failed or timed-out probe", async () => {
    for (const result of [null, { bps: 0, complete: false }, { bps: 1e6, complete: false }]) {
      probe.mockResolvedValue(result)
      await watch()
      render(<Player item={other()} />).unmount()
      expect(probe).toHaveBeenCalledOnce()
    }
  })

  it("measures again after a step down", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    probe.mockResolvedValue(speed(100e6))
    const view = render(<Player item={measured()} />)
    await flush()
    await stall()
    expect(shown()).toBe("auto 720")
    view.unmount()
    probe.mockClear()
    render(<Player item={other()} />)
    expect(probe).toHaveBeenCalledOnce()
    await flush()
  })

  it("forgets the measurement on a save-data connection", async () => {
    probe.mockResolvedValue(speed(100e6))
    await watch()
    vi.stubGlobal("navigator", { connection: { saveData: true } })
    render(<Player item={other()} />).unmount()
    vi.unstubAllGlobals()
    render(<Player item={other()} />)
    expect(probe).toHaveBeenCalledOnce()
    await flush()
  })
})
