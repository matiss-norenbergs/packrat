import { act, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useEffect } from "react"
import { useSearchParams } from "react-router-dom"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { TooltipProvider } from "@/components/ui/tooltip"
import { mockFetch, renderWithProviders } from "@/test/mockApi"
import { settleQueries } from "@/test/settle"
import { LibraryFolderView } from "./LibraryFolderView"
import { LibrarySortProvider } from "./LibrarySortContext"
import { RevealAllProvider } from "./RevealAllContext"
import { SelectionProvider, useSelection } from "./SelectionContext"

// A search, tag or year filter in the Folders view lists the open folder and everything below it.

const item = (id: number) => ({ id, title: `Item ${id}`, filename: `f${id}.mp4`, path: `m/f${id}.mp4`, mediaType: "video", status: "completed", originalUrl: "https://x/y", thumbnail: null, blurred: false, tags: [], activeDownloadId: null })
const folder = (id: number, name: string, parentId: number | null = null) => ({ id, name, parentId, path: name, createdAt: "2026-01-01T00:00:00Z", itemCount: 1, totalItemCount: 1, ghostItemCount: 0, isPrivate: false })

let queries: URLSearchParams[]
let matches: number[]
let paginated: boolean
let setParams: ReturnType<typeof useSearchParams>[1]
let selection: ReturnType<typeof useSelection>

// Hands the router and selection to the tests, after each commit.
function Probe() {
  const [params, set] = useSearchParams()
  const current = useSelection()
  useEffect(() => {
    setParams = set
    selection = current
  })
  return <output data-testid="url">{params.toString()}</output>
}

beforeEach(() => {
  queries = []
  matches = [1, 2]
  paginated = false
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {} }))
  mockFetch((url) => {
    if (url.includes("/library?") || url.endsWith("/library")) {
      queries.push(new URL(url, "http://x").searchParams)
      return { status: 200, body: { items: matches.map(item), total: paginated ? 100 : matches.length } }
    }
    if (url.endsWith("/settings")) return { status: 200, body: { libraryMode: "manage", libraryPaginationEnabled: paginated, libraryPageSize: 48 } }
    if (url.endsWith("/collections")) return { status: 200, body: [folder(10, "Shows"), folder(11, "Season", 10)] }
    if (url.endsWith("/auth/table-layouts")) return { status: 200, body: { layouts: {} } }
    return { status: 200, body: [] }
  })
})

const show = (route: string) =>
  renderWithProviders(
    <TooltipProvider>
      <LibrarySortProvider>
        <RevealAllProvider>
          <SelectionProvider>
            <Probe />
            <LibraryFolderView />
          </SelectionProvider>
        </RevealAllProvider>
      </LibrarySortProvider>
    </TooltipProvider>,
    route,
  )

const lastQuery = () => Object.fromEntries(queries.at(-1)!)
const tile = (name: string) => screen.queryByRole("checkbox", { name: `Select ${name}` })
const go = (search: string) => act(async () => setParams(new URLSearchParams(search)))
const loaded = async () => {
  await screen.findByText("Item 1")
  await settleQueries()
}
const sorted = { sortKey: "downloadedAt", sortDir: "desc" }

describe("at the root", () => {
  it("shows only its own folders and uncategorized items without a filter", async () => {
    show("/library")
    await loaded()
    expect(lastQuery()).toEqual({ collectionId: "none", ...sorted })
    expect(tile("Shows")).not.toBeNull()
  })

  it.each([
    ["q=item", { q: "item" }],
    ["tags=Music", { tags: "Music" }],
    ["year=2020", { year: "2020" }],
    ["q=item&hideGhosts=true", { q: "item", hideGhosts: "true" }],
  ])("searches the whole library with %s, without folder tiles", async (search, expected) => {
    show(`/library?${search}`)
    await loaded()
    expect(lastQuery()).toEqual({ ...expected, ...sorted })
    expect(tile("Shows")).toBeNull()
  })

  it("keeps today's scope for ghost hiding alone", async () => {
    show("/library?hideGhosts=true")
    await loaded()
    expect(lastQuery()).toEqual({ collectionId: "none", hideGhosts: "true", ...sorted })
    expect(tile("Shows")).not.toBeNull()
  })

  it("says that nothing matches, not that the collection is empty", async () => {
    matches = []
    show("/library?q=zzz")
    expect(await screen.findByText("No library items match these filters.")).toBeInTheDocument()
    expect(screen.queryByText("This collection is empty.")).toBeNull()
  })
})

describe("in a nested folder", () => {
  it("includes the subfolders while filtering, and returns to the folder when cleared", async () => {
    show("/library?collection=10")
    await loaded()
    expect(lastQuery()).toEqual({ collectionId: "10", ...sorted })
    expect(tile("Season")).not.toBeNull()

    await go("collection=10&q=item")
    await waitFor(() => expect(lastQuery()).toEqual({ collectionId: "10", includeSubcollections: "true", q: "item", ...sorted }))
    await loaded()
    expect(tile("Season")).toBeNull()
    // The breadcrumb still says where the search is looking.
    expect(screen.getByRole("button", { name: "Shows" })).toBeInTheDocument()

    await go("collection=10")
    await loaded()
    expect(tile("Season")).not.toBeNull()
  })

  it("goes back to page 1 when the search changes", async () => {
    paginated = true
    show("/library?collection=10&q=item&page=2")
    await loaded()
    expect(lastQuery().page).toBe("2")
    await go("collection=10&q=other&page=2")
    await waitFor(() => expect(screen.getByTestId("url").textContent).toBe("collection=10&q=other"))
    await waitFor(() => expect(lastQuery()).toMatchObject({ q: "other", page: "1" }))
  })
})

describe("selection", () => {
  const user = () => userEvent.setup()

  it("drops a ticked folder when a filter hides it", async () => {
    show("/library")
    await loaded()
    await user().click(tile("Shows")!)
    expect([...selection.selectedCollectionIds]).toEqual([10])
    await go("q=item")
    expect(selection.selectionActive).toBe(false)
  })

  it("drops ticked items when the search changes or is cleared", async () => {
    show("/library?q=item")
    await loaded()
    await user().click(screen.getByRole("checkbox", { name: "Select Item 1" }))
    expect(selection.selectedItems.size).toBe(1)
    await go("q=item&sort=unrelated")
    expect(selection.selectedItems.size).toBe(1)
    await go("q=other")
    expect(selection.selectedItems.size).toBe(0)
    await loaded()
    await user().click(screen.getByRole("checkbox", { name: "Select Item 1" }))
    await go("")
    expect(selection.selectedItems.size).toBe(0)
  })

  it("is kept across folders without a filter, as before", async () => {
    show("/library")
    await loaded()
    await user().click(tile("Shows")!)
    await go("collection=10")
    await loaded()
    expect([...selection.selectedCollectionIds]).toEqual([10])
  })
})
