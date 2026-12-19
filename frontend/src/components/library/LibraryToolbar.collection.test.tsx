import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, useLocation } from "react-router-dom"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { TooltipProvider } from "@/components/ui/tooltip"
import { trackClient } from "@/test/clients"
import { LibraryToolbar } from "./LibraryToolbar"
import { LibrarySortProvider } from "./LibrarySortContext"
import { SelectionProvider } from "./SelectionContext"

// Radix Select helpers jsdom lacks.
Element.prototype.scrollIntoView ??= () => {}
Element.prototype.hasPointerCapture ??= () => false
Element.prototype.releasePointerCapture ??= () => {}

let settings: Record<string, unknown>

function respond(body: unknown) {
  return { ok: true, status: 200, statusText: "200", headers: { get: () => null }, json: async () => body }
}

beforeEach(() => {
  settings = { libraryView: "grid", libraryMode: "browse" }
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {} }))
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "PATCH") {
        settings = { ...settings, ...JSON.parse(String(init.body)) }
        return respond(settings)
      }
      if (url.endsWith("/settings")) return respond(settings)
      if (url.endsWith("/collections")) return respond([{ id: 7, name: "Clips", path: "Clips", parentId: null }])
      if (url.endsWith("/auth/table-layouts")) return respond({ layouts: {} })
      if (url.endsWith("/tags") || url.endsWith("/artists")) return respond([])
      return respond({})
    }),
  )
})

function Location() {
  const { search } = useLocation()
  return <output data-testid="search">{search}</output>
}

function renderToolbar(initial: string) {
  return render(
    <QueryClientProvider client={trackClient(new QueryClient({ defaultOptions: { queries: { retry: false } } }))}>
      <MemoryRouter initialEntries={[initial]}>
        <TooltipProvider>
          <LibrarySortProvider>
            <SelectionProvider>
              <LibraryToolbar />
              <Location />
            </SelectionProvider>
          </LibrarySortProvider>
        </TooltipProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

async function openFilters(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: /filters & sort/i }))
  return screen.findByRole("dialog")
}

async function switchView(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(await screen.findByRole("button", { name: "Library display settings" }))
  await user.click(await screen.findByRole("button", { name }))
  await user.click(screen.getByRole("button", { name: "Apply" }))
}

describe("the Collection filter", () => {
  it.each(["grid", "list", "showcase"])("is in the Filters dialog in the %s view", async (view) => {
    settings = { libraryView: view, libraryMode: "browse" }
    const user = userEvent.setup()
    renderToolbar("/library")
    const dialog = await openFilters(user)
    // Sentinel: the dialog is fully rendered (Year sits next to it in every view).
    expect(within(dialog).getByRole("combobox", { name: "Year" })).toBeInTheDocument()
    expect(within(dialog).getByRole("combobox", { name: "Collection" })).toBeInTheDocument()
  })

  it("is not in the Folders view, where the param is the folder you are in", async () => {
    settings = { libraryView: "folders", libraryMode: "browse" }
    const user = userEvent.setup()
    renderToolbar("/library")
    const dialog = await openFilters(user)
    expect(within(dialog).getByRole("combobox", { name: "Sort by" })).toBeInTheDocument()
    expect(within(dialog).queryByRole("combobox", { name: "Collection" })).toBeNull()
  })
})

describe("?collection= when switching views", () => {
  it("survives grid -> showcase -> list", async () => {
    const user = userEvent.setup()
    renderToolbar("/library?collection=7")
    await switchView(user, "Showcase")
    await waitFor(() => expect(settings.libraryView).toBe("showcase"))
    expect(screen.getByTestId("search")).toHaveTextContent("?collection=7")
    await switchView(user, "List")
    await waitFor(() => expect(settings.libraryView).toBe("list"))
    expect(screen.getByTestId("search")).toHaveTextContent("?collection=7")
  })

  it("is cleared going to Folders and coming back from it", async () => {
    const user = userEvent.setup()
    renderToolbar("/library?collection=7&year=2020")
    await switchView(user, "Folders")
    await waitFor(() => expect(settings.libraryView).toBe("folders"))
    // Positive sentinel: the apply ran (view changed) and only the ambiguous param went.
    await waitFor(() => expect(screen.getByTestId("search")).toHaveTextContent("?year=2020"))

    // Folders -> Grid: a folder location must not turn into a filter.
    await user.click(await screen.findByRole("button", { name: "Library display settings" }))
    await user.click(screen.getByRole("button", { name: "Grid" }))
    await user.click(screen.getByRole("button", { name: "Apply" }))
    await waitFor(() => expect(settings.libraryView).toBe("grid"))
    expect(screen.getByTestId("search")).toHaveTextContent("?year=2020")
  })
})
