import { beforeEach, describe, expect, it, vi } from "vitest"
import type { WaveformProgressPayload } from "@/types/ws"
import { createWaveformProgressToast, WAVEFORM_TOAST_ID } from "./waveformProgress"

const toast = vi.hoisted(() => ({ loading: vi.fn(), success: vi.fn(), error: vi.fn(), info: vi.fn(), dismiss: vi.fn() }))
vi.mock("sonner", () => ({ toast }))
beforeEach(() => vi.clearAllMocks())

const event = (over: Partial<WaveformProgressPayload>): WaveformProgressPayload => ({
  libraryItemId: 1,
  status: "processing",
  done: 0,
  total: 2,
  generated: 0,
  skipped: 0,
  failed: 0,
  ...over,
})
const id = { id: WAVEFORM_TOAST_ID }

describe("waveform progress toast", () => {
  it("follows a run with one toast and sums it up with the skip reasons", () => {
    const t = createWaveformProgressToast()
    t.handle(event({}))
    expect(toast.loading).toHaveBeenLastCalledWith("Generating waveforms… 1 of 2", id)
    t.handle(event({ status: "skipped", reason: "no audio stream", done: 1, skipped: 1 }))
    expect(toast.success).not.toHaveBeenCalled()
    t.handle(event({ status: "success", done: 2, skipped: 1, generated: 1 }))
    expect(toast.success).toHaveBeenCalledWith("Waveforms: 1 generated, 1 skipped (no audio stream)", id)
  })

  it("reports a failure as an error, and clears the spinner when the socket drops", () => {
    const t = createWaveformProgressToast()
    t.handle(event({ status: "failed", done: 1, total: 1, failed: 1 }))
    expect(toast.error).toHaveBeenCalledWith("Waveforms: 1 failed", id)
    t.reset()
    expect(toast.dismiss).toHaveBeenCalledWith(WAVEFORM_TOAST_ID)
  })
})
