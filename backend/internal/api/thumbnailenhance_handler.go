package api

import (
	"context"
	"errors"
	"log"
	"net/http"
	"strconv"
	"time"

	"github.com/gin-gonic/gin"

	"packrat/backend/internal/bgtasks"
	"packrat/backend/internal/models"
	"packrat/backend/internal/repository"
	"packrat/backend/internal/thumbnailenhance"
)

// thumbnailEnhancementProbeTimeout bounds both the ad-hoc "Load models" test
// and the status badge's reachability probe — short enough that a dead/
// unreachable URL fails fast instead of hanging the request.
const thumbnailEnhancementProbeTimeout = 10 * time.Second

// thumbnailEnhancementHistoryPageSize is the fixed page size for
// ListThumbnailEnhancementHistory — no size selector, matches the plan's
// "keep it simple" call for a log this shape.
const thumbnailEnhancementHistoryPageSize = 50

// ListThumbnailEnhancementHistory backs the AI Enhancement page's history
// table — a searched/filtered/paginated page of attempted items, most
// recent first. Enriches each returned row with the item's *current* backup
// state (has one? what are the compare-dialog image paths?) via one extra
// bulk query each, rather than an N+1 lookup per row. Each row also carries
// `blurred` for its item's current collection/tags (one ItemPrivacy load and
// one batched tags query per request).
func ListThumbnailEnhancementHistory(deps thumbnailenhance.Deps, collectionsRepo *repository.CollectionsRepo, tagsRepo *repository.TagsRepo, artistsRepo *repository.ArtistsRepo) gin.HandlerFunc {
	return func(c *gin.Context) {
		ctx := c.Request.Context()

		page, _ := strconv.Atoi(c.Query("page"))
		if page <= 0 {
			page = 1
		}
		entries, total, err := deps.HistoryRepo.Query(ctx, repository.ThumbnailEnhancementHistoryQuery{
			Search:      c.Query("q"),
			Status:      c.Query("status"),
			TriggerType: c.Query("trigger"),
			Mode:        c.Query("mode"),
			Page:        page,
			PageSize:    thumbnailEnhancementHistoryPageSize,
		})
		if err != nil {
			writeServerError(c, err)
			return
		}
		withBackup, err := deps.OriginalsRepo.ListItemIDsWithBackup(ctx)
		if err != nil {
			writeServerError(c, err)
			return
		}
		latestSuccessID, err := deps.HistoryRepo.LatestSuccessRowIDs(ctx)
		if err != nil {
			writeServerError(c, err)
			return
		}
		// Fetch only the items this page's rows point at (at most one page,
		// not the whole library); a row whose item is gone is simply absent.
		wantIDs := make([]int64, 0, len(entries))
		seen := make(map[int64]bool, len(entries))
		for _, e := range entries {
			if e.LibraryItemID != nil && !seen[*e.LibraryItemID] {
				seen[*e.LibraryItemID] = true
				wantIDs = append(wantIDs, *e.LibraryItemID)
			}
		}
		itemsByID, err := deps.LibraryRepo.GetByIDs(ctx, wantIDs)
		if err != nil {
			writeServerError(c, err)
			return
		}

		itemIDs := make([]int64, 0, len(entries))
		for _, e := range entries {
			if e.LibraryItemID != nil {
				if _, ok := itemsByID[*e.LibraryItemID]; ok {
					itemIDs = append(itemIDs, *e.LibraryItemID)
				}
			}
		}
		tagsByID, err := tagsRepo.TagsByLibraryIDs(ctx, itemIDs)
		if err != nil {
			writeServerError(c, err)
			return
		}
		privacy, err := LoadItemPrivacy(ctx, deps.SettingsRepo, collectionsRepo, tagsRepo, artistsRepo)
		if err != nil {
			writeServerError(c, err)
			return
		}

		originalPathCache := make(map[int64]string, len(withBackup))
		out := make([]ThumbnailEnhancementHistoryResponse, 0, len(entries))
		for _, e := range entries {
			var hasBackup, blurred bool
			var originalPath, enhancedPath *string
			if e.LibraryItemID != nil {
				// Only the single most recent success row for this item gets
				// to offer Compare/Revert — older rows share the exact same
				// backup (captured once, at first enhancement) but their own
				// output has since been superseded by a later enhancement,
				// so diffing the backup against them would be misleading.
				hasBackup = withBackup[*e.LibraryItemID] && latestSuccessID[*e.LibraryItemID] == e.ID
				if item, ok := itemsByID[*e.LibraryItemID]; ok {
					blurred = privacy.Blurred(item.CollectionID, item.ArtistID, tagsByID[item.ID])
					// The raw sidecar file, not a downscaled WebP tier — the
					// whole point of Compare is judging the actual
					// enhancement result, so it needs to match originalPath's
					// full resolution (the backup is also unscaled).
					// Relative to MediaRoot, unlike originalPath which is
					// relative to ImagesRoot; the frontend serves it via
					// mediaFileUrl() accordingly.
					enhancedPath = item.Thumbnail
				}
			}
			if hasBackup {
				path, cached := originalPathCache[*e.LibraryItemID]
				if !cached {
					if p, err := deps.OriginalsRepo.Get(ctx, *e.LibraryItemID); err == nil {
						path = p
						originalPathCache[*e.LibraryItemID] = path
					}
				}
				if path != "" {
					originalPath = &path
				}
			}
			out = append(out, toThumbnailEnhancementHistoryResponse(e, hasBackup, blurred, originalPath, enhancedPath))
		}
		c.JSON(http.StatusOK, ThumbnailEnhancementHistoryListResponse{Entries: out, Total: total})
	}
}

