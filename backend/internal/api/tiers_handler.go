package api

import (
	"context"
	"errors"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strconv"

	"github.com/gin-gonic/gin"

	"packrat/backend/internal/models"
	"packrat/backend/internal/pathsafe"
	"packrat/backend/internal/repository"
	"packrat/backend/internal/tiers"
)

// bindTierSelection reads a BulkTiersRequest and resolves it to item ids
// (deduplicated), writing the error response itself.
func bindTierSelection(c *gin.Context, repo *repository.LibraryRepo, collectionsRepo *repository.CollectionsRepo) (BulkTiersRequest, []int64, bool) {
	var req BulkTiersRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return req, nil, false
	}
	if !checkBulkCount(c, len(req.IDs)+len(req.CollectionIDs)) {
		return req, nil, false
	}
	ids := req.IDs
	if len(req.CollectionIDs) > 0 {
		fromCollections, err := itemIDsInCollections(c.Request.Context(), repo, collectionsRepo, req.CollectionIDs)
		if err != nil {
			writeServerError(c, err)
			return req, nil, false
		}
		ids = append(ids, fromCollections...)
	}
	return req, dedupeKeepOrder(ids), true
}

// itemIDsInCollections lists the items in roots and every collection below them.
func itemIDsInCollections(ctx context.Context, repo *repository.LibraryRepo, collectionsRepo *repository.CollectionsRepo, roots []int64) ([]int64, error) {
	all, err := collectionsRepo.List(ctx)
	if err != nil {
		return nil, err
	}
	children := map[int64][]int64{}
	known := map[int64]bool{}
	for _, col := range all {
		known[col.ID] = true
		if col.ParentID != nil {
			children[*col.ParentID] = append(children[*col.ParentID], col.ID)
		}
	}
	var wanted []int64
	queue := slices.Clone(roots)
	for len(queue) > 0 {
		id := queue[0]
		queue = queue[1:]
		if known[id] && !slices.Contains(wanted, id) {
			wanted = append(wanted, id)
			queue = append(queue, children[id]...)
		}
	}
	// An empty IN list would mean "no filter".
	if len(wanted) == 0 {
		return nil, nil
	}
	items, _, err := repo.Query(ctx, repository.LibraryQuery{CollectionIDs: wanted, SortKey: "title", SortDir: "asc"})
	if err != nil {
		return nil, err
	}
	ids := make([]int64, len(items))
	for i, item := range items {
		ids[i] = item.ID
	}
	return ids, nil
}

// BulkGenerateLibraryTiers queues the lower resolutions that would be new and
// not an upscale. A tier that exists is not regenerated. What only a probe can
// tell (no video stream, HDR, an unknown resolution) is decided by the job and
// reported over the tiers_progress event.
func BulkGenerateLibraryTiers(repo *repository.LibraryRepo, downloadsRepo *repository.DownloadsRepo, collectionsRepo *repository.CollectionsRepo, mgr *tiers.Manager) gin.HandlerFunc {
	return func(c *gin.Context) {
		req, ids, ok := bindTierSelection(c, repo, collectionsRepo)
		if !ok {
			return
		}
		heights, ok := tiers.SortHeights(req.Heights)
		if !ok {
			c.JSON(http.StatusBadRequest, gin.H{"error": "heights must list one or more of 720, 480 and 360"})
			return
		}
		quality := req.Quality
		if quality == "" {
			quality = tiers.DefaultQuality
		}
		if _, ok := tiers.Qualities[quality]; !ok {
			c.JSON(http.StatusBadRequest, gin.H{"error": "quality must be smaller, balanced or better"})
			return
		}
		active, downloading, err := splitActiveItems(c.Request.Context(), downloadsRepo, ids)
		if err != nil {
			writeServerError(c, err)
			return
		}
		items, err := repo.GetByIDs(c.Request.Context(), active)
		if err != nil {
			writeServerError(c, err)
			return
		}

		resp := GenerateTiersResponse{SkippedDownloading: downloading, Reasons: []string{}}
		if downloading > 0 {
			resp.Reasons = append(resp.Reasons, tiers.ReasonDownloading)
		}
		var jobs []tiers.Job
		for _, id := range active {
			item, found := items[id]
			why := tiers.ReasonNoFile
			if found {
				why = tiers.Ineligible(&item)
			}
			if why != "" {
				resp.SkippedIneligible++
				if !slices.Contains(resp.Reasons, why) {
					resp.Reasons = append(resp.Reasons, why)
				}
				continue
			}
			width, height, sized := tiers.ParseResolution(item.Resolution)
			job := tiers.Job{ItemID: id, Quality: quality}
			for _, h := range heights {
				switch {
				case slices.ContainsFunc(item.Tiers, hasHeight(h)):
					resp.SkippedExisting++
				case sized && !tiers.Fits(width, height, h):
					resp.SkippedTooSmall++
				default:
					job.Heights = append(job.Heights, h)
				}
			}
			if len(job.Heights) > 0 {
				jobs = append(jobs, job)
				resp.Queued += len(job.Heights)
			}
		}
		resp.Items = len(jobs)
		if len(jobs) > 0 {
			mgr.Enqueue(jobs)
		}
		c.JSON(http.StatusAccepted, resp)
	}
}

