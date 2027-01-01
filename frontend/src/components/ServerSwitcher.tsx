import { useSyncExternalStore, type ReactElement, type ReactNode } from "react"
import { Check, ChevronsUpDown, Plus, Server, Settings2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { RailTooltip } from "@/components/sidebar/RailTooltip"
import { RAIL_ITEM } from "@/components/sidebar/railClasses"
import { cn } from "@/lib/utils"
import { openProfile, startAddingServer } from "@/lib/serverSwitch"
import { useAppVersion } from "@/hooks/useSettings"
import {
  getActiveProfile,
  getActiveProfileName,
  subscribeProfiles,
  getProfiles,
  isDesktop,
} from "@/lib/server"

// The menu itself, around whatever `trigger` the caller renders: the saved servers (the current one
// marked), "Add server…" and, where the settings are reachable, "Manage servers".
export function ServerSwitcherMenu({
  trigger,
  onManage,
  side = "top",
  align = "start",
  className,
  wrapTrigger = (element) => element,
}: {
  trigger: ReactNode
  /** Wraps the menu's trigger element, e.g. in a tooltip. */
  wrapTrigger?: (element: ReactElement) => ReactNode
  onManage?: () => void
  side?: "top" | "bottom"
  align?: "start" | "end"
  className?: string
}) {
  return (
    <DropdownMenu>
      {wrapTrigger(<DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>)}
      <DropdownMenuContent side={side} align={align} className={className ?? "w-60"}>
        <ServerSwitcherItems onManage={onManage} />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

// The menu's entries, for a dropdown (or sub-menu) the caller owns — the Android app's Browse header
// shows them under its own menu's "Change server".
export function ServerSwitcherItems({ onManage }: { onManage?: () => void }) {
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

// Sidebar footer entry: the current server's name and version; opens the menu above it.
export function SidebarServerSwitcher({ onManage, collapsed = false }: { onManage: () => void; collapsed?: boolean }) {
  const { data } = useAppVersion()
  // Renaming the current server in Settings updates this without a reload.
  const name = useSyncExternalStore(subscribeProfiles, getActiveProfileName)
  if (!isDesktop()) return null

  return (
    <div className={cn("pt-2", !collapsed && "px-2")}>
      <ServerSwitcherMenu
        onManage={onManage}
        wrapTrigger={(element) => (
          <RailTooltip collapsed={collapsed} label={`Switch server (${name ?? "Server"})`}>
            {element}
          </RailTooltip>
        )}
        trigger={
          <Button
            variant="ghost"
            className={cn("text-sidebar-foreground", collapsed ? cn(RAIL_ITEM, "flex") : "h-auto w-full justify-start gap-2 px-3 py-2")}
            aria-label={collapsed ? `Switch server (${name ?? "Server"})` : "Switch server"}
          >
            <Server className="h-4 w-4 shrink-0" />
            {!collapsed && (
              <>
                <span className="flex min-w-0 flex-1 flex-col items-start text-left">
                  <span className="w-full truncate text-sm">{name ?? "Server"}</span>
                  {data && <span className="text-xs font-normal text-muted-foreground">v{data.version}</span>}
                </span>
                <ChevronsUpDown className="h-4 w-4 shrink-0 text-muted-foreground" />
              </>
            )}
          </Button>
        }
      />
    </div>
  )
}
