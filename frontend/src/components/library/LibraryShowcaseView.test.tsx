import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { TooltipProvider } from "@/components/ui/tooltip"
import { installLayoutMock } from "@/test/layoutMock"
import type { LayoutMock } from "@/test/layoutMock"
import { trackClient } from "@/test/clients"
import { settleQueries } from "@/test/settle"
import type { LibraryItem } from "@/types/api"
import { LibraryShowcaseView } from "./LibraryShowcaseView"
import { LibraryToolbar } from "./LibraryToolbar"
import { LibrarySortProvider } from "./LibrarySortContext"
import { RevealAllProvider } from "./RevealAllContext"
import { SelectionProvider } from "./SelectionContext"

// Radix Select helpers jsdom lacks.
Element.prototype.scrollIntoView ??= () => {}
Element.prototype.hasPointerCapture ??= () => false
Element.prototype.releasePointerCapture ??= () => {}

let settings: Record<string, unknown>
let fetchMock: ReturnType<typeof vi.fn>
let layout: LayoutMock
const PAGE = 50
let total = 120

const item = (id: number) =>
  ({
    id,
    title: `Item ${id}`,
    filename: `f${id}.mp4`,
    path: `m/f${id}.mp4`,
    mediaType: "video",
    status: "completed",
    originalUrl: "https://x/y",
    thumbnail: `t${id}.jpg`,
    blurred: false,
    tags: [],
    galleryCount: 0,
    activeDownloadId: null,
  }) as unknown as LibraryItem

function respond(body: unknown) {
  return { ok: true, status: 200, statusText: "200", headers: { get: () => null }, json: async () => body }
}

beforeEach(() => {
  settings = { libraryView: "showcase", libraryPaginationEnabled: false, libraryPageSize: 24 }
  total = 120
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "PATCH") return respond(settings)
    if (url.endsWith("/auth/table-layouts")) return respond({ layouts: {} })
    if (url.includes("/library?")) {
      const page = Number(new URL(url, "http://x").searchParams.get("page"))
      const size = Math.min(PAGE, total - (page - 1) * PAGE)
      return respond({ items: Array.from({ length: size }, (_, i) => item((page - 1) * PAGE + i + 1)), total })
    }
    if (url.endsWith("/settings")) return respond(settings)
    if (url.endsWith("/collections") || url.endsWith("/tags") || url.endsWith("/artists")) return respond([])
    return respond({})
  })
  vi.stubGlobal("fetch", fetchMock)
  layout = installLayoutMock({ viewportWidth: 1280, viewportHeight: 700, rowHeight: () => 304 })
})
afterEach(() => layout.restore())

const libraryCalls = () => fetchMock.mock.calls.filter(([url]) => String(url).includes("/library?"))
const paramsOf = (call: unknown[]) => new URL(String(call[0]), "http://x").searchParams
const cards = (c: HTMLElement) => c.querySelectorAll('[data-slot="card"]')

