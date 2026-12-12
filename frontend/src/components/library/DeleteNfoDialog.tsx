import { useState } from "react"
import type { ReactNode } from "react"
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
import { Checkbox } from "@/components/ui/checkbox"
import { Label } from "@/components/ui/label"
import { useBulkDeleteLibraryNFO } from "@/hooks/useLibrary"

interface DeleteNfoDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  itemIds: number[]
  /** The selection is still being resolved: nothing can be confirmed yet. */
  loading?: boolean
  /** The bulk dialog's preview rows. */
  children?: ReactNode
  onDeleted?: () => void
}

// The confirmation behind every "delete NFO" entry point: one item is a list of one. "Also turn off Generate NFO" is
// ticked every time it opens, since a file deleted with the toggle left on is written again on the next relevant edit.
export function DeleteNfoDialog({ open, onOpenChange, title, itemIds, loading = false, children, onDeleted }: DeleteNfoDialogProps) {
  const [disableGenerateNfo, setDisableGenerateNfo] = useState(true)
  const remove = useBulkDeleteLibraryNFO()

  // Ticked again on each open (adjusted during render; `open` is set from outside, so there is no handler to do it in).
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) setDisableGenerateNfo(true)
  }

  const handleConfirm = () => {
    remove.mutate(
      { itemIds, disableGenerateNfo },
      {
        onSuccess: () => {
          onDeleted?.()
          onOpenChange(false)
        },
      },
    )
  }

  const one = itemIds.length === 1

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent className="sm:max-w-xl!">
        <AlertDialogHeader>
          <AlertDialogTitle className="break-words">{title}</AlertDialogTitle>
          <AlertDialogDescription>
            This removes the .nfo {one ? "file" : "files"} from disk, including any left over from before Generate NFO was
            turned off. Media files are not touched. If Generate NFO stays on, the file is written again on the next
            relevant edit.
          </AlertDialogDescription>
        </AlertDialogHeader>

        {children}

        <div className="flex items-center gap-2">
          <Checkbox
            id="delete-nfo-disable-generate"
            checked={disableGenerateNfo}
            onCheckedChange={(v) => setDisableGenerateNfo(v === true)}
          />
          <Label htmlFor="delete-nfo-disable-generate" className="font-normal pointer-coarse:min-h-11 pointer-coarse:flex-1">
            Also turn off Generate NFO for {one ? "this item" : "these items"}
          </Label>
        </div>

        <AlertDialogFooter>
          <AlertDialogCancel className="pointer-coarse:min-h-11">Cancel</AlertDialogCancel>
          <AlertDialogAction
            className="pointer-coarse:min-h-11"
            onClick={(e) => {
              // Stays open (and shows progress) until the request succeeds.
              e.preventDefault()
              handleConfirm()
            }}
            disabled={remove.isPending || loading || itemIds.length === 0}
          >
            {remove.isPending ? "Deleting…" : "Delete"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
