import { createContext, useCallback, useContext, useId, useLayoutEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from "react"
import { createPortal } from "react-dom"
import type { LucideProps } from "lucide-react"
import { useLocation } from "react-router-dom"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useSidebarCollapsed } from "@/hooks/useSidebarCollapsed"
import { cn } from "@/lib/utils"

interface DockEntry {
  id: string
  order: number
}

interface Dock {
  /** The container node FloatingAction portals into. State-backed, so actions that render before it mounted re-render. */
  node: HTMLElement | null
  /** The mounted actions, which is how each one knows whether it is alone and whether another sits below it. */
  entries: readonly DockEntry[]
  register: (entry: DockEntry) => () => void
}

const DockContext = createContext<Dock | null>(null)

// Mount once per layout, wrapping the layout's page content: it renders the
// children plus the fixed container that every <FloatingAction> below it
// portals into. The dock owns all positioning and stacking, so a feature only
// declares its button and never positions it. One button stands alone as a
// round button; two or more become one upright pill with thin dividers, no
// wider than that button (so page footers clear both the same way).
//
// Sits bottom-left of the content area (md:left offsets past the sidebar:
// 14rem, or 3.25rem as the desktop app's icon rail; see Sidebar). z-40: above page content, below dialogs
// (z-50) and notice banners (z-[100]). The container ignores pointer events
// so it never blocks the page; only the buttons (and the pill) opt back in.
export function FloatingActionDock({ children }: { children: ReactNode }) {
  const [node, setNode] = useState<HTMLElement | null>(null)
  const [entries, setEntries] = useState<readonly DockEntry[]>([])
  const sidebarCollapsed = useSidebarCollapsed()
  const register = useCallback((entry: DockEntry) => {
    setEntries((all) => [...all, entry])
    return () => setEntries((all) => all.filter((e) => e.id !== entry.id))
  }, [])
  const dock = useMemo(() => ({ node, entries, register }), [node, entries, register])
  const pill = entries.length > 1

  return (
    <DockContext.Provider value={dock}>
      {children}
      <div
        ref={setNode}
        data-slot="floating-action-dock"
        data-pill={pill ? "" : undefined}
        className={cn(
          "pointer-events-none fixed bottom-[max(1rem,env(safe-area-inset-bottom))] left-4 z-40 flex flex-col-reverse gap-2 empty:hidden",
          // Inset ring, not a border: the pill must be exactly as wide as the button.
          pill && "pointer-events-auto rounded-full bg-background shadow-md inset-ring inset-ring-border dark:inset-ring-input",
          sidebarCollapsed ? "md:left-[calc(3.25rem+1rem)]" : "md:left-[calc(14rem+1rem)]",
        )}
      />
    </DockContext.Provider>
  )
}

type FloatingActionProps = {
  icon: ComponentType<LucideProps>
  /** Tooltip text and aria-label. */
  label: string
  /** Stack position: lower values sit closer to the bottom. */
  order?: number
} & (
  | {
      onClick: () => void
      /** Visibly "on" state. */
      active?: boolean
      panel?: undefined
    }
  | {
      /** The button opens this panel to its right; Escape, an outside click and a page change close it. */
      panel: ReactNode
      onClick?: undefined
      active?: undefined
    }
)

// Renders a round icon button into the nearest FloatingActionDock; renders
// nothing without one (e.g. layouts that don't mount a dock yet).
export function FloatingAction(props: FloatingActionProps) {
  const dock = useContext(DockContext)
  const id = useId()
  const register = dock?.register
  const order = props.order ?? 0
  useLayoutEffect(() => register?.({ id, order }), [register, id, order])
  if (!dock?.node) return null

  const pill = dock.entries.length > 1
  // A divider under every button but the lowest one (equal orders stack in the order they mounted).
  const own = dock.entries.findIndex((e) => e.id === id)
  const hasBelow = dock.entries.some((e, i) => e.order < order || (e.order === order && i < own))

  return createPortal(
    <div
      className={cn(
        "pointer-events-auto relative",
        pill && hasBelow && "after:pointer-events-none after:absolute after:inset-x-2 after:-bottom-[4.5px] after:h-px after:bg-border dark:after:bg-input",
      )}
      style={{ order }}
    >
      {props.panel !== undefined ? <PanelButton {...props} pill={pill} /> : <DockButton {...props} pill={pill} />}
    </div>,
    dock.node,
  )
}

// In the pill the buttons lose their own outline and shadow; the "on" state keeps its fill. The 44px tap area on touch
// leaves the 36px button as it is (neighbours' centres are 44px apart, so the areas do not overlap).
const buttonClass = (pill: boolean, active: boolean) =>
  cn(
    "rounded-full pointer-coarse:relative pointer-coarse:after:absolute pointer-coarse:after:-inset-[5px] pointer-coarse:after:content-['']",
    !pill && "shadow-md",
    pill && !active && "border-transparent bg-transparent dark:border-transparent dark:bg-transparent",
  )

function DockButton({ icon: Icon, label, onClick, active = false, pill }: FloatingActionProps & { pill: boolean }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant={active ? "default" : "outline"}
          size="icon-lg"
          className={buttonClass(pill, active)}
          aria-label={label}
          aria-pressed={active}
          onClick={onClick}
        >
          <Icon className="size-4" />
        </Button>
      </TooltipTrigger>
      <TooltipContent side="right">{label}</TooltipContent>
    </Tooltip>
  )
}

function PanelButton({ icon: Icon, label, panel, pill }: FloatingActionProps & { pill: boolean }) {
  const page = useLocation().pathname
  // Open on the page it was opened on, so a page change closes it.
  const [openOn, setOpenOn] = useState<string | null>(null)
  const open = openOn === page
  if (openOn !== null && !open) setOpenOn(null)
  const [tooltip, setTooltip] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const content = useRef<HTMLDivElement>(null)

  return (
    <Popover open={open} onOpenChange={(next) => setOpenOn(next ? page : null)}>
      <Tooltip open={tooltip && !open} onOpenChange={setTooltip}>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <Button ref={trigger} variant="outline" size="icon-lg" className={cn(buttonClass(pill, false), "aria-expanded:bg-muted dark:aria-expanded:bg-muted")} aria-label={label}>
              <Icon className="size-4" />
            </Button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent side="right">{label}</TooltipContent>
      </Tooltip>
      <PopoverContent
        ref={content}
        side="right"
        sideOffset={8}
        aria-label={label}
        className="w-auto p-2"
        onCloseAutoFocus={(e) => {
          // Back to the button, unless the click that closed the panel went to another control.
          e.preventDefault()
          const focused = document.activeElement
          if (!focused || focused === document.body || focused.tagName === "MAIN" || content.current?.contains(focused)) trigger.current?.focus()
        }}
      >
        {panel}
      </PopoverContent>
    </Popover>
  )
}
