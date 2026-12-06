import { render, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import { DetailList, DetailListItem, INLINE_VALUE_MAX_CHARS } from "@/components/ui/detail-list"

const row = (label: string) => screen.getByText(label).closest("div") as HTMLElement
const value = (label: string) => row(label).querySelector("dd") as HTMLElement
const isInline = (label: string) => row(label).className.includes("justify-between")

describe("DetailList", () => {
  it("renders a dl of div rows holding a dt and a dd", () => {
    const { container } = render(
      <DetailList>
        <DetailListItem label="Name">Packrat</DetailListItem>
      </DetailList>,
    )
    const dl = container.firstElementChild as HTMLElement
    expect(dl.tagName).toBe("DL")
    expect(dl.children).toHaveLength(1)
    expect(dl.firstElementChild!.tagName).toBe("DIV")
    expect([...dl.firstElementChild!.children].map((c) => c.tagName)).toEqual(["DT", "DD"])
  })

  it("divides rows and tints them on hover by default", () => {
    const { container } = render(
      <DetailList>
        <DetailListItem label="A">1</DetailListItem>
      </DetailList>,
    )
    expect(container.querySelector("dl")!.tagName).toBe("DL")
    expect(row("A").className).toContain("after:bg-border")
    expect(row("A").className).toContain("hover:bg-muted/50")
    expect(row("A").className).toContain("-mx-2")
  })

  it("has no dividers, hover tint or negative margin when plain", () => {
    const { container } = render(
      <DetailList variant="plain">
        <DetailListItem label="A">1</DetailListItem>
      </DetailList>,
    )
    expect(container.querySelector("dl")!.tagName).toBe("DL")
    expect(row("A").className).not.toContain("after:")
    expect(row("A").className).not.toContain("hover:")
    expect(row("A").className).not.toContain("-mx-2")
  })

  it("indents a nested list behind a border, without hover or negative margin", () => {
    const { container } = render(
      <DetailList nested>
        <DetailListItem label="A">1</DetailListItem>
      </DetailList>,
    )
    const cls = container.querySelector("dl")!.className
    expect(cls).toContain("border-l")
    expect(cls).toContain("pl-3")
    expect(row("A").className).not.toContain("after:")
    expect(row("A").className).not.toContain("hover:")
    expect(row("A").className).not.toContain("-mx-2")
  })
})

describe("DetailListItem layout", () => {
  it("is inline by default: label left, value right-aligned and wrapping", () => {
    render(
      <DetailList>
        <DetailListItem label="A">{"x".repeat(100)}</DetailListItem>
      </DetailList>,
    )
    expect(isInline("A")).toBe(true)
    expect(value("A").className).toContain("text-right")
    expect(value("A").className).toContain("break-words")
    expect(value("A").className).not.toContain("truncate")
  })

  it("is stacked when asked: left-aligned, wrapping, preserving line breaks", () => {
    render(
      <DetailList>
        <DetailListItem label="A" layout="stacked">
          short
        </DetailListItem>
      </DetailList>,
    )
    expect(isInline("A")).toBe(false)
    expect(value("A").className).toContain("whitespace-pre-wrap")
    expect(value("A").className).not.toContain("text-right")
  })

  it("decides by value under auto", () => {
    render(
      <DetailList>
        <DetailListItem label="Short" layout="auto">
          {"x".repeat(INLINE_VALUE_MAX_CHARS)}
        </DetailListItem>
        <DetailListItem label="Long" layout="auto">
          {"x".repeat(INLINE_VALUE_MAX_CHARS + 1)}
        </DetailListItem>
        <DetailListItem label="Multi" layout="auto">
          {"a\nb"}
        </DetailListItem>
        <DetailListItem label="Num" layout="auto">
          {7}
        </DetailListItem>
        <DetailListItem label="Bool" layout="auto">
          {true}
        </DetailListItem>
        <DetailListItem label="Elem" layout="auto">
          <span data-testid="badge">Yes</span>
        </DetailListItem>
        <DetailListItem label="Empty" layout="auto" />
      </DetailList>,
    )
    expect(isInline("Short")).toBe(true)
    expect(isInline("Long")).toBe(false)
    expect(isInline("Multi")).toBe(false)
    expect(isInline("Num")).toBe(true)
    expect(isInline("Elem")).toBe(true)
    expect(isInline("Empty")).toBe(true)
    // The boolean renders nothing in React but is still laid out inline.
    expect(isInline("Bool")).toBe(true)
  })

  it("truncates on one line and sets mono", () => {
    render(
      <DetailList>
        <DetailListItem label="Path" truncate mono>
          /a/b
        </DetailListItem>
      </DetailList>,
    )
    expect(value("Path").className).toContain("truncate")
    expect(value("Path").className).not.toContain("break-words")
    expect(value("Path").className).toContain("font-mono")
    expect(value("Path").className).toContain("text-xs")
  })

  it("is not mono unless asked", () => {
    render(
      <DetailList>
        <DetailListItem label="A">x</DetailListItem>
      </DetailList>,
    )
    expect(value("A").className).not.toContain("font-mono")
  })
})

describe("DetailListItem empty placeholder", () => {
  it.each([[undefined], [null], [""]])("shows an em dash for %j", (v) => {
    render(
      <DetailList>
        <DetailListItem label="A">{v}</DetailListItem>
      </DetailList>,
    )
    expect(value("A").textContent).toBe("—")
  })

  it("shows a custom placeholder, and keeps 0 and a real value", () => {
    render(
      <DetailList>
        <DetailListItem label="A" empty={<i>none</i>} />
        <DetailListItem label="Zero">{0}</DetailListItem>
        <DetailListItem label="Text" empty="nope">
          hi
        </DetailListItem>
      </DetailList>,
    )
    expect(value("A").textContent).toBe("none")
    expect(value("Zero").textContent).toBe("0")
    expect(value("Text").textContent).toBe("hi")
  })
})
