import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { RouterProvider, createMemoryRouter, Outlet } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { LibraryReturnProvider } from "@/components/library/LibraryReturnProvider"
import { LibrarySortProvider } from "@/components/library/LibrarySortContext"
import { RevealAllProvider } from "@/components/library/RevealAllContext"
import { TooltipProvider } from "@/components/ui/tooltip"
import { trackClient } from "@/test/clients"
import { installLayoutMock, type LayoutMock } from "@/test/layoutMock"
import { mockFetch } from "@/test/mockApi"
import { settleQueries } from "@/test/settle"
import type { LibraryItem } from "@/types/api"
import { LibraryItemPage } from "./LibraryItemPage"
import { LibraryPage } from "./LibraryPage"

// jsdom lays nothing out: `installLayoutMock` answers what windowing needs, and on top of it the cells are given a
// geometry (one column of 100px cells) and `scrollTop` fires `scroll` as in a browser.
const CELL = 100

// Ghost items: their item page is the light one with a "Back to Library" link, which is the link under test.
const item = (id: number) =>
  ({
    id,
    title: `Title ${id}`,
    filename: `file${id}.mp4`,
    path: `media/file${id}.mp4`,
    collectionId: null,
    collectionName: null,
    artistName: null,
    uploader: null,
    year: null,
    duration: 60,
    seasonNumber: null,
    sequenceNumber: null,
    fileSizeBytes: null,
    downloadedAt: "2026-03-05T10:00:00Z",
    mediaType: "video",
    status: "ghost",
    thumbnail: null,
    thumbnailSmallPath: null,
    blurred: false,
    tags: [],
  }) as unknown as LibraryItem

let view: string
let paginated: boolean
let total: number
let ids: number[]
let savedSort: { key: string; dir: string } | null
let fetchMock: ReturnType<typeof mockFetch>

const CONTAINERS = '[data-testid="library-scroll"], [data-slot="table-container"]'
const cellsOf = (container: Element) => {
  if (container.getAttribute("data-slot") === "table-container") return Array.from(container.querySelectorAll("tr[data-row-id]"))
  const grid = container.firstElementChild
  const rows = grid?.querySelector(":scope > [data-first-item]") ? Array.from(grid.children) : grid ? [grid] : []
  return rows.flatMap((row) => Array.from(row.children))
}
const scroller = () => document.querySelector<HTMLElement>(CONTAINERS)!
/** The cell's position among all cells, counting the ones a windowed list has not mounted. */
const positionOf = (container: Element, cell: Element) => {
  const windowedRow = cell.getAttribute("data-index") ?? cell.parentElement?.getAttribute("data-first-item")
  return windowedRow != null ? Number(windowedRow) : cellsOf(container).indexOf(cell)
}

/** Where a table row starts, as a browser lays it out: below the windowed body's spacer rows and the rows before it. */
const tableRowTop = (row: Element) => {
  let top = 0
  for (let el = row.previousElementSibling; el; el = el.previousElementSibling) {
    top += el.hasAttribute("data-windowed-spacer") ? parseFloat((el as HTMLElement).style.height) : CELL
  }
  return top
}

let layout: LayoutMock
const scrollTops = new WeakMap<Element, number>()
function mockGeometry() {
  layout = installLayoutMock({ viewportWidth: 500, rowHeight: () => CELL })
  Object.defineProperty(HTMLElement.prototype, "scrollTop", {
    configurable: true,
    get(this: HTMLElement) {
      return scrollTops.get(this) ?? 0
    },
    set(this: HTMLElement, top: number) {
      if (scrollTops.get(this) === top) return
      scrollTops.set(this, top)
      this.dispatchEvent(new Event("scroll"))
    },
  })
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const container = this.closest(CONTAINERS)
    const cell = container && cellsOf(container).includes(this)
    // A windowed grid row says where it is (the virtualizer's offset, gaps included); the region pads it by 4px.
    const moved = cell ? /translateY\((-?[\d.]+)px\)/.exec((this.parentElement as HTMLElement).style.transform) : null
    const laidOut = () => (this.tagName === "TR" ? tableRowTop(this) : positionOf(container!, this) * CELL)
    const top = cell ? (moved ? Number(moved[1]) + 4 : laidOut()) - container.scrollTop : 0
    const height = cell ? CELL : 0
    return { x: 0, y: top, top, left: 0, right: 0, bottom: top + height, width: 0, height, toJSON: () => ({}) }
  })
}

