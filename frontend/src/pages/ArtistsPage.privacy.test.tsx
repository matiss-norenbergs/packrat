import { useState } from "react"
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { FloatingActionDock } from "@/components/FloatingActionDock"
import { RevealAllProvider, useRevealAll } from "@/components/library/RevealAllContext"
import { TooltipProvider } from "@/components/ui/tooltip"
import { ArtistImagesPanel, ArtistsPage } from "@/pages/ArtistsPage"
import { mockFetch, renderWithProviders } from "@/test/mockApi"
import { settleQueries } from "@/test/settle"
import { hashText } from "@/lib/utils"
import type { Artist } from "@/types/api"

beforeEach(() => {
  // A desktop-wide viewport (from md up), where the details panel starts open.
  vi.stubGlobal("matchMedia", (q: string) => ({
    matches: q === "(min-width: 48rem)",
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
  }))
})

function artist(over: Partial<Artist>): Artist {
  return {
    id: 1,
    name: "A",
    selectedImagePath: "sel.jpg",
    birthday: null,
    isPrivate: false,
    createdAt: "",
    usageCount: 0,
    ...over,
  }
}

const PRIV = artist({ id: 1, name: "Priv", isPrivate: true, selectedImagePath: "p-sel.jpg" })
const PUB = artist({ id: 2, name: "Pub", selectedImagePath: "u-sel.jpg" })
const ARTISTS = [PRIV, PUB]

const GALLERY: Record<number, { id: number; artistId: number; relativePath: string; createdAt: string }[]> = {
  1: [1, 2, 3].map((n) => ({ id: n, artistId: 1, relativePath: `p-${n}.jpg`, createdAt: "" })),
  2: [4, 5].map((n) => ({ id: n, artistId: 2, relativePath: `u-${n}.jpg`, createdAt: "" })),
}

function serve(privacy = true, artists: Artist[] = ARTISTS) {
  mockFetch((url) => {
    if (url.endsWith("/settings")) return { status: 200, body: { privacyEnabled: privacy } }
    if (url.endsWith("/artists")) return { status: 200, body: artists }
    const m = url.match(/\/artists\/(\d+)\/images$/)
    if (m) return { status: 200, body: GALLERY[Number(m[1])] ?? [] }
    if (url.endsWith("/collections") || url.endsWith("/tags")) return { status: 200, body: [] }
    return { status: 404 }
  })
}

const imgs = () => Array.from(document.querySelectorAll("img")) as HTMLImageElement[]
const blurredFlags = () => imgs().map((i) => i.className.includes("blur-"))
const allBlurred = () => blurredFlags().length > 0 && blurredFlags().every(Boolean)
const noneBlurred = () => blurredFlags().length > 0 && blurredFlags().every((b) => !b)

function Harness({ panelInitiallyOpen = true }: { panelInitiallyOpen?: boolean }) {
  const [current, setCurrent] = useState<Artist | undefined>(PRIV)
  const [open, setOpen] = useState(panelInitiallyOpen)
  const { toggleRevealAll } = useRevealAll()
  return (
    <>
      {ARTISTS.map((a) => (
        <button key={a.id} onClick={() => setCurrent(a)}>
          select {a.name}
        </button>
      ))}
      <button onClick={() => setCurrent(undefined)}>select none</button>
      <button onClick={() => setOpen((o) => !o)}>toggle panel</button>
      <button onClick={toggleRevealAll}>toggle all</button>
      <ArtistImagesPanel artist={current} selectedCount={current ? 1 : 0} panelOpen={open} />
    </>
  )
}

function renderPanel(privacy = true) {
  serve(privacy)
  return renderWithProviders(
    <TooltipProvider>
      <RevealAllProvider>
        <Harness />
      </RevealAllProvider>
    </TooltipProvider>,
  )
}

