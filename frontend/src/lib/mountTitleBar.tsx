import { createRoot } from "react-dom/client"
import { TitleBar } from "@/components/desktop/TitleBar"
import { installRootScrollKeys } from "@/lib/rootScrollKeys"
import { showsTitleBar } from "@/lib/titleBar"

// Desktop only: puts the title bar above the app, in a React root of its own, and marks <html> so the
// styles make room for it (globals.css); #root scrolls from then on, so scroll keys are forwarded to it. Called before anything is awaited — the window has no native
// frame, so there must be no moment without a way to move or close it. Returns the undo (tests).
export function mountTitleBar(): () => void {
  if (!showsTitleBar()) return () => {}
  document.documentElement.setAttribute("data-titlebar", "")
  const host = document.createElement("div")
  document.body.prepend(host)
  // The prefix keeps useId values apart from the app root's.
  const root = createRoot(host, { identifierPrefix: "titlebar-" })
  root.render(<TitleBar />)
  const stopScrollKeys = installRootScrollKeys()
  return () => {
    stopScrollKeys()
    root.unmount()
    host.remove()
    document.documentElement.removeAttribute("data-titlebar")
  }
}
