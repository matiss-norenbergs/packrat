import { act, fireEvent, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { FloatingActionDock } from "@/components/FloatingActionDock"
import { mountTitleBar } from "@/lib/mountTitleBar"
import { mockFetch, renderWithProviders } from "@/test/mockApi"
import { enterTauri, leaveTauri } from "@/test/tauriShell"

vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({ isMaximized: () => Promise.resolve(false), onResized: () => Promise.resolve(() => {}) }),
}))
vi.mock("@tauri-apps/api/app", () => ({ getVersion: () => Promise.resolve("0.18.2") }))

import { MobileNav } from "./MobileNav"
import { Sidebar } from "./Sidebar"

let features: Record<string, unknown> = {}
let unmount = () => {}

beforeEach(() => {
  features = {}
  window.history.replaceState({ idx: 0 }, "", "/")
  localStorage.setItem("packrat.profiles", JSON.stringify([{ id: "a", name: "Home", url: "http://a.test", lastUsedAt: 0 }]))
  localStorage.setItem("packrat.activeProfile", "a")
  mockFetch((url) => {
    if (url.endsWith("/settings")) return { status: 200, body: features }
    if (url.endsWith("/actions")) return { status: 200, body: [{ id: 1, label: "Start SD", confirm: false }] }
    if (url.endsWith("/proxy/status")) return { status: 200, body: { configured: true, reachable: true } }
    if (url.endsWith("/ytdlp/version")) return { status: 200, body: { currentVersion: "2026.11.01" } }
    if (url.endsWith("/version")) return { status: 200, body: { version: "1.4.0" } }
    return { status: 200, body: {} }
  })
  return () => {
    act(() => unmount())
    unmount = () => {}
    leaveTauri()
    document.body.removeAttribute("style")
  }
})

async function setup({ sidebar = true } = {}) {
  await act(async () => void (unmount = mountTitleBar()))
  const view = renderWithProviders(<FloatingActionDock>{sidebar ? <Sidebar /> : <main>no sidebar</main>}</FloatingActionDock>)
  return { view, user: userEvent.setup() }
}

const rail = () => document.querySelector('[data-slot="sidebar"]')!
const toggle = () => screen.getByRole("button", { name: /^(Collapse|Expand) sidebar$/ })
const ctrlB = (target: Element = document.body) => fireEvent.keyDown(target, { key: "b", ctrlKey: true })
const isCollapsed = () => rail().classList.contains("w-13")

