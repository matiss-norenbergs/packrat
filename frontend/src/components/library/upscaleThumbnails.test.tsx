import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, renderHook, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter } from "react-router-dom"
import type { ReactNode } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { BulkEnhanceThumbnailsDialog } from "@/components/library/BulkEnhanceThumbnailsDialog"
import { TooltipProvider } from "@/components/ui/tooltip"
import { bodyOf, callsTo, mockFetch } from "@/test/mockApi"
import { settleQueries } from "@/test/settle"
import type { LibraryItem, Settings } from "@/types/api"
import { useLibraryItemActions, type LibraryItemAction } from "./libraryItemActions"
import { RevealAllProvider } from "./RevealAllContext"
import { upscaleConfirmText } from "./thumbnailEnhanceable"

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }))
vi.mock("sonner", () => ({ toast }))

const selection = vi.hoisted(() => ({ items: [] as LibraryItem[] }))
vi.mock("./SelectionContext", () => ({
  useSelection: () => ({ selectedItems: new Map(selection.items.map((i) => [i.id, i])), selectedCollectionIds: new Set<number>(), clear: vi.fn() }),
}))
vi.mock("./LibraryItemPreviewRow", () => ({ LibraryItemPreviewRow: ({ item }: { item: LibraryItem }) => <div>{item.title}</div> }))

const REVERT = "Revert with Keep Original in Compare (AI Enhancement page), unless Auto-approve enhanced thumbnails is on."
const FACTOR_TEXT = `Scales the thumbnail by 3× with your Stable Diffusion WebUI, run in the background — progress on the AI Enhancement page. Repeating it multiplies the size again. ${REVERT}`
const TARGET_TEXT = `Scales the thumbnail up to 1920 px on its longest side; thumbnails already that large are skipped. Runs with your Stable Diffusion WebUI, run in the background — progress on the AI Enhancement page. ${REVERT}`

type Resp = { queued: number; skipped?: number; skippedAtTarget?: number }
function serve(settings: Partial<Settings>, upscaleResponse: Resp = { queued: 1 }) {
  return mockFetch((url, init) => {
    if (url.endsWith("/settings")) return { status: 200, body: settings }
    if (url.endsWith("/thumbnail-enhancement/items/bulk-upscale") && init.method === "POST") return { status: 202, body: upscaleResponse }
    if (url.includes("/library?")) return { status: 200, body: { items: [], total: 0 } }
    return { status: 200, body: [] }
  })
}
const FACTOR: Partial<Settings> = { thumbnailEnhancementEnabled: true, thumbnailEnhancementTargetMode: "factor", thumbnailEnhancementFactor: 3, thumbnailEnhancementTargetDim: 1920 }
const TARGET: Partial<Settings> = { ...FACTOR, thumbnailEnhancementTargetMode: "resolution" }

beforeEach(() => {
  toast.success.mockReset()
  toast.error.mockReset()
  toast.info.mockReset()
  selection.items = []
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }))
  Element.prototype.scrollIntoView ??= () => {}
  Element.prototype.hasPointerCapture ??= () => false
  Element.prototype.releasePointerCapture ??= () => {}
})

const make = (over: Partial<LibraryItem> = {}) =>
  ({ id: 1, title: "Clip", filename: "a.mp4", path: "m/a.mp4", mediaType: "video", status: "complete", originalUrl: "https://x/y", thumbnail: "t.jpg", tags: [], ...over }) as LibraryItem

function wrap(client: QueryClient) {
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <TooltipProvider>
          <RevealAllProvider>{children}</RevealAllProvider>
        </TooltipProvider>
      </MemoryRouter>
    </QueryClientProvider>
  )
}
const newClient = () => new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })

function findAction(list: LibraryItemAction[], key: string): LibraryItemAction | undefined {
  for (const a of list) {
    if ("separator" in a) continue
    if ("items" in a) {
      const hit = findAction(a.items, key)
      if (hit) return hit
    } else if (a.key === key) return a
  }
  return undefined
}

