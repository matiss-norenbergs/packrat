import { describe, expect, it } from "vitest"
import {
  DRAIN_WINDOW_MS,
  MIN_SWITCH_GAP_MS,
  SEEK_GRACE_MS,
  STALL_AFTER_MS,
  UP_GAP_MS,
  capThroughput,
  onMediaEvent,
  pickStart,
  rungsOf,
  startAuto,
  tick,
  type AutoState,
  type Rung,
  type Sample,
} from "./autoQuality"

// 360p 0.8, 480p 1.2, 720p 2.6 and the original (1080p) 8 Mbit/s.
const RUNGS: Rung[] = [
  { height: 360, shortSide: 360, bitrate: 0.8e6 },
  { height: 480, shortSide: 480, bitrate: 1.2e6 },
  { height: 720, shortSide: 720, bitrate: 2.6e6 },
  { height: null, shortSide: 1080, bitrate: 8e6 },
]
const DESKTOP = 900
const PHONE = 211 * 3 // an aspect-video box in portrait

const sample = (over: Partial<Sample> = {}): Sample => ({
  currentTime: 100,
  ahead: 30,
  duration: 3600,
  paused: false,
  seeking: false,
  ended: false,
  rate: 1,
  displaySide: DESKTOP,
  ...over,
})

/** Ticks once a second from `from` to `to` (ms); `at` says what the element reports then. */
function run(state: AutoState, from: number, to: number, at: (t: number) => Partial<Sample>, { rungs = RUNGS, saveData = false } = {}) {
  const switches: { at: number; height: number | null }[] = []
  for (let now = from; now <= to; now += 1000) {
    const result = tick(state, sample(at(now)), rungs, saveData, now)
    state = result.state
    if (result.switchTo !== undefined) switches.push({ at: now, height: result.switchTo })
  }
  return { state, switches }
}

/** A buffer that stays healthy while it fills at `rate` times realtime. */
const filling = (rate: number) => (t: number) => ({ currentTime: 100 + t / 1000, ahead: 25 + ((rate - 1) * (t % 20_000)) / 1000 })

const stalledAt = (height: number | null, now: number) => onMediaEvent(onMediaEvent(startAuto(height, 0, null), "playing", 0), "waiting", now)

describe("rungs and the start choice", () => {
  it("builds the rungs lowest first with the original on top, unknown bitrates as null", () => {
    const tiers = [
      { height: 720, width: 1280, sizeBytes: 1000 },
      { height: 480, width: 854, sizeBytes: 500 },
    ]
    expect(rungsOf({ tiers, duration: 10, fileSizeBytes: 4000, resolution: "1920x1080" })).toEqual([
      { height: 480, shortSide: 480, bitrate: 400 },
      { height: 720, shortSide: 720, bitrate: 800 },
      { height: null, shortSide: 1080, bitrate: 3200 },
    ])
    expect(rungsOf({ tiers, duration: null, fileSizeBytes: null, resolution: null }).map((r) => [r.bitrate, r.shortSide])).toEqual([
      [null, 480],
      [null, 720],
      [null, null],
    ])
  })

  it("picks by throughput with headroom and by the size of the screen", () => {
    expect(pickStart(RUNGS, 50e6, DESKTOP)).toBeNull()
    expect(pickStart(RUNGS, 50e6, PHONE)).toBe(720)
    expect(pickStart(RUNGS, 11.9e6, DESKTOP)).toBe(720) // the original needs 12
    expect(pickStart(RUNGS, 2e6, DESKTOP)).toBe(480)
    expect(pickStart(RUNGS, 100_000, DESKTOP)).toBe(360) // nothing fits: the lowest
    expect(pickStart(RUNGS, 50e6, null)).toBeNull() // size unknown: no display limit
    expect(pickStart(RUNGS, 50e6, 100)).toBe(360)
  })

  it("leaves a rung of unknown bitrate to the display rule", () => {
    const unknown = RUNGS.map((r) => ({ ...r, bitrate: null }))
    expect(pickStart(unknown, 1, DESKTOP)).toBeNull()
    expect(pickStart(unknown, 1, PHONE)).toBe(720)
  })

  it("caps the probe only on a 2G connection", () => {
    expect(capThroughput(20e6, undefined)).toBe(20e6)
    expect(capThroughput(20e6, { effectiveType: "4g" })).toBe(20e6)
    expect(capThroughput(20e6, { effectiveType: "3g" })).toBe(20e6)
    expect(capThroughput(20e6, { effectiveType: "2g" })).toBe(150_000)
    expect(capThroughput(20_000, { effectiveType: "slow-2g" })).toBe(20_000)
  })
})