describe("desktop sidebar", () => {
  beforeEach(() => enterTauri())

  it("leaves the logo and name to the title bar", async () => {
    await setup()
    await screen.findByRole("button", { name: "Actions" })
    expect(rail()).not.toHaveTextContent("Packrat")
    expect(rail().querySelector("linearGradient")).toBeNull()
    expect(document.querySelector('[data-slot="titlebar"]')).toHaveTextContent("Packrat")
  })

  it("collapses to named icons and remembers it", async () => {
    const { user, view } = await setup()
    await screen.findByRole("button", { name: "Actions" })
    expect(toggle()).toHaveAccessibleName("Collapse sidebar")
    await user.click(toggle())

    expect(toggle()).toHaveAccessibleName("Expand sidebar")
    expect(isCollapsed()).toBe(true)
    expect(rail()).not.toHaveTextContent(/Packrat|Dashboard|yt-dlp|Desktop|Log out/)
    for (const name of ["Browse Library", "Dashboard", "Library", "Settings", "Actions", "Switch server (Home)", "Log out"]) {
      expect(screen.getByRole(name === "Actions" || name.startsWith("Switch") || name === "Log out" ? "button" : "link", { name })).toBeInTheDocument()
    }
    expect(screen.getByRole("link", { name: "Dashboard" })).toHaveAttribute("aria-current", "page")
    expect(await screen.findByRole("link", { name: "Downloads. Proxy is configured and reachable" })).toContainElement(
      document.querySelector<HTMLElement>('[data-slot="nav-status"]'),
    )
    expect(localStorage.getItem("packrat.sidebarCollapsed")).toBe("true")

    view.unmount()
    renderWithProviders(<Sidebar />)
    expect(isCollapsed()).toBe(true)
  })

  it("shows the tooltip of a focused icon only while collapsed", async () => {
    await setup()
    const library = screen.getByRole("link", { name: "Library" })
    act(() => library.focus())
    expect(screen.queryByRole("tooltip")).toBeNull()
    act(() => library.blur())
    act(() => void ctrlB())
    // The same element, so focus would have survived the toggle.
    expect(screen.getByRole("link", { name: "Library" })).toBe(library)
    act(() => library.focus())
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Library")
  })

  it("applies the same feature and setting rules", async () => {
    features = { featureSubscriptionsEnabled: false, thumbnailEnhancementEnabled: true }
    localStorage.setItem("packrat.sidebarCollapsed", "true")
    await setup()
    expect(await screen.findByRole("link", { name: /^AI Enhancement\./ })).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByRole("link", { name: "Subscriptions" })).toBeNull())
  })

  it("keeps focus on the toggle", async () => {
    const { user } = await setup()
    act(() => toggle().focus())
    await user.keyboard("{Enter}")
    expect(isCollapsed()).toBe(true)
    expect(toggle()).toHaveFocus()
  })

  it("moves the floating dock with the sidebar", async () => {
    await setup()
    const dock = () => document.querySelector('[data-slot="floating-action-dock"]')!
    expect(dock().className).toContain("14rem")
    act(() => void ctrlB())
    expect(dock().className).toContain("3.25rem")
  })

  it("toggles with Ctrl+B, but not while typing", async () => {
    await setup()
    act(() => void ctrlB())
    expect(isCollapsed()).toBe(true)
    act(() => void ctrlB())
    expect(isCollapsed()).toBe(false)

    const editable = document.createElement("div")
    editable.setAttribute("contenteditable", "true")
    const fields = [document.createElement("input"), document.createElement("textarea"), editable]
    for (const field of fields) {
      document.body.append(field)
      act(() => void ctrlB(field))
      expect(isCollapsed()).toBe(false)
      field.remove()
    }
    act(() => void fireEvent.keyDown(document.body, { key: "b" }))
    expect(isCollapsed()).toBe(false)
  })

  it.each(["dialog", "alertdialog", "menu"])("ignores Ctrl+B and disables the toggle while a %s is open", async (role) => {
    await setup()
    const layer = document.createElement("div")
    layer.setAttribute("role", role)
    await act(async () => void document.body.append(layer))
    expect(toggle()).toBeDisabled()
    act(() => void ctrlB())
    expect(isCollapsed()).toBe(false)
    await act(async () => layer.remove())
    expect(toggle()).toBeEnabled()
    act(() => void ctrlB())
    expect(isCollapsed()).toBe(true)
  })

  it("is disabled under a modal layer", async () => {
    await setup()
    await act(async () => void (document.body.style.pointerEvents = "none"))
    expect(toggle()).toBeDisabled()
    act(() => void ctrlB())
    expect(isCollapsed()).toBe(false)
  })

  it("is disabled, and Ctrl+B does nothing, without a sidebar", async () => {
    await setup({ sidebar: false })
    expect(toggle()).toBeDisabled()
    act(() => void ctrlB())
    expect(localStorage.getItem("packrat.sidebarCollapsed")).toBeNull()
  })

  it("is disabled below md, where the drawer replaces the sidebar", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} }))
    await setup()
    expect(toggle()).toBeDisabled()
  })

  it("leaves the drawer full width with labels, without a second brand", async () => {
    localStorage.setItem("packrat.sidebarCollapsed", "true")
    const user = userEvent.setup()
    const { container } = renderWithProviders(<MobileNav />)
    expect(container).not.toHaveTextContent("Packrat")
    expect(container.querySelector("linearGradient")).toBeNull()
    await user.click(screen.getByRole("button", { name: "Open menu" }))
    const dialog = await screen.findByRole("dialog")
    expect(dialog).toHaveTextContent("Dashboard")
    expect(dialog).toHaveTextContent("Log out")
    expect(dialog.querySelector("linearGradient")).toBeNull()
    expect(screen.queryByText("Packrat")).toBeNull()
    await user.click(screen.getByRole("button", { name: "Close menu" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  })
})

describe.each([
  ["the web app", () => {}],
  ["the Android app", () => enterTauri("android")],
])("%s", (_, enter) => {
  it("ignores the saved state and Ctrl+B", async () => {
    enter()
    localStorage.setItem("packrat.sidebarCollapsed", "true")
    await setup()
    expect(screen.queryByRole("button", { name: /sidebar$/ })).toBeNull()
    expect(isCollapsed()).toBe(false)
    expect(rail().className).toBe("hidden h-app flex-col border-r border-sidebar-border bg-sidebar md:flex w-56")
    act(() => void ctrlB())
    expect(localStorage.getItem("packrat.sidebarCollapsed")).toBe("true")
    expect(screen.getByRole("link", { name: "Dashboard" })).not.toHaveAttribute("data-state")
    expect(rail()).toHaveTextContent("Packrat")
    expect(rail().querySelector("linearGradient")).not.toBeNull()
  })

  it("keeps the brand in the mobile header and drawer", async () => {
    enter()
    const user = userEvent.setup()
    const { container } = renderWithProviders(<MobileNav />)
    expect(container).toHaveTextContent("Packrat")
    await user.click(screen.getByRole("button", { name: "Open menu" }))
    const dialog = await screen.findByRole("dialog")
    expect(dialog.querySelector("linearGradient")).not.toBeNull()
  })
})
