import { useEffect, useLayoutEffect, useRef, useState } from "react"
import type { ScrollMemory, ScrollPosition } from "@/lib/scrollMemory"

export interface ScrollMemorySource {
  memory: ScrollMemory | undefined
  /** The items are rendered (not loading, not empty, no error). */
  ready: boolean
  /** A change (a new page, filter, sort or folder) cancels the restore: the region starts at the top instead. */
  resetKey: string
  getContainer: () => HTMLElement | null | undefined
  /** The mounted items with their keys, in display order. */
  getItems: (container: HTMLElement) => Array<[key: string, element: Element]>
  /** For a windowed list: the scrollTop that brings an unmounted item into view, or null when the item is not in the list. */
  getOffset?: (key: string) => number | null
  /** Height of whatever covers the top of the container (a sticky header). */
  getTopInset?: (container: HTMLElement) => number
}

/** How long to keep correcting while rows are still being measured or a chunk is loading. */
const RESTORE_TIMEOUT_MS = 3000
/** Frames without movement after which the position is taken as settled. */
const SETTLED_FRAMES = 8
/** Anything the user does: from then on the position is theirs. */
const USER_EVENTS = ["wheel", "touchstart", "pointerdown", "keydown"] as const

function capture(source: ScrollMemorySource, container: HTMLElement): ScrollPosition {
  const position: ScrollPosition = { top: container.scrollTop }
  if (position.top <= 0) return position
  const edge = container.getBoundingClientRect().top
  const inset = source.getTopInset?.(container) ?? 0
  for (const [key, element] of source.getItems(container)) {
    const rect = element.getBoundingClientRect()
    if (rect.bottom > edge + inset) return { ...position, anchor: { key, offset: rect.top - edge } }
  }
  return position
}

/** One correction step. Returns whether the anchor itself is in place (rather than only approximated). */
function apply(source: ScrollMemorySource, container: HTMLElement, position: ScrollPosition): boolean {
  const { anchor } = position
  if (!anchor) {
    container.scrollTop = position.top
    return true
  }
  const element = source.getItems(container).find(([key]) => key === anchor.key)?.[1]
  if (element) {
    const delta = element.getBoundingClientRect().top - container.getBoundingClientRect().top - anchor.offset
    if (Math.abs(delta) >= 1) container.scrollTop += delta
    return true
  }
  const offset = source.getOffset?.(anchor.key)
  container.scrollTop = offset == null ? position.top : offset - anchor.offset
  return offset == null
}

/**
 * Saves a list's scroll position when it unmounts and restores `memory.initial` once, after the items have rendered.
 * The restore gives up as soon as the user touches anything or `resetKey` changes.
 */
export function useScrollMemory(source: ScrollMemorySource) {
  const latest = useRef(source)
  useLayoutEffect(() => {
    latest.current = source
  })

  // Parents' cleanups run while their DOM is still attached, so the region can still be measured here.
  useLayoutEffect(
    () => () => {
      const { memory, ready, getContainer } = latest.current
      const container = getContainer()
      if (memory && ready && container) memory.save(capture(latest.current, container))
    },
    [],
  )

  const [initialKey] = useState(source.resetKey)
  const done = useRef(false)

  const { ready, resetKey } = source
  const position = source.memory?.initial
  useEffect(() => {
    if (resetKey !== initialKey) done.current = true
    if (done.current || !ready || !position || position.top <= 0) return
    let frame = 0
    let settled = 0
    let last: number | null = null
    const started = performance.now()
    const stop = () => {
      done.current = true
      cancelAnimationFrame(frame)
      for (const type of USER_EVENTS) window.removeEventListener(type, stop, true)
    }
    const step = () => {
      const container = latest.current.getContainer()
      if (container) {
        const placed = apply(latest.current, container, position)
        settled = placed && last != null && Math.abs(container.scrollTop - last) < 1 ? settled + 1 : 0
        last = container.scrollTop
      }
      if (settled >= SETTLED_FRAMES || performance.now() - started > RESTORE_TIMEOUT_MS) stop()
      else frame = requestAnimationFrame(step)
    }
    for (const type of USER_EVENTS) window.addEventListener(type, stop, { capture: true, passive: true })
    frame = requestAnimationFrame(step)
    return () => {
      cancelAnimationFrame(frame)
      for (const type of USER_EVENTS) window.removeEventListener(type, stop, true)
    }
  }, [ready, resetKey, initialKey, position])
}
