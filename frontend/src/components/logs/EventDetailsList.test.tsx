import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"
import { EventDetailsList } from "@/components/logs/EventDetailsList"
import { INLINE_VALUE_MAX_CHARS } from "@/components/ui/detail-list"
import { SystemEventPanel } from "@/components/logs/SystemEventPanel"
import { TooltipProvider } from "@/components/ui/tooltip"
import type { SystemEvent } from "@/types/api"

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

const terms = (c: HTMLElement) => [...c.querySelectorAll("dt")].map((t) => t.textContent)

describe("EventDetailsList layout", () => {
  const row = (label: string) => screen.getByText(label).closest("div") as HTMLElement
  const inline = (label: string) => row(label).className.includes("justify-between")

  it("puts short single-line values on the label's line, right-aligned", () => {
    render(<EventDetailsList details={{ name: "short", count: 3, ok: true, none: null, blank: "", exact: "x".repeat(INLINE_VALUE_MAX_CHARS) }} />)
    for (const label of ["Name", "Count", "Ok", "None", "Blank", "Exact"]) expect(inline(label)).toBe(true)
    expect(row("Name").querySelector("dd")!.className).toContain("text-right")
    expect(row("Name").querySelector("dd")!.className).not.toContain("truncate")
  })

  it("puts a string over the limit and a multi-line string below their label", () => {
    render(<EventDetailsList details={{ long: "x".repeat(INLINE_VALUE_MAX_CHARS + 1), multi: "a\nb" }} />)
    expect(inline("Long")).toBe(false)
    expect(inline("Multi")).toBe(false)
    expect(row("Multi").querySelector("dd")!.className).toContain("whitespace-pre-wrap")
    expect(row("Long").querySelector("dd")!.className).toContain("break-words")
  })

  it("puts nested objects and arrays below their label, with an empty one inline", () => {
    render(<EventDetailsList details={{ obj: { a: 1 }, list: [1, 2], items: [{ k: "v" }], none: [], nothing: {} }} />)
    expect(inline("Obj")).toBe(false)
    expect(inline("List")).toBe(false)
    expect(inline("Items")).toBe(false)
    expect(inline("None")).toBe(true)
    expect(inline("Nothing")).toBe(true)
    // Nested rows follow the same rule at every level.
    expect(inline("A")).toBe(true)
  })
})

describe("EventDetailsList", () => {
  it("labels keys in JSON order and renders primitives by type", () => {
    const { container } = render(
      <EventDetailsList details={{ schemaFrom: 3, curl_cffi_error: "boom", ok: true, off: false, nothing: null, blank: "" }} />,
    )
    expect(terms(container)).toEqual(["Schema from", "Curl cffi error", "Ok", "Off", "Nothing", "Blank"])
    const value = (label: string) => screen.getByText(label).closest("div")!.querySelector("dd")!
    expect(value("Schema from").textContent).toBe("3")
    expect(value("Curl cffi error").textContent).toBe("boom")
    expect(value("Ok").textContent).toBe("Yes")
    expect(value("Off").textContent).toBe("No")
    expect(value("Nothing").textContent).toBe("empty")
    expect(value("Blank").textContent).toBe("empty")
  })

  it("renders a nested object as an indented sub-list", () => {
    const { container } = render(<EventDetailsList details={{ outer: { innerKey: 1 } }} />)
    const outer = container.querySelector("dd")!
    expect(within(outer).getByText("Inner key")).toBeInTheDocument()
    expect(outer.querySelector("dl")).not.toBeNull()
  })

  it("renders an array of primitives as a list and an array of objects as numbered items", () => {
    render(<EventDetailsList details={{ tags: ["a", "b"], adjustments: [{ key: "x", action: "clamped" }, { key: "y", action: "dropped" }] }} />)
    expect(screen.getAllByRole("listitem").map((l) => l.textContent).slice(0, 2)).toEqual(["a", "b"])
    expect(screen.getByText("Item 1")).toBeInTheDocument()
    expect(screen.getByText("Item 2")).toBeInTheDocument()
    expect(screen.getByText("clamped")).toBeInTheDocument()
    expect(screen.getByText("dropped")).toBeInTheDocument()
  })

  it("shows anything deeper than four levels as compact JSON", () => {
    const { container } = render(<EventDetailsList details={{ a: { b: { c: { d: { e: 1 } } } } }} />)
    expect(terms(container)).toEqual(["A", "B", "C", "D"])
    expect(container.querySelector("code")!.textContent).toBe('{"e":1}')
  })

  it("keeps long text and markup as plain text", () => {
    const long = "x".repeat(2000)
    const { container } = render(<EventDetailsList details={{ error: long, html: "<b>hi</b>" }} />)
    expect(screen.getByText(long)).toBeInTheDocument()
    expect(container.querySelector("dd")!.className).toContain("break-words")
    expect(screen.getByText("<b>hi</b>")).toBeInTheDocument()
    expect(container.querySelector("b")).toBeNull()
  })

  it.each([[null], [undefined], [{}]])("says there are no details for %j", (details) => {
    render(<EventDetailsList details={details} />)
    expect(screen.getByText("This event has no details.")).toBeInTheDocument()
  })
})

const EVENT: SystemEvent = {
  id: 7,
  createdAt: "2026-11-01T10:00:00Z",
  level: "warning",
  category: "restore",
  message: "Settings restore adjusted 1 values",
  details: { total: 1, adjustments: [{ key: "maxJobs", action: "clamped" }] },
}

describe("SystemEventPanel", () => {
  const renderPanel = (event: SystemEvent | null, selectedCount = event ? 1 : 0) =>
    render(
      <TooltipProvider>
        <SystemEventPanel event={event} selectedCount={selectedCount} />
      </TooltipProvider>,
    )

  it("shows the hints for none and several selected", () => {
    const { rerender } = renderPanel(null, 0)
    expect(screen.getByText("Select an event to see its details.")).toBeInTheDocument()
    rerender(
      <TooltipProvider>
        <SystemEventPanel event={null} selectedCount={3} />
      </TooltipProvider>,
    )
    expect(screen.getByText("Select a single event to see its details.")).toBeInTheDocument()
  })

  it("swaps the list for the exact raw JSON, and copy always copies the raw JSON", async () => {
    const user = userEvent.setup()
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.spyOn(navigator.clipboard, "writeText").mockImplementation(writeText)
    const raw = JSON.stringify(EVENT.details, null, 2)
    const { container } = renderPanel(EVENT)

    expect(screen.getByRole("heading", { name: EVENT.message })).toBeInTheDocument()
    expect(screen.getByText("Adjustments")).toBeInTheDocument()
    expect(container.querySelector("pre")).toBeNull()

    await user.click(screen.getByRole("button", { name: "Copy details" }))
    expect(writeText).toHaveBeenLastCalledWith(raw)

    const toggle = screen.getByRole("button", { name: "Raw JSON" })
    expect(toggle).toHaveAttribute("aria-pressed", "false")
    await user.click(toggle)
    expect(toggle).toHaveAttribute("aria-pressed", "true")
    expect(container.querySelector("pre")!.textContent).toBe(raw)
    expect(screen.queryByText("Adjustments")).not.toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Copy details" }))
    expect(writeText).toHaveBeenCalledTimes(2)
    expect(writeText).toHaveBeenLastCalledWith(raw)
  })

  it("has no Raw JSON or copy controls for an event without details", () => {
    renderPanel({ ...EVENT, details: null })
    expect(screen.getByText("This event has no details.")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Raw JSON" })).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Copy details" })).not.toBeInTheDocument()
  })
})
