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

const artistRow = (id: number, name: string, usageCount: number) => ({ id, name, selectedImagePath: null, birthday: null, isPrivate: false, createdAt: "", usageCount })
const ARTISTS = [artistRow(5, "Zed", 1), artistRow(3, "Ann", 5), artistRow(4, "Bob", 0)]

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
      if (url.endsWith("/artists")) return respond(ARTISTS)
      if (url.endsWith("/tags")) return respond([])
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

type User = ReturnType<typeof userEvent.setup>

async function openFilters(user: User) {
  await user.click(await screen.findByRole("button", { name: /filters & sort/i }))
  return screen.findByRole("dialog")
}

// The artists load on their own request: wait until the picker knows them before using it.
async function openArtistPicker(user: User, dialog: HTMLElement) {
  await user.click(within(dialog).getByRole("button", { name: /^Artist:/ }))
  await screen.findByRole("option", { name: /^Ann/ })
  return screen.getByRole("combobox", { name: "Search artists" })
}

const search = () => screen.getByTestId("search").textContent ?? ""
const apply = (user: User) => user.click(screen.getByRole("button", { name: "Apply" }))

describe("Filters & Sort: Artist and Include subcollections", () => {
  it("lists the controls in the approved order", async () => {
    const user = userEvent.setup()
    renderToolbar("/library?collection=7")
    const dialog = await openFilters(user)
    const controls = [
      within(dialog).getByRole("combobox", { name: "Sort by" }),
      within(dialog).getByRole("combobox", { name: "Collection" }),
      within(dialog).getByRole("checkbox", { name: "Include subcollections" }),
      within(dialog).getByRole("button", { name: /^Artist:/ }),
      within(dialog).getByRole("combobox", { name: "Year" }),
      within(dialog).getByRole("button", { name: /^Tags/ }),
      within(dialog).getByRole("checkbox", { name: "Hide ghost items" }),
    ]
    for (let i = 1; i < controls.length; i++) {
      expect(controls[i - 1]!.compareDocumentPosition(controls[i]!) & Node.DOCUMENT_POSITION_FOLLOWING, `control ${i}`).toBeTruthy()
    }
  })

  it("disables Include subcollections while All collections is selected, and an unticked box stays unticked", async () => {
    const user = userEvent.setup()
    renderToolbar("/library")
    const dialog = await openFilters(user)
    const box = within(dialog).getByRole("checkbox", { name: "Include subcollections" })
    expect(box).toBeDisabled()
    expect(box).not.toBeChecked()
  })

  it("unticks and disables the box again when the collection is cleared", async () => {
    const user = userEvent.setup()
    renderToolbar("/library?collection=7&subcollections=1")
    const dialog = await openFilters(user)
    const box = within(dialog).getByRole("checkbox", { name: "Include subcollections" })
    expect(box).toBeEnabled()
    expect(box).toBeChecked()
    await user.click(within(dialog).getByRole("combobox", { name: "Collection" }))
    await user.click(await screen.findByRole("option", { name: "All collections" }))
    await waitFor(() => expect(box).toBeDisabled())
    expect(box).not.toBeChecked()
    await apply(user)
    await waitFor(() => expect(search()).toBe(""))
  })

  it("Apply with only the box changed writes ?subcollections=1 (and unticking removes it)", async () => {
    const user = userEvent.setup()
    renderToolbar("/library?collection=7")
    let dialog = await openFilters(user)
    await user.click(within(dialog).getByRole("checkbox", { name: "Include subcollections" }))
    await apply(user)
    await waitFor(() => expect(search()).toBe("?collection=7&subcollections=1"))

    dialog = await openFilters(user)
    const box = within(dialog).getByRole("checkbox", { name: "Include subcollections" })
    expect(box).toBeChecked()
    await user.click(box)
    await apply(user)
    await waitFor(() => expect(search()).toBe("?collection=7"))
  })

  it("Apply writes ?artist=<id> for a picked artist and none for No artist; All artists removes it", async () => {
    const user = userEvent.setup()
    renderToolbar("/library")
    let dialog = await openFilters(user)
    await openArtistPicker(user, dialog)
    await user.click(screen.getByRole("option", { name: /^Ann/ }))
    await apply(user)
    await waitFor(() => expect(search()).toBe("?artist=3"))

    dialog = await openFilters(user)
    expect(within(dialog).getByRole("button", { name: "Artist: Ann" })).toBeInTheDocument()
    await openArtistPicker(user, dialog)
    await user.click(screen.getByRole("option", { name: "No artist" }))
    await apply(user)
    await waitFor(() => expect(search()).toBe("?artist=none"))

    dialog = await openFilters(user)
    expect(within(dialog).getByRole("button", { name: "Artist: No artist" })).toBeInTheDocument()
    await openArtistPicker(user, dialog)
    await user.click(screen.getByRole("option", { name: "All artists" }))
    await apply(user)
    await waitFor(() => expect(search()).toBe(""))
  })

  it("Cancelling discards the draft and reopening shows the applied values", async () => {
    const user = userEvent.setup()
    renderToolbar("/library?artist=3")
    let dialog = await openFilters(user)
    await openArtistPicker(user, dialog)
    await user.click(screen.getByRole("option", { name: "No artist" }))
    expect(within(dialog).getByRole("button", { name: "Artist: No artist" })).toBeInTheDocument()
    await user.keyboard("{Escape}")
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(search()).toBe("?artist=3")
    dialog = await openFilters(user)
    expect(within(dialog).getByRole("button", { name: "Artist: Ann" })).toBeInTheDocument()
  })

  it.each([
    ["?collection=7&subcollections=1", "1"],
    ["?collection=7&subcollections=1&artist=3", "2"],
    ["?artist=none", "1"],
    ["?artist=3&year=2020", "2"],
  ])("badge for %s is %s", async (qs, expected) => {
    renderToolbar(`/library${qs}`)
    const button = await screen.findByRole("button", { name: /filters & sort/i })
    expect(within(button).getByText(expected)).toBeInTheDocument()
  })

  it("shows no badge for a stray ?subcollections=1 without a collection", async () => {
    renderToolbar("/library?subcollections=1")
    const button = await screen.findByRole("button", { name: /filters & sort/i })
    // Sentinel: the dialog opens with the box disabled, so the toolbar has settled on the same URL state.
    const user = userEvent.setup()
    await user.click(button)
    const dialog = await screen.findByRole("dialog")
    expect(within(dialog).getByRole("checkbox", { name: "Include subcollections" })).toBeDisabled()
    expect(within(button).queryByText(/^\d+$/)).toBeNull()
  })
})

