import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it } from "vitest"
import { FieldLabel, InfoPopover } from "@/components/ui/info-popover"
import { SettingRow } from "@/components/settings/SettingRow"

const trigger = () => screen.getByRole("button", { name: "About Test field" })
const content = () => screen.queryByText("Help text")
const renderIt = () => render(<InfoPopover label="About Test field">Help text</InfoPopover>)

// A tap = touch pointerdown + pointerup on the element (user-event also dispatches the compatibility mouse events and click).
const tap = (el: Element) => userEvent.pointer([{ keys: "[TouchA>]", target: el }, { keys: "[/TouchA]", target: el }])

describe("InfoPopover", () => {
  it("opens on a touch tap and stays open (the compatibility mouseenter must not toggle it shut)", async () => {
    renderIt()
    await tap(trigger())
    await waitFor(() => expect(content()).toBeTruthy())
    expect(trigger()).toHaveAttribute("aria-expanded", "true")
  })

  it("a second tap closes it", async () => {
    renderIt()
    await tap(trigger())
    await waitFor(() => expect(content()).toBeTruthy())
    await tap(trigger())
    await waitFor(() => expect(content()).toBeNull())
  })

  it("opens on a mouse hover and closes when the pointer leaves", async () => {
    renderIt()
    await userEvent.hover(trigger())
    await waitFor(() => expect(content()).toBeTruthy())
    await userEvent.unhover(trigger())
    await waitFor(() => expect(content()).toBeNull())
  })

  it("stays open while the mouse moves from the trigger onto the content", async () => {
    renderIt()
    await userEvent.hover(trigger())
    const c = await screen.findByText("Help text")
    await userEvent.hover(c)
    expect(content()).toBeTruthy()
    await userEvent.unhover(c)
    await waitFor(() => expect(content()).toBeNull())
  })

  it("a touch pointer entering does not open it (only a mouse hovers)", async () => {
    renderIt()
    fireEvent.pointerEnter(trigger(), { pointerType: "touch" })
    fireEvent.mouseEnter(trigger()) // the compatibility event a browser fires after a touch
    expect(content()).toBeNull()
    fireEvent.pointerEnter(trigger(), { pointerType: "pen" })
    expect(content()).toBeNull()
    fireEvent.pointerEnter(trigger(), { pointerType: "mouse" }) // control: the same synthetic event does open it for a mouse
    expect(content()).toBeTruthy()
  })

  it("toggles on a mouse click after hover", async () => {
    renderIt()
    const user = userEvent.setup() // one instance, so the pointer stays over the trigger between clicks
    await user.click(trigger()) // hover opens, the click toggles it shut
    await waitFor(() => expect(content()).toBeNull())
    await user.click(trigger())
    await waitFor(() => expect(content()).toBeTruthy())
  })

  it("works from the keyboard: Enter opens, Escape closes", async () => {
    renderIt()
    await userEvent.tab()
    expect(trigger()).toHaveFocus()
    await userEvent.keyboard("{Enter}")
    await waitFor(() => expect(content()).toBeTruthy())
    await userEvent.keyboard("{Escape}")
    await waitFor(() => expect(content()).toBeNull())
    await userEvent.keyboard(" ")
    await waitFor(() => expect(content()).toBeTruthy())
  })

  it("grows the tap area to 44 px on coarse pointers without resizing the icon", () => {
    renderIt()
    const cls = trigger().className
    expect(cls).toContain("pointer-coarse:after:-inset-[15px]")
    expect(cls).toContain("pointer-coarse:after:absolute")
    expect(cls).toContain("pointer-coarse:relative")
    expect(trigger().querySelector("svg")).toHaveClass("h-3.5", "w-3.5")
  })

  it("names the trigger and the opened content with the label", async () => {
    renderIt()
    expect(trigger()).toHaveAccessibleName("About Test field")
    trigger().focus()
    await userEvent.keyboard("{Enter}")
    const dialog = await screen.findByRole("dialog", { name: "About Test field" })
    expect(dialog).toHaveTextContent("Help text")
    expect(screen.queryByRole("button", { name: "More info" })).toBeNull()
  })

  it("renders the 14 px icon by default and a larger one with size=md", () => {
    render(
      <>
        <InfoPopover label="About Small">Small</InfoPopover>
        <InfoPopover label="About Medium" size="md">Medium</InfoPopover>
      </>,
    )
    const small = screen.getByRole("button", { name: "About Small" })
    const medium = screen.getByRole("button", { name: "About Medium" })
    expect(small.querySelector("svg")).toHaveClass("h-3.5", "w-3.5")
    expect(medium.querySelector("svg")).toHaveClass("h-4.5", "w-4.5")
    expect(medium.querySelector("svg")).not.toHaveClass("h-3.5")
    // each size gets an exactly 44 px tap area: 14 + 2 x 15 and 18 + 2 x 13
    expect(small.className).toContain("pointer-coarse:after:-inset-[15px]")
    expect(medium.className).toContain("pointer-coarse:after:-inset-[13px]")
    expect(medium.className).not.toContain("-inset-[15px]")
    expect(medium.className).toContain("pointer-coarse:relative")
  })
})

describe("FieldLabel", () => {
  it('names the info icon "About <children>" when the label is plain text', () => {
    render(
      <FieldLabel htmlFor="f" info="Help">
        Download Timeout (minutes)
      </FieldLabel>,
    )
    expect(screen.getByRole("button", { name: "About Download Timeout (minutes)" })).toBeInTheDocument()
  })

  it("uses infoLabel when the children are not plain text", () => {
    render(
      <FieldLabel htmlFor="f" info="Help" infoLabel="About Filename Template">
        <span>Filename <em>Template</em></span>
      </FieldLabel>,
    )
    expect(screen.getByRole("button", { name: "About Filename Template" })).toBeInTheDocument()
  })

  it("requires infoLabel for non-text children (type-level)", () => {
    render(
      // @ts-expect-error -- non-string children without infoLabel must not compile
      <FieldLabel htmlFor="f" info="Help">
        <span>Markup</span>
      </FieldLabel>,
    )
    expect(screen.getByText("Markup")).toBeInTheDocument()
  })

  it("renders the label alone, with no icon, without info", () => {
    render(<FieldLabel htmlFor="f">Blur strength</FieldLabel>)
    // Positive sentinel: the label itself rendered.
    expect(screen.getByText("Blur strength")).toBeInTheDocument()
    expect(screen.queryByRole("button")).toBeNull()
  })
})

describe("SettingRow", () => {
  it('names its info icon "About <label>"', () => {
    render(
      <SettingRow label="Close to tray" htmlFor="close-to-tray" info="Help">
        <input id="close-to-tray" />
      </SettingRow>,
    )
    expect(screen.getByRole("button", { name: "About Close to tray" })).toBeInTheDocument()
  })

  it("uses infoLabel for the icon's name when given", () => {
    render(
      <SettingRow label="Keep" htmlFor="keep" info="Help" infoLabel="About backup retention">
        <input id="keep" />
      </SettingRow>,
    )
    expect(screen.getByRole("button", { name: "About backup retention" })).toBeInTheDocument()
  })

  it("renders no info icon without info", () => {
    render(
      <SettingRow label="Close to tray" htmlFor="close-to-tray">
        <input id="close-to-tray" />
      </SettingRow>,
    )
    // Positive sentinel: the row and its control rendered, labelled.
    expect(screen.getByRole("textbox", { name: "Close to tray" })).toBeInTheDocument()
    expect(screen.queryByRole("button")).toBeNull()
  })
})
