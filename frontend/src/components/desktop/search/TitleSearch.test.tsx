import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { ThemeProvider } from "next-themes"
import { RouterProvider, createMemoryRouter } from "react-router-dom"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { RouteError } from "@/components/RouteError"
import { useRevealAll } from "@/components/library/RevealAllContext"
import { AppLayout } from "@/layouts/AppLayout"
import { BrowseLayout } from "@/layouts/BrowseLayout"
import { ImmersiveLayout } from "@/layouts/ImmersiveLayout"
import { mountTitleBar } from "@/lib/mountTitleBar"
import { flushTasks } from "@/test/settle"
import { enterTauri, leaveTauri } from "@/test/tauriShell"

// The real title bar and the real layouts (which render the search); only the chrome around them and the
// websocket are stubbed.
vi.mock("@/hooks/useDownloadsSocket", () => ({ useDownloadsSocket: () => {} }))
vi.mock("@/components/sidebar/Sidebar", () => ({ Sidebar: () => null }))
vi.mock("@/components/sidebar/MobileNav", () => ({ MobileNav: () => null }))
vi.mock("@/components/browse/BrowseHeader", () => ({ BrowseHeader: () => null }))
vi.mock("@/components/browse/MiniPlayerDock", () => ({ MiniPlayerDock: () => null }))
vi.mock("@/components/ui/sonner", () => ({ Toaster: () => null }))
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({
    isMaximized: () => Promise.resolve(false),
    onResized: () => Promise.resolve(() => {}),
  }),
}))

const item = (id: number, title: string, extra: object = {}) => ({
  id,
  title,
  blurred: false,
  duration: 65,
  thumbnail: null,
  thumbnailSmallPath: `thumbs/${id}.webp`,
  mediaType: "video",
  lastWatchedAt: null,
  ...extra,
})

let settings: Record<string, unknown>
let items: ReturnType<typeof item>[]
let recent: ReturnType<typeof item>[]
let privateNames: boolean
/** Lets a test hold a search back; by default every request is answered at once. */
let hold: (url: URL) => Promise<unknown> | undefined
let searchFails: boolean
let requests: { url: URL; init: RequestInit }[]

const reply = (body: unknown, status = 200) => ({
  ok: status < 300,
  status,
  statusText: String(status),
  headers: { get: () => null },
  json: async () => body,
})

async function fakeFetch(input: string, init: RequestInit = {}) {
  // The web app asks with relative URLs.
  const url = new URL(input, "http://a.test")
  requests.push({ url, init })
  const path = url.pathname.replace(/^\/api/, "")
  const name = (plain: string) => (privateNames ? `Secret ${plain}` : `Alpha ${plain}`)
  if (path === "/auth/status") return reply({ setupRequired: false, authenticated: true })
  if (path === "/settings") return reply(settings)
  if (path === "/collections")
    return reply([
      { id: 4, name: name("shelf"), parentId: null, effectiveIsPrivate: privateNames, totalItemCount: 2 },
    ])
  if (path === "/artists") return reply([{ id: 5, name: name("band"), isPrivate: privateNames, usageCount: 1 }])
  if (path === "/tags") return reply([{ id: 6, name: name("label"), isPrivate: privateNames, usageCount: 3 }])
  if (path === "/library") {
    if (url.searchParams.get("sortKey") === "lastWatchedAt") return reply({ items: recent, total: recent.length })
    await hold(url)
    if (searchFails) return reply({ error: "boom" }, 500)
    const q = (url.searchParams.get("q") ?? "").toLowerCase()
    const found = items.filter((i) => i.title.toLowerCase().includes(q)).slice(0, 3)
    return reply({ items: found, total: found.length })
  }
  return reply({}, 404)
}

function Page({ name }: { name: string }) {
  const { toggleRevealAll } = useRevealAll()
  return (
    <div>
      <h1>{name}</h1>
      <input aria-label="page field" />
      <button onClick={toggleRevealAll}>reveal all</button>
    </div>
  )
}

