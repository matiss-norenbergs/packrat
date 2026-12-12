import { useMutation, useQueries, useQuery, useQueryClient, type QueryClient, type UseQueryResult } from "@tanstack/react-query"
import { toast } from "sonner"
import {
  bulkUpdateLibraryItems,
  ApiError,
  acceptLibraryItemTrim,
  bulkAssignTags,
  bulkDeleteLibraryItemFiles,
  bulkDeleteLibraryItems,
  bulkDeleteLibraryNFO,
  bulkFetchLibraryThumbnails,
  bulkRedownloadLibraryItems,
  createGhostLibraryItem,
  deleteLibraryItem,
  deleteLibraryItemFile,
  deleteLibraryItemThumbnail,
  discardLibraryItemTrim,
  fetchLibraryFacets,
  fetchLibraryItem,
  fetchLibraryItemMetadataPreview,
  fetchLibraryItemNFO,
  fetchLibraryItemTrimFrames,
  fetchLibraryQuery,
  generateLibraryItemNFO,
  getFrameMatchStatus,
  moveLibraryItem,
  previewLibraryItemTrim,
  probeLibraryItemMetadata,
  fetchRedownloadPreview,
  quickGrabLibraryThumbnail,
  redownloadLibraryItem,
  redownloadLibraryItemFromUrl,
  redownloadLibraryThumbnail,
  refreshLibraryItemMetadata,
  scanMissingConfirmInfo,
  scanMissingLibraryFiles,
  setLibraryThumbnail,
  startFrameMatch,
  updateLibraryItemProgress,
} from "@/lib/api"
import type {
  BulkAssignTagsRequest,
  BulkDeleteLibraryItemFilesRequest,
  BulkDeleteLibraryItemsRequest,
  BulkDeleteNFORequest,
  BulkDeleteNFOResponse,
  BulkFetchLibraryThumbnailsRequest,
  BulkRedownloadLibraryItemsRequest,
  CreateGhostLibraryItemRequest,
  FrameMatchMode,
  LibraryItem,
  LibraryListResponse,
  LibraryQueryParams,
  MoveLibraryItemRequest,
  RedownloadOverwriteField,
  TrimPreviewRequest,
  UpdateLibraryItemRequest,
} from "@/types/api"
import { withSkippedNote } from "@/lib/bulkSkipped"
import { downloadsQueryKey, refreshDownloadsInBackground } from "./useDownloads"
import { tagsQueryKey } from "./useTags"

import { libraryQueryKey } from "@/lib/queryKeys"
import { invalidateLibraryContent } from "@/lib/queryInvalidation"
import { patchCachedQueriesQuietly } from "@/lib/quietCachePatch"

export { libraryQueryKey }
// The metadata preview re-runs yt-dlp against the item's source URL, so it must not sit under
// ["library"]: every library_changed/completed socket event invalidates that prefix.
export const libraryMetadataPreviewQueryKey = (id: number) => ["library-metadata-preview", id] as const
const libraryItemQueryKey = (id: number) => [...libraryQueryKey, "item", id] as const

// Retry transient failures, but not a 404 — a deleted/unknown item is a
// definitive answer, and retrying would hold the skeleton up for several
// seconds before the "doesn't exist" state shows.
const retryUnlessNotFound = (failureCount: number, err: Error) =>
  !(err instanceof ApiError && err.status === 404) && failureCount < 3

export function isLibraryItemNotFound(err: unknown): boolean {
  return err instanceof ApiError && err.status === 404
}

// Looks an item up in any already-cached library list (the sibling strip's
// collection query, a grid page, Continue Watching…) so navigating to an item
// that's already in memory can render it before its own request returns.
function findCachedLibraryItem(queryClient: QueryClient, id: number): LibraryItem | undefined {
  const lists = queryClient.getQueriesData<LibraryListResponse>({ queryKey: [...libraryQueryKey, "query"] })
  for (const [, list] of lists) {
    const found = list?.items.find((i) => i.id === id)
    if (found) return found
  }
  return undefined
}

