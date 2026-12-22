import { beforeEach, describe, expect, it, vi } from "vitest"
import type { TiersProgressPayload } from "@/types/ws"
import { createTiersProgressToast, TIERS_TOAST_ID } from "./tiersProgress"

const toast = vi.hoisted(() => ({ loading: vi.fn(), success: vi.fn(), error: vi.fn(), info: vi.fn(), dismiss: vi.fn() }))
vi.mock("sonner", () => ({ toast }))
const cancelTiers = vi.hoisted(() => vi.fn(() => Promise.resolve()))
vi.mock("@/lib/api", () => ({ cancelTiers }))
beforeEach(() => vi.clearAllMocks())

const event = (over: Partial<TiersProgressPayload>): TiersProgressPayload => ({
  libraryItemId: 1, status: "processing", percent: 0, done: 0, total: 2, generated: 0, skipped: 0, failed: 0, ...over,
})

describe("lower-resolution progress toast", () => {
  it("shows the video, tier and percentage with a Cancel action, then sums the run up", () => {
    const t = createTiersProgressToast()
    t.handle(event({ height: 720, percent: 43 }))
    expect(toast.loading).toHaveBeenLastCalledWith("Generating lower resolutions… 1 of 2 · 720p · 43%", expect.objectContaining({ id: TIERS_TOAST_ID }))
    const preventDefault = vi.fn()
    toast.loading.mock.calls[0]![1].action.onClick({ preventDefault })
    expect(cancelTiers).toHaveBeenCalled()
    expect(preventDefault).toHaveBeenCalled() // stays up until the run has ended

    t.handle(event({ status: "item_done", done: 1, generated: 2 }))
    expect(toast.success).not.toHaveBeenCalled()
    t.handle(event({ status: "item_done", done: 2, generated: 2, skipped: 1, reason: "HDR video is not converted" }))
    expect(toast.success).toHaveBeenCalledWith("Lower resolutions: 2 files generated, 1 skipped (HDR video is not converted)", expect.objectContaining({ id: TIERS_TOAST_ID, action: undefined }))
  })

  it("closes on a cancelled run and on failures", () => {
    const t = createTiersProgressToast()
    t.handle(event({ status: "cancelled", generated: 1 }))
    expect(toast.info).toHaveBeenLastCalledWith("Lower resolutions cancelled: 1 file generated", expect.anything())
    t.handle(event({ status: "item_done", done: 2, failed: 1 }))
    expect(toast.error).toHaveBeenLastCalledWith("Lower resolutions: 1 failed", expect.anything())
    t.reset()
    expect(toast.dismiss).toHaveBeenCalledWith(TIERS_TOAST_ID)
  })
})
