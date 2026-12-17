package thumbnailenhance

import (
	"context"
	"errors"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"strconv"
	"sync"
	"time"

	"github.com/google/uuid"

	"packrat/backend/internal/models"
	"packrat/backend/internal/repository"
	"packrat/backend/internal/sysevents"
	"packrat/backend/internal/thumbwrite"
	"packrat/backend/internal/ws"
)

// defaultMaxEnhancementsPerSweep is the fallback for
// SettingThumbnailEnhancementMaxPerSweep when it's never been set — bounds
// how many items one sweep (scheduled or a manual "Upscale Now" click)
// processes, so a large backlog can't run unboundedly long against a local,
// often slow, upscaler. User-configurable in Settings → AI Enhancement.
const defaultMaxEnhancementsPerSweep = 5

// modeUpscale and modeSharpen are the two kinds of enhanceOne can run.
// Upscale resizes per the configured factor/target-size with the Upscale
// model. The sweep ("Upscale Now"), EnhanceItems and auto-on-download gate it
// on the minDim eligibility check (and enhanceOne's re-probe guard);
// UpscaleItems, the Library's manual action, skips both. Sharpen requests factor
// 1.0 from A1111 with the Sharpen model (the Upscale model when none is set) —
// the upscaler network still runs its full denoise/detail pass internally,
// A1111 just resizes the result back down to match, so the output stays the
// same size as the input (see Client.Upscale's doc comment). Sharpen is
// manual-only: it's never reached from runSweep or
// MaybeAutoEnhanceOnDownload — only SharpenItems calls enhanceOne with it,
// and that function is only ever invoked from a direct user action.
const (
	modeUpscale = "upscale"
	modeSharpen = "sharpen"
)

// failureCooldown is how long an item that just failed is skipped by
// automatic triggers (scheduled sweep, auto-on-download) — matches the
// scheduled sweep's own hourly cadence, giving a natural "try again next
// sweep" window without adding another setting. Manual triggers (the
// eligible-items dialog, bulk-select) ignore this entirely — a user
// deliberately retrying a specific item should always be able to.
const failureCooldown = time.Hour

// ErrThumbnailIsMedia is enhanceOne's refusal to touch an item whose sidecar
// thumbnail is (or may be) its media file: an image item, or any item whose
// thumbnail path equals its media path. Nothing is backed up, written or
// recorded; callers skip the item.
var ErrThumbnailIsMedia = errors.New("the item's thumbnail is its media file")

// thumbnailIsMedia reports whether enhancing thumbAbs would write the item's
// media file: an image item (whatever its thumbnail path says), or a sidecar
// path equal to the media path (cleaned absolute paths), whatever the media
// type says.
func thumbnailIsMedia(deps Deps, item models.LibraryItem, thumbAbs string) bool {
	if item.IsImageItem() {
		return true
	}
	if item.Path == "" {
		return false
	}
	media, err1 := filepath.Abs(filepath.Join(deps.MediaRoot, filepath.FromSlash(item.Path)))
	thumb, err2 := filepath.Abs(thumbAbs)
	if err1 != nil || err2 != nil {
		return filepath.Clean(thumbAbs) == filepath.Clean(filepath.Join(deps.MediaRoot, filepath.FromSlash(item.Path)))
	}
	return media == thumb
}

// enhanceMu serializes every call to enhanceOne, regardless of which
// trigger (scheduled sweep, manual "Upscale Now"/per-item click, or
// auto-on-download) initiated it. Without this, two triggers racing on the
// same item could each pass eligibility, then both upscale it — compounding
// the effect instead of one being a harmless no-op. See enhanceOne's
// re-probe immediately after acquiring the lock.
var enhanceMu sync.Mutex

// Deps bundles everything a sweep needs — same shape as
// subscriptions.CheckDeps.
type Deps struct {
	SettingsRepo  *repository.SettingsRepo
	LibraryRepo   *repository.LibraryRepo
	HistoryRepo   *repository.ThumbnailEnhancementHistoryRepo
	OriginalsRepo *repository.ThumbnailEnhancementOriginalsRepo
	MediaRoot     string
	ImagesRoot    string
	FFmpegPath    string
	Broadcaster   ws.Broadcaster
	// Events records a failed scheduled sweep in the system log. Nil records nothing.
	Events *sysevents.Recorder
}

type config struct {
	enabled         bool
	scheduleEnabled bool
	url             string
	username        string
	password        string
	upscaler        string // the Upscale model
	sharpenUpscaler string // the Sharpen model; "" = follow upscaler
	minDim          int
	factor          int
	targetMode      string // "factor" | "resolution"
	targetDim       int
	// autoApprove, when true, skips backupOriginalIfAbsent — applies
	// globally, to every trigger, not just auto-on-download.
	autoApprove bool
	// autoOnDownload gates MaybeAutoEnhanceOnDownload.
	autoOnDownload bool
	// maxPerSweep bounds runSweep's batch size — see
	// SettingThumbnailEnhancementMaxPerSweep.
	maxPerSweep int
}

// effectiveFactor returns the multiplier to actually request from A1111
// for one specific image. In "factor" mode that's just the configured
// factor; in "resolution" mode it's computed per-image so every enhanced
// thumbnail's longest side lands at targetDim regardless of how far below
// it the original was — clamped to at least 1.0 since asking A1111 to
// downscale isn't this feature's job (shouldn't happen given the minDim
// eligibility gate, but a misconfigured targetDim below minDim is
// possible).
func (c config) effectiveFactor(origW, origH int) float64 {
	if c.targetMode != "resolution" {
		return float64(c.factor)
	}
	longest := origW
	if origH > longest {
		longest = origH
	}
	if longest <= 0 {
		return float64(c.factor)
	}
	f := float64(c.targetDim) / float64(longest)
	if f < 1.0 {
		return 1.0
	}
	return f
}

