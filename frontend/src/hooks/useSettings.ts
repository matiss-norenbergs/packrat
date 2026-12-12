import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import {
  fetchAppVersion,
  fetchImageBackfillStatus,
  fetchSettings,
  fetchYtDlpVersion,
  getProxyStatus,
  rescanJellyfinLibrary,
  startImageBackfill,
  updateSettings,
  updateYtDlp,
} from "@/lib/api"
import type { UpdateSettingsRequest } from "@/types/api"

export const settingsQueryKey = ["settings"] as const

export function useSettings() {
  return useQuery({
    queryKey: settingsQueryKey,
    queryFn: fetchSettings,
  })
}

/**
 * `mutationKey` lets a caller find its own save while it is under way (useMutationState).
 * `quietSuccess` drops the "Settings saved" toast, for a control that shows its new state itself;
 * a failure is toasted either way.
 */
export function useUpdateSettings({ mutationKey, quietSuccess = false }: { mutationKey?: readonly string[]; quietSuccess?: boolean } = {}) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey,
    mutationFn: (payload: UpdateSettingsRequest) => updateSettings(payload),
    // The refetch is returned so the mutation stays pending until the cache holds the
    // stored values; a tab's per-call onSuccess then sees fresh data (see useSettingsDraft).
    onSuccess: () => {
      if (!quietSuccess) toast.success("Settings saved")
      return queryClient.invalidateQueries({ queryKey: settingsQueryKey })
    },
    onError: (err: Error) => toast.error(`Failed to save settings: ${err.message}`),
  })
}

export function useRescanJellyfinLibrary() {
  return useMutation({
    mutationFn: () => rescanJellyfinLibrary(),
    onSuccess: () => toast.success("Jellyfin library rescan triggered"),
    onError: (err: Error) => toast.error(`Rescan failed: ${err.message}`),
  })
}

export const appVersionQueryKey = ["app", "version"] as const

// staleTime: Infinity — the running binary's version can't change without a
// restart, so there's nothing to ever refetch this for.
export function useAppVersion({ enabled = true }: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: appVersionQueryKey,
    queryFn: fetchAppVersion,
    staleTime: Infinity,
    enabled,
  })
}

export const ytdlpVersionQueryKey = ["ytdlp", "version"] as const

export function useYtDlpVersion() {
  return useQuery({
    queryKey: ytdlpVersionQueryKey,
    queryFn: fetchYtDlpVersion,
    staleTime: 60 * 60 * 1000, // 1h — checking PyPI for a new release isn't time-sensitive
  })
}

// useProxyStatus backs the sidebar's proxy status dot — polled continuously
// (not gated behind a page being open) so the indicator reflects the
// proxy's live reachability even when nobody's looking at Settings.
export function useProxyStatus() {
  return useQuery({
    queryKey: ["proxy", "status"],
    queryFn: getProxyStatus,
    staleTime: 15_000,
    refetchInterval: 30_000,
  })
}

export function useUpdateYtDlp() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => updateYtDlp(),
    onSuccess: (data) => {
      if (data.warning) toast.warning(`yt-dlp updated to ${data.version}, but: ${data.warning}`)
      else toast.success(`yt-dlp updated to ${data.version}`)
      queryClient.invalidateQueries({ queryKey: ytdlpVersionQueryKey })
    },
    onError: (err: Error) => toast.error(`Update failed: ${err.message}`),
  })
}

export const imageBackfillStatusQueryKey = ["settings", "image-backfill"] as const

// Polls every 2s only while a run is in progress — cheap in-memory status
// read on the backend, and this is the only place in the app that needs a
// "is a background job still running" poll loop.
export function useImageBackfillStatus() {
  return useQuery({
    queryKey: imageBackfillStatusQueryKey,
    queryFn: fetchImageBackfillStatus,
    refetchInterval: (query) => (query.state.data?.running ? 2000 : false),
  })
}

export function useStartImageBackfill() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => startImageBackfill(),
    onSuccess: (data) => {
      queryClient.setQueryData(imageBackfillStatusQueryKey, data)
      toast.success("Image backfill started — this can take a while for a large library")
    },
    onError: (err: Error) => toast.error(`Failed to start image backfill: ${err.message}`),
  })
}
