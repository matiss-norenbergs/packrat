import type { Query, QueryClient, QueryKey } from "@tanstack/react-query"
import { collectionsQueryKey, libraryQueryKey } from "@/lib/queryKeys"

/**
 * Coalesced, visibility-aware invalidation for events that arrive in bursts (WebSocket events,
 * library mutations). Many requests inside one window turn into one `invalidateQueries` per key
 * group, with `refetchType: "active"` so only what is on screen refetches (the rest is just marked
 * stale and refetches when it is next used).
 *
 * - `schedule(keys)`: trailing window — the first call arms a timer and everything requested until
 *   it fires is flushed together, so the last event always lands within `WINDOW_MS`.
 * - `flushNow(keys)`: for the user's own mutations, which must show up at once; also flushes
 *   whatever was already pending, so nothing is invalidated twice.
 * - While the tab is hidden nothing refetches: the keys are remembered and flushed once when the
 *   tab becomes visible again.
 * - `schedule(keys, { staleBefore })`: a conditional refresh. Only queries whose data was last updated
 *   before that timestamp (or that have no data, or are in error) are invalidated; a query that was
 *   fetched since, or is fetching right now, is left alone. An unconditional request for the same key
 *   in the same window wins.
 */
export const INVALIDATION_WINDOW_MS = 1500

export interface ScheduleOptions {
  /** Epoch ms: skip queries whose data is newer than this (fresh data needs no refetch). */
  staleBefore?: number
}

export interface InvalidationScheduler {
  schedule(keys: readonly QueryKey[], options?: ScheduleOptions): void
  flushNow(keys?: readonly QueryKey[]): void
  /** Drops pending work and listeners (tests, unmount). */
  dispose(): void
}

function needsRefresh(query: Query, staleBefore: number): boolean {
  const { status, fetchStatus, dataUpdatedAt } = query.state
  if (fetchStatus === "fetching") return false // already on its way to fresh data; don't cancel it
  return status === "error" || dataUpdatedAt === 0 || dataUpdatedAt < staleBefore
}

export function createInvalidationScheduler(
  queryClient: QueryClient,
  windowMs = INVALIDATION_WINDOW_MS,
): InvalidationScheduler {
  // staleBefore = Infinity: unconditional.
  const pending = new Map<string, { key: QueryKey; staleBefore: number }>()
  let timer: ReturnType<typeof setTimeout> | null = null
  let listening = false

  const hidden = () => typeof document !== "undefined" && document.hidden

  const onVisibility = () => {
    if (!hidden()) flush()
  }
  const stopListening = () => {
    if (!listening) return
    listening = false
    document.removeEventListener("visibilitychange", onVisibility)
  }
  const clearTimer = () => {
    if (timer) clearTimeout(timer)
    timer = null
  }

  function flush() {
    clearTimer()
    if (hidden()) {
      // Still hidden (e.g. the window elapsed while the tab was in the background): wait for it.
      if (pending.size > 0 && !listening) {
        listening = true
        document.addEventListener("visibilitychange", onVisibility)
      }
      return
    }
    stopListening()
    const keys = [...pending.values()]
    pending.clear()
    for (const { key: queryKey, staleBefore } of keys) {
      void queryClient.invalidateQueries({
        queryKey,
        refetchType: "active",
        ...(staleBefore === Infinity ? {} : { predicate: (query: Query) => needsRefresh(query, staleBefore) }),
      })
    }
  }

  function add(keys: readonly QueryKey[], staleBefore = Infinity) {
    for (const key of keys) {
      const id = JSON.stringify(key)
      // The most demanding request wins, so a conditional one never weakens an unconditional one.
      pending.set(id, { key, staleBefore: Math.max(pending.get(id)?.staleBefore ?? -Infinity, staleBefore) })
    }
  }

  return {
    schedule(keys, options) {
      add(keys, options?.staleBefore)
      if (hidden()) {
        clearTimer()
        flush() // registers the visibility listener
        return
      }
      if (!timer) timer = setTimeout(flush, windowMs)
    },
    flushNow(keys = []) {
      add(keys)
      flush()
    },
    dispose() {
      clearTimer()
      stopListening()
      pending.clear()
    },
  }
}

const schedulers = new WeakMap<QueryClient, InvalidationScheduler>()

/** The one scheduler for a client — socket events and mutations share it so they coalesce together. */
export function getInvalidationScheduler(queryClient: QueryClient): InvalidationScheduler {
  let scheduler = schedulers.get(queryClient)
  if (!scheduler) {
    scheduler = createInvalidationScheduler(queryClient)
    schedulers.set(queryClient, scheduler)
  }
  return scheduler
}

/**
 * The library's content changed (items added, removed, moved, ghosted…): refresh the library queries
 * and the collections (their item counts and "has items" flags are derived from the library).
 * By default it runs at once (the user's own mutations); socket events pass `coalesce: true`.
 * `skipFresherThanMs` (coalesced only) leaves queries alone whose data is younger than that at call
 * time; used for the first socket open of a page, where a refetch of just-fetched lists is waste.
 */
export function invalidateLibraryContent(
  queryClient: QueryClient,
  options?: { coalesce?: boolean; skipFresherThanMs?: number },
) {
  const scheduler = getInvalidationScheduler(queryClient)
  const keys = [libraryQueryKey, collectionsQueryKey]
  if (options?.coalesce) {
    const skip = options.skipFresherThanMs
    scheduler.schedule(keys, skip === undefined ? undefined : { staleBefore: Date.now() - skip })
  } else scheduler.flushNow(keys)
}
