import { act, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { FrameMatchDialog } from "@/components/library/FrameMatchDialog"
import type { LibraryItem } from "@/types/api"

type MutateOpts = { onSuccess?: (res: { jobId: string }) => void }
const mocks = vi.hoisted(() => ({
  start: vi.fn(),
  statuses: {} as Record<string, unknown>,
}))
vi.mock("@/hooks/useLibrary", () => ({
  useStartFrameMatch: () => ({ mutate: mocks.start, isError: false, error: null }),
  useFrameMatchStatus: (jobId: string | null) => ({ data: jobId ? mocks.statuses[jobId] : undefined }),
  useSetLibraryThumbnail: () => ({ mutate: vi.fn(), isPending: false }),
}))
vi.mock("@/components/library/FrameMatchResult", () => ({ FrameMatchResult: () => <div>result</div> }))

const item = (id = 1) => ({ id, title: "Clip" }) as LibraryItem
const ui = (open: boolean, it = item(), mode: "fast" | "accurate" = "fast") => (
  <FrameMatchDialog item={it} mode={mode as never} open={open} onOpenChange={() => {}} />
)
const finishLatestStart = (jobId: string) => {
  const opts = mocks.start.mock.calls.at(-1)?.[1] as MutateOpts
  act(() => opts.onSuccess?.({ jobId }))
}

describe("FrameMatchDialog", () => {
  it("starts one match per open, never shows the previous job's result on reopen, and ignores a new item object with the same id", () => {
    mocks.start.mockReset()
    mocks.statuses = { job1: { state: "done", imageBase64: "a", referenceImageBase64: "b", timestampSeconds: 3, score: 1 } }
    const { rerender } = render(ui(true))
    expect(mocks.start).toHaveBeenCalledTimes(1)
    expect(mocks.start.mock.calls[0]?.[0]).toMatchObject({ id: 1 })
    finishLatestStart("job1")
    expect(screen.getByText("Match found")).toBeInTheDocument()

    // A refetch hands over a new item object with the same id: no new match, the result stays.
    rerender(ui(true, item(1)))
    expect(mocks.start).toHaveBeenCalledTimes(1)
    expect(screen.getByText("Match found")).toBeInTheDocument()

    // Close and reopen: a new match starts and the old result is gone until the new job reports.
    rerender(ui(false))
    rerender(ui(true))
    expect(mocks.start).toHaveBeenCalledTimes(2)
    expect(screen.getByText("Finding matching frame")).toBeInTheDocument()
    expect(screen.queryByText("Match found")).toBeNull()
  })

  it("restarts when the item changes while open", () => {
    mocks.start.mockReset()
    const { rerender } = render(ui(true))
    rerender(ui(true, item(2)))
    expect(mocks.start).toHaveBeenCalledTimes(2)
    expect(mocks.start.mock.calls[1]?.[0]).toMatchObject({ id: 2 })
  })
})