const routes = [
  { path: "/login", element: <h1>login</h1> },
  {
    element: <AppLayout />,
    errorElement: <RouteError />,
    children: [
      { path: "/", element: <Page name="dashboard" /> },
      { path: "/library", element: <Page name="library" /> },
      { path: "/library/:id", element: <Page name="item" /> },
      { path: "/settings", element: <Page name="settings" /> },
    ],
  },
  {
    element: <BrowseLayout />,
    children: [
      { path: "/browse", element: <Page name="browse" /> },
      { path: "/browse/:id", element: <Page name="browse item" /> },
      { path: "/browse/collection/:id", element: <Page name="browse show" /> },
      { path: "/browse/artist/:id", element: <Page name="browse artist" /> },
    ],
  },
  { element: <ImmersiveLayout />, children: [{ path: "/compare-list/play", element: <Page name="compare" /> }] },
]

let unmountBar = () => {}

beforeEach(() => {
  settings = { privacyEnabled: true, libraryView: "grid" }
  items = [item(1, "Alpha one"), item(2, "Alpha two")]
  recent = []
  privateNames = false
  searchFails = false
  hold = () => undefined
  requests = []
  localStorage.setItem("packrat.profiles", JSON.stringify([{ id: "a", name: "A", url: "http://a.test", lastUsedAt: 0 }]))
  localStorage.setItem("packrat.activeProfile", "a")
  vi.stubGlobal("fetch", vi.fn(fakeFetch))
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {} }))
  window.scrollTo = () => {}
  Element.prototype.scrollTo = () => {}
  return () => {
    act(() => unmountBar())
    unmountBar = () => {}
    leaveTauri()
    document.body.removeAttribute("style")
  }
})

async function start(path = "/", { desktop = true, platform = "desktop" as "desktop" | "android" } = {}) {
  if (desktop) enterTauri(platform)
  await act(async () => void (unmountBar = mountTitleBar()))
  const router = createMemoryRouter(routes, { initialEntries: [path] })
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ThemeProvider attribute="class">
        <RouterProvider router={router} />
      </ThemeProvider>
    </QueryClientProvider>,
  )
  return router
}

const user = () => userEvent.setup()
const box = () => screen.getByRole("combobox", { name: "Search Packrat" }) as HTMLInputElement
const findBox = () => screen.findByRole("combobox", { name: "Search Packrat" })
const list = () => screen.queryByRole("listbox", { name: "Search results" })
const groups = () => within(list()!).getAllByRole("group").map((g) => g.getAttribute("aria-label"))
const options = (group?: string) =>
  within(group ? within(list()!).getByRole("group", { name: group }) : list()!).queryAllByRole("option")
const selected = () => options().find((o) => o.getAttribute("aria-selected") === "true")!
const ctrlK = (target: Element | Window = document.activeElement ?? document.body) =>
  fireEvent.keyDown(target, { key: "k", ctrlKey: true })

async function openWith(text: string) {
  const u = user()
  await u.click(await findBox())
  await screen.findByRole("listbox")
  if (text) await u.type(box(), text)
  return u
}

describe("where the search exists", () => {
  it.each(["/", "/browse", "/compare-list/play"])("is in the title bar on %s", async (path) => {
    await start(path)
    expect((await findBox()).closest("[data-slot=titlebar]")).not.toBeNull()
  })

  it.each<[string, { desktop?: boolean; platform?: "android" }]>([
    ["the web", { desktop: false }],
    ["Android", { platform: "android" }],
  ])("is not on %s", async (_name, options) => {
    await start("/", options)
    await screen.findByRole("heading", { name: options.desktop === false ? "dashboard" : "browse" })
    await flushTasks()
    expect(screen.queryByRole("combobox")).toBeNull()
    expect(document.querySelector("[data-slot=titlebar]")).toBeNull()
    ctrlK(window)
    expect(screen.queryByRole("listbox")).toBeNull()
  })

  it.each([
    ["the login screen", "/login", "login"],
    ["the error screen", "/nowhere", "Something went wrong"],
  ])("is not on %s, where the bar stays", async (_name, path, heading) => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    await start(path)
    await screen.findByText(heading)
    expect(document.querySelector("[data-slot=titlebar]")).not.toBeNull()
    expect(screen.queryByRole("combobox")).toBeNull()
  })

  it("is not there while the sign-in check is still running", async () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})))
    await start("/")
    await flushTasks()
    expect(document.querySelector("[data-slot=titlebar]")).not.toBeNull()
    expect(screen.queryByRole("combobox")).toBeNull()
  })
})

