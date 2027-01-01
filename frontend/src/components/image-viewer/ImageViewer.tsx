import { useCallback, useEffect, useRef, useState, type ComponentProps, type MouseEvent, type PointerEvent, type ReactNode } from "react"
import { Dialog as DialogPrimitive } from "radix-ui"
import { ChevronLeftIcon, ChevronRightIcon, ImageOffIcon, Loader2Icon, Maximize2Icon, Minimize2Icon, XIcon } from "lucide-react"
import { TooltipIconButton } from "@/components/ui/tooltip-icon-button"
import { armFocusReturn, focusFirst, focusRegionOf, restoreFocusAfterDialog } from "@/lib/focusReturn"
import { cn } from "@/lib/utils"
import { fitScale, isOnContainedPicture } from "./geometry"
import { swipeStep } from "./swipe"

export interface ViewerImage {
  /** Stable identity (a gallery row id, a path…): keys the <img> so a new image starts in its own loading state. */
  key: string | number
  /** The largest version of the image the caller has. The viewer only fits it to the screen; it never asks for another size. */
  src: string
  alt?: string
  /** Shown in the bottom bar next to the "n / N" counter. Must already be masked by the caller if it can contain a private name. */
  caption?: ReactNode
}

export interface ImageViewerProps {
  images: readonly ViewerImage[]
  /**
   * The image shown each time the viewer opens, clamped into range. Uncontrolled on purpose: callers only know where to
   * start, and the viewer owns moving and clamping (a shrinking list), so no caller re-implements it.
   */
  initialIndex?: number
  open: boolean
  onOpenChange: (open: boolean) => void
  /**
   * The dialog's accessible name (a visually hidden title). Never an unmasked private name: pass a generic text
   * ("Collection cover") or one masked the same way as the visible text.
   */
  label: string
  /** Optional controls for the current image, rendered in the bottom bar (e.g. a gallery's Set as thumbnail / Remove). */
  actions?: (current: ViewerImage, index: number) => ReactNode
  /**
   * Radix's outside-interaction hook (a pointer-down or focus outside the viewer; the viewer is fullscreen, so "outside"
   * means another layer). Call `preventDefault()` to keep the viewer open, e.g. when an action opens a confirm dialog
   * of the caller's: on touch Radix judges a tap only at its `click`, after that dialog has already closed, so the tap
   * on its Cancel / confirm button would otherwise count as outside the viewer and close it too.
   */
  onInteractOutside?: ComponentProps<typeof DialogPrimitive.Content>["onInteractOutside"]
  /**
   * Wrap around at the ends (default false: clamped, the arrow at an end hidden). With more than one image, Next on the
   * last image goes to the first and Previous on the first to the last, for the buttons, the arrow keys and a swipe;
   * both arrows stay visible. A list that shrinks under the viewer is still clamped, never wrapped.
   */
  loop?: boolean
}

type LoadState = "loading" | "loaded" | "error"

/**
 * "actual": the picture at its natural size in CSS pixels (as a browser shows an image on its own), shrunk to fit when
 * it is larger than the stage, never enlarged. "fit": it always fills the stage, so a small picture is enlarged.
 */
type DisplayMode = "actual" | "fit"

interface Size {
  width: number
  height: number
}

// Dark, semi-transparent circles on top of an arbitrary image, the same as the gallery viewer's chrome. 40 px with a
// mouse, 44 px under pointer-coarse (lib/touchTarget's rule: touch targets grow, mouse rendering does not change).
const CHROME_BUTTON =
  "size-10 rounded-full bg-black/50 text-white backdrop-blur-sm hover:bg-black/70 hover:text-white focus-visible:ring-white/70 pointer-coarse:size-11 dark:hover:bg-black/70 [&_svg:not([class*='size-'])]:size-5"

const clampIndex = (i: number, length: number) => Math.min(Math.max(0, i), Math.max(0, length - 1))

/** One step from `i` (taken as clamped first): wrapped around the ends with `loop` and 2+ images, otherwise clamped. */
const stepIndex = (i: number, delta: number, length: number, loop: boolean) => {
  const next = clampIndex(i, length) + delta
  return loop && length > 1 ? ((next % length) + length) % length : clampIndex(next, length)
}

/**
 * A fullscreen, display-only image viewer: actual size, shrunk to fit a larger picture, with a toggle to fit a smaller
 * one to the screen (no zoom), Escape or a click on the background closes, and with
 * more than one image Previous/Next buttons, the arrow keys and a horizontal swipe move between them (clamped by default,
 * wrapping around the ends with `loop`). It knows nothing about galleries, collections or artists: callers hand it `ViewerImage`s with the
 * largest `src` they have and decide what may be shown (a private image is passed only once it is revealed).
 *
 * Raw Radix Dialog (no boxed card, no overlay), the whole dynamic viewport, body scroll locked by Radix. The thumbnail
 * gallery's viewer (ThumbnailGalleryViewerDialog) is a thin wrapper around it that fills the `actions` slot.
 */
