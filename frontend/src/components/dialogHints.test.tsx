import { screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { ArtistDialog } from "@/components/artists/ArtistDialog"
import { FullImportPreviewDialog } from "@/components/backup/FullImportPreviewDialog"
import { LibraryImportPreviewDialog } from "@/components/backup/LibraryImportPreviewDialog"
import { CollectionCoverDialog } from "@/components/collections/CollectionCoverDialog"
import { CollectionDialog } from "@/components/collections/CollectionDialog"
import { BulkDownloadDialog } from "@/components/downloads/BulkDownloadDialog"
import { FilenameTemplateBuilderDialog } from "@/components/downloads/FilenameTemplateBuilderDialog"
import { NewDownloadDialog } from "@/components/downloads/NewDownloadDialog"
import { HostActionsMenu } from "@/components/sidebar/HostActionsMenu"
import { AddSubscriptionDialog } from "@/components/subscriptions/AddSubscriptionDialog"
import { EditSubscriptionDialog } from "@/components/subscriptions/EditSubscriptionDialog"
import { KnownItemsDialog } from "@/components/subscriptions/KnownItemsDialog"
import { LinkLibraryItemDialog } from "@/components/subscriptions/LinkLibraryItemDialog"
import { TagDialog } from "@/components/tags/TagDialog"
import { CompareThumbnailDialog } from "@/components/thumbnailenhance/CompareThumbnailDialog"
import { EligibleItemsDialog } from "@/components/thumbnailenhance/EligibleItemsDialog"
import { TooltipProvider } from "@/components/ui/tooltip"
import { mockFetch, renderWithProviders } from "@/test/mockApi"
import type { Artist, Collection, Subscription, SubscriptionEntry, Tag, ThumbnailEnhancementHistoryEntry } from "@/types/api"

// The remaining dialogs' hint texts (hint audit rows DL, SB, CO, AR, TG, BK, AI, SH): explanations sit behind an
// info icon named "About <title or field>", self-evident descriptions are gone (the dialog is still named by its
// title and has no dangling aria-describedby), and a title icon never takes the dialog's initial focus.

vi.mock("@/hooks/useSubscriptions", async (orig) => ({
  ...(await orig<typeof import("@/hooks/useSubscriptions")>()),
  useSubscriptionEntries: () => ({ data: [{ sourceId: "a", title: "Video a", url: "https://x/a", durationSeconds: 65, libraryItemId: null, seenAt: null, firstSeenAt: "2026-09-01T00:00:00Z", linkedLibraryItemId: null, linkedLibraryItemIsGhost: false }], isLoading: false }),
}))
vi.mock("@/hooks/useThumbnailEnhancement", async (orig) => ({
  ...(await orig<typeof import("@/hooks/useThumbnailEnhancement")>()),
  useThumbnailEnhancementEligible: () => ({ data: [{ libraryItemId: 1, itemTitle: "Item 1", width: 320, height: 180, artistName: null, collectionName: null, recentlyFailedAt: null }], isLoading: false }),
}))

beforeEach(() => {
  Element.prototype.scrollIntoView ??= () => {}
  Element.prototype.hasPointerCapture ??= () => false
  Element.prototype.releasePointerCapture ??= () => {}
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {} }))
  mockFetch((url) => {
    if (url.endsWith("/settings")) return { status: 200, body: { privacyEnabled: true, jellyfinEnabled: false } }
    if (url.includes("/library")) return { status: 200, body: { items: [], total: 0 } }
    return { status: 200, body: [] }
  })
})

// A tap = touch pointerdown + pointerup (a mouse click would first open it by hover and then toggle it shut).
const tap = (el: Element) => userEvent.pointer([{ keys: "[TouchA>]", target: el }, { keys: "[/TouchA]", target: el }])

// Taps an info icon by its name and returns the popover's text, so a test checks what the icon actually says.
async function openInfo(name: string) {
  await tap(await screen.findByRole("button", { name }))
  return (await screen.findByRole("dialog", { name })).textContent
}

