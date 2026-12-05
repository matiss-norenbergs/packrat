/**
 * Whether a point (relative to an `object-fit: contain` image element's box) falls on the drawn picture rather than on
 * the letterbox bars around it. Unknown natural size (not loaded yet, or a test DOM) counts as on the picture, so a
 * click there never closes the viewer by accident.
 */
export function isOnContainedPicture(
  box: { width: number; height: number },
  natural: { width: number; height: number },
  x: number,
  y: number,
): boolean {
  if (natural.width <= 0 || natural.height <= 0 || box.width <= 0 || box.height <= 0) return true
  const scale = Math.min(box.width / natural.width, box.height / natural.height)
  const w = natural.width * scale
  const h = natural.height * scale
  const left = (box.width - w) / 2
  const top = (box.height - h) / 2
  return x >= left && x <= left + w && y >= top && y <= top + h
}

/** The stage's inset on every side (px): the picture never touches the screen edge. Matches the `inset-2` classes. */
export const STAGE_INSET = 8

/**
 * How much "fit to screen" would scale a picture of `natural` size to fill a stage of `stage` size (its full box; the
 * inset is taken off here): above 1 it would be enlarged, so actual size and fit differ; at or below 1 both modes shrink
 * it the same way. `null` when either size is unknown (not loaded or not measured yet).
 */
export function fitScale(stage: { width: number; height: number }, natural: { width: number; height: number }): number | null {
  const w = stage.width - 2 * STAGE_INSET
  const h = stage.height - 2 * STAGE_INSET
  if (natural.width <= 0 || natural.height <= 0 || w <= 0 || h <= 0) return null
  return Math.min(w / natural.width, h / natural.height)
}
