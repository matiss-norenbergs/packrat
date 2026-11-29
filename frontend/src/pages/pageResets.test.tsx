import { act, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { FloatingActionDock } from "@/components/FloatingActionDock"
import { RevealAllProvider } from "@/components/library/RevealAllContext"
import { TooltipProvider } from "@/components/ui/tooltip"
import { CollectionsPage } from "@/pages/CollectionsPage"
import { DownloadsPage } from "@/pages/DownloadsPage"
import { mockFetch, renderWithProviders } from "@/test/mockApi"

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {} }))
})

const wrap = (page: React.ReactNode) =>
  renderWithProviders(
    <TooltipProvider>
      <RevealAllProvider>
        <FloatingActionDock>{page}</FloatingActionDock>
      </RevealAllProvider>
    </TooltipProvider>,
  )

const collection = (id: number, name: string, parentId: number | null = null) => ({
  id, name, parentId, rootPath: "/r", path: `r${id}`, defaultQuality: "best", defaultDownloadType: "video", filenameTemplate: "",
  isPrivate: false, effectiveIsPrivate: false, itemCount: 0, totalItemCount: 0, ghostItemCount: 0, totalGhostItemCount: 0, sequenceGaps: null,
})

describe("CollectionsPage", () => {
  it("a new search snaps back to page 1", async () => {
    const roots = Array.from({ length: 26 }, (_, i) => collection(i + 1, `Root ${String(i + 1).padStart(2, "0")}`))
    mockFetch((url, init) => {
      if (url.endsWith("/collections") && init.method !== "POST") return { status: 200, body: roots }
      if (url.endsWith("/settings")) return { status: 200, body: {} }
      return { status: 200, body: [] }
    })
    wrap(<CollectionsPage />)
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await screen.findByText(/26 top-level collections/)
    await user.click(screen.getByRole("button", { name: "2" }))
    expect(await screen.findByText("Root 26")).toBeInTheDocument()
    expect(screen.queryByText("Root 01")).toBeNull()

    await user.type(screen.getByLabelText("Search collections"), "Root")
    await act(() => vi.advanceTimersByTimeAsync(600))
    // Every root still matches (two pages), so only the reset can bring page 1 back.
    expect(await screen.findByText("Root 01")).toBeInTheDocument()
    expect(screen.queryByText("Root 26")).toBeNull()
  })

  it("in expand-all mode a refetch with a new nested collection shows it expanded", async () => {
    let data = [collection(1, "Parent"), collection(2, "Child", 1)]
    const fetchMock = mockFetch((url, init) => {
      if (url.endsWith("/collections") && init.method !== "POST") return { status: 200, body: data }
      if (url.endsWith("/settings")) return { status: 200, body: {} }
      return { status: 200, body: [] }
    })
    const { client } = wrap(<CollectionsPage />)
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await screen.findByText("Parent")
    await user.click(screen.getByRole("button", { name: "Expand" }))
    expect(await screen.findByText("Child")).toBeInTheDocument()

    data = [collection(1, "Parent"), collection(2, "Child", 1), collection(3, "Grandchild", 2)]
    const before = fetchMock.mock.calls.length
    await act(async () => {
      await client.invalidateQueries()
    })
    await waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThan(before))
    expect(await screen.findByText("Grandchild")).toBeInTheDocument()
  })
})

describe("DownloadsPage", () => {
  it("a new search snaps back to page 1", async () => {
    const downloads = Array.from({ length: 51 }, (_, i) => ({
      id: i + 1, url: `https://example.com/v/${i + 1}`, status: "completed", title: `Video ${String(i + 1).padStart(2, "0")}`, thumbnail: null,
      errorMessage: null, percent: 100, speedBytesPerSec: 0, etaSeconds: 0, blurred: false,
    }))
    mockFetch((url) => {
      if (url.endsWith("/settings")) return { status: 200, body: {} }
      if (url.endsWith("/downloads")) return { status: 200, body: downloads }
      return { status: 200, body: [] }
    })
    wrap(<DownloadsPage />)
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await screen.findByText("Video 01")
    await user.click(screen.getByRole("button", { name: "2" }))
    expect(await screen.findByText("Video 51")).toBeInTheDocument()

    await user.type(screen.getByLabelText("Search downloads"), "Video")
    await act(() => vi.advanceTimersByTimeAsync(600))
    expect(await screen.findByText("Video 01")).toBeInTheDocument()
    expect(screen.queryByText("Video 51")).toBeNull()
  })
})
