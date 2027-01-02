import { act, fireEvent, screen, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { mountTitleBar } from "@/lib/mountTitleBar"
import { enterTauri, leaveTauri } from "@/test/tauriShell"

const shell = vi.hoisted(() => {
  const state = { maximized: false, resized: null as null | (() => void) }
  const win = {
    minimize: vi.fn(() => Promise.resolve()),
    toggleMaximize: vi.fn(() => Promise.resolve()),
    close: vi.fn(() => Promise.resolve()),
    isMaximized: vi.fn(() => Promise.resolve(state.maximized)),
    onResized: vi.fn((cb: () => void) => {
      state.resized = cb
      return Promise.resolve(() => {})
    }),
  }
  return { state, win }
})
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => shell.win }))

let unmount = () => {}
const mount = () => act(async () => void (unmount = mountTitleBar()))
const button = (name: string) => screen.getByRole("button", { name })
const titleBar = () => document.querySelector('[data-slot="titlebar"]')

beforeEach(() => {
  shell.state.maximized = false
  shell.state.resized = null
  vi.clearAllMocks()
  window.history.replaceState({ idx: 0 }, "", "/")
  // A saved server, so the app is not on the connect screen.
  localStorage.setItem("packrat.profiles", JSON.stringify([{ id: "a", name: "A", url: "http://a.test", lastUsedAt: 0 }]))
  localStorage.setItem("packrat.activeProfile", "a")
  return () => {
    act(() => unmount())
    unmount = () => {}
    leaveTauri()
    document.body.removeAttribute("style")
  }
})

describe("where the title bar exists", () => {
  it("is there in the desktop shell and marks <html>", async () => {
    enterTauri()
    await mount()
    expect(titleBar()).not.toBeNull()
    expect(document.documentElement).toHaveAttribute("data-titlebar")
  })

  it.each([
    ["the app", () => {}],
    ["the connect screen", () => localStorage.clear()],
  ])("shows the logo and name before the buttons on %s", async (_, prepare) => {
    enterTauri()
    prepare()
    await mount()
    const name = screen.getByText("Packrat")
    expect(titleBar()).toContainElement(name)
    expect(name.closest("a, button")).toBeNull()
    expect(name.parentElement?.querySelector("svg")).not.toBeNull()
    const toggle = button("Collapse sidebar")
    expect(name.compareDocumentPosition(toggle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it("forwards scroll keys to #root on desktop only, until unmounted", async () => {
    const root = document.createElement("div")
    root.id = "root"
    Object.defineProperty(root, "scrollHeight", { value: 2000 })
    Object.defineProperty(root, "clientHeight", { value: 500 })
    root.scrollTo = vi.fn()
    document.body.append(root)
    const pageDown = () => fireEvent.keyDown(document.body, { key: "PageDown" })

    await mount() // the web app
    pageDown()
    expect(root.scrollTo).not.toHaveBeenCalled()

    enterTauri()
    await mount()
    pageDown()
    expect(root.scrollTo).toHaveBeenCalledTimes(1)

    act(() => unmount())
    unmount = () => {}
    pageDown()
    expect(root.scrollTo).toHaveBeenCalledTimes(1)
    root.remove()
  })

  it.each([
    ["the web app", () => {}],
    ["the Android app", () => enterTauri("android")],
  ])("is not there in %s", async (_, enter) => {
    enter()
    await mount()
    expect(titleBar()).toBeNull()
    expect(document.documentElement).not.toHaveAttribute("data-titlebar")
  })

  it("renders under VITE_DESKTOP in a browser, its window buttons doing nothing", async () => {
    vi.stubEnv("VITE_DESKTOP", "true")
    const errors = vi.spyOn(console, "error")
    await mount()
    for (const name of ["Minimize window", "Maximize window", "Close window"]) {
      await act(async () => void fireEvent.click(button(name)))
    }
    expect(shell.win.close).not.toHaveBeenCalled()
    expect(shell.win.isMaximized).not.toHaveBeenCalled()
    expect(errors).not.toHaveBeenCalled()
    errors.mockRestore()
  })
})

describe("window buttons", () => {
  beforeEach(() => enterTauri())

  it.each([
    ["Minimize window", "minimize"],
    ["Maximize window", "toggleMaximize"],
    ["Close window", "close"],
  ] as const)("%s calls %s", async (name, method) => {
    await mount()
    fireEvent.click(button(name))
    await waitFor(() => expect(shell.win[method]).toHaveBeenCalledTimes(1))
  })

  it("follows the window's maximized state, however it changed", async () => {
    await mount()
    await waitFor(() => expect(shell.state.resized).not.toBeNull())
    shell.state.maximized = true
    act(() => shell.state.resized?.())
    await screen.findByRole("button", { name: "Restore window" })
    shell.state.maximized = false
    act(() => shell.state.resized?.())
    await screen.findByRole("button", { name: "Maximize window" })
  })

  it("keeps presses on the bar away from the document, so an open dialog isn't dismissed", async () => {
    await mount()
    const outside = vi.fn()
    const mousedown = vi.fn()
    document.addEventListener("pointerdown", outside)
    document.addEventListener("mousedown", mousedown)
    fireEvent.pointerDown(button("Close window"))
    fireEvent.mouseDown(titleBar()!)
    expect(outside).not.toHaveBeenCalled()
    // The shell's window dragging listens for this one, so it must get through.
    expect(mousedown).toHaveBeenCalled()
    document.removeEventListener("pointerdown", outside)
    document.removeEventListener("mousedown", mousedown)
  })
})

describe("back and forward", () => {
  beforeEach(() => enterTauri())

  it("are disabled when there is nowhere to go", async () => {
    await mount()
    expect(button("Back")).toBeDisabled()
    expect(button("Forward")).toBeDisabled()
  })

  it("follow the router's history", async () => {
    await mount()
    act(() => window.history.pushState({ idx: 1 }, "", "/library"))
    expect(button("Back")).toBeEnabled()
    expect(button("Forward")).toBeDisabled()

    fireEvent.click(button("Back"))
    await waitFor(() => expect(button("Forward")).toBeEnabled())
    expect(button("Back")).toBeDisabled()

    fireEvent.click(button("Forward"))
    await waitFor(() => expect(button("Back")).toBeEnabled())
    expect(button("Forward")).toBeDisabled()
  })

  it("forgets what was ahead after a new navigation", async () => {
    await mount()
    act(() => window.history.pushState({ idx: 1 }, "", "/library"))
    act(() => window.history.pushState({ idx: 2 }, "", "/tags"))
    fireEvent.click(button("Back"))
    await waitFor(() => expect(button("Forward")).toBeEnabled())
    act(() => window.history.pushState({ idx: 2 }, "", "/artists"))
    expect(button("Forward")).toBeDisabled()
  })

  it("are disabled under a modal layer", async () => {
    await mount()
    act(() => window.history.pushState({ idx: 1 }, "", "/library"))
    expect(button("Back")).toBeEnabled()
    document.body.style.pointerEvents = "none"
    await waitFor(() => expect(button("Back")).toBeDisabled())
    expect(button("Close window")).toBeEnabled()
  })

  it("are disabled on the connect screen", async () => {
    localStorage.clear()
    window.history.replaceState({ idx: 1 }, "", "/")
    await mount()
    expect(button("Back")).toBeDisabled()
  })
})
