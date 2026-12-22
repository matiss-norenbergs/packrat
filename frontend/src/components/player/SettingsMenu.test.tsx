import { screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { toast } from "sonner"
import { afterEach, describe, expect, it, vi } from "vitest"
import { BROWSE_AUTOPLAY_KEY } from "@/hooks/useBrowsePrefs"
import { settingsQueryKey } from "@/hooks/useSettings"
import { flushTasks, settleQueries } from "@/test/settle"
import { bodyOf, mockFetch, renderWithProviders } from "@/test/mockApi"
import { enterTauri, leaveTauri } from "@/test/tauriShell"
import { SettingsMenu } from "./PlayerParts"

afterEach(() => {
  leaveTauri()
  vi.restoreAllMocks()
})

// A settings server that stores what it is sent. `patchStatus` makes saves fail; `hold()` keeps the
// next saves unanswered until the returned release is called.
function server({ autoplay = true, patchStatus = 200 } = {}) {
  const state = { autoplay }
  let gate: Promise<void> = Promise.resolve()
  const answer = mockFetch((url, init) => {
    if (!url.endsWith("/settings")) return { status: 404 }
    if (init.method === "PATCH") {
      if (patchStatus !== 200) return { status: patchStatus, body: { error: "disk full" } }
      state.autoplay = (JSON.parse(init.body as string) as { libraryAutoplay: boolean }).libraryAutoplay
    }
    return { status: 200, body: { libraryAutoplay: state.autoplay, browseIgnorePrivacy: false } }
  })
  const fetch = vi.fn(async (url: string, init: Parameters<typeof answer>[1]) => {
    if (init.method === "PATCH") await gate
    return answer(url, init)
  })
  vi.stubGlobal("fetch", fetch)
  const patches = () => fetch.mock.calls.filter(([, init]) => init.method === "PATCH")
  const hold = () => {
    let release = () => {}
    gate = new Promise<void>((resolve) => (release = resolve))
    return release
  }
  return { state, fetch, patches, hold }
}

async function openMenu({ rate = 1, onRate = vi.fn() } = {}) {
  const user = userEvent.setup()
  const view = renderWithProviders(<SettingsMenu rate={rate} onRate={onRate} container={null} />)
  await user.click(screen.getByRole("button", { name: /^Settings, playback speed/ }))
  await screen.findByRole("menu")
  // The server's value has arrived, so the switch is no longer showing the loading fallback.
  await settleQueries(view.client)
  return { user, onRate, ...view }
}

const autoplayRow = () => screen.getByRole("menuitemcheckbox", { name: "Autoplay" })
const speedRow = () => screen.getByRole("menuitem", { name: /^Speed/ })
const switchState = () => autoplayRow().querySelector("[data-slot=switch]")!.getAttribute("data-state")
const cached = (client: ReturnType<typeof renderWithProviders>["client"]) =>
  client.getQueryData<{ libraryAutoplay: boolean }>(settingsQueryKey)?.libraryAutoplay

describe("player settings menu", () => {
  it("has a Speed row showing the speed (also at 1×) and an Autoplay row, each with an icon, and nothing else", async () => {
    server()
    await openMenu()
    const rows = screen.getByRole("menu").children
    expect([...rows].map((r) => r.textContent)).toEqual(["Speed1×", "Autoplay"])
    expect(speedRow()).toHaveAttribute("aria-haspopup", "menu")
    expect(speedRow().querySelector("svg.lucide-gauge")).not.toBeNull()
    expect(autoplayRow().querySelector("svg.lucide-circle-play")).not.toBeNull()
    expect(screen.queryByText("Playback speed")).toBeNull()
    expect(screen.queryByRole("menuitemradio")).toBeNull() // the speeds are in the submenu
  })

  it("the submenu ticks the current speed; picking one reports it and closes the menu", async () => {
    server()
    const { user, onRate } = await openMenu({ rate: 1.5 })
    expect(speedRow().textContent).toBe("Speed1.5×")
    // By keyboard: jsdom has no layout, so a pointer can't travel from the row into its submenu.
    await user.keyboard("{ArrowDown}")
    if (document.activeElement !== speedRow()) await user.keyboard("{Home}")
    await user.keyboard("{ArrowRight}")
    expect(await screen.findByRole("menuitemradio", { name: "1.5×" })).toHaveAttribute("aria-checked", "true")
    screen.getByRole("menuitemradio", { name: "2×" }).focus()
    await user.keyboard("{Enter}")
    expect(onRate).toHaveBeenCalledExactlyOnceWith(2)
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull())
  })

  it.each([
    [true, "checked"],
    [false, "unchecked"],
  ])("announces and draws the server setting (%s)", async (autoplay, state) => {
    server({ autoplay })
    await openMenu()
    expect(autoplayRow()).toHaveAttribute("aria-checked", String(autoplay))
    expect(switchState()).toBe(state)
    const drawn = autoplayRow().querySelector("[data-slot=switch]")!
    expect(drawn).toHaveAttribute("aria-hidden", "true")
    expect(drawn).toHaveAttribute("tabindex", "-1")
  })

  it("gives every row a 44 px tap target on touch", async () => {
    server()
    const { user } = await openMenu()
    for (const row of [speedRow(), autoplayRow()]) expect(row).toHaveClass("pointer-coarse:min-h-11")
    await user.click(speedRow())
    for (const item of await screen.findAllByRole("menuitemradio")) expect(item).toHaveClass("pointer-coarse:min-h-11")
  })

  it("saves only libraryAutoplay, keeps the menu open, refetches and toasts nothing", async () => {
    const api = server({ autoplay: true })
    const success = vi.spyOn(toast, "success")
    const error = vi.spyOn(toast, "error")
    const { user, client } = await openMenu()
    await user.click(autoplayRow())
    await settleQueries(client)
    expect(api.patches().map(bodyOf)).toEqual([{ libraryAutoplay: false }])
    expect(api.fetch.mock.calls.at(-1)![1].method ?? "GET").toBe("GET")
    expect(cached(client)).toBe(false)
    expect(autoplayRow()).toHaveAttribute("aria-checked", "false")
    await user.click(autoplayRow())
    await settleQueries(client)
    expect(api.patches().map(bodyOf)).toEqual([{ libraryAutoplay: false }, { libraryAutoplay: true }])
    expect(autoplayRow()).toHaveAttribute("aria-checked", "true")
    // Both saves have run to the end (their mutations succeeded), so a toast would have been raised by now.
    expect(client.getMutationCache().getAll().map((m) => m.state.status)).toEqual(["success", "success"])
    expect(success).not.toHaveBeenCalled()
    expect(error).not.toHaveBeenCalled()
  })

  it("toggles from the keyboard with Enter and Space, focus staying on the row", async () => {
    server({ autoplay: true })
    const { user, client } = await openMenu()
    await user.keyboard("{ArrowDown}")
    if (document.activeElement !== autoplayRow()) await user.keyboard("{ArrowDown}")
    expect(autoplayRow()).toHaveFocus()
    await user.keyboard("{Enter}")
    await settleQueries(client)
    expect(autoplayRow()).toHaveAttribute("aria-checked", "false")
    expect(autoplayRow()).toHaveFocus()
    await user.keyboard(" ")
    await settleQueries(client)
    expect(autoplayRow()).toHaveAttribute("aria-checked", "true")
    expect(autoplayRow()).toHaveFocus()
  })

  it("shows the new value at once and ignores further toggles until the save has finished", async () => {
    const api = server({ autoplay: true })
    const { user, client } = await openMenu()
    const release = api.hold()
    await user.click(autoplayRow())
    await waitFor(() => expect(api.patches()).toHaveLength(1))
    expect(autoplayRow()).toHaveAttribute("aria-checked", "false") // the server has not answered
    await user.click(autoplayRow())
    // Closing and reopening the menu must not start a second save either.
    await user.keyboard("{Escape}")
    await user.click(screen.getByRole("button", { name: /^Settings, playback speed/ }))
    await user.click(autoplayRow())
    await flushTasks()
    expect(api.patches()).toHaveLength(1)
    expect(autoplayRow()).toHaveAttribute("aria-checked", "false")
    release()
    await settleQueries(client)
    await user.click(autoplayRow()) // accepted again
    await settleQueries(client)
    expect(api.patches().map(bodyOf)).toEqual([{ libraryAutoplay: false }, { libraryAutoplay: true }])
  })

  it("puts the old value back and says so when the save fails", async () => {
    const api = server({ autoplay: true, patchStatus: 500 })
    const error = vi.spyOn(toast, "error")
    const success = vi.spyOn(toast, "success")
    const { user, client } = await openMenu()
    const release = api.hold()
    await user.click(autoplayRow())
    await waitFor(() => expect(autoplayRow()).toHaveAttribute("aria-checked", "false"))
    release()
    await settleQueries(client)
    expect(autoplayRow()).toHaveAttribute("aria-checked", "true")
    expect(cached(client)).toBe(true)
    expect(error).toHaveBeenCalledExactlyOnceWith("Failed to save settings: disk full")
    expect(success).not.toHaveBeenCalled()
  })

  it("in the Android app writes this device's override and sends no PATCH", async () => {
    enterTauri("android")
    localStorage.setItem("packrat:server-url", "http://packrat.test")
    const api = server({ autoplay: true })
    const { user, client } = await openMenu()
    await user.click(autoplayRow())
    await settleQueries(client)
    // The sentinel: the toggle ran to the end, so an absent PATCH means none was asked for.
    expect(localStorage.getItem(BROWSE_AUTOPLAY_KEY)).toBe("false")
    expect(autoplayRow()).toHaveAttribute("aria-checked", "false")
    expect(api.patches()).toHaveLength(0)
    await user.click(autoplayRow())
    await settleQueries(client)
    expect(localStorage.getItem(BROWSE_AUTOPLAY_KEY)).toBe("true")
    expect(api.patches()).toHaveLength(0)
    expect(api.state.autoplay).toBe(true)
  })
})