beforeEach(() => {
  view = "grid"
  paginated = false
  total = 100
  ids = Array.from({ length: 20 }, (_, i) => i + 1)
  savedSort = null
  fetchMock = mockFetch((url) => {
    if (url.includes("/library?")) return { status: 200, body: { items: ids.map(item), total } }
    const one = /\/library\/(\d+)$/.exec(url)
    if (one) return { status: 200, body: item(Number(one[1])) }
    if (url.endsWith("/settings")) return { status: 200, body: { libraryView: view, libraryPaginationEnabled: paginated, libraryPageSize: 24 } }
    if (url.endsWith("/auth/table-layouts")) return { status: 200, body: { layouts: savedSort ? { library: { v: 1, sort: savedSort } } : {} } }
    if (url.endsWith("/collections") || url.endsWith("/tags") || url.endsWith("/artists") || url.includes("/compare")) return { status: 200, body: [] }
    if (url.endsWith("/library/facets")) return { status: 200, body: { years: [] } }
    return { status: 200, body: {} }
  })
  mockGeometry()
})
afterEach(() => {
  vi.restoreAllMocks()
  layout.restore()
  delete (HTMLElement.prototype as { scrollTop?: number }).scrollTop
})

function renderApp(at = "/library") {
  const client = trackClient(new QueryClient({ defaultOptions: { queries: { retry: false } } }))
  const router = createMemoryRouter(
    [
      {
        element: (
          <RevealAllProvider clearOnNavigate>
            <LibrarySortProvider>
              <LibraryReturnProvider>
                <main>
                  <Outlet />
                </main>
              </LibraryReturnProvider>
            </LibrarySortProvider>
          </RevealAllProvider>
        ),
        children: [
          { path: "/library", element: <LibraryPage /> },
          { path: "/library/:id", element: <LibraryItemPage /> },
          { path: "/other", element: <p>Other page</p> },
        ],
      },
    ],
    { initialEntries: ["/other", at], initialIndex: 1 },
  )
  render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <RouterProvider router={router} />
      </TooltipProvider>
    </QueryClientProvider>,
  )
  return router
}

type Router = ReturnType<typeof renderApp>
const go = async (router: Router, to: string | number, state?: unknown) =>
  act(async () => {
    await (typeof to === "number" ? router.navigate(to) : router.navigate(to, { state }))
  })
/** What following a card does (`useNavigateFromHere`, covered by its own test). */
const openItem = (router: Router, id = 5) => {
  const { pathname, search, key } = router.state.location
  return go(router, `/library/${id}`, { from: `${pathname}${search}`, fromKey: key })
}
const itemShown = () => screen.findByRole("link", { name: "Back to Library" })
/** The items are on screen (a windowed list mounts only some of them). */
const rendered = async () => {
  await waitFor(() => expect(cellsOf(scroller()).some((cell) => cell.textContent?.includes("Title "))).toBe(true))
}
/** Several animation frames: long enough for a restore, if one had been going to happen. */
const frames = async (n = 12) => {
  for (let i = 0; i < n; i++) await act(() => new Promise((resolve) => requestAnimationFrame(() => resolve(undefined))))
}
const scrollTo = (top: number) => {
  scroller().scrollTop = top
}
const libraryRequests = () => fetchMock.mock.calls.map(([url]) => String(url)).filter((url) => url.includes("/library?"))
const pageOf = (url: string) => new URL(url, "http://x").searchParams.get("page")

describe.each(["grid", "folders", "list", "showcase"])("returning to the %s view", (name) => {
  beforeEach(() => {
    view = name
  })

  it.each([false, true])("restores the scroll position on browser Back (pagination %s)", async (on) => {
    paginated = on
    const router = renderApp()
    await rendered()
    scrollTo(730)
    await openItem(router)
    await itemShown()
    await go(router, -1)
    await rendered()
    await waitFor(() => expect(scroller().scrollTop).toBe(730))
  })

  it("restores it through the item page's back link, after moving to another item there", async () => {
    const router = renderApp()
    await rendered()
    scrollTo(730)
    await openItem(router, 5)
    await itemShown()
    // A strip tile forwards the state to the next item.
    await go(router, "/library/6", router.state.location.state)
    await itemShown()
    await userEvent.click(await itemShown())
    await rendered()
    await waitFor(() => expect(scroller().scrollTop).toBe(730))
  })

  it("starts at the top when arriving any other way", async () => {
    const router = renderApp()
    await rendered()
    scrollTo(730)
    await openItem(router)
    await itemShown()
    // The sidebar link: the same URL, without the back link's state.
    await go(router, "/library")
    await rendered()
    await frames()
    expect(scroller().scrollTop).toBe(0)

    // Browser Back from another page, onto an entry that was left long ago.
    scrollTo(400)
    await go(router, "/other")
    await go(router, -1)
    await rendered()
    await frames()
    expect(scroller().scrollTop).toBe(0)
  })
})

