import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it } from "vitest"
import { PageHeader } from "@/components/ui/page-header"

const h1 = () => screen.getByRole("heading", { level: 1 })

describe("PageHeader", () => {
  it("renders one h1 named exactly the title, in a shrink-0 root, with no info icon by default", () => {
    const { container } = render(<PageHeader title="Downloads" />)
    expect(screen.getAllByRole("heading")).toHaveLength(1)
    expect(h1()).toHaveAccessibleName("Downloads")
    expect(h1()).toHaveTextContent(/^Downloads$/)
    expect(h1()).toHaveClass("text-lg/6", "font-semibold")
    expect(container.firstElementChild).toHaveClass("shrink-0")
    expect(h1().parentElement).toHaveClass("flex", "items-center", "gap-2")
    expect(screen.queryByRole("button")).toBeNull()
  })

  it("puts a hidden, unselectable accent bar before the title, outside the h1", () => {
    const { container } = render(<PageHeader title="Downloads" />)
    const bar = container.querySelector("[data-slot=page-header-bar]") as HTMLElement
    expect(bar).toHaveAttribute("aria-hidden", "true")
    expect(bar).toHaveClass("bg-primary", "select-none", "h-4.5", "w-[3px]", "rounded-[2px]", "shrink-0")
    expect(bar).toBeEmptyDOMElement()
    expect(bar.nextElementSibling).toBe(h1())
    expect(h1()).toHaveAccessibleName("Downloads")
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
    expect(row.firstElementChild).toHaveAttribute("data-slot", "page-header-bar")
    expect(h1()).toHaveAccessibleName("AI Enhancement")
  })
})