const providers = (ui: React.ReactElement) => renderWithProviders(<TooltipProvider>{ui}</TooltipProvider>)
const named = async (name: string | RegExp) => screen.findByRole("dialog", { name })

const SUB = { id: 1, url: "https://x/c", title: "Channel", mediaType: "video", collectionId: null, collectionName: null, tags: [], autoDownload: false, generateNfo: false, checkIntervalHours: 6, enabled: true, lastCheckedAt: null, lastCheckError: null, knownEntryCount: 0, unseenEntryCount: 0, createdAt: "2026-09-01T00:00:00Z" } as Subscription

const collection = (over: Partial<Collection> = {}) =>
  ({ id: 3, name: "Show", parentId: null, rootPath: "Show", path: "Parent/Show", defaultQuality: "best", defaultDownloadType: "video", filenameTemplate: "", isPrivate: false, browseAsShow: false, jellyfinLibraryId: null, seasonNumber: null, year: null, sequenceMin: null, sequenceMax: null, artistId: null, ...over }) as unknown as Collection

describe("Downloads (DL-01..DL-04)", () => {
  it("New Download has no description; Advanced carries the override note", async () => {
    const user = userEvent.setup()
    renderWithProviders(<NewDownloadDialog />)
    await user.click(screen.getByRole("button", { name: /New Download/ }))
    const dialog = await named("New Download")
    expect(dialog).not.toHaveAttribute("aria-describedby")
    expect(screen.queryByText(/Paste any URL/)).toBeNull()
    expect(screen.queryByText(/Optional overrides/)).toBeNull()
    // The URL field keeps the initial focus.
    await waitFor(() => expect(screen.getByLabelText("URL")).toHaveFocus())
    // Narrow layout: Advanced is a collapsible button, and its icon sits next to it (not inside it).
    const info = screen.getByRole("button", { name: "About the advanced download fields" })
    expect(screen.getByRole("button", { name: "Advanced" })).not.toContainElement(info)
    expect(await openInfo("About the advanced download fields")).toBe("Optional. Replaces what yt-dlp reports and is written into the file's metadata tags.")
    // Expanded: the old always-visible line is gone (Title proves the section rendered).
    await user.click(screen.getByRole("button", { name: "Advanced" }))
    expect(await screen.findByLabelText("Title")).toBeInTheDocument()
    expect(screen.queryByText(/Optional overrides/)).toBeNull()
  })

  it("on a wide screen the icon sits next to the Advanced heading", async () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {} }))
    const user = userEvent.setup()
    renderWithProviders(<NewDownloadDialog />)
    await user.click(screen.getByRole("button", { name: /New Download/ }))
    const heading = await screen.findByRole("heading", { name: "Advanced" })
    expect(heading.nextElementSibling).toBe(screen.getByRole("button", { name: "About the advanced download fields" }))
    expect(await screen.findByLabelText("Title")).toBeInTheDocument()
    expect(screen.queryByText(/Optional overrides/)).toBeNull()
  })

  it("Bulk Download has no description", async () => {
    const user = userEvent.setup()
    renderWithProviders(<BulkDownloadDialog />)
    await user.click(screen.getByRole("button", { name: /Bulk Download/ }))
    const dialog = await named("Bulk Download")
    expect(dialog).not.toHaveAttribute("aria-describedby")
    expect(screen.queryByText(/Queue multiple URLs/)).toBeNull()
  })

  it("the template builder explains the '/' separator behind a title icon and keeps its initial focus", async () => {
    const user = userEvent.setup()
    providers(<FilenameTemplateBuilderDialog value="{title}" onApply={() => {}} />)
    await user.click(screen.getByRole("button", { name: /Build a filename template/ }))
    const dialog = await named("Filename Template Builder")
    expect(dialog).not.toHaveAttribute("aria-describedby")
    expect(await openInfo("About Filename Template Builder")).toBe('Add a "/" separator to create a subfolder.')
    expect(screen.queryByText(/how words within a field are joined/)).toBeNull()
  })

  it("the template builder opens on its first control, not the title icon", async () => {
    const user = userEvent.setup()
    providers(<FilenameTemplateBuilderDialog value="{title}" onApply={() => {}} />)
    await user.click(screen.getByRole("button", { name: /Build a filename template/ }))
    await named("Filename Template Builder")
    await waitFor(() => expect(screen.getAllByRole("combobox")[0]).toHaveFocus())
  })
})

