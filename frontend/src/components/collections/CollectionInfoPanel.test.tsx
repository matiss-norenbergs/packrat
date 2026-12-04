import { fireEvent, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useState } from "react"
import { describe, expect, it } from "vitest"
import { CollectionInfoPanel } from "@/components/collections/CollectionInfoPanel"
import { RevealAllProvider, useRevealAll } from "@/components/library/RevealAllContext"
import { TooltipProvider } from "@/components/ui/tooltip"
import { mockFetch, renderWithProviders } from "@/test/mockApi"
import { flushTasks } from "@/test/settle"
import type { Collection } from "@/types/api"


function col(over: Partial<Collection>): Collection {
  return {
    id: 1,
    name: "C",
    parentId: null,
    rootPath: "/r",
    path: "C",
    defaultQuality: "best",
    defaultDownloadType: "video",
    filenameTemplate: "",
    isPrivate: false,
    effectiveIsPrivate: false,
    seasonNumber: null,
    year: null,
    sequenceMin: null,
    sequenceMax: null,
    artistId: null,
    coverImagePath: "c.jpg",
    coverImageSmallPath: null,
    coverImageMediumPath: null,
    browseAsShow: false,
    itemCount: 1,
    totalItemCount: 1,
    ghostItemCount: 0,
    totalGhostItemCount: 0,
    sequenceGaps: null,
    latestItemThumbnailPath: null,
    jellyfinLibraryId: null,
    createdAt: "",
    updatedAt: "",
    ...over,
  } as Collection
}

const GRAND = col({ id: 1, name: "Movies", isPrivate: true, effectiveIsPrivate: true })
const PARENT = col({ id: 2, name: "Action", parentId: 1, effectiveIsPrivate: true })
const CHILD = col({ id: 3, name: "Heat", parentId: 2, effectiveIsPrivate: true })
const PLAIN = col({ id: 4, name: "Plain" })
const ALL = [GRAND, PARENT, CHILD, PLAIN]

function serve(privacy = true) {
  mockFetch((url) => {
    if (url.endsWith("/settings")) return { status: 200, body: { privacyEnabled: privacy } }
    if (url.endsWith("/collections")) return { status: 200, body: ALL }
    if (url.endsWith("/artists")) return { status: 200, body: [] }
    return { status: 404 }
  })
}

function Harness({ initial }: { initial: Collection }) {
  const [current, setCurrent] = useState(initial)
  const { toggleRevealAll } = useRevealAll()
  return (
    <>
      {ALL.map((c) => (
        <button key={c.id} onClick={() => setCurrent(c)}>
          select {c.name}
        </button>
      ))}
      <button onClick={toggleRevealAll}>toggle all</button>
      <CollectionInfoPanel collection={current} selectedCount={1} />
    </>
  )
}

function renderPanel(initial: Collection, privacy = true) {
  serve(privacy)
  return renderWithProviders(
    <TooltipProvider>
      <RevealAllProvider>
        <Harness initial={initial} />
      </RevealAllProvider>
    </TooltipProvider>,
  )
}

const cover = () => document.querySelector("img") as HTMLImageElement
const blurred = () => cover().className.includes("blur-")
const privateRow = () => screen.getByText("Private").parentElement as HTMLElement

