import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Dialog as DialogPrimitive } from "radix-ui"
import { ArrowDownNarrowWide, ArrowUpNarrowWide, CheckCheck, Heart, HeartOff, Info, Square, Trash2, XIcon } from "lucide-react"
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
import { Button } from "@/components/ui/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useIdSelection } from "@/hooks/useIdSelection"
import { armFocusReturn, focusFirst, focusRegionOf, restoreFocusAfterDialog } from "@/lib/focusReturn"
import {
  useApplyThumbnailFromGallery,
  useDeleteThumbnailGalleryImages,
  useSetThumbnailGalleryFavorite,
  useSetThumbnailGalleryFavorites,
  useThumbnailGallery,
} from "@/hooks/useThumbnailGallery"
import { ResponsiveGrid } from "@/components/responsive-grid"
import {
  applyGalleryView,
  defaultSortDirection,
  galleryIdRange,
  type GalleryFilter,
  type GallerySort,
  type GallerySortDirection,
} from "@/lib/thumbnailGalleryView"
import type { LibraryItem, ThumbnailGalleryImage } from "@/types/api"
import { ThumbnailGalleryTile } from "./ThumbnailGalleryTile"
import { ThumbnailGalleryViewerDialog } from "./ThumbnailGalleryViewerDialog"

const getImageKey = (img: ThumbnailGalleryImage) => img.id

