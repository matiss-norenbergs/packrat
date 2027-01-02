import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react"
import { ArrowLeft, ArrowRight, Copy, LayoutDashboard, Minus, PanelLeftClose, PanelLeftOpen, Square, X } from "lucide-react"
import { PackratLogo } from "@/components/PackratLogo"
import { TooltipIconButton } from "@/components/ui/tooltip-icon-button"
import { useSidebarCollapsed } from "@/hooks/useSidebarCollapsed"
import { watchHistory, type HistoryNav } from "@/lib/historyNav"
import { isLayerOpen, watchLayers } from "@/lib/openLayer"
import { isTauri, showsConnectScreen } from "@/lib/server"
import { installSidebarShortcut } from "@/lib/sidebarShortcut"
import { hasSidebar, subscribeSidebar, toggleSidebar } from "@/lib/sidebarState"
import { getManageAction, subscribeManageAction } from "@/lib/titleBarManage"
import { titleSearchSlot, titleServerSlot } from "@/lib/titleSlot"
import { cn } from "@/lib/utils"

type WindowAction = "minimize" | "toggleMaximize" | "close"

// Outside the Tauri shell (VITE_DESKTOP in a browser) there is no window to act on.
async function tauriWindow() {
  if (!isTauri()) return null
  const { getCurrentWindow } = await import("@tauri-apps/api/window")
  return getCurrentWindow()
}

// close() asks the window to close like the native button did, so the shell's "close to tray"
// handling (desktop/src-tauri/src/lib.rs) applies unchanged.
function runWindowAction(action: WindowAction) {
  tauriWindow()
    .then((w) => w?.[action]())
    .catch((err: unknown) => console.error(`window ${action} failed`, err))
}

// The real maximized state, whatever changed it (button, double click, snapping, keyboard): every
// such change resizes the window.
function useIsMaximized() {
  const [maximized, setMaximized] = useState(false)
  useEffect(() => {
    let stopped = false
    let unlisten: (() => void) | undefined
    void (async () => {
      const w = await tauriWindow()
      if (!w) return
      const sync = async () => {
        const value = await w.isMaximized()
        if (!stopped) setMaximized(value)
      }
      const off = await w.onResized(() => void sync().catch(() => {}))
      if (stopped) return off()
      unlisten = off
      await sync()
    })().catch((err: unknown) => console.error("window state unavailable", err))
    return () => {
      stopped = true
      unlisten?.()
    }
  }, [])
  return maximized
}

// Radix marks the body `pointer-events: none` while a modal layer (dialog, sheet, menu) is open.
function useModalOpen() {
  const [open, setOpen] = useState(() => document.body.style.pointerEvents === "none")
  useEffect(() => {
    const check = () => setOpen(document.body.style.pointerEvents === "none")
    const observer = new MutationObserver(check)
    observer.observe(document.body, { attributes: true, attributeFilter: ["style"] })
    check()
    return () => observer.disconnect()
  }, [])
  return open
}

// Unlike Back and Forward, the sidebar toggle (and Manage library, in its place) also waits for non-modal menus to close.
function useLayerOpen() {
  return useSyncExternalStore(watchLayers, isLayerOpen)
}

function useHistoryNav(): HistoryNav {
  const [nav, setNav] = useState<HistoryNav>({ canGoBack: false, canGoForward: false })
  useEffect(() => watchHistory(setNav), [])
  return nav
}

// A press on the bar must not count as a press outside an open dialog, popover or viewer (they listen
// on the document and would close), nor pull focus out of it. `pointerdown` and `focusin` only: the
// shell's window dragging listens for `mousedown` on the document.
function useShieldFromDismiss() {
  const ref = useRef<HTMLElement>(null)
  useEffect(() => {
    const bar = ref.current
    if (!bar) return
    const stop = (e: Event) => e.stopPropagation()
    bar.addEventListener("pointerdown", stop)
    bar.addEventListener("focusin", stop)
    return () => {
      bar.removeEventListener("pointerdown", stop)
      bar.removeEventListener("focusin", stop)
    }
  }, [])
  return ref
}

