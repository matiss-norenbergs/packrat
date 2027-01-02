import { useRef } from "react"
import { Grid2x2, Grid3x3, LayoutGrid, RotateCcw } from "lucide-react"
import { Slider as SliderPrimitive } from "radix-ui"
import { FloatingAction } from "@/components/FloatingActionDock"
import { CARD_SIZES, DEFAULT_CARD_SIZE, LIBRARY_PRESETS, useColumnCounts, type CardSize } from "@/components/responsive-grid"
import { TooltipIconButton } from "@/components/ui/tooltip-icon-button"
import { setCardSize, useCardSize } from "@/hooks/useCardSize"
import { TOUCH_HIT_AREA } from "@/lib/touchTarget"

const PRESETS = CARD_SIZES.map((size) => LIBRARY_PRESETS[size])

/** The card size button of the floating dock, for the Library's grid and Folders views. */
export function CardSizeFloatingAction() {
  return <FloatingAction icon={LayoutGrid} label="Card size" order={1} panel={<CardSizePanel />} />
}

function CardSizePanel() {
  const size = useCardSize()
  const columns = useColumnCounts(PRESETS)
  const thumb = useRef<HTMLSpanElement>(null)

  // One stop per column count this window width can show, smallest cards first, so that every stop changes something.
  // Where two steps look the same here, the stop stands for the one nearest the default.
  const stops: { size: CardSize; columns: number }[] = []
  CARD_SIZES.forEach((step, i) => {
    const count = columns[i] ?? 0
    const last = stops.at(-1)
    if (!last || last.columns !== count) stops.push({ size: step, columns: count })
    else if (Math.abs(step) < Math.abs(last.size)) last.size = step
  })
  const current = columns[CARD_SIZES.indexOf(size)] ?? 0
  const index = Math.max(
    0,
    stops.findIndex((stop) => stop.columns === current),
  )

  return (
    <div className="flex items-center gap-2">
      <Grid3x3 aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      <SliderPrimitive.Root
        className="relative flex h-8 w-32 touch-none items-center select-none pointer-coarse:h-11 sm:w-40"
        min={0}
        max={stops.length - 1}
        step={1}
        value={[index]}
        onValueChange={([next]) => {
          const stop = stops[next ?? index]
          if (stop) setCardSize(stop.size)
        }}
      >
        <SliderPrimitive.Track className="relative h-1.5 w-full grow overflow-hidden rounded-full bg-muted">
          <SliderPrimitive.Range className="absolute h-full bg-primary" />
        </SliderPrimitive.Track>
        <SliderPrimitive.Thumb
          ref={thumb}
          aria-label="Card size"
          aria-valuetext={`${current} ${current === 1 ? "column" : "columns"}`}
          className={`block size-4 shrink-0 rounded-full border border-primary bg-background shadow-sm focus-visible:ring-3 focus-visible:ring-ring focus-visible:outline-none ${TOUCH_HIT_AREA}`}
        />
      </SliderPrimitive.Root>
      <Grid2x2 aria-hidden className="size-5 shrink-0 text-muted-foreground" />
      <span aria-hidden className="h-6 w-px shrink-0 bg-border" />
      <TooltipIconButton
        label="Reset card size"
        tooltipSide="top"
        variant="ghost"
        size="icon"
        className="pointer-coarse:size-11"
        disabled={size === DEFAULT_CARD_SIZE}
        onClick={() => {
          setCardSize(DEFAULT_CARD_SIZE)
          // The button disables itself, which would drop focus to <body>.
          thumb.current?.focus()
        }}
      >
        <RotateCcw />
      </TooltipIconButton>
    </div>
  )
}