describe("grouping and order", () => {
  it("shows Pages, Library, Collections, Artists, Tags, then See all", async () => {
    items = [item(1, "Alpha li one")]
    await start()
    await openWith("li")
    await waitFor(() => expect(options("Library")).toHaveLength(1))
    expect(groups()).toEqual(["Pages", "Library", "All results"])
    expect(options("Pages").map((o) => o.textContent)).toEqual(["Library", "Compare list", "Browse Library"])
  })

  it("lists every group with counts and hides empty ones", async () => {
    await start()
    await openWith("alpha")
    await waitFor(() => expect(options("Library")).toHaveLength(2))
    expect(groups()).toEqual(["Library", "Collections", "Artists", "Tags", "All results"])
    expect(options("Library")[0]).toHaveTextContent("Alpha one1:05")
    expect(options("Collections")[0]).toHaveTextContent("Alpha shelf2 items")
    expect(options("Artists")[0]).toHaveTextContent("Alpha band1 item")
    expect(options("Tags")[0]).toHaveTextContent("Alpha label3 items")
    expect(options("All results")[0]).toHaveTextContent("See all results for “alpha” in Library")
  })

  it("says See all filters Browse on a Browse page", async () => {
    await start("/browse/collection/4")
    await openWith("alpha")
    await waitFor(() => expect(options("All results")[0]).toHaveTextContent("See all results for “alpha” in Browse"))
  })

  it("asks the Library's own search for the top 3, uncached", async () => {
    await start()
    await openWith("alpha")
    await waitFor(() => expect(options("Library")).toHaveLength(2))
    const search = requests.filter((r) => r.url.searchParams.has("q"))
    // Debounced: one request, not one per letter.
    expect(search).toHaveLength(1)
    expect(Object.fromEntries(search[0]!.url.searchParams)).toEqual({
      q: "alpha",
      sortKey: "downloadedAt",
      sortDir: "desc",
      page: "1",
      pageSize: "3",
    })
    expect(search[0]!.init.cache).toBe("no-store")
  })

  it("with no text shows what was played, then shortcuts", async () => {
    recent = [
      item(7, "Played last", { lastWatchedAt: "2027-01-01 10:00:00" }),
      item(8, "Played before", { lastWatchedAt: "2026-12-30 10:00:00" }),
      item(9, "Never played"),
    ]
    await start()
    await openWith("")
    await waitFor(() => expect(options("Recently played")).toHaveLength(2))
    expect(groups()).toEqual(["Recently played", "Go to"])
    expect(options("Recently played").map((o) => o.textContent)).toEqual(["Played last1:05", "Played before1:05"])
    expect(options("Go to").map((o) => o.textContent)).toEqual([
      "Downloads",
      "Library",
      "Collections",
      "Browse Library",
      "Settings",
    ])
  })

  it("offers only pages the sidebar shows", async () => {
    settings = { featureSubscriptionsEnabled: false, thumbnailEnhancementEnabled: false }
    await start()
    const u = await openWith("subscr")
    await screen.findByText("No results for “subscr”")
    await u.clear(box())
    await u.type(box(), "enhance")
    await screen.findByText("No results for “enhance”")
    await u.clear(box())
    await u.type(box(), "history")
    await waitFor(() => expect(options("Pages")).toHaveLength(1))
  })

  it("says so when nothing is found", async () => {
    await start()
    await openWith("zzz")
    expect(await screen.findByText("No results for “zzz”", { selector: "p:not([role])" })).toBeInTheDocument()
    expect(options()).toHaveLength(0)
  })

  it("shows loading, then an error with a retry", async () => {
    let release = () => {}
    hold = () => new Promise<void>((resolve) => (release = resolve))
    searchFails = true
    await start()
    const u = await openWith("one")
    expect(within(list()!).getByText("Searching…")).toBeInTheDocument()
    await waitFor(() => expect(requests.some((r) => r.url.searchParams.get("q") === "one")).toBe(true))
    await act(async () => release())
    // The list retries once on its own before giving up.
    await waitFor(() => expect(requests.filter((r) => r.url.searchParams.get("q") === "one")).toHaveLength(2), { timeout: 3000 })
    await act(async () => release())
    expect(await screen.findByText("Couldn't search the library.")).toBeInTheDocument()

    searchFails = false
    hold = () => undefined
    await u.click(within(list()!).getByRole("option", { name: "Try again" }))
    await waitFor(() => expect(options("Library")[0]).toHaveTextContent("Alpha one"))
  })

  it("never shows results for older text", async () => {
    const releases = new Map<string, () => void>()
    hold = (url) => new Promise<void>((resolve) => releases.set(url.searchParams.get("q")!, resolve))
    items = [item(1, "Alpha one"), item(2, "Alpha two")]
    await start()
    const u = await openWith("alpha o")
    await waitFor(() => expect(releases.has("alpha o")).toBe(true))
    await u.clear(box())
    await u.type(box(), "alpha t")
    await waitFor(() => expect(releases.has("alpha t")).toBe(true))
    // The older answer arrives late.
    await act(async () => releases.get("alpha o")!())
    await flushTasks()
    expect(options("Library")).toHaveLength(0)
    await act(async () => releases.get("alpha t")!())
    await waitFor(() => expect(options("Library").map((o) => o.textContent)).toEqual(["Alpha two1:05"]))
    // One more letter: the answer on screen is gone at once, not left until the next one arrives.
    await u.type(box(), "w")
    expect(options("Library")).toHaveLength(0)
  })
})