// One item (GET /api/library/:id) — what the item detail pages use instead of
// fetching the whole library just to find one row. Sits under the "library"
// key prefix, so every mutation's invalidateQueries({ queryKey: libraryQueryKey })
// refreshes it too. `isLibraryItemNotFound(error)` distinguishes a missing/
// deleted item from a transient failure.
//
// placeholderData (not initialData) is deliberate: when the item is already in
// a cached list (clicking a sibling tile — the strip just fetched the whole
// collection), the page renders it immediately instead of a full-page
// skeleton, but the entry itself stays empty, so the request always still
// fires, the copy is never kept as authoritative, and a 404 for a deleted item
// ends in the error state (placeholder data isn't shown once the query errors)
// rather than being masked by the seed.
export function useLibraryItem(id: number) {
  const queryClient = useQueryClient()
  return useQuery({
    queryKey: libraryItemQueryKey(id),
    queryFn: ({ signal }) => fetchLibraryItem(id, signal),
    enabled: Number.isFinite(id),
    retry: retryUnlessNotFound,
    placeholderData: () => findCachedLibraryItem(queryClient, id),
  })
}

// Several single-item fetches in parallel (the compare player, capped at 6
// items). Results come back in `ids` order; an id that no longer exists is
// simply left out, same as it used to be silently dropped from the
// whole-library lookup.
function combineLibraryItems(results: UseQueryResult<LibraryItem>[]) {
  return {
    items: results.flatMap((r) => (r.data && !isLibraryItemNotFound(r.error) ? [r.data] : [])),
    isLoading: results.some((r) => r.isLoading),
  }
}

export function useLibraryItemsByIds(ids: number[]) {
  return useQueries({
    queries: ids.map((id) => ({
      queryKey: libraryItemQueryKey(id),
      queryFn: ({ signal }) => fetchLibraryItem(id, signal),
      retry: retryUnlessNotFound,
    })),
    combine: combineLibraryItems,
  })
}

// How long an unobserved list stays cached. A list is thousands of items (8 to 16 MB of JSON for a
// big library, parsed into ~0.6 KB/item of heap) and every folder and search is its own entry, so the
// 5-minute default would hold each one long after the user left. A minute still serves a quick trip
// to an item page and back (and the item page's placeholder lookup) without a reload.
export const LIBRARY_LIST_GC_TIME_MS = 60_000

// Server-side search/filter/sort/(optional) pagination for the Library
// page's grid and folder views — replaces fetching everything and filtering
// client-side. `enabled` defaults to true; BulkAssignTagsDialog passes false
// until it actually opens, so resolving a whole-collection selection doesn't
// fire a query on every checkbox click.
export function useLibraryQuery(params: LibraryQueryParams, enabled = true) {
  return useQuery({
    queryKey: [...libraryQueryKey, "query", params],
    queryFn: ({ signal }) => fetchLibraryQuery(params, signal),
    enabled,
    gcTime: LIBRARY_LIST_GC_TIME_MS,
  })
}

// Distinct filter values (currently just years) computed over the whole
// library — used by pickers that need every possible value regardless of
// whatever page/folder/search is currently active.
export function useLibraryFacets() {
  return useQuery({
    queryKey: [...libraryQueryKey, "facets"],
    queryFn: ({ signal }) => fetchLibraryFacets(signal),
  })
}

export function useDeleteLibraryItem() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, deleteFiles }: { id: number; deleteFiles: boolean }) => deleteLibraryItem(id, deleteFiles),
    onSuccess: () => {
      toast.success("Removed from library")
      invalidateLibraryContent(queryClient)
      // Deleting the last item carrying a tag drops that tag's usageCount to
      // 0 — the reveal-all button (and the tag picker) need the fresh count.
      queryClient.invalidateQueries({ queryKey: tagsQueryKey })
    },
    onError: (err: Error) => toast.error(`Failed to delete: ${err.message}`),
  })
}

export function useCreateGhostLibraryItem() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (payload: CreateGhostLibraryItemRequest) => createGhostLibraryItem(payload),
    onSuccess: () => {
      toast.success("Item added")
      invalidateLibraryContent(queryClient)
    },
    onError: (err: Error) => toast.error(`Failed to add item: ${err.message}`),
  })
}

