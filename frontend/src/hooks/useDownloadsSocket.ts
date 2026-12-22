import { useEffect, useRef } from "react"
import { useQueryClient, type QueryClient } from "@tanstack/react-query"
import { fetchLibraryItem } from "@/lib/api"
import { recheckAuthAfterSocketDrop } from "@/lib/authRecheck"
import { reportNetworkFailure, reportReachable } from "@/lib/connection"
import { notifyDesktop, notifyDesktopAsync, notifyEvent, notifyEventAsync } from "@/lib/notify"
import { getInvalidationScheduler, invalidateLibraryContent } from "@/lib/queryInvalidation"
import { setSocketOpen } from "@/lib/socketState"
import { connectDownloadsSocket } from "@/lib/ws"
import { createWaveformProgressToast } from "@/lib/waveformProgress"
import { createTiersProgressToast } from "@/lib/tiersProgress"
import { downloadProgressQueryKey, downloadsQueryKey, type DownloadProgressMap } from "./useDownloads"
import {
  thumbnailEnhancementActiveItemQueryKey,
  thumbnailEnhancementEligibleQueryKey,
  thumbnailEnhancementHistoryQueryKey,
} from "./useThumbnailEnhancement"
import { frameMatchQueueQueryKey } from "./useFrameMatchQueue"
import { subscriptionsQueryKey } from "./useSubscriptions"
import { backupHistoryQueryKey } from "./useBackup"
import type { Download, ThumbnailEnhancementEligibleItem } from "@/types/api"
import type { EnhanceProgressPayload, WSEvent } from "@/types/ws"

const RECONNECT_BASE_DELAY_MS = 1000
const RECONNECT_MAX_DELAY_MS = 15000
// A tab that was hidden at least this long may have slept through a dead connection (laptop sleep, a
// locked phone, a NAT dropping an idle socket): the browser never sees such a socket die, and the
// safety-net poll is off while the socket is "open". On wake the data is refetched and the socket
// replaced. Tune here.
export const WAKE_AFTER_HIDDEN_MS = 30_000
// One wake action per wake: visibilitychange and online usually arrive together, and a tab that flaps
// visible/hidden must not churn sockets.
const WAKE_COOLDOWN_MS = 5_000
// The first socket open of a page lands ~100 ms to a second after the queries it would refetch (the
// socket starts on mount, the lists fire in the same tick), so a list fetched within this long is
// current and is not downloaded again (8 to 16 MB for a big library). Generous enough for a slow
// handshake through a proxy, short enough that events missed before the socket was up are bounded by
// 10 s; older, missing or failed data still refetches. Reconnects never use it.
export const FIRST_OPEN_SKIP_FRESHER_THAN_MS = 10_000
// Clients whose socket has opened (or been replaced on wake) at least once this page session. A
// module-level set rather than per-effect state, so a remount (StrictMode's second mount, a layout
// remount) never mistakes a later open for "the first". Its absence only ever means "refetch".
const clientsWithSocketHistory = new WeakSet<QueryClient>()

// handleEnhanceProgress patches the eligible-items dialog's cached list live
// (so open dialogs update without a refetch), seeds the "currently active
// item" cache entry the AI Enhancement page reads for its live indicator,
// and invalidates the history list on a terminal event so new rows appear.
// Covers every trigger (scheduled sweep, manual, bulk-selected,
// auto-on-download) since the backend broadcasts from one shared place.
function handleEnhanceProgress(queryClient: QueryClient, payload: EnhanceProgressPayload) {
  queryClient.setQueryData<ThumbnailEnhancementEligibleItem[]>(thumbnailEnhancementEligibleQueryKey, (prev) => {
    if (!prev) return prev
    if (payload.status === "success") {
      return prev.filter((item) => item.libraryItemId !== payload.libraryItemId)
    }
    return prev.map((item) =>
      item.libraryItemId === payload.libraryItemId
        ? {
            ...item,
            isProcessing: payload.status === "processing",
            recentlyFailedAt: payload.status === "failed" ? new Date().toISOString() : item.recentlyFailedAt,
          }
        : item,
    )
  })

  queryClient.setQueryData(
    thumbnailEnhancementActiveItemQueryKey,
    payload.status === "processing" ? payload : null,
  )

  if (payload.status !== "processing") {
    queryClient.invalidateQueries({ queryKey: thumbnailEnhancementHistoryQueryKey })
  }
}

/**
 * Opens one shared WebSocket connection for the whole app and patches live
 * deltas directly into the TanStack Query cache, so download progress bars
 * update without a full refetch. REST (useDownloads/useLibrary) remains the
 * source of truth on mount/reconnect — this hook only pushes deltas.
 */
