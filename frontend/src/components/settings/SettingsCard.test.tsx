import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { Puzzle } from "lucide-react"
import { describe, expect, it } from "vitest"
import { SettingsCard } from "@/components/settings/SettingsCard"

describe("SettingsCard", () => {
  it('puts an info icon named "About <title>" right after the title and opens its text', async () => {
    render(
      <SettingsCard icon={Puzzle} title="Optional features" info="Card help text">
        <p>Body</p>
      </SettingsCard>,
    )
    const icon = screen.getByRole("button", { name: "About Optional features" })
    // Inside the title row, straight after the title text.
    const title = icon.closest("[data-slot=card-title]")
    expect(title).toHaveTextContent("Optional features")
    expect(icon.previousSibling?.textContent).toBe("Optional features")
    expect(screen.queryByText("Card help text")).toBeNull()

    icon.focus()
    await userEvent.keyboard("{Enter}")
    expect(await screen.findByRole("dialog", { name: "About Optional features" })).toHaveTextContent("Card help text")
  })

  it("uses infoLabel for the icon's name when given", () => {
    render(
      <SettingsCard icon={Puzzle} title="Desktop notifications" info="Help" infoLabel="About where this preference is stored">
        <p>Body</p>
      </SettingsCard>,
    )
    expect(screen.getByRole("button", { name: "About where this preference is stored" })).toBeInTheDocument()
  })

  it("renders no icon without info, and a visible description when given", () => {
    render(
      <SettingsCard icon={Puzzle} title="Limits" description="Visible line">
        <p>Body</p>
      </SettingsCard>,
    )
    // Positive sentinel: the card (title, description and body) rendered.
    expect(screen.getByText("Limits")).toBeInTheDocument()
    expect(screen.getByText("Visible line")).toBeInTheDocument()
    expect(screen.getByText("Body")).toBeInTheDocument()
    expect(screen.queryByRole("button")).toBeNull()
  })
})
