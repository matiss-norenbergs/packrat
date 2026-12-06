import { screen } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { FloatingActionDock } from "@/components/FloatingActionDock"
import { RevealAllProvider } from "@/components/library/RevealAllContext"
import { TooltipProvider } from "@/components/ui/tooltip"
import { ArtistsPage } from "@/pages/ArtistsPage"
import { CollectionsPage } from "@/pages/CollectionsPage"
import { mockFetch, renderWithProviders } from "@/test/mockApi"

const stubWidth = (wide: boolean) =>
  vi.stubGlobal("matchMedia", (q: string) => ({
    matches: q === "(min-width: 48rem)" ? wide : false,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
  }))

beforeEach(() => {
  mockFetch((url) => {
    if (url.endsWith("/settings")) return { status: 200, body: {} }
    return { status: 200, body: [] }
  })
})

const renderPage = (page: React.ReactNode) =>
  renderWithProviders(
    <TooltipProvider>
      <RevealAllProvider>
        <FloatingActionDock>{page}</FloatingActionDock>
      </RevealAllProvider>
    </TooltipProvider>,
  )

describe.each([
  ["Artists", <ArtistsPage key="a" />, "artist images panel", "packrat:artists-panel-open"],
  ["Collections", <CollectionsPage key="c" />, "collection details panel", "packrat:collections-panel-open"],
])("%s panel default", (_name, page, label, key) => {
  it("starts open from md up", async () => {
    stubWidth(true)
    renderPage(page)
    expect(await screen.findByRole("button", { name: `Collapse ${label}` })).toBeInTheDocument()
  })

  it("starts collapsed below md, so a phone does not open with an overlay over the table", async () => {
    stubWidth(false)
    renderPage(page)
    expect(await screen.findByRole("button", { name: `Expand ${label}`, hidden: true })).toHaveAttribute("aria-expanded", "false")
    expect(screen.queryByRole("button", { name: `Close ${label}`, hidden: true })).not.toBeInTheDocument()
  })

  it("lets a stored choice win at both sizes", async () => {
    stubWidth(false)
    localStorage.setItem(key as string, "true")
    const narrow = renderPage(page)
    expect(await screen.findByRole("button", { name: `Collapse ${label}`, hidden: true })).toBeInTheDocument()
    narrow.unmount()

    stubWidth(true)
    localStorage.setItem(key as string, "false")
    renderPage(page)
    expect(await screen.findByRole("button", { name: `Expand ${label}`, hidden: true })).toBeInTheDocument()
  })
})
