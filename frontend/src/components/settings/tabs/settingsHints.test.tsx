import { screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { FeaturesTab } from "@/components/settings/tabs/FeaturesTab"
import { JellyfinTab } from "@/components/settings/tabs/JellyfinTab"
import { PrivacyTab } from "@/components/settings/tabs/PrivacyTab"
import { ThumbnailEnhancementTab } from "@/components/settings/tabs/ThumbnailEnhancementTab"
import { bodyOf, callsTo, mockFetch, renderWithProviders } from "@/test/mockApi"
import type { Settings } from "@/types/api"

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

beforeEach(() => {
  Element.prototype.scrollIntoView ??= () => {}
  Element.prototype.hasPointerCapture ??= () => false
  Element.prototype.releasePointerCapture ??= () => {}
})

const SETTINGS = {
  featureSubscriptionsEnabled: true,
  featureFileImportEnabled: true,
  featureCompareListEnabled: true,
  featureFrameMatchingEnabled: true,
  jellyfinEnabled: true,
  jellyfinUrl: "http://jellyfin:8096",
  jellyfinApiKey: "key",
  jellyfinRefreshMode: "none",
  privacyEnabled: true,
  privacyBlurStrength: "default",
  browseIgnorePrivacy: false,
  thumbnailEnhancementEnabled: true,
  thumbnailEnhancementUrl: "",
  thumbnailEnhancementRetentionDays: 0,
} as Partial<Settings> as Settings

function serveSettings() {
  return mockFetch((url) => (url.endsWith("/settings") ? { status: 200, body: SETTINGS } : { status: 404 }))
}

// Opens an InfoPopover from the keyboard (a mouse click after the hover would toggle it shut) and returns its content.
async function openInfo(name: string) {
  screen.getByRole("button", { name }).focus()
  await userEvent.keyboard("{Enter}")
  return screen.findByRole("dialog", { name })
}

describe("Jellyfin rescan button", () => {
  const RESCAN = "Rescan Library Now"
  const NOTE = "Uses the saved URL and API key — save changes first."

  // Serves GET/PATCH /settings from a mutable copy so Save is reflected on the next read.
  function serve(initial: Partial<Settings>) {
    let current = { ...SETTINGS, ...initial } as Settings
    return mockFetch((url, init) => {
      if (url.endsWith("/settings")) {
        if (init.method === "PATCH") {
          const b = JSON.parse(init.body as string)
          current = {
            ...current,
            ...(b.jellyfinEnabled !== undefined && { jellyfinEnabled: b.jellyfinEnabled }),
            ...(b.jellyfinUrl !== undefined && { jellyfinUrl: b.jellyfinUrl }),
            ...(b.jellyfinApiKey !== undefined && { jellyfinApiKey: b.jellyfinApiKey }),
          }
        }
        return { status: 200, body: current }
      }
      if (url.endsWith("/jellyfin/rescan")) return { status: 204 }
      return { status: 404 }
    })
  }

  it("is enabled when the saved connection is on screen, and a click sends the rescan", async () => {
    const fetchMock = serve({})
    renderWithProviders(<JellyfinTab />)
    const button = await screen.findByRole("button", { name: RESCAN })
    expect(button).toBeEnabled()
    expect(screen.getByText(NOTE)).toBeInTheDocument()
    await userEvent.click(button)
    await waitFor(() => expect(callsTo(fetchMock, "/jellyfin/rescan")).toHaveLength(1))
  })

  it("is disabled while the URL is edited and enabled again once the edit is reverted", async () => {
    serve({})
    renderWithProviders(<JellyfinTab />)
    const url = await screen.findByLabelText("URL")
    await userEvent.type(url, "x")
    expect(url).toHaveValue("http://jellyfin:8096x")
    expect(screen.getByRole("button", { name: RESCAN })).toBeDisabled()
    expect(screen.getByText(NOTE)).toBeInTheDocument()
    await userEvent.type(url, "{Backspace}")
    expect(url).toHaveValue("http://jellyfin:8096")
    expect(screen.getByRole("button", { name: RESCAN })).toBeEnabled()
  })

  it("is disabled while the API key is edited", async () => {
    serve({})
    renderWithProviders(<JellyfinTab />)
    const key = await screen.findByLabelText("API Key")
    await userEvent.type(key, "2")
    expect(key).toHaveValue("key2")
    expect(screen.getByRole("button", { name: RESCAN })).toBeDisabled()
  })

  it("is disabled when Enable is unticked but saved as enabled", async () => {
    serve({})
    renderWithProviders(<JellyfinTab />)
    const box = await screen.findByRole("checkbox", { name: "Enable Jellyfin" })
    await userEvent.click(box)
    expect(box).not.toBeChecked()
    expect(screen.getByRole("button", { name: RESCAN })).toBeDisabled()
  })

  it("is disabled when saved as disabled but the draft is ticked with a URL and key", async () => {
    serve({ jellyfinEnabled: false })
    renderWithProviders(<JellyfinTab />)
    const box = await screen.findByRole("checkbox", { name: "Enable Jellyfin" })
    expect(box).not.toBeChecked()
    await userEvent.click(box)
    expect(box).toBeChecked()
    expect(screen.getByLabelText("URL")).toHaveValue("http://jellyfin:8096")
    expect(screen.getByRole("button", { name: RESCAN })).toBeDisabled()
  })

  it("is disabled when the saved settings have no API key", async () => {
    serve({ jellyfinApiKey: "" })
    renderWithProviders(<JellyfinTab />)
    expect(await screen.findByLabelText("API Key")).toHaveValue("")
    expect(screen.getByRole("button", { name: RESCAN })).toBeDisabled()
  })

  it("becomes enabled after Save makes the draft the saved connection", async () => {
    const fetchMock = serve({ jellyfinEnabled: false })
    renderWithProviders(<JellyfinTab />)
    await userEvent.click(await screen.findByRole("checkbox", { name: "Enable Jellyfin" }))
    expect(screen.getByRole("button", { name: RESCAN })).toBeDisabled()
    await userEvent.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(screen.getByRole("button", { name: RESCAN })).toBeEnabled())
    const patch = fetchMock.mock.calls.find(([, init]) => (init as RequestInit | undefined)?.method === "PATCH")
    expect(patch && bodyOf(patch)).toEqual({ jellyfinEnabled: true })
  })
})

