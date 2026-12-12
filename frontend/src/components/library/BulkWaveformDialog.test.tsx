import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { bodyOf, callsTo, mockFetch } from "@/test/mockApi"
import type { LibraryItem } from "@/types/api"
import { BulkWaveformDialog } from "./BulkWaveformDialog"

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }))
vi.mock("sonner", () => ({ toast }))
const clear = vi.fn()
vi.mock("./SelectionContext", () => ({
  useSelection: () => ({ selectedItems: new Map([1, 2, 3].map((id) => [id, { id, title: `Item ${id}` } as LibraryItem])), selectedCollectionIds: new Set(), clear }),
}))
vi.mock("@/hooks/useCollections", () => ({ useCollections: () => ({ data: [] }) }))
vi.mock("./LibraryItemPreviewRow", () => ({ LibraryItemPreviewRow: ({ item }: { item: LibraryItem }) => <div>{item.title}</div> }))

beforeEach(() => vi.clearAllMocks())

function setup(mode: "generate" | "delete", body: unknown) {
  const fetch = mockFetch(() => ({ status: 200, body }))
  const onOpenChange = vi.fn()
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { mutations: { retry: false } } })}>
      <BulkWaveformDialog mode={mode} open onOpenChange={onOpenChange} />
    </QueryClientProvider>,
  )
  return { fetch, onOpenChange }
}

describe("BulkWaveformDialog", () => {
  it("confirms the count, sends the selection to generate and says what was skipped", async () => {
    const { fetch, onOpenChange } = setup("generate", { queued: 1, skippedExisting: 2, skippedIneligible: 0 })
    expect(screen.getByRole("alertdialog").textContent).toContain("Generate waveforms for 3 selected items?")
    expect(fetch).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole("button", { name: "Generate" }))
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(bodyOf(callsTo(fetch, "/library/bulk-waveform")[0]!)).toEqual({ itemIds: [1, 2, 3] })
    expect(toast.success).toHaveBeenCalledWith("Queued 1 waveform. Skipped: 2 already had one.")
    expect(clear).toHaveBeenCalled()
  })

  it("confirms the count and deletes", async () => {
    const { fetch, onOpenChange } = setup("delete", { deleted: 2 })
    expect(screen.getByRole("alertdialog").textContent).toContain("Delete the waveforms of 3 selected items?")
    await userEvent.click(screen.getByRole("button", { name: "Delete" }))
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(bodyOf(callsTo(fetch, "/library/bulk-delete-waveform")[0]!)).toEqual({ itemIds: [1, 2, 3] })
    expect(toast.success).toHaveBeenCalledWith("Deleted 2 waveforms")
  })
})