async function thumbnailActions(item: LibraryItem) {
  const client = newClient()
  const { result } = renderHook(() => useLibraryItemActions(item), { wrapper: wrap(client) })
  await settleQueries(client)
  return result.current.actionsFor(item)
}

describe("the single-item Upscale Thumbnail… entry", () => {
  it("sits in the thumbnail menu for a video and an audio item with a thumbnail", async () => {
    serve(FACTOR)
    const video = await thumbnailActions(make())
    expect(findAction(video, "thumb-upscale")).toMatchObject({ label: "Upscale Thumbnail…", disabled: false })
    expect(findAction(video, "thumb-sharpen")).toMatchObject({ label: "Sharpen Thumbnail…" })
    const audio = await thumbnailActions(make({ id: 2, filename: "a.mp3", mediaType: "audio" }))
    expect(findAction(audio, "thumb-upscale")).toBeDefined()
  })

  it("is disabled without a thumbnail, and hidden for a ghost, an image item and a disabled feature", async () => {
    serve(FACTOR)
    const noThumb = await thumbnailActions(make({ thumbnail: undefined as never }))
    expect(findAction(noThumb, "thumb-upscale")).toMatchObject({ disabled: true })
    // Positive sentinel for the hidden cases: Sharpen follows the same rules and is looked up in the same list.
    const ghost = await thumbnailActions(make({ status: "ghost" }))
    const image = await thumbnailActions(make({ filename: "a.png", path: "m/a.png", mediaType: "image", thumbnail: "m/a.png" }))
    expect(findAction(noThumb, "thumb-sharpen")).toBeDefined()
    for (const list of [ghost, image]) {
      expect(findAction(list, "thumb-upscale")).toBeUndefined()
      expect(findAction(list, "thumb-sharpen")).toBeUndefined()
    }

    serve({ ...FACTOR, thumbnailEnhancementEnabled: false })
    const off = await thumbnailActions(make())
    expect(findAction(off, "thumb-upscale")).toBeUndefined()
    expect(findAction(off, "thumb-sharpen")).toBeUndefined()
    expect(findAction(off, "thumb-save-gallery")).toBeDefined() // the submenu itself rendered
  })
})

describe("the single-item Upscale confirmation", () => {
  function Harness({ item }: { item: LibraryItem }) {
    const { actionsFor, host } = useLibraryItemActions(item)
    const action = findAction(actionsFor(item), "thumb-upscale")
    return (
      <>
        <button onClick={() => action && "onSelect" in action && action.onSelect()}>open upscale</button>
        {host}
      </>
    )
  }
  const renderHarness = () => render(<Harness item={make()} />, { wrapper: wrap(newClient()) })

  it.each([
    ["factor mode: states the factor and warns that repeating multiplies the size again", FACTOR, FACTOR_TEXT],
    ["target-size mode: states the target and that larger thumbnails are skipped", TARGET, TARGET_TEXT],
  ])("%s", async (_name, settings, text) => {
    const fetchMock = serve(settings)
    renderHarness()
    await waitFor(() => expect(callsTo(fetchMock, "/settings").length).toBeGreaterThan(0))
    const user = userEvent.setup()
    // The entry only exists once the settings have loaded.
    await waitFor(async () => {
      await user.click(screen.getByRole("button", { name: "open upscale" }))
      expect(await screen.findByRole("alertdialog", { name: "Upscale this item's thumbnail?" })).toBeInTheDocument()
    })
    const dialog = screen.getByRole("alertdialog")
    expect(dialog).toHaveAccessibleDescription(text)
    if (settings === TARGET) expect(dialog).not.toHaveAccessibleDescription(expect.stringContaining("multiplies"))

    await user.click(screen.getByRole("button", { name: "Upscale" }))
    await waitFor(() => expect(callsTo(fetchMock, "/thumbnail-enhancement/items/bulk-upscale")).toHaveLength(1))
    expect(bodyOf(callsTo(fetchMock, "/thumbnail-enhancement/items/bulk-upscale")[0])).toEqual({ itemIds: [1] })
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Queued 1 item(s) for upscaling"))
  })

  it("tells the user when the only item was already at or above the target size", async () => {
    const fetchMock = serve(TARGET, { queued: 0, skippedAtTarget: 1 })
    renderHarness()
    const user = userEvent.setup()
    await waitFor(async () => {
      await user.click(screen.getByRole("button", { name: "open upscale" }))
      expect(await screen.findByRole("alertdialog")).toBeInTheDocument()
    })
    await user.click(screen.getByRole("button", { name: "Upscale" }))
    await waitFor(() => expect(toast.info).toHaveBeenCalledWith("Nothing to upscale: 1 item(s) already at or above the target size"))
    expect(callsTo(fetchMock, "/thumbnail-enhancement/items/bulk-upscale")).toHaveLength(1)
    expect(toast.success).not.toHaveBeenCalled()
  })
})

