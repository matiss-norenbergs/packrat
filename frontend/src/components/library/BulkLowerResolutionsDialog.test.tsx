import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { bodyOf, callsTo, mockFetch } from "@/test/mockApi"
import type { LibraryItem } from "@/types/api"
import { BulkLowerResolutionsDialog } from "./BulkLowerResolutionsDialog"

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }))
vi.mock("sonner", () => ({ toast }))
const clear = vi.fn()
const tiers = (...heights: number[]) => heights.map((height) => ({ height, width: height, sizeBytes: 1 }))
vi.mock("./SelectionContext", () => ({
  useSelection: () => ({
    selectedItems: new Map(
      [tiers(720, 480), tiers(480), []].map((t, i) => [i + 1, { id: i + 1, title: `Item ${i + 1}`, tiers: t } as LibraryItem]),
    ),
    selectedCollectionIds: new Set(),
    clear,
  }),
}))
vi.mock("@/hooks/useCollections", () => ({ useCollections: () => ({ data: [] }) }))
vi.mock("./LibraryItemPreviewRow", () => ({ LibraryItemPreviewRow: ({ item }: { item: LibraryItem }) => <div>{item.title}</div> }))

beforeEach(() => vi.clearAllMocks())

describe("BulkLowerResolutionsDialog", () => {
  it("confirms how many videos and copies, then deletes them", async () => {
    const fetch = mockFetch(() => ({ status: 200, body: { deleted: 3 } }))
    const onOpenChange = vi.fn()
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { mutations: { retry: false } } })}>
        <BulkLowerResolutionsDialog mode="delete" open onOpenChange={onOpenChange} />
      </QueryClientProvider>,
    )
    const text = screen.getByRole("alertdialog").textContent
    expect(text).toContain("Delete the lower resolutions of 2 videos?")
    expect(text).toContain("3 copies are removed")
    expect(fetch).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole("button", { name: "Delete" }))
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(bodyOf(callsTo(fetch, "/library/bulk-delete-tiers")[0]!)).toEqual({ ids: [1, 2, 3], collectionIds: [] })
    expect(clear).toHaveBeenCalled()
  })
})
