import { screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"
import { YtDlpTab } from "@/components/settings/tabs/YtDlpTab"
import { renderWithProviders } from "@/test/mockApi"
import type { Settings, YtDlpVersionInfo } from "@/types/api"

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() } }))

const SETTINGS = { ytdlpCookiesBrowser: "", ytdlpCookiesProfile: "", ytdlpCookiesFile: "", ytdlpProxy: "", ytdlpRateLimit: "", ytdlpRetries: 0 } as Settings
const VERSION: YtDlpVersionInfo = { currentVersion: "2026.11.23", latestVersion: "2026.11.23", updateAvailable: false }

type Reply = { status: number; body?: unknown; headers?: Record<string, string> }

// The settings answer at once; every GET /ytdlp/version waits for the next reply the test hands it.
function fakeServer() {
  const pending: ((r: Reply) => void)[] = []
  const fetchFn = vi.fn(async (url: string) => {
    const reply: Reply = url.endsWith("/settings")
      ? { status: 200, body: SETTINGS }
      : url.endsWith("/ytdlp/version")
        ? await new Promise<Reply>((resolve) => pending.push(resolve))
        : { status: 404 }
    return {
      ok: reply.status >= 200 && reply.status < 300,
      status: reply.status,
      statusText: String(reply.status),
      headers: { get: (name: string) => reply.headers?.[name] ?? null },
      json: async () => reply.body ?? {},
    }
  })
  vi.stubGlobal("fetch", fetchFn)
  const versionCalls = () => fetchFn.mock.calls.filter(([url]) => url.endsWith("/ytdlp/version")).length
  // Answers the oldest waiting version request (waiting until one has been made).
  const answer = async (r: Reply) => {
    await waitFor(() => expect(pending.length).toBeGreaterThan(0))
    pending.shift()?.(r)
  }
  return { versionCalls, answer }
}

const versionCard = async () => {
  const title = await screen.findByText("yt-dlp version")
  return title.closest<HTMLElement>("[data-slot=card]")!
}
const unavailable = { status: 503, body: { error: "The yt-dlp version could not be read right now." }, headers: { "Retry-After": "10" } }

describe("YtDlpTab version card", () => {
  it("shows the skeleton while the version loads, and the version once it arrives", async () => {
    const server = fakeServer()
    renderWithProviders(<YtDlpTab />)
    const card = await versionCard()
    await waitFor(() => expect(server.versionCalls()).toBe(1))
    expect(card.querySelector("[data-slot=skeleton]")).not.toBeNull()
    expect(within(card).queryByRole("alert")).not.toBeInTheDocument()

    await server.answer({ status: 200, body: VERSION })
    expect(await within(card).findByText("2026.11.23")).toBeInTheDocument()
    expect(within(card).getByText("Up to date.")).toBeInTheDocument()
    expect(within(card).getByRole("button", { name: "Update yt-dlp" })).toBeEnabled()
    expect(card.querySelector("[data-slot=skeleton]")).toBeNull()
  })

  it("replaces the skeleton with an error and Retry when the version can't be read; Retry fetches it again", async () => {
    const server = fakeServer()
    renderWithProviders(<YtDlpTab />)
    const card = await versionCard()
    await server.answer(unavailable)

    const alert = await within(card).findByRole("alert")
    expect(alert).toHaveTextContent("Couldn't read the yt-dlp version right now.")
    expect(card.querySelector("[data-slot=skeleton]")).toBeNull()
    // Updating does not need the current version (and is the fix for a broken install): it stays available.
    expect(within(card).getByRole("button", { name: "Update yt-dlp" })).toBeEnabled()

    const user = userEvent.setup()
    await user.click(within(alert).getByRole("button", { name: "Retry" }))
    await waitFor(() => expect(server.versionCalls()).toBe(2))
    // Loading again: the skeleton is back while the retry is in flight.
    await waitFor(() => expect(card.querySelector("[data-slot=skeleton]")).not.toBeNull())
    expect(within(card).queryByRole("alert")).not.toBeInTheDocument()

    await server.answer({ status: 200, body: { ...VERSION, latestVersion: "2026.12.01", updateAvailable: true } })
    expect(await within(card).findByText("2026.12.01")).toBeInTheDocument()
    expect(within(card).getByText("2026.11.23")).toBeInTheDocument()
    expect(within(card).queryByRole("alert")).not.toBeInTheDocument()
  })

  it("a Retry that fails again keeps the error with Retry enabled", async () => {
    const server = fakeServer()
    renderWithProviders(<YtDlpTab />)
    const card = await versionCard()
    await server.answer(unavailable)
    const user = userEvent.setup()
    await user.click(await within(card).findByRole("button", { name: "Retry" }))
    await server.answer(unavailable)
    await waitFor(() => expect(within(card).getByRole("button", { name: "Retry" })).toBeEnabled())
    expect(server.versionCalls()).toBe(2)
    expect(within(card).getByRole("alert")).toHaveTextContent("Couldn't read the yt-dlp version right now.")
  })
})

describe("YtDlpTab cookies card", () => {
  const NOTE = "Ignored while a cookies file is set."

  it("shows the Cookies browser note only while a cookies file is set; the rest is behind the info icon", async () => {
    fakeServer()
    renderWithProviders(<YtDlpTab />)
    const user = userEvent.setup()
    const browser = await screen.findByRole("combobox", { name: "Cookies browser" })
    // Positive sentinel for the no-file state: the field and its info icon are there, enabled, without the note.
    expect(browser).toBeEnabled()
    const icon = screen.getByRole("button", { name: "About Cookies browser" })
    expect(screen.queryByText(NOTE)).toBeNull()
    icon.focus()
    await user.keyboard("{Enter}")
    expect(await screen.findByRole("dialog", { name: "About Cookies browser" })).toHaveTextContent(
      "Only works when yt-dlp runs on the same machine as the browser (not in Docker).",
    )
    await user.keyboard("{Escape}")

    await user.type(screen.getByRole("textbox", { name: "Cookies file" }), "# Netscape HTTP Cookie File")
    expect(await screen.findByText(NOTE)).toBeInTheDocument()
    expect(browser).toBeDisabled()

    await user.click(screen.getByRole("button", { name: "Clear" }))
    await waitFor(() => expect(browser).toBeEnabled())
    expect(screen.queryByText(NOTE)).toBeNull()
  })
})