describe("returning to the Library", () => {
  it("keeps the item at the top in place when the list changed meanwhile", async () => {
    const router = renderApp()
    await rendered()
    scrollTo(730) // item 8, 30px above the top
    await openItem(router)
    await itemShown()
    ids = [99, ...ids] // a new download arrives at the top
    await go(router, -1)
    await rendered()
    await waitFor(() => expect(scroller().scrollTop).toBe(830))
  })

  it.each(["grid", "folders", "list", "showcase"])("restores a long, windowed %s view", async (name) => {
    view = name
    ids = Array.from({ length: 600 }, (_, i) => i + 1)
    total = 600
    const router = renderApp()
    await rendered()
    const topItem = () => cellsOf(scroller()).find((cell) => cell.getBoundingClientRect().bottom > 0)
    // The table loads its windowed body on demand and shows the first rows plainly meanwhile: scrolling those proves nothing.
    if (name === "list") await waitFor(() => expect(scroller().querySelector("[data-windowed-spacer]")).not.toBeNull())
    // Within the list in every view: rows not yet measured count at the table's smaller estimate, and nothing here clamps the scroll.
    scrollTo(20_030)
    // Let the newly mounted rows be measured (that moves them), then the item must be the one across the top edge.
    await frames()
    await waitFor(() => expect(topItem()?.getBoundingClientRect().top).toBeLessThanOrEqual(0))
    expect(topItem()!.getBoundingClientRect().top).toBeGreaterThan(-CELL * 2)
    const title = /Title \d+/.exec(topItem()!.textContent!)![0]
    const offset = topItem()!.getBoundingClientRect().top
    expect(title).not.toBe("Title 1")
    expect(cellsOf(scroller()).length).toBeLessThan(100)

    await openItem(router)
    await itemShown()
    await go(router, -1)
    await rendered()
    await waitFor(() => {
      expect(topItem()?.textContent).toContain(title)
      expect(Math.abs(topItem()!.getBoundingClientRect().top - offset)).toBeLessThan(1)
    })
  })

  it("goes to the top when the sidebar link is followed while already on the Library", async () => {
    const router = renderApp()
    await rendered()
    scrollTo(730)
    await go(router, "/library", { startAtTop: true })
    expect(scroller().scrollTop).toBe(0)
  })

  it("leaves the position alone once the user has touched the page", async () => {
    const router = renderApp()
    await rendered()
    scrollTo(730)
    await openItem(router)
    await itemShown()
    await go(router, -1)
    await rendered()
    fireEvent.wheel(scroller())
    scrollTo(50)
    await frames()
    expect(scroller().scrollTop).toBe(50)
  })
})

describe("the Library page in the URL", () => {
  beforeEach(() => {
    paginated = true
  })

  it("puts the page in the URL without adding a history entry", async () => {
    const router = renderApp()
    await rendered()
    await userEvent.click(screen.getByRole("button", { name: "Next" }))
    await waitFor(() => expect(router.state.location.search).toBe("?page=2"))
    expect(router.state.historyAction).toBe("REPLACE")
    await userEvent.click(await screen.findByRole("button", { name: "1" }))
    await waitFor(() => expect(router.state.location.search).toBe(""))
    await go(router, -1)
    expect(screen.getByText("Other page")).toBeInTheDocument()
  })

  it.each(["grid", "folders", "list", "showcase"])("keeps the URL's page in the %s view when the saved sort loads late", async (name) => {
    view = name
    savedSort = { key: "title", dir: "asc" }
    total = 200
    const router = renderApp("/library?page=3")
    await rendered()
    await settleQueries()
    expect(router.state.location.search).toBe("?page=3")
    expect(libraryRequests().map(pageOf)).toEqual(["3"])
    expect(libraryRequests()[0]).toContain("sortKey=title")
  })

  it("comes back to the same page from an item page", async () => {
    const router = renderApp("/library?page=3")
    await rendered()
    await openItem(router)
    await userEvent.click(await itemShown())
    await rendered()
    expect(router.state.location.search).toBe("?page=3")
  })

  it("shows the last page when the URL's page no longer exists", async () => {
    total = 60 // three pages of 24
    const router = renderApp("/library?page=9")
    await waitFor(() => expect(router.state.location.search).toBe("?page=3"))
  })
})
