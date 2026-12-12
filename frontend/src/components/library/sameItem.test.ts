import { renderHook } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import type { LibraryItem } from "@/types/api"
import { sameItem, useStableItems } from "./sameItem"

const item = (id: number, over: Partial<LibraryItem> = {}) => ({ id, title: `T${id}`, tags: ["a", "b"], ...over }) as unknown as LibraryItem

describe("sameItem", () => {
  it("compares the fields and the tags by value", () => {
    expect(sameItem(item(1), item(1))).toBe(true)
    expect(sameItem(item(1), item(1, { title: "x" }))).toBe(false)
    expect(sameItem(item(1), item(1, { tags: ["a"] }))).toBe(false)
    expect(sameItem(item(1), item(1, { tags: ["a", "c"] }))).toBe(false)
  })
})

describe("useStableItems", () => {
  it("keeps the previous object of an unchanged item and takes the new one of a changed item", () => {
    const first = [item(1), item(2)]
    const r = renderHook(({ items }) => useStableItems(items), { initialProps: { items: first } })
    expect(r.result.current).toBe(first)
    r.rerender({ items: [item(2), item(3), item(1, { title: "changed" })] })
    const out = r.result.current
    expect(out[0]).toBe(first[1])
    expect(out[1].id).toBe(3)
    expect(out[2].title).toBe("changed")
  })
})

// The Library card is memoized with `sameItem`, so every field its chips read has to count as a change.
describe("sameItem and the card chips", () => {
  const base = { hasWaveform: false, nfoExists: false, resolution: "1920x1080", thumbnailWidth: 1280, thumbnailHeight: 720, galleryCount: 0, mediaType: "video", thumbnailEnhancedMode: null } as const

  it.each<[keyof typeof base, Partial<LibraryItem>]>([
    ["hasWaveform", { hasWaveform: true }],
    ["nfoExists", { nfoExists: true }],
    ["resolution", { resolution: "1280x720" }],
    ["thumbnailWidth", { thumbnailWidth: 640 }],
    ["thumbnailHeight", { thumbnailHeight: 360 }],
    ["galleryCount", { galleryCount: 1 }],
    ["mediaType", { mediaType: "audio" }],
    ["thumbnailEnhancedMode", { thumbnailEnhancedMode: "upscale" }],
  ])("sees a change of %s", (_field, change) => {
    expect(sameItem(item(1, base), item(1, base))).toBe(true)
    expect(sameItem(item(1, base), item(1, { ...base, ...change }))).toBe(false)
  })
})
