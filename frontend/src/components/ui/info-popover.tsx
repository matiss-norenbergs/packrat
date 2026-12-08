import type { ReactNode } from "react"
import { Info } from "lucide-react"
import { Label } from "@/components/ui/label"
import { TOUCH_HIT_AREA, touchHitArea } from "@/lib/touchTarget"
import { useHoverPopover } from "@/lib/useHoverPopover"
import { cn } from "@/lib/utils"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"

// A small info icon opening a popover with explanatory text on hover (mouse)
// or tap (touch) — replaces an always-visible hint paragraph below a field,
// so the form reads shorter at a glance while the explanation stays one
// hover or tap away. Popover has no built-in hover mode, so `useHoverPopover`
// drives it for a mouse pointer only (a tap would otherwise open it through
// the compatibility mouseenter and the click would close it again); both the
// trigger and the content need the handlers, or moving the mouse off the
// small icon onto the content would close it. On touch the tap area grows
// to exactly 44 px (`HIT_AREA`, per icon size) while the icon and the layout stay put.
//
// `label` is the accessible name of both the trigger and the popover content,
// written "About <field name>" (e.g. "About Download timeout"), so a screen
// reader tabbing through a form hears which field each icon belongs to rather
// than a row of identical "More info" buttons. `size` "sm" (default) is the
// 14 px icon used next to field labels; "md" is an 18 px icon for page
// headers (see `PageHeader`). Each size gets an exactly 44 px touch hit area:
// `TOUCH_HIT_AREA` assumes the 14 px icon, the 18 px one needs a 13 px inset.
const ICON_SIZE = { sm: "h-3.5 w-3.5", md: "h-4.5 w-4.5" } as const
const HIT_AREA: Record<keyof typeof ICON_SIZE, string> = {
  sm: TOUCH_HIT_AREA,
  md: `pointer-coarse:relative ${touchHitArea(18)}`,
}

export function InfoPopover({
  label,
  size = "sm",
  children,
}: {
  label: string
  size?: keyof typeof ICON_SIZE
  children: ReactNode
}) {
  const { open, onOpenChange, hoverProps } = useHoverPopover()
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn("text-muted-foreground transition hover:text-foreground", HIT_AREA[size])}
          aria-label={label}
          {...hoverProps}
        >
          <Info className={ICON_SIZE[size]} />
        </button>
      </PopoverTrigger>
      <PopoverContent aria-label={label}
        className="text-xs text-muted-foreground"
        {...hoverProps}
      >
        {children}
      </PopoverContent>
    </Popover>
  )
}

// A Label paired with an InfoPopover on its right — the standard field-label
// shape used wherever a field's help text moved from a paragraph into a
// hover popover. The info icon is named "About <children>" when the label is
// plain text; any other children (markup, an element) need an explicit
// `infoLabel`, which the type below enforces. Without `info` it renders the
// label alone (no icon), in the same wrapper so the layout doesn't change.
type FieldLabelProps = { htmlFor: string; info?: ReactNode } & (
  | { children: string; infoLabel?: string }
  | { children: Exclude<ReactNode, string>; infoLabel: string }
)

export function FieldLabel({ htmlFor, children, info, infoLabel }: FieldLabelProps) {
  const label = infoLabel ?? (typeof children === "string" ? `About ${children}` : "")
  return (
    <div className="flex items-center gap-1">
      <Label htmlFor={htmlFor}>{children}</Label>
      {info != null && <InfoPopover label={label}>{info}</InfoPopover>}
    </div>
  )
}
