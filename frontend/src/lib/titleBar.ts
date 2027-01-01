// The desktop app has no native title bar: components/desktop/TitleBar draws one. Everything here is
// about whether it exists and how much room it takes; on the web and Android it never does.

import { isDesktop, isTauriMobile } from "@/lib/server"

// True in the desktop shell and under VITE_DESKTOP in a plain browser (for development).
export function showsTitleBar(): boolean {
  return isDesktop() && !isTauriMobile()
}

// Radix popups keep clear of the bar, which is drawn above them: pass this as `collisionPadding`.
// 0 (the Radix default) without a bar. Reads the CSS variable's source of truth, so it follows the
// taller bar of a touch screen and fullscreen, where there is none.
export function titleBarCollisionPadding(): { top: number } | number {
  if (!showsTitleBar()) return 0
  const height = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--titlebar-height"))
  return height > 0 ? { top: height } : 0
}
