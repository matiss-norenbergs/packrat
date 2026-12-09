import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { ReactElement } from "react"
import { MemoryRouter } from "react-router-dom"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { AddToCompareListDialog } from "@/components/library/AddToCompareListDialog"
import { BulkEnhanceThumbnailsDialog } from "@/components/library/BulkEnhanceThumbnailsDialog"
import { BulkSetGenerateNfoDialog } from "@/components/library/BulkSetGenerateNfoDialog"
import { EditLibraryItemDialog } from "@/components/library/EditLibraryItemDialog"
import { EditSequenceDialog } from "@/components/library/EditSequenceDialog"
import { FrameMatchDialog } from "@/components/library/FrameMatchDialog"
import { RevealAllProvider } from "@/components/library/RevealAllContext"
import { ThumbnailPickerDialog } from "@/components/library/ThumbnailPickerDialog"
import { TrimFramePickerDialog } from "@/components/library/TrimFramePickerDialog"
import { TooltipProvider } from "@/components/ui/tooltip"
import { mockFetch } from "@/test/mockApi"
import type { LibraryItem } from "@/types/api"

// The Library dialogs' hint texts (hint audit rows LB-01..LB-40): explanations sit behind an info icon named
// "About <dialog title or field>", self-evident descriptions are gone (the dialog is still named by its title and
// has no dangling aria-describedby), and the state-only descriptions read exactly as they should.

const selection = vi.hoisted(() => ({ items: [] as LibraryItem[] }))
vi.mock("./SelectionContext", () => ({
  useSelection: () => ({ selectedItems: new Map(selection.items.map((i) => [i.id, i])), selectedCollectionIds: new Set<number>(), clear: vi.fn() }),
}))
vi.mock("./LibraryItemPreviewRow", () => ({ LibraryItemPreviewRow: ({ item }: { item: LibraryItem }) => <div data-testid="preview-row">{item.title}</div> }))

const frameMatch = vi.hoisted(() => ({ start: vi.fn(), statuses: {} as Record<string, unknown> }))
const trimFrames = vi.hoisted(() => ({ data: undefined as unknown }))
vi.mock("@/hooks/useLibrary", async (orig) => ({
  ...(await orig<typeof import("@/hooks/useLibrary")>()),
  useStartFrameMatch: () => ({ mutate: frameMatch.start, isError: false, error: null }),
  useFrameMatchStatus: (jobId: string | null) => ({ data: jobId ? frameMatch.statuses[jobId] : undefined }),
  useLibraryItemTrimFrames: () => ({ mutate: vi.fn(), isPending: false, isIdle: false, isError: false, data: trimFrames.data }),
}))
vi.mock("@/hooks/useMediaQuery", () => ({ useMediaQuery: () => true }))
vi.mock("@/components/library/FrameMatchResult", () => ({ FrameMatchResult: () => <div>result</div> }))

const picker = vi.hoisted(() => ({ timestamps: vi.fn(), candidates: vi.fn() }))
vi.mock("@/lib/api", async (orig) => ({
  ...(await orig<typeof import("@/lib/api")>()),
  fetchLibraryThumbnailTimestamps: picker.timestamps,
  fetchLibraryThumbnailCandidates: picker.candidates,
}))

beforeEach(() => {
  selection.items = []
  mockFetch((url) => ({ status: 200, body: url.endsWith("/settings") ? { thumbnailFrameCount: 2 } : url.includes("/library?") ? { items: [], total: 0 } : [] }))
  picker.timestamps.mockReset().mockResolvedValue({ timestamps: [] })
  picker.candidates.mockReset().mockResolvedValue({ candidates: [] })
})

