import { useCallback, type FocusEvent, type KeyboardEvent } from "react"
import { useSettings } from "@/hooks/useSettings"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { revealToggleProps } from "@/lib/revealToggle"
import { cn } from "@/lib/utils"

// Literal class strings — Tailwind's build-time scanner only picks up whole
// strings it can find verbatim, not ones built from a template.
const BLUR_CLASS: Record<string, string> = {
  weak: "blur-sm",
  default: "blur-md",
  strong: "blur-2xl",
}

interface BlurredThumbnailProps {
  src: string
  alt?: string
  className?: string
  blurred: boolean
  revealed: boolean
  onToggleReveal: () => void
  // Whether hovering un-blurs the image and clicking shows a pointer cursor.
  // Defaults to true; callers doing something else with clicks on a blurred
  // thumbnail (e.g. Library's multi-select, where a click toggles selection
  // instead of revealing) pass false so a hover can't leak the image either.
  interactive?: boolean
  // Grayscale until hovered (e.g. a ghost item's thumbnail). Blurred-and-
  // unrevealed rules win over it; see the className below.
  muted?: boolean
  // Opens the image (e.g. a fullscreen viewer) when there is nothing to blur: with `blurred` false (and `interactive`)
  // the image becomes a "View image" button (click, Enter, Space, zoom-in cursor). Never used while `blurred`, even
  // revealed: a click there keeps hiding the image again, so a private image is never opened by a stray click.
  onActivate?: () => void
}

// The image's own filter blurs anything painted on it, a focus outline included, so the keyboard focus ring is drawn on
// the image's parent instead (`[data-reveal-focus]` in globals.css), and only for keyboard focus.
function markFocusRing(e: FocusEvent<HTMLElement>, on: boolean) {
  const parent = e.currentTarget.parentElement
  if (!parent) return
  if (on && e.currentTarget.matches(":focus-visible")) parent.setAttribute("data-reveal-focus", "")
  else parent.removeAttribute("data-reveal-focus")
}

// The "View image" button an unblurred image becomes with `onActivate`: the <img> itself, like the reveal toggle, so
// its box and object-fit stay as they are. The name is generic on purpose (never the collection's or artist's name).
function activateProps(onActivate: () => void) {
  return {
    role: "button",
    tabIndex: 0,
    "aria-label": "View image",
    onClick: onActivate,
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
      if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return
      e.preventDefault()
      onActivate()
    },
  } as const
}

// Click-to-reveal: a blurred thumbnail can be temporarily un-blurred by
// clicking it, and clicking again re-blurs it. It is also a keyboard-operable
// toggle (role=button, Enter / Space, aria-pressed, "Reveal image" / "Hide
// image"): the <img> itself carries that, not a wrapping <button>, so its box,
// object-fit and blur transition stay exactly as they were. Reveal state is controlled by
// the parent so it can stay in sync with the item's display name, which
// reveals alongside the thumbnail on the same click. The underlying image is
// always fetched either way, this just controls what's visually shown.
export function BlurredThumbnail({
  src,
  alt = "",
  className,
  blurred,
  revealed,
  onToggleReveal,
  interactive = true,
  muted = false,
  onActivate,
}: BlurredThumbnailProps) {
  const { data: settings } = useSettings()
  const blurClass = BLUR_CLASS[settings?.privacyBlurStrength ?? "default"] ?? BLUR_CLASS.default
  const showBlur = blurred && !revealed
  const clickable = blurred && interactive
  const activatable = !blurred && interactive && onActivate != null
  // A focused <img> that unmounts (a new `src`: another collection or artist selected) fires no blur, so its ring mark
  // would stay on the parent around the next image. Stable, so it runs only on mount / unmount, never per render.
  const clearRingOnUnmount = useCallback((el: HTMLImageElement | null) => {
    const parent = el?.parentElement
    return () => parent?.removeAttribute("data-reveal-focus")
  }, [])

  // `key={src}`: a changed src mounts a NEW <img>, which starts in its final
  // (blurred) state. Reusing the element would animate the filter from the
  // previous, possibly revealed, picture (`none`) to blur over 150 ms, flashing
  // the new private image sharp (e.g. the Collections / Artists side panels
  // swapping subjects). Reveal/hide clicks keep the same src, so they still
  // animate.
  const img = (
    <img
      key={src}
      ref={clearRingOnUnmount}
      src={src}
      // role=button needs a name from alt on an <img> to be valid HTML; the aria-label below is the one announced.
      alt={clickable && !alt ? (revealed ? "Hide image" : "Reveal image") : activatable && !alt ? "View image" : alt}
      draggable={false}
      loading="lazy"
      decoding="async"
      className={cn(
        className,
        "select-none [-webkit-user-drag:none]",
        // Precedence: blurred-and-unrevealed rules win (hover un-greys only when
        // interactive, so a hover can't leak a blurred image); otherwise `muted`
        // applies grayscale that clears on hover.
        showBlur
          ? [blurClass, "grayscale transition-[filter] duration-150", interactive && "hover:grayscale-0"]
          : muted && "grayscale transition-[filter] duration-150 hover:grayscale-0",
        clickable && "cursor-pointer",
        activatable && "cursor-zoom-in",
      )}
      {...(clickable ? revealToggleProps(revealed, onToggleReveal, "image") : undefined)}
      {...(activatable ? activateProps(onActivate) : undefined)}
      // The ring goes on the parent for the view button too: the image sits in an overflow-hidden box (often with a
      // muted grayscale filter), where an outline of its own would be clipped or filtered.
      onFocus={clickable || activatable ? (e) => markFocusRing(e, true) : undefined}
      onBlur={clickable || activatable ? (e) => markFocusRing(e, false) : undefined}
    />
  )

  if (!clickable) return img

  return (
    <Tooltip>
      <TooltipTrigger asChild>{img}</TooltipTrigger>
      <TooltipContent>{revealed ? "Click to hide" : "Click to reveal"}</TooltipContent>
    </Tooltip>
  )
}
