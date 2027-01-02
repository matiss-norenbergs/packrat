// The desktop title bar is a React root of its own (lib/mountTitleBar), without the router or the query
// client. So for a control that needs them the bar only offers an empty slot, and the app's signed-in
// layouts render the control into it with a portal: with no layout on screen (connect, login, loading,
// error) the slot stays empty, with no list of routes to keep.

/** One slot: `set` is the bar element's ref callback, `get` and `subscribe` feed useSyncExternalStore. */
export function createTitleSlot() {
  let slot: HTMLElement | null = null
  const listeners = new Set<() => void>()
  return {
    set(element: HTMLElement | null) {
      slot = element
      listeners.forEach((listener) => listener())
    },
    get: () => slot,
    subscribe(listener: () => void): () => void {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

/** The search box (components/desktop/search/TitleSearch). */
export const titleSearchSlot = createTitleSlot()

/** The server switcher (components/desktop/TitleServerSwitcher). */
export const titleServerSlot = createTitleSlot()
