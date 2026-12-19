import { describe, expect, it } from "vitest"
import { parseLibraryUrlFilters } from "./libraryUrlFilters"

const parse = (qs: string) => parseLibraryUrlFilters(new URLSearchParams(qs))

describe("parseLibraryUrlFilters", () => {
  it("is empty without params", () => {
    const f = parse("")
    expect(f.hasFilters).toBe(false)
    expect(f.queryParams).toEqual({
      q: undefined,
      collectionId: undefined,
      includeSubcollections: undefined,
      artistId: undefined,
      year: undefined,
      tags: undefined,
      hideGhosts: undefined,
    })
  })

  it("keeps the existing filters as they were", () => {
    const f = parse("q=abc&collection=7&year=1999&tags=a,b&hideGhosts=true")
    expect(f.hasFilters).toBe(true)
    expect(f.queryParams).toMatchObject({ q: "abc", collectionId: 7, year: 1999, tags: ["a", "b"], hideGhosts: true })
    expect(parse("hideGhosts=yes").hideGhosts).toBe(false)
  })

  it("reads an artist id and the no-artist value", () => {
    expect(parse("artist=12").queryParams.artistId).toBe(12)
    expect(parse("artist=none").queryParams.artistId).toBe("none")
    expect(parse("artist=12").hasFilters).toBe(true)
    expect(parse("artist=none").hasFilters).toBe(true)
  })

  it("ignores an artist that is neither an id nor none", () => {
    for (const bad of ["abc", "1.5", "-3", "", "12abc", "None"]) {
      const f = parse(`artist=${bad}`)
      expect(f.artist, bad).toBeNull()
      expect(f.queryParams.artistId, bad).toBeUndefined()
      expect(f.hasFilters, bad).toBe(false)
    }
  })

  it("includes subcollections only together with a collection", () => {
    expect(parse("collection=7&subcollections=1").queryParams).toMatchObject({ collectionId: 7, includeSubcollections: true })
    const stray = parse("subcollections=1")
    expect(stray.includeSubcollections).toBe(false)
    expect(stray.queryParams.includeSubcollections).toBeUndefined()
    // A stray flag alone is no filter: the empty-state text must not claim one.
    expect(stray.hasFilters).toBe(false)
    expect(parse("collection=7&subcollections=true").includeSubcollections).toBe(false)
  })

  it("changes its key with every filter, so the page resets", () => {
    const keys = ["", "artist=3", "artist=none", "collection=7", "collection=7&subcollections=1", "year=2000", "tags=a", "hideGhosts=true", "q=x"].map((qs) => parse(qs).key)
    expect(new Set(keys).size).toBe(keys.length)
    expect(parse("artist=3&year=2000").key).toBe(parse("year=2000&artist=3").key)
  })
})
