import { useCallback, useEffect, useRef } from "react"
import { PlayerSkin } from "@/components/player/PlayerSkin"
import { libraryMediumThumbnailUrl, mediaFileUrl } from "@/lib/api"
import { usePersistedVolume } from "@/hooks/usePersistedVolume"
import { useWaveform } from "@/hooks/useWaveform"
import { useTierSource } from "@/hooks/useVideoQuality"
import { resolveTier } from "@/lib/tiers"
import { isAudioFilename } from "@/lib/utils"
import { CompareQualityChip } from "./CompareQualityChip"
import { useRevealAll } from "./RevealAllContext"
import type { LibraryItem } from "@/types/api"

interface ComparePlayerCellProps {
  item: LibraryItem
  // Hands the mounted <video>/<audio> element up to the parent grid so the
  // global play-all/pause-all/master-volume controls can reach it directly
  // — called with null on unmount (item removed from the set, or this cell
  // is locked/private) so the parent's ref map never holds a stale element.
  registerMedia: (el: HTMLMediaElement | null) => void
  // Whether to buffer aggressively (preload="auto") ahead of any play
  // action, vs. the browser's own default (preload="metadata") — a
  // user-facing toggle in ComparePlayPage's bottom bar, since it trades
  // more up-front network/decode work for less chance of a mid-playback
  // stall.
  preload: boolean
  // Reports whether this item has buffered enough to play through without
  // stalling (canplaythrough), so "Play all" can optionally wait for every
  // cell before starting anything. A locked/private item has nothing to
  // buffer yet, so it reports ready immediately rather than blocking the
  // other cells until someone reveals it.
  onReadyChange: (ready: boolean) => void
  // The resolution this cell should play (its own choice, else the page's), null = the original. A video without it
  // plays the next lower one it has, else the original.
  preferredQuality: number | null
  onQualityChange: (height: number | null) => void
}

