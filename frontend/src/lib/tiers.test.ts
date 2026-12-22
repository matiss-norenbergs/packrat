import { describe, expect, it } from "vitest"
import type { LibraryItem } from "@/types/api"
import {
  canHaveTiers,
  emptyPlanReason,
  estimateTierBytes,
  planTiers,
  readQualityPreference,
  readTierQuality,
  resolveTier,
  writeQualityPreference,
  writeTierQuality,
} from "./tiers"

const video = (over: Partial<LibraryItem> = {}) =>
  ({ filename: "a.mp4", path: "a.mp4", mediaType: "video", status: "completed", resolution: "1920x1080", tiers: [], duration: 100, fileSizeBytes: null, ...over }) as LibraryItem
const tier = (height: number) => ({ height, width: height, sizeBytes: 1 })

describe("tier eligibility", () => {
  it("takes videos with a file, not audio, images or ghosts", () => {
    expect(canHaveTiers(video())).toBe(true)
    expect(canHaveTiers(video({ mediaType: "audio" }))).toBe(false)
    expect(canHaveTiers(video({ filename: "a.mp3", mediaType: null }))).toBe(false)
    expect(canHaveTiers(video({ mediaType: "image" }))).toBe(false)
    expect(canHaveTiers(video({ status: "ghost", path: "" }))).toBe(false)
  })

  it("plans only what would be new and smaller, by the short side", () => {
    const items = [
      video(), // 720 + 480
      video({ resolution: "720x1280" }), // portrait 720p: 480 only
      video({ resolution: "1290x726" }), // within the slack of 720: 480 only
      video({ tiers: [tier(480)] }), // 720 only
      video({ resolution: "854x480" }), // nothing
      video({ mediaType: "audio" }),
      video({ activeDownloadId: 3 }),
    ]
    expect(planTiers(items, [720, 480], "balanced")).toMatchObject({ files: 5, existing: 1, tooSmall: 4 })
  })

  it("counts an unknown resolution, which the server probes", () => {
    expect(planTiers([video({ resolution: null })], [720, 480, 360], "balanced").files).toBe(3)
  })

  it("says why nothing would be created", () => {
    const reason = (items: LibraryItem[], heights: number[]) => emptyPlanReason(items, heights, planTiers(items, heights, "balanced"))
    expect(reason([video({ resolution: "854x480" })], [720, 480])).toBe("nothing to create: all selected videos are already at or below 480p")
    expect(reason([video({ tiers: [tier(480)] })], [480])).toBe("already generated")
    expect(reason([video({ tiers: [tier(480)] }), video({ resolution: "640x360" })], [480])).toBe("nothing to create: already generated, or the video is too small")
    expect(reason([video({ mediaType: "image" })], [480])).toBe("nothing to create: no videos in this selection")
  })

  it("estimates from duration and quality, capped at the original size", () => {
    const item = { duration: 100, fileSizeBytes: null }
    expect(estimateTierBytes(item, 480, "balanced")).toBe((1100 + 128) * 125 * 100)
    expect(estimateTierBytes(item, 480, "smaller")).toBeLessThan(estimateTierBytes(item, 480, "better"))
    expect(estimateTierBytes({ duration: 100, fileSizeBytes: 1000 }, 720, "balanced")).toBe(1000)
    expect(estimateTierBytes({ duration: null, fileSizeBytes: null }, 720, "balanced")).toBe(0)
  })
})

describe("stored preferences", () => {
  it("remembers the dialog's quality and the player's height", () => {
    expect(readTierQuality()).toBe("balanced")
    writeTierQuality("better")
    expect(readTierQuality()).toBe("better")
    expect(readQualityPreference()).toBeNull()
    writeQualityPreference(720)
    expect(readQualityPreference()).toBe(720)
    writeQualityPreference("auto")
    expect(readQualityPreference()).toBe("auto")
    writeQualityPreference(null)
    expect(readQualityPreference()).toBeNull()
  })

  it("reads a height saved by an earlier version, and anything unknown as the original", () => {
    localStorage.setItem("packrat:player-quality", "480")
    expect(readQualityPreference()).toBe(480)
    for (const junk of ["best", "-1", "", "{}"]) {
      localStorage.setItem("packrat:player-quality", junk)
      expect(readQualityPreference()).toBeNull()
    }
  })

  it("falls back to the nearest lower tier, else the original", () => {
    expect(resolveTier(720, [tier(720), tier(480)])).toBe(720)
    expect(resolveTier(720, [tier(480), tier(360)])).toBe(480)
    expect(resolveTier(360, [tier(720)])).toBeNull()
    expect(resolveTier(null, [tier(720)])).toBeNull()
    expect(resolveTier(720, undefined)).toBeNull()
  })
})
