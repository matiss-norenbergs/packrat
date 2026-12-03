import { useMemo, useState } from "react"
import { HorizontalScroller } from "@/components/browse/HorizontalScroller"
import { ImageViewer, type ViewerImage } from "@/components/image-viewer"
import { ResizedImage } from "@/components/ResizedImage"
import { useThumbnailGallery } from "@/hooks/useThumbnailGallery"
import { type ResizeWidth, imageUrl } from "@/lib/api"
import { DEFAULT_GALLERY_SORT, applyGalleryView, defaultSortDirection, galleryImageCaption } from "@/lib/thumbnailGalleryView"
import type { LibraryItem } from "@/types/api"

// The gallery grid's candidate widths (ThumbnailGalleryTile): the whitelisted resize widths that cover a tile at 1x-3x.
const TILE_WIDTHS: readonly ResizeWidth[] = [320, 480, 720]
// A tile is w-36 (144 px) below sm and w-40 (160 px, the "More from this collection" tiles' width) from sm (640 px) up.
const TILE_SIZES = "(min-width: 640px) 160px, 144px"

/**
 * The item page's "Favorite thumbnails" section: the item's favorited gallery images in the gallery's default order, in
 * a horizontal strip. Read-only: a tile opens the shared ImageViewer over the favorites only, without the gallery's
 * actions. The gallery is requested only for an item that has gallery images and is not locked (private and not
 * revealed); while locked, loading, failed or without favorites the whole section (heading included) is absent.
 */
export function FavoriteThumbnailsStrip({
  item,
  locked,
}: {
  item: Pick<LibraryItem, "id" | "galleryCount">
  /** The page's own `locked` (blurred, privacy not ignored, not revealed): nothing private is fetched or shown. */
  locked: boolean
}) {
  const enabled = item.galleryCount > 0 && !locked
  const { data } = useThumbnailGallery(item.id, enabled)
  // The tapped favorite's index, or null when the viewer is closed.
  const [viewerIndex, setViewerIndex] = useState<number | null>(null)

  const favorites = useMemo(
    () => applyGalleryView(data?.images ?? [], DEFAULT_GALLERY_SORT, defaultSortDirection[DEFAULT_GALLERY_SORT], "favorites"),
    [data],
  )
  const viewerImages = useMemo<ViewerImage[]>(
    () =>
      favorites.map((img, i) => ({
        key: img.id,
        // The original gallery file, as the gallery's own viewer: this is the closer look.
        src: imageUrl(img.imagePath),
        alt: `Favorite thumbnail ${i + 1} of ${favorites.length}`,
        caption: galleryImageCaption(img),
      })),
    [favorites],
  )

  // Cached data stays in the query after the item locks again (and galleryCount 0 keeps the last answer too), so the
  // gate is applied to what is shown, not only to the request.
  const visible = enabled && favorites.length > 0
  // The viewer never outlives the strip: when the item locks or the last favorite goes, it closes in the same render
  // and stays closed when the strip comes back.
  if (viewerIndex != null && !visible) setViewerIndex(null)
  if (!visible) return null

  return (
    <div className="space-y-2">
      <h2 className="text-sm font-medium text-muted-foreground">Favorite thumbnails</h2>
      <HorizontalScroller className="gap-3">
        {favorites.map((img, i) => (
          <button
            key={img.id}
            type="button"
            // Generic on purpose: the item's title can be private, and a label never carries an unmasked name.
            aria-label={`Favorite thumbnail ${i + 1} of ${favorites.length}`}
            onClick={() => setViewerIndex(i)}
            // The focus ring is drawn inside the tile (an inset ring on an overlay, with a background-coloured inner
            // line so it reads on any frame): the scroller clips anything drawn outside its track.
            className="relative aspect-video w-36 shrink-0 cursor-zoom-in overflow-hidden rounded-md border bg-muted outline-none after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:content-[''] focus-visible:after:shadow-[inset_0_0_0_3px_var(--ring),inset_0_0_0_5px_var(--background)] sm:w-40"
          >
            <ResizedImage
              root="images"
              path={img.imagePath}
              widths={TILE_WIDTHS}
              sizes={TILE_SIZES}
              alt=""
              loading="lazy"
              decoding="async"
              draggable={false}
              className="h-full w-full object-cover"
            />
          </button>
        ))}
      </HorizontalScroller>
      <ImageViewer
        images={viewerImages}
        initialIndex={viewerIndex ?? 0}
        open={viewerIndex != null}
        onOpenChange={(open) => {
          if (!open) setViewerIndex(null)
        }}
        label="Favorite thumbnails"
      />
    </div>
  )
}