describe("Subscriptions (SB-01..SB-05)", () => {
  it("Add subscription: title icon, shorter Auto-download text, URL keeps the focus", async () => {
    providers(<AddSubscriptionDialog open onOpenChange={() => {}} />)
    const dialog = await named("Add subscription")
    expect(dialog).not.toHaveAttribute("aria-describedby")
    await waitFor(() => expect(screen.getByLabelText("Channel or playlist URL")).toHaveFocus())
    expect(await openInfo("About Add subscription")).toBe("Checks this channel or playlist for new uploads on a schedule.")
    expect(screen.queryByText(/Periodically checks/)).toBeNull()
  })

  const AUTO = "Off: new uploads appear as placeholders in the Library to review. On: they're downloaded automatically."

  it("Add subscription: Auto-download icon says the short text", async () => {
    providers(<AddSubscriptionDialog open onOpenChange={() => {}} />)
    expect(await openInfo("About Auto-download new items")).toBe(AUTO)
  })

  it("Edit subscription: the Auto-download checkbox now has the same icon", async () => {
    providers(<EditSubscriptionDialog subscription={SUB} open onOpenChange={() => {}} />)
    expect(await openInfo("About Auto-download new items")).toBe(AUTO)
  })

  it("Known items: title icon, no description, 'Select all' keeps the initial focus", async () => {
    providers(<KnownItemsDialog subscription={SUB} open onOpenChange={() => {}} />)
    const dialog = await named("Known items — Channel")
    expect(dialog).not.toHaveAttribute("aria-describedby")
    await waitFor(() => expect(screen.getByRole("checkbox", { name: "Select all" })).toHaveFocus())
    expect(await openInfo("About Known items")).toBe("Every video Packrat has seen from this subscription.")
    expect(screen.queryByText(/Select rows and add them/)).toBeNull()
  })

  it("Link to a library item: title icon, the search box keeps the focus", async () => {
    providers(<LinkLibraryItemDialog subscriptionId={1} entry={{ sourceId: "s1", title: "foo" } as SubscriptionEntry} onOpenChange={() => {}} />)
    const dialog = await named('Link "foo" to a library item')
    expect(dialog).not.toHaveAttribute("aria-describedby")
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Search library" })).toHaveFocus())
    expect(await openInfo("About Link to a library item")).toBe("Use this when the video was downloaded from another source, so it wasn't matched automatically.")
  })
})

