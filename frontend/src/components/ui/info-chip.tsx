import { useRef, type FocusEvent, type MouseEvent } from "react"
import type { LucideIcon } from "lucide-react"
import { badgeVariants } from "@/components/ui/badge"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import type { ResolutionTier } from "@/lib/resolution"
import { TOUCH_HIT_CENTERED } from "@/lib/touchTarget"
import { useHoverPopover } from "@/lib/useHoverPopover"
import { cn } from "@/lib/utils"

const TIER_VARIANT = { low: "destructive", medium: "warning", high: "success" } as const

const stopPropagation = (e: MouseEvent) => e.stopPropagation()

interface InfoChipProps {
  icon: LucideIcon
  /** Short visible text; without it the chip is the icon alone. */
  label?: string
  /** Colours the chip by quality tier; neutral without one. */
  tier?: ResolutionTier | null
  /** Shown on mouse hover, keyboard focus and tap. */
  tooltip: string
  /** What a screen reader announces; the tooltip text unless it needs to differ. */
  accessibleName?: string
}

/**
 * A small pill stating one fact about an item, with a tooltip that also works without a mouse (a Popover, as every
 * hover-only piece of information here: see `useHoverPopover`). It never passes a click on to what it sits in, so a tap
 * on a chip does not select the card around it. A row of chips wraps with
 * `flex flex-wrap gap-1 pointer-coarse:gap-x-3 pointer-coarse:gap-y-6` (see `TOUCH_HIT_CENTERED`).
 */
export function InfoChip({ icon: Icon, label, tier, tooltip, accessibleName = tooltip }: InfoChipProps) {
  const { open, onOpenChange, hoverProps } = useHoverPopover()
  // Open on keyboard focus only. A tap or click focuses the chip too, right before the click that toggles it, so
  // opening on that focus would let the click shut it again.
  const pressed = useRef(false)
  const release = () => {
    pressed.current = false
  }
  const onFocus = (e: FocusEvent) => {
    if (!pressed.current && e.currentTarget.matches(":focus-visible")) onOpenChange(true)
  }
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(
            badgeVariants({ variant: tier ? TIER_VARIANT[tier] : "secondary" }),
            // overflow-visible: the badge clips by default, which would cut the touch hit area off.
            "cursor-default overflow-visible px-1.5 focus-visible:ring-ring dark:focus-visible:ring-ring pointer-coarse:min-w-8",
            TOUCH_HIT_CENTERED,
          )}
          data-tier={tier ?? undefined}
          aria-label={accessibleName}
          onPointerDown={() => {
            pressed.current = true
          }}
          onPointerCancel={release}
          onClick={(e) => {
            release()
            e.stopPropagation()
          }}
          onFocus={onFocus}
          onBlur={() => {
            release()
            onOpenChange(false)
          }}
          {...hoverProps}
        >
          <Icon aria-hidden />
          {label}
        </button>
      </PopoverTrigger>
      <PopoverContent
        aria-label={accessibleName}
        side="top"
        className="w-auto px-2.5 py-1.5 text-xs"
        // Focus stays on the chip: the popover holds only text, and returning focus to the chip would reopen it.
        onOpenAutoFocus={(e) => e.preventDefault()}
        onCloseAutoFocus={(e) => e.preventDefault()}
        // Portaled, but React events still bubble to the chip's ancestors.
        onClick={stopPropagation}
        {...hoverProps}
      >
        {tooltip}
      </PopoverContent>
    </Popover>
  )
}
