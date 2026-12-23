import { createContext, useContext, useLayoutEffect, useState } from "react"
import { useLocation, useNavigationType } from "react-router-dom"
import type { ScrollMemory, ScrollPosition } from "@/lib/scrollMemory"
import type { LibraryViewMode } from "@/lib/libraryView"

export interface LibraryPosition extends ScrollPosition {
  view: LibraryViewMode
}

/** The in-memory record behind `LibraryReturnProvider`: nothing is persisted. */
export interface LibraryReturnStore {
  /** The location shown before the current render's navigation committed. */
  location: { pathname: string; key: string } | null
  /** Scroll positions by history entry key. */
  positions: Map<string, LibraryPosition>
  /** Keeps the position of the Library entry being left. */
  save: (position: LibraryPosition) => void
  show: (location: { pathname: string; key: string }) => void
}

export function createLibraryReturnStore(): LibraryReturnStore {
  const store: LibraryReturnStore = {
    location: null,
    positions: new Map(),
    // At unmount the store still holds the Library's own entry: the next location is shown after the cleanups.
    save: (position) => {
      if (store.location?.pathname === "/library") store.positions.set(store.location.key, position)
    },
    show: (location) => {
      store.location = location
    },
  }
  return store
}

export const LibraryReturnContext = createContext<LibraryReturnStore | null>(null)

const ITEM_PATH = /^\/library\/[^/]+$/
/** The Library's scroll region, in every view. */
const SCROLLERS = 'main [data-testid="library-scroll"], main [data-slot="table-container"]'

/**
 * The Library's scroll memory. A position is restored only on the way back from an item page: browser Back to the entry
 * that was left, or the item page's back link, which names that entry in `state.restoreKey`. Every other arrival starts
 * at the top.
 */
export function useLibraryScrollMemory(view: LibraryViewMode): ScrollMemory {
  const store = useContext(LibraryReturnContext)
  const location = useLocation()
  const navigationType = useNavigationType()

  const [arrival] = useState<LibraryPosition | null>(() => {
    if (!store?.location || !ITEM_PATH.test(store.location.pathname)) return null
    const restoreKey = navigationType === "POP" ? location.key : (location.state as { restoreKey?: string } | null)?.restoreKey
    return (restoreKey && store.positions.get(restoreKey)) || null
  })

  // A position belongs to the view it was taken in; switching views drops it for good.
  const [dropped, setDropped] = useState(false)
  if (!dropped && arrival && arrival.view !== view) setDropped(true)
  const initial = dropped || arrival?.view !== view ? null : arrival

  // The sidebar link clicked while the Library is already open remounts nothing, so the region is sent to the top here.
  const startAtTop = navigationType !== "POP" && (location.state as { startAtTop?: boolean } | null)?.startAtTop === true
  useLayoutEffect(() => {
    if (!startAtTop) return
    const scroller = document.querySelector<HTMLElement>(SCROLLERS)
    if (scroller) scroller.scrollTop = 0
  }, [startAtTop, location.key])

  return {
    initial,
    save: (position) => store?.save({ ...position, view }),
  }
}
