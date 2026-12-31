import { memo, useMemo, useState } from "react"
import { Ghost, Play } from "lucide-react"
import { Card } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { TooltipIconButton } from "@/components/ui/tooltip-icon-button"
import { ImageViewer, type ViewerImage } from "@/components/image-viewer"
import { MediaTypePlaceholder } from "@/components/MediaTypePlaceholder"
import { ResizedImage } from "@/components/ResizedImage"
import { type ResizeWidth, imageUrl, libraryMediumThumbnailUrl } from "@/lib/api"
import { SHOWCASE_MOSAIC_CELLS, moreCount } from "@/lib/libraryView"
import { galleryImageCaption } from "@/lib/thumbnailGalleryView"
import { touchRevealedHitArea } from "@/lib/touchTarget"
import { useNavigateFromHere } from "@/hooks/useNavigateFromHere"
import { cn, hashText } from "@/lib/utils"
import type { LibraryItem } from "@/types/api"
import { CardThumbnail, CardTitle } from "./LibraryCard"
import { DownloadProgressBar } from "./DownloadProgressBar"
import { LibraryItemActionsMenu } from "./LibraryItemActionsMenu"
import { useSharedItemActions } from "./LibraryItemActionsProvider"
import { useLibraryCardEnv } from "./LibraryCardsProvider"
import { useIsRevealed } from "./RevealAllContext"
import { useIsItemSelected, useSelectionActions } from "./SelectionContext"
import { sameItem } from "./sameItem"

const MOSAIC_CELLS = SHOWCASE_MOSAIC_CELLS
// A tile is about 140 px wide next to the hero and up to a quarter of the card's width when stacked.
const TILE_WIDTHS: readonly ResizeWidth[] = [320, 480]
const TILE_SIZES = "(min-width: 900px) 140px, 25vw"

// Stacked layout: the height the 4x2 mosaic has at the card's width (two 4:3 tiles of (width - 34 padding/border - 18 gaps) / 4,
// plus the 6 px row gap), so a card without a mosaic (no gallery images, a ghost) is as tall as one with, and the list's rows
// are the same height whatever the item. Container query units: the card's own width, not the window's. The wide layout has a
// fixed card height instead.
const STACKED_MOSAIC_HEIGHT = "h-[calc((100cqw_-_52px)_*_0.375_+_6px)] @[900px]:h-auto"

const TILE_CLASS ="relative aspect-[4/3] min-w-0 overflow-hidden rounded-md bg-muted"
const TILE_BUTTON_CLASS = cn(
  TILE_CLASS,
  "cursor-zoom-in border outline-none after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:content-[''] focus-visible:after:shadow-[inset_0_0_0_3px_var(--ring),inset_0_0_0_5px_var(--background)]",
)

// Memoized with the item as its only prop, like LibraryCard: the selected / revealed flags are its own subscriptions and
// the item-independent settings come from LibraryCardsProvider. Needs that provider, a LibraryCardGrid (the
// `group/lib-grid` selection variants) and a RevealAllProvider / SelectionProvider around.
export const LibraryShowcaseCard = memo(LibraryShowcaseCardImpl, (prev, next) => sameItem(prev.item, next.item))

