import { useMemo } from "react"
import { PLAYER_SILHOUETTE_MIN, PLAYER_SILHOUETTE_STEP_PX } from "./playerTheme"
import { resamplePeaks, waveAreaPath } from "./waveformMath"

/**
 * The smooth silhouette of the peaks, `width` px wide, filled with the current text color. Like WaveformBars it is
 * stacked twice by the seek bar (muted, and accent in the width-clipped played layer) and is decorative.
 */
export function WaveformArea({ peaks, width, className = "" }: { peaks: number[]; width: number; className?: string }) {
  const count = Math.max(2, Math.floor(width / PLAYER_SILHOUETTE_STEP_PX) + 1)
  const d = useMemo(() => waveAreaPath(resamplePeaks(peaks, count, PLAYER_SILHOUETTE_MIN), width), [peaks, count, width])
  return (
    <svg
      aria-hidden
      focusable="false"
      data-slot="player-wave"
      className={`block h-full ${className}`}
      style={{ width }}
      viewBox={`0 0 ${width} 100`}
      preserveAspectRatio="none"
    >
      <path d={d} fill="currentColor" />
    </svg>
  )
}