// modelFor returns the upscaler model a run of mode uses: Sharpen has its own
// setting and falls back to the Upscale model when unset.
func (c config) modelFor(mode string) string {
	if mode == modeSharpen && c.sharpenUpscaler != "" {
		return c.sharpenUpscaler
	}
	return c.upscaler
}

// loadConfig reads the settings keys, applying the same hardcoded
// defaults GetSettings uses when a key is missing.
func loadConfig(ctx context.Context, settingsRepo *repository.SettingsRepo) config {
	get := func(key, def string) string {
		v, err := settingsRepo.Get(ctx, key)
		if err != nil || v == "" {
			return def
		}
		return v
	}
	minDim, _ := strconv.Atoi(get(models.SettingThumbnailEnhancementMinDim, "720"))
	if minDim <= 0 {
		minDim = 720
	}
	factor, _ := strconv.Atoi(get(models.SettingThumbnailEnhancementFactor, "4"))
	if factor <= 0 {
		factor = 4
	}
	targetMode := get(models.SettingThumbnailEnhancementTargetMode, "factor")
	if targetMode != "resolution" {
		targetMode = "factor"
	}
	targetDim, _ := strconv.Atoi(get(models.SettingThumbnailEnhancementTargetDim, "1920"))
	if targetDim <= 0 {
		targetDim = 1920
	}
	maxPerSweep, _ := strconv.Atoi(get(models.SettingThumbnailEnhancementMaxPerSweep, strconv.Itoa(defaultMaxEnhancementsPerSweep)))
	if maxPerSweep <= 0 {
		maxPerSweep = defaultMaxEnhancementsPerSweep
	}
	return config{
		enabled:         get(models.SettingThumbnailEnhancementEnabled, "false") == "true",
		scheduleEnabled: get(models.SettingThumbnailEnhancementScheduleEnabled, "true") == "true",
		url:             get(models.SettingThumbnailEnhancementURL, ""),
		username:        get(models.SettingThumbnailEnhancementUsername, ""),
		password:        get(models.SettingThumbnailEnhancementPassword, ""),
		upscaler:        get(models.SettingThumbnailEnhancementUpscaler, "R-ESRGAN 4x+"),
		sharpenUpscaler: get(models.SettingThumbnailEnhancementSharpenUpscaler, ""),
		minDim:          minDim,
		factor:          factor,
		targetMode:      targetMode,
		targetDim:       targetDim,
		autoApprove:     get(models.SettingThumbnailEnhancementAutoApprove, "false") == "true",
		autoOnDownload:  get(models.SettingThumbnailEnhancementAutoOnDownload, "false") == "true",
		maxPerSweep:     maxPerSweep,
	}
}

// RunDueEnhancements is called from the shared hourly ticker in
// cmd/server/main.go — no-ops silently if the feature is disabled,
// unconfigured, or its own schedule toggle is off (independent of the
// master enabled flag, so the feature can be used purely on-demand via
// RunOnce without the background sweep ever running), same tolerance
// convention as subscriptions.RunDueChecks.
func RunDueEnhancements(ctx context.Context, deps Deps) {
	cfg := loadConfig(ctx, deps.SettingsRepo)
	if !cfg.enabled || !cfg.scheduleEnabled || cfg.url == "" {
		return
	}
	if _, err := runSweep(ctx, deps, cfg, "scheduled"); err != nil {
		log.Printf("thumbnailenhance: scheduled sweep failed: %v", err)
		deps.Events.Record(ctx, sysevents.LevelError, sysevents.CategoryMaintenance,
			"Scheduled thumbnail enhancement sweep failed", map[string]any{"error": err.Error()})
	}
}

// RunOnce processes up to cfg.maxPerSweep eligible items and returns how
// many were attempted — also the manual "Upscale Now" button's
// handler. Unlike RunDueEnhancements, this ignores scheduleEnabled — a
// manual click should always work as long as the feature itself is
// configured, regardless of whether the automatic sweep is turned off.
func RunOnce(ctx context.Context, deps Deps) (int, error) {
	cfg := loadConfig(ctx, deps.SettingsRepo)
	if !cfg.enabled || cfg.url == "" {
		return 0, nil
	}
	return runSweep(ctx, deps, cfg, "manual")
}

// WouldRunCount reports how many items a RunOnce call would process right
// now (findEligible's count, capped at cfg.maxPerSweep, recent failures
// excluded) — used by the "Upscale Now" handler to answer synchronously
// with a queued count before spawning the actual run in the background.
func WouldRunCount(ctx context.Context, deps Deps) (int, error) {
	cfg := loadConfig(ctx, deps.SettingsRepo)
	if !cfg.enabled || cfg.url == "" {
		return 0, nil
	}
	candidates, err := findEligible(ctx, deps, cfg, true)
	if err != nil {
		return 0, err
	}
	if len(candidates) > cfg.maxPerSweep {
		return cfg.maxPerSweep, nil
	}
	return len(candidates), nil
}