export function useDeleteLibraryItemFile() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, deleteThumbnail }: { id: number; deleteThumbnail: boolean }) => deleteLibraryItemFile(id, deleteThumbnail),
    onSuccess: () => {
      toast.success("File deleted")
      invalidateLibraryContent(queryClient)
    },
    onError: (err: Error) => toast.error(`Failed to delete file: ${err.message}`),
  })
}

export function useDeleteLibraryItemThumbnail() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: number) => deleteLibraryItemThumbnail(id),
    onSuccess: () => {
      toast.success("Thumbnail deleted")
      queryClient.invalidateQueries({ queryKey: libraryQueryKey })
    },
    onError: (err: Error) => toast.error(`Failed to delete thumbnail: ${err.message}`),
  })
}

// onNeedsConfirm is called (instead of showing an error toast) when the server refuses a scan that
// would turn a large share of the library into ghosts; call mutate({ confirm: true }) to go ahead.
export function useScanMissingLibraryFiles(options?: { onNeedsConfirm?: (info: { scanned: number; wouldClear: number }) => void }) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (vars?: { confirm?: boolean }) => scanMissingLibraryFiles(vars?.confirm === true),
    onSuccess: (result) => {
      const unreadable = result.unreadable ?? 0
      const unreadableNote = unreadable > 0 ? ` · ${unreadable} could not be checked (left unchanged)` : ""
      toast.success(
        (result.missing.length > 0
          ? `Found ${result.missing.length} missing file(s), marked as ghosts`
          : `No missing files found (${result.scanned} checked)`) + unreadableNote,
      )
      invalidateLibraryContent(queryClient)
    },
    onError: (err: Error) => {
      const info = scanMissingConfirmInfo(err)
      if (info && options?.onNeedsConfirm) {
        options.onNeedsConfirm(info)
        return
      }
      toast.error(`Scan failed: ${err.message}`)
    },
  })
}

export function useUpdateLibraryItem() {
  const queryClient = useQueryClient()
  return useMutation({
    // A single edit is a one-element bulk update; the item's own result carries its failure.
    mutationFn: async ({ id, payload }: { id: number; payload: UpdateLibraryItemRequest }) => {
      const { results } = await bulkUpdateLibraryItems([{ id, changes: payload }])
      const result = results[0]
      if (!result?.ok) throw new Error(result?.error ?? "update failed")
    },
    onSuccess: () => {
      toast.success("Saved")
      invalidateLibraryContent(queryClient)
      // The edit dialog's tags field can add/remove tags on this item,
      // changing usageCount — the reveal-all button (and the tag picker)
      // need the fresh count, not just this one item's own blurred flag.
      queryClient.invalidateQueries({ queryKey: tagsQueryKey })
    },
    onError: (err: Error) => toast.error(`Failed to save: ${err.message}`),
  })
}

// Fires every few seconds during video playback (see usePlaybackProgress),
// so unlike the other mutations here it deliberately skips the toast and
// invalidateQueries — a toast per autosave would be obnoxious, and
// invalidating the library queries on every tick would force refetches
// while the same item is still playing. Patching the cached entries directly
// keeps the Browse page's "Continue Watching" row correct next time it
// mounts without any of that. The patch is written with
// patchCachedQueriesQuietly: a plain setQueryData would make each entry look
// freshly fetched (age reset, pending invalidation cleared), so a
// library_changed that arrived while the video played would be lost and the
// Library could show a stale list on the way back.
export function useUpdateLibraryProgress() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, positionSeconds }: { id: number; positionSeconds: number }) =>
      updateLibraryItemProgress(id, { positionSeconds }),
    onSuccess: (_data, { id, positionSeconds }) => {
      const lastWatchedAt = new Date().toISOString()
      const patch = (item: LibraryItem) =>
        item.id === id ? { ...item, playbackPositionSeconds: positionSeconds, lastWatchedAt } : item
      // Exact match for the single-item entry (useLibraryItem).
      patchCachedQueriesQuietly<LibraryItem>(queryClient, { queryKey: libraryItemQueryKey(id), exact: true }, patch)
      // Prefix match for every useLibraryQuery cache entry
      // (LibraryListResponse shape, e.g. Browse's Continue Watching row) —
      // scoped to the "query" sub-key specifically so this doesn't also try
      // (and fail) to patch differently-shaped entries like
      // useLibraryItemNFO's, which share the "library" key prefix too.
      patchCachedQueriesQuietly<LibraryListResponse>(queryClient, { queryKey: [...libraryQueryKey, "query"] }, (old) => ({
        ...old,
        items: old.items.map(patch),
      }))
    },
  })
}

