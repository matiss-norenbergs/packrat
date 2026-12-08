import { useEffect, useMemo, useRef, useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { skippedDownloadingNote } from "@/lib/bulkSkipped"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { InfoPopover } from "@/components/ui/info-popover"
import { useCollections } from "@/hooks/useCollections"
import { libraryQueryKey, useLibraryQuery } from "@/hooks/useLibrary"
import { runBulkLibraryUpdate } from "@/lib/bulkLibraryUpdate"
import { buildCollectionTree, collectDescendantIds, findNodeById } from "@/lib/collectionTree"
import { buildLibraryItemUpdatePayload, libraryItemToEditFields, type LibraryItemEditFields } from "@/lib/libraryItemEdit"
import { BulkEditLibraryItemRow } from "./BulkEditLibraryItemRow"
import { useSelection } from "./SelectionContext"
import type { LibraryItem } from "@/types/api"

interface BulkEditLibraryItemsDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

// Every file gets its own fully editable row (a field grid of inputs), so a selection beyond this is refused rather
// than rendered: thousands of rows is tens of thousands of inputs and freezes the tab. Showing only the first N would
// silently leave the rest uneditable, so the dialog asks to narrow the selection instead.
export const MAX_BULK_EDIT_FILES = 100

interface Row {
  item: LibraryItem
  fields: LibraryItemEditFields
}

export function BulkEditLibraryItemsDialog({ open, onOpenChange }: BulkEditLibraryItemsDialogProps) {
  const { selectedItems, selectedCollectionIds, clear } = useSelection()
  const { data: collections } = useCollections()
  const queryClient = useQueryClient()
  const [rows, setRows] = useState<Row[]>([])
  const [isSaving, setIsSaving] = useState(false)

  // Same whole-collection-to-concrete-items resolution as BulkAssignTagsDialog.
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

  const isLoading = collectionIdsToResolve.length > 0 && resolving
  const tooMany = !isLoading && affectedItems.length > MAX_BULK_EDIT_FILES

  // Rows hold independent, per-item editable state, so they can only be
  // (re)built once per dialog-open — not on every affectedItems reference
  // change, or a background refetch while the user is mid-edit would wipe
  // their in-progress changes. Deferred until collection resolution (if any)
  // has actually settled, so late-arriving items still get a row.
  const initializedRef = useRef(false)
  useEffect(() => {
    if (!open) {
      initializedRef.current = false
      return
    }
    if (isLoading || initializedRef.current) return
    initializedRef.current = true
    // Over the limit no rows are built at all (and none can linger from an earlier open).
    setRows(affectedItems.length > MAX_BULK_EDIT_FILES ? [] : affectedItems.map((item) => ({ item, fields: libraryItemToEditFields(item) })))
  }, [open, isLoading, affectedItems])

  const updateRowFields = (index: number, patch: Partial<LibraryItemEditFields>) => {
    setRows((prev) => prev.map((row, i) => (i === index ? { ...row, fields: { ...row.fields, ...patch } } : row)))
  }

  const handleSave = async () => {
    const toSave = rows
      .map(({ item, fields }) => ({ item, payload: buildLibraryItemUpdatePayload(item, fields) }))
      .filter(({ payload }) => Object.keys(payload).length > 0)

    if (toSave.length === 0) {
      onOpenChange(false)
      return
    }

    setIsSaving(true)
    // Items with a running download are locked (the server would answer 409): leave them out and say so.
    const editable = toSave.filter(({ item }) => item.activeDownloadId == null)
    const skippedDownloading = toSave.length - editable.length
    const { succeeded, failed } = await runBulkLibraryUpdate(editable.map(({ item, payload }) => ({ id: item.id, changes: payload })))
    setIsSaving(false)

    queryClient.invalidateQueries({ queryKey: libraryQueryKey })
    if (succeeded > 0) toast.success(`Updated ${succeeded} file${succeeded === 1 ? "" : "s"}`)
    if (failed > 0) toast.error(`${failed} file${failed === 1 ? "" : "s"} failed to update`)
    if (skippedDownloading > 0) toast.warning(skippedDownloadingNote(skippedDownloading))

    clear()
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* This dialog's per-file field grid is the widest content of any
          dialog in the app — a fixed rem cap leaves real screen space
          unused on a big monitor, so from lg up it scales with the
          viewport instead (bounded the same 80-85% range EditSequenceDialog
          uses) rather than topping out at a fixed size. */}
      <DialogContent className="sm:max-w-4xl lg:max-w-[85vw]" aria-describedby={undefined} onOpenAutoFocus={(e) => e.preventDefault()}>
        <DialogHeader>
          <div className="flex items-center gap-1">
            <DialogTitle>
              Edit {isLoading ? "…" : tooMany ? affectedItems.length : rows.length} selected {(tooMany ? affectedItems.length : rows.length) === 1 ? "file" : "files"}
            </DialogTitle>
            <InfoPopover label="About Edit selected files">Only the fields you change are saved.</InfoPopover>
          </div>
        </DialogHeader>

        <div className="max-h-[60vh] space-y-3 overflow-y-auto">
          {isLoading ? (
            <p className="px-1 py-1 text-sm text-muted-foreground">Resolving files…</p>
          ) : tooMany ? (
            <p className="px-1 py-1 text-sm text-muted-foreground">
              You selected {affectedItems.length} files. Narrow the selection to {MAX_BULK_EDIT_FILES} or fewer to edit them individually.
            </p>
          ) : rows.length === 0 ? (
            <p className="px-1 py-1 text-sm text-muted-foreground">No files in this selection.</p>
          ) : (
            rows.map((row, index) => (
              <BulkEditLibraryItemRow
                key={row.item.id}
                item={row.item}
                rowNumber={index}
                fields={row.fields}
                onChange={(patch) => updateRowFields(index, patch)}
                sequenceMin={collections?.find((c) => c.id === row.item.collectionId)?.sequenceMin}
                sequenceMax={collections?.find((c) => c.id === row.item.collectionId)?.sequenceMax}
              />
            ))
          )}
        </div>

        <DialogFooter>
          <Button onClick={handleSave} disabled={isSaving || isLoading || tooMany || rows.length === 0}>
            {isSaving ? "Saving…" : "Save"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
