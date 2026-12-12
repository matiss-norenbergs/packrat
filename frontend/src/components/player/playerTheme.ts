// Every size, duration, blur, opacity and timing of the media player skin lives here, so
// "less blur" or "bigger handle" is a one-line change. PlayerSkin writes the CSS-valued ones
// onto the frame as custom properties (see playerCssVars); the rest are read by the logic.

export const PLAYER_HOT_ZONE_FRACTION = 0.2 // bottom share of the frame where a hovering pointer shows the bar and keeps it shown
export const PLAYER_HIDE_DELAY_MS = 2500 // idle time before the bar hides while playing
export const PLAYER_FADE_MS = 200 // bar fade in/out
export const PLAYER_CLICK_DELAY_MS = 220 // wait for a possible double-click before toggling play
export const PLAYER_FLASH_MS = 500 // centered play/pause pulse
export const PLAYER_OSD_MS = 900 // seek/volume/speed indicator

// Touch mode (the item page's video on a phone/tablet; see playerTouch.ts).
export const PLAYER_DOUBLE_TAP_MS = 300 // a second tap within this window is a double tap (a single tap waits this long)
export const PLAYER_SKIP_ACCUMULATE_MS = 700 // further taps on the same side within this window add another skip
export const PLAYER_TOUCH_SKIP_S = 10 // seconds per double-tap skip
export const PLAYER_TAP_SLOP_PX = 10 // a press that moved further than this is a drag/scroll, not a tap
export const PLAYER_SKIP_INDICATOR_MS = 800 // how long the "+10 s" indicator stays after the last skip
export const PLAYER_CENTER_BTN_PX = 64 // the big play/pause button in the middle
export const PLAYER_TOUCH_TARGET_PX = 44 // minimum size of a touch button
export const PLAYER_TOUCH_SEEK_HIT_PX = 44 // seek bar hit area height in touch mode (the visible track stays thin)
export const PLAYER_TOUCH_SCRIM_OPACITY = 0.3 // dim over the whole picture while the touch controls are shown
export const PLAYER_TOUCH_SCRIM_EDGE_OPACITY = 0.75 // extra darkening at the top and bottom edges (behind the rows)

export const PLAYER_BAR_RADIUS_PX = 14
export const PLAYER_BAR_INSET_PX = 12 // gap between the bar and the video's edges
export const PLAYER_BAR_BLUR_PX = 14
export const PLAYER_BAR_PADDING_PX = 10

// The minimal bar (video): pills behind the control groups and a fade behind the whole bar, see globals.css.
// The pill alpha is checked for contrast over a white picture in styles/contrast.test.ts.
export const PLAYER_PILL_OPACITY = 0.65
export const PLAYER_FADE_SCRIM_OPACITY = 0.6 // at the bottom edge; transparent at the top of the fade
export const PLAYER_FADE_REACH_PX = 24 // how far the fade starts above the bar
export const PLAYER_FADE_REACH_COMPACT_PX = 12

export const PLAYER_SEEK_TRACK_PX = 4
export const PLAYER_SEEK_TRACK_HOVER_PX = 7
export const PLAYER_SEEK_HANDLE_PX = 14
export const PLAYER_SEEK_HIT_PX = 20 // pointer hit area height around the track

// The waveform strip that replaces the thin track when the item has stored peaks.
export const PLAYER_WAVE_PX = 32
export const PLAYER_WAVE_COMPACT_PX = 20 // the one-row compact bar: no taller than the plain seek bar's hit area
export const PLAYER_WAVE_BAR_PX = 2
export const PLAYER_WAVE_GAP_PX = 1
export const PLAYER_WAVE_MIN_BAR = 6 // percent of the strip, so silence still draws a line

// The smooth "wave" style (video): a silhouette standing on the normal track.
export const PLAYER_SILHOUETTE_PX = 24
export const PLAYER_SILHOUETTE_COMPACT_PX = 16 // compare cells: with the track and padding it stays within the 32 px row
export const PLAYER_SILHOUETTE_PAD_PX = 4 // free space kept above the silhouette and below the track, in the hit area
export const PLAYER_SILHOUETTE_STEP_PX = 4 // one point of the outline per this many px of width
export const PLAYER_SILHOUETTE_MIN = 12 // percent of its height, so silence still shows a line over the track
export const PLAYER_BUFFERED_OPACITY = 0.3
export const PLAYER_HAIRLINE_PX = 2 // idle progress line at the bottom edge while the bar is hidden

