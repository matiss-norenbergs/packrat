import { describe, expect, it } from "vitest"
import type { ThumbnailGalleryImage } from "@/types/api"
import { DEFAULT_GALLERY_SORT, applyGalleryView, defaultSortDirection, galleryIdRange, galleryImageCaption } from "./thumbnailGalleryView"

const img = (id: number, timestampSeconds: number | null, isFavorite = false): ThumbnailGalleryImage => ({
  id,
  imagePath: `p/${id}.jpg`,
  width: null,
  height: null,
  timestampSeconds,
  isFavorite,
  enhancedMode: null,
  createdAt: "",
})

const images = [img(1, 30), img(2, null, true), img(3, 5), img(4, null), img(5, 5, true)]
const ids = (list: ThumbnailGalleryImage[]) => list.map((i) => i.id)

describe("galleryImageCaption", () => {
  it("joins the known size and frame time, and is undefined when neither is known", () => {
    expect(galleryImageCaption({ width: 1280, height: 720, timestampSeconds: 12.345 })).toBe("1280×720 — frame at 0:12.345")
    expect(galleryImageCaption({ width: 1280, height: 720, timestampSeconds: null })).toBe("1280×720")
    expect(galleryImageCaption({ width: null, height: null, timestampSeconds: 0 })).toBe("frame at 0:00.000")
    expect(galleryImageCaption({ width: 1280, height: null, timestampSeconds: null })).toBeUndefined()
  })

  it("adds the enhanced word between size and frame time, only when the image carries enhancedMode", () => {
    expect(galleryImageCaption({ width: 1280, height: 720, timestampSeconds: 12.345, enhancedMode: "sharpen" })).toBe("1280×720 — Sharpened — frame at 0:12.345")
    expect(galleryImageCaption({ width: 1280, height: 720, timestampSeconds: null, enhancedMode: "upscale" })).toBe("1280×720 — Upscaled")
    expect(galleryImageCaption({ width: null, height: null, timestampSeconds: null, enhancedMode: "upscale" })).toBe("Upscaled")
    // null (a plain row) and a missing field (a Showcase preview image) read as before
    expect(galleryImageCaption({ width: 1280, height: 720, timestampSeconds: 12.345, enhancedMode: null })).toBe("1280×720 — frame at 0:12.345")
    expect(galleryImageCaption({ width: 1280, height: 720, timestampSeconds: 12.345 })).toBe("1280×720 — frame at 0:12.345")
  })
})

describe("DEFAULT_GALLERY_SORT", () => {
  it("is the gallery dialog's starting order: earliest frame first, untimed after by date saved", () => {
    const view = applyGalleryView(images, DEFAULT_GALLERY_SORT, defaultSortDirection[DEFAULT_GALLERY_SORT], "favorites")
    expect(ids(view)).toEqual([5, 2])
    expect(ids(applyGalleryView(images, DEFAULT_GALLERY_SORT, "asc", "all"))).toEqual([3, 5, 1, 2, 4])
  })
})

describe("applyGalleryView", () => {
  it("sorts by date saved in either direction", () => {
    expect(ids(applyGalleryView(images, "saved", "desc", "all"))).toEqual([5, 4, 3, 2, 1])
    expect(ids(applyGalleryView(images, "saved", "asc", "all"))).toEqual([1, 2, 3, 4, 5])
  })

  it("sorts by frame time with untimed images last in both directions", () => {
    expect(ids(applyGalleryView(images, "frame-time", "asc", "all"))).toEqual([5, 3, 1, 4, 2])
    expect(ids(applyGalleryView(images, "frame-time", "desc", "all"))).toEqual([1, 5, 3, 4, 2])
  })

  it("sorts by frame time then date saved, untimed images last by date saved", () => {
    expect(ids(applyGalleryView(images, "frame-time-saved", "asc", "all"))).toEqual([3, 5, 1, 2, 4])
    expect(ids(applyGalleryView(images, "frame-time-saved", "desc", "all"))).toEqual([1, 5, 3, 4, 2])
  })

  it("sorts favorites first (desc) or last (asc), newest within each group", () => {
    expect(ids(applyGalleryView(images, "favorites", "desc", "all"))).toEqual([5, 2, 4, 3, 1])
    expect(ids(applyGalleryView(images, "favorites", "asc", "all"))).toEqual([4, 3, 1, 5, 2])
  })

  it("filters to favorites or images with a frame time", () => {
    expect(ids(applyGalleryView(images, "saved", "desc", "favorites"))).toEqual([5, 2])
    expect(ids(applyGalleryView(images, "saved", "desc", "with-time"))).toEqual([5, 3, 1])
  })

  it("does not mutate its input", () => {
    const copy = [...images]
    applyGalleryView(images, "saved", "asc", "all")
    expect(images).toEqual(copy)
  })
})

describe("galleryIdRange", () => {
  const shown = [img(9, null), img(7, null), img(5, null), img(3, null)]

  it("returns the inclusive range in displayed order, either direction", () => {
    expect(galleryIdRange(shown, 7, 3)).toEqual([7, 5, 3])
    expect(galleryIdRange(shown, 3, 7)).toEqual([7, 5, 3])
  })

  it("returns a single id when anchor equals target", () => {
    expect(galleryIdRange(shown, 5, 5)).toEqual([5])
  })

  it("falls back to the target when the anchor isn't displayed", () => {
    expect(galleryIdRange(shown, 100, 5)).toEqual([5])
  })
})
