package ws

type EventType string

const (
	EventProgress             EventType = "progress"
	EventCompleted            EventType = "completed"
	EventFailed               EventType = "failed"
	EventQueueUpdate          EventType = "queue_update"
	EventEnhanceProgress      EventType = "enhance_progress"
	EventFrameMatchProgress   EventType = "frame_match_progress"
	EventSubscriptionNewItems EventType = "subscription_new_items"
	EventBackupCompleted      EventType = "backup_completed"
	EventLibraryChanged       EventType = "library_changed"
	EventWaveformProgress     EventType = "waveform_progress"
	EventTiersProgress        EventType = "tiers_progress"
)

// The states of one item in a WaveformProgressPayload.
const (
	WaveformProcessing = "processing"
	WaveformSuccess    = "success"
	WaveformSkipped    = "skipped"
	WaveformFailed     = "failed"
)

// WaveformProgressPayload reports one item of a waveform generation run (see
// waveform.Manager) plus the run's counters. It carries no item title: the
// client only shows counts, so a private item's name never reaches a toast.
type WaveformProgressPayload struct {
	LibraryItemID int64  `json:"libraryItemId"`
	Status        string `json:"status"` // "processing" | "success" | "skipped" | "failed"
	Reason        string `json:"reason,omitempty"`
	Done          int    `json:"done"`
	Total         int    `json:"total"`
	Generated     int    `json:"generated"`
	Skipped       int    `json:"skipped"`
	Failed        int    `json:"failed"`
}

type Event struct {
	Type    EventType `json:"type"`
	Payload any       `json:"payload"`
}

type ProgressPayload struct {
	DownloadID int64   `json:"downloadId"`
	Status     string  `json:"status"`
	Percent    float64 `json:"percent"`
	Speed      float64 `json:"speedBytesPerSec"`
	ETA        int     `json:"etaSeconds"`
	Downloaded int64   `json:"downloadedBytes"`
	Total      int64   `json:"totalBytes"`
}

type CompletedPayload struct {
	DownloadID int64  `json:"downloadId"`
	LibraryID  int64  `json:"libraryId"`
	Title      string `json:"title"`
}

type FailedPayload struct {
	DownloadID int64  `json:"downloadId"`
	Status     string `json:"status"` // "failed" | "cancelled"
	Error      string `json:"error"`
}

type QueueUpdatePayload struct {
	Active int `json:"active"`
	Queued int `json:"queued"`
}

// EnhanceProgressPayload reports one library item's AI-enhancement status,
// regardless of which trigger (scheduled sweep, manual "Enhance Now",
// bulk-selected, or auto-on-download) caused it — see
// thumbnailenhance.enhanceOne, the single place all of them funnel through.
type EnhanceProgressPayload struct {
	LibraryItemID int64   `json:"libraryItemId"`
	ItemTitle     string  `json:"itemTitle"`
	Status        string  `json:"status"` // "processing" | "success" | "failed"
	Error         *string `json:"error,omitempty"`
}

// FrameMatchProgressPayload reports one frame_match_queue row's state
// change, regardless of trigger — see framematch.RunQueue, the single place
// every bulk queue item funnels through.
type FrameMatchProgressPayload struct {
	QueueID       int64   `json:"queueId"`
	LibraryItemID int64   `json:"libraryItemId"`
	ItemTitle     string  `json:"itemTitle"`
	State         string  `json:"state"` // "running" | "done" | "error"
	Error         *string `json:"error,omitempty"`
}

// SubscriptionNewItemsPayload reports a scheduled (automatic) subscription
// check finding new items. Manual "Check now" gets its count synchronously
// via the HTTP response instead (see subscriptions.CheckOne's caller in
// api.CheckSubscriptionNow) — this is scheduled-sweep-only, so it's the one
// path with no other live feedback for the user.
type SubscriptionNewItemsPayload struct {
	SubscriptionID    int64  `json:"subscriptionId"`
	SubscriptionTitle string `json:"subscriptionTitle"`
	NewCount          int    `json:"newCount"`
}

// BackupCompletedPayload reports a scheduled auto-backup's outcome. A manual
// backup gets its result synchronously via the HTTP response instead — this
// is scheduled-sweep-only, same reasoning as SubscriptionNewItemsPayload.
type BackupCompletedPayload struct {
	Status       string  `json:"status"` // "success" | "failed"
	ErrorMessage *string `json:"errorMessage,omitempty"`
}

// LibraryChangedPayload tells clients the library list changed outside a
// "completed" event (a ghost appeared or was removed while a download ran) —
// they just refetch, no item data travels with it.
type LibraryChangedPayload struct {
	LibraryID int64  `json:"libraryId"`
	Reason    string `json:"reason"` // "ghost_created" | "ghost_removed"
}

// Broadcaster is satisfied by Hub. It is defined here (rather than in the
// consuming queue package) so both queue and any future caller can depend on
// this narrow interface without importing the full Hub/Client machinery.
type Broadcaster interface {
	Broadcast(Event)
}

// The states in a TiersProgressPayload.
const (
	TiersProcessing = "processing" // an item is being encoded; Height and Percent move
	TiersTierDone   = "tier_done"  // one file was stored
	TiersItemDone   = "item_done"  // an item is finished, whatever became of its tiers
	TiersCancelled  = "cancelled"  // the whole run was cancelled and has ended
)

// TiersProgressPayload reports a lower-resolution generation run (see
// tiers.Manager). Done and Total count items; Generated, Skipped and Failed
// count files. Like WaveformProgressPayload it carries no title.
type TiersProgressPayload struct {
	LibraryItemID int64  `json:"libraryItemId"`
	Status        string `json:"status"`
	Reason        string `json:"reason,omitempty"`
	Height        int    `json:"height,omitempty"`
	Percent       int    `json:"percent"` // of the current item
	Done          int    `json:"done"`
	Total         int    `json:"total"`
	Generated     int    `json:"generated"`
	Skipped       int    `json:"skipped"`
	Failed        int    `json:"failed"`
}
