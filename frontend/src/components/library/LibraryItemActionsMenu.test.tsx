import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { bodyOf, callsTo, mockFetch } from "@/test/mockApi"
import type { LibraryItem } from "@/types/api"
import { LibraryItemActionsMenu } from "./LibraryItemActionsMenu"

beforeEach(() => {
  mockFetch((url) => {
    if (url.endsWith("/settings")) return { status: 200, body: { thumbnailEnhancementEnabled: true, featureCompareListEnabled: true, featureFrameMatchingEnabled: true } }
    if (url.includes("compare")) return { status: 200, body: [] }
    return { status: 200, body: [] }
  })
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }))
})

const item = (over: Partial<LibraryItem> = {}) =>
  ({ id: 1, title: "T", filename: "a.mp4", path: "m/a.mp4", mediaType: "video", status: "completed", originalUrl: "https://x/y", thumbnail: "t.jpg", generateNfo: true, nfoExists: true, tags: [], activeDownloadId: null, ...over }) as LibraryItem

async function openMenu(it: LibraryItem) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <LibraryItemActionsMenu item={it} />
    </QueryClientProvider>,
  )
  await userEvent.click(screen.getByRole("button"))
}

describe("LibraryItemActionsMenu", () => {
  it("keeps the 28px trigger by default and grows it on touch only when the host asks (the item page)", () => {
    const wrap = (ui: React.ReactNode) => (
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>
    )
    const { rerender } = render(wrap(<LibraryItemActionsMenu item={item()} />))
    expect(screen.getByRole("button", { name: "Actions" })).toHaveClass("h-7", "w-7")
    expect(screen.getByRole("button", { name: "Actions" }).className).not.toContain("pointer-coarse")
    rerender(wrap(<LibraryItemActionsMenu item={item()} triggerClassName="pointer-coarse:size-11" />))
    expect(screen.getByRole("button", { name: "Actions" })).toHaveClass("h-7", "w-7", "pointer-coarse:size-11")
  })

  it("shows only Copy URL, Metadata and Delete while the item is downloading", async () => {
    await openMenu(item({ status: "ghost", activeDownloadId: 3 }))
    const entries = (await screen.findAllByRole("menuitem")).map((e) => e.textContent?.trim())
    expect(entries).toEqual(["Copy URL", "Metadata", "Delete"])
    expect(screen.queryByRole("menuitem", { name: /edit/i })).toBeNull()
    expect(screen.queryByRole("menuitem", { name: /redownload|download now/i })).toBeNull()
    // No separator at the edges of the menu.
    const menu = screen.getByRole("menu")
    expect(menu.firstElementChild?.getAttribute("role")).not.toBe("separator")
    expect(menu.lastElementChild?.getAttribute("role")).not.toBe("separator")
  })

  describe("NFO › Delete File", () => {
    const openNfo = async (it: LibraryItem) => {
      await openMenu(it)
      await userEvent.click(await screen.findByRole("menuitem", { name: "NFO" }))
      await screen.findByRole("menuitem", { name: "View Contents" })
    }

    it.each([
      ["ticked", true],
      ["unticked", false],
    ])("confirms by name and posts a list of one to the bulk endpoint, box %s", async (_, ticked) => {
      const fetch = mockFetch((url) => ({ status: 200, body: url.endsWith("/bulk-delete-nfo") ? { deleted: 1, noneFound: 0, skipped: 0, flagDisabled: 0 } : [] }))
      await openNfo(item())
      await userEvent.click(screen.getByRole("menuitem", { name: "Delete File" }))
      const dialog = await screen.findByRole("alertdialog")
      expect(dialog.textContent).toContain('Delete the NFO file of "T"?')
      const box = screen.getByRole("checkbox", { name: "Also turn off Generate NFO for this item" })
      expect(box).toBeChecked()
      if (!ticked) await userEvent.click(box)
      await userEvent.click(screen.getByRole("button", { name: "Delete" }))
      await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
      const call = callsTo(fetch, "/library/bulk-delete-nfo")[0]!
      expect(call[1].method).toBe("POST")
      expect(bodyOf(call)).toEqual({ itemIds: [1], disableGenerateNfo: ticked })
    })

    it("is not offered for a ghost, which has no file", async () => {
      await openNfo(item({ status: "ghost" }))
      expect(screen.queryByRole("menuitem", { name: "Delete File" })).toBeNull()
    })
  })

  it("is the normal menu without an active download", async () => {
    await openMenu(item())
    const entries = (await screen.findAllByRole("menuitem")).map((e) => e.textContent?.trim())
    expect(entries).toContain("Edit")
    expect(entries).toContain("Move")
    expect(entries).toContain("Redownload")
  })
})