describe("Collections (CO-01..CO-12)", () => {
  it("New Collection: title icon, Name keeps the focus, no location line, no stale description", async () => {
    providers(<CollectionDialog open onOpenChange={() => {}} />)
    const dialog = await named("New Collection")
    expect(dialog).not.toHaveAttribute("aria-describedby")
    await waitFor(() => expect(screen.getByLabelText("Name")).toHaveFocus())
    expect(screen.queryByText(/Location:/)).toBeNull()
    expect(screen.queryByRole("button", { name: "About Location" })).toBeNull()
    expect(await openInfo("About New Collection")).toBe("A folder under your media root with default download settings, picked in New Download.")
  })

  it("Edit Collection: the location stays visible and its rule sits behind an icon", async () => {
    providers(<CollectionDialog open onOpenChange={() => {}} collection={collection()} />)
    const dialog = await named("Edit Collection")
    expect(dialog).not.toHaveAttribute("aria-describedby")
    expect(screen.getByText("Parent/Show")).toBeVisible()
    expect(screen.getByText(/Location:/)).toBeVisible()
    expect(screen.queryByText(/position in the tree/)).toBeNull()
    await waitFor(() => expect(screen.getByLabelText("Name")).toHaveFocus())
    expect(await openInfo("About Location")).toBe("A collection can't be moved in the tree after creation.")
  })

  it("the inheritance, range, template, Private and Browse hints", async () => {
    providers(<CollectionDialog open onOpenChange={() => {}} />)
    await named("New Collection")
    expect(await openInfo("About Artist")).toBe("Default Artist for new downloads here and in sub-collections that don't set their own.")
    expect(await openInfo("About Year")).toBe("Default Year for new downloads added directly to this collection. Sub-collections don't inherit it.")
    expect(await openInfo("About Season #")).toBe("Default Season # for new downloads added directly to this collection. Sub-collections don't inherit it.")
    expect(await openInfo("About Sequence range")).toBe("The expected range of items (blank start = 1). Once set, Sequence # becomes a picker and Edit Sequence shows the whole range.")
    expect(await openInfo("About Filename Template")).toBe("New downloads here default to this template.")
    expect(await openInfo("About private collections")).toBe("Blurs everything in this collection and its sub-collections.")
    expect(await openInfo("About Show as single item in Browse")).toBe("Groups this collection and its sub-collections behind one cover tile in Browse.")
    // The old visible help lines are gone.
    expect(screen.queryByText(/Blurs thumbnails for everything/)).toBeNull()
    expect(screen.queryByText(/instead of listing each item separately/)).toBeNull()
  })

  it("the Private and Browse checkboxes are still named by their labels", async () => {
    providers(<CollectionDialog open onOpenChange={() => {}} />)
    await named("New Collection")
    expect(await screen.findByRole("checkbox", { name: "Private" })).toBeInTheDocument()
    expect(screen.getByRole("checkbox", { name: "Show as single item in Browse" })).toBeInTheDocument()
  })

  it("the cover picker has no description", async () => {
    providers(<CollectionCoverDialog collectionId={3} open onOpenChange={() => {}} />)
    const dialog = await named("Pick cover art")
    expect(dialog).not.toHaveAttribute("aria-describedby")
    expect(screen.queryByText(/Choose an image already/)).toBeNull()
  })
})