describe("stepping down", () => {
  it("steps down one rung after a stall with an empty buffer", () => {
    const { switches } = run(stalledAt(null, 20_000), 20_000, 25_000, () => ({ ahead: 0.2 }))
    expect(switches).toEqual([{ at: 21_000, height: 720 }])
  })

  it("ignores waiting that has data ahead, a pause, the end, loading or a seek", () => {
    const starved = () => ({ ahead: 0.2 })
    expect(run(stalledAt(null, 20_000), 20_000, 25_000, () => ({ ahead: 5 })).switches).toEqual([])
    expect(run(stalledAt(null, 20_000), 20_000, 25_000, () => ({ ahead: 0.2, paused: true })).switches).toEqual([])
    expect(run(stalledAt(null, 20_000), 20_000, 25_000, () => ({ ahead: 0.2, ended: true })).switches).toEqual([])
    expect(run(stalledAt(null, 20_000), 20_000, 25_000, () => ({ ahead: 0.2, seeking: true })).switches).toEqual([])
    // Still loading the first file (no "playing" yet).
    expect(run(onMediaEvent(startAuto(null, 20_000, null), "waiting", 20_000), 20_000, 25_000, starved).switches).toEqual([])
  })

  it("forgives the wait a seek causes, but not one that outlasts the grace", () => {
    const playing = onMediaEvent(startAuto(null, 0, null), "playing", 0)
    // The element says "waiting" once, at the seek, and stays starved.
    const sought = onMediaEvent(onMediaEvent(playing, "seek", 20_000), "waiting", 20_100)
    const { switches } = run(sought, 21_000, 30_000, () => ({ ahead: 0.2 }))
    expect(switches).toEqual([{ at: 20_000 + SEEK_GRACE_MS + STALL_AFTER_MS, height: 720 }])
    // Data arriving within the grace ends the wait.
    const recovered = run(sought, 21_000, 30_000, (t) => ({ ahead: t < 23_000 ? 0.2 : 10 }))
    expect(recovered.switches).toEqual([])
    expect(recovered.state.waitingSince).toBeNull()
  })

  it("does not count the reload of its own switch as a stall, and waits between switches", () => {
    const first = run(stalledAt(null, 20_000), 20_000, 21_000, () => ({ ahead: 0 }))
    expect(first.switches).toHaveLength(1)
    const reloading = onMediaEvent(first.state, "waiting", 21_100)
    const quiet = run(reloading, 22_000, 30_000, () => ({ ahead: 0 }))
    expect(quiet.switches).toEqual([])
    // It plays, then stalls again: nothing before the minimum gap, then one more rung.
    const again = onMediaEvent(onMediaEvent(quiet.state, "playing", 31_000), "waiting", 32_000)
    expect(run(again, 32_000, 60_000, () => ({ ahead: 0 })).switches).toEqual([{ at: 21_000 + MIN_SWITCH_GAP_MS, height: 480 }])
  })

  it("steps down when a low buffer drains faster than it fills", () => {
    const state = onMediaEvent(startAuto(null, 0, null), "playing", 0)
    // Half realtime: a second of video arrives every two, from 7 s ahead.
    const draining = run(state, 20_000, 32_000, (t) => ({ currentTime: 100 + (t - 20_000) / 1000, ahead: 7.9 - (t - 20_000) / 2000 }))
    expect(draining.switches).toEqual([{ at: 20_000 + DRAIN_WINDOW_MS, height: 720 }])
    // The same low buffer filling faster than it plays is left alone.
    expect(run(state, 20_000, 40_000, (t) => ({ currentTime: 100 + (t - 20_000) / 1000, ahead: 3 + (t - 20_000) / 8000 })).switches).toEqual([])
  })

  it("leaves a browser that keeps a few seconds and tops up in bursts alone", () => {
    const state = onMediaEvent(startAuto(720, 0, null), "playing", 0)
    // Seconds buffered ahead, one a second, as recorded on an unthrottled link in a phone-sized Chromium.
    const recorded = [3.3, 4.8, 7.5, 6.5, 5.5, 4.5, 3.5, 6.9, 5.9, 4.9, 7.9, 7.4, 6.4, 5.4, 4.4, 3.4, 6.8, 5.8, 4.8, 3.8, 7.2]
    const { switches, state: after } = run(state, 20_000, 20_000 + (recorded.length - 1) * 1000, (t) => ({
      currentTime: 100 + (t - 20_000) / 1000,
      ahead: recorded[(t - 20_000) / 1000]!,
    }))
    expect(switches).toEqual([])
    expect(after.drain.length).toBeGreaterThan(10)
  })

  it("has nothing below the lowest rung", () => {
    expect(run(stalledAt(360, 20_000), 20_000, 25_000, () => ({ ahead: 0 })).switches).toEqual([])
  })
})

