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