describe("the Artist picker", () => {
  it("has an accessible name, lists All artists, No artist, a divider and the real names with their counts", async () => {
    const user = userEvent.setup()
    renderToolbar("/library")
    const dialog = await openFilters(user)
    const trigger = within(dialog).getByRole("button", { name: "Artist: All artists" })
    expect(trigger).toHaveAttribute("aria-haspopup", "listbox")
    await openArtistPicker(user, dialog)
    const names = screen.getAllByRole("option").map((o) => o.textContent)
    expect(names).toEqual(["All artists", "No artist", "Ann5", "Bob0", "Zed1"])
    expect(screen.getByRole("listbox", { name: "Artists" })).toBeInTheDocument()
  })

  it("filters as you type and says so when nothing matches", async () => {
    const user = userEvent.setup()
    renderToolbar("/library")
    const dialog = await openFilters(user)
    const box = await openArtistPicker(user, dialog)
    await user.type(box, "o")
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["No artist", "Bob0"])
    await user.clear(box)
    await user.type(box, "qqq")
    expect(screen.queryAllByRole("option")).toHaveLength(0)
    expect(screen.getByText("No artists found")).toBeInTheDocument()
  })

  it("works from the keyboard: type, arrows, Enter; Escape closes only the picker", async () => {
    const user = userEvent.setup()
    renderToolbar("/library")
    const dialog = await openFilters(user)
    const box = await openArtistPicker(user, dialog)
    expect(box).toHaveFocus()
    await user.keyboard("{ArrowDown}{ArrowDown}")
    expect(box).toHaveAttribute("aria-activedescendant", screen.getByRole("option", { name: /^Ann/ }).id)
    await user.keyboard("{ArrowDown}{ArrowUp}{ArrowUp}")
    expect(box).toHaveAttribute("aria-activedescendant", screen.getByRole("option", { name: "No artist" }).id)
    await user.keyboard("{End}")
    expect(box).toHaveAttribute("aria-activedescendant", screen.getByRole("option", { name: /^Zed/ }).id)
    await user.keyboard("{Enter}")
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "Artist: Zed" })).toBeInTheDocument())
    expect(screen.queryByRole("listbox")).toBeNull()

    await user.click(within(dialog).getByRole("button", { name: "Artist: Zed" }))
    await screen.findByRole("listbox")
    await user.keyboard("{Escape}")
    await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull())
    // Positive sentinel: the dialog survived the Escape.
    expect(screen.getByRole("dialog")).toBeInTheDocument()
  })

  it("marks the chosen option and starts on it", async () => {
    const user = userEvent.setup()
    renderToolbar("/library?artist=4")
    const dialog = await openFilters(user)
    const box = await openArtistPicker(user, dialog)
    expect(screen.getByRole("option", { name: /^Bob/ })).toHaveAttribute("aria-selected", "true")
    expect(box).toHaveAttribute("aria-activedescendant", screen.getByRole("option", { name: /^Bob/ }).id)
  })

  it("shows an artist that no longer exists as All artists, and Apply drops it", async () => {
    const user = userEvent.setup()
    renderToolbar("/library?artist=999999")
    const dialog = await openFilters(user)
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "Artist: All artists" })).toBeInTheDocument())
    await apply(user)
    await waitFor(() => expect(search()).toBe(""))
  })
})

