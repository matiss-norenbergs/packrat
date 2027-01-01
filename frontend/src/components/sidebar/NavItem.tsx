import type { ComponentProps, ReactNode } from "react"
import { NavLink } from "react-router-dom"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"
import type { LucideIcon } from "lucide-react"
import { RailTooltip } from "./RailTooltip"
import { RAIL_ITEM } from "./railClasses"

export interface NavItemStatus {
  dotClassName: string
  /** What the dot means. */
  label: string
}

export interface NavItemProps {
  to: string
  label: string
  icon: LucideIcon
  end?: boolean
  /** A live status dot on the item. */
  status?: NavItemStatus
  /** Router state the link navigates with. */
  state?: unknown
  /** Icon only, for the collapsed sidebar. */
  collapsed?: boolean
}

export function NavItem({ label, status, collapsed = false, ...props }: NavItemProps) {
  const name = status ? `${label}. ${status.label}` : label

  return (
    <RailTooltip collapsed={collapsed} label={name}>
      <ItemLink {...props} label={label} name={name} status={status} collapsed={collapsed} />
    </RailTooltip>
  )
}

// A component of its own so the tooltip trigger's props reach the link without touching NavLink's
// function `className`, which Radix's Slot would turn into a string.
function ItemLink({
  to,
  label,
  name,
  icon: Icon,
  end,
  status,
  state,
  collapsed,
  ...triggerProps
}: Omit<NavItemProps, "collapsed"> & { name: string; collapsed: boolean } & Omit<ComponentProps<"a">, "href">) {
  let dot: ReactNode = null
  if (status && collapsed) {
    dot = <span data-slot="nav-status" className={cn("absolute top-1.5 right-1.5 h-1.5 w-1.5 rounded-full", status.dotClassName)} />
  } else if (status) {
    dot = (
      <span className="ml-auto flex items-center">
        <Tooltip>
          <TooltipTrigger asChild>
            <span data-slot="nav-status" className={cn("h-1.5 w-1.5 rounded-full", status.dotClassName)} />
          </TooltipTrigger>
          <TooltipContent>{status.label}</TooltipContent>
        </Tooltip>
      </span>
    )
  }

  return (
    <NavLink
      {...triggerProps}
      to={to}
      end={end}
      state={state}
      aria-label={collapsed ? name : undefined}
      className={({ isActive }) =>
        cn(
          collapsed ? cn(RAIL_ITEM, "relative transition-colors") : "flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors",
          isActive
            ? "bg-sidebar-accent text-sidebar-accent-foreground"
            : "text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
        )
      }
    >
      <Icon className="h-4 w-4" />
      {!collapsed && label}
      {dot}
    </NavLink>
  )
}
