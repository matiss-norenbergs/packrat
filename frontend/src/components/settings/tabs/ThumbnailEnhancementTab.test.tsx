import { screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { ThumbnailEnhancementTab } from "@/components/settings/tabs/ThumbnailEnhancementTab"
import { bodyOf, callsTo, mockFetch, renderWithProviders } from "@/test/mockApi"
import type { Settings } from "@/types/api"

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

beforeEach(() => {
  Element.prototype.scrollIntoView ??= () => {}
  Element.prototype.hasPointerCapture ??= () => false
  Element.prototype.setPointerCapture ??= () => {}
  Element.prototype.releasePointerCapture ??= () => {}
})

const MODELS = ["R-ESRGAN 4x+", "4x-UltraSharp", "Lanczos"]

const SETTINGS = {
  thumbnailEnhancementEnabled: true,
  thumbnailEnhancementUrl: "http://sd.invalid:7860",
  thumbnailEnhancementUsername: "someone",
  thumbnailEnhancementPassword: "secret",
  thumbnailEnhancementUpscaler: "R-ESRGAN 4x+",
  thumbnailEnhancementSharpenUpscaler: "",
  thumbnailEnhancementMinDim: 720,
  thumbnailEnhancementFactor: 4,
  thumbnailEnhancementTargetMode: "factor",
  thumbnailEnhancementTargetDim: 1920,
  thumbnailEnhancementScheduleEnabled: true,
  thumbnailEnhancementRetentionDays: 0,
  thumbnailEnhancementAutoApprove: false,
  thumbnailEnhancementAutoOnDownload: false,
  thumbnailEnhancementMaxPerSweep: 5,
} as Partial<Settings> as Settings

function serve(over: Partial<Settings> = {}) {
  return mockFetch((url, init) => {
    if (url.endsWith("/settings")) return init.method === "PATCH" ? { status: 204 } : { status: 200, body: { ...SETTINGS, ...over } }
    if (url.endsWith("/thumbnail-enhancement/upscalers")) return { status: 200, body: { upscalers: MODELS } }
    return { status: 404 }
  })
}

const sharpenSelect = () => screen.getByRole("combobox", { name: "Sharpen model" })
const patchesOf = (fn: ReturnType<typeof mockFetch>) => fn.mock.calls.filter(([url, init]) => url.endsWith("/settings") && init.method === "PATCH")

async function pickOption(user: ReturnType<typeof userEvent.setup>, combobox: HTMLElement, option: string) {
  await user.click(combobox)
  await user.click(await screen.findByRole("option", { name: option }))
}

describe("Settings → AI Enhancement", () => {
  it("lays out the master switch, then Connection · Upscaling · Sharpening · Originals · History", async () => {
    serve()
    renderWithProviders(<ThumbnailEnhancementTab />)
    const master = await screen.findByRole("checkbox", { name: "Enable AI thumbnail enhancement" })
    const titles = ["Stable Diffusion connection", "Upscaling", "Sharpening", "Originals", "History"].map((t) => screen.getByText(t))
    const order = [master, ...titles]
    for (let i = 1; i < order.length; i++) {
      expect(order[i - 1].compareDocumentPosition(order[i]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    }
    const card = (title: string) => screen.getByText(title).closest("[data-slot='card']") as HTMLElement
    // Which control lives in which card.
    expect(within(card("Stable Diffusion connection")).getByLabelText("Stable Diffusion WebUI URL")).toBeInTheDocument()
    expect(within(card("Stable Diffusion connection")).getByRole("button", { name: "Load models" })).toBeInTheDocument()
    for (const label of ["Upscale model", "Scaling", "Minimum dimension (px)", "Run automatically every hour", "Upscale new downloads automatically", "Max per batch run"]) {
      expect(within(card("Upscaling")).getByLabelText(label)).toBeInTheDocument()
    }
    expect(within(card("Sharpening")).getByLabelText("Sharpen model")).toBeInTheDocument()
    expect(within(card("Originals")).getByLabelText("Auto-approve enhanced thumbnails")).toBeInTheDocument()
    expect(within(card("Originals")).getByText("Originals aren't kept, so an enhanced thumbnail can't be compared or reverted.")).toBeInTheDocument()
    expect(within(card("History")).getByLabelText("Keep history for")).toBeInTheDocument()
    // The old names are gone.
    expect(screen.queryByText("Upscaler model")).toBeNull()
    expect(screen.queryByText("Enhance new downloads automatically")).toBeNull()
  })

  it('an unset Sharpen model reads "Same as Upscale model" and is first in the list', async () => {
    serve()
    renderWithProviders(<ThumbnailEnhancementTab />)
    const select = await waitFor(() => sharpenSelect())
    expect(select).toHaveTextContent("Same as Upscale model")
    const user = userEvent.setup()
    await user.click(select)
    const options = await screen.findAllByRole("option")
    expect(options[0]).toHaveTextContent("Same as Upscale model")
  })

  it("a saved Sharpen model is shown even before the models are loaded", async () => {
    serve({ thumbnailEnhancementSharpenUpscaler: "Saved-Model" })
    renderWithProviders(<ThumbnailEnhancementTab />)
    await waitFor(() => expect(sharpenSelect()).toHaveTextContent("Saved-Model"))
  })

  it("Load models fills both the Upscale model and the Sharpen model", async () => {
    const fetchMock = serve()
    renderWithProviders(<ThumbnailEnhancementTab />)
    const user = userEvent.setup()
    // Before loading, the Upscale model is a plain text input.
    expect(await screen.findByRole("textbox", { name: "Upscale model" })).toHaveValue("R-ESRGAN 4x+")
    await user.click(screen.getByRole("button", { name: "Load models" }))
    expect(await screen.findByRole("button", { name: "Refresh models" })).toBeInTheDocument()
    expect(callsTo(fetchMock, "/thumbnail-enhancement/upscalers")).toHaveLength(1)

    // The lookup used the typed connection values (no secrets are logged here, only the shape is checked).
    expect(Object.keys(bodyOf(callsTo(fetchMock, "/thumbnail-enhancement/upscalers")[0])).sort()).toEqual(["password", "url", "username"])

    await user.click(screen.getByRole("combobox", { name: "Upscale model" }))
    for (const m of MODELS) expect(await screen.findByRole("option", { name: m })).toBeInTheDocument()
    await user.keyboard("{Escape}")
    await user.click(sharpenSelect())
    for (const m of MODELS) expect(await screen.findByRole("option", { name: m })).toBeInTheDocument()
    expect(screen.getByRole("option", { name: "Same as Upscale model" })).toBeInTheDocument()
  })

  it("saving a Sharpen model sends only that field — never the connection fields", async () => {
    const fetchMock = serve()
    renderWithProviders(<ThumbnailEnhancementTab />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole("button", { name: "Load models" }))
    await screen.findByRole("button", { name: "Refresh models" })
    await pickOption(user, sharpenSelect(), "4x-UltraSharp")
    await user.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(patchesOf(fetchMock)).toHaveLength(1))
    expect(bodyOf(patchesOf(fetchMock)[0])).toEqual({ thumbnailEnhancementSharpenUpscaler: "4x-UltraSharp" })
  })

  it('choosing "Same as Upscale model" saves the empty string', async () => {
    const fetchMock = serve({ thumbnailEnhancementSharpenUpscaler: "4x-UltraSharp" })
    renderWithProviders(<ThumbnailEnhancementTab />)
    const user = userEvent.setup()
    await waitFor(() => expect(sharpenSelect()).toHaveTextContent("4x-UltraSharp"))
    await pickOption(user, sharpenSelect(), "Same as Upscale model")
    await user.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(patchesOf(fetchMock)).toHaveLength(1))
    expect(bodyOf(patchesOf(fetchMock)[0])).toEqual({ thumbnailEnhancementSharpenUpscaler: "" })
  })

  it("an untouched form has nothing to save", async () => {
    const fetchMock = serve()
    renderWithProviders(<ThumbnailEnhancementTab />)
    await screen.findByText("No changes")
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled()
    expect(patchesOf(fetchMock)).toHaveLength(0)
  })
})
