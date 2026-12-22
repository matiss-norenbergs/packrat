import { act, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { Toaster } from "sonner"
import { describe, expect, it, vi } from "vitest"
import { createTiersProgressToast } from "./tiersProgress"

const cancelTiers = vi.hoisted(() => vi.fn(() => Promise.resolve()))
vi.mock("@/lib/api", () => ({ cancelTiers }))

// Against the real sonner: its `cancel` button closes the toast whatever the handler does.
describe("lower-resolution progress toast on screen", () => {
  it("stays up when Cancel is pressed and then shows the summary", async () => {
    render(<Toaster />)
    const t = createTiersProgressToast()
    const base = { libraryItemId: 1, percent: 5, height: 720, done: 0, total: 1, generated: 0, skipped: 0, failed: 0 }
    act(() => t.handle({ ...base, status: "processing" }))
    await userEvent.click(await screen.findByRole("button", { name: "Cancel" }))
    expect(cancelTiers).toHaveBeenCalled()
    act(() => t.handle({ ...base, status: "cancelled" }))
    expect(await screen.findByText("Lower resolutions cancelled")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull()
  })
})