// CancelLibraryTiers cancels the whole run, or with {"ids": [...]} only those items.
func CancelLibraryTiers(mgr *tiers.Manager) gin.HandlerFunc {
	return func(c *gin.Context) {
		var req BulkTiersRequest
		if c.Request.ContentLength != 0 {
			if err := c.ShouldBindJSON(&req); err != nil {
				c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
				return
			}
		}
		if len(req.IDs) > 0 {
			mgr.Cancel(req.IDs)
		} else {
			mgr.CancelAll()
		}
		c.Status(http.StatusNoContent)
	}
}

// GetLibraryTiersStatus reports the current (or most recent) run.
func GetLibraryTiersStatus(mgr *tiers.Manager) gin.HandlerFunc {
	return func(c *gin.Context) {
		s := mgr.Status()
		c.JSON(http.StatusOK, TiersStatusResponse{
			Running: s.Running, Total: s.Total, Done: s.Done, Generated: s.Generated, Skipped: s.Skipped, Failed: s.Failed,
			LibraryItemID: s.ItemID, Height: s.Height, Percent: s.Percent,
		})
	}
}

// GetLibraryTierFile serves one tier with range support, so the player can
// seek. Access is that of the original under /media-files: any signed-in
// session (privacy is a blur applied by the client, which mounts no player for
// a locked item).
func GetLibraryTierFile(repo *repository.LibraryRepo, imagesRoot string) gin.HandlerFunc {
	return func(c *gin.Context) {
		id, idErr := strconv.ParseInt(c.Param("id"), 10, 64)
		height, heightErr := strconv.Atoi(c.Param("height"))
		if idErr != nil || heightErr != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": "invalid id or height"})
			return
		}
		notFound := func() { c.JSON(http.StatusNotFound, gin.H{"error": "no such resolution for this item"}) }
		rel, err := repo.TierPath(c.Request.Context(), id, height)
		if errors.Is(err, repository.ErrNotFound) {
			notFound()
			return
		}
		if err != nil {
			writeServerError(c, err)
			return
		}
		abs, err := pathsafe.ResolveUnderRoot(imagesRoot, filepath.FromSlash(rel))
		if err != nil {
			writeServerError(c, err)
			return
		}
		f, err := os.Open(abs)
		if errors.Is(err, fs.ErrNotExist) {
			notFound()
			return
		}
		if err != nil {
			writeServerError(c, err)
			return
		}
		defer f.Close()
		info, err := f.Stat()
		if err != nil {
			writeServerError(c, err)
			return
		}
		c.Header("Content-Type", "video/mp4")
		c.Header("X-Content-Type-Options", "nosniff")
		// Revalidated every time: the same URL serves a regenerated file.
		c.Header("Cache-Control", "private, no-cache")
		http.ServeContent(c.Writer, c.Request, "tier.mp4", info.ModTime(), f)
	}
}

// deleteTiers drops the tiers (queued and running generations included) of ids
// and returns how many files it removed.
func deleteTiers(ctx context.Context, repo *repository.LibraryRepo, mgr *tiers.Manager, imagesRoot string, ids []int64) (int, error) {
	mgr.Cancel(ids)
	deleted := 0
	for _, id := range ids {
		n, err := repo.DeleteTiers(ctx, id)
		if err != nil {
			return deleted, err
		}
		if n > 0 {
			tiers.RemoveFiles(imagesRoot, id)
			deleted += n
		}
	}
	return deleted, nil
}

// DeleteLibraryTiers removes one item's tiers; having none is fine.
func DeleteLibraryTiers(repo *repository.LibraryRepo, mgr *tiers.Manager, imagesRoot string) gin.HandlerFunc {
	return func(c *gin.Context) {
		item, ok := waveformItem(c, repo)
		if !ok {
			return
		}
		if _, err := deleteTiers(c.Request.Context(), repo, mgr, imagesRoot, []int64{item.ID}); err != nil {
			writeServerError(c, err)
			return
		}
		c.Status(http.StatusNoContent)
	}
}

// BulkDeleteLibraryTiers is the batch form; Deleted counts files.
func BulkDeleteLibraryTiers(repo *repository.LibraryRepo, collectionsRepo *repository.CollectionsRepo, mgr *tiers.Manager, imagesRoot string) gin.HandlerFunc {
	return func(c *gin.Context) {
		_, ids, ok := bindTierSelection(c, repo, collectionsRepo)
		if !ok {
			return
		}
		deleted, err := deleteTiers(c.Request.Context(), repo, mgr, imagesRoot, ids)
		if err != nil {
			writeServerError(c, err)
			return
		}
		c.JSON(http.StatusOK, BulkDeleteResponse{Deleted: deleted})
	}
}

func hasHeight(h int) func(models.Tier) bool {
	return func(t models.Tier) bool { return t.Height == h }
}
