import { useMemo } from "react"
import { useCollections } from "@/hooks/useCollections"
import { useLibraryQuery } from "@/hooks/useLibrary"
import { buildCollectionTree, collectDescendantIds, findNodeById } from "@/lib/collectionTree"
import { DeleteNfoDialog } from "./DeleteNfoDialog"
import { LibraryItemPreviewRow } from "./LibraryItemPreviewRow"
import { useSelection } from "./SelectionContext"
import type { LibraryItem } from "@/types/api"

// Mirrors the other bulk dialogs' file-preview cap.
const MAX_VISIBLE_ITEMS = 20

interface BulkDeleteNfoDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

// Deletes the .nfo sidecar of every selected item. The whole selection is sent; the server skips items without a file
// or with a download running and reports the counts.
export function BulkDeleteNfoDialog({ open, onOpenChange }: BulkDeleteNfoDialogProps) {
  const { selectedItems, selectedCollectionIds, clear } = useSelection()
  const { data: collections } = useCollections()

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
    return [...byId.values()]
  }, [selectedItems, resolvedFromCollections])

  const count = affectedItems.length
  const visibleItems = affectedItems.slice(0, MAX_VISIBLE_ITEMS)
  const hiddenCount = count - visibleItems.length
  const isLoading = collectionIdsToResolve.length > 0 && resolving

  return (
    <DeleteNfoDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Delete the NFO files of ${isLoading ? "…" : count} selected ${count === 1 ? "item" : "items"}?`}
      itemIds={affectedItems.map((item) => item.id)}
      loading={isLoading}
      onDeleted={clear}
    >
      <div className="max-h-48 space-y-1 overflow-y-auto rounded-md border p-2">
        {visibleItems.map((item) => (
          <LibraryItemPreviewRow key={item.id} item={item} />
        ))}
        {hiddenCount > 0 && <p className="px-1 py-1 text-xs text-muted-foreground">+{hiddenCount} more</p>}
        {!isLoading && count === 0 && <p className="px-1 py-1 text-xs text-muted-foreground">No items in this selection.</p>}
      </div>
    </DeleteNfoDialog>
  )
}