describe("Folders", () => {
  it("has neither Artist nor Include subcollections", async () => {
    settings = { libraryView: "folders", libraryMode: "browse" }
    const user = userEvent.setup()
    renderToolbar("/library")
    const dialog = await openFilters(user)
    expect(within(dialog).getByRole("combobox", { name: "Sort by" })).toBeInTheDocument()
    expect(within(dialog).queryByRole("button", { name: /^Artist:/ })).toBeNull()
    expect(within(dialog).queryByRole("checkbox", { name: "Include subcollections" })).toBeNull()
  })

  it("clears artist and subcollections with collection going to Folders, and keeps them between grid, list and showcase", async () => {
    const user = userEvent.setup()
    renderToolbar("/library?collection=7&subcollections=1&artist=3&year=2020")
    const switchView = async (name: string) => {
      await user.click(await screen.findByRole("button", { name: "Library display settings" }))
      await user.click(await screen.findByRole("button", { name }))
      await user.click(screen.getByRole("button", { name: "Apply" }))
    }
    await switchView("Showcase")
    await waitFor(() => expect(settings.libraryView).toBe("showcase"))
    expect(search()).toBe("?collection=7&subcollections=1&artist=3&year=2020")
    await switchView("List")
    await waitFor(() => expect(settings.libraryView).toBe("list"))
    expect(search()).toBe("?collection=7&subcollections=1&artist=3&year=2020")
    await switchView("Folders")
    await waitFor(() => expect(settings.libraryView).toBe("folders"))
    await waitFor(() => expect(search()).toBe("?year=2020"))
  })

  it("clears them coming back from Folders too", async () => {
    settings = { libraryView: "folders", libraryMode: "browse" }
    const user = userEvent.setup()
    renderToolbar("/library?collection=7&artist=3&subcollections=1&year=2020")
    await user.click(await screen.findByRole("button", { name: "Library display settings" }))
    await user.click(await screen.findByRole("button", { name: "Grid" }))
    await user.click(screen.getByRole("button", { name: "Apply" }))
    await waitFor(() => expect(settings.libraryView).toBe("grid"))
    await waitFor(() => expect(search()).toBe("?year=2020"))
  })
})
