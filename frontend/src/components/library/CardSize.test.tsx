import { act, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useNavigate } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { FloatingAction, FloatingActionDock } from "@/components/FloatingActionDock"
import { RevealAllProvider, useRevealAll } from "@/components/library/RevealAllContext"
import { CARD_SIZES, COLUMN_PRESETS, LIBRARY_PRESETS, columnsAtWidth } from "@/components/responsive-grid"
import { CARD_SIZE_KEY } from "@/hooks/useCardSize"
import { LibraryPage } from "@/pages/LibraryPage"
import { installLayoutMock, type LayoutMock } from "@/test/layoutMock"
import { mockFetch, renderWithProviders } from "@/test/mockApi"
import { settleQueries } from "@/test/settle"
import { Star } from "lucide-react"

let layout: LayoutMock
beforeEach(() => {
  layout = installLayoutMock({ viewportWidth: 1280 })
})
afterEach(() => layout.restore())

const item = {
  id: 1, title: "Clip", filename: "f.mp4", path: "m/f.mp4", mediaType: "video", status: "completed",
  originalUrl: "https://x/y", thumbnail: "t.jpg", blurred: false, tags: [], activeDownloadId: null,
}

function serve({ view = "grid", privacy = false }: { view?: string; privacy?: boolean } = {}) {
  return mockFetch((url) => {
    if (url.endsWith("/settings")) return { status: 200, body: { libraryView: view, privacyEnabled: privacy } }
    if (url.endsWith("/collections")) return { status: 200, body: privacy ? [{ id: 1, name: "P", parentId: null, effectiveIsPrivate: true, totalItemCount: 1, itemCount: 1, ghostItemCount: 0 }] : [] }
    if (url.includes("/library?") || url.endsWith("/library")) return { status: 200, body: { items: [item], total: 1 } }
    return { status: 200, body: [] }
  })
}

function RevealState() {
  return <span data-testid="reveal">{useRevealAll().revealAll ? "on" : "off"}</span>
}
function Elsewhere() {
  const navigate = useNavigate()
  return <button onClick={() => navigate("/elsewhere")}>go elsewhere</button>
}

const page = (extra?: React.ReactNode) =>
  renderWithProviders(
    <RevealAllProvider>
      <FloatingActionDock>
        <LibraryPage />
        <RevealState />
        {extra}
      </FloatingActionDock>
    </RevealAllProvider>,
    "/library",
  )

const sizeButton = () => screen.queryByRole("button", { name: "Card size" })
const openPanel = async () => {
  await userEvent.click(await screen.findByRole("button", { name: "Card size" }))
  return screen.findByRole("slider", { name: "Card size" })
}
const grid = () => screen.getByTestId("library-scroll").firstElementChild as HTMLElement
const reset = () => screen.getByRole("button", { name: "Reset card size" })
const dock = () => document.querySelector<HTMLElement>('[data-slot="floating-action-dock"]')!

describe("the Library's card size steps", () => {
  it("has today's layout as the default", () => {
    expect(LIBRARY_PRESETS[0]).toBe(COLUMN_PRESETS.library)
    expect(LIBRARY_PRESETS[0].className).toBe("grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4")
  })

  it.each([
    [320, [2, 2, 2, 1, 1]],
    [390, [3, 3, 2, 1, 1]],
    [800, [4, 4, 3, 2, 1]],
    [1024, [5, 5, 4, 3, 2]],
    [1280, [6, 5, 4, 3, 2]],
    [1536, [7, 6, 4, 3, 2]],
    [1920, [8, 6, 4, 3, 2]],
    [2560, [10, 7, 4, 3, 2]],
  ])("at %ipx, smallest to largest cards: %j columns", (width, columns) => {
    expect(CARD_SIZES.map((size) => columnsAtWidth(LIBRARY_PRESETS[size], width))).toEqual(columns)
  })

  // The classes Tailwind gets must say the same as the tables the windowed grid counts with.
  it.each(CARD_SIZES)("step %i: class string and breakpoint table agree", (size) => {
    const named: Record<string, number> = { sm: 640, lg: 1024, xl: 1280, "2xl": 1536 }
    const steps = LIBRARY_PRESETS[size].className.split(" ").flatMap((token) => {
      const m = /^(?:(sm|lg|xl|2xl|min-\[([\d.]+)rem\]):)?grid-cols-(\d+)$/.exec(token)
      return m ? [{ minWidth: m[2] ? Number(m[2]) * 16 : (named[m[1] ?? ""] ?? 0), columns: Number(m[3]) }] : []
    })
    expect(steps).toEqual(LIBRARY_PRESETS[size].breakpoints)
  })
})

