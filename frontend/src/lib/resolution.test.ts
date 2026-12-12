import { describe, expect, it } from "vitest"
import { resolutionLabel } from "./resolution"

describe("resolutionLabel", () => {
  it.each([
    ["1920x1080", "1080p"],
    ["1280x534", "534p"],
    ["1080x1920", "1080p"],
  ])("labels %s by its shorter side", (input, label) => {
    expect(resolutionLabel(input)).toBe(label)
  })

  it.each(["", "1080p", "1920x", "x1080", "1920x1080x3", "0x1080", "-1x5", "axb", null, undefined])("is null for %s", (input) => {
    expect(resolutionLabel(input)).toBeNull()
  })
})
