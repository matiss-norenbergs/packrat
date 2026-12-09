import { screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { FeaturesTab } from "@/components/settings/tabs/FeaturesTab"
import { JellyfinTab } from "@/components/settings/tabs/JellyfinTab"
import { PrivacyTab } from "@/components/settings/tabs/PrivacyTab"
import { ThumbnailEnhancementTab } from "@/components/settings/tabs/ThumbnailEnhancementTab"
import { mockFetch, renderWithProviders } from "@/test/mockApi"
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
    expect(screen.getByRole("button", { name: "About AI Enhancement history retention" })).toBeInTheDocument()
  })
})
