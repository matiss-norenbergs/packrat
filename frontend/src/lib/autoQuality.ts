// "Auto" quality: which file the player should play, and when to change. Pure: every function takes `now` (ms) and
// what the element reports as arguments, so the rules are testable without a media element or a clock.
// The constants are explained in docs/architecture.md ("Auto quality").
import type { LibraryItem } from "@/types/api"

/** A rung needs this much throughput per bit of its own bitrate, to start on it or to step up to it. */
export const HEADROOM = 1.5
/** A rung's short side may exceed the video element's short side in device pixels by this much. */
export const DISPLAY_SLACK = 1.25
/** How much of the lowest tier the start probe fetches, and for how long at most. */
export const PROBE_BYTES = 768 * 1024
export const PROBE_TIMEOUT_MS = 3000
/** A measurement is reused for this long, so that the next video starts without one. */
export const PROBE_REUSE_MS = 2 * 60_000
/** A stall counts once the element has waited this long with less than STALL_AHEAD_S buffered. */
export const STALL_AFTER_MS = 1000
export const STALL_AHEAD_S = 2
/**
 * Draining: less than DRAIN_AHEAD_S buffered for all of DRAIN_WINDOW_MS, filled at less than DRAIN_RATIO of what was
 * played, and its peaks falling. The window is long because a browser may keep only a few seconds and top up in bursts.
 */
export const DRAIN_AHEAD_S = 8
export const DRAIN_WINDOW_MS = 12_000
export const DRAIN_RATIO = 0.7
/** Stepping up needs this much buffered. */
export const HEALTHY_AHEAD_S = 20
/** No switch of any kind this soon after one; no step up this soon after one (or after the start). */
export const MIN_SWITCH_GAP_MS = 30_000
export const UP_GAP_MS = 60_000
/** After this many step-downs, the item session never steps up again. */
export const MAX_DOWNS = 2
/** Waiting caused by a seek or by (re)loading a file is not the network's fault for this long. */
export const SEEK_GRACE_MS = 5000
export const LOAD_GRACE_MS = 10_000
/** How many buffer-filling samples the fill rate is averaged over, and the longest gap that still is a sample. */
const FILL_SAMPLES = 8
const MAX_SAMPLE_GAP_MS = 3000

export interface Rung {
  /** The tier's height; null = the original. */
  height: number | null
  /** Pixels on the short side of the picture; null = unknown. */
  shortSide: number | null
  /** Bits per second (file size / duration); null = unknown. */
  bitrate: number | null
}

type RungItem = Pick<LibraryItem, "tiers" | "duration" | "fileSizeBytes" | "resolution">

const bitrateOf = (bytes: number | null | undefined, duration: number | null | undefined) =>
  bytes && duration && bytes > 0 && duration > 0 ? (bytes * 8) / duration : null

function originalShortSide(resolution: string | null | undefined) {
  const [w, h] = (resolution ?? "").split("x").map(Number)
  return w && h && w > 0 && h > 0 ? Math.min(w, h) : null
}

/** The item's files, lowest first; the original is the top rung. */
export function rungsOf(item: RungItem): Rung[] {
  const tiers = [...(item.tiers ?? [])]
    .sort((a, b) => a.height - b.height)
    .map((t) => ({ height: t.height, shortSide: t.height, bitrate: bitrateOf(t.sizeBytes, item.duration) }))
  return [...tiers, { height: null, shortSide: originalShortSide(item.resolution), bitrate: bitrateOf(item.fileSizeBytes, item.duration) }]
}

/** `displaySide`: the element's rendered short side x devicePixelRatio; null when it can't be measured. */
export const displayAllows = (rung: Rung, displaySide: number | null) =>
  rung.shortSide == null || displaySide == null || rung.shortSide <= displaySide * DISPLAY_SLACK

const sustains = (rung: Rung, throughput: number) => rung.bitrate == null || throughput >= rung.bitrate * HEADROOM

export interface Connection {
  saveData?: boolean
  effectiveType?: string
}

const TYPE_CAP_BPS: Record<string, number> = { "slow-2g": 50_000, "2g": 150_000 }

/**
 * The probe's measurement, limited on a connection the browser calls 2G. Its finer figures (`downlink`, "3g") are a
 * smoothed guess about traffic in general, seen at 1.55 Mbit/s and "3g" next to a server delivering over 20 Mbit/s,
 * so they don't overrule a measurement of this server.
 */
export const capThroughput = (measured: number, connection: Connection | undefined) =>
  Math.min(measured, TYPE_CAP_BPS[connection?.effectiveType ?? ""] ?? Infinity)

/** The highest rung the connection sustains and the screen can use; the lowest when none does. */
export function pickStart(rungs: readonly Rung[], throughput: number, displaySide: number | null): number | null {
  const best = [...rungs].reverse().find((r) => sustains(r, throughput) && displayAllows(r, displaySide))
  return (best ?? rungs[0])?.height ?? null
}

/** What the element reports at one moment. */
export interface Sample {
  currentTime: number
  /** Seconds buffered ahead of currentTime. */
  ahead: number
  /** NaN while unknown. */
  duration: number
  paused: boolean
  seeking: boolean
  ended: boolean
  rate: number
  displaySide: number | null
}

