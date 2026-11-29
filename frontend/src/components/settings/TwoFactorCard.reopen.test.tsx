import { act, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"
import { TwoFactorCard } from "@/components/settings/TwoFactorCard"
import { callsTo, mockFetch, renderWithProviders } from "@/test/mockApi"

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

const SECRET = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP"

function server(enabled: boolean) {
  return mockFetch((url, init) => {
    if (url.endsWith("/auth/2fa") && init.method !== "POST") return { status: 200, body: { enabled, recoveryCodesRemaining: 5 } }
    if (url.endsWith("/auth/2fa/setup")) return { status: 200, body: { secret: SECRET, otpauthUrl: `otpauth://totp/Packrat:admin?secret=${SECRET}` } }
    return { status: 404 }
  })
}

describe("TwoFactorCard dialogs: reset on open", () => {
  it("the disable dialog keeps typed input over a status refetch and is empty again after close and reopen", async () => {
    const fetchMock = server(true)
    const { client } = renderWithProviders(<TwoFactorCard />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole("button", { name: "Disable" }))
    let dialog = await screen.findByRole("dialog")
    await user.type(within(dialog).getByLabelText("Password"), "hunter2-hunter2")
    await user.type(within(dialog).getByLabelText("Authentication code"), "123")

    const before = callsTo(fetchMock, "/auth/2fa").length
    await act(async () => {
      await client.invalidateQueries()
    })
    // Sentinel: the status really was refetched while the dialog was open.
    await waitFor(() => expect(callsTo(fetchMock, "/auth/2fa").length).toBeGreaterThan(before))
    dialog = screen.getByRole("dialog")
    expect(within(dialog).getByLabelText("Password")).toHaveValue("hunter2-hunter2")
    expect(within(dialog).getByLabelText("Authentication code")).toHaveValue("123")

    await user.keyboard("{Escape}")
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    await user.click(screen.getByRole("button", { name: "Disable" }))
    dialog = await screen.findByRole("dialog")
    expect(within(dialog).getByLabelText("Password")).toHaveValue("")
    expect(within(dialog).getByLabelText("Authentication code")).toHaveValue("")
  })

  it("the regenerate dialog is empty again after close and reopen", async () => {
    server(true)
    renderWithProviders(<TwoFactorCard />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole("button", { name: "Regenerate recovery codes" }))
    let dialog = await screen.findByRole("dialog")
    await user.type(within(dialog).getByLabelText("Password"), "hunter2-hunter2")
    await user.keyboard("{Escape}")
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    await user.click(screen.getByRole("button", { name: "Regenerate recovery codes" }))
    dialog = await screen.findByRole("dialog")
    expect(within(dialog).getByLabelText("Password")).toHaveValue("")
  })

  it("the enable dialog starts a new setup on every open", async () => {
    const fetchMock = server(false)
    renderWithProviders(<TwoFactorCard />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole("button", { name: /Enable/ }))
    await screen.findByRole("dialog")
    await waitFor(() => expect(callsTo(fetchMock, "/auth/2fa/setup")).toHaveLength(1))
    await user.keyboard("{Escape}")
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    await user.click(screen.getByRole("button", { name: /Enable/ }))
    await screen.findByRole("dialog")
    await waitFor(() => expect(callsTo(fetchMock, "/auth/2fa/setup")).toHaveLength(2))
  })
})
