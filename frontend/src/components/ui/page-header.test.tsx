import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it } from "vitest"
import { NAV_PAGES } from "@/components/sidebar/navItems"
import { PageHeader } from "@/components/ui/page-header"

const h1 = () => screen.getByRole("heading", { level: 1 })
const titleIcon = () => h1().previousElementSibling

// Every source file, to find the titles the pages actually pass.
const sources = import.meta.glob<string>(["/src/**/*.tsx", "!/src/**/*.test.tsx"], { query: "?raw", import: "default", eager: true })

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

describe("PageHeader icon", () => {
  it.each(NAV_PAGES)("shows the sidebar's icon for $label, hidden from screen readers", ({ label, icon: Icon }) => {
    const expected = render(<Icon />).container.querySelector("svg")!.innerHTML
    const { container, unmount } = render(<PageHeader title={label} />)
    const svg = container.querySelector("svg")!
    expect(svg).toBe(titleIcon())
    expect(svg.innerHTML).toBe(expected)
    expect(svg).toHaveAttribute("aria-hidden", "true")
    expect(svg).toHaveClass("size-4.5", "text-ring")
    expect(h1()).toHaveAccessibleName(label)
    unmount()
  })

  // The icon is found by title, so a page (or a route's FeatureRoute name) whose title drifts from its sidebar
  // label would silently lose it.
  it("every title a page passes is a sidebar label", () => {
    const titles = Object.values(sources).flatMap((code) =>
      [...code.matchAll(/<PageHeader\s+title="([^"]+)"/g), ...code.matchAll(/<FeatureRoute\b[^>]*\bname="([^"]+)"/g)].map((m) => m[1]),
    )
    expect(new Set(titles)).toEqual(new Set(NAV_PAGES.map((page) => page.label)))
  })
})
