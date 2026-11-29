import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"
import { ThumbnailCustomRangeDialog } from "@/components/library/ThumbnailCustomRangeDialog"

const mocks = vi.hoisted(() => ({ settings: { thumbnailFrameCount: 4, thumbnailFrameRangeLow: 5, thumbnailFrameRangeHigh: 100 } }))
vi.mock("@/hooks/useSettings", () => ({ useSettings: () => ({ data: mocks.settings }) }))
vi.mock("@/components/ThumbnailFrameRangeSlider", () => ({ ThumbnailFrameRangeSlider: () => <div /> }))

const ui = (open: boolean, durationSeconds = 60) => (
  <ThumbnailCustomRangeDialog open={open} onOpenChange={() => {}} onConfirm={() => {}} durationSeconds={durationSeconds} />
)

describe("ThumbnailCustomRangeDialog seeding", () => {
  it("prefills from Settings on open and keeps typed input when Settings refetch while open", async () => {
    mocks.settings = { thumbnailFrameCount: 4, thumbnailFrameRangeLow: 5, thumbnailFrameRangeHigh: 100 }
    const { rerender } = render(ui(true))
    const input = screen.getByLabelText("Frame count")
    expect(input).toHaveValue(4)
    await userEvent.clear(input)
    await userEvent.type(input, "7")

    // A refetch hands over a new settings object (and a different count) while the dialog is open.
    mocks.settings = { thumbnailFrameCount: 9, thumbnailFrameRangeLow: 5, thumbnailFrameRangeHigh: 100 }
    rerender(ui(true, 120))
    // Sentinel: the rerender was applied (the dialog now shows the new duration).
    expect(screen.getAllByText(/2:00/).length).toBeGreaterThan(0)
    expect(screen.getByLabelText("Frame count")).toHaveValue(7)
  })

  it("re-seeds from the latest Settings when it is closed and reopened", async () => {
    mocks.settings = { thumbnailFrameCount: 4, thumbnailFrameRangeLow: 5, thumbnailFrameRangeHigh: 100 }
    const { rerender } = render(ui(true))
    await userEvent.clear(screen.getByLabelText("Frame count"))
    await userEvent.type(screen.getByLabelText("Frame count"), "7")

    rerender(ui(false))
    expect(screen.queryByLabelText("Frame count")).toBeNull()
    mocks.settings = { thumbnailFrameCount: 9, thumbnailFrameRangeLow: 5, thumbnailFrameRangeHigh: 100 }
    rerender(ui(true))
    expect(screen.getByLabelText("Frame count")).toHaveValue(9)
  })
})
