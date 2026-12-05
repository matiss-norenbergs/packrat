import type { MouseEvent } from "react"
import { ExpandIcon } from "lucide-react"
import { TooltipIconButton } from "@/components/ui/tooltip-icon-button"
import { touchHitArea } from "@/lib/touchTarget"
import { cn } from "@/lib/utils"

/**
 * The small "View image" button in an image box's corner that opens the ImageViewer. The panels render it only for a
 * private image that is revealed (an unblurred image opens the viewer on its own click, see BlurredThumbnail's
 * `onActivate`). Always visible when rendered (not hover-only, on touch too) but unobtrusive: a 24 px semi-transparent dark circle like the gallery tile buttons, with a 44 px tap area
 * under pointer-coarse. Its click never reaches the image underneath (whose own click reveals / hides a private image).
 * The parent box must be `relative`; the 10 px corner offset keeps the 44 px tap area inside a box with overflow-hidden.
 * The label is deliberately generic: never put a collection's or artist's name in it.
 *
 * `compact` is for small thumbnails (the Artists panel's ~72 px "Other images"), where the 10 px inset puts the button
 * near the middle: with a mouse it is 20 px and 4 px from the corner (still room for the 3 px focus ring inside the
 * box's overflow-hidden). Under pointer-coarse it keeps the regular 24 px size and 10 px inset, so the 44 px tap area is
 * not clipped by the box.
 */
const COMPACT = "right-1 bottom-1 size-5 pointer-coarse:right-2.5 pointer-coarse:bottom-2.5 pointer-coarse:size-6"

export function ViewImageButton({ onView, className, compact = false }: { onView: () => void; className?: string; compact?: boolean }) {
  return (
    <TooltipIconButton
      label="View image"
      type="button"
      variant="ghost"
      size="icon-xs"
      className={cn(
        "absolute right-2.5 bottom-2.5 z-10 rounded-full bg-black/55 text-white backdrop-blur-sm hover:bg-black/75 hover:text-white focus-visible:ring-white/80 dark:hover:bg-black/75",
        touchHitArea(24),
        compact && COMPACT,
        className,
      )}
      onClick={(e: MouseEvent<HTMLButtonElement>) => {
        e.stopPropagation()
        onView()
      }}
    >
      <ExpandIcon className={compact ? "size-3 pointer-coarse:size-3.5" : "size-3.5"} />
    </TooltipIconButton>
  )
}
