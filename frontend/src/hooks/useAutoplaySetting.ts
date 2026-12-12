import { useMutationState, useQueryClient, type QueryClient } from "@tanstack/react-query"
import { useBrowsePrefs } from "@/hooks/useBrowsePrefs"
import { settingsQueryKey, useSettings, useUpdateSettings } from "@/hooks/useSettings"
import { isBrowseOnlyApp } from "@/lib/appMode"
import type { Settings, UpdateSettingsRequest } from "@/types/api"

const SAVE_KEY = ["settings", "autoplay"] as const

// One save at a time. Kept per QueryClient rather than in the component: the menu that asked for
// the save unmounts when it closes, and reopening it must not start a second, racing one.
const saving = new WeakSet<QueryClient>()

/**
 * Autoplay as the player's settings menu shows and changes it. The web UI and the desktop app save
 * the server setting `libraryAutoplay` (the one in Settings → Library); the Android app only ever
 * writes this device's override (see useBrowsePrefs).
 *
 * A save shows at once and is undone if it fails. A toggle made while one is still being saved
 * (until the settings are read back) is ignored.
 */
export function useAutoplaySetting() {
  const queryClient = useQueryClient()
  const { data: settings } = useSettings()
  const { autoplay, setAutoplay } = useBrowsePrefs()
  // The switch itself shows the result, so only a failure is worth a toast over the player.
  const updateSettings = useUpdateSettings({ mutationKey: SAVE_KEY, quietSuccess: true })
  // The value on its way to the server. A refetch made while it is still saving (a newly opened
  // menu makes one) can bring back the old value, so this one is shown until the save is over.
  const pending = useMutationState({
    filters: { mutationKey: SAVE_KEY, status: "pending" },
    select: (mutation) => (mutation.state.variables as UpdateSettingsRequest | undefined)?.libraryAutoplay,
  }).at(-1)

  const show = (libraryAutoplay: boolean) =>
    queryClient.setQueryData<Settings>(settingsQueryKey, (old) => old && { ...old, libraryAutoplay })

  const save = async (next: boolean) => {
    if (saving.has(queryClient)) return
    saving.add(queryClient)
    try {
      // A refetch already under way would bring the old value back over the new one.
      await queryClient.cancelQueries({ queryKey: settingsQueryKey })
      show(next)
      try {
        // Resolves once the settings have been refetched; useUpdateSettings toasts a failure.
        await updateSettings.mutateAsync({ libraryAutoplay: next })
      } catch {
        show(!next)
        await queryClient.invalidateQueries({ queryKey: settingsQueryKey })
      }
    } finally {
      saving.delete(queryClient)
    }
  }

  const toggle = (next: boolean) => {
    if (isBrowseOnlyApp()) setAutoplay(next)
    // Until the settings have loaded there is no known value to flip.
    else if (settings) void save(next)
  }

  return { autoplay: pending ?? autoplay, toggle }
}