function LibraryShowcaseCardImpl({ item }: { item: LibraryItem }) {
  const { maskArtist } = useLibraryCardEnv()
  const revealed = useIsRevealed(item.id)
  const navigateFromHere = useNavigateFromHere()
  const { toggleItem: toggleSelected, isSelectionActive } = useSelectionActions()
  const selected = useIsItemSelected(item.id)
  const thumbUrl = libraryMediumThumbnailUrl(item)
  const ghost = item.status === "ghost"
  // Private and not revealed: nothing private is requested or shown, as on the item page.
  const locked = item.blurred && !revealed

  return (
    // The container the layout switch keys on: the width the card has, not the window's (a sidebar takes some).
    <div className="@container mx-auto w-full">
      <Card
        className="gap-0 overflow-hidden py-0 group-data-[selecting]/lib-grid:cursor-pointer @[900px]:h-[304px]"
        onClick={() => {
          if (isSelectionActive()) toggleSelected(item)
        }}
      >
        <div className="flex flex-col gap-4 p-4 @[900px]:flex-row">
          <div className="group relative aspect-video w-full shrink-0 overflow-hidden rounded-md bg-muted @[900px]:w-[480px]">
            {thumbUrl ? <CardThumbnail item={item} thumbUrl={thumbUrl} revealed={revealed} /> : <MediaTypePlaceholder mediaType={item.mediaType} />}
            {ghost && (
              <div className="absolute inset-x-0 bottom-0 flex items-center justify-center gap-1 bg-background/80 py-1 text-xs font-medium text-muted-foreground backdrop-blur-sm">
                Ghost item
                <Ghost className="h-3 w-3" />
              </div>
            )}
            {item.activeDownloadId != null && <DownloadProgressBar downloadId={item.activeDownloadId} size="card" />}
            <Checkbox
              checked={selected}
              onCheckedChange={() => toggleSelected(item)}
              onClick={(e) => e.stopPropagation()}
              className={cn(
                "absolute top-2 left-2 z-10 size-5 rounded-full border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,0.65)] transition-opacity",
                selected ? "opacity-100" : "opacity-0 group-hover:opacity-100 focus-visible:opacity-100 group-data-[selecting]/lib-grid:opacity-100",
                touchRevealedHitArea(20),
              )}
              aria-label={`Select ${locked ? hashText(item.title) : item.title}`}
            />
            <div className="absolute top-1 right-1 rounded-md bg-background/80 backdrop-blur-sm group-data-[selecting]/lib-grid:hidden">
              <LibraryItemActionsMenu item={item} triggerClassName="pointer-coarse:size-11" />
            </div>
            {!ghost && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center group-data-[selecting]/lib-grid:hidden">
                <TooltipIconButton
                  label="Play"
                  variant="ghost"
                  size="icon"
                  className="pointer-events-none h-12 w-12 rounded-full bg-background/80 opacity-0 backdrop-blur-sm transition-opacity hover:bg-background/90 group-hover:pointer-events-auto group-hover:opacity-100 focus-visible:pointer-events-auto focus-visible:opacity-100 pointer-coarse:pointer-events-auto pointer-coarse:opacity-100"
                  onClick={(e) => {
                    e.stopPropagation()
                    navigateFromHere(`/library/${item.id}`)
                  }}
                >
                  <Play className="h-6 w-6" />
                </TooltipIconButton>
              </div>
            )}
          </div>

          <div className="flex min-w-0 flex-1 flex-col gap-3">
            <div className="min-w-0 space-y-0.5">
              <CardTitle item={item} revealed={revealed} className="line-clamp-2 text-base font-semibold" />
              <p className="truncate text-[13px] text-muted-foreground">
                {item.artistName ? maskArtist(item.artistId, item.artistName, revealed || !item.blurred) : (item.uploader ?? "Uncategorized")}
              </p>
            </div>
            {ghost ? <div aria-hidden="true" className={cn("@[900px]:hidden", STACKED_MOSAIC_HEIGHT)} /> : <Mosaic item={item} locked={locked} />}
          </div>
        </div>
      </Card>
    </div>
  )
}

// The mosaic: a uniform 4x2 grid of the preview images' tiles (4:3, 6 px gap), the last cell "+N" when the set is bigger.
function Mosaic({ item, locked }: { item: LibraryItem; locked: boolean }) {
  const preview = item.galleryPreview
  if (!preview || preview.images.length === 0) {
    return (
      <div className={cn("flex items-center justify-center rounded-md border border-dashed text-sm text-muted-foreground @[900px]:flex-1", STACKED_MOSAIC_HEIGHT)}>
        {/* The preview leaves out the current thumbnail; galleryCount still counts it. */}
        {item.galleryCount > 0 ? "No other gallery images" : "No gallery images"}
      </div>
    )
  }
  const more = moreCount(preview.total)
  const shown = more > 0 ? preview.images.slice(0, MOSAIC_CELLS - 1) : preview.images.slice(0, MOSAIC_CELLS)
  return locked ? <LockedMosaic count={shown.length} more={more} /> : <OpenMosaic item={item} images={shown} total={preview.total} more={more} />
}

