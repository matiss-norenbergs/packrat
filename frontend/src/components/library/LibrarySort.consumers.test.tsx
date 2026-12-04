import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter } from "react-router-dom"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { LibraryGrid } from "./LibraryGrid"
import { LibrarySortProvider } from "./LibrarySortContext"
import { LibraryToolbar } from "./LibraryToolbar"
import { TooltipProvider } from "@/components/ui/tooltip"
import { trackClient } from "@/test/clients"
import { flushTasks } from "@/test/settle"

// Library data and the layouts are served by a hand-rolled fetch so a test can hold the layouts response back.
let layoutsResponse: Promise<Record<string, unknown>>
let fetchMock: ReturnType<typeof vi.fn>

const calls = (needle: string, method?: string) =>
  fetchMock.mock.calls.filter(([url, init]) => String(url).includes(needle) && (method ? (init?.method ?? "GET") === method : true))
const libraryCalls = () => calls("/library?")

function respond(body: unknown, status = 200) {
  return { ok: status < 300, status, statusText: String(status), headers: { get: () => null }, json: async () => body }
}

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {} }))
  layoutsResponse = Promise.resolve({})
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET"
    if (url.endsWith("/auth/table-layouts")) return respond({ layouts: await layoutsResponse })
    if (url.includes("/auth/table-layouts/") && method === "PUT") return respond(JSON.parse(init?.body as string))
    if (url.includes("/library?")) return respond({ items: [], total: 0 })
    if (url.endsWith("/settings")) return respond({ libraryView: "grid", libraryMode: "manage" })
    if (url.endsWith("/library/facets")) return respond({ years: [] })
    if (url.endsWith("/collections") || url.endsWith("/tags") || url.endsWith("/artists")) return respond([])
    return respond({})
  })
  vi.stubGlobal("fetch", fetchMock)
})

function renderLibrary(ui: React.ReactNode) {
  const client = trackClient(new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } }))
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <TooltipProvider>
          <LibrarySortProvider>{ui}</LibrarySortProvider>
        </TooltipProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe("Library queries wait for the saved layouts", () => {
  it("fires once, with the saved sort, never with the default first", async () => {
    let release!: (v: Record<string, unknown>) => void
    layoutsResponse = new Promise((res) => (release = res))
    renderLibrary(<LibraryGrid />)
    await waitFor(() => expect(calls("/auth/table-layouts", "GET").length).toBe(1))
    await flushTasks() // the layouts request is gated, so the queries never go idle: flush the effects and commits
    expect(libraryCalls()).toHaveLength(0)

    release({ library: { v: 1, sort: { key: "title", dir: "asc" } } })
    await waitFor(() => expect(libraryCalls()).toHaveLength(1))
    const url = String(libraryCalls()[0][0])
    expect(url).toContain("sortKey=title")
    expect(url).toContain("sortDir=asc")
  })

  it("uses the default when the layouts fail", async () => {
    layoutsResponse = Promise.reject(new Error("down"))
    renderLibrary(<LibraryGrid />)
    await waitFor(() => expect(libraryCalls()).toHaveLength(1))
    expect(String(libraryCalls()[0][0])).toContain("sortKey=downloadedAt")
    expect(String(libraryCalls()[0][0])).toContain("sortDir=desc")
  })
})

describe("Filters & Sort dialog", () => {
  async function openDialog() {
    const user = userEvent.setup()
    renderLibrary(
      <>
        <LibraryToolbar />
        <LibraryGrid />
      </>,
    )
    await user.click(await screen.findByRole("button", { name: /filters & sort/i }))
    const dialog = await screen.findByRole("dialog")
    const dirButton = () => dialog.querySelector("button svg.lucide-arrow-down-a-z, button svg.lucide-arrow-up-a-z")!.closest("button")!
    return { user, dialog, dirButton }
  }

  it("names the default sort Date added", async () => {
    const { dialog } = await openDialog()
    expect(within(dialog).getByRole("combobox", { name: "Sort by" })).toHaveTextContent("Date added")
  })

  it("Save as default is disabled while the draft sort equals the baseline", async () => {
    const { user, dialog, dirButton } = await openDialog()
    const save = within(dialog).getByRole("button", { name: /save as default/i })
    expect(save).toBeDisabled()
    await user.click(dirButton())
    expect(save).toBeEnabled()
    await user.click(dirButton())
    expect(save).toBeDisabled()
  })

  it("Apply changes the sort without a settings PATCH or a layout save", async () => {
    const { user, dialog, dirButton } = await openDialog()
    await user.click(dirButton())
    await user.click(within(dialog).getByRole("button", { name: "Apply" }))
    await waitFor(() => expect(libraryCalls().some(([u]) => String(u).includes("sortDir=asc"))).toBe(true))
    expect(calls("/settings", "PATCH")).toHaveLength(0)
    expect(calls("/auth/table-layouts/", "PUT")).toHaveLength(0)
  })

  it("Save as default applies the sort and saves only the sort", async () => {
    layoutsResponse = Promise.resolve({ library: { v: 1, hidden: ["year"], widths: { title: 300 } } })
    const { user, dialog, dirButton } = await openDialog()
    await user.click(dirButton())
    await user.click(within(dialog).getByRole("button", { name: /save as default/i }))
    await waitFor(() => expect(calls("/auth/table-layouts/library", "PUT")).toHaveLength(1))
    const body = JSON.parse(calls("/auth/table-layouts/library", "PUT")[0][1].body)
    expect(body).toEqual({ v: 1, sort: { key: "downloadedAt", dir: "asc" }, hidden: ["year"], widths: { title: 300 } })
    await waitFor(() => expect(libraryCalls().some(([u]) => String(u).includes("sortDir=asc"))).toBe(true))
    expect(calls("/settings", "PATCH")).toHaveLength(0)
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  })
})