describe("upscaleConfirmText", () => {
  it("falls back to the default factor while the settings are still loading", () => {
    expect(upscaleConfirmText(undefined)).toContain("Scales the thumbnail by 4×")
  })
})

describe("the bulk Upscale dialog", () => {
  function renderBulk() {
    selection.items = [make({ id: 1, title: "A video" }), make({ id: 2, title: "A picture", mediaType: "image", filename: "p.png" }), make({ id: 3, title: "No thumb", thumbnail: undefined as never })]
    return render(<BulkEnhanceThumbnailsDialog mode="upscale" open onOpenChange={() => {}} />, { wrapper: wrap(newClient()) })
  }

  it.each([
    ["factor mode", FACTOR, FACTOR_TEXT],
    ["target-size mode", TARGET, TARGET_TEXT],
  ])("%s: title, description, and the affected list leave out image items and items without a thumbnail", async (_name, settings, text) => {
    serve(settings)
    renderBulk()
    expect(await screen.findByText("A video")).toBeInTheDocument()
    expect(screen.queryByText("A picture")).toBeNull()
    expect(screen.queryByText("No thumb")).toBeNull()
    expect(screen.getByText("Upscale 1 item's thumbnail?")).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole("alertdialog")).toHaveAccessibleDescription(`${text} Items without a thumbnail and image items are left out.`))
  })

  it("posts the affected ids to bulk-upscale and reports the items skipped at the target size", async () => {
    const fetchMock = serve(TARGET, { queued: 1, skipped: 0, skippedAtTarget: 2 })
    renderBulk()
    await screen.findByText("A video")
    await userEvent.setup().click(screen.getByRole("button", { name: "Upscale" }))
    await waitFor(() => expect(callsTo(fetchMock, "/thumbnail-enhancement/items/bulk-upscale")).toHaveLength(1))
    expect(bodyOf(callsTo(fetchMock, "/thumbnail-enhancement/items/bulk-upscale")[0])).toEqual({ itemIds: [1] })
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Queued 1 item(s) for upscaling (2 already at or above the target size)"))
    expect(callsTo(fetchMock, "/thumbnail-enhancement/items/bulk-sharpen")).toHaveLength(0)
  })

  it("the Sharpen mode still posts to bulk-sharpen with its own title", async () => {
    const fetchMock = mockFetch((url) => (url.includes("/library?") ? { status: 200, body: { items: [], total: 0 } } : { status: url.endsWith("/bulk-sharpen") ? 202 : 200, body: url.endsWith("/bulk-sharpen") ? { queued: 1 } : {} }))
    selection.items = [make()]
    render(<BulkEnhanceThumbnailsDialog mode="sharpen" open onOpenChange={() => {}} />, { wrapper: wrap(newClient()) })
    expect(await screen.findByText("Sharpen 1 item's thumbnail?")).toBeInTheDocument()
    await userEvent.setup().click(screen.getByRole("button", { name: "Sharpen" }))
    await waitFor(() => expect(callsTo(fetchMock, "/thumbnail-enhancement/items/bulk-sharpen")).toHaveLength(1))
    expect(callsTo(fetchMock, "/thumbnail-enhancement/items/bulk-upscale")).toHaveLength(0)
  })
})