export function ImageViewer({ images, initialIndex = 0, open, onOpenChange, label, actions, onInteractOutside, loop = false }: ImageViewerProps) {
  const count = images.length
  const [rawIndex, setRawIndex] = useState(() => clampIndex(initialIndex, count))
  const [load, setLoad] = useState<{ key: ViewerImage["key"] | null; state: LoadState; natural?: Size }>({ key: null, state: "loading" })
  // Plain state on purpose (not a preference): each open starts at actual size, and the choice is kept only while the
  // viewer stays open, across images.
  const [mode, setMode] = useState<DisplayMode>("actual")
  // The stage element (a callback ref: it mounts a frame after `open` turns true, inside Radix's portal) and its size.
  const [stageEl, setStageEl] = useState<HTMLDivElement | null>(null)
  const [stageSize, setStageSize] = useState<Size | null>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const openerRef = useRef<HTMLElement | null>(null)
  // The opener's grid / table region, remembered at open: the fallback when the opener is gone (its tile was removed).
  const openerRegionRef = useRef<HTMLElement | null>(null)
  const swipeRef = useRef<{ id: number; x: number; y: number } | null>(null)
  const pointersRef = useRef(new Set<number>())
  const swipedAtRef = useRef(0)

  // Start at the requested image, at actual size, every time the viewer (re)opens (state adjusted during render, not in
  // an effect, so the first open frame already shows the right image). A list that changes while open is clamped below,
  // never reset.
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setRawIndex(clampIndex(initialIndex, count))
      setMode("actual")
    }
  }
  const index = clampIndex(rawIndex, count)
  const current = images[index]

  // The list can change under an open viewer (an image deleted, the subject switched): keep the index in range (during
  // render, so the shown image never points past the end) and close when nothing is left.
  if (count > 0 && rawIndex !== index) setRawIndex(index)
  useEffect(() => {
    if (open && count === 0) onOpenChange(false)
  }, [open, count, onOpenChange])

  // Warm the browser cache for the neighbours so Previous/Next shows them at once (the wrapped ones with `loop`).
  const prevSrc = count > 1 ? images[stepIndex(index, -1, count, loop)]?.src : undefined
  const nextSrc = count > 1 ? images[stepIndex(index, 1, count, loop)]?.src : undefined
  useEffect(() => {
    if (!open) return
    // A Set: with two looping images both neighbours are the same one.
    for (const src of new Set([prevSrc, nextSrc])) {
      if (!src) continue
      const img = new Image()
      img.decoding = "async"
      img.src = src
    }
  }, [open, prevSrc, nextSrc])

  // ←/→ move. Handled on the viewer itself (so a key pressed in a layer above it, a confirm dialog, does not move it),
  // and also when focus has fallen back to <body> while the viewer is open: when the focused action button gets disabled
  // or removed, the browser drops focus to the body, where the viewer's own handler never sees the key.
  const arrowKeyRef = useRef<(e: globalThis.KeyboardEvent) => void>(() => {})
  useEffect(() => {
    arrowKeyRef.current = (e) => {
      if (count < 2 || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return
      const t = e.target
      if (t instanceof Element && t.closest("input, textarea, select, [contenteditable=true], [role=slider]")) return
      e.preventDefault()
      const delta = e.key === "ArrowLeft" ? -1 : 1
      setRawIndex((i) => stepIndex(i, delta, count, loop))
    }
  })
  useEffect(() => {
    if (!open) return
    const onDocumentKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.target === document.body || e.target === document.documentElement) arrowKeyRef.current(e)
    }
    document.addEventListener("keydown", onDocumentKeyDown)
    return () => document.removeEventListener("keydown", onDocumentKeyDown)
  }, [open])

  // The stage's size decides whether the size toggle is offered; it follows window resizes and rotation.
  useEffect(() => {
    if (!stageEl || typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver((entries) => {
      const rect = entries.at(-1)?.contentRect
      if (rect) setStageSize((prev) => (prev?.width === rect.width && prev.height === rect.height ? prev : { width: rect.width, height: rect.height }))
    })
    observer.observe(stageEl)
    return () => observer.disconnect()
  }, [stageEl])

  // When the size toggle disappears while it has focus (the next image is large, or still loading), hand focus to the
  // viewer itself rather than letting it fall to <body>. Stable, so it runs only when the button really unmounts.
  const sizeToggleRef = useCallback((node: HTMLButtonElement | null) => {
    if (!node) return
    return () => {
      if (document.activeElement === node) contentRef.current?.focus({ preventScroll: true })
    }
  }, [])

  if (!current) return null

  // Each image starts in its own loading state; coming back to one that failed tries it again.
  if (load.key !== current.key) setLoad({ key: current.key, state: "loading" })
  const state: LoadState = load.key === current.key ? load.state : "loading"
  const multiple = count > 1
  const go = (delta: number) => setRawIndex((i) => stepIndex(i, delta, count, loop))

  // Swipe: one finger (or pen) moving clearly sideways. `touch-action: pan-y pinch-zoom` on the stage leaves vertical
  // panning and pinch zoom to the browser; a second pointer cancels the gesture so a pinch never turns into a swipe.
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "mouse") return
    pointersRef.current.add(e.pointerId)
    swipeRef.current = pointersRef.current.size === 1 ? { id: e.pointerId, x: e.clientX, y: e.clientY } : null
  }
  const onPointerEnd = (e: PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    pointersRef.current.delete(e.pointerId)
    const start = swipeRef.current
    if (!start || start.id !== e.pointerId) return
    swipeRef.current = null
    if (cancelled || !multiple) return
    const step = swipeStep(e.clientX - start.x, e.clientY - start.y)
    if (step !== 0) {
      swipedAtRef.current = Date.now()
      go(step)
    }
  }

  // The size toggle is offered only when it changes something: the picture fits inside the stage, so "fit" would
  // enlarge it. A picture as large as the stage or larger is shrunk to fit in both modes, and there is no button.
  const scale = state === "loaded" && load.natural && stageSize ? fitScale(stageSize, load.natural) : null
  const canToggleSize = scale != null && scale > 1

  // A click on the background closes, like clicking off a lightbox: the stage itself, or, in "fit" mode, the letterbox
  // bars of the image (it fills the stage with object-contain). In "actual" mode the image's box is the drawn picture,
  // so a click on it never closes. A click on the picture does not close. A swipe that ends over the background can be
  // followed by a click; that one must not close.
  const onStageClick = (e: MouseEvent<HTMLDivElement>) => {
    const t = e.target
    if (t instanceof HTMLImageElement) {
      if (mode === "actual") return
      const r = t.getBoundingClientRect()
      const natural = { width: t.naturalWidth, height: t.naturalHeight }
      if (isOnContainedPicture(r, natural, e.clientX - r.left, e.clientY - r.top)) return
    } else if (t !== e.currentTarget) return
    if (Date.now() - swipedAtRef.current < 400) return
    onOpenChange(false)
  }

  const showBar = multiple || current.caption != null || actions != null

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Content
          ref={contentRef}
          // Counts as a dialog for lib/focusReturn (a chain opened from another dialog keeps its focus origin).
          data-slot="dialog-content"
          data-testid="image-viewer"
          className="fixed inset-x-0 top-(--titlebar-height) bottom-0 z-50 flex h-app w-full flex-col bg-black text-white outline-none data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0 motion-reduce:animate-none"
          onKeyDown={(e) => arrowKeyRef.current(e.nativeEvent)}
          onInteractOutside={onInteractOutside}
          onOpenAutoFocus={(e) => {
            // Focus the viewer itself rather than its first button, so the Close tooltip doesn't pop up on open.
            openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
            openerRegionRef.current = focusRegionOf(openerRef.current)
            armFocusReturn()
            e.preventDefault()
            contentRef.current?.focus({ preventScroll: true })
          }}
          onCloseAutoFocus={(e) => {
            restoreFocusAfterDialog(e)
            if (e.defaultPrevented) return
            // No Radix Trigger here (the callers open it from state), so the viewer hands focus back itself, as the
            // controlled AlertDialogs do: to the control that opened it, or, when that is gone (its button hid because
            // the image got blurred again, or its gallery tile was removed), to the grid / table region it was in, then
            // to the page's main region. Never <body>.
            e.preventDefault()
            const opener = openerRef.current
            const region = openerRegionRef.current
            openerRef.current = null
            openerRegionRef.current = null
            if (opener?.isConnected) opener.focus({ preventScroll: true })
            else if (focusFirst(region)) return
            else {
              const main = document.querySelector<HTMLElement>("main")
              if (main && !main.hasAttribute("tabindex")) main.setAttribute("tabindex", "-1")
              main?.focus({ preventScroll: true })
            }
          }}
          tabIndex={-1}
        >
          <DialogPrimitive.Title className="sr-only">{label}</DialogPrimitive.Title>
          <DialogPrimitive.Description className="sr-only">
            {multiple
              ? "Image viewer. Use the arrow keys, the on-screen arrows or a swipe to switch images; Escape closes it."
              : "Image viewer. Escape closes it."}
          </DialogPrimitive.Description>

          <div
            className="relative min-h-0 flex-1 touch-pan-y touch-pinch-zoom select-none"
            data-testid="image-viewer-stage"
            ref={setStageEl}
            onClick={onStageClick}
            onPointerDown={onPointerDown}
            onPointerUp={(e) => onPointerEnd(e, false)}
            onPointerCancel={(e) => onPointerEnd(e, true)}
          >
            {state !== "error" && (
              <img
                key={current.key}
                src={current.src}
                alt={current.alt ?? ""}
                draggable={false}
                decoding="async"
                onLoad={(e) =>
                  setLoad({
                    key: current.key,
                    state: "loaded",
                    natural: { width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight },
                  })
                }
                onError={() => setLoad({ key: current.key, state: "error" })}
                data-mode={mode}
                className={cn(
                  "object-contain transition-opacity duration-150 motion-reduce:transition-none [-webkit-user-drag:none]",
                  mode === "fit"
                    ? // Fills the stage (8 px inset) and object-contain fits the picture to the screen, enlarging a small one.
                      "absolute top-2 left-2 h-[calc(100%-1rem)] w-[calc(100%-1rem)]"
                    : // Natural size, centred (an absolutely positioned image with auto width/height and auto margins),
                      // capped to the same 8 px inset; the max sizes keep the aspect ratio, so the box is the picture.
                      "absolute inset-2 m-auto h-auto max-h-[calc(100%-1rem)] w-auto max-w-[calc(100%-1rem)]",
                  state === "loaded" ? "opacity-100" : "opacity-0",
                )}
              />
            )}
            {state === "loading" && (
              <div role="status" className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <Loader2Icon className="size-8 animate-spin text-white/70 motion-reduce:animate-none" aria-hidden />
                <span className="sr-only">Loading image</span>
              </div>
            )}
            {state === "error" && (
              <div
                role="alert"
                className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 text-sm text-white/80"
              >
                <ImageOffIcon className="size-10 text-white/60" aria-hidden />
                This image can't be loaded
              </div>
            )}
          </div>

          {canToggleSize && (
            // Left of Close with a 12 px gap (Close: right-4 and 40 px, 44 px on touch), before it in Tab order too.
            // The label names the action, so no aria-pressed.
            <TooltipIconButton
              ref={sizeToggleRef}
              label={mode === "actual" ? "Fit to screen" : "Actual size"}
              variant="ghost"
              size="icon"
              className={cn(CHROME_BUTTON, "absolute top-4 right-17 z-10 pointer-coarse:right-18")}
              onClick={() => setMode((m) => (m === "actual" ? "fit" : "actual"))}
            >
              {mode === "actual" ? <Maximize2Icon /> : <Minimize2Icon />}
            </TooltipIconButton>
          )}

          <TooltipIconButton
            label="Close"
            variant="ghost"
            size="icon"
            className={cn(CHROME_BUTTON, "absolute top-4 right-4 z-10")}
            onClick={() => onOpenChange(false)}
          >
            <XIcon />
          </TooltipIconButton>

          {multiple && (loop || index > 0) && (
            <TooltipIconButton
              label="Previous image"
              variant="ghost"
              size="icon"
              className={cn(CHROME_BUTTON, "absolute inset-y-0 left-4 z-10 my-auto")}
              onClick={() => go(-1)}
            >
              <ChevronLeftIcon className="size-6" />
            </TooltipIconButton>
          )}
          {multiple && (loop || index < count - 1) && (
            <TooltipIconButton
              label="Next image"
              variant="ghost"
              size="icon"
              className={cn(CHROME_BUTTON, "absolute inset-y-0 right-4 z-10 my-auto")}
              onClick={() => go(1)}
            >
              <ChevronRightIcon className="size-6" />
            </TooltipIconButton>
          )}

          {showBar && (
            // Wraps: on a narrow screen the actions take their own row instead of truncating the caption.
            <div className="flex min-h-12 shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 bg-black/60 px-4 py-2 backdrop-blur-sm">
              <div className="flex min-w-0 items-center gap-3 text-xs text-white/80">
                {multiple && (
                  <span className="shrink-0 tabular-nums" data-testid="image-viewer-counter">
                    {index + 1} / {count}
                  </span>
                )}
                {current.caption != null && <span className="min-w-0 truncate">{current.caption}</span>}
              </div>
              {actions && <div className="ml-auto flex shrink-0 items-center gap-2">{actions(current, index)}</div>}
            </div>
          )}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}