// runSweep is RunOnce/RunDueEnhancements' shared body once each has decided
// (via its own gating) that a sweep should actually happen.
func runSweep(ctx context.Context, deps Deps, cfg config, triggerType string) (int, error) {
	candidates, err := findEligible(ctx, deps, cfg, true)
	if err != nil {
		return 0, err
	}

	client := NewClient(cfg.url, cfg.username, cfg.password)

	enhanced := 0
	for _, c := range candidates {
		if enhanced >= cfg.maxPerSweep {
			break
		}
		if err := enhanceOne(ctx, deps, client, cfg, c.item, c.thumbAbs, c.width, c.height, c.size, triggerType, modeUpscale); err != nil {
			log.Printf("thumbnailenhance: item %d (%s): %v", c.item.ID, c.item.Title, err)
			if errors.Is(err, ErrThumbnailIsMedia) {
				continue // refused, not processed: doesn't use up the sweep's budget
			}
		}
		enhanced++
	}
	return enhanced, nil
}

// eligibleCandidate is one item findEligible found under the current
// minDim threshold, with its thumbnail already probed so callers don't
// re-read the file.
type eligibleCandidate struct {
	item             models.LibraryItem
	thumbAbs         string
	width            int
	height           int
	size             int64
	artistName       *string
	collectionName   *string
	recentlyFailedAt *time.Time
}

// probeThumbnail reads a sidecar's dimensions and size (thumbwrite.Probe); a
// variable so tests can count the files the eligibility checks open.
var probeThumbnail = thumbwrite.Probe

// findEligible returns the items whose sidecar thumbnail's longest side is
// under cfg.minDim — shared by runSweep (which then caps and processes the
// first cfg.maxPerSweep) and ListEligible (which reports the full set for the
// "preview eligible items" dialog, uncapped); WouldRunCount counts it. Every
// candidate is annotated with its most recent failure time (if any, within
// failureCooldown) regardless of skipRecentFailures — only whether it's
// *filtered out* depends on that flag, so a manual trigger can still see and
// act on it while an automatic one skips it.
//
// It does not probe the whole library: the SQL query returns only the items
// whose STORED thumbnail dimensions are missing or under minDim, and
// checkEligible probes just those (same order as LibraryRepo.List: newest
// downloaded first). A sidecar replaced outside Packrat after its dimensions
// were stored is therefore not re-probed until it is written again through
// Packrat (every Packrat write stores the new dimensions).
func findEligible(ctx context.Context, deps Deps, cfg config, skipRecentFailures bool) ([]eligibleCandidate, error) {
	items, err := deps.LibraryRepo.ListThumbnailEnhancementCandidates(ctx, cfg.minDim)
	if err != nil {
		return nil, fmt.Errorf("listing candidates: %w", err)
	}

	recentFailures, err := deps.HistoryRepo.RecentlyFailedItemIDs(ctx, time.Now().Add(-failureCooldown))
	if err != nil {
		return nil, fmt.Errorf("loading recent failures: %w", err)
	}

	var out []eligibleCandidate
	for _, item := range items {
		if c, ok := checkEligible(ctx, deps, cfg, item, recentFailures, skipRecentFailures); ok {
			out = append(out, c)
		}
	}
	return out, nil
}

// checkEligible is the one per-item eligibility rule every trigger shares
// (sweeps, ListEligible, EnhanceItems, MaybeAutoEnhanceOnDownload): the item
// has a media file and a sidecar thumbnail, the sidecar probes as an image
// whose longest side is under cfg.minDim, and — when skipRecentFailures — its
// latest attempt did not fail inside the cooldown. recentFailures may be nil
// (nothing annotated or skipped). The file stays the authority; the stored
// dimensions only decide which files are worth probing. A successful probe of
// a row that never had dimensions stores them, so legacy rows stop being
// candidates after one pass.
func checkEligible(ctx context.Context, deps Deps, cfg config, item models.LibraryItem, recentFailures map[int64]time.Time, skipRecentFailures bool) (eligibleCandidate, bool) {
	// Ghost items (no media file) have no sidecar thumbnail file to
	// enhance — only WebP derivatives generated from a fetch that never
	// touched disk under MediaRoot.
	if item.Path == "" || item.Thumbnail == nil {
		return eligibleCandidate{}, false
	}
	// An image item's thumbnail is the image file itself: never enhanced.
	if item.IsImageItem() {
		return eligibleCandidate{}, false
	}

	thumbAbs := filepath.Join(deps.MediaRoot, filepath.FromSlash(*item.Thumbnail))
	width, height, size, err := probeThumbnail(thumbAbs)
	if err != nil {
		return eligibleCandidate{}, false // file missing/unreadable — not this sweep's problem to fix
	}
	if item.ThumbnailWidth == nil || item.ThumbnailHeight == nil {
		if err := deps.LibraryRepo.UpdateThumbnailDimensions(ctx, item.ID, &width, &height); err != nil {
			log.Printf("thumbnailenhance: item %d: storing probed dimensions: %v", item.ID, err)
		}
	}
	longest := width
	if height > longest {
		longest = height
	}
	if longest >= cfg.minDim {
		return eligibleCandidate{}, false // already good enough
	}

	var recentlyFailedAt *time.Time
	if failedAt, ok := recentFailures[item.ID]; ok {
		if skipRecentFailures {
			return eligibleCandidate{}, false
		}
		t := failedAt
		recentlyFailedAt = &t
	}

	return eligibleCandidate{
		item:             item,
		thumbAbs:         thumbAbs,
		width:            width,
		height:           height,
		size:             size,
		artistName:       item.ArtistName,
		collectionName:   item.CollectionName,
		recentlyFailedAt: recentlyFailedAt,
	}, true
}

