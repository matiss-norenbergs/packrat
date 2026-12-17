import { memo, useState, type ImgHTMLAttributes, type KeyboardEvent, type MouseEvent } from "react"
import { CheckCircle2, Heart, Pin, Sparkles, Trash2 } from "lucide-react"
import { Checkbox } from "@/components/ui/checkbox"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { ThumbnailDimensionsValue } from "@/components/ThumbnailDimensionsValue"
import { type ResizeWidth, imageUrl, resizedImageSrcSet } from "@/lib/api"
import { cn, formatDuration, formatPreciseTime } from "@/lib/utils"
import { TOUCH_HIT_CENTERED, touchRevealedHitArea } from "@/lib/touchTarget"
import { enhancedModeLabel, enhancedModeWord } from "@/lib/thumbnailGalleryView"
import { useHoverPopover } from "@/lib/useHoverPopover"
import type { ThumbnailGalleryImage } from "@/types/api"

interface ThumbnailGalleryTileProps {
  image: ThumbnailGalleryImage
  /** The tile's position in the displayed (sorted + filtered) list; the viewer opens at it. */
  index: number
  manageMode: boolean
  selected: boolean
  /** This image is the item's current thumbnail (library item's thumbnailGalleryId): ringed and labeled. */
  current: boolean
  /** Disables "Set as thumbnail" while an apply is in flight. */
  applyDisabled: boolean
  // All callbacks must be stable (the dialog passes refs-backed ones), or memo() does nothing and every tile
  // re-renders on each selection change.
  onSelect: (e: { shiftKey: boolean }, id: number) => void
  onOpen: (index: number) => void
  onApply: (id: number) => void
  onToggleFavorite: (id: number, isFavorite: boolean) => void
  onRemove: (id: number) => void
}