export function useDownloadsSocket() {
  const queryClient = useQueryClient()
  const attemptRef = useRef(0)

  useEffect(() => {
    let socket: WebSocket | null = null
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null
    let stopped = false
    // Bursts of events (a playlist finishing, a scan) coalesce into one refetch per key group, and
    // nothing refetches while the tab is hidden; see lib/queryInvalidation. Cache patches
    // (setQueryData) and notifications stay immediate.
    const scheduler = getInvalidationScheduler(queryClient)
    const refreshDownloads = () => scheduler.schedule([downloadsQueryKey])
    const refreshLibrary = () => invalidateLibraryContent(queryClient, { coalesce: true })
    const waveformToast = createWaveformProgressToast()
    const tiersToast = createTiersProgressToast()
    const dropProgress = (downloadId: number) =>
      queryClient.setQueryData<DownloadProgressMap>(downloadProgressQueryKey, (prev) => {
        if (!prev || !(downloadId in prev)) return prev
        const { [downloadId]: _removed, ...rest } = prev
        return rest
      })

    const handleEvent = (event: WSEvent) => {
      switch (event.type) {
        case "progress": {
          const p = event.payload
          queryClient.setQueryData<Download[]>(downloadsQueryKey, (prev) =>
            prev?.map((d) =>
              d.id === p.downloadId
                ? {
                    ...d,
                    status: p.status as Download["status"],
                    percent: p.percent,
                    speedBytesPerSec: p.speedBytesPerSec,
                    etaSeconds: p.etaSeconds,
                    downloadedBytes: p.downloadedBytes,
                    totalBytes: p.totalBytes,
                  }
                : d,
            ),
          )
          // The Library cards' progress strips read this map instead of the whole downloads table.
          queryClient.setQueryData<DownloadProgressMap>(downloadProgressQueryKey, (prev) => ({
            ...prev,
            [p.downloadId]: { status: p.status as Download["status"], percent: p.percent },
          }))
          break
        }
        case "completed": {
          dropProgress(event.payload.downloadId)
          refreshDownloads()
          refreshLibrary()
          const { title, libraryId } = event.payload
          // The toast shows the real title unconditionally (only ever seen
          // by whoever's already on this tab); the desktop notification
          // needs a privacy check first, since it can surface on a lock
          // screen or notification center — not somewhere a private item's
          // title should casually show up. See notifyEventAsync.
          notifyEventAsync("success", "Download complete", title, () =>
            fetchLibraryItem(libraryId).then((item) => (item.blurred ? undefined : title)),
          )
          break
        }
        case "failed": {
          const p = event.payload
          dropProgress(p.downloadId)
          refreshDownloads()
          // A failed/cancelled download changes its ghost's activeDownloadId (and a cancel removes the ghost).
          refreshLibrary()
          if (p.status === "cancelled") {
            notifyEvent("info", "Download cancelled", undefined, true)
          } else {
            notifyEvent("error", "Download failed", p.error, true)
          }
          break
        }
        case "library_changed": {
          refreshLibrary()
          break
        }
        case "queue_update": {
          refreshDownloads()
          break
        }
        case "enhance_progress": {
          handleEnhanceProgress(queryClient, event.payload)
          if (event.payload.status === "success") {
            // The thumbnail tiers, dimensions and enhanced mode changed and the gallery marker was cleared:
            // refetch so open Library / item / gallery views show them without a reload (a failed run changes nothing).
            refreshLibrary()
            const { libraryItemId, itemTitle } = event.payload
            notifyDesktopAsync("Thumbnail enhanced", () =>
              fetchLibraryItem(libraryItemId).then((item) => (item.blurred ? undefined : itemTitle)),
            )
          }
          break
        }
        case "frame_match_progress": {
          scheduler.schedule([frameMatchQueueQueryKey])
          if (event.payload.state === "done") {
            const { libraryItemId, itemTitle } = event.payload
            notifyDesktopAsync("Frame match found", () =>
              fetchLibraryItem(libraryItemId).then((item) => (item.blurred ? undefined : itemTitle)),
            )
          }
          break
        }
        case "subscription_new_items": {
          scheduler.schedule([subscriptionsQueryKey])
          refreshLibrary()
          const { subscriptionTitle, newCount } = event.payload
          notifyDesktop(
            "New subscription items",
            `${newCount} new item${newCount === 1 ? "" : "s"} in ${subscriptionTitle}`,
          )
          break
        }
        case "waveform_progress": {
          waveformToast.handle(event.payload)
          // The item gained its waveform: refetch so its player picks it up without a reload.
          if (event.payload.status === "success") refreshLibrary()
          break
        }
        case "tiers_progress": {
          tiersToast.handle(event.payload)
          // A file was stored: refetch so the player's Quality menu lists it without a reload.
          if (event.payload.status === "tier_done") refreshLibrary()
          break
        }
        case "backup_completed": {
          queryClient.invalidateQueries({ queryKey: backupHistoryQueryKey })
          notifyDesktop("Scheduled backup failed", event.payload.errorMessage)
          break
        }
      }
    }

    // Closing a socket that is still CONNECTING makes the browser log "WebSocket is closed before
    // the connection is established" (StrictMode's mount/unmount/mount in dev, a quick route change,
    // a wake replacement), so let it finish opening first and close it then.
    const closeSocket = (s: WebSocket | null) => {
      if (s?.readyState === WebSocket.CONNECTING) {
        s.addEventListener("open", () => s.close(), { once: true })
      } else {
        s?.close()
      }
    }
    // Marks the current socket as replaced on purpose: its events and its close are ignored, so
    // closing it neither reports a network failure nor schedules a second reconnect.
    let retireCurrent = () => {}

    const connect = () => {
      if (stopped) return
      let retired = false
      retireCurrent = () => {
        retired = true
      }
      const current = connectDownloadsSocket((event) => {
        if (!stopped && !retired) handleEvent(event)
      })
      socket = current

      current.addEventListener("open", () => {
        if (stopped || retired) return
        attemptRef.current = 0
        setSocketOpen(true)
        reportReachable()
        // REST is the source of truth after a (re)connect: refetch, coalesced like any other burst.
        // Progress starts over from the next event; anything finished while we were away is gone.
        // The very first open of the page is the exception for the big library/collections lists:
        // they were fetched a moment ago, so only stale/missing/failed ones refetch.
        const firstOpen = !clientsWithSocketHistory.has(queryClient)
        clientsWithSocketHistory.add(queryClient)
        queryClient.setQueryData<DownloadProgressMap>(downloadProgressQueryKey, {})
        refreshDownloads()
        if (firstOpen) {
          invalidateLibraryContent(queryClient, { coalesce: true, skipFresherThanMs: FIRST_OPEN_SKIP_FRESHER_THAN_MS })
        } else {
          refreshLibrary()
        }
      })

      current.addEventListener("close", () => {
        if (stopped || retired) return
        setSocketOpen(false)
        waveformToast.reset()
        tiersToast.reset()
        // Desktop only (no-op on the web): a dropped socket on an idle page is often the first sign
        // the server went away — no request is in flight to notice it.
        void reportNetworkFailure()
        // A revoked session also ends here, with nothing else on an idle page to notice it.
        void recheckAuthAfterSocketDrop(queryClient)
        const delay = Math.min(
          RECONNECT_BASE_DELAY_MS * 2 ** attemptRef.current,
          RECONNECT_MAX_DELAY_MS,
        )
        attemptRef.current += 1
        reconnectTimer = setTimeout(connect, delay)
      })
    }

    // Don't trust a socket across a long absence: after the tab was hidden for WAKE_AFTER_HIDDEN_MS
    // (or the browser says we are back online) refetch what the socket normally keeps fresh and
    // replace the socket right away (no backoff, no failure report). The open handler then refetches
    // and resets progress as for any reconnect; setSocketOpen stays false until it does, so the
    // safety-net poll covers the gap.
    let hiddenSince: number | null = document.hidden ? Date.now() : null
    let lastWake = -Infinity
    let wakeWhenVisible = false
    const wake = () => {
      const now = Date.now()
      if (stopped || document.hidden || now - lastWake < WAKE_COOLDOWN_MS) return
      lastWake = now
      wakeWhenVisible = false
      clientsWithSocketHistory.add(queryClient) // whatever opens next is a reconnect: refetch fully
      refreshDownloads()
      refreshLibrary()
      if (reconnectTimer) clearTimeout(reconnectTimer)
      reconnectTimer = null
      retireCurrent()
      const old = socket
      setSocketOpen(false)
      attemptRef.current = 0
      closeSocket(old)
      connect()
    }
    const onVisibility = () => {
      if (document.hidden) {
        hiddenSince ??= Date.now()
        return
      }
      const away = hiddenSince == null ? 0 : Date.now() - hiddenSince
      hiddenSince = null
      if (away >= WAKE_AFTER_HIDDEN_MS || wakeWhenVisible) wake()
    }
    const onOnline = () => {
      if (document.hidden) wakeWhenVisible = true // never act while hidden: do it on return
      else wake()
    }
    document.addEventListener("visibilitychange", onVisibility)
    window.addEventListener("online", onOnline)

    connect()

    return () => {
      stopped = true
      setSocketOpen(false)
      document.removeEventListener("visibilitychange", onVisibility)
      window.removeEventListener("online", onOnline)
      if (reconnectTimer) clearTimeout(reconnectTimer)
      // `stopped` keeps the socket from reconnecting or touching the cache meanwhile.
      closeSocket(socket)
    }
  }, [queryClient])
}
