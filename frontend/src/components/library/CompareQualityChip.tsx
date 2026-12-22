import { useRef, useState } from "react"
import { ChevronDown } from "lucide-react"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import type { TitleActionContext } from "@/components/player/PlayerSkin"
import { tierLabel } from "@/lib/tiers"
import { formatBytes } from "@/lib/utils"
import type { LibraryTier } from "@/types/api"

interface CompareQualityChipProps extends TitleActionContext {
  title: string
  /** What the cell plays (after the fallback): a tier height, null = the original. */
  height: number | null
  tiers: readonly LibraryTier[]
  originalBytes: number | null
  onChange: (height: number | null) => void
}

const ORIGINAL = "original"

// A compare cell's quality: what it plays, and a menu to change it for this video alone. On the original it follows
// the title (shows and hides with the bar); on a lower resolution it stays, so a degraded picture is never unlabelled.
export function CompareQualityChip({ title, height, tiers, originalBytes, onChange, barVisible, onMenuOpenChange }: CompareQualityChipProps) {
  const byPointer = useRef(false)
  const trigger = useRef<HTMLButtonElement>(null)
  // Where the menu is mounted: whatever is fullscreen (this cell or the page), else the body. Not the cell's frame:
  // that is a stacking context of its own, so the neighbouring cells would paint over a menu wider than a narrow cell.
  const [container, setContainer] = useState<HTMLElement | null>(null)
  const onOpenChange = (open: boolean) => {
    if (open) setContainer(document.fullscreenElement as HTMLElement | null)
    onMenuOpenChange(open)
  }
  const lower = height != null
  const label = lower ? tierLabel(height) : "Original"
  const rows = [
    { value: ORIGINAL, name: "Original", bytes: originalBytes },
    ...tiers.map((t) => ({ value: String(t.height), name: tierLabel(t.height), bytes: t.sizeBytes })),
  ]
  return (
    <DropdownMenu onOpenChange={onOpenChange}>
      <DropdownMenuTrigger asChild>
        <button
          ref={trigger}
          type="button"
          aria-label={`Quality of ${title}: ${label}`}
          data-slot="compare-quality-chip"
          data-lower={lower}
          onPointerDown={() => (byPointer.current = true)}
          onKeyDown={() => (byPointer.current = false)}
          // 44 px tall on touch: the inset is measured from inside the 1 px border.
          className={`pointer-coarse:relative pointer-coarse:after:absolute pointer-coarse:after:-inset-[11px] pointer-coarse:after:content-[''] flex h-6 items-center gap-1 rounded-md border border-white/60 px-2 text-xs font-semibold whitespace-nowrap tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-white motion-reduce:transition-none ${lower ? "bg-primary text-primary-foreground hover:bg-primary-hover" : "bg-black/60 text-white hover:bg-black/80"} ${lower || barVisible ? "pointer-events-auto opacity-100" : "pointer-events-none opacity-0 focus-visible:pointer-events-auto focus-visible:opacity-100 aria-expanded:opacity-100"}`}
        >
          {label}
          <ChevronDown className="size-3" aria-hidden />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        container={container}
        className="w-44 min-w-0"
        // After a mouse choice the cell takes the focus (Space plays it rather than reopening the menu); a keyboard
        // user stays on the chip.
        onCloseAutoFocus={(e) => {
          if (!byPointer.current) return
          e.preventDefault()
          trigger.current?.closest<HTMLElement>("[data-slot=player]")?.focus()
        }}
      >
        <DropdownMenuGroup>
          <DropdownMenuLabel>This video</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={lower ? String(height) : ORIGINAL} onValueChange={(v) => onChange(v === ORIGINAL ? null : Number(v))}>
            {rows.map((row) => (
              <DropdownMenuRadioItem key={row.value} value={row.value} className="pointer-coarse:min-h-11">
                {row.name}
                {row.bytes != null && <span className="ml-auto text-muted-foreground tabular-nums">{formatBytes(row.bytes)}</span>}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