describe.each(["grid", "folders"])("card size in the %s view", (view) => {
  it("changes the grid at each stop, saves it, and reset returns to the default", async () => {
    serve({ view })
    page()
    const slider = await openPanel()
    await screen.findByText("Clip")
    expect(grid().className).toContain(LIBRARY_PRESETS[0].className)
    expect(reset()).toBeDisabled()
    expect(slider).toHaveAttribute("aria-valuetext", "4 columns")

    slider.focus()
    // Left is smaller cards.
    for (const [key, size, columns] of [
      ["{Home}", -2, 6],
      ["{ArrowRight}", -1, 5],
      ["{ArrowRight}", 0, 4],
      ["{ArrowRight}", 1, 3],
      ["{ArrowRight}", 2, 2],
    ] as const) {
      await userEvent.keyboard(key)
      expect(grid().className).toContain(LIBRARY_PRESETS[size].className)
      expect(localStorage.getItem(CARD_SIZE_KEY)).toBe(String(size))
      expect(slider).toHaveAttribute("aria-valuetext", `${columns} columns`)
      if (size === 0) expect(reset()).toBeDisabled()
      else expect(reset()).toBeEnabled()
    }

    await userEvent.click(reset())
    expect(grid().className).toContain(LIBRARY_PRESETS[0].className)
    expect(reset()).toBeDisabled()
    expect(slider).toHaveFocus()
  })

  it("starts at the saved size", async () => {
    localStorage.setItem(CARD_SIZE_KEY, "-2")
    serve({ view })
    page()
    await screen.findByText("Clip")
    expect(grid().className).toContain(LIBRARY_PRESETS[-2].className)
  })

  it.each(["", "3", "big", "1.5", "NaN"])("falls back to the default for the stored value %j", async (stored) => {
    localStorage.setItem(CARD_SIZE_KEY, stored)
    serve({ view })
    page()
    await screen.findByText("Clip")
    expect(grid().className).toContain(LIBRARY_PRESETS[0].className)
  })
})

describe("the slider's stops", () => {
  it("offers only the stops that differ at this width, and follows the width", async () => {
    layout.setViewportWidth(390)
    serve()
    page()
    const slider = await openPanel()
    expect(slider).toHaveAttribute("aria-valuemax", "2")
    slider.focus()
    await userEvent.keyboard("{Home}")
    // Steps -2 and -1 are both 3 columns here: the one nearer the default is saved.
    expect(localStorage.getItem(CARD_SIZE_KEY)).toBe("-1")
    await userEvent.keyboard("{End}")
    expect(localStorage.getItem(CARD_SIZE_KEY)).toBe("1")
    act(() => layout.setViewportWidth(1280))
    expect(slider).toHaveAttribute("aria-valuemax", "4")
    expect(slider).toHaveAttribute("aria-valuetext", "3 columns")
  })
})

