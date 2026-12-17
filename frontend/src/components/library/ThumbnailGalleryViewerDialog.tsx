import { useMemo } from "react"
import { CheckCircle2, Heart, Pin, Trash2 } from "lucide-react"
import { ImageViewer, type ViewerImage } from "@/components/image-viewer"
import { Button } from "@/components/ui/button"
import { TooltipIconButton } from "@/components/ui/tooltip-icon-button"
import { imageUrl } from "@/lib/api"
import { galleryImageCaption } from "@/lib/thumbnailGalleryView"
import { cn } from "@/lib/utils"
import type { ThumbnailGalleryImage } from "@/types/api"

interface ThumbnailGalleryViewerDialogProps {
  images: ThumbnailGalleryImage[]
  initialIndex: number
  open: boolean
  onOpenChange: (open: boolean) => void
  onSetAsThumbnail: (galleryId: number) => void
  onDelete: (galleryId: number) => void
  onToggleFavorite: (galleryId: number, isFavorite: boolean) => void
  isApplying: boolean
  /** The gallery image that is the item's current thumbnail, if any: it gets a "Current thumbnail" chip. */
  currentId?: number | null
}

// The dark circles of the viewer's chrome, 32 px with a mouse (as before the move onto ImageViewer), 44 px on touch.
const ICON_ACTION =
  "size-8 rounded-full bg-black/50 text-white hover:bg-black/70 hover:text-white focus-visible:ring-white/70 pointer-coarse:size-11 dark:hover:bg-black/70"

function GalleryViewerActions({
  image,
  isCurrent,
  isApplying,
  onSetAsThumbnail,
  onDelete,
  onToggleFavorite,
}: { image: ThumbnailGalleryImage; isCurrent: boolean } & Pick<
  ThumbnailGalleryViewerDialogProps,
  "isApplying" | "onSetAsThumbnail" | "onDelete" | "onToggleFavorite"
>) {
  const favoriteLabel = image.isFavorite ? "Remove from favorites" : "Add to favorites"
  return (
    // The viewer's action slot is shrink-0, so on a phone the chip plus the three buttons (about 395px) would run off the
    // 375px screen. Capping this row at the bar's inner width (the bar has px-4) makes it wrap: below sm the chip takes
    // the first row on its own, and the buttons keep theirs.
    <div className="flex max-w-[calc(100vw-2rem)] flex-wrap items-center justify-end gap-2">
      {isCurrent && (
        // Static text in the bar (not hover-only), on the primary pair the contrast test validates.
        <span className="flex h-8 items-center justify-center gap-1 rounded-full bg-primary px-3 text-xs font-medium text-primary-foreground ring-2 ring-ring max-sm:basis-full pointer-coarse:min-h-11">
          <Pin className="size-3.5" aria-hidden />
          Current thumbnail
        </span>
      )}
      <Button
        type="button"
        variant="ghost"
        size="sm"
        disabled={isApplying}
        onClick={() => onSetAsThumbnail(image.id)}
        className="h-8 rounded-md bg-white px-3 text-xs text-black hover:bg-white/90 hover:text-black focus-visible:ring-white/70 pointer-coarse:min-h-11 dark:hover:bg-white/90"
      >
        <CheckCircle2 />
        Set as thumbnail
      </Button>
      <TooltipIconButton
        label={favoriteLabel}
        variant="ghost"
        size="icon"
        className={ICON_ACTION}
        onClick={() => onToggleFavorite(image.id, !image.isFavorite)}
      >
        <Heart className={cn("size-3.5", image.isFavorite && "fill-current")} />
      </TooltipIconButton>
      <TooltipIconButton
        label="Remove from gallery"
        variant="ghost"
        size="icon"
        className={ICON_ACTION}
        onClick={() => onDelete(image.id)}
      >
        <Trash2 className="size-3.5" />
      </TooltipIconButton>
    </div>
  )
}

/**
 * The thumbnail gallery's fullscreen viewer, opened from a tile in ThumbnailGalleryDialog: the shared ImageViewer over the
 * gallery's displayed (filtered, sorted) list, showing each image's original file, with Set as thumbnail / favorite /
 * Remove in its bottom bar. Moving, clamping after a delete and closing when the list empties are the viewer's.
 */
export function ThumbnailGalleryViewerDialog({
  images,
  initialIndex,
  open,
  onOpenChange,
  onSetAsThumbnail,
  onDelete,
  onToggleFavorite,
  isApplying,
  currentId = null,
}: ThumbnailGalleryViewerDialogProps) {
  const viewerImages = useMemo<ViewerImage[]>(
    () =>
      images.map((img) => ({
        key: img.id,
        // The original gallery file, deliberately not a resized tile: this is the closer look.
        src: imageUrl(img.imagePath),
        alt: img.id === currentId ? "Saved thumbnail (current thumbnail)" : "Saved thumbnail",
        // "1280×720 — frame at 0:12.345", shared with the item page's favorites strip.
        caption: galleryImageCaption(img),
      })),
    [images, currentId],
  )

  return (
    <ImageViewer
      images={viewerImages}
      initialIndex={initialIndex}
      open={open}
      onOpenChange={onOpenChange}
      // Generic on purpose: the item's title can be private (a blurred item), and a label never carries an unmasked name.
      label="Thumbnail gallery"
      // Browsing a gallery goes round: Next on the last image shows the first again (only this viewer wraps).
      loop
      // Remove opens the parent's confirm AlertDialog, portaled outside the viewer: a tap in it must not close the viewer.
      onInteractOutside={(e) => e.preventDefault()}
      actions={(_, index) => {
        const image = images[index]
        return image ? (
          <GalleryViewerActions
            image={image}
            isCurrent={image.id === currentId}
            isApplying={isApplying}
            onSetAsThumbnail={onSetAsThumbnail}
            onDelete={onDelete}
            onToggleFavorite={onToggleFavorite}
          />
        ) : null
      }}
    />
  )
}