// One gallery tile: the image with its hover buttons (or, in manage mode, the selection circle) and the caption row.
// Memoized: with the grid's cells rebuilt on every selection change, only tiles whose own props changed re-render.
export const ThumbnailGalleryTile = memo(function ThumbnailGalleryTile({
  image: img,
  index,
  manageMode,
  selected,
  current,
  applyDisabled,
  onSelect,
  onOpen,
  onApply,
  onToggleFavorite,
  onRemove,
}: ThumbnailGalleryTileProps) {
  return (
    <div className="space-y-1.5">
      <div
        className={cn(
          "@container group relative overflow-hidden rounded-md border",
          manageMode && "cursor-pointer select-none",
          manageMode && selected && "ring-2 ring-primary",
          // --ring is the primary-derived token the contrast test validates at 3:1 (primary itself can fall under it in dark).
          // Both are ring colors on one element (the last wins), so a tile that is selected AND current keeps the selection
          // ring and shows the current marker as a second, outer outline with a gap.
          current && (manageMode && selected ? "outline-2 outline-offset-2 outline-ring" : "ring-2 ring-ring"),
        )}
        // In manage mode the whole tile is the selection
        // target (so shift-click ranges work from anywhere
        // on it) and nothing opens the viewer.
        {...(manageMode && {
          role: "checkbox",
          "aria-checked": selected,
          tabIndex: 0,
          onClick: (e: MouseEvent) => onSelect(e, img.id),
          onKeyDown: (e: KeyboardEvent) => {
            if (e.key === " " || e.key === "Enter") {
              e.preventDefault()
              onSelect(e, img.id)
            }
          },
        })}
      >
        <GalleryTileImage
          path={img.imagePath}
          alt="Saved thumbnail"
          // Off-screen tiles aren't fetched until scrolled
          // near; aspect-video reserves each tile's space
          // so the grid doesn't shift as images arrive.
          loading="lazy"
          decoding="async"
          title={manageMode ? undefined : "Click to view"}
          draggable={!manageMode}
          // Outside manage mode the image is the tile's "view" button (like BlurredThumbnail's onActivate): the <img>
          // itself, so its box, object-fit and lazy loading stay as they are. The name is index-based, never the item's
          // title (which can be private). The focus outline is drawn inside the image (negative offset): the tile's
          // overflow-hidden would clip one drawn outside, and an inset box-shadow would sit under the picture.
          {...(!manageMode && {
            role: "button",
            tabIndex: 0,
            "aria-label": `View thumbnail ${index + 1}${current ? " (current thumbnail)" : ""}`,
            // A tap (or Safari's click) doesn't focus an <img>: focus it first, so the viewer hands focus back to this tile.
            onClick: (e: MouseEvent<HTMLImageElement>) => {
              e.currentTarget.focus({ preventScroll: true })
              onOpen(index)
            },
            onKeyDown: (e: KeyboardEvent<HTMLImageElement>) => {
              if (e.key !== "Enter" && e.key !== " ") return
              e.preventDefault() // Space would scroll the dialog
              onOpen(index)
            },
          })}
          className={cn(
            "aspect-video w-full object-cover",
            !manageMode && "cursor-zoom-in focus-visible:outline-3 focus-visible:-outline-offset-3 focus-visible:outline-ring/80",
          )}
        />
        {current && (
          // Always visible (never hover-only). Outside manage mode the image's own label already says it, so the chip is
          // hidden from assistive tech there; in manage mode the tile is a checkbox whose name is its content.
          <span
            aria-hidden={!manageMode}
            className="pointer-events-none absolute bottom-1.5 left-1.5 flex items-center gap-1 rounded-full bg-primary px-2 py-0.5 text-[11px] font-medium leading-4 text-primary-foreground shadow-sm"
          >
            <Pin className="size-3" aria-hidden />
            {/* On a tile narrower than the full chip plus the favorite button (about 165px: 6 columns just past lg,
                4 just past sm, 2 on a 360px phone) the label shortens to "Current" so the chip never runs under the heart. */}
            <span className="@max-[10.75rem]:sr-only">Current thumbnail</span>
            <span aria-hidden className="hidden @max-[10.75rem]:inline">
              Current
            </span>
          </span>
        )}
        {manageMode ? (
          <>
            <Checkbox
              checked={selected}
              tabIndex={-1}
              aria-hidden
              // Same duotone ring as LibraryCard's checkbox so
              // it reads on any frame. Display-only: the tile
              // handles the click.
              className="pointer-events-none absolute top-2 left-2 z-10 size-5 rounded-full border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,0.65)]"
            />
            {img.isFavorite && (
              <Heart className="absolute bottom-1.5 right-1.5 h-4 w-4 fill-current text-white drop-shadow-[0_0_2px_rgba(0,0,0,0.9)]" />
            )}
          </>
        ) : (
          <>
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  aria-label="Set as thumbnail"
                  disabled={applyDisabled}
                  onClick={() => onApply(img.id)}
                  className={cn("absolute left-1.5 top-1.5 rounded-full bg-black/70 p-1.5 text-white opacity-0 transition hover:bg-black/90 group-hover:opacity-100 focus-visible:opacity-100 disabled:opacity-50", touchRevealedHitArea(26))}
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                </button>
              </TooltipTrigger>
              <TooltipContent>Set as thumbnail</TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  aria-label={img.isFavorite ? "Remove from favorites" : "Add to favorites"}
                  onClick={() => onToggleFavorite(img.id, !img.isFavorite)}
                  className={cn(
                    "absolute bottom-1.5 right-1.5 rounded-full bg-black/70 p-1.5 text-white transition hover:bg-black/90",
                    !img.isFavorite && "opacity-0 group-hover:opacity-100 focus-visible:opacity-100",
                    touchRevealedHitArea(26),
                  )}
                >
                  <Heart className={cn("h-3.5 w-3.5", img.isFavorite && "fill-current")} />
                </button>
              </TooltipTrigger>
              <TooltipContent>{img.isFavorite ? "Remove from favorites" : "Add to favorites"}</TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  aria-label="Remove from gallery"
                  onClick={() => onRemove(img.id)}
                  className={cn("absolute right-1.5 top-1.5 rounded-full bg-black/70 p-1.5 text-white opacity-0 transition hover:bg-black/90 group-hover:opacity-100 focus-visible:opacity-100", touchRevealedHitArea(26))}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </TooltipTrigger>
              <TooltipContent>Remove from gallery</TooltipContent>
            </Tooltip>
          </>
        )}
      </div>
      {/* Its own container (the image box's is not an ancestor of this row): the enhanced word collapses to the icon on a
          tile too narrow for size + word + frame time (see EnhancedMark). */}
      <div className="@container">
        <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
          <span className="flex min-w-0 items-center gap-1">
            <ThumbnailDimensionsValue width={img.width} height={img.height} className="text-xs text-muted-foreground" />
            {img.enhancedMode && <EnhancedMark mode={img.enhancedMode} />}
          </span>
          {img.timestampSeconds != null && (
            <span className="shrink-0" title={`Frame at ${formatPreciseTime(img.timestampSeconds)}`}>
              {formatDuration(img.timestampSeconds)}
            </span>
          )}
        </div>
      </div>
    </div>
  )
})