function renderUi(ui: ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <TooltipProvider>
          <RevealAllProvider>{ui}</RevealAllProvider>
        </TooltipProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const item = (over: Partial<LibraryItem> = {}) =>
  ({ id: 1, title: "Clip", filename: "clip.mp4", tags: [], generateNfo: false, activeDownloadId: null, downloadedAt: "2026-01-01T00:00:00Z", ...over }) as unknown as LibraryItem

// A tap = touch pointerdown + pointerup (a mouse click would first open it by hover and then toggle it shut).
const tap = (el: Element) => userEvent.pointer([{ keys: "[TouchA>]", target: el }, { keys: "[/TouchA]", target: el }])

// Taps an info icon by its name and returns the popover's text, so a test checks what the icon actually says.
async function openInfo(name: string) {
  await tap(screen.getByRole("button", { name }))
  return (await screen.findByRole("dialog", { name })).textContent
}

describe("Edit dialog (LB-01, LB-02, LB-04)", () => {
  it("has no description; the filename and metadata-tag notes sit behind info icons", async () => {
    renderUi(<EditLibraryItemDialog item={item({ originalUrl: "https://example.com/v" })} open onOpenChange={() => {}} />)
    const dialog = screen.getByRole("dialog", { name: "Edit" })
    expect(dialog).not.toHaveAttribute("aria-describedby")
    expect(screen.queryByText(/renames the actual media file/)).toBeNull()
    expect(screen.queryByText(/own metadata tags on save/)).toBeNull()

    expect(await openInfo("About Filename")).toBe("Renames the media file and thumbnail on disk; the extension is kept.")
    await userEvent.keyboard("{Escape}")
    expect(await openInfo("About File Metadata")).toBe(
      "Title, Artist, Year, Season # and Sequence # are also written into the file's metadata tags.",
    )
  })

  it("shows the Original URL icon only when the item has no saved URL", async () => {
    renderUi(<EditLibraryItemDialog item={item({ originalUrl: "https://example.com/v" })} open onOpenChange={() => {}} />)
    // Sentinel: the dialog's other field icons are there, so the missing one is a real absence.
    expect(screen.getByRole("button", { name: "About Filename" })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "About Original URL" })).toBeNull()
    expect(screen.queryByText(/Setting a URL/)).toBeNull()
  })

  it("explains what a URL enables when there is none", async () => {
    renderUi(<EditLibraryItemDialog item={item({ originalUrl: undefined })} open onOpenChange={() => {}} />)
    expect(screen.queryByText(/Setting a URL/)).toBeNull()
    expect(await openInfo("About Original URL")).toBe("Setting a URL enables Refresh Metadata and Redownload.")
  })

  it("Escape closes the open popover first and only then the dialog", async () => {
    const onOpenChange = vi.fn()
    renderUi(<EditLibraryItemDialog item={item()} open onOpenChange={onOpenChange} />)
    await openInfo("About Filename")
    await userEvent.keyboard("{Escape}")
    expect(screen.queryByRole("dialog", { name: "About Filename" })).toBeNull()
    expect(onOpenChange).not.toHaveBeenCalled()
    await userEvent.keyboard("{Escape}")
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })
})

describe("Edit sequence dialog (LB-17)", () => {
  it("explains the gap rule behind an icon next to the title", async () => {
    selection.items = [item({ sequenceNumber: 1 })]
    renderUi(<EditSequenceDialog open onOpenChange={() => {}} />)
    const dialog = screen.getByRole("dialog", { name: /^Edit sequence — 1 selected file/ })
    expect(dialog).not.toHaveAttribute("aria-describedby")
    expect(screen.queryByText(/Drag, use the arrows/)).toBeNull()
    expect(await openInfo("About Edit sequence")).toBe(
      "Gaps stay as they are unless you fill or resize them; only changed numbers are saved.",
    )
  })
})

