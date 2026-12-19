import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { TooltipProvider } from "@/components/ui/tooltip"
import { trackClient } from "@/test/clients"
import { LibraryGrid } from "./LibraryGrid"
import { LibraryListView } from "./LibraryListView"
import { LibrarySortProvider } from "./LibrarySortContext"
import { LibraryShowcaseView } from "./LibraryShowcaseView"

let fetchMock: ReturnType<typeof vi.fn>

const libraryCalls = () => fetchMock.mock.calls.filter(([url]) => String(url).includes("/library?"))
const lastParams = () => new URL(String(libraryCalls().at(-1)![0]), "http://x").searchParams

function respond(body: unknown) {
  return { ok: true, status: 200, statusText: "200", headers: { get: () => null }, json: async () => body }
}

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {} }))
  fetchMock = vi.fn(async (url: string) => {
    if (url.endsWith("/auth/table-layouts")) return respond({ layouts: {} })
    if (url.includes("/library?")) return respond({ items: [], total: 0 })
    if (url.endsWith("/settings")) return respond({})
    if (url.endsWith("/collections") || url.endsWith("/tags") || url.endsWith("/artists")) return respond([])
    return respond({})
  })
  vi.stubGlobal("fetch", fetchMock)
})

function renderView(view: React.ReactNode, url: string) {
  return render(
    <QueryClientProvider client={trackClient(new QueryClient({ defaultOptions: { queries: { retry: false } } }))}>
      <MemoryRouter initialEntries={[url]}>
        <TooltipProvider>
          <LibrarySortProvider>{view}</LibrarySortProvider>
        </TooltipProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const views: [string, () => React.ReactNode][] = [
  ["grid", () => <LibraryGrid />],
  ["list", () => <LibraryListView />],
  ["showcase", () => <LibraryShowcaseView />],
]

describe.each(views)("%s view URL filters", (_name, view) => {
  it("asks for the artist-less items with ?artist=none", async () => {
    renderView(view(), "/library?artist=none")
    await waitFor(() => expect(libraryCalls()).toHaveLength(1))
    expect(lastParams().get("artistId")).toBe("none")
  })

  it("asks for an artist, a collection and its subcollections, with the other filters (AND)", async () => {
    renderView(view(), "/library?artist=3&collection=7&subcollections=1&year=2020&tags=a,b&hideGhosts=true&q=x")
    await waitFor(() => expect(libraryCalls()).toHaveLength(1))
    const p = lastParams()
    expect(Object.fromEntries(p)).toMatchObject({
      artistId: "3",
      collectionId: "7",
      includeSubcollections: "true",
      year: "2020",
      tags: "a,b",
      hideGhosts: "true",
      q: "x",
    })
  })

  it("does not widen an exact collection without ?subcollections=1", async () => {
    renderView(view(), "/library?collection=7")
    await waitFor(() => expect(libraryCalls()).toHaveLength(1))
    expect(lastParams().get("collectionId")).toBe("7")
    expect(lastParams().has("includeSubcollections")).toBe(false)
  })

  it("ignores a stray ?subcollections=1 and a malformed ?artist=, and shows the plain empty state", async () => {
    renderView(view(), "/library?subcollections=1&artist=abc")
    await waitFor(() => expect(libraryCalls()).toHaveLength(1))
    const p = lastParams()
    expect(p.has("includeSubcollections")).toBe(false)
    expect(p.has("artistId")).toBe(false)
    expect(await screen.findByText(/Nothing here yet/)).toBeInTheDocument()
  })

  it("sends a deleted artist's id and reports the empty result as filtered", async () => {
    renderView(view(), "/library?artist=999999")
    await waitFor(() => expect(libraryCalls()).toHaveLength(1))
    expect(lastParams().get("artistId")).toBe("999999")
    expect(await screen.findByText("No library items match these filters.")).toBeInTheDocument()
  })

  it("counts the artist filter for the empty-state text", async () => {
    renderView(view(), "/library?artist=none")
    expect(await screen.findByText("No library items match these filters.")).toBeInTheDocument()
  })
})
