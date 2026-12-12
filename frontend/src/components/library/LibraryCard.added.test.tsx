import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { describe, expect, it, vi } from "vitest"
import { TooltipProvider } from "@/components/ui/tooltip"
import type { LibraryItem } from "@/types/api"
import { LibraryCard } from "./LibraryCard"
import { LibraryCardsProvider } from "./LibraryCardsProvider"
import { RevealAllProvider } from "./RevealAllContext"
import { SelectionProvider } from "./SelectionContext"

// "details" mode shows the card's date row.
vi.mock("@/hooks/useSettings", () => ({ useSettings: () => ({ data: { privacyBlurStrength: "default", libraryMode: "details" } }) }))
vi.mock("@/hooks/useTagNameMask", () => ({ useTagNameMask: () => (t: { name: string }) => t.name }))
vi.mock("@/hooks/useArtistNameMask", () => ({ useArtistNameMask: () => (n: string) => n }))
vi.mock("./LibraryItemActionsMenu", () => ({ LibraryItemActionsMenu: () => null }))

const DOWNLOADED_AT = "2026-03-05T10:00:00Z"

function item(downloadId: number | null): LibraryItem {
  return {
    id: 1,
    downloadId,
    title: "T",
    filename: "f.mp4",
    path: "media/f.mp4",
    mediaType: "video",
    thumbnail: null,
    thumbnailMediumPath: null, hasWaveform: false, waveformPath: null,
    blurred: false,
    tags: [],
    status: "available",
    galleryCount: 0,
    downloadedAt: DOWNLOADED_AT,
  } as unknown as LibraryItem
}

function renderCard(i: LibraryItem) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <TooltipProvider>
          <RevealAllProvider>
            <SelectionProvider>
              <LibraryCardsProvider items={[i]}>
                <LibraryCard item={i} />
              </LibraryCardsProvider>
            </SelectionProvider>
          </RevealAllProvider>
        </TooltipProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe("LibraryCard date row", () => {
  it.each([
    ["a downloaded item", 7],
    ["an imported item", null],
  ])("labels the date Added for %s", (_name, downloadId) => {
    renderCard(item(downloadId))
    const label = screen.getByText("Added")
    expect(label.nextElementSibling).toHaveTextContent(new Date(DOWNLOADED_AT).toLocaleDateString())
    expect(screen.queryByText(/^(Downloaded|Imported)$/)).toBeNull()
  })
})
