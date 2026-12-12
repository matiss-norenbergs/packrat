import type { LibraryItem } from "@/types/api"

/**
 * Whether a waveform can be generated for an item: it needs a media file (not a ghost / placeholder) that is video or
 * audio. Whether the file really has an audio stream is only known to the server, which reports such an item as skipped.
 */
export const canHaveWaveform = (item: Pick<LibraryItem, "mediaType" | "status" | "path">) =>
  item.status !== "ghost" && !!item.path && item.mediaType !== "image"
