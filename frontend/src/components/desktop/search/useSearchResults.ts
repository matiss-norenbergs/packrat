import { useEffect, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { BROWSE_PAGE, visibleNavPages } from "@/components/sidebar/navItems"
import { useArtists } from "@/hooks/useArtists"
import { useCollections } from "@/hooks/useCollections"
import { libraryQueryKey } from "@/hooks/useLibrary"
import { useLibrarySort } from "@/hooks/useLibrarySort"
import { useSettings } from "@/hooks/useSettings"
import { useTags } from "@/hooks/useTags"
import { fetchLibraryQuery } from "@/lib/api"
import type { LibraryQueryParams } from "@/types/api"

export const SEARCH_DEBOUNCE_MS = 250
const LIBRARY_RESULTS = 3
const NAME_RESULTS = 3
const RECENT_RESULTS = 5
/** The "Go to" shortcuts shown before anything is typed. */
const SHORTCUTS = ["/downloads", "/library", "/collections", "/browse", "/settings"]

function useDebounced(value: string, delayMs: number): string {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delayMs)
    return () => clearTimeout(timer)
  }, [value, delayMs])
  return debounced
}

// Names that start with the text come first, then the rest, each alphabetically.
function matchByName<T extends { name: string }>(list: T[] | undefined, query: string): T[] {
  if (!query) return []
  return (list ?? [])
    .filter((entry) => entry.name.toLowerCase().includes(query))
    .sort(
      (a, b) =>
        Number(!a.name.toLowerCase().startsWith(query)) - Number(!b.name.toLowerCase().startsWith(query)) ||
        a.name.localeCompare(b.name),
    )
    .slice(0, NAME_RESULTS)
}

function useSearchItems(params: LibraryQueryParams, enabled: boolean) {
  return useQuery({
    queryKey: [...libraryQueryKey, "query", params],
    queryFn: ({ signal }) => fetchLibraryQuery(params, signal, "no-store"),
    enabled,
    // Nothing searched for outlives the open list.
    gcTime: 0,
    refetchOnMount: "always",
    retry: 1,
  })
}

/** What the open search list shows for `text`. */
export function useSearchResults(text: string) {
  const typed = text.trim()
  const query = typed.toLowerCase()
  const debounced = useDebounced(typed, SEARCH_DEBOUNCE_MS)
  const { data: settings } = useSettings()
  const { sort, ready: sortReady } = useLibrarySort()
  const collections = useCollections()
  const artists = useArtists()
  const tags = useTags()

  // The Library page's own search and order, so these are the first of "See all".
  const current = typed !== "" && debounced === typed
  const library = useSearchItems(
    { q: debounced, sortKey: sort.key, sortDir: sort.dir, page: 1, pageSize: LIBRARY_RESULTS },
    current && sortReady,
  )
  const recent = useSearchItems({ sortKey: "lastWatchedAt", sortDir: "desc", page: 1, pageSize: RECENT_RESULTS }, typed === "")

  const pages = [...visibleNavPages(settings), BROWSE_PAGE]
  const lists = [collections, artists, tags]

  return {
    typed,
    pages: query
      ? pages.filter((page) => page.label.toLowerCase().includes(query))
      : SHORTCUTS.flatMap((to) => pages.filter((page) => page.to === to)),
    // Only ever the answer for the text in the box: while a newer one is on its way there is none.
    items: current ? (library.data?.items ?? []) : [],
    itemsPending: typed !== "" && (!current || library.isPending),
    itemsError: current && library.isError,
    retryItems: () => void library.refetch(),
    recent: (recent.data?.items ?? []).filter((item) => item.lastWatchedAt != null),
    recentPending: recent.isPending,
    recentError: recent.isError,
    retryRecent: () => void recent.refetch(),
    collections: matchByName(collections.data, query),
    artists: matchByName(artists.data, query),
    tags: matchByName(tags.data, query),
    namesPending: lists.some((list) => list.isPending),
    namesError: lists.some((list) => list.isError),
    retryNames: () => lists.forEach((list) => list.isError && void list.refetch()),
  }
}
