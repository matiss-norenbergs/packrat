/** Minimum horizontal travel (CSS px) for a swipe to change the image. */
export const SWIPE_MIN_DISTANCE = 50

/**
 * Which way a finished one-finger gesture moves the viewer: -1 (previous, a swipe to the right), 1 (next, a swipe to
 * the left) or 0. It must travel at least SWIPE_MIN_DISTANCE sideways and clearly more sideways than vertically
 * (|dx| > 2 * |dy|), so a tap, a small drift or a vertical pan never changes the image.
 */
export function swipeStep(dx: number, dy: number): -1 | 0 | 1 {
  if (Math.abs(dx) < SWIPE_MIN_DISTANCE || Math.abs(dx) <= 2 * Math.abs(dy)) return 0
  return dx < 0 ? 1 : -1
}