describe("Artists and Tags (AR-01, AR-02, TG-01, TG-02)", () => {
  const artist: Artist = { id: 7, name: "Old", selectedImagePath: null, birthday: null, isPrivate: false, createdAt: "", usageCount: 0 }
  const tag = { id: 2, name: "old", isPrivate: false, usageCount: 0 } as unknown as Tag

  it.each([["New Artist", undefined], ["Edit Artist", artist]])("%s has no description and the Private hint is an icon", async (title, a) => {
    providers(<ArtistDialog open onOpenChange={() => {}} artist={a} />)
    const dialog = await named(title)
    expect(dialog).not.toHaveAttribute("aria-describedby")
    expect(await openInfo("About private artists")).toBe("Blurs this artist's images and every item by this artist, and hides the name.")
    expect(screen.queryByText(/Artists page's image panel/)).toBeNull()
    expect(screen.queryByText(/everywhere it's used|Artist picker/)).toBeNull()
  })

  it.each([["New Tag", undefined], ["Rename Tag", tag]])("%s has no description and the Private hint is an icon", async (title, t) => {
    providers(<TagDialog open onOpenChange={() => {}} tag={t} />)
    const dialog = await named(title)
    expect(dialog).not.toHaveAttribute("aria-describedby")
    await waitFor(() => expect(screen.getByLabelText("Name")).toHaveFocus())
    expect(await openInfo("About private tags")).toBe("Blurs every item with this tag and hides their titles and the tag's name.")
    expect(screen.queryByText(/hides titles for every item/)).toBeNull()
    expect(screen.queryByText(/Renaming updates|Create a tag now/)).toBeNull()
  })
})

describe("Backup previews (BK-02, BK-03)", () => {
  const libPreview = { collections: [], collectionsNew: 0, tags: [], tagsNew: 0, artists: [], artistsNew: 0, items: [], itemsTotal: 0 } as never
  it("Library import preview has no description", async () => {
    providers(<LibraryImportPreviewDialog open onOpenChange={() => {}} preview={libPreview} data="" password="" mode="download" onModeChange={() => {}} onImported={() => {}} />)
    const dialog = await named("Import preview")
    expect(dialog).not.toHaveAttribute("aria-describedby")
    expect(screen.queryByText(/before you commit/)).toBeNull()
  })
  it("Full import preview has no description", async () => {
    providers(<FullImportPreviewDialog open onOpenChange={() => {}} preview={{ settingsCount: 3, library: libPreview } as never} data="" password="" mode="download" onModeChange={() => {}} onImported={() => {}} />)
    const dialog = await named("Import preview")
    expect(dialog).not.toHaveAttribute("aria-describedby")
    expect(screen.queryByText(/before you commit/)).toBeNull()
  })
})

describe("AI Enhancement dialogs (AI-01, AI-02)", () => {
  const entry = { id: 1, libraryItemId: 4, itemTitle: "Clip", status: "success", originalWidth: 10, originalHeight: 10, enhancedWidth: 20, enhancedHeight: 20, originalSizeBytes: 1, enhancedSizeBytes: 2, error: null, createdAt: "2026-01-01T00:00:00Z", hasOriginalBackup: true, originalThumbnailPath: "a.webp", enhancedThumbnailPath: "b.webp" } as ThumbnailEnhancementHistoryEntry

  it("Compare names the real buttons behind a title icon", async () => {
    providers(<CompareThumbnailDialog open onOpenChange={() => {}} entry={entry} />)
    const dialog = await named("Compare — Clip")
    expect(dialog).not.toHaveAttribute("aria-describedby")
    expect(await openInfo("About Compare")).toBe("The original is kept until you choose Keep Original or Keep Enhanced.")
    expect(screen.getByRole("button", { name: "Keep Original" })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Keep Enhanced" })).toBeInTheDocument()
    expect(screen.queryByText(/revert or delete/)).toBeNull()
  })

  it("Compare keeps its no-initial-focus behaviour (the title icon isn't focused)", async () => {
    providers(<CompareThumbnailDialog open onOpenChange={() => {}} entry={entry} />)
    await named("Compare — Clip")
    expect(screen.getByRole("button", { name: "About Compare" })).not.toHaveFocus()
  })

  it("Eligible items: the definition sits behind a title icon, the table keeps the initial focus", async () => {
    providers(<EligibleItemsDialog open onOpenChange={() => {}} />)
    const dialog = await named("Items eligible for enhancement")
    expect(dialog).not.toHaveAttribute("aria-describedby")
    await waitFor(() => expect(screen.getByRole("checkbox", { name: "Select all" })).toHaveFocus())
    expect(await openInfo("About Items eligible for enhancement")).toBe("Items whose thumbnail is below the minimum dimension set in Settings → AI Enhancement.")
    expect(screen.queryByText(/enhance the whole backlog/)).toBeNull()
  })
})

describe("Sidebar host action confirmation (SH-03)", () => {
  it("keeps the description for screen readers only", async () => {
    const user = userEvent.setup()
    mockFetch(() => ({ status: 200, body: [{ id: "sd", label: "Stop Stable Diffusion", confirm: true }] }))
    providers(<HostActionsMenu />)
    await user.click(await screen.findByRole("button", { name: /Actions/ }))
    await user.click(await screen.findByRole("menuitem", { name: "Stop Stable Diffusion" }))
    const dialog = await screen.findByRole("alertdialog", { name: "Stop Stable Diffusion?" })
    const description = dialog.querySelector(`[id="${dialog.getAttribute("aria-describedby")}"]`)
    expect(description).toHaveTextContent("This runs the configured host action.")
    expect(description).toHaveClass("sr-only")
  })
})