interface ThumbnailGalleryDialogProps {
  item: LibraryItem
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function ThumbnailGalleryDialog({ item, open, onOpenChange }: ThumbnailGalleryDialogProps) {
  const { data, isLoading } = useThumbnailGallery(item.id, open)
  // The gallery image that is the item's current thumbnail: highlighted here and in the viewer. Not shown anywhere else.
  const currentGalleryId = item.thumbnailGalleryId ?? null
  const applyThumbnail = useApplyThumbnailFromGallery()
  const deleteImages = useDeleteThumbnailGalleryImages()
  const setFavorite = useSetThumbnailGalleryFavorite()
  const setFavorites = useSetThumbnailGalleryFavorites()
  const [sort, setSort] = useState<GallerySort>("frame-time-saved")
  const [direction, setDirection] = useState<GallerySortDirection>(defaultSortDirection["frame-time-saved"])
  const [filter, setFilter] = useState<GalleryFilter>("all")
  const [confirmDeleteIds, setConfirmDeleteIds] = useState<number[] | null>(null)
  const [viewerIndex, setViewerIndex] = useState<number | null>(null)
  // Manage mode swaps the per-tile hover buttons for selection circles and
  // reveals the bulk toolbar buttons. Selection is session-only and is
  // cleared whenever manage mode is left.
  const [manageMode, setManageMode] = useState(false)
  const selection = useIdSelection()
  const contentRef = useRef<HTMLDivElement>(null)
  // The control that opened the remove confirmation (a tile's or the viewer's Remove, the bulk Delete) and whether it
  // was confirmed: the confirm is controlled (no AlertDialogTrigger), so Radix has nowhere to return focus to.
  const deleteOriginRef = useRef<HTMLElement | null>(null)
  const deleteConfirmedRef = useRef(false)
  const anchorIdRef = useRef<number | null>(null)
  const manageModeRef = useRef(manageMode)
  useEffect(() => {
    manageModeRef.current = manageMode
  }, [manageMode])

  // LibraryItemActionsMenu keeps this component mounted while closed (only
  // the Radix content unmounts), so manage mode and the selection would
  // otherwise survive a close/reopen. Reset them on open rather than on
  // close so nothing visibly changes during the fade-out.
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setManageMode(false)
      selection.clear()
      setViewerIndex(null)
      setConfirmDeleteIds(null)
    }
  }

  const allImages = data?.images ?? []
  // The viewer indexes into the same displayed list as the grid, so its
  // next/prev follows whatever sort/filter is active.
  const images = useMemo(() => applyGalleryView(data?.images ?? [], sort, direction, filter), [data, sort, direction, filter])

  // Bulk actions only ever touch what's currently displayed — an image the
  // filter hid (or that was just deleted) is not part of the selection.
  const selectedImages = images.filter((img) => selection.isSelected(img.id))
  const allSelected = images.length > 0 && selectedImages.length === images.length
  const toFavorite = selectedImages.filter((img) => !img.isFavorite).map((img) => img.id)
  const toUnfavorite = selectedImages.filter((img) => img.isFavorite).map((img) => img.id)
  const bulkBusy = setFavorites.isPending || deleteImages.isPending

  const hint = manageMode
    ? "Manage mode — click images to select them, shift-click to select a range."
    : "Images saved for this item — click one for a closer look, set it as the thumbnail, or remove it."

  const changeManageMode = (on: boolean) => {
    setManageMode(on)
    selection.clear()
    anchorIdRef.current = null
  }

  const handleTileSelect = (e: { shiftKey: boolean }, id: number) => {
    if (e.shiftKey && anchorIdRef.current != null) {
      selection.selectAll([...selection.selected, ...galleryIdRange(images, anchorIdRef.current, id)])
    } else {
      selection.toggle(id)
    }
    anchorIdRef.current = id
  }

  // The tile callbacks are stable (so the memoized tiles only re-render when their own props change); the one that needs
  // the current list and selection reads the latest closure through a ref.
  const selectTileRef = useRef(handleTileSelect)
  useEffect(() => {
    selectTileRef.current = handleTileSelect
  })
  const onSelectTile = useCallback((e: { shiftKey: boolean }, id: number) => selectTileRef.current(e, id), [])
  const itemId = item.id
  const applyMutate = applyThumbnail.mutate
  const favoriteMutate = setFavorite.mutate
  const onApplyTile = useCallback((galleryId: number) => applyMutate({ id: itemId, galleryId }), [applyMutate, itemId])
  const onFavoriteTile = useCallback(
    (galleryId: number, isFavorite: boolean) => favoriteMutate({ id: itemId, galleryId, isFavorite }),
    [favoriteMutate, itemId],
  )
  const onRemoveTile = useCallback((galleryId: number) => setConfirmDeleteIds([galleryId]), [])
  const selectedIds = selection.selected
  const applyPending = applyThumbnail.isPending
  // Rebuilt when the selection, the mode or the apply state changes (the grid rebuilds its cells then); the memoized
  // tiles keep every tile whose own props stayed equal from re-rendering.
  const renderTile = useCallback(
    (img: ThumbnailGalleryImage, index: number) => (
      <ThumbnailGalleryTile
        image={img}
        index={index}
        manageMode={manageMode}
        selected={selectedIds.has(img.id)}
        current={img.id === currentGalleryId}
        applyDisabled={applyPending}
        onSelect={onSelectTile}
        onOpen={setViewerIndex}
        onApply={onApplyTile}
        onToggleFavorite={onFavoriteTile}
        onRemove={onRemoveTile}
      />
    ),
    [manageMode, selectedIds, currentGalleryId, applyPending, onSelectTile, onApplyTile, onFavoriteTile, onRemoveTile],
  )

  return (
    <>
      <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Content
            // The same focus-return wiring as the shared DialogContent (lib/focusReturn): this dialog takes the origin of
            // the menu item that opened it (so the image viewer opened from a tile never inherits it) and counts as a
            // dialog for a chain, so closing the viewer hands focus to its tile and closing this to the menu's trigger.
            ref={contentRef}
            data-slot="dialog-content"
            tabIndex={-1}
            className="fixed inset-x-0 top-(--titlebar-height) bottom-0 z-50 flex flex-col bg-background outline-none data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0"
            onOpenAutoFocus={(e) => {
              armFocusReturn()
              // Focus the dialog itself (not the menu's trigger behind it, nor its first control: the "About this
              // gallery" button would pop its tooltip, the Close button its ring), so the first Tab starts inside.
              e.preventDefault()
              contentRef.current?.focus({ preventScroll: true })
            }}
            onCloseAutoFocus={restoreFocusAfterDialog}
            // Without this, clicking inside the nested delete-confirm
            // AlertDialog (portaled outside this Content's DOM subtree)
            // reads as an outside click and closes this dialog too — same
            // nested-popup issue the shared DialogContent guards against
            // by default, which this raw fullscreen variant doesn't get
            // for free.
            onPointerDownOutside={(e) => e.preventDefault()}
            // Esc leaves manage mode first (dropping the selection) and only
            // closes the dialog from the normal view.
            // Read through a ref: Radix invokes this from a document-level
            // key listener that can hold the previous render's closure, in
            // which case manage mode would look off and Esc would close the
            // dialog outright.
            onEscapeKeyDown={(e) => {
              if (manageModeRef.current) {
                e.preventDefault()
                changeManageMode(false)
              }
            }}
          >
            <div className="flex shrink-0 items-center justify-between gap-4 border-b px-4 py-3">
              <div className="flex min-w-0 items-center gap-2">
                <DialogPrimitive.Title className="truncate text-lg font-semibold">
                  Thumbnail gallery — {item.title}
                </DialogPrimitive.Title>
                {/* The hint lives in a tooltip to keep the header one line
                    tall; the sr-only Description keeps it available to
                    screen readers (Radix expects one). */}
                <DialogPrimitive.Description className="sr-only">{hint}</DialogPrimitive.Description>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      aria-label="About this gallery"
                      className="shrink-0 rounded-full text-muted-foreground transition hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <Info className="h-4 w-4" />
                    </button>
                  </TooltipTrigger>
                  <TooltipContent className="max-w-xs">{hint}</TooltipContent>
                </Tooltip>
              </div>
              <DialogPrimitive.Close asChild>
                <Button variant="ghost" size="icon-sm">
                  <XIcon />
                  <span className="sr-only">Close</span>
                </Button>
              </DialogPrimitive.Close>
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-2 border-b px-4 py-2">
              <label className="flex cursor-pointer items-center gap-2 pr-2 text-sm font-medium">
                <Switch checked={manageMode} onCheckedChange={changeManageMode} />
                Manage
              </label>
              {manageMode && (
                <>
                  <Button
                    variant="outline"
                    disabled={images.length === 0}
                    onClick={() => {
                      if (allSelected) selection.clear()
                      else selection.selectAll(images.map((img) => img.id))
                    }}
                  >
                    {allSelected ? <Square /> : <CheckCheck />}
                    {allSelected ? "Deselect all" : "Select all"}
                  </Button>
                  <Button
                    variant="outline"
                    disabled={toFavorite.length === 0 || bulkBusy}
                    onClick={() => setFavorites.mutate({ id: item.id, galleryIds: toFavorite, isFavorite: true })}
                  >
                    <Heart />
                    Favorite
                  </Button>
                  <Button
                    variant="outline"
                    disabled={toUnfavorite.length === 0 || bulkBusy}
                    onClick={() => setFavorites.mutate({ id: item.id, galleryIds: toUnfavorite, isFavorite: false })}
                  >
                    <HeartOff />
                    Unfavorite
                  </Button>
                  <Button
                    variant="destructive"
                    disabled={selectedImages.length === 0 || bulkBusy}
                    onClick={() => setConfirmDeleteIds(selectedImages.map((img) => img.id))}
                  >
                    <Trash2 />
                    Delete
                  </Button>
                  <span className="text-sm text-muted-foreground">{selectedImages.length} selected</span>
                </>
              )}
              <div className="ml-auto flex items-center gap-2">
                <Select value={filter} onValueChange={(v) => setFilter(v as GalleryFilter)}>
                  <SelectTrigger className="w-44" aria-label="Filter gallery">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All images</SelectItem>
                    <SelectItem value="favorites">Favorites only</SelectItem>
                    <SelectItem value="with-time">With frame time</SelectItem>
                  </SelectContent>
                </Select>
                <Select
                  value={sort}
                  onValueChange={(v) => {
                    setSort(v as GallerySort)
                    setDirection(defaultSortDirection[v as GallerySort])
                  }}
                >
                  <SelectTrigger className="w-60" aria-label="Sort gallery">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="frame-time-saved">Frame time, then date saved</SelectItem>
                    <SelectItem value="saved">Date saved</SelectItem>
                    <SelectItem value="frame-time">Frame time</SelectItem>
                    <SelectItem value="favorites">Favorites</SelectItem>
                  </SelectContent>
                </Select>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="outline"
                      size="icon"
                      aria-label={direction === "asc" ? "Ascending" : "Descending"}
                      onClick={() => setDirection((d) => (d === "asc" ? "desc" : "asc"))}
                    >
                      {direction === "asc" ? <ArrowUpNarrowWide /> : <ArrowDownNarrowWide />}
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>{direction === "asc" ? "Ascending" : "Descending"} — click to reverse</TooltipContent>
                </Tooltip>
              </div>
            </div>

            {/* The wrapper keeps the dialog's 16px of outer spacing; ResponsiveGrid's region cancels its own padding
                and sits its scrollbar 8px inside the dialog's edge. */}
            <div className="flex min-h-0 flex-1 flex-col p-4">
              <ResponsiveGrid
                items={images}
                getKey={getImageKey}
                renderItem={renderTile}
                columns="gallery"
                resetKey={`${sort}:${direction}:${filter}`}
                loading={isLoading}
                skeletonCount={4}
                empty={
                  allImages.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                      No images saved yet — use "Save in Thumbnail Gallery" or the save icon on a frame in "Choose from Video…".
                    </p>
                  ) : images.length === 0 ? (
                    <p className="text-sm text-muted-foreground">No images match this filter.</p>
                  ) : undefined
                }
              />
            </div>
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>

      <ThumbnailGalleryViewerDialog
        images={images}
        initialIndex={viewerIndex ?? 0}
        currentId={currentGalleryId}
        open={viewerIndex != null}
        onOpenChange={(open) => !open && setViewerIndex(null)}
        isApplying={applyThumbnail.isPending}
        onSetAsThumbnail={(galleryId) => applyThumbnail.mutate({ id: item.id, galleryId })}
        onToggleFavorite={(galleryId, isFavorite) => setFavorite.mutate({ id: item.id, galleryId, isFavorite })}
        onDelete={(galleryId) => setConfirmDeleteIds([galleryId])}
      />

      <AlertDialog open={confirmDeleteIds != null} onOpenChange={(open) => !open && setConfirmDeleteIds(null)}>
        <AlertDialogContent
          onOpenAutoFocus={() => {
            const active = document.activeElement
            deleteOriginRef.current = active instanceof HTMLElement && active !== document.body ? active : null
          }}
          onCloseAutoFocus={(e) => {
            const origin = deleteOriginRef.current
            const confirmed = deleteConfirmedRef.current
            deleteOriginRef.current = null
            deleteConfirmedRef.current = false
            // Kept (Cancel / Esc): back to the control that opened it. Removed: its image is going away (and the
            // viewer's Remove button is about to show another image), so focus goes to the grid region the tile was
            // in, else to the layer the control was in (the viewer, or this dialog). Never <body>.
            const layer = origin?.closest<HTMLElement>("[data-slot=dialog-content]") ?? contentRef.current
            if (focusFirst(confirmed ? null : origin, focusRegionOf(origin), layer)) e.preventDefault()
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirmDeleteIds && confirmDeleteIds.length > 1
                ? `Remove ${confirmDeleteIds.length} images from the gallery?`
                : "Remove this image from the gallery?"}
            </AlertDialogTitle>
            <AlertDialogDescription>This can't be undone. It won't affect the item's current thumbnail.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                deleteConfirmedRef.current = true
                if (confirmDeleteIds != null) {
                  deleteImages.mutate({ id: item.id, galleryIds: confirmDeleteIds })
                  selection.clear()
                }
                setConfirmDeleteIds(null)
              }}
            >
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

