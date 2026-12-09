import { useSeedOnOpen } from "@/hooks/useSeedOnOpen"
import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Checkbox } from "@/components/ui/checkbox"
import { InfoPopover } from "@/components/ui/info-popover"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useSettings } from "@/hooks/useSettings"
import { useCreateTag, useUpdateTag } from "@/hooks/useTags"
import type { Tag } from "@/types/api"

interface TagDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  tag?: Tag
}

// Fully controlled — opened from a toolbar button (New Tag / Edit) rather
// than a per-row trigger, so open state lives in the caller.
export function TagDialog({ open, onOpenChange, tag }: TagDialogProps) {
  const isEdit = tag != null
  const [name, setName] = useState(tag?.name ?? "")
  const [isPrivate, setIsPrivate] = useState(tag?.isPrivate ?? false)

  const { data: settings } = useSettings()
  const createTag = useCreateTag()
  const updateTag = useUpdateTag()
  const pending = createTag.isPending || updateTag.isPending

  // Reset the form fields whenever the dialog opens — the parent flips
  // `open` directly from a toolbar button (not through Dialog's own
  // onOpenChange), so resetting only there would leave stale values from
  // the previous open behind on next open.
  useSeedOnOpen(open, tag?.id, () => {
    setName(tag?.name ?? "")
    setIsPrivate(tag?.isPrivate ?? false)
  })

  const handleSubmit = () => {
    const trimmed = name.trim()
    if (!trimmed) return

    if (isEdit) {
      updateTag.mutate(
        { id: tag.id, payload: { name: trimmed, isPrivate } },
        { onSuccess: () => onOpenChange(false) },
      )
    } else {
      createTag.mutate({ name: trimmed, isPrivate }, { onSuccess: () => onOpenChange(false) })
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{isEdit ? "Rename Tag" : "New Tag"}</DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="tag-name">Name</Label>
            <Input
              id="tag-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoFocus
              onKeyDown={(e) => e.key === "Enter" && handleSubmit()}
            />
          </div>

          {settings?.privacyEnabled && (
            <div className="flex items-center gap-2">
              <Checkbox
                id="tag-private"
                checked={isPrivate}
                onCheckedChange={(v) => setIsPrivate(v === true)}
              />
              <Label htmlFor="tag-private" className="font-normal">
                Private
              </Label>
              <InfoPopover label="About private tags">
                Blurs every item with this tag and hides their titles and the tag's name.
              </InfoPopover>
            </div>
          )}
        </div>

        <DialogFooter>
          <Button onClick={handleSubmit} disabled={!name.trim() || pending}>
            {pending ? "Saving…" : isEdit ? "Save" : "Create"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
