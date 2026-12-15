import { useState } from "react"
import type { GalleryPreview, LibraryItem } from "@/types/api"

/**
 * Whether two copies of a library item hold the same data. A refetch (or a switch to another query that includes the item)
 * hands over fresh objects for items that did not change; the fields are primitives except `tags`, so comparing them is far
 * cheaper than re-rendering the card or table row built from the item.
 */
export function sameItem(a: LibraryItem, b: LibraryItem): boolean {
  if (a === b) return true
  const keys = Object.keys(a) as (keyof LibraryItem)[]
  if (keys.length !== Object.keys(b).length) return false
  for (const k of keys) {
    if (a[k] === b[k]) continue
    if (k === "tags" && a.tags.length === b.tags.length && a.tags.every((t, i) => t === b.tags[i])) continue
    if (k === "galleryPreview" && samePreview(a.galleryPreview, b.galleryPreview)) continue
    return false
  }
  return true
}

// The preview's images by what a card shows or opens: id, path, size, frame time and favorite flag, and the set's total.
function samePreview(a: GalleryPreview | undefined, b: GalleryPreview | undefined): boolean {
  if (!a || !b) return a === b
  return (
    a.total === b.total &&
    a.images.length === b.images.length &&
    a.images.every((x, i) => {
      const y = b.images[i]
      return (
        y != null &&
        x.id === y.id &&
        x.imagePath === y.imagePath &&
        x.width === y.width &&
        x.height === y.height &&
        x.timestampSeconds === y.timestampSeconds &&
        x.isFavorite === y.isFavorite
      )
    })
  )
}

/**
 * `items` with every unchanged item replaced by the object of the previous render, so memoized rows (the list view's table)
 * skip it. The result changes only when `items` does.
 */
export function useStableItems(items: LibraryItem[]): LibraryItem[] {
  const [state, setState] = useState({ source: items, stable: items })
  if (state.source === items) return state.stable
  const before = new Map(state.stable.map((item) => [item.id, item]))
  const stable = items.map((item) => {
    const old = before.get(item.id)
    return old && sameItem(old, item) ? old : item
  })
  // State adjusted during render (React re-renders at once with it), so the result is never a pass behind.
  setState({ source: items, stable })
  return stable
}
