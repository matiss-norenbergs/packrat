import { useMemo } from "react"
import { CheckCircle2, Heart, Trash2 } from "lucide-react"
import { ImageViewer, type ViewerImage } from "@/components/image-viewer"
import { Button } from "@/components/ui/button"
import { TooltipIconButton } from "@/components/ui/tooltip-icon-button"
import { imageUrl } from "@/lib/api"
import { cn, formatPreciseTime } from "@/lib/utils"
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
}

// The dark circles of the viewer's chrome, 32 px with a mouse (as before the move onto ImageViewer), 44 px on touch.
const ICON_ACTION =
  "size-8 rounded-full bg-black/50 text-white hover:bg-black/70 hover:text-white focus-visible:ring-white/70 pointer-coarse:size-11 dark:hover:bg-black/70"

// "1280×720 — frame at 0:12.345": the counter ("n / N") is the viewer's own, so it is not repeated here.
function caption(img: ThumbnailGalleryImage): string | undefined {
  const parts: string[] = []
  if (img.width && img.height) parts.push(`${img.width}×${img.height}`)
  if (img.timestampSeconds != null) parts.push(`frame at ${formatPreciseTime(img.timestampSeconds)}`)
  return parts.length > 0 ? parts.join(" — ") : undefined
}

function GalleryViewerActions({
  image,
  isApplying,
  onSetAsThumbnail,
  onDelete,
  onToggleFavorite,
}: { image: ThumbnailGalleryImage } & Pick<
  ThumbnailGalleryViewerDialogProps,
  "isApplying" | "onSetAsThumbnail" | "onDelete" | "onToggleFavorite"
>) {
  const favoriteLabel = image.isFavorite ? "Remove from favorites" : "Add to favorites"
  return (
    <>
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
    </>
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
}: ThumbnailGalleryViewerDialogProps) {
  const viewerImages = useMemo<ViewerImage[]>(
    () =>
      images.map((img) => ({
        key: img.id,
        // The original gallery file, deliberately not a resized tile: this is the closer look.
        src: imageUrl(img.imagePath),
        alt: "Saved thumbnail",
        caption: caption(img),
      })),
    [images],
  )

  return (
    <ImageViewer
      images={viewerImages}
      initialIndex={initialIndex}
      open={open}
      onOpenChange={onOpenChange}
      // Generic on purpose: the item's title can be private (a blurred item), and a label never carries an unmasked name.
      label="Thumbnail gallery"
      // Remove opens the parent's confirm AlertDialog, portaled outside the viewer: a tap in it must not close the viewer.
      onInteractOutside={(e) => e.preventDefault()}
      actions={(_, index) => {
        const image = images[index]
        return image ? (
          <GalleryViewerActions
            image={image}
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