describe("ArtistImagesPanel privacy", () => {
  it("blurs the selected image and every gallery thumbnail of a private artist", async () => {
    renderPanel()
    await waitFor(() => expect(imgs()).toHaveLength(1 + 3))
    expect(allBlurred()).toBe(true)
  })

  it("does not blur a public artist", async () => {
    const user = userEvent.setup()
    renderPanel()
    await waitFor(() => expect(allBlurred()).toBe(true))
    await user.click(screen.getByText("select Pub"))
    await waitFor(() => expect(imgs()).toHaveLength(1 + 2))
    expect(noneBlurred()).toBe(true)
  })

  it("does not blur with the master switch off", async () => {
    renderPanel(false)
    await waitFor(() => expect(imgs()).toHaveLength(1 + 3))
    expect(noneBlurred()).toBe(true)
  })

  it("a click on any image reveals and hides all of the artist's images together", async () => {
    const user = userEvent.setup()
    renderPanel()
    await waitFor(() => expect(imgs()).toHaveLength(4))
    await user.click(imgs()[2])
    expect(noneBlurred()).toBe(true)
    await user.click(imgs()[0])
    expect(allBlurred()).toBe(true)
  })

  it("a click reveal is dropped on selecting another artist, clearing, and closing the panel", async () => {
    const user = userEvent.setup()
    renderPanel()
    await waitFor(() => expect(imgs()).toHaveLength(4))
    await user.click(imgs()[0])
    expect(noneBlurred()).toBe(true)

    await user.click(screen.getByText("select Pub"))
    await user.click(screen.getByText("select Priv"))
    await waitFor(() => expect(imgs()).toHaveLength(4))
    expect(allBlurred()).toBe(true)

    await user.click(imgs()[0])
    await user.click(screen.getByText("select none"))
    await user.click(screen.getByText("select Priv"))
    await waitFor(() => expect(imgs()).toHaveLength(4))
    expect(allBlurred()).toBe(true)

    await user.click(imgs()[0])
    expect(noneBlurred()).toBe(true)
    await user.click(screen.getByText("toggle panel"))
    await user.click(screen.getByText("toggle panel"))
    await waitFor(() => expect(imgs()).toHaveLength(4))
    expect(allBlurred()).toBe(true)
  })

  it("reveal-all reveals, survives selection changes, and turning it off re-blurs click-revealed images too", async () => {
    const user = userEvent.setup()
    renderPanel()
    await waitFor(() => expect(imgs()).toHaveLength(4))
    await user.click(imgs()[0])
    await user.click(screen.getByText("toggle all"))
    expect(noneBlurred()).toBe(true)
    await user.click(screen.getByText("select Pub"))
    await user.click(screen.getByText("select Priv"))
    await waitFor(() => expect(imgs()).toHaveLength(4))
    expect(noneBlurred()).toBe(true)
    await user.click(screen.getByText("toggle all"))
    expect(allBlurred()).toBe(true)
  })
})

function renderPage(privacy: boolean, artists: Artist[] = ARTISTS) {
  serve(privacy, artists)
  return renderWithProviders(
    <TooltipProvider>
      <RevealAllProvider>
        <FloatingActionDock>
          <ArtistsPage />
        </FloatingActionDock>
      </RevealAllProvider>
    </TooltipProvider>,
  )
}

const fab = () => screen.queryByRole("button", { name: /private items/ })

describe("ArtistsPage privacy", () => {
  it("shows the Private column with a lock only for private artists, only with privacy on", async () => {
    const { unmount } = renderPage(true)
    await screen.findByText(hashText("Priv"))
    expect(screen.getByRole("columnheader", { name: "Private" })).toBeInTheDocument()
    const rows = screen.getAllByRole("row")
    const rowOf = (name: string) => rows.find((r) => within(r).queryByText(name)) as HTMLElement
    expect(within(rowOf(hashText("Priv"))).getByLabelText("Private")).toBeInTheDocument()
    expect(within(rowOf("Pub")).queryByLabelText("Private")).toBeNull()
    unmount()

    renderPage(false)
    await screen.findByText("Priv")
    await settleQueries()
    expect(screen.queryByRole("columnheader", { name: "Private" })).toBeNull()
    expect(screen.queryByLabelText("Private")).toBeNull()
  })

  it("floating button appears for a private artist alone and reveals the panel images", async () => {
    const user = userEvent.setup()
    renderPage(true)
    await user.click(await screen.findByText(hashText("Priv")))
    await waitFor(() => expect(imgs().length).toBeGreaterThan(1))
    expect(allBlurred()).toBe(true)
    await user.click(await screen.findByRole("button", { name: "Reveal all private items" }))
    expect(noneBlurred()).toBe(true)
    await user.click(screen.getByRole("button", { name: "Hide all private items" }))
    expect(allBlurred()).toBe(true)
  })

  it("hides the floating button with privacy off or when no artist is private", async () => {
    const { unmount } = renderPage(false)
    await screen.findByText("Priv")
    await settleQueries()
    expect(fab()).toBeNull()
    unmount()

    renderPage(true, [PUB])
    await screen.findByText("Pub")
    await settleQueries()
    expect(fab()).toBeNull()
  })
})

