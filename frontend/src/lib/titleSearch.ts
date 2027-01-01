// The desktop title bar is a React root of its own (lib/mountTitleBar), without the router, the query
// client or the reveal state that search needs. So the bar only offers a slot, and the app's signed-in
// layouts render the search box into it (components/desktop/search/TitleSearch): with no layout on
// screen (connect, login, loading, error) the slot stays empty.

let slot: HTMLElement | null = null
const listeners = new Set<() => void>()

/** The bar's ref callback. */
export function setTitleSearchSlot(element: HTMLElement | null) {
  slot = element
  listeners.forEach((listener) => listener())
}

export const getTitleSearchSlot = () => slot

export function subscribeTitleSearchSlot(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
