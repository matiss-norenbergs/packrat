import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { bulkDeleteWaveforms, bulkGenerateWaveforms, deleteWaveform, fetchWaveform, generateWaveform } from "@/lib/api"
import { invalidateLibraryContent } from "@/lib/queryInvalidation"
import { WAVEFORM_TOAST_ID } from "@/lib/waveformProgress"
import type { GenerateWaveformsResult, LibraryItem } from "@/types/api"

// Not under ["library"]: every library change invalidates that prefix, and peaks only change with their path.
export const waveformQueryKey = (id: number, path: string | null) => ["waveform", id, path] as const

/**
 * The peaks to draw on an item's seek bar, or undefined. Fetches nothing for an item without a waveform, or while
 * `enabled` is false (a locked private item). Cached by item id and waveform path, so a regenerated waveform is
 * fetched again and a deleted or invalidated one disappears as soon as the item itself refetches.
 */
export function useWaveform(item: Pick<LibraryItem, "id" | "hasWaveform" | "waveformPath">, enabled = true): number[] | undefined {
  const wanted = enabled && !!item.hasWaveform
  const { data } = useQuery({
    queryKey: waveformQueryKey(item.id, item.waveformPath),
    queryFn: ({ signal }) => fetchWaveform(item.id, signal),
    enabled: wanted,
    staleTime: Infinity,
    // A 404 is a definitive answer (deleted meanwhile); the bar just stays plain.
    retry: false,
  })
  return wanted && data && data.peaks.length > 0 ? data.peaks : undefined
}

// What a request queued and left out. The run's progress and outcome arrive over the socket.
function announceQueued(result: GenerateWaveformsResult) {
  if (result.reason) {
    toast.info(`Waveform skipped: ${result.reason}`)
    return
  }
  const left = [
    result.skippedExisting ? `${result.skippedExisting} already had one` : "",
    result.skippedIneligible ? `${result.skippedIneligible} not eligible` : "",
  ].filter(Boolean)
  const suffix = left.length > 0 ? ` Skipped: ${left.join(", ")}.` : ""
  if (result.queued === 0) toast.info(`No waveforms to generate.${suffix}`)
  else toast.success(`Queued ${result.queued} waveform${result.queued === 1 ? "" : "s"}.${suffix}`)
}

export function useGenerateWaveform() {
  return useMutation({
    mutationFn: generateWaveform,
    onSuccess: (result) => {
      // A single queued item needs no extra toast: the progress one follows.
      if (result.queued === 0) announceQueued(result)
      else toast.loading("Generating waveform…", { id: WAVEFORM_TOAST_ID })
    },
    onError: (err: Error) => toast.error(`Failed to generate the waveform: ${err.message}`),
  })
}

export function useBulkGenerateWaveforms() {
  return useMutation({
    mutationFn: bulkGenerateWaveforms,
    onSuccess: announceQueued,
    onError: (err: Error) => toast.error(`Failed to generate waveforms: ${err.message}`),
  })
}

export function useDeleteWaveform() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: deleteWaveform,
    onSuccess: () => {
      toast.success("Waveform deleted")
      invalidateLibraryContent(queryClient)
    },
    onError: (err: Error) => toast.error(`Failed to delete the waveform: ${err.message}`),
  })
}

export function useBulkDeleteWaveforms() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: bulkDeleteWaveforms,
    onSuccess: ({ deleted }) => {
      toast.success(`Deleted ${deleted} waveform${deleted === 1 ? "" : "s"}`)
      invalidateLibraryContent(queryClient)
    },
    onError: (err: Error) => toast.error(`Failed to delete waveforms: ${err.message}`),
  })
}
