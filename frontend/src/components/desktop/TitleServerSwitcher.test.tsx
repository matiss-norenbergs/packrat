import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { ThemeProvider } from "next-themes"
import { RouterProvider, createMemoryRouter } from "react-router-dom"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { TooltipProvider } from "@/components/ui/tooltip"
import { AppLayout } from "@/layouts/AppLayout"
import { BrowseLayout } from "@/layouts/BrowseLayout"
import { ImmersiveLayout } from "@/layouts/ImmersiveLayout"
import { mountTitleBar } from "@/lib/mountTitleBar"
import { renameProfile } from "@/lib/server"
import { activateProfile, addProfile, getActiveProfile, isAddingServer } from "@/lib/serverProfiles"
import { LoginPage } from "@/pages/LoginPage"
import { flushTasks } from "@/test/settle"
import { enterTauri, leaveTauri } from "@/test/tauriShell"

// The real title bar, layouts, sidebar and login page.
const reloadApp = vi.fn()
vi.mock("@/lib/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/server")>()),
  reloadApp: () => reloadApp(),
}))
vi.mock("@/hooks/useDownloadsSocket", () => ({ useDownloadsSocket: () => {} }))
vi.mock("@/components/browse/MiniPlayerDock", () => ({ MiniPlayerDock: () => null }))
vi.mock("@/components/ui/sonner", () => ({ Toaster: () => null }))
vi.mock("@/components/sidebar/HostActionsMenu", () => ({ HostActionsMenu: () => null }))
vi.mock("@/components/desktop/AppUpdateEntry", () => ({ AppUpdateEntry: () => null }))
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({ isMaximized: () => Promise.resolve(false), onResized: () => Promise.resolve(() => {}) }),
}))
vi.mock("@tauri-apps/api/app", () => ({ getVersion: () => Promise.resolve("0.18.2") }))

let unmountBar = () => {}
let authenticated = true
// What GET /api/version answers: a version, "loading" (never answers) or "error".
let serverVersion: string = "1.8.0"
let homeId = ""
let workId = ""

beforeEach(() => {
  reloadApp.mockReset()
  authenticated = true
  serverVersion = "1.8.0"
  homeId = addProfile("http://nas:50505", "Home").id
  workId = addProfile("https://packrat.work.example", "Work").id
  activateProfile(homeId)
  // jsdom lacks these, and Radix's menu calls them.
  window.HTMLElement.prototype.scrollIntoView = vi.fn()
  window.HTMLElement.prototype.hasPointerCapture = vi.fn()
  window.HTMLElement.prototype.releasePointerCapture = vi.fn()
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {} }))
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string) => {
      const isVersion = input.endsWith("/api/version")
      if (isVersion && serverVersion === "loading") await new Promise(() => {})
      const failed = isVersion && serverVersion === "error"
      return {
        ok: !failed,
        status: failed ? 500 : 200,
        statusText: failed ? "500" : "200",
        headers: { get: () => null },
        json: async () =>
          input.endsWith("/auth/status") ? { setupRequired: false, authenticated } : isVersion ? { version: serverVersion } : {},
      }
    }),
  )
  window.scrollTo = () => {}
  Element.prototype.scrollTo = () => {}
  window.history.replaceState({ idx: 0 }, "", "/")
  return () => {
    act(() => unmountBar())
    unmountBar = () => {}
    leaveTauri()
    document.body.removeAttribute("style")
  }
})

const heading = (text: string) => <h1>{text}</h1>
const routes = [
  { element: <AppLayout />, children: [{ path: "/", element: heading("dashboard") }, { path: "/settings", element: heading("settings") }] },
  {
    element: <BrowseLayout />,
    children: [
      { path: "/browse", element: heading("browse") },
      { path: "/browse/:id", element: heading("player") },
    ],
  },
  { element: <ImmersiveLayout />, children: [{ path: "/compare-list/play", element: heading("compare") }] },
  { path: "/login", element: <LoginPage /> },
]