function renderShowcase() {
  return render(
    <QueryClientProvider client={trackClient(new QueryClient({ defaultOptions: { queries: { retry: false } } }))}>
      <MemoryRouter>
        <TooltipProvider>
          <LibrarySortProvider>
            <RevealAllProvider>
              <SelectionProvider>
                <LibraryShowcaseView />
              </SelectionProvider>
            </RevealAllProvider>
          </LibrarySortProvider>
        </TooltipProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe.each([
  ["pagination off", { libraryPaginationEnabled: false, libraryPageSize: 24 }],
  ["pagination on with another page size", { libraryPaginationEnabled: true, libraryPageSize: 200 }],
])("LibraryShowcaseView with %s", (_name, saved) => {
  it("always requests page 1, pageSize=50 and the gallery previews, and shows the pagination footer", async () => {
    settings = { libraryView: "showcase", ...saved }
    renderShowcase()
    expect(await screen.findByText("120 items")).toBeInTheDocument()
    const calls = libraryCalls()
    expect(calls.length).toBeGreaterThan(0)
    for (const call of calls) {
      const p = paramsOf(call)
      expect([p.get("page"), p.get("pageSize"), p.get("include")]).toEqual(["1", "50", "galleryPreview"])
    }
    expect(screen.getByRole("button", { name: "3" })).toBeInTheDocument()
  })

  it("the page buttons request the next page, still 50 per page", async () => {
    settings = { libraryView: "showcase", ...saved }
    const user = userEvent.setup()
    renderShowcase()
    await screen.findByText("120 items")
    await user.click(screen.getByRole("button", { name: "2" }))
    await waitFor(() => expect(libraryCalls().some((c) => paramsOf(c).get("page") === "2")).toBe(true))
    const p = paramsOf(libraryCalls().find((c) => paramsOf(c).get("page") === "2")!)
    expect([p.get("pageSize"), p.get("include")]).toEqual(["50", "galleryPreview"])
  })
})

describe("LibraryShowcaseView windowing", () => {
  it("mounts only the cards near the window, one per row, and follows the scroll", async () => {
    const { container } = renderShowcase()
    await screen.findByText("120 items")
    await settleQueries()
    const mounted = cards(container).length
    // 50 items on the page, a 700 px window and 304 px rows: a handful, not fifty.
    expect(mounted).toBeGreaterThan(0)
    expect(mounted).toBeLessThan(15)
    expect(screen.getByText("Item 1")).toBeInTheDocument()
    expect(screen.queryByText("Item 50")).toBeNull()
    // each windowed row holds exactly one card
    expect(container.querySelectorAll("[data-first-item]")).toHaveLength(mounted)

    act(() => layout.scrollTo(screen.getByTestId("library-scroll"), 49 * (304 + 16)))
    expect(await screen.findByText("Item 50")).toBeInTheDocument()
    expect(screen.queryByText("Item 1")).toBeNull()
  })
})

describe("the display settings cog", () => {
  function renderToolbar() {
    return render(
      <QueryClientProvider client={trackClient(new QueryClient({ defaultOptions: { queries: { retry: false } } }))}>
        <MemoryRouter>
          <TooltipProvider>
            <LibrarySortProvider>
              <SelectionProvider>
                <LibraryToolbar />
              </SelectionProvider>
            </LibrarySortProvider>
          </TooltipProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    )
  }
  const patches = () => fetchMock.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === "PATCH")

  it("disables the pagination controls with a note while Showcase is chosen, and leaves the saved pagination alone", async () => {
    settings = { libraryView: "grid", libraryPaginationEnabled: true, libraryPageSize: 96 }
    const user = userEvent.setup()
    renderToolbar()
    await user.click(await screen.findByRole("button", { name: "Library display settings" }))
    const pagination = await screen.findByRole("combobox", { name: "Pagination" })
    expect(pagination).toBeEnabled()
    expect(screen.queryByText(/Showcase always shows/)).toBeNull()

    await user.click(screen.getByRole("button", { name: "Showcase" }))
    expect(pagination).toBeDisabled()
    expect(screen.getByText("Showcase always shows 50 per page.")).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Apply" }))
    await waitFor(() => expect(patches()).toHaveLength(1))
    expect(JSON.parse(String((patches()[0][1] as RequestInit).body))).toEqual({ libraryView: "showcase" })
  })

  it("enables them again when another view is chosen", async () => {
    settings = { libraryView: "showcase", libraryPaginationEnabled: false }
    const user = userEvent.setup()
    renderToolbar()
    await user.click(await screen.findByRole("button", { name: "Library display settings" }))
    const pagination = await screen.findByRole("combobox", { name: "Pagination" })
    expect(pagination).toBeDisabled()
    await user.click(screen.getByRole("button", { name: "Grid" }))
    expect(pagination).toBeEnabled()
    expect(screen.queryByText(/Showcase always shows/)).toBeNull()
  })
})
