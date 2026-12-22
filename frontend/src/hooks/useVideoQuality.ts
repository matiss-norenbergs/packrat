import { useLayoutEffect, useRef, useState, type RefObject } from "react"
import { mediaFileUrl, tierFileUrl } from "@/lib/api"
import { readPreferredHeight, resolveTier, writePreferredHeight } from "@/lib/tiers"
import type { LibraryItem } from "@/types/api"

export interface QualityChoice {
  /** The tier being played; null = the original. */
  value: number | null
  /** The tiers the item has, highest first. */
  heights: number[]
  onChange: (height: number | null) => void
}

interface Resume {
  time: number
  paused: boolean
  rate: number
}

/**
 * Which file a video player plays: the original or one of its lower resolutions. It owns the element's `src` (the host
 * must not set one), so that a change keeps the same element, with its listeners, and carries over the time, the
 * play/pause state and the speed. The choice is remembered per device as a preferred height.
 *
 * It is settled when the player appears and on a choice: a tier generated meanwhile only joins the menu, and one that
 * is deleted falls back as if it had never been there.
 */
export function useVideoQuality(
  videoRef: RefObject<HTMLVideoElement | null>,
  item: Pick<LibraryItem, "id" | "path" | "tiers">,
  /** Null while there is no element (a locked private item). */
  mediaKey: string | null,
): QualityChoice | undefined {
  const heights = item.tiers?.map((t) => t.height) ?? []
  const [state, setState] = useState(() => ({ path: item.path, height: resolveTier(readPreferredHeight(), item.tiers) }))
  // Adjusted during render: another item, or the tier being played no longer exists.
  if (state.path !== item.path || (state.height != null && !heights.includes(state.height))) {
    setState({ path: item.path, height: resolveTier(readPreferredHeight(), item.tiers) })
  }
  const src = state.height == null ? mediaFileUrl(item.path) : tierFileUrl(item.id, state.height)

  // Where to continue once the new source has loaded; kept while a second change overtakes the first.
  const pending = useRef<Resume | null>(null)
  const loaded = useRef<{ el: HTMLVideoElement; path: string; src: string } | null>(null)

  useLayoutEffect(() => {
    const el = videoRef.current
    if (!el) return
    const previous = loaded.current
    loaded.current = { el, path: item.path, src }
    const switching = previous?.el === el && previous.path === item.path
    if (!switching) pending.current = null
    if (switching && previous.src === src) {
      if (!pending.current) return
    } else {
      if (switching && el.readyState >= 1) pending.current = { time: el.currentTime, paused: el.paused, rate: el.playbackRate }
      el.src = src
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
  }, [videoRef, item.path, src, mediaKey])

  if (heights.length === 0) return undefined
  return {
    value: state.height,
    heights,
    onChange: (height) => {
      writePreferredHeight(height)
      setState({ path: item.path, height })
    },
  }
}