// One cell in the compare-play grid: the player skin (compact variant, one overlay row: play, seek, time,
// volume) around the item's own <video>/<audio>, so each cell keeps independent controls. The cell uses
// shortcuts="focus": its keys act only while the cell has focus (the page's global scope handles the rest), and
// the cell shows a highlight ring while it contains focus, mouse click included, so it is visible which scope
// Space will act on. No speed pill here (the global bar's speed menu sets every cell), but the cell can go fullscreen
// on its own (compactFullscreen: a button at the right end of its bar, double-click, F while focused); the other
// cells keep playing, audio included. A locked (private, not revealed) cell mounts no skin, so it offers none of
// that until it is revealed, and the double-click whose first click reveals it is swallowed. Fills its grid cell
// completely (h-full w-full, no aspect-ratio box) so the parent grid decides each item's size; the title is an
// overlay inside the video, not its own row.
export function ComparePlayerCell({ item, registerMedia, preload, onReadyChange, preferredQuality, onQualityChange }: ComparePlayerCellProps) {
  const { isRevealed, toggleItem } = useRevealAll()
  const revealed = isRevealed(item.id)
  const locked = item.blurred && !revealed
  // The element mounts when a locked cell is revealed, so the persisted volume re-attaches then.
  // The refs are owned here (the callback refs below assign them) and handed to the volume hook.
  const audioRef = useRef<HTMLAudioElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  usePersistedVolume<HTMLAudioElement>(locked, audioRef)
  usePersistedVolume<HTMLVideoElement>(locked, videoRef)
  const isVideo = !isAudioFilename(item.filename)
  const peaks = useWaveform(item, !locked)
  const height = resolveTier(preferredQuality, item.tiers)
  // Owns the video's src (an audio or locked cell has no video element, so it does nothing there).
  useTierSource(videoRef, item, height, locked ? null : item.path)
  const { tiers } = item

  // Locked cells have no mounted media element to report canplaythrough —
  // count them as ready immediately so they don't block "wait for ready"
  // for the rest of the set; a freshly-revealed cell flips back to
  // not-ready until its own element buffers up.
  useEffect(() => {
    onReadyChange(locked)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- onReadyChange is the parent's un-memoized callback; report only when locked flips
  }, [locked])

  // Stable callbacks: a new ref function each render would unregister and re-register the element every time.
  const setVideoRef = useCallback(
    (el: HTMLVideoElement | null) => {
      videoRef.current = el
      registerMedia(el)
    },
    [videoRef, registerMedia],
  )
  const setAudioRef = useCallback(
    (el: HTMLAudioElement | null) => {
      audioRef.current = el
      registerMedia(el)
    },
    [audioRef, registerMedia],
  )

  // The first click of a double-click on the locked overlay reveals the cell and mounts the skin under the pointer;
  // the second click and the dblclick would then land on the new skin (play after the click delay, fullscreen).
  // Swallow the rest of that click sequence so a double-click on a private cell only reveals it.
  const revealClick = useRef(false)
  const swallowRevealSequence = (e: { detail: number; stopPropagation: () => void }) => {
    if (!revealClick.current) return
    if (e.detail <= 1) {
      revealClick.current = false
      return
    }
    e.stopPropagation()
  }

  const preloadAttr = preload ? "auto" : "metadata"
  const artist = item.artistName ?? item.uploader ?? undefined

  return (
    <div
      data-slot="compare-cell"
      className={`group/cell relative h-full w-full overflow-hidden border border-white/10 ${!locked && !isVideo ? "bg-background" : "bg-black"}`}
      onClickCapture={swallowRevealSequence}
      onDoubleClickCapture={(e) => {
        swallowRevealSequence(e)
        revealClick.current = false
      }}
    >
      {locked ? (
        <>
          <p className="pointer-events-none absolute top-0 left-0 z-10 max-w-full truncate bg-gradient-to-b from-black/80 to-transparent px-2 py-1 text-xs font-medium text-white">
            Private item
          </p>
          <button
            type="button"
            onClick={(e) => {
              revealClick.current = e.detail >= 1 // a mouse click (detail 0 = keyboard): its double-click is swallowed
              toggleItem(item.id)
            }}
            className="flex h-full w-full flex-col items-center justify-center gap-1 text-white"
          >
            <span className="text-xs font-medium">This item is private</span>
            <span className="text-[11px] text-white/70">Click to reveal and play</span>
          </button>
        </>
      ) : isVideo ? (
        <PlayerSkin
          key={item.path}
          mediaRef={videoRef}
          kind="video"
          variant="compact"
          compactFullscreen
          shortcuts="focus"
          peaks={peaks}
          waveStyle="wave"
          titleOverlay={item.title}
          titleAction={
            tiers?.length
              ? (skin) => (
                  <CompareQualityChip
                    title={item.title}
                    height={height}
                    tiers={tiers}
                    originalBytes={item.fileSizeBytes}
                    onChange={onQualityChange}
                    {...skin}
                  />
                )
              : undefined
          }
          className="h-full w-full"
        >
          <video
            ref={setVideoRef}
            preload={preloadAttr}
            onCanPlayThrough={() => onReadyChange(true)}
            onWaiting={() => onReadyChange(false)}
            // A change of resolution empties the element: not ready again until it can play the new file.
            onEmptied={() => onReadyChange(false)}
            className="h-full w-full object-contain"
          />
        </PlayerSkin>
      ) : (
        <PlayerSkin
          key={item.path}
          mediaRef={audioRef}
          kind="audio"
          variant="compact"
          shortcuts="focus"
          peaks={peaks}
          waveStyle="bars"
          title={item.title}
          artist={artist}
          coverUrl={item.thumbnail ? libraryMediumThumbnailUrl(item) : null}
          coverPx={56}
          className="flex h-full w-full flex-col justify-center"
        >
          <audio ref={setAudioRef} preload={preloadAttr} onCanPlayThrough={() => onReadyChange(true)} onWaiting={() => onReadyChange(false)}>
            <source src={mediaFileUrl(item.path)} />
          </audio>
        </PlayerSkin>
      )}
      {/* Focus highlight: :focus-within, so it shows after a mouse click too (not only keyboard focus). */}
      <div
        aria-hidden
        data-slot="compare-cell-focus"
        className="pointer-events-none absolute inset-0 z-40 ring-2 ring-inset ring-ring opacity-0 transition-opacity group-focus-within/cell:opacity-100 motion-reduce:transition-none"
      />
    </div>
  )
}