export function useBulkAssignTags() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (payload: BulkAssignTagsRequest) => bulkAssignTags(payload),
    onSuccess: (result) => {
      const message = `Tags updated on ${result.updated} ${result.updated === 1 ? "file" : "files"}`
      if (result.updated === 0 && result.skippedDownloading > 0) toast.warning(withSkippedNote("No tags updated", result.skippedDownloading))
      else toast.success(withSkippedNote(message, result.skippedDownloading))
      queryClient.invalidateQueries({ queryKey: libraryQueryKey })
      queryClient.invalidateQueries({ queryKey: tagsQueryKey })
    },
    onError: (err: Error) => toast.error(`Failed to update tags: ${err.message}`),
  })
}

export function useBulkDeleteLibraryItems() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (payload: BulkDeleteLibraryItemsRequest) => bulkDeleteLibraryItems(payload),
    onSuccess: (result) => {
      toast.success(`Deleted ${result.deleted} ${result.deleted === 1 ? "file" : "files"}`)
      invalidateLibraryContent(queryClient)
      queryClient.invalidateQueries({ queryKey: tagsQueryKey })
    },
    onError: (err: Error) => toast.error(`Failed to delete: ${err.message}`),
  })
}

export function useBulkDeleteLibraryItemFiles() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (payload: BulkDeleteLibraryItemFilesRequest) => bulkDeleteLibraryItemFiles(payload),
    onSuccess: (result) => {
      toast.success(withSkippedNote(`Deleted ${result.deleted} ${result.deleted === 1 ? "file" : "files"}`, result.skippedDownloading))
      invalidateLibraryContent(queryClient)
    },
    onError: (err: Error) => toast.error(`Failed to delete: ${err.message}`),
  })
}

export function useBulkRedownloadLibraryItems() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (payload: BulkRedownloadLibraryItemsRequest) => bulkRedownloadLibraryItems(payload),
    onSuccess: (result) => {
      toast.success(withSkippedNote(`Queued ${result.queued} ${result.queued === 1 ? "download" : "downloads"}`, result.skippedDownloading))
      queryClient.invalidateQueries({ queryKey: downloadsQueryKey })
      if (result.queued > 0) refreshDownloadsInBackground(queryClient)
    },
    onError: (err: Error) => toast.error(`Failed to queue downloads: ${err.message}`),
  })
}

export function useBulkFetchLibraryThumbnails() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (payload: BulkFetchLibraryThumbnailsRequest) => bulkFetchLibraryThumbnails(payload),
    onSuccess: (result) => {
      toast.success(withSkippedNote(`Fetched ${result.fetched} ${result.fetched === 1 ? "thumbnail" : "thumbnails"}`, result.skippedDownloading))
      queryClient.invalidateQueries({ queryKey: libraryQueryKey })
    },
    onError: (err: Error) => toast.error(`Failed to fetch thumbnails: ${err.message}`),
  })
}

export function useMoveLibraryItem() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, payload }: { id: number; payload: MoveLibraryItemRequest }) => moveLibraryItem(id, payload),
    onSuccess: () => {
      toast.success("Moved")
      invalidateLibraryContent(queryClient)
    },
    onError: (err: Error) => toast.error(`Failed to move: ${err.message}`),
  })
}

export function useRefreshLibraryItemMetadata() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: number) => refreshLibraryItemMetadata(id),
    onSuccess: () => {
      toast.success("Metadata refreshed")
      queryClient.invalidateQueries({ queryKey: libraryQueryKey })
    },
    onError: (err: Error) => toast.error(`Failed to refresh metadata: ${err.message}`),
  })
}

