// Browse pages in the desktop app have no header of their own: the title bar shows "Manage library" in
// place of the sidebar toggle. The bar is a React root of its own, without the router (lib/mountTitleBar),
// so the Browse layout hands it the way back to the management pages through here.

let action: (() => void) | null = null
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((listener) => listener())

/** Called by the Browse layout while it is mounted; returns the undo. */
export function registerManageAction(next: () => void): () => void {
  action = next
  emit()
  return () => {
    if (action !== next) return
    action = null
    emit()
  }
}

/** Null everywhere but on Browse pages. */
export const getManageAction = () => action

export function subscribeManageAction(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