describe("ArtistImagesPanel View image", () => {
  // The corner "View image" buttons (private images, once revealed); an unblurred image is a "View image" button itself.
  const viewButtons = () => screen.queryAllByRole("button", { name: "View image" }).filter((b) => b.tagName === "BUTTON")
  const imageButtons = () => screen.queryAllByRole("button", { name: "View image" }).filter((b) => b.tagName === "IMG")
  const viewer = () => screen.queryByRole("dialog", { name: "Artist images" })
  const viewerImg = () => viewer()?.querySelector("img")?.getAttribute("src") ?? ""
  const counter = () => screen.queryByTestId("image-viewer-counter")?.textContent ?? null
  // Only the panel's images (the viewer's own <img> is in a portal under body, after the panel).
  const panelImgs = () => imgs().filter((i) => !i.closest("[data-testid=image-viewer]"))
  const panelBlurred = () => panelImgs().every((i) => i.className.includes("blur-"))
  const panelClear = () => panelImgs().every((i) => !i.className.includes("blur-"))

  it("hides every button while the private artist's images are blurred and shows one per image once revealed", async () => {
    const user = userEvent.setup()
    renderPanel()
    await waitFor(() => expect(imgs()).toHaveLength(4))
    expect(allBlurred()).toBe(true)
    expect(viewButtons()).toHaveLength(0)

    await user.click(imgs()[1]!)
    expect(noneBlurred()).toBe(true)
    expect(viewButtons()).toHaveLength(4)

    await user.click(imgs()[0]!)
    expect(allBlurred()).toBe(true)
    expect(viewButtons()).toHaveLength(0)
  })

  it("only the small Other images tiles get the compact button; the display image keeps the regular one", async () => {
    const user = userEvent.setup()
    renderPanel()
    await waitFor(() => expect(imgs()).toHaveLength(4))
    await user.click(imgs()[0]!)
    const [display, ...small] = viewButtons()
    expect(small).toHaveLength(3)
    expect(display).toHaveClass("right-2.5", "bottom-2.5", "size-6")
    expect(display).not.toHaveClass("right-1", "bottom-1", "size-5")
    for (const b of small) {
      expect(b).toHaveClass("right-1", "bottom-1", "size-5")
      // Touch keeps the regular size and inset, and the 44 px tap area.
      expect(b).toHaveClass("pointer-coarse:right-2.5", "pointer-coarse:bottom-2.5", "pointer-coarse:size-6", "pointer-coarse:after:-inset-2.5")
    }
  })

  it("opens over all of the artist's images at the one whose button was pressed, without toggling the reveal", async () => {
    const user = userEvent.setup()
    renderPanel()
    await waitFor(() => expect(imgs()).toHaveLength(4))
    await user.click(imgs()[0]!)
    // Buttons in panel order: display image, then p-1, p-2, p-3.
    await user.click(viewButtons()[2]!)
    await screen.findByRole("dialog", { name: "Artist images" })
    expect(counter()).toBe("3 / 4")
    expect(viewerImg()).toMatch(/p-2\.jpg$/)
    expect(panelClear()).toBe(true)

    await user.keyboard("{ArrowLeft}{ArrowLeft}")
    expect(counter()).toBe("1 / 4")
    expect(viewerImg()).toMatch(/p-sel\.jpg$/)
    await user.keyboard("{Escape}")
    await waitFor(() => expect(viewer()).toBeNull())
    expect(panelClear()).toBe(true)
  })

  it("a public artist with privacy on: no buttons, a click on an image opens the viewer at that image", async () => {
    const user = userEvent.setup()
    renderPanel()
    await user.click(screen.getByText("select Pub"))
    await waitFor(() => expect(imageButtons()).toHaveLength(3))
    expect(viewButtons()).toHaveLength(0)
    await user.click(imgs()[0]!)
    await screen.findByRole("dialog", { name: "Artist images" })
    expect(counter()).toBe("1 / 3")
    expect(viewerImg()).toMatch(/u-sel\.jpg$/)
    await user.keyboard("{Escape}")
    await waitFor(() => expect(viewer()).toBeNull())
    await user.click(imgs()[2]!)
    await screen.findByRole("dialog", { name: "Artist images" })
    expect(counter()).toBe("3 / 3")
    expect(viewerImg()).toMatch(/u-5\.jpg$/)
  })

  it("privacy off: a private artist's images open on click, Enter and Space, with no button and a zoom-in cursor", async () => {
    const user = userEvent.setup()
    renderPanel(false)
    await waitFor(() => expect(imageButtons()).toHaveLength(4))
    expect(viewButtons()).toHaveLength(0)
    expect(noneBlurred()).toBe(true)
    for (const img of imageButtons()) expect(img).toHaveClass("cursor-zoom-in")

    await user.click(imgs()[1]!)
    await screen.findByRole("dialog", { name: "Artist images" })
    expect(counter()).toBe("2 / 4")
    expect(viewerImg()).toMatch(/p-1\.jpg$/)
    await user.keyboard("{Escape}")
    await waitFor(() => expect(viewer()).toBeNull())

    imgs()[3]!.focus()
    await user.keyboard("{Enter}")
    await screen.findByRole("dialog", { name: "Artist images" })
    expect(counter()).toBe("4 / 4")
    await user.keyboard("{Escape}")
    await waitFor(() => expect(viewer()).toBeNull())

    imgs()[0]!.focus()
    await user.keyboard(" ")
    await screen.findByRole("dialog", { name: "Artist images" })
    expect(counter()).toBe("1 / 4")
    // The artist panel's viewer does not wrap (only the thumbnail gallery's loops): no Previous on the first image.
    expect(screen.getByRole("button", { name: "Next image" })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Previous image" })).toBeNull()
  })

  it("a click on a blurred private image only reveals it (never opens the viewer)", async () => {
    const user = userEvent.setup()
    renderPanel()
    await waitFor(() => expect(imgs()).toHaveLength(4))
    expect(imageButtons()).toHaveLength(0)
    await user.click(imgs()[2]!)
    expect(noneBlurred()).toBe(true) // sentinel: the click was handled, by the reveal
    expect(viewer()).toBeNull()
    expect(imageButtons()).toHaveLength(0) // revealed private images stay hide toggles
  })

  it("closes when the images blur again, the selection moves, or the panel closes", async () => {
    const user = userEvent.setup()
    renderPanel()
    await waitFor(() => expect(imgs()).toHaveLength(4))
    await user.click(screen.getByText("toggle all"))
    await user.click(viewButtons()[1]!)
    await screen.findByRole("dialog", { name: "Artist images" })
    // The modal viewer makes the page inert to the pointer: fireEvent stands in for changes arriving while it is open.
    fireEvent.click(screen.getByText("toggle all"))
    await waitFor(() => expect(viewer()).toBeNull())
    expect(panelBlurred()).toBe(true)

    await user.click(screen.getByText("select Pub"))
    await waitFor(() => expect(imageButtons()).toHaveLength(3))
    await user.click(imageButtons()[0]!)
    await screen.findByRole("dialog", { name: "Artist images" })
    fireEvent.click(screen.getByText("select Priv"))
    await waitFor(() => expect(viewer()).toBeNull())

    fireEvent.click(screen.getByText("select Pub"))
    await waitFor(() => expect(imageButtons()).toHaveLength(3))
    await user.click(imageButtons()[0]!)
    await screen.findByRole("dialog", { name: "Artist images" })
    fireEvent.click(screen.getByText("toggle panel"))
    await waitFor(() => expect(viewer()).toBeNull())
  })

  it("survives the artist's images shrinking while open (the index clamps)", async () => {
    const user = userEvent.setup()
    const { client } = renderPanel(false)
    await waitFor(() => expect(imageButtons()).toHaveLength(4))
    await user.click(imageButtons()[3]!)
    await screen.findByRole("dialog", { name: "Artist images" })
    expect(counter()).toBe("4 / 4")

    act(() => client.setQueryData(["artists", 1, "images"], GALLERY[1]!.slice(0, 1)))
    await waitFor(() => expect(counter()).toBe("2 / 2"))
    expect(viewerImg()).toMatch(/p-1\.jpg$/)

    // Only the display image left: a single image, no counter (closing on an empty list is the viewer's own test).
    act(() => client.setQueryData(["artists", 1, "images"], []))
    await waitFor(() => expect(viewerImg()).toMatch(/p-sel\.jpg$/))
    expect(counter()).toBeNull()
    expect(viewer()).not.toBeNull()
  })
})
