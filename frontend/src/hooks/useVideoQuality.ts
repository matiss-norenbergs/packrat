import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react"
import { mediaFileUrl, tierFileUrl } from "@/lib/api"
import { capThroughput, onMediaEvent, pickStart, rungsOf, startAuto, tick, type AutoEvent, type Connection, type Sample } from "@/lib/autoQuality"
import { forgetThroughput, probeThroughput, recallThroughput, rememberThroughput } from "@/lib/qualityProbe"
import { readQualityPreference, resolveTier, writeQualityPreference } from "@/lib/tiers"
import type { LibraryItem } from "@/types/api"

export interface QualityChoice {
  /** The file being played: a tier height, null = the original; undefined while Auto has not picked yet. */
  value: number | null | undefined
  /** The player picks the file and changes it with the connection. */
  auto: boolean
  /** The tiers the item has, highest first. */
  heights: number[]
  onChange: (choice: number | "auto" | null) => void
}

interface Resume {
  time: number
  paused: boolean
  rate: number
}

interface State {
  path: string
  auto: boolean
  height: number | null | undefined
  /** Auto is measuring the connection before it picks. */
  probing: boolean
  /** Auto was just chosen in the menu: measure, whatever was measured recently. */
  remeasure?: boolean
  probed: number | null
}

type QualityItem = Pick<LibraryItem, "id" | "path" | "tiers" | "duration" | "fileSizeBytes" | "resolution">

const TICK_MS = 1000

const connection = () => (navigator as Navigator & { connection?: Connection }).connection

/** The element's rendered short side in device pixels; null when it has no size. */
function displaySide(el: HTMLElement | null): number | null {
  const side = el ? Math.min(el.clientWidth, el.clientHeight) : 0
  return side > 0 ? side * (window.devicePixelRatio || 1) : null
}

function sampleOf(el: HTMLVideoElement): Sample {
  const time = el.currentTime
  let ahead = 0
  for (let i = 0; i < el.buffered.length; i++) {
    if (el.buffered.start(i) <= time + 0.1 && el.buffered.end(i) >= time) ahead = el.buffered.end(i) - time
  }
  return { currentTime: time, ahead, duration: el.duration, paused: el.paused, seeking: el.seeking, ended: el.ended, rate: el.playbackRate, displaySide: displaySide(el) }
}

function initialState(item: QualityItem): State {
  const preference = readQualityPreference()
  const base = { path: item.path, probed: null }
  if (preference !== "auto") return { ...base, auto: false, probing: false, height: resolveTier(preference, item.tiers) }
  // Without tiers there is nothing to pick from: the original, with no measuring.
  const probing = (item.tiers?.length ?? 0) > 0
  return { ...base, auto: true, probing, height: probing ? undefined : null }
}

/**
 * Owns a video element's `src`: a change of `src` for the same `path` keeps the same element and carries over the time,
 * the play/pause state and the speed. `null` leaves the element alone.
 *
 * With `live`, the three are put back on the element at once instead of once the new source has loaded, so that they
 * can still be read and changed meanwhile (the compare page's group controls act on a loading cell too).
 */
function useSourceSwap(
  videoRef: RefObject<HTMLVideoElement | null>,
  path: string,
  src: string | null,
  mediaKey: string | null,
  live: boolean,
) {
  // Where to continue once the new source has loaded; kept while a second change overtakes the first.
  const pending = useRef<Resume | null>(null)
  const loaded = useRef<{ el: HTMLVideoElement; path: string; src: string } | null>(null)

  useLayoutEffect(() => {
    const el = videoRef.current
    if (!el || src == null) return
    const previous = loaded.current
    loaded.current = { el, path, src }
    const switching = previous?.el === el && previous.path === path
    if (!switching) pending.current = null
    if (switching && previous.src === src) {
      if (!pending.current) return
    } else if (switching && live) {
      const { currentTime, paused, playbackRate } = el
      el.src = src
      el.playbackRate = playbackRate
      // Before the metadata is there this is the position to start at, and reads back as such.
      if (currentTime > 0) el.currentTime = currentTime
      if (!paused) void el.play()?.catch(() => {})
      return
    } else {
      if (switching && el.readyState >= 1) pending.current = { time: el.currentTime, paused: el.paused, rate: el.playbackRate }
      // Play was pressed while Auto was still picking the first file; loading it would drop that.
      const wanted = !switching && !el.paused
      el.src = src
      if (wanted) void el.play()?.catch(() => {})
    }
    const resume = pending.current
    if (!resume) return
    const apply = () => {
      pending.current = null
      el.playbackRate = resume.rate
      if (resume.time > 0) el.currentTime = resume.time
      if (!resume.paused) void el.play()?.catch(() => {})
    }
    el.addEventListener("loadedmetadata", apply, { once: true })
    return () => el.removeEventListener("loadedmetadata", apply)
  }, [videoRef, path, src, mediaKey, live])
}

const sourceOf = (item: Pick<LibraryItem, "id" | "path">, height: number | null) =>
  height === null ? mediaFileUrl(item.path) : tierFileUrl(item.id, height)

/**
 * The file a player plays when the caller decides which (the compare page): the tier of `height`, or the original
 * (null). No preference is read or written, nothing is probed or adapted. The hook owns the element's `src`.
 */