// EligibleItem is one library item currently eligible for enhancement under
// the saved settings — a live snapshot for the "preview eligible items"
// dialog, distinct from a completed attempt's audit row in the history
// table.
type EligibleItem struct {
	LibraryItemID    int64
	ItemTitle        string
	Width            int
	Height           int
	ArtistName       *string
	CollectionName   *string
	RecentlyFailedAt *time.Time
}

// ListEligible reports every item findEligible would currently pick up —
// unlike RunOnce/RunDueEnhancements, not capped at cfg.maxPerSweep, so the
// dialog can show the full backlog even though only the first batch would
// actually be processed on the next "Upscale Now" click. Includes recently-
// failed items (unfiltered) so a user can deliberately retry one by hand.
// Returns an empty list (not an error) when the feature is disabled or
// unconfigured, same as a sweep would silently no-op.
func ListEligible(ctx context.Context, deps Deps) ([]EligibleItem, error) {
	cfg := loadConfig(ctx, deps.SettingsRepo)
	if !cfg.enabled {
		return nil, nil
	}
	candidates, err := findEligible(ctx, deps, cfg, false)
	if err != nil {
		return nil, err
	}
	out := make([]EligibleItem, 0, len(candidates))
	for _, c := range candidates {
		out = append(out, EligibleItem{
			LibraryItemID:    c.item.ID,
			ItemTitle:        c.item.Title,
			Width:            c.width,
			Height:           c.height,
			ArtistName:       c.artistName,
			CollectionName:   c.collectionName,
			RecentlyFailedAt: c.recentlyFailedAt,
		})
	}
	return out, nil
}

// EnhanceItems enhances a specific set of library items — the eligible-
// items dialog's "Upscale Selected" bulk action. Unlike RunOnce/
// RunDueEnhancements this bypasses cfg.maxPerSweep entirely: a user
// explicitly picking items shouldn't be capped by a limit that exists to
// bound bulk/background runs. Re-derives eligibility rather than trusting
// the caller, protecting against stale dialog state (e.g. a scheduled
// sweep already enhanced one of these moments ago); ids no longer eligible
// are silently skipped rather than erroring, since a bulk action shouldn't
// abort the rest of the batch over one stale row. Ignores the failure
// cooldown (skipRecentFailures=false) — a deliberate manual selection must
// always be retryable.
func EnhanceItems(ctx context.Context, deps Deps, libraryItemIDs []int64) error {
	cfg := loadConfig(ctx, deps.SettingsRepo)
	if !cfg.enabled || cfg.url == "" {
		return fmt.Errorf("thumbnail enhancement is not enabled/configured")
	}
	// Fetch just the requested items and apply the per-item rule, instead of
	// building the whole eligible set. The failure cooldown is ignored, so no
	// failure lookup is needed.
	items, err := deps.LibraryRepo.GetByIDs(ctx, libraryItemIDs)
	if err != nil {
		return fmt.Errorf("loading items: %w", err)
	}

	client := NewClient(cfg.url, cfg.username, cfg.password)
	for _, id := range libraryItemIDs {
		item, ok := items[id]
		if !ok {
			continue
		}
		c, ok := checkEligible(ctx, deps, cfg, item, nil, false)
		if !ok {
			continue
		}
		if err := enhanceOne(ctx, deps, client, cfg, c.item, c.thumbAbs, c.width, c.height, c.size, "manual", modeUpscale); err != nil {
			log.Printf("thumbnailenhance: item %d (%s): %v", c.item.ID, c.item.Title, err)
		}
	}
	return nil
}

// SharpenItems runs a denoise/detail-only pass (no resize) against a
// specific set of library items — the Library toolbar's "Sharpen
// Thumbnail(s)…" bulk action and the single-item "Sharpen Thumbnail" menu
// entry, both manual-only triggers. Unlike EnhanceItems, eligibility here
// isn't findEligible's minDim gate (sharpening a thumbnail that's already a
// good size is exactly the point) — any item with a video file and a
// thumbnail qualifies, mirroring BulkStartFrameMatch's per-id tolerance: an
// ineligible id is silently skipped rather than failing the whole batch.
func SharpenItems(ctx context.Context, deps Deps, libraryItemIDs []int64) error {
	cfg := loadConfig(ctx, deps.SettingsRepo)
	if !cfg.enabled || cfg.url == "" {
		return fmt.Errorf("thumbnail enhancement is not enabled/configured")
	}

	client := NewClient(cfg.url, cfg.username, cfg.password)
	for _, id := range libraryItemIDs {
		item, err := deps.LibraryRepo.Get(ctx, id)
		if err != nil || item.Path == "" || item.Thumbnail == nil || item.IsImageItem() {
			continue
		}
		thumbAbs := filepath.Join(deps.MediaRoot, filepath.FromSlash(*item.Thumbnail))
		width, height, size, err := thumbwrite.Probe(thumbAbs)
		if err != nil {
			continue
		}
		if err := enhanceOne(ctx, deps, client, cfg, *item, thumbAbs, width, height, size, "manual", modeSharpen); err != nil {
			log.Printf("thumbnailenhance: item %d (%s): sharpen: %v", item.ID, item.Title, err)
		}
	}
	return nil
}

// atOrAboveTarget reports whether, in "resolution" scaling mode, a thumbnail of
// this size is already at or above the target — the case where Upscale would
// request factor 1.0 and run for nothing. Always false in "factor" mode.
func (c config) atOrAboveTarget(w, h int) bool {
	if c.targetMode != "resolution" {
		return false
	}
	longest := w
	if h > longest {
		longest = h
	}
	return longest >= c.targetDim
}

