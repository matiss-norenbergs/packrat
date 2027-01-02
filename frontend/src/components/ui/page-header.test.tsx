import { act, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"
import { PageHeader } from "@/components/ui/page-header"
import { PAGE_TITLES_KEY, setShowPageTitles } from "@/hooks/usePageTitles"

const h1 = () => screen.getByRole("heading", { level: 1 })

describe("PageHeader", () => {
  it("renders one h1 named exactly the title, in a shrink-0 root, with no info icon by default", () => {
    const { container } = render(<PageHeader title="Downloads" />)
    expect(screen.getAllByRole("heading")).toHaveLength(1)
    expect(h1()).toHaveAccessibleName("Downloads")
    expect(h1()).toHaveTextContent(/^Downloads$/)
    expect(h1()).toHaveClass("text-lg", "font-semibold")
    expect(container.firstElementChild).toHaveClass("shrink-0")
    expect(h1().parentElement).toHaveClass("flex", "items-center", "gap-2")
    expect(screen.queryByRole("button")).toBeNull()
  })

  it('adds an 18 px info icon named "About <title>", a sibling of the h1 (never inside it)', async () => {
    render(<PageHeader title="History" info="Help for history." />)
    const icon = screen.getByRole("button", { name: "About History" })
    expect(h1()).not.toContainElement(icon)
    expect(icon.parentElement).toBe(h1().parentElement)
    expect(h1()).toHaveAccessibleName("History")
    expect(icon.querySelector("svg")).toHaveClass("h-4.5", "w-4.5")
    icon.focus()
    await userEvent.keyboard("{Enter}")
    const popover = await screen.findByRole("dialog", { name: "About History" })
    expect(popover).toHaveTextContent("Help for history.")
  })

  it("lets infoLabel override the icon's name", () => {
    render(<PageHeader title="Logs" info="System help." infoLabel="About System logs" />)
    expect(screen.getByRole("button", { name: "About System logs" })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "About Logs" })).toBeNull()
    expect(h1()).toHaveAccessibleName("Logs")
  })

  it("renders the badge next to the title, actions at the right edge and children under the title row", () => {
    render(
      <PageHeader title="AI Enhancement" badge={<span>Online</span>} actions={<button type="button">Settings</button>}>
        <p>Working on item 3</p>
      </PageHeader>,
    )
    const row = h1().parentElement as HTMLElement
    expect(row).toContainElement(screen.getByText("Online"))
    const actions = screen.getByRole("button", { name: "Settings" }).parentElement as HTMLElement
    expect(actions).toHaveClass("ml-auto")
    expect(row).toContainElement(actions)
    const child = screen.getByText("Working on item 3")
    expect(row).not.toContainElement(child)
    expect(row.parentElement).toContainElement(child)
    expect(h1()).toHaveAccessibleName("AI Enhancement")
  })
})

describe("PageHeader with page titles off", () => {
  const root = (container: HTMLElement) => container.firstElementChild as HTMLElement

  it("hides the title visually, keeping the heading and its name, and takes no space without slots", () => {
    setShowPageTitles(false)
    const { container } = render(<PageHeader title="Downloads" badge={undefined}>{false}</PageHeader>)
    expect(h1()).toHaveAccessibleName("Downloads")
    expect(h1()).toHaveClass("sr-only")
    expect(root(container)).toHaveClass("sr-only")
    expect(root(container).className).not.toMatch(/mb-3|-mt-/)
  })

  it("keeps the slots usable in a compact row aligned right", async () => {
    setShowPageTitles(false)
    const { container } = render(
      <PageHeader title="AI Enhancement" info="Help." badge={<span>Online</span>} actions={<button type="button">Go</button>}>
        <p>Working on item 3</p>
      </PageHeader>,
    )
    expect(root(container)).not.toHaveClass("sr-only")
    expect(h1()).toHaveClass("sr-only")
    expect(h1().parentElement).toHaveClass("justify-end")
    expect(screen.getByText("Online")).toBeVisible()
    expect(screen.getByRole("button", { name: "Go" })).toBeVisible()
    expect(screen.getByText("Working on item 3")).toBeVisible()
    screen.getByRole("button", { name: "About AI Enhancement" }).focus()
    await userEvent.keyboard("{Enter}")
    expect(await screen.findByRole("dialog", { name: "About AI Enhancement" })).toHaveTextContent("Help.")
  })

  it.each([
    ["info", { info: "Help." }],
    ["actions", { actions: <button type="button">Go</button> }],
    ["children", { children: <p>Active</p> }],
  ])("keeps the row for a header with only %s", (_, slots) => {
    setShowPageTitles(false)
    const { container } = render(<PageHeader title="History" {...slots} />)
    expect(root(container)).not.toHaveClass("sr-only")
  })

  it("shows titles by default, follows a change at once and keeps it for the next mount", () => {
    const first = render(<PageHeader title="Tags" />)
    expect(h1()).not.toHaveClass("sr-only")
    act(() => setShowPageTitles(false))
    expect(h1()).toHaveClass("sr-only")
    expect(localStorage.getItem(PAGE_TITLES_KEY)).toBe("false")
    first.unmount()
    render(<PageHeader title="Tags" />)
    expect(h1()).toHaveClass("sr-only")
  })

  it("shows titles when the stored value is unreadable", () => {
    localStorage.setItem(PAGE_TITLES_KEY, "nonsense")
    render(<PageHeader title="Tags" />)
    expect(h1()).not.toHaveClass("sr-only")
  })

  it("shows titles when localStorage is unavailable", () => {
    vi.spyOn(window, "localStorage", "get").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError")
    })
    try {
      render(<PageHeader title="Tags" />)
      expect(h1()).not.toHaveClass("sr-only")
    } finally {
      vi.restoreAllMocks()
    }
  })
})
