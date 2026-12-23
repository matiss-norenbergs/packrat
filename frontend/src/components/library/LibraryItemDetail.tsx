import { useEffect, useRef } from "react"
import { Link } from "react-router-dom"
import { ArrowLeft, Minimize2 } from "lucide-react"
import { syncMediaOnReady } from "@/lib/mediaSeek"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { TooltipIconButton } from "@/components/ui/tooltip-icon-button"
import { HorizontalScroller } from "@/components/browse/HorizontalScroller"
import { libraryMediumThumbnailUrl, mediaFileUrl } from "@/lib/api"
import { useLibraryQuery } from "@/hooks/useLibrary"
import { usePlaybackProgress } from "@/hooks/usePlaybackProgress"
import { useBrowsePrefs } from "@/hooks/useBrowsePrefs"
import { useArtistNameMask } from "@/hooks/useArtistNameMask"
import { useTagNameMask } from "@/hooks/useTagNameMask"
import { sortLibraryItems } from "@/lib/libraryFilters"
import { useLibrarySort } from "@/hooks/useLibrarySort"
import { formatBytes, hashText, isAudioFilename } from "@/lib/utils"
import { FavoriteThumbnailsStrip } from "./FavoriteThumbnailsStrip"
import { LibraryCardChips } from "./LibraryCardChips"
import { LibraryItemActionsMenu } from "./LibraryItemActionsMenu"
import { LibraryItemStripTile } from "./LibraryItemStripTile"
import { useRevealAll } from "./RevealAllContext"
import { PlayerSkin } from "@/components/player/PlayerSkin"
import { usePersistedVolume } from "@/hooks/usePersistedVolume"
import { useWaveform } from "@/hooks/useWaveform"
import { useVideoQuality } from "@/hooks/useVideoQuality"
import type { LibraryItem } from "@/types/api"