// Read-only ffprobe pass over the item's actual file — no query invalidation
// needed since nothing is persisted; the caller decides what to do with the
// result (EditLibraryItemDialog's rescan-confirm prompt).
export function useProbeLibraryItemMetadata() {
  return useMutation({
    mutationFn: (id: number) => probeLibraryItemMetadata(id),
    onError: (err: Error) => toast.error(`Failed to rescan file: ${err.message}`),
  })
}

// Generates a trimmed preview file — nothing persisted, no query
// invalidation needed. The caller (TrimLibraryItemDialog) holds onto the
// result to drive the Original/Preview playback toggle and the Accept step.
export function usePreviewLibraryItemTrim() {
  return useMutation({
    mutationFn: ({ id, payload }: { id: number; payload: TrimPreviewRequest }) => previewLibraryItemTrim(id, payload),
    onError: (err: Error) => toast.error(`Failed to generate trim preview: ${err.message}`),
  })
}

export function useAcceptLibraryItemTrim() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, previewPath }: { id: number; previewPath: string }) => acceptLibraryItemTrim(id, previewPath),
    onSuccess: () => {
      toast.success("Trim applied")
      queryClient.invalidateQueries({ queryKey: libraryQueryKey })
    },
    onError: (err: Error) => toast.error(`Failed to apply trim: ${err.message}`),
  })
}

// No success toast/query invalidation — this also fires silently (fire and
// forget) when the dialog closes without an explicit Accept, and nothing
// persisted actually changed for either case.
export function useDiscardLibraryItemTrim() {
  return useMutation({
    mutationFn: ({ id, previewPath }: { id: number; previewPath: string }) => discardLibraryItemTrim(id, previewPath),
    onError: (err: Error) => toast.error(`Failed to discard trim preview: ${err.message}`),
  })
}

// On-demand, not a query keyed on the window — the [start, end) window
// changes continuously as the user adjusts the trim points, so there's no
// stable cache key worth keying a useQuery on. Fired only when the frame
// picker dialog opens for a given boundary.
export function useLibraryItemTrimFrames() {
  return useMutation({
    mutationFn: ({ id, start, end }: { id: number; start: number; end: number }) => fetchLibraryItemTrimFrames(id, start, end),
    onError: (err: Error) => toast.error(`Failed to load frames: ${err.message}`),
  })
}

export function useRedownloadLibraryItem() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: number) => redownloadLibraryItem(id),
    onSuccess: () => {
      toast.success("Redownload queued")
      queryClient.invalidateQueries({ queryKey: downloadsQueryKey })
      refreshDownloadsInBackground(queryClient)
    },
    onError: (err: Error) => toast.error(`Failed to redownload: ${err.message}`),
  })
}

// On-demand, not a query — the candidate URL changes per keystroke/submit
// in the Redownload-from-different-URL dialog, so there's no stable cache
// key worth using (same precedent as useLibraryItemTrimFrames).
export function useRedownloadPreview() {
  return useMutation({
    mutationFn: ({ id, url }: { id: number; url: string }) => fetchRedownloadPreview(id, url),
    onError: (err: Error) => toast.error(`Failed to load preview: ${err.message}`),
  })
}

export function useRedownloadLibraryItemFromUrl() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, url, overwriteFields }: { id: number; url: string; overwriteFields: RedownloadOverwriteField[] }) =>
      redownloadLibraryItemFromUrl(id, url, overwriteFields),
    onSuccess: () => {
      toast.success("Redownload queued")
      queryClient.invalidateQueries({ queryKey: downloadsQueryKey })
      refreshDownloadsInBackground(queryClient)
    },
    onError: (err: Error) => toast.error(`Failed to redownload: ${err.message}`),
  })
}

export function useRedownloadLibraryThumbnail() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: number) => redownloadLibraryThumbnail(id),
    onSuccess: () => {
      toast.success("Thumbnail redownloaded")
      queryClient.invalidateQueries({ queryKey: libraryQueryKey })
    },
    onError: (err: Error) => toast.error(`Failed to redownload thumbnail: ${err.message}`),
  })
}