describe("CollectionInfoPanel privacy", () => {
  it("blurs own-private and inherited-private covers, not plain ones", async () => {
    const user = userEvent.setup()
    renderPanel(GRAND)
    await waitFor(() => expect(blurred()).toBe(true))
    await user.click(screen.getByText("select Heat"))
    expect(blurred()).toBe(true)
    await user.click(screen.getByText("select Plain"))
    expect(blurred()).toBe(false)
  })

  it("does not blur with the master switch off and shows No", async () => {
    renderPanel(CHILD, false)
    await waitFor(() => expect(privateRow()).toHaveTextContent("No"))
    expect(blurred()).toBe(false)
  })

  it("a click reveal lasts only while that collection stays selected", async () => {
    const user = userEvent.setup()
    renderPanel(GRAND)
    await waitFor(() => expect(blurred()).toBe(true))
    await user.click(cover())
    expect(blurred()).toBe(false)
    await user.click(screen.getByText("select Heat"))
    expect(blurred()).toBe(true)
    await user.click(cover())
    expect(blurred()).toBe(false)
    await user.click(screen.getByText("select Movies"))
    expect(blurred()).toBe(true)
    await user.click(cover())
    expect(blurred()).toBe(false)
    await user.click(cover())
    expect(blurred()).toBe(true)
  })

  it("a click reveal is dropped when the panel closes and reopens", async () => {
    const user = userEvent.setup()
    serve()
    function Toggle() {
      const [open, setOpen] = useState(true)
      return (
        <>
          <button onClick={() => setOpen((o) => !o)}>toggle panel</button>
          {open && <CollectionInfoPanel collection={GRAND} selectedCount={1} />}
        </>
      )
    }
    renderWithProviders(
      <TooltipProvider>
        <RevealAllProvider>
          <Toggle />
        </RevealAllProvider>
      </TooltipProvider>,
    )
    await waitFor(() => expect(blurred()).toBe(true))
    await user.click(cover())
    expect(blurred()).toBe(false)
    await user.click(screen.getByText("toggle panel"))
    await user.click(screen.getByText("toggle panel"))
    await waitFor(() => expect(blurred()).toBe(true))
  })

  it("reveal-all keeps each selected cover revealed across selection changes", async () => {
    const user = userEvent.setup()
    renderPanel(GRAND)
    await waitFor(() => expect(blurred()).toBe(true))
    await user.click(screen.getByText("toggle all"))
    for (const name of ["Heat", "Action", "Movies"]) {
      await user.click(screen.getByText(`select ${name}`))
      expect(blurred()).toBe(false)
    }
  })

  it("reveal-all reveals and turning it off re-blurs, including individual reveals", async () => {
    const user = userEvent.setup()
    renderPanel(GRAND)
    await waitFor(() => expect(blurred()).toBe(true))
    await user.click(cover())
    await user.click(screen.getByText("select Heat"))
    await user.click(screen.getByText("toggle all"))
    expect(blurred()).toBe(false)
    await user.click(screen.getByText("toggle all"))
    expect(blurred()).toBe(true)
    await user.click(screen.getByText("select Movies"))
    expect(blurred()).toBe(true)
  })

  it("Private row: Yes / Inherited (nearest private ancestor) / No", async () => {
    const user = userEvent.setup()
    renderPanel(GRAND)
    await waitFor(() => expect(privateRow()).toHaveTextContent("Yes"))
    await user.click(screen.getByText("select Heat"))
    const badge = await screen.findByText("Inherited")
    await user.hover(badge)
    expect((await screen.findAllByText("Inherited from Movies")).length).toBeGreaterThan(0)
    await user.unhover(badge)
    await user.click(screen.getByText("select Action"))
    expect(screen.getByText("Inherited")).toBeInTheDocument()
    await user.click(screen.getByText("select Plain"))
    expect(privateRow()).toHaveTextContent("No")
  })
})

