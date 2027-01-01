import { useState, type ReactElement, type ReactNode } from "react"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { showsTitleBar } from "@/lib/titleBar"

// Names a sidebar control to the right of it while the sidebar is the icon rail. In the desktop app
// it wraps the control in both states, so toggling doesn't remount it (and lose its focus); on the
// web and Android, which have no rail, it is the control alone.
export function RailTooltip({ collapsed, label, children }: { collapsed: boolean; label: ReactNode; children: ReactElement }) {
  const [open, setOpen] = useState(false)
  if (!showsTitleBar()) return children

  return (
    <Tooltip open={collapsed && open} onOpenChange={setOpen}>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      {collapsed && <TooltipContent side="right">{label}</TooltipContent>}
    </Tooltip>
  )
}