describe("keyboard", () => {
  it("opens with Ctrl+K from another field, and Escape gives the focus back", async () => {
    await start()
    const field = await screen.findByRole("textbox", { name: "page field" })
    await findBox()
    field.focus()
    ctrlK()
    expect(document.activeElement).toBe(box())
    expect(await screen.findByRole("listbox")).toBeInTheDocument()
    fireEvent.keyDown(box(), { key: "Escape" })
    expect(list()).toBeNull()
    expect(document.activeElement).toBe(field)
  })

  it("does nothing under a dialog or menu", async () => {
    await start()
    await findBox()
    const dialog = document.createElement("div")
    dialog.setAttribute("role", "dialog")
    await act(async () => void document.body.append(dialog))
    ctrlK(window)
    expect(list()).toBeNull()
    expect(box()).toBeDisabled()
    await act(async () => void dialog.remove())
    ctrlK(window)
    expect(await screen.findByRole("listbox")).toBeInTheDocument()
  })

  it("moves with Up and Down, wrapping, and opens with Enter", async () => {
    const router = await start()
    await openWith("alpha")
    await waitFor(() => expect(options("Library")).toHaveLength(2))
    const all = options()
    expect(selected()).toBe(all[0])
    expect(box()).toHaveAttribute("aria-activedescendant", all[0]!.id)
    fireEvent.keyDown(box(), { key: "ArrowUp" })
    expect(selected()).toBe(all.at(-1))
    fireEvent.keyDown(box(), { key: "ArrowDown" })
    fireEvent.keyDown(box(), { key: "ArrowDown" })
    expect(selected()).toBe(all[1])
    fireEvent.keyDown(box(), { key: "Enter" })
    await screen.findByRole("heading", { name: "item" })
    expect(router.state.location.pathname).toBe("/library/2")
    expect(router.state.location.state).toMatchObject({ from: "/" })
    expect(list()).toBeNull()
    expect(document.activeElement).not.toBe(box())
  })

  it("closes on a press outside, not on one in the list", async () => {
    await start()
    const u = await openWith("alpha")
    await waitFor(() => expect(options("Library")).toHaveLength(2))
    fireEvent.pointerDown(options()[0]!)
    expect(list()).not.toBeNull()
    await u.click(document.querySelector("[data-slot=title-search-backdrop]")!)
    expect(list()).toBeNull()
  })

  it("closes on Back", async () => {
    const router = await start("/library")
    await findBox()
    await act(async () => void router.navigate("/settings"))
    await openWith("")
    await act(async () => void router.navigate(-1))
    await waitFor(() => expect(list()).toBeNull())
  })

  it("stays open when the page only rewrites its own URL", async () => {
    const router = await start("/library")
    await openWith("")
    await act(async () => void router.navigate("/library?q=x", { replace: true }))
    await flushTasks()
    expect(list()).not.toBeNull()
  })
})

