import type { LibraryItem } from "@/types/api"

/**
 * Whether AI enhancement (Upscale / Sharpen) applies to an item's thumbnail. An image item's thumbnail IS the image file
 * itself, which enhancement must never overwrite (the server answers 400 / skips it), so the actions are hidden.
 */
export const canEnhanceThumbnail = (item: Pick<LibraryItem, "mediaType">) => item.mediaType !== "image"

/**
 * The bulk "Upscale thumbnail(s)…" and "Sharpen thumbnail(s)…" entries are offered unless the selection is made up of image items only (a selected
 * collection may hold anything, so it keeps the entry; the dialog drops image items itself).
 */
export function bulkEnhanceAvailable(selectedItems: Iterable<Pick<LibraryItem, "mediaType">>, collectionCount: number): boolean {
  if (collectionCount > 0) return true
  let any = false
  for (const item of selectedItems) {
    any = true
    if (canEnhanceThumbnail(item)) return true
  }
  return !any
}

/** The Settings fields the Upscale confirmation text depends on. */
export type UpscaleScaling = {
  thumbnailEnhancementTargetMode: "factor" | "resolution"
  thumbnailEnhancementFactor: number
  thumbnailEnhancementTargetDim: number
}

/**
 * The body of the Upscale confirmation dialogs (single and bulk): what the run does with the CURRENT scaling settings, the
 * factor-mode warning that repeating it multiplies the size again, and how to revert. Factor mode compounds (each run
 * multiplies again); target-size mode skips thumbnails already that large, so it carries no such warning.
 */
export function upscaleConfirmText(settings: UpscaleScaling | undefined): string {
  const revert = "Revert with Keep Original in Compare (AI Enhancement page), unless Auto-approve enhanced thumbnails is on."
  const progress = "progress on the AI Enhancement page."
  if (settings?.thumbnailEnhancementTargetMode === "resolution") {
    return `Scales the thumbnail up to ${settings.thumbnailEnhancementTargetDim} px on its longest side; thumbnails already that large are skipped. Runs with your Stable Diffusion WebUI in the background — ${progress} ${revert}`
  }
  const factor = settings?.thumbnailEnhancementFactor ?? 4
  return `Scales the thumbnail by ${factor}× with your Stable Diffusion WebUI, run in the background — ${progress} Repeating it multiplies the size again. ${revert}`
}
