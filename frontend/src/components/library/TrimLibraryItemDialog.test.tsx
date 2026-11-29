import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"
import { TrimLibraryItemDialog } from "@/components/library/TrimLibraryItemDialog"
import type { LibraryItem } from "@/types/api"

const mocks = vi.hoisted(() => ({ probe: vi.fn() }))
vi.mock("@/hooks/useLibrary", () => ({
  useProbeLibraryItemMetadata: () => ({ mutate: mocks.probe }),
  usePreviewLibraryItemTrim: () => ({ mutate: vi.fn(), isPending: false }),
  useAcceptLibraryItemTrim: () => ({ mutate: vi.fn(), isPending: false }),
  useDiscardLibraryItemTrim: () => ({ mutate: vi.fn(), isPending: false }),
}))
vi.mock("@/components/library/TrimFramePickerDialog", () => ({ TrimFramePickerDialog: () => null }))

const item = (id = 1) => ({ id, filename: "a.mp4", path: "a.mp4", duration: 100 }) as LibraryItem
const ui = (open: boolean, it = item()) => <TrimLibraryItemDialog item={it} open={open} onOpenChange={() => {}} />
const startInput = () => screen.getAllByRole("spinbutton")[0] as HTMLInputElement

describe("TrimLibraryItemDialog", () => {
  it("probes once per open, keeps the edit over a new item object, and resets on close and reopen", async () => {
    mocks.probe.mockReset()
    const { rerender } = render(ui(true))
    expect(mocks.probe).toHaveBeenCalledTimes(1)
    expect(startInput()).toHaveValue(0)
    await userEvent.click(screen.getAllByRole("button", { name: "+1s" })[0] as HTMLElement)
    expect(startInput()).toHaveValue(1)

    // A refetch: same id, new object. Nothing resets and nothing is probed again.
    rerender(ui(true, item(1)))
    expect(startInput()).toHaveValue(1)
    expect(mocks.probe).toHaveBeenCalledTimes(1)

    rerender(ui(false))
    rerender(ui(true))
    expect(startInput()).toHaveValue(0)
    expect(mocks.probe).toHaveBeenCalledTimes(2)
  })

  it("resets and probes again when the item changes while open", async () => {
    mocks.probe.mockReset()
    const { rerender } = render(ui(true))
    await userEvent.click(screen.getAllByRole("button", { name: "+1s" })[0] as HTMLElement)
    expect(startInput()).toHaveValue(1)
    rerender(ui(true, item(2)))
    expect(startInput()).toHaveValue(0)
    expect(mocks.probe).toHaveBeenCalledTimes(2)
    expect(mocks.probe.mock.calls[1]?.[0]).toBe(2)
  })
})
