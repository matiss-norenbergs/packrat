export interface ProgressPayload {
  downloadId: number
  status: string
  percent: number
  speedBytesPerSec: number
  etaSeconds: number
  downloadedBytes: number
  totalBytes: number
}

export interface CompletedPayload {
  downloadId: number
  libraryId: number
  title: string
}

export interface FailedPayload {
  downloadId: number
  status: "failed" | "cancelled"
  error: string
}

export interface QueueUpdatePayload {
  active: number
  queued: number
}

// EnhanceProgressPayload reports one library item's AI-enhancement status,
// regardless of which trigger (scheduled sweep, manual "Enhance Now",
// bulk-selected, or auto-on-download) caused it.
export interface EnhanceProgressPayload {
  libraryItemId: number
  itemTitle: string
  status: "processing" | "success" | "failed"
  error?: string
}

// FrameMatchProgressPayload reports one frame_match_queue row's state
// change, regardless of trigger.
export interface FrameMatchProgressPayload {
  queueId: number
  libraryItemId: number
  itemTitle: string
  state: "running" | "done" | "error"
  error?: string
}

// SubscriptionNewItemsPayload reports a scheduled (automatic) subscription
// check finding new items — manual "Check now" gets its count synchronously
// via the HTTP response instead, so this only ever fires for the
// unattended background sweep.
export interface SubscriptionNewItemsPayload {
  subscriptionId: number
  subscriptionTitle: string
  newCount: number
}

// BackupCompletedPayload reports a scheduled auto-backup's outcome — same
// scheduled-only reasoning as SubscriptionNewItemsPayload. Only ever
// broadcast for a "failed" status; see backup.RunScheduledBackupIfDue.
export interface BackupCompletedPayload {
  status: "success" | "failed"
  errorMessage?: string
}

// LibraryChangedPayload: a ghost appeared or was removed while a download ran. No item data travels with it;
// the client just refetches the library.
export interface LibraryChangedPayload {
  libraryId: number
  reason: "ghost_created" | "ghost_removed"
}

// WaveformProgressPayload reports one item of a waveform generation run plus the run's counters.
export interface WaveformProgressPayload {
  libraryItemId: number
  status: "processing" | "success" | "skipped" | "failed"
  reason?: string
  done: number
  total: number
  generated: number
  skipped: number
  failed: number
}

// TiersProgressPayload reports a lower-resolution run: done/total count videos, generated/skipped/failed count files.
export interface TiersProgressPayload {
  libraryItemId: number
  status: "processing" | "tier_done" | "item_done" | "cancelled"
  reason?: string
  height?: number
  percent: number
  done: number
  total: number
  generated: number
  skipped: number
  failed: number
}

export type WSEvent =
  | { type: "tiers_progress"; payload: TiersProgressPayload }
  | { type: "waveform_progress"; payload: WaveformProgressPayload }
  | { type: "progress"; payload: ProgressPayload }
  | { type: "completed"; payload: CompletedPayload }
  | { type: "failed"; payload: FailedPayload }
  | { type: "queue_update"; payload: QueueUpdatePayload }
  | { type: "enhance_progress"; payload: EnhanceProgressPayload }
  | { type: "frame_match_progress"; payload: FrameMatchProgressPayload }
  | { type: "subscription_new_items"; payload: SubscriptionNewItemsPayload }
  | { type: "backup_completed"; payload: BackupCompletedPayload }
  | { type: "library_changed"; payload: LibraryChangedPayload }