describe("opening a result", () => {
  async function pick(path: string, name: RegExp) {
    const router = await start(path)
    const u = await openWith("alpha")
    await waitFor(() => expect(options("Library")).toHaveLength(2))
    await u.click(within(list()!).getByRole("option", { name }))
    await flushTasks()
    return router.state.location
  }

  it.each([
    ["/", /Alpha one/, "/library/1"],
    ["/", /Alpha shelf/, "/library?collection=4&subcollections=1"],
    ["/", /Alpha band/, "/library?artist=5"],
    ["/", /Alpha label/, "/library?tags=Alpha+label"],
    ["/", /See all/, "/library?q=alpha"],
    ["/library?q=old", /See all/, "/library?q=alpha"],
    ["/browse", /Alpha one/, "/browse/1"],
    ["/browse", /Alpha shelf/, "/browse/collection/4"],
    ["/browse", /Alpha band/, "/browse/artist/5"],
    ["/browse", /See all/, "/browse?q=alpha"],
    ["/browse/1", /See all/, "/browse?q=alpha"],
    ["/browse/artist/5", /See all/, "/browse?q=alpha"],
    ["/browse?q=old", /See all/, "/browse?q=alpha"],
  ])("from %s, %s opens %s", async (from, name, to) => {
    const location = await pick(from, name)
    expect(location.pathname + location.search).toBe(to)
  })

  it("opens an artist on its Browse page in the Folders view, which has no artist filter", async () => {
    settings = { libraryView: "folders" }
    expect((await pick("/", /Alpha band/)).pathname).toBe("/browse/artist/5")
  })

  it("keeps the first list as the back target when going from item to item", async () => {
    const router = await start("/")
    await act(async () => void router.navigate("/library/9", { state: { from: "/library?year=2020" } }))
    const u = await openWith("alpha")
    await waitFor(() => expect(options("Library")).toHaveLength(2))
    await u.click(within(list()!).getByRole("option", { name: /Alpha one/ }))
    await flushTasks()
    expect(router.state.location.state).toMatchObject({ from: "/library?year=2020" })
  })
})

describe("privacy", () => {
  beforeEach(() => {
    privateNames = true
    items = [item(1, "Secret item", { blurred: true })]
    recent = [item(1, "Secret item", { blurred: true, lastWatchedAt: "2027-01-01 10:00:00" })]
  })

  // Text, accessible names, tooltips and image descriptions alike.
  const everything = () => document.querySelector("[data-slot=title-search-panel]")!.innerHTML
  const LEAKS = ["Secret item", "Secret shelf", "Secret band", "Secret label"]

  it.each(["/", "/browse"])("masks every group on %s", async (path) => {
    await start(path)
    await openWith("secret")
    await waitFor(() => expect(options("Library")).toHaveLength(1))
    for (const group of ["Library", "Collections", "Artists", "Tags"]) {
      expect(options(group)[0]!.textContent).toMatch(/Hidden-[0-9a-f]{8}/)
    }
    for (const name of LEAKS) expect(everything()).not.toContain(name)
    expect(options("Library")[0]!.querySelector("img")!.className).toContain("blur-")
  })

  it("masks recently played", async () => {
    await start()
    await openWith("")
    await waitFor(() => expect(options("Recently played")).toHaveLength(1))
    expect(options("Recently played")[0]).toHaveTextContent(/Hidden-/)
    expect(everything()).not.toContain("Secret item")
    expect(options("Recently played")[0]!.querySelector("img")!.className).toContain("blur-")
  })

  it("unmasks with the page's reveal-all", async () => {
    await start()
    const u = user()
    await u.click(await screen.findByRole("button", { name: "reveal all" }))
    await openWith("secret")
    await waitFor(() => expect(options("Library")).toHaveLength(1))
    for (const name of LEAKS) expect(list()!.textContent).toContain(name)
    expect(options("Library")[0]!.querySelector("img")!.className).not.toContain("blur-")
  })

  it("stores nothing that was typed or found", async () => {
    await start()
    const u = await openWith("secret")
    await waitFor(() => expect(options("Library")).toHaveLength(1))
    await u.keyboard("{Escape}")
    const stored = JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie]).toLowerCase()
    expect(stored).not.toContain("secret")
    expect(box()).toHaveAttribute("autocomplete", "off")
    expect(box().value).toBe("")
  })
})
