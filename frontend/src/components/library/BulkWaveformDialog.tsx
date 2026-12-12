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
import { useBulkDeleteWaveforms, useBulkGenerateWaveforms } from "@/hooks/useWaveform"
import { buildCollectionTree, collectDescendantIds, findNodeById } from "@/lib/collectionTree"
import { LibraryItemPreviewRow } from "./LibraryItemPreviewRow"
import { useSelection } from "./SelectionContext"
import type { LibraryItem } from "@/types/api"

// Mirrors the other bulk dialogs' file-preview cap.
const MAX_VISIBLE_ITEMS = 20

interface BulkWaveformDialogProps {
  mode: "generate" | "delete"
  open: boolean
  onOpenChange: (open: boolean) => void
}

// Generates or deletes the waveform of every selected item. The whole selection is sent and the server decides which
// items are skipped (already has one, no media file, image) and reports the counts: the selection holds the items as
// they were when ticked, so their hasWaveform may be out of date here.
export function BulkWaveformDialog({ mode, open, onOpenChange }: BulkWaveformDialogProps) {
  const { selectedItems, selectedCollectionIds, clear } = useSelection()
  const { data: collections } = useCollections()
  const generate = useBulkGenerateWaveforms()
  const remove = useBulkDeleteWaveforms()
  const pending = mode === "generate" ? generate.isPending : remove.isPending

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

  const handleConfirm = () => {
    const done = {
      onSuccess: () => {
        clear()
        onOpenChange(false)
      },
    }
    const ids = affectedItems.map((item) => item.id)
    if (mode === "generate") generate.mutate(ids, done)
    else remove.mutate(ids, done)
  }

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent className="sm:max-w-xl!">
        <AlertDialogHeader>
          <AlertDialogTitle>
            {mode === "generate" ? "Generate waveforms for" : "Delete the waveforms of"} {isLoading ? "…" : count} selected{" "}
            {count === 1 ? "item" : "items"}?
          </AlertDialogTitle>
          <AlertDialogDescription>
            {mode === "generate"
              ? "The audio of each file is read in the background, one at a time. Items that already have a waveform, images, items without a file and files without audio are skipped."
              : "Their players go back to the plain seek bar. The media files are not touched; items without a waveform are left as they are."}
          </AlertDialogDescription>
        </AlertDialogHeader>

        <div className="max-h-48 space-y-1 overflow-y-auto rounded-md border p-2">
          {visibleItems.map((item) => (
            <LibraryItemPreviewRow key={item.id} item={item} />
          ))}
          {hiddenCount > 0 && <p className="px-1 py-1 text-xs text-muted-foreground">+{hiddenCount} more</p>}
          {!isLoading && count === 0 && <p className="px-1 py-1 text-xs text-muted-foreground">No items in this selection.</p>}
        </div>

        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction onClick={handleConfirm} disabled={pending || isLoading || count === 0}>
            {mode === "generate" ? (pending ? "Queuing…" : "Generate") : pending ? "Deleting…" : "Delete"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
