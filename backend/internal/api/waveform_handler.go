package api

import (
	"context"
	"errors"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"strconv"

	"github.com/gin-gonic/gin"

	"packrat/backend/internal/itemlock"
	"packrat/backend/internal/models"
	"packrat/backend/internal/repository"
	"packrat/backend/internal/waveform"
)

// waveformItem loads the item named by :id, writing the 400/404/500 itself.
func waveformItem(c *gin.Context, repo *repository.LibraryRepo) (*models.LibraryItem, bool) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid id"})
		return nil, false
	}
	item, err := repo.Get(c.Request.Context(), id)
	if errors.Is(err, repository.ErrNotFound) {
		c.JSON(http.StatusNotFound, gin.H{"error": "library item not found"})
		return nil, false
	}
	if err != nil {
		writeServerError(c, err)
		return nil, false
	}
	return item, true
}

// GetLibraryWaveform serves an item's stored peaks. Access is the same as the
// item's media and thumbnail files: any signed-in session (privacy is a blur
// applied by the client, which does not ask for the peaks of a locked item).
func GetLibraryWaveform(repo *repository.LibraryRepo, imagesRoot string) gin.HandlerFunc {
	return func(c *gin.Context) {
		item, ok := waveformItem(c, repo)
		if !ok {
			return
		}
		notFound := func() { c.JSON(http.StatusNotFound, gin.H{"error": "this item has no waveform"}) }
		if item.WaveformPath == nil {
			notFound()
			return
		}
		data, err := waveform.Read(imagesRoot, *item.WaveformPath)
		if errors.Is(err, fs.ErrNotExist) {
			notFound()
			return
		}
		if err != nil {
			writeServerError(c, err)
			return
		}
		c.Header("Cache-Control", "no-cache")
		c.JSON(http.StatusOK, data)
	}
}

// GenerateLibraryWaveform queues one item. It replaces an existing waveform.
// A file with no audio stream is not an error: it answers 200 with the item
// counted as skipped and the reason.
func GenerateLibraryWaveform(repo *repository.LibraryRepo, mgr *waveform.Manager, mediaRoot, ffprobePath string) gin.HandlerFunc {
	return func(c *gin.Context) {
		item, ok := waveformItem(c, repo)
		if !ok {
			return
		}
		if why := waveform.Ineligible(item); why != "" {
			c.JSON(http.StatusBadRequest, gin.H{"error": "cannot generate a waveform: " + why})
			return
		}
		media := filepath.Join(mediaRoot, filepath.FromSlash(item.Path))
		if _, err := os.Stat(media); err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": "cannot generate a waveform: " + waveform.ReasonNoFile})
			return
		}
		// A probe failure is left to the job, which records it.
		if audio, err := waveform.HasAudio(c.Request.Context(), ffprobePath, media); err == nil && !audio {
			c.JSON(http.StatusOK, GenerateWaveformsResponse{SkippedIneligible: 1, Reason: waveform.ReasonNoAudio})
			return
		}
		mgr.Enqueue([]int64{item.ID})
		c.JSON(http.StatusAccepted, GenerateWaveformsResponse{Queued: 1})
	}
}

// BulkGenerateLibraryWaveforms queues the eligible items that have no waveform
// yet. A file with no audio stream is only found out by the job, which reports
// it over the waveform_progress event.
func BulkGenerateLibraryWaveforms(repo *repository.LibraryRepo, downloadsRepo *repository.DownloadsRepo, mgr *waveform.Manager) gin.HandlerFunc {
	return func(c *gin.Context) {
		var req BulkWaveformRequest
		if err := c.ShouldBindJSON(&req); err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
			return
		}
		if !checkBulkCount(c, len(req.ItemIDs)) {
			return
		}
		ids, downloading, err := splitActiveItems(c.Request.Context(), downloadsRepo, dedupeKeepOrder(req.ItemIDs))
		if err != nil {
			writeServerError(c, err)
			return
		}
		items, err := repo.GetByIDs(c.Request.Context(), ids)
		if err != nil {
			writeServerError(c, err)
			return
		}

		resp := GenerateWaveformsResponse{SkippedIneligible: downloading}
		var queue []int64
		for _, id := range ids {
			item, ok := items[id]
			switch {
			case !ok || waveform.Ineligible(&item) != "":
				resp.SkippedIneligible++
			case item.WaveformPath != nil:
				resp.SkippedExisting++
			default:
				queue = append(queue, id)
			}
		}
		resp.Queued = len(queue)
		if len(queue) > 0 {
			mgr.Enqueue(queue)
		}
		c.JSON(http.StatusAccepted, resp)
	}
}

// deleteWaveforms drops the waveforms (queued generations included) of ids,
// whose item locks the caller holds, and returns how many it removed.
func deleteWaveforms(ctx context.Context, repo *repository.LibraryRepo, mgr *waveform.Manager, imagesRoot string, ids []int64) (int, error) {
	mgr.Cancel(ids)
	items, err := repo.GetByIDs(ctx, ids)
	if err != nil {
		return 0, err
	}
	deleted := 0
	for _, id := range ids {
		item, ok := items[id]
		if !ok || item.WaveformPath == nil {
			continue
		}
		if err := repo.ClearWaveformPath(ctx, id); err != nil {
			return deleted, err
		}
		waveform.Remove(imagesRoot, item.WaveformPath)
		deleted++
	}
	return deleted, nil
}

// DeleteLibraryWaveform removes one item's waveform; having none is fine.
func DeleteLibraryWaveform(repo *repository.LibraryRepo, mgr *waveform.Manager, locks *itemlock.Locks, imagesRoot string) gin.HandlerFunc {
	return func(c *gin.Context) {
		item, ok := waveformItem(c, repo)
		if !ok {
			return
		}
		if !locks.TryLock(item.ID) {
			writeItemBusy(c)
			return
		}
		defer locks.Unlock(item.ID)
		if _, err := deleteWaveforms(c.Request.Context(), repo, mgr, imagesRoot, []int64{item.ID}); err != nil {
			writeServerError(c, err)
			return
		}
		c.Status(http.StatusNoContent)
	}
}

// BulkDeleteLibraryWaveforms is the batch form. All-or-nothing on busy items,
// like the other file-touching bulk operations.
func BulkDeleteLibraryWaveforms(repo *repository.LibraryRepo, mgr *waveform.Manager, locks *itemlock.Locks, imagesRoot string) gin.HandlerFunc {
	return func(c *gin.Context) {
		var req BulkWaveformRequest
		if err := c.ShouldBindJSON(&req); err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
			return
		}
		if !checkBulkCount(c, len(req.ItemIDs)) {
			return
		}
		ids := dedupeKeepOrder(req.ItemIDs)
		release, ok := locks.TryLockAll(ids)
		if !ok {
			writeItemBusy(c)
			return
		}
		defer release()
		deleted, err := deleteWaveforms(c.Request.Context(), repo, mgr, imagesRoot, ids)
		if err != nil {
			writeServerError(c, err)
			return
		}
		c.JSON(http.StatusOK, BulkDeleteResponse{Deleted: deleted})
	}
}
