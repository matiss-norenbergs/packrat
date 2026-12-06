import { renderHook } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { usePersistedOpen } from "@/hooks/usePersistedOpen"

describe("usePersistedOpen default", () => {
  it("uses a function default only when nothing is stored", () => {
    const fallback = vi.fn(() => false)
    const first = renderHook(() => usePersistedOpen("k-fn", fallback))
    expect(first.result.current[0]).toBe(false)
    expect(fallback).toHaveBeenCalledTimes(1)
    first.unmount()

    localStorage.setItem("k-fn2", "true")
    const second = renderHook(() => usePersistedOpen("k-fn2", fallback))
    expect(second.result.current[0]).toBe(true)
    expect(fallback).toHaveBeenCalledTimes(1)
  })

  it("still takes a plain boolean", () => {
    expect(renderHook(() => usePersistedOpen("k-bool", true)).result.current[0]).toBe(true)
  })
})
