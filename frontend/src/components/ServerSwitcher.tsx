import type { ReactElement, ReactNode } from "react"
import { Check, Plus, Settings2 } from "lucide-react"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { openProfile, startAddingServer } from "@/lib/serverSwitch"
import { getActiveProfile, getProfiles } from "@/lib/server"

// The menu itself, around whatever `trigger` the caller renders: the saved servers (the current one
// marked), "Add server…" and, where the settings are reachable, "Manage servers".
export function ServerSwitcherMenu({
  trigger,
  onManage,
  side = "bottom",
  align = "end",
  sideOffset,
  className,
  wrapTrigger = (element) => element,
  open,
  onOpenChange,
  currentVersion,
}: {
  trigger: ReactNode
  /** Wraps the menu's trigger element, e.g. in a tooltip. */
  wrapTrigger?: (element: ReactElement) => ReactNode
  onManage?: () => void
  side?: "top" | "bottom"
  align?: "start" | "end"
  sideOffset?: number
  className?: string
  /** Leave both out unless the caller has to close the menu itself. */
  open?: boolean
  onOpenChange?: (open: boolean) => void
  /** See ServerSwitcherItems. */
  currentVersion?: string
}) {
  return (
    <DropdownMenu open={open} onOpenChange={onOpenChange}>
      {wrapTrigger(<DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>)}
      <DropdownMenuContent side={side} align={align} sideOffset={sideOffset} className={className ?? "w-60"}>
        <ServerSwitcherItems onManage={onManage} currentVersion={currentVersion} />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

// The menu's entries, for a dropdown (or sub-menu) the caller owns — the Android app's Browse header
// shows them under its own menu's "Change server".
export function ServerSwitcherItems({
  onManage,
  currentVersion,
}: {
  onManage?: () => void
  /** The current server's version, shown under its address. Only a signed-in caller knows it. */
  currentVersion?: string
}) {
  const profiles = getProfiles()
  const activeId = getActiveProfile()?.id

  return (
    <>
      <DropdownMenuLabel className="text-xs text-muted-foreground">Servers</DropdownMenuLabel>
      {profiles.map((profile) => (
        <DropdownMenuItem
          key={profile.id}
          onSelect={() => (profile.id === activeId ? undefined : openProfile(profile.id))}
          className="gap-2"
        >
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-sm">{profile.name}</span>
            <span className="truncate text-xs text-muted-foreground">{profile.url}</span>
            {profile.id === activeId && currentVersion && (
              <span className="truncate text-xs text-muted-foreground">Server v{currentVersion}</span>
            )}
          </span>
          {profile.id === activeId && <Check className="h-4 w-4 shrink-0" aria-label="Current server" />}
        </DropdownMenuItem>
      ))}
      <DropdownMenuSeparator />
      <DropdownMenuItem onSelect={startAddingServer} className="gap-2">
        <Plus className="h-4 w-4" />
        Add server…
      </DropdownMenuItem>
      {onManage && (
        <DropdownMenuItem onSelect={onManage} className="gap-2">
          <Settings2 className="h-4 w-4" />
          Manage servers
        </DropdownMenuItem>
      )}
    </>
  )
}