describe("where the button appears", () => {
  it.each(["list", "showcase"])("is not in the %s view", async (view) => {
    serve({ view, privacy: true })
    page()
    // The privacy button shows the queries are done.
    await screen.findByRole("button", { name: "Reveal all private items" })
    await settleQueries()
    expect(sizeButton()).toBeNull()
  })

  it("goes with the Library page, closing its panel", async () => {
    serve()
    const { Routes, Route } = await import("react-router-dom")
    renderWithProviders(
      <FloatingActionDock>
        <Elsewhere />
        <Routes>
          <Route path="/library" element={<LibraryPage />} />
          <Route path="*" element={null} />
        </Routes>
      </FloatingActionDock>,
      "/library",
    )
    await openPanel()
    await userEvent.click(screen.getByText("go elsewhere"))
    expect(sizeButton()).toBeNull()
    expect(screen.queryByRole("slider")).toBeNull()
  })
})

describe("the panel", () => {
  it("closes on Escape and returns focus to its button", async () => {
    serve()
    page()
    await openPanel()
    await userEvent.keyboard("{Escape}")
    await waitFor(() => expect(screen.queryByRole("slider")).toBeNull())
    await waitFor(() => expect(sizeButton()).toHaveFocus())
  })

  it("closes on an outside click", async () => {
    serve()
    page()
    await openPanel()
    await userEvent.click(document.body)
    await waitFor(() => expect(screen.queryByRole("slider")).toBeNull())
    await waitFor(() => expect(sizeButton()).toHaveFocus())
  })

  it("closes on a page change for any dock that outlives the page", async () => {
    renderWithProviders(
      <FloatingActionDock>
        <FloatingAction icon={Star} label="Extra" panel={<p>panel body</p>} />
        <Elsewhere />
      </FloatingActionDock>,
    )
    await userEvent.click(screen.getByRole("button", { name: "Extra" }))
    expect(screen.getByText("panel body")).toBeInTheDocument()
    // Not a pointer click, which would close it as an outside click.
    act(() => screen.getByText("go elsewhere").click())
    await waitFor(() => expect(screen.queryByText("panel body")).toBeNull())
  })
})

describe("the dock pill", () => {
  it("is not a pill with the privacy button alone", async () => {
    serve({ view: "showcase", privacy: true })
    page()
    const privacy = await screen.findByRole("button", { name: "Reveal all private items" })
    expect(dock()).not.toHaveAttribute("data-pill")
    expect(privacy).toHaveAttribute("data-variant", "outline")
    expect(privacy.className).toContain("shadow-md")
  })

  it("stacks card size above privacy, which still toggles in one click, panel open or not", async () => {
    serve({ privacy: true })
    page()
    const privacy = await screen.findByRole("button", { name: "Reveal all private items" })
    const size = await screen.findByRole("button", { name: "Card size" })
    await waitFor(() => expect(dock()).toHaveAttribute("data-pill"))
    expect(Number(privacy.parentElement!.style.order)).toBeLessThan(Number(size.parentElement!.style.order))
    // One divider: under card size, none under the bottom button.
    expect(size.parentElement!.className).toContain("after:h-px")
    expect(privacy.parentElement!.className).not.toContain("after:h-px")

    await userEvent.click(privacy)
    expect(screen.getByTestId("reveal")).toHaveTextContent("on")
    await openPanel()
    await userEvent.click(screen.getByRole("button", { name: "Hide all private items" }))
    expect(screen.getByTestId("reveal")).toHaveTextContent("off")
    await waitFor(() => expect(screen.queryByRole("slider")).toBeNull())
    expect(screen.getByRole("button", { name: "Reveal all private items" })).toHaveFocus()
  })

  it("takes a further button into the same stack", async () => {
    serve({ privacy: true })
    page(<FloatingAction icon={Star} label="Third" order={2} onClick={() => {}} />)
    await screen.findByRole("button", { name: "Card size" })
    await screen.findByRole("button", { name: "Reveal all private items" })
    expect(within(dock()).getAllByRole("button")).toHaveLength(3)
    expect(screen.getByRole("button", { name: "Third" }).parentElement!.className).toContain("after:h-px")
  })
})
