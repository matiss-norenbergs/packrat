import { describe, expect, it } from "vitest"
import { libraryViewOf } from "./libraryView"

describe("libraryViewOf", () => {
  it.each(["grid", "folders", "list", "showcase"] as const)("keeps the known view %s", (view) => {
    expect(libraryViewOf(view)).toBe(view)
  })

  it.each([undefined, "", "gallery", "SHOWCASE", "a-future-view"])("falls back to the grid for %j", (value) => {
    expect(libraryViewOf(value)).toBe("grid")
  })
})
