// Keyboard scrolling for the desktop app, where #root (not the document) scrolls below the title bar.
//
// With nothing focused, a browser scrolls the document, which cannot scroll here, so Page Down / Space / arrows /
// Home / End did nothing until a click inside #root. Rather than keep #root focused (code that reads "focus is on
// <body>" as "nothing is focused" would stop working), this scrolls #root for exactly the presses the browser cannot
// deliver, and never moves focus. Everything is decided at press time, so there is nothing to redo after a
// navigation or a closed dialog.

// Chromium's own step sizes.
const LINE_PX = 40
const PAGE_FRACTION = 0.875

function scrollFor(e: KeyboardEvent, root: HTMLElement): ScrollToOptions | null {
  if (e.altKey || e.metaKey) return null
  if (e.key === "Home") return { top: 0 }
  if (e.key === "End") return { top: root.scrollHeight }
  if (e.ctrlKey) return null
  const page = root.clientHeight * PAGE_FRACTION
  if (e.key === " ") return { top: root.scrollTop + (e.shiftKey ? -page : page) }
  if (e.shiftKey) return null
  switch (e.key) {
    case "PageDown":
      return { top: root.scrollTop + page }
    case "PageUp":
      return { top: root.scrollTop - page }
    case "ArrowDown":
      return { top: root.scrollTop + LINE_PX }
    case "ArrowUp":
      return { top: root.scrollTop - LINE_PX }
    default:
      return null
  }
}

/** Starts forwarding scroll keys to #root; returns a function that stops. */
export function installRootScrollKeys(): () => void {
  // With nothing focused, a browser scrolls from wherever the pointer was last pressed.
  let pressed: Node | null = null

  const onPointerDown = (e: PointerEvent) => {
    pressed = e.target instanceof Node ? e.target : null
  }

  const onKeyDown = (e: KeyboardEvent) => {
    const root = document.getElementById("root")
    const target = e.target
    if (!root || e.defaultPrevented || !(target instanceof HTMLElement)) return
    // A modal locks the page behind it.
    if (document.body.style.pointerEvents === "none") return

    const inTitleBar = target.closest("[data-slot=titlebar]") !== null
    if (inTitleBar) {
      if (e.key === " ") return // presses the focused button
      if (target instanceof HTMLInputElement) return // the search box: Home, End and the arrows move its caret
    } else {
      // Anything else that has focus scrolls (or uses the key) by itself, as does a press inside #root that is
      // still there.
      if (target !== document.body && target !== document.documentElement) return
      if (pressed?.isConnected && root.contains(pressed)) return
    }

    if (root.scrollHeight <= root.clientHeight) return
    const to = scrollFor(e, root)
    if (!to) return
    e.preventDefault()
    root.scrollTo(to)
  }

  window.addEventListener("pointerdown", onPointerDown, true)
  // Bubble phase on window: after every handler in the app has had the chance to claim the key.
  window.addEventListener("keydown", onKeyDown)
  return () => {
    window.removeEventListener("pointerdown", onPointerDown, true)
    window.removeEventListener("keydown", onKeyDown)
  }
}