// DeleteThumbnailEnhancementHistoryEntry backs the history table's delete
// action — removes one log row, cascading into the item's backup cleanup if
// it was the last row referencing it (see thumbnailenhance.DeleteHistoryEntry).
func DeleteThumbnailEnhancementHistoryEntry(deps thumbnailenhance.Deps) gin.HandlerFunc {
	return func(c *gin.Context) {
		id, err := strconv.ParseInt(c.Param("id"), 10, 64)
		if err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": "invalid id"})
			return
		}
		if err := thumbnailenhance.DeleteHistoryEntry(c.Request.Context(), deps, id); err != nil {
			if errors.Is(err, repository.ErrNotFound) {
				c.JSON(http.StatusNotFound, gin.H{"error": "history entry not found"})
				return
			}
			writeServerError(c, err)
			return
		}
		c.Status(http.StatusNoContent)
	}
}

// BulkDeleteThumbnailEnhancementHistoryEntries backs the history table's
// toolbar "Delete Selected" action — removes every listed row, best-effort
// (an id that's already gone is skipped rather than failing the whole
// batch), cascading into each item's backup cleanup the same way a single
// delete does (see thumbnailenhance.DeleteHistoryEntry).
func BulkDeleteThumbnailEnhancementHistoryEntries(deps thumbnailenhance.Deps) gin.HandlerFunc {
	return func(c *gin.Context) {
		var req BulkDeleteRequest
		if err := c.ShouldBindJSON(&req); err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
			return
		}
		var resp BulkDeleteResponse
		for _, id := range req.IDs {
			if err := thumbnailenhance.DeleteHistoryEntry(c.Request.Context(), deps, id); err != nil {
				if errors.Is(err, repository.ErrNotFound) {
					continue
				}
				writeServerError(c, err)
				return
			}
			resp.Deleted++
		}
		c.JSON(http.StatusOK, resp)
	}
}

// ClearThumbnailEnhancementHistory backs the AI Enhancement settings tab's
// "Clear All History" button — mirrors ClearHistory's shape exactly.
func ClearThumbnailEnhancementHistory(deps thumbnailenhance.Deps) gin.HandlerFunc {
	return func(c *gin.Context) {
		n, err := thumbnailenhance.ClearAllHistory(c.Request.Context(), deps)
		if err != nil {
			writeServerError(c, err)
			return
		}
		c.JSON(http.StatusOK, gin.H{"deleted": n})
	}
}

// RunThumbnailEnhancementNow backs the "Upscale Now" button — fire-and-
// forget: computes how many items would run (synchronously, cheap), spawns
// the actual sweep detached from this request's context (so closing the tab
// mid-run no longer cancels it), and responds immediately. Progress streams
// live over the enhance_progress WebSocket event instead of blocking here.
func RunThumbnailEnhancementNow(deps thumbnailenhance.Deps, bg bgtasks.Runner) gin.HandlerFunc {
	return func(c *gin.Context) {
		queued, err := thumbnailenhance.WouldRunCount(c.Request.Context(), deps)
		if err != nil {
			c.JSON(http.StatusBadGateway, gin.H{"error": "enhancing thumbnails failed: " + err.Error()})
			return
		}
		bg.Go(func(ctx context.Context) {
			if _, err := thumbnailenhance.RunOnce(ctx, deps); err != nil {
				log.Printf("thumbnailenhance: manual run failed: %v", err)
			}
		})
		c.JSON(http.StatusAccepted, RunThumbnailEnhancementResponse{Queued: queued})
	}
}