// PartitionUpscalable drops, from ids, the items UpscaleItems would skip because
// their thumbnail is already at or above the target size (resolution mode only),
// and returns the rest with the number dropped. The Upscale handler calls it
// synchronously so its response can report the count. Items it can't probe
// (unknown id, no thumbnail, unreadable file) stay in keep: UpscaleItems skips
// those silently, like SharpenItems.
func PartitionUpscalable(ctx context.Context, deps Deps, ids []int64) (keep []int64, atTarget int, err error) {
	cfg := loadConfig(ctx, deps.SettingsRepo)
	if cfg.targetMode != "resolution" {
		return ids, 0, nil
	}
	items, err := deps.LibraryRepo.GetByIDs(ctx, ids)
	if err != nil {
		return nil, 0, fmt.Errorf("loading items: %w", err)
	}
	for _, id := range ids {
		item, ok := items[id]
		if ok && item.Path != "" && item.Thumbnail != nil && !item.IsImageItem() {
			w, h, _, perr := probeThumbnail(filepath.Join(deps.MediaRoot, filepath.FromSlash(*item.Thumbnail)))
			if perr == nil && cfg.atOrAboveTarget(w, h) {
				atTarget++
				continue
			}
		}
		keep = append(keep, id)
	}
	return keep, atTarget, nil
}

// UpscaleItems upscales a specific set of library items — the Library
// toolbar's "Upscale Thumbnail(s)…" bulk action and the single-item "Upscale
// Thumbnail…" menu entry, manual-only triggers. It uses the configured scaling
// exactly like the sweep (effectiveFactor: the factor, or the target size) but,
// like SharpenItems, skips the minDim eligibility gate and enhanceOne's
// re-probe guard: a deliberate manual action may upscale a thumbnail that is
// already big (factor mode compounds each run). Any item with a media file and a
// non-image thumbnail qualifies; others are silently skipped, and the failure
// cooldown is ignored. In "resolution" mode an item already at or above the
// target is skipped too (it would get factor 1.0); the count is returned.
func UpscaleItems(ctx context.Context, deps Deps, libraryItemIDs []int64) (atTarget int, err error) {
	cfg := loadConfig(ctx, deps.SettingsRepo)
	if !cfg.enabled || cfg.url == "" {
		return 0, fmt.Errorf("thumbnail enhancement is not enabled/configured")
	}

	client := NewClient(cfg.url, cfg.username, cfg.password)
	for _, id := range libraryItemIDs {
		item, err := deps.LibraryRepo.Get(ctx, id)
		if err != nil || item.Path == "" || item.Thumbnail == nil || item.IsImageItem() {
			continue
		}
		thumbAbs := filepath.Join(deps.MediaRoot, filepath.FromSlash(*item.Thumbnail))
		width, height, size, err := probeThumbnail(thumbAbs)
		if err != nil {
			continue
		}
		if cfg.atOrAboveTarget(width, height) {
			atTarget++
			continue
		}
		if err := enhanceItem(ctx, deps, client, cfg, *item, thumbAbs, width, height, size, "manual", modeUpscale, true); err != nil {
			log.Printf("thumbnailenhance: item %d (%s): upscale: %v", item.ID, item.Title, err)
		}
	}
	return atTarget, nil
}

// MaybeAutoEnhanceOnDownload is called from a best-effort background
// goroutine right after a fresh download completes (queue.DownloadManager) —
// enhances libraryItemID's thumbnail if the auto-on-download setting is on
// and the item is currently eligible (same minDim gate as every other
// trigger). Unlike EnhanceItem, an ineligible item is not an error: this is
// a background trigger, not a direct user action expecting feedback, same
// tolerance convention as the scheduled sweep.
func MaybeAutoEnhanceOnDownload(ctx context.Context, deps Deps, libraryItemID int64) error {
	cfg := loadConfig(ctx, deps.SettingsRepo)
	if !cfg.enabled || !cfg.autoOnDownload || cfg.url == "" {
		return nil
	}
	// Just this one item: the per-item rule findEligible uses, not a scan of
	// the library.
	item, err := deps.LibraryRepo.Get(ctx, libraryItemID)
	if err != nil {
		if errors.Is(err, repository.ErrNotFound) {
			return nil
		}
		return fmt.Errorf("loading item: %w", err)
	}
	recentFailures, err := deps.HistoryRepo.RecentlyFailedItemIDs(ctx, time.Now().Add(-failureCooldown))
	if err != nil {
		return fmt.Errorf("loading recent failures: %w", err)
	}
	c, ok := checkEligible(ctx, deps, cfg, *item, recentFailures, true)
	if !ok {
		return nil
	}
	client := NewClient(cfg.url, cfg.username, cfg.password)
	return enhanceOne(ctx, deps, client, cfg, c.item, c.thumbAbs, c.width, c.height, c.size, "auto", modeUpscale)
}

