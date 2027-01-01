import { useState } from "react"
import { Loader2Icon, Zap } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { useHostActions, useRunHostAction } from "@/hooks/useHostActions"
import type { HostAction } from "@/types/api"
import { cn } from "@/lib/utils"
import { RailTooltip } from "./RailTooltip"
import { RAIL_ITEM } from "./railClasses"

// Sidebar "Actions" menu — buttons defined by PACKRAT_ACTION_<N>_* env vars
// (e.g. start/stop Stable Diffusion via tools/sd-launcher). Renders nothing
// when none are configured.
export function HostActionsMenu({ collapsed = false }: { collapsed?: boolean }) {
  const { data: actions } = useHostActions()
  const run = useRunHostAction()
  const [pendingConfirm, setPendingConfirm] = useState<HostAction | null>(null)

  if (!actions || actions.length === 0) return null

  const trigger = (action: HostAction) => {
    if (action.confirm) setPendingConfirm(action)
    else run.mutate(action)
  }

  const label = run.isPending ? `${run.variables?.label ?? "Running"}…` : "Actions"

  return (
    <div className={cn("pt-2", !collapsed && "px-2")}>
      {/* modal={false}: the confirm dialog opens from a menu item, and a modal
          menu would leave pointer-events locked on <body> after it closes. */}
      <DropdownMenu modal={false}>
        <RailTooltip collapsed={collapsed} label={label}>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              aria-label={collapsed ? label : undefined}
              className={cn("text-sidebar-foreground", collapsed ? cn(RAIL_ITEM, "flex") : "w-full justify-start gap-2")}
              disabled={run.isPending}
            >
              {run.isPending ? <Loader2Icon className="h-4 w-4 animate-spin" /> : <Zap className="h-4 w-4" />}
              {!collapsed && label}
            </Button>
          </DropdownMenuTrigger>
        </RailTooltip>
        <DropdownMenuContent side="top" align="start" className="w-52">
          <DropdownMenuLabel className="text-xs text-muted-foreground">Host actions</DropdownMenuLabel>
          <DropdownMenuSeparator />
          {actions.map((action) => (
            <DropdownMenuItem key={action.id} onSelect={() => trigger(action)}>
              {action.label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>

      <AlertDialog open={pendingConfirm !== null} onOpenChange={(open) => !open && setPendingConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{pendingConfirm?.label}?</AlertDialogTitle>
            <AlertDialogDescription className="sr-only">This runs the configured host action.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (pendingConfirm) run.mutate(pendingConfirm)
                setPendingConfirm(null)
              }}
            >
              Run
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
