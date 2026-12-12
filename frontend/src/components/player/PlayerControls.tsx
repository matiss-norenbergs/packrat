import type { MouseEvent as ReactMouseEvent } from "react"
import { Maximize, Minimize } from "lucide-react"
import { PLAYER_BTN, PlayButton, SettingsMenu, TimeDisplay, VolumeControl } from "./PlayerParts"
import { PLAYER_ICON_PX } from "./playerTheme"
import { touchHitArea } from "@/lib/touchTarget"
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
// themselves live in PlayerParts.tsx and are shared with the compare page's global bar.
export function PlayerControls({
  variant,
  state,
  actions,
  showSettings,
  showFullscreen,
  isFullscreen,
  onMenuOpenChange,
  menuContainer,
  peaks,
  waveStyle,
}: {
  variant: "full" | "compact"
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
}) {
  const seek = (
    <SeekBar
      currentTime={state.currentTime}
      duration={state.duration}
      buffered={state.buffered}
      onSeek={actions.seek}
      // One row: on touch the 44 px hit area overlaps the padding around it instead of making the row taller.
      className={peaks && variant === "compact" ? "flex-1 pointer-coarse:-my-1.5" : "flex-1"}
      peaks={peaks}
      waveStyle={waveStyle}
    />
  )
  const play = <PlayButton paused={state.paused} onClick={actions.togglePlay} />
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
  const volume = <VolumeControl volume={state.volume} muted={state.muted} onVolume={actions.setVolume} onToggleMute={actions.toggleMute} />
  // Compact (compare cell): a mouse click leaves focus on the button, where Space would press it again (leaving
  // fullscreen) instead of playing the cell. Hand focus to the player frame, so the cell's keys act on it; a keyboard
  // press (detail 0) keeps focus on the button, as a keyboard user expects.
  const toggleFullscreenKeepingKeys = (e: ReactMouseEvent<HTMLButtonElement>) => {
    actions.toggleFullscreen()
    if (e.detail > 0) e.currentTarget.closest<HTMLElement>("[data-slot=player]")?.focus()
  }
  if (variant === "compact") {
    // A container-query wrapper: in a narrow cell the time and then the volume drop out instead of overflowing. The
    // fullscreen button (compare cells only) never drops out, so it is the last control standing besides play and
    // seek; with it the time and volume drop 2rem earlier to keep room for the seek bar.
    return (
      <div className="@container">
        <div className="flex items-center gap-1" data-slot="player-controls">
          {play}
          {seek}
          <TimeDisplay
            currentTime={state.currentTime}
            duration={state.duration}
            className={showFullscreen ? "@max-[17rem]:hidden" : "@max-[15rem]:hidden"}
          />
          <VolumeControl
            volume={state.volume}
            muted={state.muted}
            onVolume={actions.setVolume}
            onToggleMute={actions.toggleMute}
            className={showFullscreen ? "@max-[12rem]:hidden" : "@max-[10rem]:hidden"}
          />
          {showFullscreen && fullscreen(`pointer-coarse:relative ${touchHitArea(32)}`, toggleFullscreenKeepingKeys)}
        </div>
      </div>
    )
  }
  return (
    <div className="flex flex-col gap-0.5" data-slot="player-controls">
      <div className="flex px-1">{seek}</div>
      <div className="flex items-center gap-1">
        {play}
        {volume}
        <TimeDisplay currentTime={state.currentTime} duration={state.duration} />
        <div className="ms-auto flex items-center gap-1">
          {showSettings && <SettingsMenu rate={state.rate} onRate={actions.setRate} onOpenChange={onMenuOpenChange} container={menuContainer} />}
          {showFullscreen && fullscreen()}
        </div>
      </div>
    </div>
  )
}