// RevertOriginal restores an item's thumbnail to its pre-enhancement
// backup, regenerates derivative tiers, and removes the backup — a
// one-shot undo, not a toggle: once reverted there's nothing left to
// compare against until the item is enhanced again (which creates a fresh
// backup). Also stamps reverted_at on every history row from the cycle
// this backup covers, so the AI Enhancement page can flag them as no
// longer reflecting the item's current thumbnail — see
// ThumbnailEnhancementHistoryRepo.MarkReverted.
func RevertOriginal(ctx context.Context, deps Deps, libraryItemID int64) error {
	backup, err := deps.OriginalsRepo.GetWithCreatedAt(ctx, libraryItemID)
	if err != nil {
		return fmt.Errorf("no original backup for item %d: %w", libraryItemID, err)
	}
	backupRel, backupCreatedAt := backup.OriginalPath, backup.CreatedAt
	item, err := deps.LibraryRepo.Get(ctx, libraryItemID)
	if err != nil {
		return fmt.Errorf("loading item: %w", err)
	}
	if item.Path == "" || item.Thumbnail == nil {
		return fmt.Errorf("item has no thumbnail file")
	}

	backupAbs := filepath.Join(deps.ImagesRoot, filepath.FromSlash(backupRel))
	data, err := os.ReadFile(backupAbs)
	if err != nil {
		return fmt.Errorf("reading original backup: %w", err)
	}

	thumbAbs := filepath.Join(deps.MediaRoot, filepath.FromSlash(*item.Thumbnail))
	// The link goes back to the gallery image the original was (nil once that image is deleted).
	// The original is plain unless that image was itself a copy of an enhanced thumbnail: then it
	// keeps that mode (and its chip). A deleted image, or one with no mode, restores no mode.
	restoreMode := ""
	if backup.OriginalGalleryID != nil {
		m, err := deps.LibraryRepo.GalleryEnhancedMode(ctx, *backup.OriginalGalleryID)
		if err != nil {
			return fmt.Errorf("reading original gallery image: %w", err)
		}
		restoreMode = m
	}
	if _, _, _, err := writeThumbnailFile(ctx, deps, libraryItemID, thumbAbs, data, restoreMode, backup.OriginalGalleryID); err != nil {
		return fmt.Errorf("restoring original: %w", err)
	}

	if err := os.Remove(backupAbs); err != nil && !os.IsNotExist(err) {
		log.Printf("thumbnailenhance: item %d: failed to delete backup file after revert: %v", libraryItemID, err)
	}
	if err := deps.OriginalsRepo.Delete(ctx, libraryItemID); err != nil {
		return err
	}

	// Best-effort — the revert itself already succeeded above; failing to
	// flag the history rows shouldn't surface as a user-facing error.
	if _, err := deps.HistoryRepo.MarkReverted(ctx, libraryItemID, backupCreatedAt); err != nil {
		log.Printf("thumbnailenhance: item %d: marking history reverted failed: %v", libraryItemID, err)
	}
	return nil
}

// DeleteOriginal removes just the backup file/pointer, keeping the
// current (enhanced) thumbnail permanent — disables Compare/Revert for
// this item going forward.
func DeleteOriginal(ctx context.Context, deps Deps, libraryItemID int64) error {
	backupRel, err := deps.OriginalsRepo.Get(ctx, libraryItemID)
	if err != nil {
		return fmt.Errorf("no original backup for item %d: %w", libraryItemID, err)
	}
	backupAbs := filepath.Join(deps.ImagesRoot, filepath.FromSlash(backupRel))
	if err := os.Remove(backupAbs); err != nil && !os.IsNotExist(err) {
		log.Printf("thumbnailenhance: item %d: failed to delete backup file: %v", libraryItemID, err)
	}
	return deps.OriginalsRepo.Delete(ctx, libraryItemID)
}

// DeleteHistoryEntry removes one row from the AI Enhancement history list.
// If that was the last remaining row for the item it referenced, also frees
// that item's original-thumbnail backup (equivalent to calling
// DeleteOriginal): once no history row is left, the UI has no surface left
// to reach Compare/Revert for that item, so keeping the backup around would
// just be unreachable clutter. Deleting one of several rows for an item
// leaves its backup untouched. A missing backup at that point (already
// reverted/deleted, or the entry never had a library item) is not an error.
func DeleteHistoryEntry(ctx context.Context, deps Deps, id int64) error {
	libraryItemID, err := deps.HistoryRepo.Delete(ctx, id)
	if err != nil {
		return err
	}
	if libraryItemID == nil {
		return nil
	}
	return freeBackupIfNoHistory(ctx, deps, *libraryItemID)
}

// freeBackupIfNoHistory frees the item's original-thumbnail backup when no
// history row is left for it. "Count the rows, then delete the backup" is a
// check-then-write, so it runs under enhanceMu: an enhancement of the same item
// that is in flight holds the mutex until its history row is written, so this
// waits for it and then sees that row instead of deleting the backup it relies
// on. enhanceMu is not a transaction or repo mutex: it is taken with no
// transaction open.
func freeBackupIfNoHistory(ctx context.Context, deps Deps, libraryItemID int64) error {
	enhanceMu.Lock()
	defer enhanceMu.Unlock()
	remaining, err := deps.HistoryRepo.CountByLibraryItemID(ctx, libraryItemID)
	if err != nil {
		return err
	}
	if remaining > 0 {
		return nil
	}
	if err := DeleteOriginal(ctx, deps, libraryItemID); err != nil && !errors.Is(err, repository.ErrNotFound) {
		return err
	}
	return nil
}

// CleanupOldHistory removes history rows created before cutoff — the
// backend for SettingThumbnailEnhancementRetentionDays, mirroring
// cleanupHistory/cleanupDownloadLog in cmd/server/main.go. Any item left
// with zero remaining history rows after the sweep also has its
// original-thumbnail backup freed (same cascade DeleteHistoryEntry applies
// to a single-row delete), so a backup never outlives every record of the
// enhancement that created it.
func CleanupOldHistory(ctx context.Context, deps Deps, cutoff time.Time) (int64, error) {
	n, affectedItemIDs, err := deps.HistoryRepo.DeleteOlderThan(ctx, cutoff)
	if err != nil {
		return 0, err
	}
	for _, id := range affectedItemIDs {
		if err := freeBackupIfNoHistory(ctx, deps, id); err != nil {
			log.Printf("thumbnailenhance: item %d: freeing backup after history cleanup failed: %v", id, err)
		}
	}
	return n, nil
}

