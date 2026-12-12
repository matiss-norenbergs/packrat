import { useMemo } from "react"
import { PLAYER_WAVE_BAR_PX, PLAYER_WAVE_GAP_PX, PLAYER_WAVE_MIN_BAR } from "./playerTheme"
import { waveformBars } from "./waveformMath"

/**
 * One row of peak bars, `width` px wide, drawn in the current text color. The seek bar stacks two of them: a muted one
 * and an accent one inside the width-clipped played layer. Decorative: the slider itself carries the ARIA values.
 */
export function WaveformBars({ peaks, width, className = "" }: { peaks: number[]; width: number; className?: string }) {
  const step = PLAYER_WAVE_BAR_PX + PLAYER_WAVE_GAP_PX
  const count = Math.max(1, Math.floor((width + PLAYER_WAVE_GAP_PX) / step))
  const d = useMemo(
    () =>
      waveformBars(peaks, count, PLAYER_WAVE_MIN_BAR)
        .map((h, i) => `M${i * step} ${50 - h / 2}h${PLAYER_WAVE_BAR_PX}v${h}h-${PLAYER_WAVE_BAR_PX}z`)
        .join(""),
    [peaks, count, step],
  )
  return (
    <svg
      aria-hidden
      focusable="false"
      data-slot="player-wave"
      className={`block h-full ${className}`}
      style={{ width }}
      viewBox={`0 0 ${count * step} 100`}
      preserveAspectRatio="none"
    >
      <path d={d} fill="currentColor" />
    </svg>
  )
}