// ListThumbnailUpscalers backs the Settings tab's "Load models" button —
// tests against whatever URL/username/password are currently typed in the
// form (JSON body, so the password never appears in a URL), not necessarily
// what's saved yet, so a user can populate the dropdown before ever clicking
// Save.
func ListThumbnailUpscalers() gin.HandlerFunc {
	return func(c *gin.Context) {
		var req ThumbnailUpscalersRequest
		if err := c.ShouldBindJSON(&req); err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": "invalid request body"})
			return
		}
		url := req.URL
		if url == "" {
			c.JSON(http.StatusBadRequest, gin.H{"error": "url is required"})
			return
		}
		ctx, cancel := context.WithTimeout(c.Request.Context(), thumbnailEnhancementProbeTimeout)
		defer cancel()

		client := thumbnailenhance.NewClient(url, req.Username, req.Password)
		names, err := client.ListUpscalers(ctx)
		if err != nil {
			c.JSON(http.StatusBadGateway, gin.H{"error": err.Error()})
			return
		}
		c.JSON(http.StatusOK, ThumbnailUpscalersResponse{Upscalers: names})
	}
}

// GetThumbnailEnhancementStatus backs the AI Enhancement page's status
// badge — probes the saved instance URL/credentials, short-timeout so a
// dead instance doesn't stall the page.
func GetThumbnailEnhancementStatus(deps thumbnailenhance.Deps) gin.HandlerFunc {
	return func(c *gin.Context) {
		ctx := c.Request.Context()
		enabled, err := ThumbnailEnhancementEnabled(ctx, deps.SettingsRepo)
		if err != nil {
			writeServerError(c, err)
			return
		}
		url, err := deps.SettingsRepo.Get(ctx, models.SettingThumbnailEnhancementURL)
		if err != nil && !errors.Is(err, repository.ErrNotFound) {
			writeServerError(c, err)
			return
		}
		if !enabled || url == "" {
			c.JSON(http.StatusOK, ThumbnailEnhancementStatusResponse{Configured: false})
			return
		}

		username, err := deps.SettingsRepo.Get(ctx, models.SettingThumbnailEnhancementUsername)
		if err != nil && !errors.Is(err, repository.ErrNotFound) {
			writeServerError(c, err)
			return
		}
		password, err := deps.SettingsRepo.Get(ctx, models.SettingThumbnailEnhancementPassword)
		if err != nil && !errors.Is(err, repository.ErrNotFound) {
			writeServerError(c, err)
			return
		}

		probeCtx, cancel := context.WithTimeout(ctx, thumbnailEnhancementProbeTimeout)
		defer cancel()
		client := thumbnailenhance.NewClient(url, username, password)
		if _, err := client.ListUpscalers(probeCtx); err != nil {
			msg := err.Error()
			c.JSON(http.StatusOK, ThumbnailEnhancementStatusResponse{Configured: true, Reachable: false, Error: &msg})
			return
		}
		c.JSON(http.StatusOK, ThumbnailEnhancementStatusResponse{Configured: true, Reachable: true})
	}
}

// ListThumbnailEnhancementEligible backs the "Preview eligible items"
// dialog — every item findEligible would currently pick up, uncapped
// (unlike an actual run, which stops at maxEnhancementsPerSweep).
func ListThumbnailEnhancementEligible(deps thumbnailenhance.Deps) gin.HandlerFunc {
	return func(c *gin.Context) {
		items, err := thumbnailenhance.ListEligible(c.Request.Context(), deps)
		if err != nil {
			writeServerError(c, err)
			return
		}
		out := make([]ThumbnailEnhancementEligibleItemResponse, 0, len(items))
		for _, item := range items {
			out = append(out, toThumbnailEnhancementEligibleItemResponse(item))
		}
		c.JSON(http.StatusOK, out)
	}
}

// errImageItemEnhance is the 400 message for an enhance/sharpen request that
// targets a single image item.
const errImageItemEnhance = errImageItemThumbnail + ", so it is never upscaled or sharpened"

