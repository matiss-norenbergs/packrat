import { isLayerOpen } from "@/lib/openLayer"
import { hasSidebar, toggleSidebar } from "@/lib/sidebarState"

const TYPING = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])'

// Ctrl+B collapses and expands the sidebar, except while typing or under a dialog, sheet or menu.
// Installed by the desktop title bar only. Returns the undo.
export function installSidebarShortcut(): () => void {
  const onKeyDown = (e: KeyboardEvent) => {
    if (!e.ctrlKey || e.altKey || e.shiftKey || e.metaKey || e.repeat || e.defaultPrevented) return
    if (e.key.toLowerCase() !== "b") return
    if (e.target instanceof Element && e.target.closest(TYPING)) return
    if (!hasSidebar() || isLayerOpen()) return
    e.preventDefault()
    toggleSidebar()
  }
  window.addEventListener("keydown", onKeyDown)
  return () => window.removeEventListener("keydown", onKeyDown)
}