export function useQuickGrabLibraryThumbnail() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: number) => quickGrabLibraryThumbnail(id),
    onSuccess: () => {
      toast.success("Thumbnail grabbed")
      queryClient.invalidateQueries({ queryKey: libraryQueryKey })
    },
    onError: (err: Error) => toast.error(`Failed to grab thumbnail: ${err.message}`),
  })
}

export function useLibraryItemMetadataPreview(id: number, enabled: boolean) {
  return useQuery({
    queryKey: libraryMetadataPreviewQueryKey(id),
    queryFn: () => fetchLibraryItemMetadataPreview(id),
    enabled,
    staleTime: 0,
    gcTime: 0,
    retry: false,
  })
}

export function useGenerateLibraryItemNFO() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: number) => generateLibraryItemNFO(id),
    onSuccess: (_data, id) => {
      toast.success("NFO file generated")
      // nfoExists on the library list is now stale, and the content dialog
      // (if it's ever reopened) shouldn't serve a cached pre-generation
      // 404/old body.
      queryClient.invalidateQueries({ queryKey: libraryQueryKey })
      queryClient.invalidateQueries({ queryKey: ["library", id, "nfo"] })
    },
    onError: (err: Error) => toast.error(`Failed to generate NFO: ${err.message}`),
  })
}

export function useLibraryItemNFO(id: number, enabled: boolean) {
  return useQuery({
    queryKey: ["library", id, "nfo"],
    queryFn: () => fetchLibraryItemNFO(id),
    enabled,
    staleTime: 0,
    gcTime: 0,
    retry: false,
  })
}

// The one "delete NFO" mutation, for a selection or a single item (a list of one).
export function useBulkDeleteLibraryNFO() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (payload: BulkDeleteNFORequest) => bulkDeleteLibraryNFO(payload),
    onSuccess: (result) => toast.success(deletedNfoMessage(result)),
    onError: (err: Error) => toast.error(`Failed to delete NFO files: ${err.message}`),
    // A failed request may still have changed something (a sidecar that could not be removed is reported after the
    // others are gone). The ["library"] prefix also covers each item's cached NFO contents.
    onSettled: () => invalidateLibraryContent(queryClient),
  })
}

function deletedNfoMessage({ deleted, noneFound, skipped, flagDisabled }: BulkDeleteNFOResponse): string {
  const notes = [noneFound > 0 && `${noneFound} had none`, skipped > 0 && `${skipped} skipped`].filter(Boolean)
  let message = `Deleted ${deleted} NFO ${deleted === 1 ? "file" : "files"}`
  if (notes.length > 0) message += ` (${notes.join(", ")})`
  if (flagDisabled > 0) message += `. Generate NFO turned off for ${flagDisabled}`
  return message
}

export function useSetLibraryThumbnail() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, imageBase64 }: { id: number; imageBase64: string }) => setLibraryThumbnail(id, imageBase64),
    onSuccess: () => {
      toast.success("Thumbnail updated")
      queryClient.invalidateQueries({ queryKey: libraryQueryKey })
    },
    onError: (err: Error) => toast.error(`Failed to set thumbnail: ${err.message}`),
  })
}

// useStartFrameMatch kicks off the background scan and hands back a job ID
// — the actual matching (useFrameMatchStatus) is a separate poll, since a
// single match routinely takes tens of seconds to a couple of minutes, far
// too long for a normal request/response mutation.
export function useStartFrameMatch() {
  return useMutation({
    mutationFn: ({ id, mode }: { id: number; mode: FrameMatchMode }) => startFrameMatch(id, mode),
    onError: (err: Error) => toast.error(`Couldn't start matching: ${err.message}`),
  })
}

// useFrameMatchStatus polls a running match job every 2s until it reaches a
// terminal state — jobId is null before a match has been started (and the
// query stays disabled), so callers can unconditionally call this hook.
export function useFrameMatchStatus(jobId: string | null) {
  return useQuery({
    queryKey: ["frame-match", jobId],
    queryFn: () => getFrameMatchStatus(jobId!),
    enabled: jobId != null,
    refetchInterval: (query) => (query.state.data?.state === "running" ? 2000 : false),
  })
}