export function useTierSource(
  videoRef: RefObject<HTMLVideoElement | null>,
  item: Pick<LibraryItem, "id" | "path">,
  height: number | null,
  /** Null while there is no element (a locked private item). */
  mediaKey: string | null,
) {
  useSourceSwap(videoRef, item.path, sourceOf(item, height), mediaKey, true)
}

/**
 * Which file a video player plays: the original or one of its lower resolutions. It owns the element's `src` (the host
 * must not set one), so that a change keeps the same element, with its listeners, and carries over the time, the
 * play/pause state and the speed. The choice is remembered per device: a preferred height, the original, or "auto"
 * (see lib/autoQuality.ts).
 *
 * A manual choice is settled when the player appears and on a choice: a tier generated meanwhile only joins the menu,
 * and one that is deleted falls back as if it had never been there.
 */
export function useVideoQuality(
  videoRef: RefObject<HTMLVideoElement | null>,
  item: QualityItem,
  /** Null while there is no element (a locked private item). */
  mediaKey: string | null,
): QualityChoice | undefined {
  const heights = item.tiers?.map((t) => t.height) ?? []
  const [state, setState] = useState(() => initialState(item))
  // Adjusted during render: another item, or the tier being played no longer exists.
  if (state.path !== item.path) setState(initialState(item))
  else if (state.height != null && !heights.includes(state.height)) {
    setState(state.auto ? { ...state, height: null } : initialState(item))
  } else if (state.probing && heights.length === 0) {
    // The last tier went away while Auto was measuring.
    setState({ ...state, probing: false, height: state.height ?? null })
  }
  const src = state.height === undefined ? null : sourceOf(item, state.height)

  useSourceSwap(videoRef, item.path, src, mediaKey, false)

  // What the effects below read without restarting on it.
  const latest = useRef({ item, state })
  useLayoutEffect(() => {
    latest.current = { item, state }
  })

  // Auto, first: measure the connection (or recall a recent measurement), then pick. A layout effect, so that a recalled
  // one is applied before the browser paints.
  useLayoutEffect(() => {
    if (!state.probing || !mediaKey) return
    const { item } = latest.current
    const rungs = rungsOf(item)
    const lowest = rungs[0]?.height ?? null
    if (lowest == null) return
    const settle = (height: number | null, probed: number | null) =>
      setState((s) => (s.probing && s.path === item.path ? { ...s, probing: false, height, probed } : s))
    const start = (bps: number) => settle(pickStart(rungs, bps, displaySide(videoRef.current)), bps)
    // A "save data" device gets the smallest file without measuring.
    if (connection()?.saveData === true) {
      forgetThroughput()
      settle(lowest, null)
      return
    }
    // A new video may start from a recent measurement.
    const recalled = latest.current.state.remeasure ? null : recallThroughput(Date.now())
    if (recalled != null) {
      start(recalled)
      return
    }
    const abort = new AbortController()
    void probeThroughput(tierFileUrl(item.id, lowest), abort.signal).then((measured) => {
      if (abort.signal.aborted) return
      const bps = measured == null ? null : capThroughput(measured.bps, connection())
      if (bps != null && measured?.complete) rememberThroughput(bps, Date.now())
      else forgetThroughput()
      // A failed probe plays the original.
      if (bps == null) settle(null, null)
      else start(bps)
    })
    return () => abort.abort()
  }, [videoRef, state.probing, state.path, mediaKey])

  // Auto, then: watch the element and change one step at a time.
  const adapting = state.auto && !state.probing && heights.length > 0
  useEffect(() => {
    const el = videoRef.current
    if (!adapting || !el || !mediaKey) return
    let auto = startAuto(latest.current.state.height ?? null, Date.now(), latest.current.state.probed)
    const on = (event: AutoEvent) => () => {
      auto = onMediaEvent(auto, event, Date.now())
    }
    const listeners = { waiting: on("waiting"), stalled: on("waiting"), playing: on("playing"), seeking: on("seek"), seeked: on("seek") }
    for (const [name, listener] of Object.entries(listeners)) el.addEventListener(name, listener)
    const timer = setInterval(() => {
      const { item, state } = latest.current
      // The rung can also change under us: its file was deleted.
      if (state.height !== undefined && state.height !== auto.height) auto = { ...auto, height: state.height }
      const result = tick(auto, sampleOf(el), rungsOf(item), connection()?.saveData === true, Date.now())
      // A step down: the remembered measurement was too optimistic, so the next video measures again.
      if (result.state.downs > auto.downs) forgetThroughput()
      auto = result.state
      const { switchTo } = result
      if (switchTo === undefined) return
      latest.current = { item, state: { ...state, height: switchTo } }
      setState((s) => (s.auto ? { ...s, height: switchTo } : s))
    }, TICK_MS)
    return () => {
      clearInterval(timer)
      for (const [name, listener] of Object.entries(listeners)) el.removeEventListener(name, listener)
    }
  }, [videoRef, adapting, state.path, mediaKey])

  // Nothing to choose from: no Quality row. The saved choice stays for the next video that has tiers.
  if (heights.length === 0) return undefined
  return {
    value: state.height,
    auto: state.auto,
    heights,
    onChange: (choice) => {
      if (choice === "auto" && state.auto) return
      writeQualityPreference(choice)
      // For Auto, the current file keeps playing while the connection is measured.
      if (choice === "auto") setState({ ...state, auto: true, probing: true, remeasure: true })
      else setState({ ...state, auto: false, probing: false, height: choice })
    },
  }
}
