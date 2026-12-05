import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"
import { TooltipProvider } from "@/components/ui/tooltip"
import { ViewImageButton } from "./ViewImageButton"

function renderButton(compact?: boolean) {
  const onView = vi.fn()
  const onBox = vi.fn()
  render(
    <TooltipProvider>
      <div className="relative" onClick={onBox}>
        <ViewImageButton onView={onView} compact={compact} />
      </div>
    </TooltipProvider>,
  )
  return { onView, onBox, button: screen.getByRole("button", { name: "View image" }) }
}

// The regular look: 24 px, 10 px from the corner, a 44 px tap area under pointer-coarse.
const REGULAR = ["absolute", "right-2.5", "bottom-2.5", "size-6", "pointer-coarse:after:absolute", "pointer-coarse:after:-inset-2.5"]

describe("ViewImageButton", () => {
  it("regular: 24 px, 10 px from the corner, with the touch tap area", () => {
    const { button } = renderButton()
    expect(button).toHaveClass(...REGULAR)
    expect(button).not.toHaveClass("right-1", "bottom-1", "size-5")
    expect(button.querySelector("svg")).toHaveClass("size-3.5")
  })

  it("compact: 20 px and 4 px from the corner with a mouse; touch keeps the regular size, inset and tap area", () => {
    const { button } = renderButton(true)
    expect(button).toHaveClass("right-1", "bottom-1", "size-5")
    expect(button).not.toHaveClass("right-2.5", "bottom-2.5", "size-6") // the mouse classes were replaced, not stacked
    expect(button).toHaveClass("pointer-coarse:right-2.5", "pointer-coarse:bottom-2.5", "pointer-coarse:size-6")
    expect(button).toHaveClass("pointer-coarse:after:absolute", "pointer-coarse:after:-inset-2.5", "focus-visible:ring-white/80")
    expect(button.querySelector("svg")).toHaveClass("size-3", "pointer-coarse:size-3.5")
  })

  it.each([false, true])("compact=%s: generic label, opens the viewer, and the click never reaches the image box", async (compact) => {
    const { button, onView, onBox } = renderButton(compact)
    expect(button).toHaveAccessibleName("View image")
    await userEvent.setup().click(button)
    expect(onView).toHaveBeenCalledTimes(1)
    expect(onBox).not.toHaveBeenCalled()
  })
})
