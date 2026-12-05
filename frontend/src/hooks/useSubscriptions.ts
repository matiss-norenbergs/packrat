import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import {
  bulkAddSubscriptionEntries,
  checkSubscriptionNow,
  createSubscription,
  bulkDeleteSubscriptions,
  linkSubscriptionEntry,
  listSubscriptionEntries,
  listSubscriptions,
  bulkMarkSubscriptionEntriesSeen,
  bulkUnlinkSubscriptionEntries,
  updateSubscription,
} from "@/lib/api"
import { libraryQueryKey } from "./useLibrary"
import { downloadsQueryKey, refreshDownloadsInBackground } from "./useDownloads"
import type { AddSubscriptionEntryMode, CreateSubscriptionRequest, UpdateSubscriptionRequest } from "@/types/api"

export const subscriptionsQueryKey = ["subscriptions"] as const

export function useSubscriptions() {
  return useQuery({
    queryKey: subscriptionsQueryKey,
    queryFn: listSubscriptions,
  })
}

export function useCreateSubscription() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (payload: CreateSubscriptionRequest) => createSubscription(payload),
    onSuccess: () => {
      toast.success("Subscription added")
      queryClient.invalidateQueries({ queryKey: subscriptionsQueryKey })
    },
    onError: (err: Error) => toast.error(`Failed to add subscription: ${err.message}`),
  })
}

export function useUpdateSubscription() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, payload }: { id: number; payload: UpdateSubscriptionRequest }) => updateSubscription(id, payload),
    onSuccess: () => {
      toast.success("Subscription updated")
      queryClient.invalidateQueries({ queryKey: subscriptionsQueryKey })
    },
    onError: (err: Error) => toast.error(`Failed to update subscription: ${err.message}`),
  })
}

// Deletes the given subscriptions in one all-or-nothing request (one id for a single row).
export function useBulkDeleteSubscriptions() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (ids: number[]) => bulkDeleteSubscriptions(ids),
    onSuccess: ({ deleted }) => {
      toast.success(`Removed ${deleted} subscription${deleted === 1 ? "" : "s"}`)
      queryClient.invalidateQueries({ queryKey: subscriptionsQueryKey })
    },
    onError: (err: Error) => toast.error(`Failed to remove: ${err.message}`),
  })
}

export function useCheckSubscriptionNow() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: number) => checkSubscriptionNow(id),
    onSuccess: (result) => {
      toast.success(result.newItemsFound > 0 ? `Found ${result.newItemsFound} new item(s)` : "Up to date — nothing new")
      queryClient.invalidateQueries({ queryKey: subscriptionsQueryKey })
    },
    onError: (err: Error) => toast.error(`Check failed: ${err.message}`),
  })
}

// Same aggregation approach as useBulkDeleteSubscriptions — no bulk-check
// route exists, so this fires the per-id check concurrently for every
// selected subscription and sums the new-item counts into one toast.
export function useBulkCheckSubscriptionsNow() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (ids: number[]) => Promise.all(ids.map((id) => checkSubscriptionNow(id))),
    onSuccess: (results) => {
      const total = results.reduce((sum, r) => sum + r.newItemsFound, 0)
      toast.success(total > 0 ? `Found ${total} new item(s)` : "Up to date — nothing new")
      queryClient.invalidateQueries({ queryKey: subscriptionsQueryKey })
    },
    onError: (err: Error) => toast.error(`Check failed: ${err.message}`),
  })
}

export function useSubscriptionEntries(subscriptionId: number, enabled: boolean) {
  return useQuery({
    queryKey: [...subscriptionsQueryKey, subscriptionId, "entries"],
    queryFn: () => listSubscriptionEntries(subscriptionId),
    enabled,
  })
}

