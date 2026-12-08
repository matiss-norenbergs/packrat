import type { ComponentType } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter } from "react-router-dom"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { FloatingActionDock } from "@/components/FloatingActionDock"
import { RevealAllProvider } from "@/components/library/RevealAllContext"
import { TooltipProvider } from "@/components/ui/tooltip"
import { tableLayoutsQueryKey } from "@/hooks/useTableLayout"
import { BackupPage } from "@/pages/BackupPage"
import { CompareListPage } from "@/pages/CompareListPage"
import { FrameMatchingPage } from "@/pages/FrameMatchingPage"
import { HistoryPage } from "@/pages/HistoryPage"
import { ImportPage } from "@/pages/ImportPage"
import { ThumbnailEnhancementPage } from "@/pages/ThumbnailEnhancementPage"
import { mockFetch } from "@/test/mockApi"

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() }, Toaster: () => null }))

beforeEach(() => {
  Element.prototype.scrollIntoView ??= () => {}
  Element.prototype.hasPointerCapture ??= () => false
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
  }))
  mockFetch((url) => {
    if (url.endsWith("/settings")) return { status: 200, body: { thumbnailEnhancementEnabled: true } }
    if (url.includes("/thumbnail-enhancement/history")) return { status: 200, body: { entries: [], total: 0 } }
    if (url.includes("/thumbnail-enhancement/status")) return { status: 200, body: { configured: false, reachable: false } }
    if (url.includes("/thumbnail-enhancement/")) return { status: 200, body: null }
    return { status: 200, body: [] }
  })
})

function renderPage(Page: ComponentType) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  client.setQueryData(tableLayoutsQueryKey, {})
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <TooltipProvider>
          <RevealAllProvider>
            <FloatingActionDock>
              <Page />
            </FloatingActionDock>
          </RevealAllProvider>
        </TooltipProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

// The pages whose subtitle moved into the page header's info icon, with the popover text.
const ICONS: [string, ComponentType, string, string][] = [
  ["Compare list", CompareListPage, "Compare list", "Play up to 6 files side by side."],
  [
    "Frame Matching",
    FrameMatchingPage,
    "Frame Matching",
    'Matches queued from the Library\'s "Match from…" actions. Using or discarding one removes it from this list.',
  ],
  [
    "History",
    HistoryPage,
    "History",
    "Every download, kept even after it's removed from the Downloads queue (until the History retention setting removes it).",
  ],
  ["File Import", ImportPage, "File Import", "Files under your media root that aren't in the library yet."],
  [
    "AI Enhancement",
    ThumbnailEnhancementPage,
    "AI Enhancement",
    "Upscales and sharpens thumbnails with your Stable Diffusion WebUI. Set it up in Settings → AI Enhancement.",
  ],
]

describe("page header info icons", () => {
  it.each(ICONS)("%s: the h1 is exactly the title and its info icon opens the explanation", async (_, Page, title, text) => {
    renderPage(Page)
    const heading = await screen.findByRole("heading", { level: 1, name: title })
    expect(heading).toHaveTextContent(new RegExp(`^${title}$`))
    const icon = screen.getByRole("button", { name: `About ${title}` })
    expect(heading).not.toContainElement(icon)
    expect(screen.queryByText(text)).toBeNull() // only in the popover, no longer a subtitle
    icon.focus()
    await userEvent.keyboard("{Enter}")
    expect(await screen.findByRole("dialog", { name: `About ${title}` })).toHaveTextContent(text)
  })

  it("Backup has no subtitle and no info icon", async () => {
    renderPage(BackupPage)
    const heading = await screen.findByRole("heading", { level: 1, name: "Backup" })
    expect(screen.queryByText(/import them back in later/)).toBeNull()
    // The cards below have their own field info icons; the header has none.
    const header = heading.closest("[data-slot=page-header]") as HTMLElement
    expect(within(header).queryByRole("button")).toBeNull()
  })
})