async function start(path = "/", platform: "desktop" | "android" | "web" = "desktop") {
  if (platform !== "web") enterTauri(platform)
  await act(async () => void (unmountBar = mountTitleBar()))
  const router = createMemoryRouter(routes, { initialEntries: [path] })
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ThemeProvider attribute="class">
        <TooltipProvider>
          <RouterProvider router={router} />
        </TooltipProvider>
      </ThemeProvider>
    </QueryClientProvider>,
  )
  await act(() => flushTasks())
  return router
}

const switchers = () => screen.queryAllByRole("button", { name: /^Switch server/ })
const switcher = () => screen.getByRole("button", { name: /^Switch server/ })
const bar = () => document.querySelector('[data-slot="titlebar"]')
const item = (name: RegExp | string) => screen.findByRole("menuitem", { name })

async function openMenu() {
  const user = userEvent.setup()
  await user.click(switcher())
  await screen.findByRole("menu")
  return user
}

describe("where the switcher is", () => {
  it.each(["/", "/settings", "/browse", "/browse/9", "/compare-list/play"])("is once, in the title bar, on %s", async (path) => {
    await start(path)
    await waitFor(() => expect(switchers()).toHaveLength(1))
    expect(switcher().closest("[data-slot=titlebar]")).toBe(bar())
    expect(switcher()).toHaveAccessibleName("Switch server (Home)")
    expect(switcher()).toHaveTextContent("Home")
    // Before Minimize.
    const minimize = screen.getByRole("button", { name: "Minimize window" })
    expect(switcher().compareDocumentPosition(minimize) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it("is not in the sidebar, which keeps its other entries", async () => {
    await start("/")
    const sidebar = document.querySelector('[data-slot="sidebar"]')!
    expect(sidebar).toHaveTextContent("Log out")
    expect(await screen.findByText("Desktop")).toBeInTheDocument()
    expect(sidebar).not.toHaveTextContent("Home")
    expect(sidebar.querySelector('[aria-label^="Switch server"]')).toBeNull()
  })

  it("is not in the narrow window's drawer, and the one in the bar waits for it to close", async () => {
    await start("/")
    const user = userEvent.setup()
    await user.click(screen.getByRole("button", { name: "Open menu" }))
    const drawer = await screen.findByRole("dialog")
    expect(drawer).toHaveTextContent("Log out")
    expect(drawer.querySelector('[aria-label^="Switch server"]')).toBeNull()
    // The drawer hides everything else from assistive technology, the bar included.
    const inBar = bar()!.querySelector('[aria-label^="Switch server"]')!
    await waitFor(() => expect(inBar).toBeDisabled())
    await user.click(screen.getByRole("button", { name: "Close menu" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    await waitFor(() => expect(switcher()).toBeEnabled())
  })

  it("is not on the login screen, which keeps its Change server link", async () => {
    authenticated = false
    await start("/login")
    expect(await screen.findByRole("button", { name: "Change server" })).toBeInTheDocument()
    expect(bar()).not.toBeNull()
    expect(switchers()).toHaveLength(0)
  })

  it("is not on the connect screen, which mounts no signed-in layout", async () => {
    localStorage.clear()
    enterTauri()
    await act(async () => void (unmountBar = mountTitleBar()))
    expect(bar()).not.toBeNull()
    expect(switchers()).toHaveLength(0)
    expect(bar()!.querySelector('[data-slot="titlebar-server"]')).toBeEmptyDOMElement()
  })

  it.each(["web", "android"] as const)("is nowhere on %s", async (platform) => {
    await start("/browse", platform)
    await screen.findByRole("heading", { name: "browse" })
    expect(bar()).toBeNull()
    expect(switchers()).toHaveLength(0)
  })
})

describe("in the title bar", () => {
  it("follows a rename of the current server without a reload", async () => {
    await start()
    act(() => renameProfile(homeId, "Basement NAS"))
    expect(switcher()).toHaveAccessibleName("Switch server (Basement NAS)")
    expect(switcher()).toHaveTextContent("Basement NAS")
  })

  it("lists the servers with the current one marked, plus Add and Manage", async () => {
    await start()
    await openMenu()
    const home = await item(/Home/)
    expect(home).toContainElement(screen.getByLabelText("Current server"))
    expect(screen.getAllByLabelText("Current server")).toHaveLength(1)
    await item(/Work/)
    await item("Add server…")
    await item("Manage servers")
  })

  it("switching activates the chosen profile and reloads, without touching tokens", async () => {
    localStorage.setItem(`packrat.token.${workId}`, "work-token")
    await start()
    const user = await openMenu()
    await user.click(await item(/Work/))
    expect(getActiveProfile()?.id).toBe(workId)
    expect(reloadApp).toHaveBeenCalledOnce()
    expect(localStorage.getItem(`packrat.token.${workId}`)).toBe("work-token")
  })

  it("choosing the current server does nothing, and focus returns to the button", async () => {
    await start()
    const user = await openMenu()
    await user.click(await item(/Home/))
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull())
    expect(reloadApp).not.toHaveBeenCalled()
    expect(switcher()).toHaveFocus()
  })

  it("Add server… raises the connect screen flag and reloads, keeping the current server", async () => {
    await start()
    const user = await openMenu()
    await user.click(await item("Add server…"))
    expect(isAddingServer()).toBe(true)
    expect(reloadApp).toHaveBeenCalledOnce()
    expect(getActiveProfile()?.id).toBe(homeId)
  })

  it.each(["/", "/browse", "/browse/9"])("Manage servers opens the Desktop settings from %s", async (path) => {
    const router = await start(path)
    const user = await openMenu()
    await user.click(await item("Manage servers"))
    await waitFor(() => expect(router.state.location.pathname).toBe("/settings"))
    expect(router.state.location.search).toBe("?tab=desktop")
    await waitFor(() => expect(switcher()).toBeEnabled())
  })

  it("closes on a press elsewhere on the bar, which the menu itself never hears", async () => {
    await start()
    await openMenu()
    fireEvent.pointerDown(bar()!)
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull())
  })

  it("is disabled under a dialog, and closes if one opens over its menu", async () => {
    await start()
    await openMenu()
    const dialog = document.createElement("div")
    dialog.setAttribute("role", "dialog")
    act(() => void document.body.append(dialog))
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull())
    expect(bar()!.querySelector('[aria-label^="Switch server"]')).toBeDisabled()
    act(() => dialog.remove())
    await waitFor(() => expect(switcher()).toBeEnabled())
  })

  it("has the icon-only and touch sizes, and shows the name only from lg up", async () => {
    await start()
    expect(switcher()).toHaveClass("w-7", "lg:w-auto", "pointer-coarse:h-11", "pointer-coarse:min-w-11")
    expect(screen.getByText("Home")).toHaveClass("hidden", "lg:block", "truncate")
  })
})

describe("the server's version", () => {
  const line = () => screen.queryByText(/^Server v/)

  it.each(["/", "/browse"])("is under the current server's address only, on %s", async (path) => {
    await start(path)
    // The button doesn't change. Checked before the menu opens, which hides the bar from assistive technology.
    expect(switcher()).toHaveAccessibleName("Switch server (Home)")
    expect(switcher()).not.toHaveTextContent("1.8.0")
    await openMenu()
    expect(await screen.findByText("Server v1.8.0")).toBeInTheDocument()
    expect(await item(/Home/)).toHaveTextContent("http://nas:50505Server v1.8.0")
    expect(await item(/Work/)).not.toHaveTextContent("Server v")
    // Only the current server is asked.
    const asked = vi.mocked(fetch).mock.calls.map(([url]) => String(url)).filter((url) => url.endsWith("/api/version"))
    expect(new Set(asked)).toEqual(new Set(["http://nas:50505/api/version"]))
  })

  it.each(["loading", "error"])("has no line while it is %s", async (state) => {
    serverVersion = state
    await start()
    await openMenu()
    // The request was made and, for an error, has been answered.
    expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).endsWith("/api/version"))).toBe(true)
    await act(() => flushTasks())
    expect(await item(/Home/)).toHaveTextContent(/^Homehttp:\/\/nas:50505$/)
    expect(line()).toBeNull()
  })

  it("is not in the login screen's menu", async () => {
    authenticated = false
    await start("/login")
    const user = userEvent.setup()
    await user.click(await screen.findByRole("button", { name: "Change server" }))
    await item(/Home/)
    await act(() => flushTasks())
    expect(line()).toBeNull()
  })
})
