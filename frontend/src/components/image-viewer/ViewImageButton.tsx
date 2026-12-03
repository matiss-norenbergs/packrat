import type { MouseEvent } from "react"
import { ExpandIcon } from "lucide-react"
import { TooltipIconButton } from "@/components/ui/tooltip-icon-button"
import { touchHitArea } from "@/lib/touchTarget"
import { cn } from "@/lib/utils"

/**
 * The small "View image" button in an image box's corner that opens the ImageViewer. Always visible (not hover-only, on
 * touch too) but unobtrusive: a 24 px semi-transparent dark circle like the gallery tile buttons, with a 44 px tap area
 * under pointer-coarse. Its click never reaches the image underneath (whose own click reveals / hides a private image).
 * The parent box must be `relative`; the 10 px corner offset keeps the 44 px tap area inside a box with overflow-hidden.
 * The label is deliberately generic: never put a collection's or artist's name in it.
 */
export function ViewImageButton({ onView, className }: { onView: () => void; className?: string }) {
  return (
    <TooltipIconButton
      label="View image"
      type="button"
      variant="ghost"
      size="icon-xs"
      className={cn(
        "absolute right-2.5 bottom-2.5 z-10 rounded-full bg-black/55 text-white backdrop-blur-sm hover:bg-black/75 hover:text-white focus-visible:ring-white/80 dark:hover:bg-black/75",
        touchHitArea(24),
        className,
      )}
      onClick={(e: MouseEvent<HTMLButtonElement>) => {
        e.stopPropagation()
        onView()
      }}
    >
      <ExpandIcon className="size-3.5" />
    </TooltipIconButton>
  )
}