describe("stepping up", () => {
  const playing = (height: number | null, probed: number | null = 50e6) => onMediaEvent(startAuto(height, 0, probed), "playing", 0)

  it("goes one rung at a time, not before the cooldown", () => {
    const { switches } = run(playing(360), 1000, UP_GAP_MS * 2 + 5000, filling(10))
    expect(switches).toEqual([
      { at: UP_GAP_MS + 1000 - 1000, height: 480 },
      { at: UP_GAP_MS * 2, height: 720 },
    ])
  })

  it("needs a healthy buffer, the throughput, the screen and a playing, settled video", () => {
    const late = UP_GAP_MS
    const at = (over: Partial<Sample>, state = playing(480), saveData = false) => tick(state, sample(over), RUNGS, saveData, late).switchTo
    expect(at({})).toBe(720)
    expect(at({ ahead: 19 })).toBeUndefined()
    expect(at({ paused: true })).toBeUndefined()
    expect(at({ seeking: true })).toBeUndefined()
    expect(at({ ended: true })).toBeUndefined()
    expect(at({ displaySide: 480 })).toBeUndefined()
    expect(at({}, playing(480), true)).toBeUndefined()
    expect(at({}, playing(480, 3.8e6))).toBeUndefined() // 720p needs 3.9
    expect(at({}, playing(480, null))).toBeUndefined()
    expect(at({}, onMediaEvent(playing(480), "seek", late - 1000))).toBeUndefined()
    expect(at({}, { ...playing(480), switchedAt: late - MIN_SWITCH_GAP_MS })).toBeUndefined() // 60 s for going up
  })

  it("uses what the buffer measured over the start probe", () => {
    // Filling at 1.2 x realtime on 480p is 1.44 Mbit/s: not enough for 720p, whatever the probe once said.
    const slow = run(playing(480), 1000, UP_GAP_MS + 10_000, (t) => ({ currentTime: 100 + t / 1000, ahead: 25 + (0.2 * t) / 1000 }))
    expect(slow.switches).toEqual([])
    expect(slow.state.fills.length).toBeGreaterThan(0)
  })

  it("does not measure while the browser has enough and stops downloading", () => {
    // The end of the buffer does not move: playback eats into it.
    const idle = run(playing(480), 1000, 10_000, (t) => ({ currentTime: 100 + t / 1000, ahead: 40 - t / 1000 }))
    expect(idle.state.fills).toEqual([])
  })

  it("climbs to a rung of unknown bitrate by the display rule alone", () => {
    const rungs = RUNGS.map((r) => ({ ...r, bitrate: null }))
    expect(tick(playing(480, null), sample(), rungs, false, UP_GAP_MS).switchTo).toBe(720)
    expect(tick(playing(720, null), sample({ displaySide: PHONE }), rungs, false, UP_GAP_MS).switchTo).toBeUndefined()
  })

  it("never goes up again after two steps down", () => {
    let state = stalledAt(null, 20_000)
    state = run(state, 20_000, 21_000, () => ({ ahead: 0 })).state
    state = onMediaEvent(onMediaEvent(state, "playing", 60_000), "waiting", 60_000)
    const second = run(state, 60_000, 61_000, () => ({ ahead: 0 }))
    expect(second.switches).toEqual([{ at: 61_000, height: 480 }])
    state = onMediaEvent(second.state, "playing", 62_000)
    const after = run(state, 62_000, 400_000, filling(20))
    expect(after.switches).toEqual([])
    // The sentinel: the same healthy buffer after only one step down does climb.
    expect(run({ ...state, downs: 1 }, 62_000, 400_000, filling(20)).switches[0]?.height).toBe(720)
  })
})