// The full detail/player view for one library item — video/audio playback,
// private-item blur/reveal, metadata panel, a "Favorite thumbnails" strip
// (FavoriteThumbnailsStrip, hidden while locked) and a "more from this
// collection" sibling strip. Shared between /library/:id (inside the
// management chrome) and /browse/:id (inside the Browse chrome) — callers
// are expected to wrap this in their own RevealAllProvider. basePath is
// forwarded to the sibling strip tiles so navigating between siblings stays
// under whichever chrome this is currently rendered in. playerHeightClass
// sizes the player to reach the bottom of the viewport — it's caller-supplied
// because the two chromes eat different amounts of vertical space above the
// player (AppLayout's MobileNav vs. BrowseLayout's header), and only the
// caller knows which chrome it's rendering inside. resumeAt/resumePaused
// restore playback position and play/pause state (used when restoring from
// the Browse mini-player) — resumePaused, when set, overrides the autoplay
// setting so a paused-then-expanded item doesn't unexpectedly start playing.
// onMinimize, if provided, shows a floating "Minimize" icon button next to
// Back (top-left, over the player) — only BrowseItemPage passes it, since
// the mini-player is a Browse-only feature.
// ignorePrivacy, if true, treats this item and its siblings as unblurred —
// only BrowseItemPage passes it (the inverse of useBrowsePrefs().blurPrivate);
// LibraryItemPage never does, so Library's blur behavior is unaffected.
// showActions=false hides the actions/edit menu next to the title — only BrowseItemPage in the
// Android app's Browse-only mode passes it (the menu leads to editing and management actions).
export function LibraryItemDetail({
  item,
  backTo,
  fromKey,
  basePath = "/library",
  playerHeightClass,
  resumeAt,
  resumePaused,
  onMinimize,
  ignorePrivacy = false,
  showActions = true,
}: {
  item: LibraryItem
  backTo: string
  /** The history entry `backTo` was left from, when known: the back link asks the Library to restore its scroll. */
  fromKey?: string
  basePath?: string
  playerHeightClass: string
  resumeAt?: number
  resumePaused?: boolean
  onMinimize?: (currentTime: number, paused: boolean) => void
  ignorePrivacy?: boolean
  showActions?: boolean
}) {
  // libraryAutoplay, or the Android app's per-device override (see useBrowsePrefs).
  const { autoplay } = useBrowsePrefs()
  const maskTag = useTagNameMask()
  const maskArtist = useArtistNameMask()
  const { isRevealed, toggleItem, revealItems } = useRevealAll()
  const revealed = isRevealed(item.id)
  const effectiveBlurred = item.blurred && !ignorePrivacy
  const locked = effectiveBlurred && !revealed

  const autoPlay = resumePaused != null ? !resumePaused : autoplay
  // A media element exists only while unlocked, and PlayerSkin's key makes a new one per item: this
  // names the one currently on screen, so everything set up on it attaches again when it is replaced.
  const mediaKey = locked ? null : item.path
  const audioRef = usePersistedVolume<HTMLAudioElement>(mediaKey)
  const videoRef = usePersistedVolume<HTMLVideoElement>(mediaKey)
  const isImage = item.mediaType === "image"
  const isVideo = !isImage && !isAudioFilename(item.filename)
  const peaks = useWaveform(item, !locked && !isImage)
  const quality = useVideoQuality(videoRef, item, isVideo && !locked ? item.path : null)

  // resumeAt (mini-player hand-off) wins when present; otherwise fall back
  // to the persisted server-side position powering Continue Watching — only
  // meaningful for video, since playback position is never tracked for
  // music (see usePlaybackProgress below).
  const effectiveResumeAt = resumeAt ?? (isVideo && item.playbackPositionSeconds ? item.playbackPositionSeconds : undefined)

  // Where this item's last element had got to when it was torn down (hidden again). It beats
  // effectiveResumeAt, which can be older: the mini-player hand-off, or a position not yet refreshed
  // by the last progress save.
  const reachedRef = useRef<{ path: string; position: number } | null>(null)

  // Runs after commit, once the ref is populated — see syncMediaOnReady for
  // why this can't just be the JSX onLoadedMetadata prop.
  useEffect(() => {
    const el = isAudioFilename(item.filename) ? audioRef.current : videoRef.current
    if (!el) return
    const path = item.path
    const reached = reachedRef.current?.path === path ? reachedRef.current.position : undefined
    const stopSync = syncMediaOnReady(el, reached ?? effectiveResumeAt, autoPlay)
    return () => {
      stopSync()
      // Without metadata the resume seek hasn't happened, so its 0 isn't a position the user reached.
      if (el.readyState >= 1) reachedRef.current = { path, position: el.currentTime }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-attach only for a new element; resume position and autoPlay are read at that moment
  }, [mediaKey])

  // Video only, per Continue Watching's scope — music has no "continue
  // watching" concept, so audio items never report a position at all.
  usePlaybackProgress(videoRef, item.id, isVideo && !locked)

  const { key: sortKey, dir: sortDir } = useLibrarySort().sort
  // Only this item's own collection is fetched (not the whole library) — and
  // not at all for an uncategorized item, which has no siblings.
  const { data: collectionItems } = useLibraryQuery({ collectionId: item.collectionId ?? undefined }, item.collectionId != null)
  const siblings = sortLibraryItems(
    (collectionItems?.items ?? []).filter((i) => item.collectionId != null && i.collectionId === item.collectionId && i.id !== item.id),
    sortKey,
    sortDir,
  )

  // Revealing the main item also reveals the rest of the collection shown
  // below it — the whole strip was already visually "part of" this private
  // item, so making the viewer reveal each sibling separately felt redundant.
  const toggleReveal = () => {
    toggleItem(item.id)
    revealItems(siblings.map((s) => s.id))
  }

  // A prose-style summary line rather than the Edit dialog's label/value
  // grid — only the parts that actually have a value, joined into one
  // readable line. Season/episode gets its own line above it (see render)
  // rather than being folded in here.
  const episodeParts = []
  if (item.seasonNumber != null) episodeParts.push(`Season ${item.seasonNumber}`)
  if (item.sequenceNumber != null) episodeParts.push(`Episode ${item.sequenceNumber}`)

  const summaryParts = [
    `Added ${new Date(item.downloadedAt).toLocaleDateString()}`,
  ]
  if (item.fileSizeBytes != null) summaryParts.push(formatBytes(item.fileSizeBytes))
  if (item.year != null) summaryParts.push(String(item.year))

  return (
    <div>
      <div className={`relative -m-4 bg-black md:-m-6 ${playerHeightClass}`}>
        <div className="absolute left-2 top-2 z-10 flex gap-2 md:left-4 md:top-4">
          <TooltipIconButton label="Back" asChild variant="ghost" size="icon" className="bg-black/50 text-white hover:bg-black/70 pointer-coarse:size-11">
            <Link to={backTo} state={fromKey ? { restoreKey: fromKey } : undefined}>
              <ArrowLeft className="h-5 w-5" />
            </Link>
          </TooltipIconButton>
          {onMinimize && !locked && !isImage && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label="Minimize"
                  onClick={() => {
                    const el = (isAudioFilename(item.filename) ? audioRef : videoRef).current
                    onMinimize(el?.currentTime ?? 0, el?.paused ?? false)
                  }}
                  className="bg-black/50 text-white hover:bg-black/70 pointer-coarse:size-11"
                >
                  <Minimize2 className="h-5 w-5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Minimize</TooltipContent>
            </Tooltip>
          )}
        </div>
        {locked ? (
          <button
            type="button"
            onClick={toggleReveal}
            className="flex h-full w-full flex-col items-center justify-center gap-2 text-white"
          >
            <span className="text-sm font-medium">This item is private</span>
            <span className="text-xs text-white/70">Click to reveal and play</span>
          </button>
        ) : isImage ? (
          <img
            src={mediaFileUrl(item.path)}
            alt={item.title}
            className="h-full w-full object-contain"
          />
        ) : isAudioFilename(item.filename) ? (
          <PlayerSkin
            key={item.path}
            mediaRef={audioRef}
            kind="audio"
            variant="full"
            title={item.title}
            artist={item.artistName ? maskArtist(item.artistId, item.artistName, !locked) : (item.uploader ?? "Unknown artist")}
            coverUrl={item.thumbnail ? libraryMediumThumbnailUrl(item) : null}
            peaks={peaks}
            waveStyle="bars"
            className="h-full w-full"
          >
            <audio ref={audioRef}>
              <source src={mediaFileUrl(item.path)} />
            </audio>
          </PlayerSkin>
        ) : (
          <PlayerSkin key={item.path} mediaRef={videoRef} kind="video" variant="full" className="h-full w-full" peaks={peaks} waveStyle="wave" quality={quality}>
            {/* No src here: useVideoQuality picks the file and swaps it on this same element. */}
            <video ref={videoRef} className="h-full w-full object-contain" />
          </PlayerSkin>
        )}
      </div>

      <div className="space-y-6 pt-8 md:pt-10">
        <div className="space-y-4">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 flex-1 space-y-1">
              <h1 className="text-xl font-semibold">
                {item.sequenceNumber != null && `${item.sequenceNumber}. `}
                {locked ? hashText(item.title) : item.title}
              </h1>
              <p className="text-sm text-muted-foreground">{item.artistName ? maskArtist(item.artistId, item.artistName, !locked) : (item.uploader ?? "Uncategorized")}</p>
            </div>
            {showActions && <LibraryItemActionsMenu item={item} triggerClassName="pointer-coarse:size-11" />}
          </div>

          <div className="flex flex-wrap gap-1">
            <Badge variant="outline">{item.collectionName ?? "Uncategorized"}</Badge>
            {item.tags.map((tag) => (
              <Badge key={tag} variant="secondary">
                {maskTag(tag, !locked)}
              </Badge>
            ))}
          </div>

          <div className="space-y-2 rounded-lg bg-muted/40 p-3 text-sm text-muted-foreground">
            {episodeParts.length > 0 && <p className="font-medium text-foreground">{episodeParts.join(", ")}</p>}
            <p>{summaryParts.join(" · ")}</p>
            {/* On touch the padding keeps the chips' 44 px tap areas off the source link below. */}
            <LibraryCardChips item={item} className="pt-0 pointer-coarse:py-1" />
            {!locked && item.description && <p>{item.description}</p>}
            {!locked && item.originalUrl && (
              <a
                href={item.originalUrl}
                target="_blank"
                rel="noreferrer"
                className="block truncate underline underline-offset-2"
              >
                {item.originalUrl}
              </a>
            )}
          </div>
        </div>

        {/* The item's favorited gallery images; absent while locked or when there are none. */}
        <FavoriteThumbnailsStrip item={item} locked={locked} />

        {siblings.length > 0 && (
          <div className="space-y-2">
            <h2 className="text-sm font-medium text-muted-foreground">More from this collection</h2>
            <HorizontalScroller className="gap-3">
              {siblings.map((sibling) => (
                <LibraryItemStripTile
                  key={sibling.id}
                  item={sibling}
                  backTo={backTo}
                  fromKey={fromKey}
                  basePath={basePath}
                  ignorePrivacy={ignorePrivacy}
                />
              ))}
            </HorizontalScroller>
          </div>
        )}
      </div>
    </div>
  )
}
