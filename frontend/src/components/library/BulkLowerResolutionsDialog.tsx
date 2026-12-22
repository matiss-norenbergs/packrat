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
import { useBulkDeleteTiers } from "@/hooks/useTiers"
import { buildCollectionTree, collectDescendantIds, findNodeById } from "@/lib/collectionTree"
import { LibraryItemPreviewRow } from "./LibraryItemPreviewRow"
import { LowerResolutionsDialog } from "./LowerResolutionsDialog"
import { useSelection } from "./SelectionContext"
import type { LibraryItem } from "@/types/api"

// Mirrors the other bulk dialogs' file-preview cap.
const MAX_VISIBLE_ITEMS = 20

interface BulkLowerResolutionsDialogProps {
  mode: "generate" | "delete"
  open: boolean
  onOpenChange: (open: boolean) => void
}

// Generates or deletes the lower resolutions of the selection. The items are resolved here for the counts; the server
// gets the ids and collection ids and decides for itself.
export function BulkLowerResolutionsDialog({ mode, open, onOpenChange }: BulkLowerResolutionsDialogProps) {
  const { selectedItems, selectedCollectionIds, clear } = useSelection()
  const { data: collections } = useCollections()
  const remove = useBulkDeleteTiers()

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

  const { data: resolved, isLoading: resolving } = useLibraryQuery(
    { collectionIds: collectionIdsToResolve },
    open && collectionIdsToResolve.length > 0,
  )

  const items = useMemo(() => {
    const byId = new Map<number, LibraryItem>(selectedItems)
    for (const item of resolved?.items ?? []) byId.set(item.id, item)
    return [...byId.values()]
  }, [selectedItems, resolved])

  const loading = collectionIdsToResolve.length > 0 && resolving
  const request = { ids: [...selectedItems.keys()], collectionIds: [...selectedCollectionIds] }

  if (mode === "generate") {
    return (
      <LowerResolutionsDialog items={items} {...request} open={open} onOpenChange={onOpenChange} loading={loading} onQueued={clear} />
    )
  }

  const withTiers = items.filter((i) => i.tiers?.length)
  const fileCount = withTiers.reduce((n, i) => n + (i.tiers?.length ?? 0), 0)
  const count = withTiers.length

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent className="sm:max-w-xl!">
        <AlertDialogHeader>
          <AlertDialogTitle>
            Delete the lower resolutions of {loading ? "…" : count} {count === 1 ? "video" : "videos"}?
          </AlertDialogTitle>
          <AlertDialogDescription>
            {fileCount} {fileCount === 1 ? "copy is" : "copies are"} removed from Packrat's data folder. The original files are not touched.
          </AlertDialogDescription>
        </AlertDialogHeader>

        <div className="max-h-48 space-y-1 overflow-y-auto rounded-md border p-2">
          {withTiers.slice(0, MAX_VISIBLE_ITEMS).map((item) => (
            <LibraryItemPreviewRow key={item.id} item={item} />
          ))}
          {count > MAX_VISIBLE_ITEMS && <p className="px-1 py-1 text-xs text-muted-foreground">+{count - MAX_VISIBLE_ITEMS} more</p>}
          {!loading && count === 0 && <p className="px-1 py-1 text-xs text-muted-foreground">Nothing in this selection has one.</p>}
        </div>

        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            disabled={remove.isPending || loading || count === 0}
            onClick={() =>
              remove.mutate(request, {
                onSuccess: () => {
                  clear()
                  onOpenChange(false)
                },
              })
            }
          >
            {remove.isPending ? "Deleting…" : "Delete"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
