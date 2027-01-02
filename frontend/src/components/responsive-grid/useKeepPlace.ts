import { useCallback, useLayoutEffect, useRef } from "react"
import type { RefObject } from "react"

/** How long to keep correcting: rows are measured, and off-screen cells take their real height, only once rendered. */
const CORRECTION_TIMEOUT_MS = 3000
/** Frames without movement after which the position is taken as settled. */
const SETTLED_FRAMES = 12

/** How the windowed grid answers for items that are not in the DOM. */
export interface ItemRows {
  /** The index of the first item of the row at this scroll position. */
  itemAt: (scrollTop: number) => number | undefined
  /** The scroll position that puts this item's row at the top. */
  offsetOf: (index: number) => number | undefined
  /** Scrolls this item's row to the top, mounting it. */
  scrollToItem: (index: number) => void
}

interface KeepPlaceOptions {
  /** The column count on screen; a change re-places the region. */
  columns: number
  /** A change (a new page, filter, sort or folder) forgets the remembered item. */
  resetKey: string
  regionRef: RefObject<HTMLElement | null>
  /** Set while the grid is windowed. */
  rowsRef: RefObject<ItemRows | null>
  keys: () => string[]
  /** The mounted cells with their keys, in display order. */
  getItems: (region: HTMLElement) => Array<[key: string, element: Element]>
}

/**
 * When the column count changes (the card size, or a breakpoint), the item that was at the top of the scroll region stays
 * in view, at the top where the page is long enough. The item is remembered until the user next touches the region, so
 * several changes in a row (dragging the size slider) do not drift. Returns the region's event handlers.
 */
export function useKeepPlace(options: KeepPlaceOptions) {
  const { columns, resetKey, regionRef } = options
  const latest = useRef(options)
  useLayoutEffect(() => {
    latest.current = options
  })

  const anchor = useRef<string | null>(null)
  /** True from a column change until the user next does something in the region. */
  const held = useRef(false)

  const remember = useCallback(() => {
    const region = regionRef.current
    if (!region || held.current) return
    const { rowsRef, keys, getItems } = latest.current
    if (region.scrollTop <= 0) {
      anchor.current = null
    } else if (rowsRef.current) {
      const index = rowsRef.current.itemAt(region.scrollTop)
      anchor.current = index === undefined ? null : (keys()[index] ?? null)
    } else {
      const edge = region.getBoundingClientRect().top
      anchor.current = getItems(region).find(([, element]) => element.getBoundingClientRect().bottom > edge + 1)?.[0] ?? null
    }
  }, [regionRef])

  // What the user does in the region: from then on the position is theirs, and the item at the top is remembered again.
  const release = useCallback(() => {
    held.current = false
  }, [])

  const seenResetKey = useRef(resetKey)
  const shown = useRef(columns)
  useLayoutEffect(() => {
    if (seenResetKey.current !== resetKey) {
      seenResetKey.current = resetKey
      anchor.current = null
      held.current = false
    }
    if (shown.current === columns) return
    shown.current = columns
    const region = regionRef.current
    const key = anchor.current
    if (!region || key === null) return
    held.current = true
    let frame = 0
    let settled = 0
    const started = performance.now()
    // Windowed, the first step mounts the row; the DOM then says where the item really is.
    latest.current.rowsRef.current?.scrollToItem(latest.current.keys().indexOf(key))
    const correct = () => {
      if (!held.current) return
      const { rowsRef, keys, getItems } = latest.current
      const element = getItems(region).find(([k]) => k === key)?.[1]
      const before = region.scrollTop
      if (element) {
        const delta = element.getBoundingClientRect().top - region.getBoundingClientRect().top
        if (Math.abs(delta) >= 1) region.scrollTop += delta
      } else rowsRef.current?.scrollToItem(keys().indexOf(key))
      // At the end of the list the region cannot scroll further: not moving counts as settled too.
      settled = element && Math.abs(region.scrollTop - before) < 1 ? settled + 1 : 0
      if (settled < SETTLED_FRAMES && performance.now() - started < CORRECTION_TIMEOUT_MS) frame = requestAnimationFrame(correct)
    }
    frame = requestAnimationFrame(correct)
    return () => cancelAnimationFrame(frame)
  }, [columns, resetKey, regionRef])

  return { onScroll: remember, onWheelCapture: release, onTouchStartCapture: release, onPointerDownCapture: release, onKeyDownCapture: release }
}
