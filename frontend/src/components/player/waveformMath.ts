/**
 * `count` bar heights (percent of the strip, at least `min` so silence still shows a line) from stored peaks of 0-255.
 * Fewer bars than peaks take the loudest of each slice; more bars than peaks repeat them.
 */
export function waveformBars(peaks: readonly number[], count: number, min: number): number[] {
  const bars: number[] = []
  if (peaks.length === 0) return bars
  for (let i = 0; i < count; i++) {
    const from = Math.floor((i * peaks.length) / count)
    const to = Math.max(from + 1, Math.floor(((i + 1) * peaks.length) / count))
    let loudest = 0
    for (let j = from; j < to; j++) loudest = Math.max(loudest, peaks[j] ?? 0)
    bars.push(Math.max(min, (loudest / 255) * 100))
  }
  return bars
}

/**
 * `count` heights (percent of the strip, at least `min`) for the smooth "wave" silhouette. Fewer points than peaks
 * take the loudest of each slice and average it with its neighbours, so a wide file doesn't look jagged in a narrow
 * bar; more points than peaks ease from one peak to the next instead of repeating them in steps.
 */
export function resamplePeaks(peaks: readonly number[], count: number, min: number): number[] {
  if (peaks.length === 0 || count <= 0) return []
  if (count < peaks.length) {
    const bars = waveformBars(peaks, count, 0)
    return bars.map((h, i) => Math.max(min, ((bars[i - 1] ?? h) + 2 * h + (bars[i + 1] ?? h)) / 4))
  }
  return Array.from({ length: count }, (_, i) => {
    // Each peak stands for the middle of its bucket.
    const at = Math.min(peaks.length - 1, Math.max(0, ((i + 0.5) / count) * peaks.length - 0.5))
    const from = Math.floor(at)
    const eased = (1 - Math.cos((at - from) * Math.PI)) / 2
    const a = peaks[from] ?? 0
    const b = peaks[from + 1] ?? a
    return Math.max(min, ((a + (b - a) * eased) / 255) * 100)
  })
}

/**
 * A closed SVG area under a smooth line through `heights`, in a `width` x 100 viewBox with the floor at y=100.
 * Quadratic curves between the midpoints never overshoot their points, so the line stays inside the strip.
 */
export function waveAreaPath(heights: readonly number[], width: number): string {
  const first = heights[0]
  if (first === undefined) return ""
  const points = heights.length === 1 ? [first, first] : heights
  const n = (v: number) => Math.round(v * 100) / 100
  const x = (i: number) => n((i * width) / (points.length - 1))
  const y = (i: number) => n(100 - (points[i] ?? 0))
  let d = `M0 100V${y(0)}`
  for (let i = 1; i < points.length - 1; i++) {
    d += `Q${x(i)} ${y(i)} ${n((x(i) + x(i + 1)) / 2)} ${n((y(i) + y(i + 1)) / 2)}`
  }
  return `${d}L${n(width)} ${y(points.length - 1)}V100Z`
}

/** How the seek bar draws stored peaks: bars replacing the track, or a smooth silhouette above it. */
export type WaveStyle = "bars" | "wave"
