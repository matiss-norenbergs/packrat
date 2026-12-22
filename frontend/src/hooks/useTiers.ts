import { useMutation, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { bulkDeleteTiers, bulkGenerateTiers, deleteTiers } from "@/lib/api"
import { invalidateLibraryContent } from "@/lib/queryInvalidation"
import { TIERS_TOAST_ID } from "@/lib/tiersProgress"
import type { GenerateTiersResult } from "@/types/api"

// What a request queued and left out. The run's progress and outcome arrive over the socket.
function announceQueued(r: GenerateTiersResult) {
  const left = [
    r.skippedExisting ? `${r.skippedExisting} already generated` : "",
    r.skippedTooSmall ? `${r.skippedTooSmall} too small` : "",
    r.skippedIneligible + r.skippedDownloading ? `${r.skippedIneligible + r.skippedDownloading} not eligible` : "",
  ].filter(Boolean)
  const suffix = left.length > 0 ? ` Skipped: ${left.join(", ")}.` : ""
  if (r.queued === 0) toast.info(`No lower resolutions to generate.${suffix}`)
  else {
    toast.loading("Generating lower resolutions…", { id: TIERS_TOAST_ID })
    if (suffix) toast.info(suffix.trim())
  }
}

export function useGenerateTiers() {
  return useMutation({
    mutationFn: bulkGenerateTiers,
    onSuccess: announceQueued,
    onError: (err: Error) => toast.error(`Failed to generate lower resolutions: ${err.message}`),
  })
}

export function useDeleteTiers() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: deleteTiers,
    onSuccess: () => {
      toast.success("Lower resolutions deleted")
      invalidateLibraryContent(queryClient)
    },
    onError: (err: Error) => toast.error(`Failed to delete the lower resolutions: ${err.message}`),
  })
}

export function useBulkDeleteTiers() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: bulkDeleteTiers,
    onSuccess: ({ deleted }) => {
      toast.success(`Deleted ${deleted} lower-resolution file${deleted === 1 ? "" : "s"}`)
      invalidateLibraryContent(queryClient)
    },
    onError: (err: Error) => toast.error(`Failed to delete lower resolutions: ${err.message}`),
  })
}