// splitImageItems drops image items from ids (an image item's thumbnail is the
// media file, which AI enhancement must never write) and returns the remaining
// ids plus how many were dropped. Unknown ids stay: the enhancement code skips
// them itself.
func splitImageItems(ctx context.Context, deps thumbnailenhance.Deps, ids []int64) (keep []int64, skipped int, err error) {
	items, err := deps.LibraryRepo.GetByIDs(ctx, ids)
	if err != nil {
		return nil, 0, err
	}
	for _, id := range ids {
		if item, ok := items[id]; ok && item.IsImageItem() {
			skipped++
			continue
		}
		keep = append(keep, id)
	}
	return keep, skipped, nil
}

// queueEnhanceBatch answers an enhance/sharpen/upscale request: a single image
// item is a 400, a bulk request skips its image items (reported as `skipped`)
// and runs the rest in the background. A non-nil narrow further drops items the
// run would skip anyway (Upscale's already-at-target items) and returns how
// many, reported as `skippedAtTarget`.
func queueEnhanceBatch(c *gin.Context, deps thumbnailenhance.Deps, bg bgtasks.Runner, ids []int64, label string, narrow func(ctx context.Context, ids []int64) ([]int64, int, error), run func(ctx context.Context, ids []int64) error) {
	keep, skipped, err := splitImageItems(c.Request.Context(), deps, ids)
	if err != nil {
		writeServerError(c, err)
		return
	}
	if len(ids) == 1 && skipped == 1 {
		c.JSON(http.StatusBadRequest, gin.H{"error": errImageItemEnhance})
		return
	}
	atTarget := 0
	if narrow != nil {
		if keep, atTarget, err = narrow(c.Request.Context(), keep); err != nil {
			writeServerError(c, err)
			return
		}
	}
	if len(keep) > 0 {
		bg.Go(func(ctx context.Context) {
			if err := run(ctx, keep); err != nil {
				log.Printf("thumbnailenhance: bulk %s failed: %v", label, err)
			}
		})
	}
	c.JSON(http.StatusAccepted, RunThumbnailEnhancementResponse{Queued: len(keep), Skipped: skipped, SkippedAtTarget: atTarget})
}

// EnhanceThumbnailItemsNow backs the eligible-items dialog's toolbar
// "Upscale Selected" button — fire-and-forget, same pattern as
// RunThumbnailEnhancementNow: spawns the batch detached from this request
// and responds immediately, with progress streaming live over
// enhance_progress. Bypasses the sweep cap entirely and ignores the failure
// cooldown, since this is an explicit, bounded selection the user made by
// hand.
func EnhanceThumbnailItemsNow(deps thumbnailenhance.Deps, bg bgtasks.Runner) gin.HandlerFunc {
	return func(c *gin.Context) {
		var req EnhanceItemsRequest
		if err := c.ShouldBindJSON(&req); err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
			return
		}
		queueEnhanceBatch(c, deps, bg, req.ItemIds, "enhance", nil, func(ctx context.Context, ids []int64) error {
			return thumbnailenhance.EnhanceItems(ctx, deps, ids)
		})
	}
}

// SharpenThumbnailItemsNow backs the Library toolbar's "Sharpen
// Thumbnail(s)…" bulk action and the single-item "Sharpen Thumbnail" menu
// entry — same fire-and-forget shape as EnhanceThumbnailItemsNow, but runs a
// denoise/detail-only pass (no resize) via thumbnailenhance.SharpenItems.
// Reuses EnhanceItemsRequest since the body shape is identical.
func SharpenThumbnailItemsNow(deps thumbnailenhance.Deps, bg bgtasks.Runner) gin.HandlerFunc {
	return func(c *gin.Context) {
		var req EnhanceItemsRequest
		if err := c.ShouldBindJSON(&req); err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
			return
		}
		queueEnhanceBatch(c, deps, bg, req.ItemIds, "sharpen", nil, func(ctx context.Context, ids []int64) error {
			return thumbnailenhance.SharpenItems(ctx, deps, ids)
		})
	}
}