// ClearAllHistory backs the AI Enhancement settings tab's "Clear All
// History" button — wipes every history row and, via the same cascade
// CleanupOldHistory already applies per-cutoff, frees every item's
// original-thumbnail backup along with it (nothing would be left to reach
// Compare/Revert from once the history is gone). Returns the number of
// rows deleted.
func ClearAllHistory(ctx context.Context, deps Deps) (int64, error) {
	return CleanupOldHistory(ctx, deps, time.Now())
}

// enhanceOne enhances a single item's thumbnail and records the outcome —
// success or failure — as a history row either way. Serialized by enhanceMu
// across every trigger source: once the lock is acquired, the thumbnail's
// dimensions are re-probed so a second trigger that raced in behind another
// (both having passed eligibility before either acquired the lock) finds
// the item already enhanced and quietly no-ops instead of compounding the
// upscale.
func enhanceOne(ctx context.Context, deps Deps, client *Client, cfg config, item models.LibraryItem, thumbAbs string, origW, origH int, origSize int64, triggerType, mode string) error {
	return enhanceItem(ctx, deps, client, cfg, item, thumbAbs, origW, origH, origSize, triggerType, mode, false)
}

// enhanceItem is enhanceOne's body. skipUpscaleGuard turns off the upscale
// re-probe guard, for UpscaleItems' deliberate manual runs.
func enhanceItem(ctx context.Context, deps Deps, client *Client, cfg config, item models.LibraryItem, thumbAbs string, origW, origH int, origSize int64, triggerType, mode string, skipUpscaleGuard bool) error {
	// Defense in depth, before the lock, the backup and any write: the media
	// file of an image item (or any item whose sidecar path IS its media file)
	// is never enhanced. Not a failure of the run, so no history row either.
	// This guard belongs to enhance/sharpen only: revert and writeThumbnailFile
	// stay usable so an old enhancement of an image item can still be undone.
	if thumbnailIsMedia(deps, item, thumbAbs) {
		return fmt.Errorf("item %d: %w", item.ID, ErrThumbnailIsMedia)
	}

	enhanceMu.Lock()
	defer enhanceMu.Unlock()

	// The re-probe race guard only applies to upscale: it exists so a second
	// trigger that raced in behind another (both passing eligibility before
	// either acquired enhanceMu) finds the item already grown past minDim and
	// quietly no-ops instead of compounding the upscale. Sharpen has no such
	// eligibility to re-check — it's requested at whatever size the
	// thumbnail currently is, and running it twice in a row just re-sharpens
	// rather than compounding anything harmful.
	if mode == modeUpscale && !skipUpscaleGuard {
		if w, h, _, err := thumbwrite.Probe(thumbAbs); err == nil {
			longest := w
			if h > longest {
				longest = h
			}
			if longest >= cfg.minDim {
				return nil
			}
		}
	}

	broadcast := func(status string, errMsg *string) {
		if deps.Broadcaster == nil {
			return
		}
		deps.Broadcaster.Broadcast(ws.Event{
			Type: ws.EventEnhanceProgress,
			Payload: ws.EnhanceProgressPayload{
				LibraryItemID: item.ID,
				ItemTitle:     item.Title,
				Status:        status,
				Error:         errMsg,
			},
		})
	}
	broadcast("processing", nil)

	entry := &models.ThumbnailEnhancementHistoryEntry{
		LibraryItemID:     &item.ID,
		ItemTitle:         item.Title,
		OriginalWidth:     &origW,
		OriginalHeight:    &origH,
		OriginalSizeBytes: &origSize,
		TriggerType:       triggerType,
		Mode:              mode,
	}

	original, err := os.ReadFile(thumbAbs)
	if err != nil {
		return recordFailure(ctx, deps, entry, broadcast, fmt.Errorf("reading original thumbnail: %w", err))
	}

	// Sharpen always requests factor 1.0, ignoring the configured
	// factor/target-size setting entirely — the upscaler network still runs
	// its full denoise/detail pass at its own native scale, A1111 just
	// resizes the result back down to match (see Client.Upscale's doc
	// comment), so the output stays the same size as the input.
	factor := cfg.effectiveFactor(origW, origH)
	if mode == modeSharpen {
		factor = 1.0
	}
	upscaled, err := client.Upscale(ctx, original, cfg.modelFor(mode), factor)
	if err != nil {
		return recordFailure(ctx, deps, entry, broadcast, fmt.Errorf("upscaling: %w", err))
	}

	// The upscaler returns a PNG by default; thumbwrite.Replace (writeThumbnailFile) converts it
	// to the JPEG that goes into the .jpg sidecar.
	// backupCreated is true only when THIS run wrote the backup, so a failed run removes exactly
	// that one and never an older (true original) backup from an earlier enhancement.
	backupCreated := false
	if !cfg.autoApprove {
		// Best-effort — a backup failure shouldn't block the enhancement
		// itself, same tolerance the derivative-cleanup step below already
		// gets. Only ever runs once per item: backupOriginalIfAbsent no-ops
		// if a backup already exists, so re-enhancing an item later never
		// clobbers the true original with an already-enhanced version.
		created, err := backupOriginalIfAbsent(ctx, deps, item.ID, original)
		if err != nil {
			log.Printf("thumbnailenhance: item %d: backing up original thumbnail failed: %v", item.ID, err)
		}
		backupCreated = created
	}

	newW, newH, newSize, err := writeThumbnailFile(ctx, deps, item.ID, thumbAbs, upscaled, mode, nil)
	if err != nil {
		// writeThumbnailFile leaves the thumbnail untouched on error, so a backup made for this
		// run would offer a "Revert" to an identical image — take it back out.
		if backupCreated {
			removeBackup(context.WithoutCancel(ctx), deps, item.ID)
		}
		return recordFailure(ctx, deps, entry, broadcast, fmt.Errorf("writing enhanced thumbnail: %w", err))
	}

	entry.Status = "success"
	entry.EnhancedWidth = &newW
	entry.EnhancedHeight = &newH
	entry.EnhancedSizeBytes = &newSize
	if _, err := deps.HistoryRepo.Create(ctx, entry); err != nil {
		log.Printf("thumbnailenhance: item %d: recording success history failed: %v", item.ID, err)
	}
	broadcast("success", nil)
	return nil
}

