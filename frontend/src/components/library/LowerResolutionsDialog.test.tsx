import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { bodyOf, callsTo, mockFetch } from "@/test/mockApi"
import type { LibraryItem } from "@/types/api"
import { LowerResolutionsDialog } from "./LowerResolutionsDialog"

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn(), loading: vi.fn() }))
vi.mock("sonner", () => ({ toast }))
beforeEach(() => vi.clearAllMocks())

const video = (id: number, resolution: string, tiers: number[] = []) =>
  ({
    id, filename: "a.mp4", path: "a.mp4", mediaType: "video", status: "completed", resolution, duration: 600, fileSizeBytes: null,
    tiers: tiers.map((height) => ({ height, width: height, sizeBytes: 1 })),
  }) as unknown as LibraryItem

function setup(items: LibraryItem[]) {
  const fetch = mockFetch(() => ({ status: 202, body: { queued: 1, items: 1, skippedExisting: 0, skippedTooSmall: 0, skippedIneligible: 0, skippedDownloading: 0, reasons: [] } }))
  const onOpenChange = vi.fn()
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { mutations: { retry: false } } })}>
      <LowerResolutionsDialog items={items} ids={items.map((i) => i.id)} open onOpenChange={onOpenChange} />
    </QueryClientProvider>,
  )
  return { fetch, onOpenChange, user: userEvent.setup() }
}

const card = (name: RegExp) => screen.getByRole("radio", { name })
const generateButton = () => screen.getByRole("button", { name: /^Generate \d+ file/ })

describe("LowerResolutionsDialog", () => {
  it("shows what each preset would create, with an estimate, and sends the default", async () => {
    const audio = { ...video(3, ""), mediaType: "audio" } as LibraryItem
    const { fetch, onOpenChange, user } = setup([video(1, "1920x1080"), video(2, "720x1280"), audio])
    expect(screen.getByRole("dialog").textContent).toContain("2 videos selected (1 other item skipped)")
    expect(card(/^Balanced/)).toBeChecked()
    expect(card(/^Balanced/).closest("label")!.textContent).toMatch(/720p \+ 480p · 3 files · ≈ [\d.]+ MB/)
    expect(card(/^Phone/).closest("label")!.textContent).toMatch(/480p · 2 files · ≈/)
    expect(card(/^Everything/).closest("label")!.textContent).toMatch(/5 files/)
    expect(generateButton()).toHaveTextContent("Generate 3 files")

    await user.click(generateButton())
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(bodyOf(callsTo(fetch, "/library/bulk-tiers")[0]!)).toEqual({ ids: [1, 2, 3], collectionIds: [], heights: [720, 480], quality: "balanced" })
  })

  it("disables a preset with nothing to create and says why", () => {
    setup([video(1, "854x480")])
    expect(card(/^Phone/)).toBeDisabled()
    expect(card(/^Balanced/)).toBeDisabled()
    expect(card(/^Balanced/).closest("label")!.textContent).toContain("all selected videos are already at or below 480p")
    // The next preset that creates something is selected instead.
    expect(card(/^Everything/)).toBeChecked()
    expect(generateButton()).toHaveTextContent("Generate 1 file")
  })

  it("says already generated, and cannot generate when nothing is left", () => {
    setup([video(1, "1280x720", [480, 360])])
    expect(card(/^Balanced/).closest("label")!.textContent).toContain("nothing to create")
    expect(card(/^Phone/).closest("label")!.textContent).toContain("already generated")
    expect(screen.getByRole("button", { name: "Generate 0 files" })).toBeDisabled()
  })

  it("Custom expands to toggle pills with their counts", async () => {
    const { fetch, user } = setup([video(1, "1920x1080"), video(2, "854x480")])
    expect(screen.queryByRole("group", { name: "Custom resolutions" })).toBeNull()
    await user.click(card(/^Custom/))
    const pills = screen.getByRole("group", { name: "Custom resolutions" })
    expect(pills.textContent).toBe("720p1 of 2480p1 of 2360p2 of 2")
    expect(screen.getByRole("button", { name: "720p" })).toHaveAttribute("aria-pressed", "true")
    await user.click(screen.getByRole("button", { name: "720p" }))
    await user.click(screen.getByRole("button", { name: "360p" }))
    expect(generateButton()).toHaveTextContent("Generate 3 files")
    await user.click(generateButton())
    await waitFor(() => expect(callsTo(fetch, "/library/bulk-tiers")).toHaveLength(1))
    expect(bodyOf(callsTo(fetch, "/library/bulk-tiers")[0]!)).toMatchObject({ heights: [480, 360] })
  })

  it("remembers the quality", async () => {
    localStorage.setItem("packrat:tiers-quality", "smaller")
    const { fetch, user } = setup([video(1, "1920x1080")])
    expect(screen.getByRole("combobox", { name: "Quality" })).toHaveTextContent("Smaller")
    await user.click(generateButton())
    await waitFor(() => expect(callsTo(fetch, "/library/bulk-tiers")).toHaveLength(1))
    expect(bodyOf(callsTo(fetch, "/library/bulk-tiers")[0]!)).toMatchObject({ quality: "smaller" })
  })
})