// The desktop app's own title bar (the window has no native one). Rendered in its own React root
// (lib/mountTitleBar), so it is there on every screen, including while the app is still loading or
// has crashed. The empty area drags the window and double click maximizes (data-tauri-drag-region,
// handled by the shell); buttons are excluded from that automatically.
export function TitleBar() {
  const ref = useShieldFromDismiss()
  const maximized = useIsMaximized()
  const modalOpen = useModalOpen()
  const nav = useHistoryNav()
  // The connect screen replaces the router, so there is no page to go back to.
  const navigable = !modalOpen && !showsConnectScreen()
  const collapsed = useSidebarCollapsed()
  const sidebar = useSyncExternalStore(subscribeSidebar, hasSidebar)
  const layerOpen = useLayerOpen()
  const manage = useSyncExternalStore(subscribeManageAction, getManageAction)
  useEffect(() => installSidebarShortcut(), [])

  return (
    <header
      ref={ref}
      data-slot="titlebar"
      data-tauri-drag-region="deep"
      // pointer-events-auto: a modal layer switches them off for everything else on the page.
      className="pointer-events-auto fixed inset-x-0 top-0 z-[200] flex h-(--titlebar-height) items-stretch border-b border-sidebar-border bg-sidebar text-sidebar-foreground select-none"
    >
      <div className="flex items-center gap-1 pl-3">
        {/* mr-2 on top of the row's gap: the name stands a little apart from the buttons. Plain content, so it drags
            the window like the empty bar. */}
        <div className="mr-2 flex items-center gap-2">
          <PackratLogo className="size-4 shrink-0" />
          <span className="text-[13px] font-semibold">Packrat</span>
        </div>
        {/* One slot, one size, so Back and Forward don't move: Browse pages have no sidebar, and offer the way to the
            management pages here instead. */}
        {manage ? (
          <TooltipIconButton
            label="Manage library"
            tooltipSide="bottom"
            variant="ghost"
            size="icon-sm"
            className="pointer-coarse:size-11"
            disabled={layerOpen}
            onMouseDown={(e) => e.preventDefault()}
            onClick={manage}
          >
            <LayoutDashboard />
          </TooltipIconButton>
        ) : (
          <TooltipIconButton
            label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            tooltipSide="bottom"
            variant="ghost"
            size="icon-sm"
            className="pointer-coarse:size-11"
            aria-keyshortcuts="Control+B"
            disabled={!sidebar || layerOpen}
            onMouseDown={(e) => e.preventDefault()}
            onClick={toggleSidebar}
          >
            {collapsed ? <PanelLeftOpen /> : <PanelLeftClose />}
          </TooltipIconButton>
        )}
        <TooltipIconButton
          label="Back"
          tooltipSide="bottom"
          variant="ghost"
          size="icon-sm"
          className="pointer-coarse:size-11"
          disabled={!navigable || !nav.canGoBack}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => window.history.back()}
        >
          <ArrowLeft />
        </TooltipIconButton>
        <TooltipIconButton
          label="Forward"
          tooltipSide="bottom"
          variant="ghost"
          size="icon-sm"
          className="pointer-coarse:size-11"
          disabled={!navigable || !nav.canGoForward}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => window.history.forward()}
        >
          <ArrowRight />
        </TooltipIconButton>
      </div>
      {/* Where the signed-in app renders the search box (lib/titleSlot). Centred in the window, and narrow
          enough to leave room to drag by on both sides at the 800px minimum width. Narrower on a touch screen, whose
          44px buttons take the left group to 236px. */}
      <div
        ref={titleSearchSlot.set}
        data-slot="titlebar-search"
        className="absolute inset-y-0 left-1/2 flex w-[min(360px,calc(100vw-480px))] -translate-x-1/2 items-center pointer-coarse:w-[min(360px,calc(100vw-560px))]"
      />
      <div className="ml-auto flex items-stretch">
        {/* Where the signed-in app renders the server switcher (lib/titleSlot). Empty, it takes no room. */}
        <div ref={titleServerSlot.set} data-slot="titlebar-server" className="flex items-center not-empty:mr-2" />
        <WindowButton label="Minimize window" action="minimize">
          <Minus />
        </WindowButton>
        <WindowButton label={maximized ? "Restore window" : "Maximize window"} action="toggleMaximize">
          {maximized ? <Copy className="size-3.5 -scale-x-100" /> : <Square className="size-3.5" />}
        </WindowButton>
        <WindowButton
          label="Close window"
          action="close"
          className="hover:bg-window-close hover:text-window-close-foreground dark:hover:bg-window-close"
        >
          <X />
        </WindowButton>
      </div>
    </header>
  )
}

function WindowButton({
  label,
  action,
  className,
  children,
}: {
  label: string
  action: WindowAction
  className?: string
  children: ReactNode
}) {
  return (
    <TooltipIconButton
      label={label}
      tooltipSide="bottom"
      variant="ghost"
      // Square, full height, no press nudge; the focus ring is inset so the window edge doesn't clip it.
      className={cn("h-full w-[46px] rounded-none focus-visible:ring-inset active:translate-y-0!", className)}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => runWindowAction(action)}
    >
      {children}
    </TooltipIconButton>
  )
}
