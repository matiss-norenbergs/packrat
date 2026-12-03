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
