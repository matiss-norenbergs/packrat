// Lower-resolution copies ("tiers") of videos: who can have them, what a request would create, how big that is likely
// to be, and which one the player should use. The server re-checks everything; this is for showing it beforehand.
import { isAudioFilename } from "@/lib/utils"
import { readStorage, removeStorage, writeStorage } from "@/lib/safeStorage"
import type { LibraryItem, LibraryTier, TierQuality } from "@/types/api"

export const TIER_HEIGHTS = [720, 480, 360] as const

export const tierLabel = (height: number) => `${height}p`

/** A video with a media file. Unlike a waveform, audio has no picture to scale. */
export const canHaveTiers = (item: Pick<LibraryItem, "mediaType" | "status" | "path" | "filename">) =>
  item.status !== "ghost" &&
  !!item.path &&
  item.mediaType !== "image" &&
  item.mediaType !== "audio" &&
  !isAudioFilename(item.filename)

// The server's rule (tiers.Fits): the tier is the short side, never upscaled, with 2% slack.
function shortSide(resolution: string | null): number | null {
  const [w, h] = (resolution ?? "").split("x").map(Number)
  return w && h && w > 0 && h > 0 ? Math.min(w, h) : null
}

type PlanItem = Pick<LibraryItem, "mediaType" | "status" | "path" | "filename" | "resolution" | "tiers" | "duration" | "fileSizeBytes" | "activeDownloadId">

type TierState = "create" | "exists" | "tooSmall"

function tierState(item: PlanItem, height: number): TierState {
  if (item.tiers?.some((t) => t.height === height)) return "exists"
  const side = shortSide(item.resolution)
  // An unknown resolution is probed by the server.
  return side != null && side <= height * 1.02 ? "tooSmall" : "create"
}

/** The videos of a selection that can be converted now (an item being downloaded is skipped by the server). */
export const tierCandidates = <T extends PlanItem>(items: readonly T[]) => items.filter((i) => canHaveTiers(i) && !i.activeDownloadId)

// Typical H.264 video bit rates (kbit/s) at "Balanced" for 30 fps material, plus 128 kbit/s of audio. A constant-quality
// encode lands where the picture needs, so this is only an estimate.
const VIDEO_KBPS: Record<number, number> = { 720: 2500, 480: 1100, 360: 650 }
const QUALITY_FACTOR: Record<TierQuality, number> = { smaller: 0.65, balanced: 1, better: 1.5 }
const AUDIO_KBPS = 128

export function estimateTierBytes(item: Pick<LibraryItem, "duration" | "fileSizeBytes">, height: number, quality: TierQuality): number {
  const bytes = (item.duration ?? 0) * ((VIDEO_KBPS[height] ?? 0) * QUALITY_FACTOR[quality] + AUDIO_KBPS) * 125
  // A smaller copy is all but never larger than the original.
  return item.fileSizeBytes ? Math.min(bytes, item.fileSizeBytes) : bytes
}

export interface TierPlan {
  files: number
  bytes: number
  existing: number
  tooSmall: number
}

export function planTiers(items: readonly PlanItem[], heights: readonly number[], quality: TierQuality): TierPlan {
  const plan: TierPlan = { files: 0, bytes: 0, existing: 0, tooSmall: 0 }
  for (const item of tierCandidates(items)) {
    for (const height of heights) {
      const state = tierState(item, height)
      if (state === "exists") plan.existing++
      else if (state === "tooSmall") plan.tooSmall++
      else {
        plan.files++
        plan.bytes += estimateTierBytes(item, height, quality)
      }
    }
  }
  return plan
}

/** Why a plan creates nothing. */
export function emptyPlanReason(items: readonly PlanItem[], heights: readonly number[], plan: TierPlan): string {
  if (tierCandidates(items).length === 0) return "nothing to create: no videos in this selection"
  if (heights.length === 0) return "pick at least one resolution"
  if (plan.tooSmall === 0) return "already generated"
  const smallest = tierLabel(Math.min(...heights))
  if (plan.existing === 0) return `nothing to create: all selected videos are already at or below ${smallest}`
  return "nothing to create: already generated, or the video is too small"
}

const QUALITY_KEY = "packrat:tiers-quality"

export function readTierQuality(): TierQuality {
  const saved = readStorage(QUALITY_KEY)
  return saved === "smaller" || saved === "better" ? saved : "balanced"
}

export const writeTierQuality = (quality: TierQuality) => writeStorage(QUALITY_KEY, quality)

// The player's choice, per device: "auto", a tier height, or nothing for the original.
const PLAYBACK_KEY = "packrat:player-quality"

export type QualityPreference = number | "auto" | null

export function readQualityPreference(): QualityPreference {
  const saved = readStorage(PLAYBACK_KEY)
  if (saved === "auto") return "auto"
  const height = Number(saved)
  return height > 0 ? height : null
}

export function writeQualityPreference(preference: QualityPreference) {
  if (preference == null) removeStorage(PLAYBACK_KEY)
  else writeStorage(PLAYBACK_KEY, String(preference))
}

// The compare page's choice for all its cells, per device: a tier height, or nothing for the original. Separate from
// the player's preference above, which that page neither reads nor writes.
const COMPARE_KEY = "packrat:compare-quality"

export function readCompareQuality(): number | null {
  const saved = Number(readStorage(COMPARE_KEY))
  return TIER_HEIGHTS.find((h) => h === saved) ?? null
}

export function writeCompareQuality(height: number | null) {
  if (height == null) removeStorage(COMPARE_KEY)
  else writeStorage(COMPARE_KEY, String(height))
}

/** The preferred tier, else the nearest lower one the item has, else null (the original). */
export function resolveTier(preferred: number | null, tiers: readonly LibraryTier[] | undefined): number | null {
  if (preferred == null) return null
  const lower = (tiers ?? []).map((t) => t.height).filter((h) => h <= preferred)
  return lower.length > 0 ? Math.max(...lower) : null
}
