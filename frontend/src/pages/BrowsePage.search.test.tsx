import { act, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { RouterProvider, createMemoryRouter } from "react-router-dom"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { TooltipProvider } from "@/components/ui/tooltip"
import { mockFetch } from "@/test/mockApi"
import { enterTauri, leaveTauri } from "@/test/tauriShell"
import { BrowsePage } from "./BrowsePage"

beforeEach(() => {
  mockFetch((url) => {
    if (url.includes("/library")) return { status: 200, body: { items: [], total: 0 } }
    if (url.includes("/collections")) return { status: 200, body: [] }
    return { status: 200, body: {} }
  })
})
afterEach(() => leaveTauri())

function start(entries: string[]) {
  const router = createMemoryRouter([{ path: "/browse", element: <BrowsePage /> }], { initialEntries: entries })
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TooltipProvider>
        <RouterProvider router={router} />
      </TooltipProvider>
    </QueryClientProvider>,
  )
  return router
}
const clear = () => screen.queryByRole("button", { name: "Clear" })
const unfiltered = () => screen.findByText("Nothing downloaded yet.")

describe("Browse search results", () => {
  it("Clear returns to the unfiltered page, replacing the filtered entry", async () => {
    enterTauri()
    const router = start(["/browse?q=foo"])
    await screen.findByRole("heading", { name: 'Results for "foo"' })
    await userEvent.click(clear()!)
    expect(await unfiltered()).toBeInTheDocument()
    expect(router.state.location.search).toBe("")
    expect(router.state.historyAction).toBe("REPLACE")
    expect(clear()).toBeNull()
  })

  it("Back returns to the unfiltered page", async () => {
    enterTauri()
    const router = start(["/browse"])
    await unfiltered()
    await act(async () => void (await router.navigate("/browse?q=foo")))
    await screen.findByRole("heading", { name: 'Results for "foo"' })
    await act(async () => void (await router.navigate(-1)))
    expect(await unfiltered()).toBeInTheDocument()
    expect(router.state.location.search).toBe("")
  })

  it.each([
    ["the web", () => {}],
    ["Android", () => enterTauri("android")],
  ])("has no Clear button on %s", async (_name, enter) => {
    enter()
    start(["/browse?q=foo"])
    await screen.findByText("No matches.")
    expect(clear()).toBeNull()
  })
})
