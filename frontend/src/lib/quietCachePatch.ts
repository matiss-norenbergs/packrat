import type { QueryClient, QueryFilters, QueryKey } from "@tanstack/react-query"

/**
 * Writes a live patch into cached queries WITHOUT making them look like fresh server data.
 *
 * `setQueryData` / `setQueriesData` (query-core v5) dispatch the `success` reducer, which sets
 * `dataUpdatedAt = now` and `isInvalidated = false`. For a patch that is not a server answer (a
 * playback-position autosave, a socket progress tick) that is wrong twice over: it wipes an
 * invalidation that is still waiting for a refetch, and it resets the entry's age, so a page that
 * mounts within `staleTime` skips the refetch and can show a stale list.
 *
 * Per matched query this:
 * - skips a query without data (the updater is never called; nothing is created);
 * - writes with `{ updatedAt: <old dataUpdatedAt> }`, so the entry keeps its age;
 * - if the query was invalidated, re-marks it with `invalidateQueries({ exact: true, refetchType: "none" })`,
 *   which only flips `isInvalidated` back and never fetches.
 *
 * A fetch in flight is left alone: a manual write does not touch `fetchStatus` and never cancels
 * it (its result then replaces the patch, as with plain `setQueryData`). A query in `error` with
 * data becomes `success` exactly as it would with `setQueryData`; it stays invalidated, so it still
 * refetches when next used.
 *
 * Returns the number of queries written.
 */
export function patchCachedQueriesQuietly<TData>(
  queryClient: QueryClient,
  filters: QueryFilters,
  updater: (old: TData) => TData,
): number {
  let written = 0
  for (const query of queryClient.getQueryCache().findAll(filters)) {
    const { data, dataUpdatedAt, isInvalidated } = query.state
    if (data === undefined) continue
    const queryKey: QueryKey = query.queryKey
    queryClient.setQueryData<TData>(queryKey, updater(data as TData), { updatedAt: dataUpdatedAt })
    if (isInvalidated) void queryClient.invalidateQueries({ queryKey, exact: true, refetchType: "none" })
    written++
  }
  return written
}