func recordFailure(ctx context.Context, deps Deps, entry *models.ThumbnailEnhancementHistoryEntry, broadcast func(status string, errMsg *string), cause error) error {
	entry.Status = "failed"
	msg := cause.Error()
	entry.Error = &msg
	if _, err := deps.HistoryRepo.Create(ctx, entry); err != nil {
		log.Printf("thumbnailenhance: item %d: recording failure history failed: %v", *entry.LibraryItemID, err)
	}
	broadcast("failed", &msg)
	return cause
}

// backupOriginalIfAbsent saves a copy of originalData under
// ImagesRoot/library/<id>/original/<uuid>.jpg — the same layout
// GenerateTiersFromPath uses for its own tiers, including the uuid
// filename for the same cache-busting reason (a revert followed by a
// re-enhance must never reuse a stale browser-cached URL). No-ops if a
// backup already exists for this item, so the original is only ever
// captured once — the true pre-AI version, not whatever it looked like
// before the most recent re-enhancement. created reports whether this call
// wrote the backup (false for the no-op and for any error). The item's current gallery link is
// read fresh (not from the caller's possibly stale row) and stored with the backup, so a revert
// can restore it.
func backupOriginalIfAbsent(ctx context.Context, deps Deps, id int64, originalData []byte) (created bool, err error) {
	if _, err := deps.OriginalsRepo.Get(ctx, id); err == nil {
		return false, nil
	} else if !errors.Is(err, repository.ErrNotFound) {
		return false, err
	}

	destDir := filepath.Join(deps.ImagesRoot, "library", strconv.FormatInt(id, 10), "original")
	if err := os.MkdirAll(destDir, 0o755); err != nil {
		return false, fmt.Errorf("creating original backup dir: %w", err)
	}
	destAbs := filepath.Join(destDir, uuid.NewString()+".jpg")
	if err := os.WriteFile(destAbs, originalData, 0o644); err != nil {
		os.Remove(destAbs)
		return false, fmt.Errorf("writing original backup: %w", err)
	}
	rel, err := filepath.Rel(deps.ImagesRoot, destAbs)
	if err != nil {
		os.Remove(destAbs)
		return false, fmt.Errorf("computing original backup relative path: %w", err)
	}
	var galleryID *int64
	if cur, err := deps.LibraryRepo.Get(ctx, id); err == nil {
		galleryID = cur.ThumbnailGalleryID
	} else {
		log.Printf("thumbnailenhance: item %d: reading the gallery link for the backup failed: %v", id, err)
	}
	if err := deps.OriginalsRepo.Create(ctx, id, filepath.ToSlash(rel), galleryID); err != nil {
		os.Remove(destAbs)
		return false, err
	}
	return true, nil
}

// removeBackup deletes the item's backup file and row (best effort, logged).
func removeBackup(ctx context.Context, deps Deps, id int64) {
	rel, err := deps.OriginalsRepo.Get(ctx, id)
	if err != nil {
		return
	}
	if err := os.Remove(filepath.Join(deps.ImagesRoot, filepath.FromSlash(rel))); err != nil && !os.IsNotExist(err) {
		log.Printf("thumbnailenhance: item %d: removing unused original backup failed: %v", id, err)
	}
	if err := deps.OriginalsRepo.Delete(ctx, id); err != nil {
		log.Printf("thumbnailenhance: item %d: removing unused original backup row failed: %v", id, err)
	}
}

// writeThumbnailFile replaces an item's sidecar thumbnail with data through the
// shared safe-replace (thumbwrite.Replace): the sidecar, the old derivatives and
// the library row are untouched on error. Gin-context-free so it's callable from
// a background sweep; shared between enhancement (writes the upscaled result)
// and revert (writes the backed-up original back). The row keeps its existing
// thumbnail path. enhancedMode is the mode that produced data, "" for a revert; galleryID
// is the gallery row the written image is (a revert to a gallery original), nil otherwise.
func writeThumbnailFile(ctx context.Context, deps Deps, id int64, thumbAbs string, data []byte, enhancedMode string, galleryID *int64) (width, height int, size int64, err error) {
	res, err := thumbwrite.Replace(ctx, thumbwrite.Params{
		Repo:         deps.LibraryRepo,
		FFmpegPath:   deps.FFmpegPath,
		ImagesRoot:   deps.ImagesRoot,
		MediaRoot:    deps.MediaRoot,
		ID:           id,
		ThumbAbs:     thumbAbs,
		Data:         data,
		EnhancedMode: enhancedMode,
		GalleryID:    galleryID,
	})
	if err != nil {
		return 0, 0, 0, err
	}
	return res.Width, res.Height, res.Size, nil
}
