import type { ReactNode } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { renderHook, waitFor } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import { callsTo, mockFetch } from "@/test/mockApi"
import { useWaveform } from "./useWaveform"

type Args = { hasWaveform: boolean; waveformPath: string | null; enabled?: boolean }

function setup(initial: Args) {
  let peaks = [1, 2, 3]
  const fetch = mockFetch(() => ({ status: 200, body: { peaks } }))
  const client = new QueryClient()
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  const view = renderHook(({ enabled, ...item }: Args) => useWaveform({ id: 5, ...item }, enabled), { wrapper, initialProps: initial })
  return { ...view, fetch, setPeaks: (next: number[]) => (peaks = next), calls: () => callsTo(fetch, "/library/5/waveform").length }
}

const has = { hasWaveform: true, waveformPath: "library/5/waveform/a.json" }

describe("useWaveform", () => {
  it("fetches the peaks of an item with a waveform, again only when its path changes, and drops them when it goes", async () => {
    const t = setup(has)
    await waitFor(() => expect(t.result.current).toEqual([1, 2, 3]))
    t.rerender(has)
    expect(t.calls()).toBe(1)

    t.setPeaks([9])
    t.rerender({ hasWaveform: true, waveformPath: "library/5/waveform/b.json" })
    await waitFor(() => expect(t.result.current).toEqual([9]))
    expect(t.calls()).toBe(2)

    t.rerender({ hasWaveform: false, waveformPath: null })
    expect(t.result.current).toBeUndefined()
  })

  it("fetches nothing without a waveform or while disabled", async () => {
    const t = setup({ hasWaveform: false, waveformPath: null })
    t.rerender({ ...has, enabled: false })
    expect(t.result.current).toBeUndefined()
    expect(t.calls()).toBe(0)
    t.rerender(has) // sentinel: the same hook does fetch once it may
    await waitFor(() => expect(t.result.current).toEqual([1, 2, 3]))
    expect(t.calls()).toBe(1)
  })
})
