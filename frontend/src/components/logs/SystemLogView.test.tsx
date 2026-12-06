import { fireEvent, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { SystemLogView } from "@/components/logs/SystemLogView"
import { TooltipProvider } from "@/components/ui/tooltip"
import { mockFetch, renderWithProviders } from "@/test/mockApi"
import type { SystemEvent } from "@/types/api"

const event = (id: number, message: string): SystemEvent => ({
  id,
  createdAt: "2026-11-01T10:00:00Z",
  level: "info",
  category: "backup",
  message,
  details: { n: id },
})
const EVENTS = [event(1, "Server started"), event(2, "Backup finished"), event(3, "Migration applied")]

beforeEach(() => {
  window.HTMLElement.prototype.scrollIntoView = vi.fn()
  window.HTMLElement.prototype.hasPointerCapture = vi.fn()
  window.HTMLElement.prototype.releasePointerCapture = vi.fn()
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }))
  mockFetch((url) => {
    if (url.includes("/system-events/facets")) return { status: 200, body: { levels: [], categories: [] } }
    if (url.includes("/system-events")) return { status: 200, body: { items: EVENTS, total: EVENTS.length } }
    return { status: 200, body: {} }
  })
})

const renderLog = () =>
  renderWithProviders(
    <TooltipProvider>
      <SystemLogView />
    </TooltipProvider>,
    "/logs?view=system",
  )
const rowCheckbox = (message: string) => screen.findByRole("checkbox", { name: new RegExp(`^Select event \\d+: ${message}$`) })

describe("System log: View details button", () => {
  it("is disabled with no row selected and sits left of Delete with the other toolbar actions", async () => {
    renderLog()
    await rowCheckbox("Server started")
    const view = screen.getByRole("button", { name: "View details" })
    expect(view).toBeDisabled()
    const delet = screen.getByRole("button", { name: "Delete" })
    expect(view.compareDocumentPosition(delet) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it("shows the one selected row in the details panel and moves focus into it", async () => {
    const user = userEvent.setup()
    renderLog()
    const panel = screen.getByRole("region", { name: "Event details" })
    expect(within(panel).getByText("Select an event to see its details.")).toBeInTheDocument()
    await user.click(await rowCheckbox("Backup finished"))
    // Selecting a row alone shows it, with no click on View details.
    expect(await within(panel).findByRole("heading", { name: "Backup finished" })).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "View details" }))
    await waitFor(() => expect(panel).toHaveFocus())
  })

  it("is disabled again when several rows are selected", async () => {
    const user = userEvent.setup()
    renderLog()
    await user.click(await rowCheckbox("Server started"))
    await user.click(await rowCheckbox("Backup finished"))
    expect(screen.getByRole("button", { name: "View details" })).toBeDisabled()
    await user.click(await rowCheckbox("Backup finished"))
    expect(screen.getByRole("button", { name: "View details" })).toBeEnabled()
  })

  it("hints at a single selection when several rows are selected", async () => {
    const user = userEvent.setup()
    renderLog()
    await user.click(await rowCheckbox("Server started"))
    await user.click(await rowCheckbox("Backup finished"))
    const panel = screen.getByRole("region", { name: "Event details" })
    expect(within(panel).getByText("Select a single event to see its details.")).toBeInTheDocument()
    expect(within(panel).queryByRole("heading", { name: "Server started" })).not.toBeInTheDocument()
  })

  it("selects the row and expands a collapsed panel on a double click", async () => {
    localStorage.setItem("packrat:system-log-panel-open", "false")
    renderLog()
    await rowCheckbox("Migration applied")
    expect(screen.getByRole("button", { name: "Expand event details panel" })).toBeInTheDocument()
    fireEvent.doubleClick(screen.getByText("Migration applied"))
    expect(await screen.findByRole("button", { name: "Collapse event details panel" })).toBeInTheDocument()
    expect(await screen.findByRole("heading", { name: "Migration applied" })).toBeInTheDocument()
    expect(localStorage.getItem("packrat:system-log-panel-open")).toBe("true")
    // A second double click on the same row is a harmless no-op.
    fireEvent.doubleClick(screen.getByRole("cell", { name: "Migration applied" }))
    expect(screen.getByRole("heading", { name: "Migration applied" })).toBeInTheDocument()
  })

  it("still offers View details in the row's context menu, which shows the event in the panel", async () => {
    renderLog()
    await rowCheckbox("Server started")
    fireEvent.contextMenu(screen.getByText("Server started"))
    fireEvent.click(await screen.findByRole("menuitem", { name: "View details" }))
    expect(await screen.findByRole("heading", { name: "Server started" })).toBeInTheDocument()
  })

  it("remembers the panel's open state under its own key", async () => {
    const user = userEvent.setup()
    renderLog()
    await rowCheckbox("Server started")
    await user.click(screen.getByRole("button", { name: "Collapse event details panel" }))
    expect(localStorage.getItem("packrat:system-log-panel-open")).toBe("false")
    expect(screen.queryByRole("separator", { name: "Resize event details panel" })).not.toBeInTheDocument()
  })
})

describe("System log: the panel's default open state", () => {
  const stubWidth = (wide: boolean) =>
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q === "(min-width: 48rem)" ? wide : false, addEventListener: () => {}, removeEventListener: () => {} }))

  it("starts open from md up and collapsed below it when nothing is stored", async () => {
    stubWidth(true)
    const wide = renderLog()
    await rowCheckbox("Server started")
    expect(screen.getByRole("button", { name: "Collapse event details panel" })).toBeInTheDocument()
    wide.unmount()
    localStorage.clear() // the first mount remembered its default

    stubWidth(false)
    renderLog()
    await rowCheckbox("Server started")
    expect(screen.getByRole("button", { name: "Expand event details panel" })).toBeInTheDocument()
  })

  it("lets a stored choice win at both sizes", async () => {
    stubWidth(false)
    localStorage.setItem("packrat:system-log-panel-open", "true")
    const narrow = renderLog()
    await rowCheckbox("Server started")
    expect(screen.getByRole("button", { name: "Collapse event details panel" })).toBeInTheDocument()
    narrow.unmount()

    stubWidth(true)
    localStorage.setItem("packrat:system-log-panel-open", "false")
    renderLog()
    await rowCheckbox("Server started")
    expect(screen.getByRole("button", { name: "Expand event details panel" })).toBeInTheDocument()
  })

  it("opens the collapsed panel from View details on a narrow screen", async () => {
    stubWidth(false)
    const user = userEvent.setup()
    renderLog()
    await user.click(await rowCheckbox("Backup finished"))
    await user.click(screen.getByRole("button", { name: "View details" }))
    expect(await screen.findByRole("button", { name: "Collapse event details panel" })).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole("region", { name: "Event details" })).toHaveFocus())
  })
})