export const PLAYER_VOLUME_SLIDER_PX = 72 // width of the slid-out volume slider
export const PLAYER_ICON_PX = 18
export const PLAYER_FLASH_SIZE_PX = 64

export const PLAYER_SEEK_STEP_S = 5
export const PLAYER_SEEK_STEP_LARGE_S = 10
export const PLAYER_VOLUME_STEP = 0.05
export const PLAYER_SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2] as const
export const PLAYER_DEFAULT_SPEED = 1

/** CSS custom properties consumed by the player's classes (width of fonts etc. stay in Tailwind). */
export function playerCssVars(): Record<string, string> {
  return {
    "--player-bar-radius": `${PLAYER_BAR_RADIUS_PX}px`,
    "--player-bar-inset": `${PLAYER_BAR_INSET_PX}px`,
    "--player-bar-blur": `${PLAYER_BAR_BLUR_PX}px`,
    "--player-bar-opacity-static": String(PLAYER_BAR_OPACITY_STATIC),
    "--player-pill-alpha": `${PLAYER_PILL_OPACITY * 100}%`,
    "--player-fade-alpha": `${PLAYER_FADE_SCRIM_OPACITY * 100}%`,
    "--player-fade-reach": `${PLAYER_FADE_REACH_PX}px`,
    "--player-bar-padding": `${PLAYER_BAR_PADDING_PX}px`,
    "--player-fade": `${PLAYER_FADE_MS}ms`,
    "--player-track": `${PLAYER_SEEK_TRACK_PX}px`,
    "--player-track-hover": `${PLAYER_SEEK_TRACK_HOVER_PX}px`,
    "--player-handle": `${PLAYER_SEEK_HANDLE_PX}px`,
    "--player-seek-hit": `${PLAYER_SEEK_HIT_PX}px`,
    "--player-wave": `${PLAYER_WAVE_PX}px`,
    "--player-silhouette": `${PLAYER_SILHOUETTE_PX}px`,
    "--player-silhouette-pad": `${PLAYER_SILHOUETTE_PAD_PX}px`,
    "--player-buffered-opacity": String(PLAYER_BUFFERED_OPACITY),
    "--player-hairline": `${PLAYER_HAIRLINE_PX}px`,
    "--player-volume-slider": `${PLAYER_VOLUME_SLIDER_PX}px`,
    "--player-flash-size": `${PLAYER_FLASH_SIZE_PX}px`,
    "--player-flash-ms": `${PLAYER_FLASH_MS}ms`,
    "--player-center-btn": `${PLAYER_CENTER_BTN_PX}px`,
    "--player-touch-target": `${PLAYER_TOUCH_TARGET_PX}px`,
    "--player-touch-seek-hit": `${PLAYER_TOUCH_SEEK_HIT_PX}px`,
  }
}

export const PLAYER_BAR_OPACITY_STATIC = 0.92 // scrim alpha when the bar sits on a page, not over a video (audio, mini player)
export const PLAYER_COMPACT_INSET_PX = 6
export const PLAYER_COVER_PX = 36 // compact audio cover

// No player bar uses a backdrop-filter (the audio panel is a solid scrim; the video bar has only pills). Two
// findings on one machine, both with a 1280x534 clip, where
// a blurred bar over a video was the trigger: in fullscreen it flickered or vanished while playing (the DOM state
// was correct, the bar just wasn't painted), even combined with the other mitigations (no fade, plain video layer)
// and worse with its own compositor layer; and in a Chrome window with the item page scrolled down, the video
// picture bounced upwards when the pointer moved onto the seek bar (no box in the DOM moved). Dropping the blur
// fixed both. Presumably Chromium promotes the video to a hardware overlay and compositing a backdrop filter over
// it is unreliable. `?playerFx=blur` puts the old glass back behind the bar (PLAYER_BAR_OPACITY_GLASS), to
// reproduce it.
export const PLAYER_BAR_OPACITY_GLASS = 0.55