// "Add as ghost" / "Queue download" for the given entries (one source id for a single row).
// Each entry is handled on its own, so the request can succeed while some entries failed: the
// success toast counts the ones that went through and a second toast reports the rest.
export function useBulkAddSubscriptionEntries() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({
      subscriptionId,
      sourceIds,
      mode,
    }: {
      subscriptionId: number
      sourceIds: string[]
      mode: AddSubscriptionEntryMode
    }) => bulkAddSubscriptionEntries(subscriptionId, sourceIds, mode),
    onSuccess: ({ results, succeeded, failed }, { subscriptionId, mode }) => {
      if (succeeded > 0) toast.success(`${mode === "ghost" ? "Added" : "Queued"} ${succeeded} item${succeeded === 1 ? "" : "s"}`)
      if (failed > 0) {
        const first = results.find((r) => !r.ok)?.error
        toast.error(`${failed} item${failed === 1 ? "" : "s"} failed${first ? `: ${first}` : ""}`)
      }
      // Acting on an entry also marks it seen server-side, so the Subscriptions table's unseen
      // count needs to refresh too, not just the entries list.
      queryClient.invalidateQueries({ queryKey: subscriptionsQueryKey })
      queryClient.invalidateQueries({ queryKey: [...subscriptionsQueryKey, subscriptionId, "entries"] })
      queryClient.invalidateQueries({ queryKey: libraryQueryKey })
      queryClient.invalidateQueries({ queryKey: downloadsQueryKey })
      if (mode === "download" && succeeded > 0) refreshDownloadsInBackground(queryClient)
    },
    onError: (err: Error) => toast.error(`Failed to add items: ${err.message}`),
  })
}

// No success toast, deliberately — dismissing entries in the Known Items dialog shouldn't spam
// toasts the way a one-off action like "Check now" does.
export function useBulkMarkSubscriptionEntriesSeen() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ subscriptionId, sourceIds }: { subscriptionId: number; sourceIds: string[] }) =>
      bulkMarkSubscriptionEntriesSeen(subscriptionId, sourceIds),
    onSuccess: (_data, { subscriptionId }) => {
      queryClient.invalidateQueries({ queryKey: subscriptionsQueryKey })
      queryClient.invalidateQueries({ queryKey: [...subscriptionsQueryKey, subscriptionId, "entries"] })
    },
    onError: (err: Error) => toast.error(`Failed to mark seen: ${err.message}`),
  })
}

// Backs the "Known items" dialog's "Link to library item…" action —
// single-entry only (there's no sensible bulk target to link a whole
// selection to), unlike the other row actions here.
export function useLinkSubscriptionEntry() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ subscriptionId, sourceId, libraryItemId }: { subscriptionId: number; sourceId: string; libraryItemId: number }) =>
      linkSubscriptionEntry(subscriptionId, sourceId, libraryItemId),
    onSuccess: (_data, { subscriptionId }) => {
      toast.success("Linked")
      queryClient.invalidateQueries({ queryKey: subscriptionsQueryKey })
      queryClient.invalidateQueries({ queryKey: [...subscriptionsQueryKey, subscriptionId, "entries"] })
    },
    onError: (err: Error) => toast.error(`Failed to link: ${err.message}`),
  })
}

// Unlink is a pure "clear," so — unlike Link — it composes fine as a bulk action (one source id
// for a single row).
export function useBulkUnlinkSubscriptionEntries() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ subscriptionId, sourceIds }: { subscriptionId: number; sourceIds: string[] }) =>
      bulkUnlinkSubscriptionEntries(subscriptionId, sourceIds),
    onSuccess: ({ updated }, { subscriptionId }) => {
      toast.success(`Unlinked ${updated} item${updated === 1 ? "" : "s"}`)
      queryClient.invalidateQueries({ queryKey: subscriptionsQueryKey })
      queryClient.invalidateQueries({ queryKey: [...subscriptionsQueryKey, subscriptionId, "entries"] })
    },
    onError: (err: Error) => toast.error(`Failed to unlink: ${err.message}`),
  })
}
