import type { LibraryQueryParams } from "@/types/api"

/** The URL params that only mean something outside Folders, where `collection` is the folder you are in. */
export const LIBRARY_FILTER_PARAMS_CLEARED_AT_FOLDERS = ["collection", "subcollections", "artist"] as const

/** `?artist=` value for "items without an artist"; any other valid value is an artist id. */
export const ARTIST_NONE = "none"

export interface LibraryUrlFilters {
  search: string
  /** The raw `?collection=` value (an id), or null. Not validated: it behaves as it always did. */
  collection: string | null
  /** `?subcollections=1` together with a collection; a stray flag without one is ignored. */
  includeSubcollections: boolean
  /** `"none"`, an artist id as a string, or null (no artist filter). Anything else in the URL is ignored. */
  artist: string | null
  year: string | null
  tagNames: string[]
  hideGhosts: boolean
  /** True when any of the filters above is set (what the views use for their empty-state text). */
  hasFilters: boolean
  /** Changes whenever any filter does: the key of the page state and of the scroll reset. */
  key: string
  /** The filter part of the library query (sort and paging are the view's own). */
  queryParams: Pick<LibraryQueryParams, "q" | "collectionId" | "includeSubcollections" | "artistId" | "year" | "tags" | "hideGhosts">
}

/** Reads the Library filters of grid, list and showcase out of the URL. Folders reads `collection` its own way. */
export function parseLibraryUrlFilters(searchParams: URLSearchParams): LibraryUrlFilters {
  const search = searchParams.get("q") ?? ""
  const collection = searchParams.get("collection") || null
  const includeSubcollections = collection != null && searchParams.get("subcollections") === "1"
  const artistParam = searchParams.get("artist")
  const artist = artistParam === ARTIST_NONE || (artistParam != null && /^\d+$/.test(artistParam)) ? artistParam : null
  const year = searchParams.get("year") || null
  const tagNames = (searchParams.get("tags") ?? "").split(",").filter(Boolean)
  const hideGhosts = searchParams.get("hideGhosts") === "true"
  return {
    search,
    collection,
    includeSubcollections,
    artist,
    year,
    tagNames,
    hideGhosts,
    hasFilters: Boolean(search || collection || artist || year || tagNames.length > 0 || hideGhosts),
    key: JSON.stringify([search, collection, includeSubcollections, artist, year, tagNames.join(","), hideGhosts]),
    queryParams: {
      q: search || undefined,
      collectionId: collection ? Number(collection) : undefined,
      includeSubcollections: includeSubcollections || undefined,
      artistId: artist == null ? undefined : artist === ARTIST_NONE ? ARTIST_NONE : Number(artist),
      year: year ? Number(year) : undefined,
      tags: tagNames.length > 0 ? tagNames : undefined,
      hideGhosts: hideGhosts || undefined,
    },
  }
}

/** `?page=`: a whole number from 1; anything else is page 1. */
export function parsePageParam(value: string | null): number {
  return value && /^[1-9]\d*$/.test(value) ? Number(value) : 1
}

/** A copy of the params on `page`; page 1 has no param. */
export function withPageParam(params: URLSearchParams, page: number): URLSearchParams {
  const next = new URLSearchParams(params)
  if (page <= 1) next.delete("page")
  else next.set("page", String(page))
  return next
}
