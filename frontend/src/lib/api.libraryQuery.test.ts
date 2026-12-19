import { beforeEach, describe, expect, it, vi } from "vitest"
import { fetchLibraryQuery } from "./api"

let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  fetchMock = vi.fn(async () => ({ ok: true, status: 200, statusText: "200", headers: { get: () => null }, json: async () => ({ items: [], total: 0 }) }))
  vi.stubGlobal("fetch", fetchMock)
})

async function paramsFor(params: Parameters<typeof fetchLibraryQuery>[0]) {
  await fetchLibraryQuery(params)
  return Object.fromEntries(new URL(String(fetchMock.mock.calls.at(-1)![0]), "http://x").searchParams)
}

describe("fetchLibraryQuery artist and subcollection params", () => {
  it("sends an artist id, and none for items without an artist", async () => {
    expect(await paramsFor({ artistId: 3 })).toEqual({ artistId: "3" })
    expect(await paramsFor({ artistId: "none" })).toEqual({ artistId: "none" })
  })

  it("sends includeSubcollections only with a numeric collectionId", async () => {
    expect(await paramsFor({ collectionId: 7, includeSubcollections: true })).toEqual({ collectionId: "7", includeSubcollections: "true" })
    expect(await paramsFor({ collectionId: 7 })).toEqual({ collectionId: "7" })
    expect(await paramsFor({ collectionId: null, includeSubcollections: true })).toEqual({ collectionId: "none" })
    expect(await paramsFor({ includeSubcollections: true })).toEqual({})
    expect(await paramsFor({ collectionIds: [1, 2], collectionId: 7, includeSubcollections: true })).toEqual({ collectionIds: "1,2" })
  })
})
