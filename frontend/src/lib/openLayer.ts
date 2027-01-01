// Whether a dialog, sheet or menu is open, for controls that live outside the app's React root.
// Radix marks the body `pointer-events: none` under a modal layer; non-modal menus and popovers
// don't, but they are portaled to the body and carry a role.
export function isLayerOpen(): boolean {
  return (
    document.body.style.pointerEvents === "none" ||
    document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]') !== null
  )
}

/** Calls `onChange` when that may have changed (portals are direct children of the body). */
export function watchLayers(onChange: () => void): () => void {
  const observer = new MutationObserver(onChange)
  observer.observe(document.body, { childList: true, attributes: true, attributeFilter: ["style"] })
  return () => observer.disconnect()
}
