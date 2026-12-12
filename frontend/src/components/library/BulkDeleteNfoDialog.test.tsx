import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { bodyOf, callsTo, mockFetch } from "@/test/mockApi"
import type { LibraryItem } from "@/types/api"
import { BulkDeleteNfoDialog } from "./BulkDeleteNfoDialog"

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }))
vi.mock("sonner", () => ({ toast }))
const clear = vi.fn()
vi.mock("./SelectionContext", () => ({
  useSelection: () => ({ selectedItems: new Map([1, 2, 3].map((id) => [id, { id, title: `Item ${id}` } as LibraryItem])), selectedCollectionIds: new Set(), clear }),
}))
vi.mock("@/hooks/useCollections", () => ({ useCollections: () => ({ data: [] }) }))
vi.mock("./LibraryItemPreviewRow", () => ({ LibraryItemPreviewRow: ({ item }: { item: LibraryItem }) => <div>{item.title}</div> }))

beforeEach(() => vi.clearAllMocks())

const URL = "/library/bulk-delete-nfo"
const COUNTS = { deleted: 2, noneFound: 0, skipped: 0, flagDisabled: 0 }

function setup(body: unknown = COUNTS, status = 200) {
  const fetch = mockFetch(() => ({ status, body }))
  const onOpenChange = vi.fn()
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } })
  const ui = (open: boolean) => (
    <QueryClientProvider client={client}>
      <BulkDeleteNfoDialog open={open} onOpenChange={onOpenChange} />
    </QueryClientProvider>
  )
  const view = render(ui(true))
  return { fetch, onOpenChange, reopen: () => (view.rerender(ui(false)), view.rerender(ui(true))) }
}

const box = () => screen.getByRole("checkbox", { name: "Also turn off Generate NFO for these items" })
const confirm = () => userEvent.click(screen.getByRole("button", { name: "Delete" }))

describe("BulkDeleteNfoDialog", () => {
  it("shows the count and the selection, ticked by default, and sends nothing until confirmed", () => {
    const { fetch } = setup()
    expect(screen.getByRole("alertdialog").textContent).toContain("Delete the NFO files of 3 selected items?")
    expect(screen.getByText("Item 2")).toBeInTheDocument()
    expect(box()).toBeChecked()
    expect(fetch).not.toHaveBeenCalled()
  })

  it("sends the selection with the toggle off request and reports the counts", async () => {
    const { fetch, onOpenChange } = setup({ deleted: 1, noneFound: 1, skipped: 1, flagDisabled: 2 })
    await confirm()
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(bodyOf(callsTo(fetch, URL)[0]!)).toEqual({ itemIds: [1, 2, 3], disableGenerateNfo: true })
    expect(toast.success).toHaveBeenCalledWith("Deleted 1 NFO file (1 had none, 1 skipped). Generate NFO turned off for 2")
    expect(clear).toHaveBeenCalled()
  })

  it("leaves the toggle alone when unticked, and is ticked again the next time it opens", async () => {
    const { fetch, onOpenChange, reopen } = setup()
    await userEvent.click(box())
    expect(box()).not.toBeChecked()
    await confirm()
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(bodyOf(callsTo(fetch, URL)[0]!)).toEqual({ itemIds: [1, 2, 3], disableGenerateNfo: false })
    expect(toast.success).toHaveBeenCalledWith("Deleted 2 NFO files")
    reopen()
    expect(box()).toBeChecked()
  })

  it("stays open with the selection kept when the request is refused", async () => {
    const { onOpenChange } = setup({ error: "item is busy" }, 409)
    await confirm()
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Failed to delete NFO files: item is busy"))
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(clear).not.toHaveBeenCalled()
  })
})
