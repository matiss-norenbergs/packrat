import { render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { ThumbnailPickerDialog } from "@/components/library/ThumbnailPickerDialog"
import type { LibraryItem } from "@/types/api"

const mocks = vi.hoisted(() => ({ timestamps: vi.fn(), candidates: vi.fn() }))
vi.mock("@/lib/api", async (orig) => ({
  ...(await orig<typeof import("@/lib/api")>()),
  fetchLibraryThumbnailTimestamps: mocks.timestamps,
  fetchLibraryThumbnailCandidates: mocks.candidates,
}))
vi.mock("@/hooks/useLibrary", () => ({ useSetLibraryThumbnail: () => ({ mutate: vi.fn(), isPending: false }) }))
vi.mock("@/hooks/useThumbnailGallery", () => ({
  useSaveThumbnailToGallery: () => ({ mutate: vi.fn(), isPending: false }),
  useSaveThumbnailsToGallery: () => ({ mutate: vi.fn(), isPending: false }),
}))
vi.mock("@/hooks/useSettings", () => ({ useSettings: () => ({ data: { thumbnailFrameCount: 2 } }) }))
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

const item = { id: 1, title: "Clip" } as LibraryItem
const ui = (open: boolean) => <ThumbnailPickerDialog item={item} open={open} onOpenChange={() => {}} />
const frames = () => screen.queryAllByAltText(/^Frame at/)

describe("ThumbnailPickerDialog", () => {
  it("loads frames on open, and a reopen clears the old frames at once and loads again", async () => {
    mocks.timestamps.mockReset().mockResolvedValue({ timestamps: [1, 2] })
    mocks.candidates.mockReset().mockImplementation(async (_id: number, { timestamps }: { timestamps: number[] }) => ({
      candidates: [{ timestampSeconds: timestamps[0], imageBase64: "x" }],
    }))
    const { rerender } = render(ui(true))
    // Right after opening the progress bar shows and no frames are there yet.
    expect(screen.getByLabelText("Thumbnail extraction progress")).toBeInTheDocument()
    expect(frames()).toHaveLength(0)
    expect(await screen.findAllByAltText(/^Frame at/)).toHaveLength(2)
    await vi.waitFor(() => expect(screen.queryByLabelText("Thumbnail extraction progress")).toBeNull())
    expect(mocks.timestamps).toHaveBeenCalledTimes(1)

    rerender(ui(false))
    rerender(ui(true))
    // The previous session's frames never show on the reopened dialog.
    expect(frames()).toHaveLength(0)
    expect(screen.getByLabelText("Thumbnail extraction progress")).toBeInTheDocument()
    expect(await screen.findAllByAltText(/^Frame at/)).toHaveLength(2)
    expect(mocks.timestamps).toHaveBeenCalledTimes(2)
  })
})