describe("CollectionInfoPanel View image", () => {
  const TIERED = col({
    id: 5,
    name: "Tiered",
    coverImagePath: "covers/5-original.webp",
    coverImageMediumPath: "covers/5-medium.webp",
    coverImageSmallPath: "covers/5-small.webp",
  })
  const PRIVATE_TIERED = col({ ...TIERED, id: 6, name: "Secret", isPrivate: true, effectiveIsPrivate: true })
  const NO_COVER = col({ id: 7, name: "Bare", coverImagePath: null })

  function renderSwitcher(initial: Collection, list: Collection[], privacy = true) {
    serve(privacy)
    function Switcher() {
      const [current, setCurrent] = useState(initial)
      const { toggleRevealAll } = useRevealAll()
      return (
        <>
          {list.map((c) => (
            <button key={c.id} onClick={() => setCurrent(c)}>
              select {c.name}
            </button>
          ))}
          <button onClick={toggleRevealAll}>toggle all</button>
          <main>
            <CollectionInfoPanel collection={current} selectedCount={1} />
          </main>
        </>
      )
    }
    return renderWithProviders(
      <TooltipProvider>
        <RevealAllProvider>
          <Switcher />
        </RevealAllProvider>
      </TooltipProvider>,
    )
  }

  // The corner "View image" button (a private cover, once revealed); an unblurred cover is a "View image" button itself.
  const viewButton = () =>
    screen.queryAllByRole("button", { name: "View image" }).find((b) => b.tagName === "BUTTON") ?? null
  const coverButton = () => screen.queryAllByRole("button", { name: "View image" }).find((b) => b.tagName === "IMG") ?? null
  const viewer = () => screen.queryByRole("dialog", { name: "Collection cover" })

  it("has no button for a collection without a cover", async () => {
    renderSwitcher(NO_COVER, [NO_COVER])
    // Sentinel: the settings-dependent rows rendered, so privacy is known before asserting the absence.
    await waitFor(() => expect(privateRow()).toHaveTextContent("No"))
    expect(screen.getByText("Bare")).toBeInTheDocument()
    expect(viewButton()).toBeNull()
    expect(coverButton()).toBeNull()
  })

  it("a click on a non-private cover opens the viewer on the largest tier, with no button and a zoom-in cursor", async () => {
    const user = userEvent.setup()
    renderSwitcher(TIERED, [TIERED])
    await waitFor(() => expect(coverButton()).toBe(cover()))
    expect(viewButton()).toBeNull()
    expect(cover()).toHaveClass("cursor-zoom-in")
    await user.click(cover())
    const dialog = await screen.findByRole("dialog", { name: "Collection cover" })
    expect(dialog.querySelector("img")?.getAttribute("src")).toMatch(/covers\/5-original\.webp$/)
    expect(cover().getAttribute("src")).toMatch(/covers\/5-medium\.webp$/)
    // A single cover: no counter, no arrows.
    expect(screen.queryByRole("button", { name: "Next image" })).toBeNull()
  })

  it("privacy off: a private cover opens on click, Enter and Space, and never shows the button", async () => {
    const user = userEvent.setup()
    renderSwitcher(PRIVATE_TIERED, [PRIVATE_TIERED], false)
    await waitFor(() => expect(privateRow()).toHaveTextContent("No"))
    expect(blurred()).toBe(false)
    expect(coverButton()).toBe(cover())
    expect(viewButton()).toBeNull()

    await user.click(cover())
    let dialog = await screen.findByRole("dialog", { name: "Collection cover" })
    expect(dialog.querySelector("img")?.getAttribute("src")).toMatch(/covers\/5-original\.webp$/)
    await user.keyboard("{Escape}")
    await waitFor(() => expect(viewer()).toBeNull())

    cover().focus()
    await user.keyboard("{Enter}")
    await screen.findByRole("dialog", { name: "Collection cover" })
    await user.keyboard("{Escape}")
    await waitFor(() => expect(viewer()).toBeNull())
    // Focus went back to the cover that opened it, so Space works from there.
    await waitFor(() => expect(cover()).toHaveFocus())
    await user.keyboard(" ")
    dialog = await screen.findByRole("dialog", { name: "Collection cover" })
    expect(dialog).toBeInTheDocument()
  })

  it("a click on a blurred cover only reveals it (never opens the viewer)", async () => {
    const user = userEvent.setup()
    renderSwitcher(PRIVATE_TIERED, [PRIVATE_TIERED])
    await waitFor(() => expect(blurred()).toBe(true))
    expect(coverButton()).toBeNull()
    await user.click(cover())
    expect(blurred()).toBe(false) // sentinel: the click was handled, by the reveal
    expect(viewer()).toBeNull()
    expect(coverButton()).toBeNull() // a revealed private cover stays a hide toggle
  })

  it("hides the button while blurred, shows it after the reveal click, and the button does not toggle the reveal", async () => {
    const user = userEvent.setup()
    renderSwitcher(PRIVATE_TIERED, [PRIVATE_TIERED])
    await waitFor(() => expect(blurred()).toBe(true))
    expect(viewButton()).toBeNull()

    await user.click(cover())
    expect(blurred()).toBe(false)
    await user.click(viewButton()!)
    expect(await screen.findByRole("dialog", { name: "Collection cover" })).toBeInTheDocument()
    expect(blurred()).toBe(false)
    await user.keyboard("{Escape}")
    await waitFor(() => expect(viewer()).toBeNull())
    expect(blurred()).toBe(false)

    // The image's own click still hides it again, and the button goes with it.
    await user.click(cover())
    expect(blurred()).toBe(true)
    expect(viewButton()).toBeNull()
  })

  it("closes when the cover is blurred again or another collection is selected", async () => {
    const user = userEvent.setup()
    renderSwitcher(PRIVATE_TIERED, [PRIVATE_TIERED, TIERED])
    await waitFor(() => expect(blurred()).toBe(true))
    await user.click(screen.getByText("toggle all"))
    await user.click(viewButton()!)
    await screen.findByRole("dialog", { name: "Collection cover" })
    // The modal viewer makes the page inert to the pointer; these stand in for a privacy change / selection change
    // arriving while it is open (reveal-all off from the dock, the tree's selection moving).
    fireEvent.click(screen.getByText("toggle all"))
    await waitFor(() => expect(viewer()).toBeNull())
    expect(blurred()).toBe(true)

    await user.click(cover())
    await user.click(viewButton()!)
    await screen.findByRole("dialog", { name: "Collection cover" })
    fireEvent.click(screen.getByText("select Tiered"))
    await waitFor(() => expect(viewer()).toBeNull())
    // Opened on the public one, switched away and back: it does not pop open again.
    await user.click(cover())
    await screen.findByRole("dialog", { name: "Collection cover" })
    fireEvent.click(screen.getByText("select Secret"))
    await waitFor(() => expect(viewer()).toBeNull())
    await user.click(screen.getByText("select Tiered"))
    await waitFor(() => expect(coverButton()).toBe(cover()))
    await flushTasks()
    expect(viewer()).toBeNull()
  })
})
