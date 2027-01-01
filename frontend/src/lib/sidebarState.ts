// The desktop app's collapsed sidebar (an icon rail). The title bar is a React root of its own
// (lib/mountTitleBar), so what it shares with the app lives here, outside React: the saved
// preference, and whether there is a sidebar on screen for the toggle to act on.

import { isMdUp, MD_QUERY } from "@/hooks/usePanelOpen"
import { readStorage, writeStorage } from "@/lib/safeStorage"

const KEY = "packrat.sidebarCollapsed"

const listeners = new Set<() => void>()
const emit = () => listeners.forEach((listener) => listener())
let sidebars = 0

/** The saved preference. Only the desktop app acts on it (see hooks/useSidebarCollapsed). */
export const isSidebarCollapsed = () => readStorage(KEY) === "true"

export function toggleSidebar() {
  writeStorage(KEY, String(!isSidebarCollapsed()))
  emit()
}

/** Called by the sidebar while it is mounted; returns the undo. */
export function registerSidebar(): () => void {
  sidebars++
  emit()
  return () => {
    sidebars--
    emit()
  }
}

/** False on screens without a sidebar, and below `md`, where the drawer replaces it. */
export const hasSidebar = () => sidebars > 0 && isMdUp()

export function subscribeSidebar(listener: () => void): () => void {
  listeners.add(listener)
  const media = window.matchMedia?.(MD_QUERY)
  media?.addEventListener?.("change", listener)
  return () => {
    listeners.delete(listener)
    media?.removeEventListener?.("change", listener)
  }
}