// While locked no image is requested: neutral blurred placeholders stand in, and nothing is clickable (opening the viewer
// or the gallery would show the private images).
function LockedMosaic({ count, more }: { count: number; more: number }) {
  return (
    <div className="grid grid-cols-4 gap-[6px]" aria-hidden="true">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className={cn(TILE_CLASS, "bg-muted-foreground/15 blur-[2px]")} />
      ))}
      {more > 0 && <MoreCell more={more} />}
    </div>
  )
}

function MoreCell({ more }: { more: number }) {
  return <span className="flex aspect-[4/3] items-center justify-center rounded-md border bg-muted text-sm font-medium text-muted-foreground">+{more}</span>
}

function OpenMosaic({ item, images, total, more }: { item: LibraryItem; images: NonNullable<LibraryItem["galleryPreview"]>["images"]; total: number; more: number }) {
  const { isSelectionActive } = useSelectionActions()
  const shared = useSharedItemActions()
  // The tapped tile's index, or null when the viewer is closed.
  const [viewerIndex, setViewerIndex] = useState<number | null>(null)
  const viewerImages = useMemo<ViewerImage[]>(
    () =>
      images.map((img, i) => ({
        key: img.id,
        // The original gallery file in the viewer, as the item page's favorites strip.
        src: imageUrl(img.imagePath),
        alt: `Thumbnail ${i + 1} of ${total}`,
        caption: galleryImageCaption(img),
      })),
    [images, total],
  )
  // A click while a selection is on is the card's (it toggles the selection), not the tile's.
  const guarded = (action: () => void) => (e: React.MouseEvent) => {
    if (isSelectionActive()) return
    e.stopPropagation()
    action()
  }
  const openGallery = () => findAction(shared?.actionsFor(item) ?? [], "thumb-view-gallery")?.onSelect()

  return (
    <div className="grid grid-cols-4 gap-[6px]">
      {images.map((img, i) => (
        <button
          key={img.id}
          type="button"
          // Generic on purpose: a label never carries an item's (possibly private) name.
          aria-label={`View thumbnail ${i + 1} of ${total}`}
          onClick={guarded(() => setViewerIndex(i))}
          className={cn(TILE_BUTTON_CLASS, "pointer-coarse:min-h-11")}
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
      {more > 0 && (
        <button
          type="button"
          aria-label="View gallery"
          onClick={guarded(openGallery)}
          className="flex aspect-[4/3] cursor-pointer items-center justify-center rounded-md border bg-muted text-sm font-medium text-muted-foreground outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 pointer-coarse:min-h-11"
        >
          +{more}
        </button>
      )}
      <ImageViewer
        images={viewerImages}
        initialIndex={viewerIndex ?? 0}
        open={viewerIndex != null}
        onOpenChange={(open) => {
          if (!open) setViewerIndex(null)
        }}
        label="Thumbnails"
      />
    </div>
  )
}

type Action = ReturnType<NonNullable<ReturnType<typeof useSharedItemActions>>["actionsFor"]>[number]

// The action of `key`, looking into submenus ("View Gallery…" sits in the thumbnail submenu).
function findAction(actions: Action[], key: string): (Action & { onSelect: () => void }) | undefined {
  for (const a of actions) {
    if ("items" in a) {
      const found = findAction(a.items, key)
      if (found) return found
    } else if (!("separator" in a) && a.key === key) return a
  }
  return undefined
}
