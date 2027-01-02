import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { ThemeProvider } from "next-themes"
import { RouterProvider, createMemoryRouter } from "react-router-dom"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { TooltipProvider } from "@/components/ui/tooltip"
import { AppLayout } from "@/layouts/AppLayout"
import { BrowseLayout } from "@/layouts/BrowseLayout"
import { mountTitleBar } from "@/lib/mountTitleBar"
import { registerSidebar } from "@/lib/sidebarState"
import { flushTasks } from "@/test/settle"
import { enterTauri, leaveTauri } from "@/test/tauriShell"

// The real title bar, layouts and Browse header; the sidebar is stubbed to just registering itself.
vi.mock("@/hooks/useDownloadsSocket", () => ({ useDownloadsSocket: () => {} }))
vi.mock("@/components/sidebar/Sidebar", async () => {
  const { useEffect } = await import("react")
  return {
    Sidebar: () => {
      useEffect(() => registerSidebar(), [])
      return null
    },
  }
})
vi.mock("@/components/sidebar/MobileNav", () => ({ MobileNav: () => null }))
vi.mock("@/components/browse/MiniPlayerDock", () => ({ MiniPlayerDock: () => null }))
vi.mock("@/components/ui/sonner", () => ({ Toaster: () => null }))
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({ isMaximized: () => Promise.resolve(false), onResized: () => Promise.resolve(() => {}) }),
}))

const BROWSE_PATHS = ["/browse", "/browse?q=x", "/browse/collection/4", "/browse/artist/5", "/browse/9"]

let unmountBar = () => {}

beforeEach(() => {
  localStorage.setItem("packrat.profiles", JSON.stringify([{ id: "a", name: "A", url: "http://a.test", lastUsedAt: 0 }]))
  localStorage.setItem("packrat.activeProfile", "a")
  // Wide enough for the sidebar.
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {} }))
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string) => ({
      ok: true,
      status: 200,
      statusText: "200",
      headers: { get: () => null },
      json: async () => (input.endsWith("/auth/status") ? { setupRequired: false, authenticated: true } : {}),
    })),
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

async function start(path: string, platform: "desktop" | "android" | "web" = "desktop") {
  if (platform !== "web") enterTauri(platform)
  await act(async () => void (unmountBar = mountTitleBar()))
  const router = createMemoryRouter(
    [
      {
        element: <AppLayout />,
        children: [
          { path: "/", element: <h1>dashboard</h1> },
          { path: "/settings", element: <h1>settings</h1> },
        ],
      },
      {
        element: <BrowseLayout />,
        children: [
          { path: "/browse", element: <h1>browse</h1> },
          { path: "/browse/collection/:id", element: <h1>browse</h1> },
          { path: "/browse/artist/:id", element: <h1>browse</h1> },
          { path: "/browse/:id", element: <h1>browse</h1> },
        ],
      },
    ],
    { initialEntries: [path] },
  )
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ThemeProvider attribute="class">
        <TooltipProvider>
          <RouterProvider router={router} />
        </TooltipProvider>
      </ThemeProvider>
    </QueryClientProvider>,
  )
  await screen.findByRole("heading")
  await act(() => flushTasks())
  return router
}

const manage = () => screen.queryByRole("button", { name: "Manage library" })
const toggle = () => screen.queryByRole("button", { name: /(Collapse|Expand) sidebar/ })
const webHeaderLink = () => document.querySelector('a[href="/"]')
const slotIndex = (el: Element) => [...el.parentElement!.children].indexOf(el)

describe("desktop app", () => {
  it.each(BROWSE_PATHS)("%s has no header, and Manage library in the toggle's place", async (path) => {
    await start(path)
    expect(document.querySelector("#root header, main header")).toBeNull()
    expect(webHeaderLink()).toBeNull()
    expect(document.querySelectorAll("header")).toHaveLength(1) // the title bar
    expect(toggle()).toBeNull()
    expect(manage()).toBeEnabled()
    expect(manage()!.closest("[data-slot=titlebar]")).not.toBeNull()
    expect(manage()).toHaveClass("pointer-coarse:size-11")
    expect(manage()!.querySelector(".lucide-layout-dashboard")).not.toBeNull()
  })

  it("Manage library goes to /, where the toggle returns in the same slot", async () => {
    const router = await start("/browse/collection/4")
    const position = slotIndex(manage()!)
    expect(slotIndex(screen.getByRole("button", { name: "Back" }))).toBe(position + 1)
    fireEvent.click(manage()!)
    await waitFor(() => expect(router.state.location.pathname).toBe("/"))
    await waitFor(() => expect(toggle()).toBeEnabled())
    expect(manage()).toBeNull()
    expect(slotIndex(toggle()!)).toBe(position)
    expect(slotIndex(screen.getByRole("button", { name: "Back" }))).toBe(position + 1)
  })

  it.each(["/", "/settings"])("%s keeps the toggle", async (path) => {
    await start(path)
    expect(toggle()).toBeEnabled()
    expect(manage()).toBeNull()
  })

  it("disables Manage library under a dialog or menu", async () => {
    await start("/browse")
    const menu = document.createElement("div")
    menu.setAttribute("role", "menu")
    act(() => void document.body.append(menu))
    await waitFor(() => expect(manage()).toBeDisabled())
    act(() => menu.remove())
    await waitFor(() => expect(manage()).toBeEnabled())
  })

  it("does nothing on Ctrl+B on Browse", async () => {
    await start("/browse")
    expect(fireEvent.keyDown(window, { key: "b", ctrlKey: true })).toBe(true) // not prevented
    expect(localStorage.getItem("packrat.sidebarCollapsed")).toBeNull()
  })

  it("scrolls to the top when the search filter changes, not only the page", async () => {
    const router = await start("/browse")
    const scrollTo = vi.fn()
    window.scrollTo = scrollTo
    await act(async () => void (await router.navigate("/browse?q=x")))
    expect(scrollTo).toHaveBeenCalledTimes(1)
  })
})

describe.each(["web", "android"] as const)("%s (unchanged)", (platform) => {
  it("keeps the Browse header and has no title bar button", async () => {
    await start("/browse", platform)
    expect(screen.getByRole("link", { name: /Packrat/ })).toHaveAttribute("href", "/browse")
    expect(screen.getByRole("button", { name: "Search" })).toBeInTheDocument()
    if (platform === "web") expect(webHeaderLink()).not.toBeNull()
    else expect(screen.getByRole("button", { name: "App menu" })).toBeInTheDocument()
    expect(manage()).toBeNull()
  })
})