// UpscaleThumbnailItemsNow backs the Library toolbar's "Upscale
// Thumbnail(s)…" bulk action and the single-item "Upscale Thumbnail…" menu
// entry — same body and fire-and-forget shape as SharpenThumbnailItemsNow, but
// resizes per the configured scaling via thumbnailenhance.UpscaleItems, with
// no minimum-dimension gate. In "resolution" scaling mode, items already at or
// above the target size are left out and counted in `skippedAtTarget`.
func UpscaleThumbnailItemsNow(deps thumbnailenhance.Deps, bg bgtasks.Runner) gin.HandlerFunc {
	return func(c *gin.Context) {
		var req EnhanceItemsRequest
		if err := c.ShouldBindJSON(&req); err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
			return
		}
		narrow := func(ctx context.Context, ids []int64) ([]int64, int, error) {
			return thumbnailenhance.PartitionUpscalable(ctx, deps, ids)
		}
		queueEnhanceBatch(c, deps, bg, req.ItemIds, "upscale", narrow, func(ctx context.Context, ids []int64) error {
			_, err := thumbnailenhance.UpscaleItems(ctx, deps, ids)
			return err
		})
	}
}

// RevertThumbnailOriginal backs the Compare dialog's "Revert to Original"
// button — restores the pre-enhancement backup and consumes it.
func RevertThumbnailOriginal(deps thumbnailenhance.Deps) gin.HandlerFunc {
	return func(c *gin.Context) {
		id, err := strconv.ParseInt(c.Param("id"), 10, 64)
		if err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": "invalid id"})
			return
		}
		if err := thumbnailenhance.RevertOriginal(c.Request.Context(), deps, id); err != nil {
			if errors.Is(err, repository.ErrNotFound) {
				c.JSON(http.StatusNotFound, gin.H{"error": "no original backup for this item"})
				return
			}
			writeServerError(c, err)
			return
		}
		c.Status(http.StatusNoContent)
	}
}

// DeleteThumbnailOriginal backs the Compare dialog's "Delete Original"
// button — frees the backup, keeping the current enhanced thumbnail
// permanent.
func DeleteThumbnailOriginal(deps thumbnailenhance.Deps) gin.HandlerFunc {
	return func(c *gin.Context) {
		id, err := strconv.ParseInt(c.Param("id"), 10, 64)
		if err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": "invalid id"})
			return
		}
		if err := thumbnailenhance.DeleteOriginal(c.Request.Context(), deps, id); err != nil {
			if errors.Is(err, repository.ErrNotFound) {
				c.JSON(http.StatusNotFound, gin.H{"error": "no original backup for this item"})
				return
			}
			writeServerError(c, err)
			return
		}
		c.Status(http.StatusNoContent)
	}
}

// BulkDeleteThumbnailOriginals backs the AI Enhancement page's bulk "Keep
// Enhanced" action — commits every listed item's enhanced thumbnail
// permanently, freeing its stored original. Best-effort, same shape as
// BulkDeleteThumbnailEnhancementHistoryEntries: an item with no backup
// (already committed/reverted, or never enhanced) is skipped rather than
// failing the whole batch.
func BulkDeleteThumbnailOriginals(deps thumbnailenhance.Deps) gin.HandlerFunc {
	return func(c *gin.Context) {
		var req BulkThumbnailOriginalsRequest
		if err := c.ShouldBindJSON(&req); err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
			return
		}
		var resp BulkThumbnailOriginalsResponse
		for _, id := range req.ItemIds {
			if err := thumbnailenhance.DeleteOriginal(c.Request.Context(), deps, id); err != nil {
				if errors.Is(err, repository.ErrNotFound) {
					resp.Skipped++
					continue
				}
				writeServerError(c, err)
				return
			}
			resp.Updated++
		}
		c.JSON(http.StatusOK, resp)
	}
}

// BulkRevertThumbnailOriginals backs the AI Enhancement page's bulk "Keep
// Original" action — restores every listed item's pre-enhancement
// thumbnail, discarding the enhanced version. Same best-effort skip
// behavior as BulkDeleteThumbnailOriginals.
func BulkRevertThumbnailOriginals(deps thumbnailenhance.Deps) gin.HandlerFunc {
	return func(c *gin.Context) {
		var req BulkThumbnailOriginalsRequest
		if err := c.ShouldBindJSON(&req); err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
			return
		}
		var resp BulkThumbnailOriginalsResponse
		for _, id := range req.ItemIds {
			if err := thumbnailenhance.RevertOriginal(c.Request.Context(), deps, id); err != nil {
				if errors.Is(err, repository.ErrNotFound) {
					resp.Skipped++
					continue
				}
				writeServerError(c, err)
				return
			}
			resp.Updated++
		}
		c.JSON(http.StatusOK, resp)
	}
}