describe("player settings menu: quality", () => {
  it("adds a Quality submenu listing Original and each tier", async () => {
    server()
    const onChange = vi.fn()
    const user = userEvent.setup()
    const view = renderWithProviders(<SettingsMenu rate={1} onRate={vi.fn()} container={null} quality={{ value: null, auto: false, heights: [720, 480], onChange }} />)
    await user.click(screen.getByRole("button", { name: /^Settings, playback speed/ }))
    const row = await screen.findByRole("menuitem", { name: /^Quality/ })
    await settleQueries(view.client)
    expect(row.textContent).toBe("QualityOriginal")
    row.focus()
    await user.keyboard("{ArrowRight}")
    const options = await screen.findAllByRole("menuitemradio")
    expect(options.map((o) => o.textContent)).toEqual(["Auto", "Original", "720p", "480p"])
    expect(options[1]).toHaveAttribute("aria-checked", "true")
    await user.keyboard("{ArrowDown}{ArrowDown}{Enter}")
    expect(onChange).toHaveBeenCalledWith(720)
  })

  it("shows what Auto is playing and reports Auto and a manual pick", async () => {
    server()
    const onChange = vi.fn()
    const user = userEvent.setup()
    const view = renderWithProviders(<SettingsMenu rate={1} onRate={vi.fn()} container={null} quality={{ value: 720, auto: true, heights: [720, 480], onChange }} />)
    await user.click(screen.getByRole("button", { name: /^Settings, playback speed/ }))
    const row = await screen.findByRole("menuitem", { name: /^Quality/ })
    await settleQueries(view.client)
    expect(row.textContent).toBe("QualityAuto · 720p")
    row.focus()
    await user.keyboard("{ArrowRight}")
    const options = await screen.findAllByRole("menuitemradio")
    expect(options[0]).toHaveTextContent("Auto")
    expect(options[0]).toHaveAttribute("aria-checked", "true")
    await user.keyboard("{ArrowDown}{Enter}")
    expect(onChange).toHaveBeenCalledWith(null)
  })
})
