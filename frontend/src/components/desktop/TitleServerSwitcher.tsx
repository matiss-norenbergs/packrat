import { useEffect, useState, useSyncExternalStore } from "react"
import { createPortal } from "react-dom"
import { useNavigate } from "react-router-dom"
import { ChevronsUpDown, Server } from "lucide-react"
import { ServerSwitcherMenu } from "@/components/ServerSwitcher"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useAppVersion } from "@/hooks/useSettings"
import { isLayerOpen, watchLayers } from "@/lib/openLayer"
import { getActiveProfileName, subscribeProfiles } from "@/lib/server"
import { showsTitleBar } from "@/lib/titleBar"
import { titleServerSlot } from "@/lib/titleSlot"

const hasDialog = () => document.querySelector('[role="dialog"], [role="alertdialog"]') !== null

/**
 * The desktop title bar's server switcher, before the window buttons. Like the search box, each
 * signed-in layout renders one into the bar's slot (lib/titleSlot), so "Manage servers" has the
 * router. Nothing on the web or Android.
 */
export function TitleServerSwitcher() {
  const slot = useSyncExternalStore(titleServerSlot.subscribe, titleServerSlot.get)
  if (!showsTitleBar() || !slot) return null
  return createPortal(<Switcher />, slot)
}

function Switcher() {
  const navigate = useNavigate()
  const { data: server } = useAppVersion()
  // Renaming the current server in Settings updates this without a reload.
  const name = useSyncExternalStore(subscribeProfiles, getActiveProfileName) ?? "Server"
  const [open, setOpen] = useState(false)
  // Its own menu is a layer too, so only another one disables it.
  const layerOpen = useSyncExternalStore(watchLayers, isLayerOpen)
  const dialogOpen = useSyncExternalStore(watchLayers, hasDialog)
  if (open && dialogOpen) setOpen(false)
  const label = `Switch server (${name})`

  // The bar keeps presses from the document (TitleBar), so the menu never hears one on the bar as a
  // press outside it. Close it here; the button itself toggles it.
  useEffect(() => {
    if (!open) return
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target instanceof Element ? e.target : null
      if (target?.closest("[data-slot=titlebar]") && !target.closest("[data-slot=titlebar-server]")) setOpen(false)
    }
    document.addEventListener("pointerdown", onPointerDown, true)
    return () => document.removeEventListener("pointerdown", onPointerDown, true)
  }, [open])

  return (
    <ServerSwitcherMenu
      open={open}
      onOpenChange={setOpen}
      currentVersion={server?.version}
      // The trigger is shorter than the bar: clear the bar's bottom edge.
      sideOffset={6}
      onManage={() => void navigate("/settings?tab=desktop")}
      wrapTrigger={(element) => (
        <Tooltip>
          {/* Closing the menu puts focus back on the button. Only show the tooltip for that when the keyboard is in
              use: after a mouse dismissal it would stay up with the pointer elsewhere. */}
          <TooltipTrigger asChild onFocus={(e) => !e.currentTarget.matches(":focus-visible") && e.preventDefault()}>
            {element}
          </TooltipTrigger>
          <TooltipContent side="bottom">{label}</TooltipContent>
        </Tooltip>
      )}
      trigger={
        <Button
          variant="ghost"
          size="sm"
          aria-label={label}
          disabled={layerOpen && !open}
          // Icon only below 1024px. Wider, the name shows, but never wider than the room right of the
          // centred search box less 40px to drag the window by.
          className="w-7 gap-1.5 px-0 text-sidebar-foreground pointer-coarse:h-11 pointer-coarse:min-w-11 lg:w-auto lg:max-w-[min(200px,calc(50vw-366px))] lg:px-2"
        >
          <Server aria-hidden className="size-4 shrink-0" />
          <span className="hidden min-w-0 truncate text-[13px] lg:block">{name}</span>
          <ChevronsUpDown aria-hidden className="hidden size-3.5 shrink-0 text-muted-foreground lg:block" />
        </Button>
      }
    />
  )
}