// "· ✦ Sharpened" after the size: a copy of an AI-enhanced thumbnail. On a tile narrower than size + word + frame time
// (about 200px: 6 columns just past lg, 4 just past sm, 2 on a 360px phone) the word is replaced by an icon-only button
// that names the fact (aria-label) and opens it as a popover on tap, hover and Enter/Space, as the library card's
// InfoChip does. Only one of the two is displayed at a time (display:none also keeps the hidden one out of the tab order).
function EnhancedMark({ mode }: { mode: NonNullable<ThumbnailGalleryImage["enhancedMode"]> }) {
  const { open, onOpenChange, hoverProps } = useHoverPopover()
  const label = enhancedModeLabel(mode)
  return (
    <>
      <span data-testid="enhanced-word" className="flex items-center gap-1 whitespace-nowrap @max-[12.5rem]:hidden">
        <span aria-hidden>·</span>
        <Sparkles className="size-3" aria-hidden />
        {enhancedModeWord(mode)}
      </span>
      <Popover open={open} onOpenChange={onOpenChange}>
        <PopoverTrigger asChild>
          <button
            type="button"
            data-testid="enhanced-icon"
            aria-label={label}
            onBlur={() => onOpenChange(false)}
            className={cn(
              "hidden items-center gap-1 rounded-sm @max-[12.5rem]:flex focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
              TOUCH_HIT_CENTERED,
            )}
            {...hoverProps}
          >
            <span aria-hidden>·</span>
            <Sparkles className="size-3" aria-hidden />
          </button>
        </PopoverTrigger>
        <PopoverContent
          aria-label={label}
          side="top"
          className="w-auto px-2.5 py-1.5 text-xs"
          // Focus stays on the button: the popover holds only text.
          onOpenAutoFocus={(e) => e.preventDefault()}
          onCloseAutoFocus={(e) => e.preventDefault()}
          {...hoverProps}
        >
          {label}
        </PopoverContent>
      </Popover>
    </>
  )
}

// Candidate widths for a grid tile's srcset (the whitelisted widths that
// cover a tile at 1x and 2x pixel density).
const TILE_WIDTHS: readonly ResizeWidth[] = [320, 480, 720]

// A tile's rendered width at each `gallery` breakpoint (2 / 4 / 6 columns below sm (640px) / below lg (1024px) / from
// lg up, 12px gaps). The dialog's content is the viewport minus 16px of padding on each side, and ResponsiveGrid's
// region reserves a stable scrollbar gutter, so a tile is
// (100vw - 32px - gutter - (cols-1)*12px) / cols wide. The gutter is taken as a 15px classic scrollbar (overlay
// scrollbars make a tile up to 15px/cols wider than this, which only ever asks for a slightly smaller candidate).
// 6 cols: 100vw - 32 - 15 - 60 = 100vw - 107; 4 cols: - 36 = 100vw - 83; 2 cols: - 12 = 100vw - 59.
const TILE_SIZES =
  "(min-width: 1024px) calc((100vw - 107px) / 6), (min-width: 640px) calc((100vw - 83px) / 4), calc((100vw - 59px) / 2)"

// A grid tile served as a resized WebP via srcset, with the original file as
// the `src` fallback. If the resized request errors the srcset is dropped so
// the browser loads the original and a tile never goes blank. The full-size
// viewer deliberately keeps using the original file.
function GalleryTileImage({ path, ...props }: { path: string } & Omit<ImgHTMLAttributes<HTMLImageElement>, "src" | "srcSet" | "sizes">) {
  const [resizeFailed, setResizeFailed] = useState(false)
  return (
    <img
      {...props}
      src={imageUrl(path)}
      srcSet={resizeFailed ? undefined : resizedImageSrcSet({ root: "images", path, widths: TILE_WIDTHS })}
      sizes={resizeFailed ? undefined : TILE_SIZES}
      onError={() => setResizeFailed(true)}
    />
  )
}