export interface AutoState {
  /** The rung being played. */
  height: number | null
  startedAt: number
  switchedAt: number | null
  downs: number
  /** Still loading the current file: waiting is expected. */
  loadingSince: number | null
  soughtAt: number | null
  waitingSince: number | null
  /** The latest measurements of an unbroken run of low buffer, spanning at most DRAIN_WINDOW_MS. */
  drain: { at: number; end: number; ahead: number }[]
  previous: { at: number; end: number } | null
  fills: { seconds: number; grown: number }[]
  /** The start probe, bits/s; only meaningful until the first switch. */
  probed: number | null
}

export const startAuto = (height: number | null, now: number, probed: number | null): AutoState => ({
  height,
  startedAt: now,
  switchedAt: null,
  downs: 0,
  loadingSince: now,
  soughtAt: null,
  waitingSince: null,
  drain: [],
  previous: null,
  fills: [],
  probed,
})

export type AutoEvent = "waiting" | "playing" | "seek"

export function onMediaEvent(state: AutoState, event: AutoEvent, now: number): AutoState {
  if (event === "waiting") return state.waitingSince == null ? { ...state, waitingSince: now } : state
  if (event === "playing") return { ...state, waitingSince: null, loadingSince: null }
  // A seek moves the buffered range: what was measured against the old one doesn't carry over.
  return { ...state, soughtAt: now, drain: [], previous: null }
}

function fillRate(fills: AutoState["fills"]): number | null {
  const seconds = fills.reduce((sum, f) => sum + f.seconds, 0)
  return seconds > 0 ? fills.reduce((sum, f) => sum + f.grown, 0) / seconds : null
}

function draining(window: AutoState["drain"], rate: number): boolean {
  const first = window[0]
  const last = window.at(-1)
  if (!first || !last || last.at - first.at < DRAIN_WINDOW_MS) return false
  if (last.end - first.end >= ((last.at - first.at) / 1000) * rate * DRAIN_RATIO) return false
  const middle = first.at + DRAIN_WINDOW_MS / 2
  const peak = (points: AutoState["drain"]) => Math.max(...points.map((p) => p.ahead))
  return peak(window.filter((p) => p.at > middle)) < peak(window.filter((p) => p.at <= middle)) - 1
}

/** One measurement and decision, about once a second. `switchTo` is absent when nothing should change. */
export function tick(
  state: AutoState,
  sample: Sample,
  rungs: readonly Rung[],
  saveData: boolean,
  now: number,
): { state: AutoState; switchTo?: number | null } {
  const end = sample.currentTime + sample.ahead
  const complete = sample.duration > 0 && end >= sample.duration - 0.5
  const loading = state.loadingSince != null && now - state.loadingSince < LOAD_GRACE_MS
  const sought = sample.seeking || (state.soughtAt != null && now - state.soughtAt < SEEK_GRACE_MS)

  // Fill rate: trusted only while the browser is downloading, i.e. the buffer grew, or it is so low that it must be
  // trying to. A browser with enough buffered stops downloading, which says nothing about the connection.
  let fills = state.fills
  const previous = state.previous
  if (previous && !sample.seeking && !complete) {
    const gap = now - previous.at
    const grown = Math.max(0, end - previous.end)
    if (gap > 0 && gap <= MAX_SAMPLE_GAP_MS && (grown > 0 || sample.ahead < DRAIN_AHEAD_S)) {
      fills = [...fills, { seconds: gap / 1000, grown }].slice(-FILL_SAMPLES)
    }
  }
  const rate = fillRate(fills)

  const playing = !sample.paused && !sample.ended && !sought
  const low = playing && !loading && !complete && sample.ahead < DRAIN_AHEAD_S
  const drain = low ? [...state.drain, { at: now, end, ahead: sample.ahead }].filter((p) => now - p.at <= DRAIN_WINDOW_MS) : []
  // Kept through the seek grace: an element that stays starved doesn't say "waiting" again.
  const waitingSince = sample.ahead >= STALL_AHEAD_S ? null : state.waitingSince
  const next: AutoState = { ...state, fills, previous: { at: now, end }, drain, waitingSince }

  const index = rungs.findIndex((r) => r.height === state.height)
  const current = rungs[index]
  if (!current || sample.ended || sample.seeking) return { state: next }
  if (state.switchedAt != null && now - state.switchedAt < MIN_SWITCH_GAP_MS) return { state: next }

  const switched = (rung: Rung, downs: number): { state: AutoState; switchTo: number | null } => ({
    // The new file starts loading at the current position with nothing buffered.
    state: {
      ...next,
      height: rung.height,
      downs,
      switchedAt: now,
      loadingSince: now,
      waitingSince: null,
      drain: [],
      fills: [],
      previous: { at: now, end: sample.currentTime },
      probed: null,
    },
    switchTo: rung.height,
  })

  const counted = waitingSince == null ? null : Math.max(waitingSince, state.soughtAt == null ? 0 : state.soughtAt + SEEK_GRACE_MS)
  const stalled = playing && !loading && counted != null && now - counted >= STALL_AFTER_MS
  const drained = draining(drain, sample.rate)
  const below = rungs[index - 1]
  if ((stalled || drained) && below) return switched(below, state.downs + 1)

  const above = rungs[index + 1]
  if (!above || saveData || state.downs >= MAX_DOWNS || !playing || sample.ahead < HEALTHY_AHEAD_S) return { state: next }
  if (now - (state.switchedAt ?? state.startedAt) < UP_GAP_MS || !displayAllows(above, sample.displaySide)) return { state: next }
  if (above.bitrate != null) {
    const measured = rate != null && current.bitrate != null ? rate * current.bitrate : null
    const throughput = measured ?? next.probed
    if (throughput == null || !sustains(above, throughput)) return { state: next }
  }
  return switched(above, state.downs)
}
