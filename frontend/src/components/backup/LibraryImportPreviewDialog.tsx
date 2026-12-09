import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useImportLibrary } from "@/hooks/useBackup"
import type { LibraryImportMode, LibraryImportPreview } from "@/types/api"
import { PreviewItemList } from "./PreviewItemList"

interface LibraryImportPreviewDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  preview: LibraryImportPreview | null
  data: string
  password: string
  mode: LibraryImportMode
  onModeChange: (mode: LibraryImportMode) => void
  onImported: () => void
}

// Shown after clicking "Preview" on the Backup page's Library import card —
// decrypts/parses the selected file server-side (see backup.PreviewLibraryBundle)
// without writing anything, so the user can see what an import would do
// before committing to it. The download-vs-ghost-only mode picker lives here
// (not on the page) since "Import Now" is the actual commit — this preview
// *is* the confirmation prompt.
export function LibraryImportPreviewDialog({
  open,
  onOpenChange,
  preview,
  data,
  password,
  mode,
  onModeChange,
  onImported,
}: LibraryImportPreviewDialogProps) {
  const importMutation = useImportLibrary()

  if (!preview) return null

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl" aria-describedby={undefined} onOpenAutoFocus={(e) => e.preventDefault()}>
        <DialogHeader>
          <DialogTitle>Import preview</DialogTitle>
        </DialogHeader>

        <div className="space-y-2">
          <Label htmlFor="library-preview-mode">Items with a saved URL</Label>
          <Select value={mode} onValueChange={(v) => onModeChange(v as LibraryImportMode)}>
            <SelectTrigger id="library-preview-mode" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="download">Import and download</SelectItem>
              <SelectItem value="ghostOnly">Import as ghost items</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <PreviewItemList preview={preview} mode={mode} />

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
          <Button
            onClick={() =>
              importMutation.mutate(
                { data, password, mode },
                {
                  onSuccess: () => {
                    onOpenChange(false)
                    onImported()
                  },
                },
              )
            }
            disabled={importMutation.isPending}
          >
            {importMutation.isPending ? "Importing…" : "Import Now"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
