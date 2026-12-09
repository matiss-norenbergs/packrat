import { useMemo } from "react"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { useCollections } from "@/hooks/useCollections"
import { useLibraryQuery } from "@/hooks/useLibrary"
import { useSettings } from "@/hooks/useSettings"
import { useSharpenThumbnailItems, useUpscaleThumbnailItems } from "@/hooks/useThumbnailEnhancement"
import { buildCollectionTree, collectDescendantIds, findNodeById } from "@/lib/collectionTree"
import { LibraryItemPreviewRow } from "./LibraryItemPreviewRow"
import { useSelection } from "./SelectionContext"
import { canEnhanceThumbnail, upscaleConfirmText } from "./thumbnailEnhanceable"
import type { LibraryItem } from "@/types/api"

// Mirrors BulkFrameMatchDialog's file-preview cap.
const MAX_VISIBLE_ITEMS = 20

interface BulkEnhanceThumbnailsDialogProps {
  mode: "upscale" | "sharpen"
  open: boolean
  onOpenChange: (open: boolean) => void
}

// Bulk-runs one AI Enhancement operation against every eligible selected
// item's current thumbnail — "sharpen" is a denoise/detail-only pass (no
// resize); "upscale" scales per the configured factor / target size with no
// minimum-dimension gate. Both are manual-only actions, only ever reachable
// from here or an item's own Thumbnail menu, never from the scheduled sweep or
// auto-on-download. Ghost items (no video file) and items with no current
// thumbnail are excluded from the affected list rather than blocking the
// batch, same tolerance as the other bulk actions here.
export function BulkEnhanceThumbnailsDialog({ mode, open, onOpenChange }: BulkEnhanceThumbnailsDialogProps) {
  const { selectedItems, selectedCollectionIds, clear } = useSelection()
  const { data: collections } = useCollections()
  const { data: settings } = useSettings()
  const sharpenItems = useSharpenThumbnailItems()
  const upscaleItems = useUpscaleThumbnailItems()
  const runItems = mode === "upscale" ? upscaleItems : sharpenItems
  const verb = mode === "upscale" ? "Upscale" : "Sharpen"

  const collectionIdsToResolve = useMemo(() => {
    if (selectedCollectionIds.size === 0 || !collections) return []
    const tree = buildCollectionTree(collections)
    const ids = new Set<number>()
    for (const id of selectedCollectionIds) {
      const node = findNodeById(tree, id)
      if (node) for (const d of collectDescendantIds(node)) ids.add(d)
    }
    return [...ids]
  }, [selectedCollectionIds, collections])

  const { data: resolvedFromCollections, isLoading: resolving } = useLibraryQuery(
    { collectionIds: collectionIdsToResolve },
    open && collectionIdsToResolve.length > 0,
  )

  const affectedItems = useMemo(() => {
    const byId = new Map<number, LibraryItem>(selectedItems)
    for (const item of resolvedFromCollections?.items ?? []) byId.set(item.id, item)
    return [...byId.values()].filter((item) => item.path && item.thumbnail && canEnhanceThumbnail(item))
  }, [selectedItems, resolvedFromCollections])

  const visibleItems = affectedItems.slice(0, MAX_VISIBLE_ITEMS)
  const hiddenCount = affectedItems.length - visibleItems.length
  const isLoading = collectionIdsToResolve.length > 0 && resolving

  const handleStart = () => {
    runItems.mutate(
      affectedItems.map((item) => item.id),
      {
        onSuccess: () => {
          clear()
          onOpenChange(false)
        },
      },
    )
  }

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent className="sm:max-w-xl!">
        <AlertDialogHeader>
          <AlertDialogTitle>
            {affectedItems.length === 1
              ? `${verb} ${isLoading ? "…" : affectedItems.length} item's thumbnail?`
              : `${verb} ${isLoading ? "…" : affectedItems.length} items' thumbnails?`}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {mode === "upscale"
              ? upscaleConfirmText(settings)
              : "A denoise/detail pass (no upscaling) via your Stable Diffusion WebUI, run in the background — progress on the AI Enhancement page. Revert with Keep Original in Compare (AI Enhancement page), unless Auto-approve enhanced thumbnails is on."}{" "}
            Items without a thumbnail and image items are left out.
          </AlertDialogDescription>
        </AlertDialogHeader>

        <div className="max-h-48 space-y-1 overflow-y-auto rounded-md border p-2">
          {visibleItems.map((item) => (
            <LibraryItemPreviewRow key={item.id} item={item} />
          ))}
          {hiddenCount > 0 && <p className="px-1 py-1 text-xs text-muted-foreground">+{hiddenCount} more</p>}
          {!isLoading && affectedItems.length === 0 && (
            <p className="px-1 py-1 text-xs text-muted-foreground">No items with a thumbnail that can be {mode === "upscale" ? "upscaled" : "sharpened"} in this selection.</p>
          )}
        </div>

        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            onClick={handleStart}
            disabled={runItems.isPending || isLoading || affectedItems.length === 0}
          >
            {runItems.isPending ? "Queuing…" : verb}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