describe.each([
  { name: "Add to compare list (LB-08)", ui: () => <AddToCompareListDialog open onOpenChange={() => {}} />, title: "Add to compare list", gone: /pick up to 6/ },
  { name: "Generate NFO (LB-10)", ui: () => <BulkSetGenerateNfoDialog open onOpenChange={() => {}} />, title: "Generate NFO", gone: /kept in sync/ },
])("$name: deleted description", ({ ui, title, gone }) => {
  it("is still named by its title, has no aria-describedby, and logs no Radix description warning", () => {
    selection.items = [item()]
    const warn = vi.spyOn(console, "warn")
    const error = vi.spyOn(console, "error")
    renderUi(ui())
    // Sentinel: the dialog rendered its file list, so the effects that would warn have run.
    expect(screen.getByTestId("preview-row")).toHaveTextContent("Clip")
    const dialog = screen.getByRole("dialog", { name: title })
    expect(dialog).not.toHaveAttribute("aria-describedby")
    expect(screen.queryByText(gone)).toBeNull()
    const logged = [...warn.mock.calls, ...error.mock.calls].map((args) => args.map(String).join(" "))
    expect(logged.filter((line) => /Description|aria-describedby/.test(line))).toEqual([])
  })
})

describe("Choose a thumbnail (LB-22)", () => {
  it("states the range only", () => {
    renderUi(<ThumbnailPickerDialog item={item({ duration: 100 })} open onOpenChange={() => {}} options={{ count: 6, low: 10, high: 50 }} />)
    expect(screen.getByRole("dialog", { name: "Choose a thumbnail" })).toHaveAccessibleDescription("6 frames from 10%–50% of the video (0:10–0:50).")
  })

  it("falls back to 'across the video' without a custom range", () => {
    renderUi(<ThumbnailPickerDialog item={item()} open onOpenChange={() => {}} options={undefined} />)
    expect(screen.getByRole("dialog", { name: "Choose a thumbnail" })).toHaveAccessibleDescription(/^\d+ frames from across the video\.$/)
  })
})

describe("Pick exact frame (LB-23)", () => {
  it("states the window only", () => {
    trimFrames.data = { frames: [], truncated: false, totalFrames: 0 }
    renderUi(<TrimFramePickerDialog item={item()} open onOpenChange={() => {}} windowStart={1} windowEnd={2.5} onPick={() => {}} />)
    expect(screen.getByRole("dialog", { name: "Pick exact frame" })).toHaveAccessibleDescription("Frames from 0:01.000 to 0:02.500.")
  })
})

describe("Frame match (LB-25)", () => {
  it("keeps the running text and says only where the frame was found when done", () => {
    frameMatch.start.mockReset()
    frameMatch.statuses = { job1: { state: "done", imageBase64: "a", referenceImageBase64: "b", timestampSeconds: 83, score: 1 } }
    renderUi(<FrameMatchDialog item={item()} mode={"url" as never} open onOpenChange={() => {}} />)
    expect(screen.getByRole("dialog", { name: "Finding matching frame" })).toHaveAccessibleDescription(
      "Scanning the video for a frame close to this thumbnail. This can take a minute or two for longer videos.",
    )
    const opts = frameMatch.start.mock.calls.at(-1)?.[1] as { onSuccess?: (res: { jobId: string }) => void }
    act(() => opts.onSuccess?.({ jobId: "job1" }))
    expect(screen.getByRole("dialog", { name: "Match found" })).toHaveAccessibleDescription("Found at 1:23.")
  })
})

describe("Sharpen confirmation (LB-12 follow-up)", () => {
  it("names the real button and where it is", async () => {
    selection.items = [item()]
    renderUi(<BulkEnhanceThumbnailsDialog mode="sharpen" open onOpenChange={() => {}} />)
    const dialog = await screen.findByRole("alertdialog")
    expect(dialog).toHaveAccessibleDescription(
      "A denoise/detail pass (no upscaling) via your Stable Diffusion WebUI, run in the background — progress on the AI Enhancement page. Revert with Keep Original in Compare (AI Enhancement page), unless Auto-approve enhanced thumbnails is on. Items without a thumbnail and image items are left out.",
    )
  })
})
