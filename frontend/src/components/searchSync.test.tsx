import { act, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useNavigate } from "react-router-dom"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { BrowseHeader } from "@/components/browse/BrowseHeader"
import { LibraryToolbar } from "@/components/library/LibraryToolbar"
import { ResolutionTierSlider } from "@/components/ResolutionTierSlider"
import { ThumbnailFrameRangeSlider } from "@/components/ThumbnailFrameRangeSlider"
import { TooltipProvider } from "@/components/ui/tooltip"
import { mockFetch, renderWithProviders } from "@/test/mockApi"

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {} }))
})

// Moves the URL from "outside" the component under test (like a browser back/forward).
function GoTo({ to }: { to: string }) {
  const navigate = useNavigate()
  return <button onClick={() => navigate(to)}>go {to}</button>
}

describe("BrowseHeader search", () => {
  it("reopens the collapsed field when a search becomes active later, and stays closed otherwise", async () => {
    mockFetch(() => ({ status: 200, body: {} }))
    renderWithProviders(
      <TooltipProvider>
        <BrowseHeader />
        <GoTo to="/browse?q=cats" />
        <GoTo to="/browse" />
      </TooltipProvider>,
      "/browse",
    )
    const user = userEvent.setup()
    expect(screen.queryByLabelText("Search your library")).toBeNull()
    await user.click(screen.getByRole("button", { name: "go /browse" })) // same URL: nothing changes
    expect(screen.queryByLabelText("Search your library")).toBeNull()

    await user.click(screen.getByRole("button", { name: "go /browse?q=cats" }))
    expect(await screen.findByLabelText("Search your library")).toBeInTheDocument()
  })
})

describe("LibraryToolbar search", () => {
  it("follows the q param when it changes from outside, and keeps what is typed otherwise", async () => {
    mockFetch((url) => ({ status: 200, body: url.endsWith("/settings") ? {} : [] }))
    renderWithProviders(
      <TooltipProvider>
        <LibraryToolbar />
        <GoTo to="/library?q=dogs" />
      </TooltipProvider>,
      "/library",
    )
    const user = userEvent.setup()
    const input = () => screen.getByLabelText("Search library") as HTMLInputElement
    await user.type(input(), "abc")
    expect(input()).toHaveValue("abc")

    await user.click(screen.getByRole("button", { name: "go /library?q=dogs" }))
    await waitFor(() => expect(input()).toHaveValue("dogs"))
  })
})

describe("range sliders follow the committed value", () => {
  const thumbs = () => screen.getAllByRole("slider")

  it("ThumbnailFrameRangeSlider: keeps a drag over an unrelated re-render, adopts a new committed range", async () => {
    const onCommit = vi.fn()
    const { rerender } = render(<ThumbnailFrameRangeSlider low={10} high={90} onCommit={onCommit} />)
    expect(thumbs().map((t) => t.getAttribute("aria-valuenow"))).toEqual(["10", "90"])
    act(() => thumbs()[0]!.focus())
    await userEvent.keyboard("{ArrowRight}")
    expect(thumbs()[0]).toHaveAttribute("aria-valuenow", "11")

    rerender(<ThumbnailFrameRangeSlider low={10} high={90} onCommit={onCommit} durationSeconds={60} />)
    expect(thumbs()[0]).toHaveAttribute("aria-valuenow", "11")

    rerender(<ThumbnailFrameRangeSlider low={20} high={80} onCommit={onCommit} />)
    expect(thumbs().map((t) => t.getAttribute("aria-valuenow"))).toEqual(["20", "80"])
  })

  it("ResolutionTierSlider: adopts a new committed value and a mode switch", () => {
    const onCommit = vi.fn()
    const { rerender } = render(<ResolutionTierSlider mediumEnabled low={480} high={1080} onCommit={onCommit} />)
    const before = thumbs().map((t) => t.getAttribute("aria-valuenow"))
    expect(before).toHaveLength(2)
    rerender(<ResolutionTierSlider mediumEnabled low={480} high={720} onCommit={onCommit} />)
    const after = thumbs().map((t) => t.getAttribute("aria-valuenow"))
    expect(after[1]).not.toBe(before[1])
    expect(after[0]).toBe(before[0])
    rerender(<ResolutionTierSlider mediumEnabled={false} low={480} high={720} onCommit={onCommit} />)
    expect(thumbs()).toHaveLength(1)
    expect(thumbs()[0]).toHaveAttribute("aria-valuenow", after[1])
  })
})
