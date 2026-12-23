import { useCallback, useContext, useLayoutEffect, useState } from "react"
import { UNSAFE_DataRouterContext, useSearchParams } from "react-router-dom"
import { parsePageParam, withPageParam } from "@/lib/libraryUrlFilters"

/**
 * The Library's page number, kept in `?page=` so leaving the Library and coming back keeps it. Changing it replaces the
 * history entry. While the Library is mounted a changed `resetKey` (filters, search, folder, sort) goes back to page 1;
 * on mount the URL's page stands. The key counts only once `ready`, so a saved sort that arrives after mount is the
 * first one seen, not a change.
 */
export function useLibraryPage(resetKey: string, ready: boolean): [page: number, setPage: (page: number) => void] {
  const [searchParams, setSearchParams] = useSearchParams()
  const router = useContext(UNSAFE_DataRouterContext)?.router
  const urlPage = parsePageParam(searchParams.get("page"))

  const [seen, setSeen] = useState<string | null>(ready ? resetKey : null)
  const changed = ready && seen != null && seen !== resetKey
  // Adopt the new key only once the URL has no page left, so the old page is never requested for the new key.
  if (ready && (seen == null || (changed && urlPage === 1))) setSeen(resetKey)

  const setPage = useCallback(
    (page: number) => {
      // The router's own location is current even while React has not rendered a navigation made a moment ago (the
      // toolbar changes sort and filters in one click), so that navigation is not undone.
      const current = router ? new URLSearchParams(router.state.location.search) : searchParams
      if (parsePageParam(current.get("page")) === page) return
      setSearchParams(withPageParam(current, page), { replace: true })
    },
    [router, searchParams, setSearchParams],
  )

  useLayoutEffect(() => {
    if (changed && urlPage > 1) setPage(1)
  }, [changed, urlPage, setPage])

  return [changed ? 1 : urlPage, setPage]
}
