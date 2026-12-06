import { renderHook } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { usePanelOpen } from "@/hooks/usePanelOpen"

const stubWidth = (wide: boolean) =>
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: q === "(min-width: 48rem)" ? wide : false, addEventListener: () => {}, removeEventListener: () => {} }))

describe("usePanelOpen", () => {
  it("starts open from md up and collapsed below it when nothing is stored", () => {
    stubWidth(true)
    expect(renderHook(() => usePanelOpen("k-wide")).result.current[0]).toBe(true)
    stubWidth(false)
    expect(renderHook(() => usePanelOpen("k-narrow")).result.current[0]).toBe(false)
  })

  it("lets a stored value win at both sizes", () => {
    stubWidth(false)
    localStorage.setItem("k-a", "true")
    expect(renderHook(() => usePanelOpen("k-a")).result.current[0]).toBe(true)
    stubWidth(true)
    localStorage.setItem("k-b", "false")
    expect(renderHook(() => usePanelOpen("k-b")).result.current[0]).toBe(false)
  })

  it("is open where matchMedia is missing", () => {
    vi.stubGlobal("matchMedia", undefined)
    expect(renderHook(() => usePanelOpen("k-none")).result.current[0]).toBe(true)
  })
})
