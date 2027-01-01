import { useState, type ReactNode } from "react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useGenerateTiers } from "@/hooks/useTiers"
import { TIER_HEIGHTS, emptyPlanReason, planTiers, readTierQuality, tierCandidates, tierLabel, writeTierQuality } from "@/lib/tiers"
import { cn, formatBytes } from "@/lib/utils"
import type { LibraryItem, TierQuality } from "@/types/api"

type Preset = "phone" | "balanced" | "everything" | "custom"

const PRESETS: { value: Preset; title: string; heights: number[] | null }[] = [
  { value: "phone", title: "Phone & data saver", heights: [480] },
  { value: "balanced", title: "Balanced", heights: [720, 480] },
  { value: "everything", title: "Everything", heights: [720, 480, 360] },
  { value: "custom", title: "Custom…", heights: null },
]

const QUALITIES: { value: TierQuality; label: string }[] = [
  { value: "smaller", label: "Smaller" },
  { value: "balanced", label: "Balanced" },
  { value: "better", label: "Better" },
]

const files = (n: number) => `${n} file${n === 1 ? "" : "s"}`

interface LowerResolutionsDialogProps {
  /** The selected items, as far as they are known: the counts and estimates are computed from them. */
  items: LibraryItem[]
  /** What is sent: the server resolves the collections itself and re-checks every item. */
  ids: number[]
  collectionIds?: number[]
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The selection is still being resolved. */
  loading?: boolean
  onQueued?: () => void
}

export function LowerResolutionsDialog({ items, ids, collectionIds = [], open, onOpenChange, loading, onQueued }: LowerResolutionsDialogProps) {
  const generate = useGenerateTiers()
  const [quality, setQuality] = useState(readTierQuality)
  const [picked, setPicked] = useState<Preset | null>(null)
  const [custom, setCustom] = useState<number[]>([720, 480])

  const videos = tierCandidates(items)
  const others = items.length - videos.length
  const options = PRESETS.map((preset) => {
    const heights = preset.heights ?? TIER_HEIGHTS.filter((h) => custom.includes(h))
    const plan = planTiers(items, heights, quality)
    // The Custom card stays open while any single resolution has something to create, so it can be picked.
    const disabled = preset.heights ? plan.files === 0 : planTiers(items, TIER_HEIGHTS, quality).files === 0
    return { ...preset, heights, plan, disabled }
  })
  // Until a card is picked: Balanced, or the first one that would create something.
  const fallback = options.find((o) => o.value === "balanced" && !o.disabled) ?? options.find((o) => !o.disabled) ?? options[1]!
  const selected = options.find((o) => o.value === picked && !o.disabled) ?? fallback
  const count = loading ? 0 : selected.plan.files

  const toggle = (height: number) => setCustom((c) => (c.includes(height) ? c.filter((h) => h !== height) : [...c, height]))

  const describe = (o: (typeof options)[number]): ReactNode => {
    if (loading) return "…"
    if (o.plan.files === 0) return emptyPlanReason(items, o.heights, o.plan)
    return [o.heights.map(tierLabel).join(" + "), files(o.plan.files), `≈ ${formatBytes(o.plan.bytes)}`].join(" · ")
  }

  const submit = () =>
    generate.mutate(
      { ids, collectionIds, heights: selected.heights, quality },
      {
        onSuccess: () => {
          onQueued?.()
          onOpenChange(false)
        },
      },
    )

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(90dvh-var(--titlebar-height))] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Generate lower resolutions</DialogTitle>
          <DialogDescription>
            {loading ? "…" : videos.length} {videos.length === 1 ? "video" : "videos"} selected
            {!loading && others > 0 ? ` (${others} other ${others === 1 ? "item" : "items"} skipped)` : ""}. Originals stay untouched; the
            copies live in Packrat's data folder and are used by the player.
          </DialogDescription>
        </DialogHeader>

        <RadioGroup value={selected.value} onValueChange={(v) => setPicked(v as Preset)} aria-label="Resolutions" className="gap-2">
          {options.map((o) => (
            <div
              key={o.value}
              data-slot="tier-preset"
              className={cn("rounded-lg border", selected.value === o.value && !o.disabled && "border-primary bg-muted/50")}
            >
              <Label
                htmlFor={`tiers-${o.value}`}
                className={cn("flex w-full items-start gap-3 p-3 pointer-coarse:min-h-11", o.disabled ? "cursor-not-allowed" : "cursor-pointer")}
              >
                <RadioGroupItem id={`tiers-${o.value}`} value={o.value} disabled={o.disabled} className="mt-0.5" />
                <span className="grid gap-1">
                  <span className={cn(o.disabled && "text-muted-foreground")}>{o.title}</span>
                  <span className="text-xs font-normal text-muted-foreground">{describe(o)}</span>
                </span>
              </Label>
              {o.value === "custom" && selected.value === "custom" && (
                <div role="group" aria-label="Custom resolutions" className="flex flex-wrap gap-2 px-3 pb-3">
                  {TIER_HEIGHTS.map((height) => {
                    const on = custom.includes(height)
                    const made = planTiers(items, [height], quality).files
                    return (
                      <div key={height} className="flex flex-col items-center gap-1">
                        <Button
                          type="button"
                          size="sm"
                          variant={on ? "default" : "outline"}
                          aria-pressed={on}
                          className="rounded-full px-4 pointer-coarse:min-h-11 pointer-coarse:min-w-11"
                          onClick={() => toggle(height)}
                        >
                          {tierLabel(height)}
                        </Button>
                        <span className="text-xs text-muted-foreground">
                          {made} of {videos.length}
                        </span>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          ))}
        </RadioGroup>

        <div className="flex items-center justify-between gap-3">
          <Label htmlFor="tiers-quality">Quality</Label>
          <Select
            value={quality}
            onValueChange={(v) => {
              setQuality(v as TierQuality)
              writeTierQuality(v as TierQuality)
            }}
          >
            <SelectTrigger id="tiers-quality" className="w-40 pointer-coarse:!h-11">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {QUALITIES.map((q) => (
                <SelectItem key={q.value} value={q.value} className="pointer-coarse:min-h-11">
                  {q.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="button" onClick={submit} disabled={count === 0 || generate.isPending}>
            {generate.isPending ? "Queuing…" : `Generate ${files(count)}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
