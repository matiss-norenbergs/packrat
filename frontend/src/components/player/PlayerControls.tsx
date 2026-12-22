import type { QualityChoice } from "@/hooks/useVideoQuality"
import type { MouseEvent as ReactMouseEvent } from "react"
import { Maximize, Minimize } from "lucide-react"
import { PLAYER_BTN, PlayButton, SettingsMenu, TimeDisplay, VolumeControl } from "./PlayerParts"
import { PLAYER_ICON_PX } from "./playerTheme"
import { touchHitArea } from "@/lib/touchTarget"
import type { BarStyle } from "./playerFx"
import { SeekBar } from "./SeekBar"
import type { MediaState } from "./useMediaState"
import type { WaveStyle } from "./waveformMath"

export interface PlayerActions {
  togglePlay: () => void
  seek: (seconds: number) => void
  setVolume: (v: number) => void
  toggleMute: () => void
  setRate: (r: number) => void
  toggleFullscreen: () => void
}

// The control bar of one element. `full` = two rows (seek bar above the buttons, settings cog and fullscreen on the
// right); `compact` = one row (play, seek, time, volume, and fullscreen at the right end when the skin opted in with
// compactFullscreen: the compare cells) for the mini player and the compare cells. The pieces
// themselves live in PlayerParts.tsx and are shared with the compare page's global bar. `barStyle` (see playerFx.ts):
// "minimal" puts a dark pill behind each group of controls, because the skin draws no panel behind them.
export function PlayerControls({
  variant,
  barStyle = "panel",
  state,
  actions,
  showSettings,
  showFullscreen,
  isFullscreen,
  onMenuOpenChange,
  menuContainer,
  peaks,
  waveStyle,
  quality,
}: {
  variant: "full" | "compact"
  barStyle?: BarStyle
  state: MediaState
  actions: PlayerActions
  showSettings: boolean
  showFullscreen: boolean
  /** This frame itself is the fullscreen element (the fullscreen button's icon). */
  isFullscreen: boolean
  onMenuOpenChange: (open: boolean) => void
  menuContainer: HTMLElement | null
  /** The item's waveform, drawn on the seek bar. */
  peaks?: number[]
  waveStyle?: WaveStyle
  quality?: QualityChoice
}) {
  const minimal = barStyle === "minimal"
  const compact = variant === "compact"
  // One row: on touch the 44 px hit area overlaps the padding around it instead of making the row taller. In the
  // minimal row the margin keeps the handle, at either end of the line, off the neighbouring pills.
  const seekClass = `flex-1${peaks && compact ? " pointer-coarse:-my-1.5" : ""}${minimal && compact ? " mx-1" : ""}`
  const seek = (
    <SeekBar
      currentTime={state.currentTime}
      duration={state.duration}
      buffered={state.buffered}
      onSeek={actions.seek}
      className={seekClass}
      peaks={peaks}
      waveStyle={waveStyle}
    />
  )
  // The minimal row's buttons sit in small pills of their own, so each gets a 44 px tap area on touch.
  const compactHit = minimal && compact ? `pointer-coarse:relative ${touchHitArea(32)}` : undefined
  const play = <PlayButton paused={state.paused} onClick={actions.togglePlay} className={compactHit} />
  const fullscreen = (extraClass = "", onClick: (e: ReactMouseEvent<HTMLButtonElement>) => void = actions.toggleFullscreen) => (
    <button
      type="button"
      className={`${PLAYER_BTN} ${extraClass}`}
      aria-label={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
      onClick={onClick}
      data-slot="player-fullscreen"
    >
      {isFullscreen ? (
        <Minimize width={PLAYER_ICON_PX} height={PLAYER_ICON_PX} aria-hidden />
      ) : (
        <Maximize width={PLAYER_ICON_PX} height={PLAYER_ICON_PX} aria-hidden />
      )}
    </button>
  )
  const volume = (className = "") => (
    <VolumeControl
      volume={state.volume}
      muted={state.muted}
      onVolume={actions.setVolume}
      onToggleMute={actions.toggleMute}
      className={className}
      buttonClassName={compactHit}
    />
  )
  const time = (className = "") => <TimeDisplay currentTime={state.currentTime} duration={state.duration} className={className} />
  const settings = showSettings && <SettingsMenu rate={state.rate} onRate={actions.setRate} onOpenChange={onMenuOpenChange} container={menuContainer} quality={quality} />
  // Compact (compare cell): a mouse click leaves focus on the button, where Space would press it again (leaving
  // fullscreen) instead of playing the cell. Hand focus to the player frame, so the cell's keys act on it; a keyboard
  // press (detail 0) keeps focus on the button, as a keyboard user expects.
  const toggleFullscreenKeepingKeys = (e: ReactMouseEvent<HTMLButtonElement>) => {
    actions.toggleFullscreen()
    if (e.detail > 0) e.currentTarget.closest<HTMLElement>("[data-slot=player]")?.focus()
  }
  if (compact) {
    // A container-query wrapper: in a narrow cell the time and then the volume drop out instead of overflowing. The
    // fullscreen button (compare cells only) never drops out, so it is the last control standing besides play and
    // seek; with it the time and volume drop 2rem earlier to keep room for the seek bar.
    // The minimal row has no panel padding, so its container is 20 px (1.25rem) wider than the panel row of the same
    // player: its thresholds are that much higher, and things drop out at the same player widths.
    const timeDrop = minimal
      ? showFullscreen ? "@max-[18.25rem]:hidden" : "@max-[16.25rem]:hidden"
      : showFullscreen ? "@max-[17rem]:hidden" : "@max-[15rem]:hidden"
    const volumeDrop = minimal
      ? showFullscreen ? "@max-[13.25rem]:hidden" : "@max-[11.25rem]:hidden"
      : showFullscreen ? "@max-[12rem]:hidden" : "@max-[10rem]:hidden"
    const compactFs = showFullscreen && fullscreen(`pointer-coarse:relative ${touchHitArea(32)}`, toggleFullscreenKeepingKeys)
    return (
      <div className="@container">
        <div className="flex items-center gap-1" data-slot="player-controls">
          {minimal ? <div className="player-pill flex">{play}</div> : play}
          {seek}
          {time(minimal ? `player-pill flex h-8 items-center !px-2.5 ${timeDrop}` : timeDrop)}
          {volume(minimal ? `player-pill ${volumeDrop}` : volumeDrop)}
          {minimal && compactFs ? <div className="player-pill flex">{compactFs}</div> : compactFs}
        </div>
      </div>
    )
  }
  if (minimal) {
    // The seek bar stands on its own above the row; the pills follow the usual video-site grouping.
    return (
      <div className="flex flex-col gap-0.5" data-slot="player-controls">
        <div className="flex">{seek}</div>
        <div className="flex items-center gap-2">
          <div className="player-pill flex items-center p-0.5">
            {play}
            {volume()}
          </div>
          {time("player-pill flex h-9 items-center !px-3")}
          {(showSettings || showFullscreen) && (
            <div className="player-pill ms-auto flex items-center gap-1 p-0.5">
              {settings}
              {showFullscreen && fullscreen()}
            </div>
          )}
        </div>
      </div>
    )
  }
  return (
    <div className="flex flex-col gap-0.5" data-slot="player-controls">
      <div className="flex px-1">{seek}</div>
      <div className="flex items-center gap-1">
        {play}
        {volume()}
        {time()}
        <div className="ms-auto flex items-center gap-1">
          {settings}
          {showFullscreen && fullscreen()}
        </div>
      </div>
    </div>
  )
}