describe("Settings hints", () => {
  it("Features: the card keeps one visible line and points to the other switches from its info icon", async () => {
    serveSettings()
    renderWithProviders(<FeaturesTab />)
    expect(
      await screen.findByText("Turning a feature off hides it and stops its background work; its data is kept."),
    ).toBeInTheDocument()
    expect(screen.queryByText(/have their own switches/)).toBeNull()
    expect(await openInfo("About Optional features")).toHaveTextContent(
      "AI Enhancement and the system log have their own switches (AI Enhancement and History tabs).",
    )
  })

  it("Jellyfin: the rescan button says it uses the saved connection, and Enable Jellyfin has no info icon", async () => {
    serveSettings()
    renderWithProviders(<JellyfinTab />)
    expect(await screen.findByText("Uses the saved URL and API key — save changes first.")).toBeInTheDocument()
    // Positive sentinel: the checkbox rendered; the tab's only info icon is the refresh mode's.
    expect(screen.getByRole("checkbox", { name: "Enable Jellyfin" })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "About Enable Jellyfin" })).toBeNull()
    expect(screen.getByRole("button", { name: "About Refresh after download" })).toBeInTheDocument()
    expect(screen.queryByText(/not part of Save/)).toBeNull()
  })

  it('Privacy: the strength select is labelled "Blur strength" and has no info icon', async () => {
    serveSettings()
    renderWithProviders(<PrivacyTab />)
    // Positive sentinel: the select is there under its new name.
    expect(await screen.findByRole("combobox", { name: "Blur strength" })).toBeInTheDocument()
    expect(screen.queryByText("Private Collection Blur Strength")).toBeNull()
    expect(screen.queryByRole("button", { name: /Blur strength/i })).toBeNull()
    // The tab's other two info icons are still there.
    expect(screen.getByRole("button", { name: "About Enable privacy" })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "About Show private items unblurred in Browse" })).toBeInTheDocument()
  })

  it("AI Enhancement: auto-approve says visibly that originals aren't kept; the popover adds when it applies", async () => {
    serveSettings()
    renderWithProviders(<ThumbnailEnhancementTab />)
    expect(await screen.findByText("Originals aren't kept, so an enhanced thumbnail can't be compared or reverted.")).toBeInTheDocument()
    expect(await openInfo("About Auto-approve enhanced thumbnails")).toHaveTextContent(
      "Applies to every enhancement, however it's started (scheduled, manual or on new downloads).",
    )
    await userEvent.keyboard("{Escape}")
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(await openInfo("About AI Enhancement history retention")).toHaveTextContent(
      "Entries older than this are deleted from the AI Enhancement history. Your library thumbnails aren't affected, but an item's last entry takes its stored original with it.",
    )
  })

  it("AI Enhancement: the master switch's popover names both operations and the WebUI flags", async () => {
    serveSettings()
    renderWithProviders(<ThumbnailEnhancementTab />)
    await screen.findByRole("checkbox", { name: "Enable AI thumbnail enhancement" })
    const popover = await openInfo("About Enable AI thumbnail enhancement")
    expect(popover).toHaveTextContent(
      "Upscales and sharpens thumbnails with your own Stable Diffusion WebUI (AUTOMATIC1111-compatible); nothing leaves your network. It must run with --api; if it uses --api-auth, enter the username and password below.",
    )
    expect([...popover.querySelectorAll("code")].map((c) => c.textContent)).toEqual(["--api", "--api-auth"])
  })

  it("AI Enhancement: the sweep, new-download and batch popovers say Upscale", async () => {
    serveSettings()
    renderWithProviders(<ThumbnailEnhancementTab />)
    await screen.findByRole("checkbox", { name: "Enable AI thumbnail enhancement" })
    expect(await openInfo("About Run automatically every hour")).toHaveTextContent(
      'When off, nothing runs hourly: use "Upscale Now" on the AI Enhancement page. "Upscale new downloads automatically" still works on its own.',
    )
    await userEvent.keyboard("{Escape}")
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(await openInfo("About Upscale new downloads automatically")).toHaveTextContent(/^Upscales a freshly-downloaded item's thumbnail/)
    await userEvent.keyboard("{Escape}")
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(await openInfo("About Max per batch run")).toHaveTextContent('"Upscale Now"')
  })
})
