import { AlertTriangle, Folder } from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { PrivateLock } from "@/components/collections/PrivateLock"
import type { CollectionTreeNode } from "@/lib/collectionTree"
import type { Collection } from "@/types/api"
import { cn } from "@/lib/utils"
import { useIsCollectionSelected, useSelectionActions, useSelectionActive } from "./SelectionContext"
import { useHoverPopover } from "@/lib/useHoverPopover"
import { TOUCH_HIT_AREA, touchRevealedHitArea } from "@/lib/touchTarget"

export function CollectionFolderTile({
  node,
  collections,
  onClick,
}: {
  node: CollectionTreeNode
  collections: Collection[] | undefined
  onClick: () => void
}) {
  const selectionActive = useSelectionActive()
  const { toggleCollection } = useSelectionActions()
  const selected = useIsCollectionSelected(node.id)
  // Controlled instead of Radix's default click/focus trigger — Popover has
  // no built-in hover mode, so open/close is driven manually here. Both the
  // trigger and the content itself need the enter/leave handlers, or moving
  // the mouse off the small icon and onto the content (e.g. to read a long
  // missing-numbers list) would immediately close it.
  const gapPopover = useHoverPopover()

  // While a selection is in progress, the tile body toggles the collection
  // instead of navigating in — mirrors LibraryCard's click-anywhere-to-select
  // behavior and stops an accidental navigation mid-selection.
  const handleActivate = () => {
    if (selectionActive) toggleCollection(node.id, node.totalItemCount)
    else onClick()
  }

  return (
    <Card
      role="button"
      tabIndex={0}
      onClick={handleActivate}
      onKeyDown={(e) => (e.key === "Enter" ? handleActivate() : undefined)}
      className="group @container relative cursor-pointer transition hover:ring-2 hover:ring-primary"
    >
      <Checkbox
        checked={selected}
        onCheckedChange={() => toggleCollection(node.id, node.totalItemCount)}
        onClick={(e) => e.stopPropagation()}
        className={cn(
          // Duotone edge (white ring + dark outer shadow) so the checkbox
          // stays legible regardless of the card's background — mirrors
          // LibraryCard's/CompareListTile's fix for the same issue.
          "absolute top-2 left-2 z-10 size-5 rounded-full border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,0.65)] transition-opacity",
          selectionActive || selected ? "opacity-100" : "opacity-0 group-hover:opacity-100 focus-visible:opacity-100",
          touchRevealedHitArea(20),
        )}
        aria-label={`Select ${node.name}`}
      />
      {/* On a narrow tile (a small card size, or a small phone) the text goes under the icon instead of beside it. */}
      <CardContent className="flex items-center gap-3 p-4 @max-[9.5rem]:flex-col @max-[9.5rem]:items-start @max-[9.5rem]:gap-1 @max-[9.5rem]:p-3 @max-[9.5rem]:pt-8">
        <Folder className="h-8 w-8 shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1 wrap-anywhere @max-[9.5rem]:w-full">
          <div className="flex items-center gap-1.5">
            <p className="truncate text-sm font-medium">{node.name}</p>
            <PrivateLock collection={node} collections={collections} className="h-3 w-3" />
          </div>
          <p className="text-xs text-muted-foreground">
            {node.children.length} {node.children.length === 1 ? "subcollection" : "subcollections"}
          </p>
          <div className="flex items-center gap-1">
            <p className="text-xs text-muted-foreground">
              {node.itemCount} {node.itemCount === 1 ? "file" : "files"}
              {node.ghostItemCount > 0 && ` (${node.ghostItemCount} ghost)`}
            </p>
            {node.sequenceGaps && (
              <Popover open={gapPopover.open} onOpenChange={gapPopover.onOpenChange}>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    className={cn("text-warning", TOUCH_HIT_AREA)}
                    aria-label="Missing sequence numbers"
                    onClick={(e) => e.stopPropagation()}
                    {...gapPopover.hoverProps}
                  >
                    <AlertTriangle className="h-3.5 w-3.5" />
                  </button>
                </PopoverTrigger>
                <PopoverContent aria-label="Missing sequence numbers"
                  className="text-xs text-muted-foreground"
                  onClick={(e) => e.stopPropagation()}
                  {...gapPopover.hoverProps}
                >
                  Missing seq: {node.sequenceGaps.missing.slice(0, 10).join(", ")}
                  {node.sequenceGaps.count > 10 ? ` (+${node.sequenceGaps.count - 10} more)` : ""}
                </PopoverContent>
              </Popover>
            )}
          </div>
        </div>
      </CardContent>
    </Card>
  )
}
