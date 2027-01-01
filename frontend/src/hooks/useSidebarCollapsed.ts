import { useSyncExternalStore } from "react"
import { isSidebarCollapsed, subscribeSidebar } from "@/lib/sidebarState"
import { showsTitleBar } from "@/lib/titleBar"

/** Whether the sidebar is the icon rail. Always false on the web and Android. */
export function useSidebarCollapsed(): boolean {
  return useSyncExternalStore(subscribeSidebar, () => showsTitleBar() && isSidebarCollapsed())
}
