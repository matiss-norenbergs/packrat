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

describe("sameItem with a gallery preview", () => {
  const img = (id: number, over = {}) => ({ id, imagePath: `g/${id}.jpg`, width: 10, height: 5, timestampSeconds: id, isFavorite: false, ...over })
  const preview = (images = [img(1), img(2)], total = 2) => ({ images, total })
  const withPreview = (p?: ReturnType<typeof preview>) => item(1, p ? { galleryPreview: p } : {})

  it("treats a fresh copy with the same images as the same item", () => {
    expect(sameItem(withPreview(preview()), withPreview(preview()))).toBe(true)
    expect(sameItem(withPreview(), withPreview())).toBe(true)
  })

  it("sees a changed total, id, path, size, frame time or favorite flag", () => {
    const base = withPreview(preview())
    expect(sameItem(base, withPreview(preview(undefined, 5)))).toBe(false)
    expect(sameItem(base, withPreview(preview([img(1), img(3)])))).toBe(false)
    expect(sameItem(base, withPreview(preview([img(1), img(2, { imagePath: "other.jpg" })])))).toBe(false)
    expect(sameItem(base, withPreview(preview([img(1), img(2, { width: 99 })])))).toBe(false)
    expect(sameItem(base, withPreview(preview([img(1), img(2, { timestampSeconds: null })])))).toBe(false)
    expect(sameItem(base, withPreview(preview([img(1), img(2, { isFavorite: true })])))).toBe(false)
    expect(sameItem(base, withPreview(preview([img(1)])))).toBe(false)
  })

  it("sees a preview appearing or going away", () => {
    expect(sameItem(withPreview(), withPreview(preview()))).toBe(false)
    expect(sameItem(withPreview(preview()), withPreview())).toBe(false)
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
  const base = { hasWaveform: false, nfoExists: false, resolution: "1920x1080", thumbnailWidth: 1280, thumbnailHeight: 720, galleryCount: 0, mediaType: "video", thumbnailEnhancedMode: null, thumbnailGalleryId: null } as const

  it.each<[keyof typeof base, Partial<LibraryItem>]>([
    ["hasWaveform", { hasWaveform: true }],
    ["nfoExists", { nfoExists: true }],
    ["resolution", { resolution: "1280x720" }],
    ["thumbnailWidth", { thumbnailWidth: 640 }],
    ["thumbnailHeight", { thumbnailHeight: 360 }],
    ["galleryCount", { galleryCount: 1 }],
    ["mediaType", { mediaType: "audio" }],
    ["thumbnailEnhancedMode", { thumbnailEnhancedMode: "upscale" }],
    ["thumbnailGalleryId", { thumbnailGalleryId: 7 }],
  ])("sees a change of %s", (_field, change) => {
    expect(sameItem(item(1, base), item(1, base))).toBe(true)
    expect(sameItem(item(1, base), item(1, { ...base, ...change }))).toBe(false)
  })
})
