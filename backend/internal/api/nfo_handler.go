package api

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strconv"

	"github.com/gin-gonic/gin"

	"packrat/backend/internal/itemlock"
	"packrat/backend/internal/models"
	"packrat/backend/internal/nfo"
	"packrat/backend/internal/repository"
)

// writeLibraryItemGetError maps a libraryRepo.Get error the same way every
// other library handler does — ErrNotFound is 404, anything else (a real DB
// failure) is 500 — instead of collapsing both into 404 as this file's three
// handlers previously did.
func writeLibraryItemGetError(c *gin.Context, err error) {
	if errors.Is(err, repository.ErrNotFound) {
		c.JSON(http.StatusNotFound, gin.H{"error": "library item not found"})
		return
	}
	writeServerError(c, err)
}

// writeNFO builds and writes item's .nfo sidecar to disk, overwriting
// whatever is there. Shared by the manual "Generate NFO Now" action and
// every metadata-editing handler that keeps an opted-in item's NFO in sync
// (UpdateLibraryItem, RefreshLibraryItemMetadata, RedownloadLibraryItem).
func writeNFO(ctx context.Context, mediaRoot string, tagsRepo *repository.TagsRepo, item *models.LibraryItem) error {
	tags, err := tagsRepo.TagsForLibraryItem(ctx, item.ID)
	if err != nil {
		return fmt.Errorf("loading tags for nfo: %w", err)
	}
	mediaAbs := filepath.Join(mediaRoot, filepath.FromSlash(item.Path))
	if err := nfo.WriteSidecar(mediaAbs, *item, tags); err != nil {
		return fmt.Errorf("writing nfo file: %w", err)
	}
	return nil
}

// GenerateLibraryItemNFO writes (or overwrites) the item's .nfo sidecar
// on demand — useful right after first enabling "Generate NFO" on an item,
// or any time the user wants to force a refresh outside the normal
// auto-sync-on-edit flow.
func GenerateLibraryItemNFO(mediaRoot string, libraryRepo *repository.LibraryRepo, tagsRepo *repository.TagsRepo) gin.HandlerFunc {
	return func(c *gin.Context) {
		id, err := strconv.ParseInt(c.Param("id"), 10, 64)
		if err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": "invalid id"})
			return
		}

		item, err := libraryRepo.Get(c.Request.Context(), id)
		if err != nil {
			writeLibraryItemGetError(c, err)
			return
		}
		if item.Path == "" {
			c.JSON(http.StatusBadRequest, gin.H{"error": "item has no media file"})
			return
		}
		if !item.GenerateNFO {
			c.JSON(http.StatusBadRequest, gin.H{"error": "Generate NFO is not enabled for this item"})
			return
		}

		if err := writeNFO(c.Request.Context(), mediaRoot, tagsRepo, item); err != nil {
			writeServerError(c, err)
			return
		}
		c.Status(http.StatusNoContent)
	}
}

// GetLibraryItemNFO returns the raw XML contents of an item's .nfo sidecar,
// for the "View Contents" action — 404 if no file has been generated yet
// (e.g. the toggle was just turned on but nothing's been written, or it was
// deleted via BulkDeleteLibraryNFO).
func GetLibraryItemNFO(mediaRoot string, libraryRepo *repository.LibraryRepo) gin.HandlerFunc {
	return func(c *gin.Context) {
		id, err := strconv.ParseInt(c.Param("id"), 10, 64)
		if err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": "invalid id"})
			return
		}

		item, err := libraryRepo.Get(c.Request.Context(), id)
		if err != nil {
			writeLibraryItemGetError(c, err)
			return
		}

		if item.Path == "" {
			c.JSON(http.StatusBadRequest, gin.H{"error": "item has no media file"})
			return
		}

		mediaAbs := filepath.Join(mediaRoot, filepath.FromSlash(item.Path))
		content, err := os.ReadFile(nfo.SidecarPath(mediaAbs))
		if err != nil {
			if os.IsNotExist(err) {
				c.JSON(http.StatusNotFound, gin.H{"error": "no .nfo file has been generated for this item"})
				return
			}
			writeServerError(c, err)
			return
		}
		c.JSON(http.StatusOK, gin.H{"content": string(content)})
	}
}

// BulkDeleteLibraryNFO is POST /api/library/bulk-delete-nfo, the only way to
// delete .nfo sidecars (one item is a list of one). Items without a media file
// or with an active download are skipped. Every other item loses its sidecar,
// whatever its GenerateNFO toggle says (turning the toggle off leaves the file
// behind). With disableGenerateNfo the toggle is turned off too, by a one-column
// update so no rename, remux or sidecar rewrite is triggered; otherwise the
// file reappears on the next relevant edit if the toggle is on.
// All-or-nothing on busy items.
func BulkDeleteLibraryNFO(db *sql.DB, repo *repository.LibraryRepo, downloadsRepo *repository.DownloadsRepo, locks *itemlock.Locks, mediaRoot string) gin.HandlerFunc {
	return func(c *gin.Context) {
		var req BulkDeleteNFORequest
		if err := c.ShouldBindJSON(&req); err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
			return
		}
		if !checkBulkCount(c, len(req.ItemIDs)) {
			return
		}
		ctx := c.Request.Context()
		ids, downloading, err := splitActiveItems(ctx, downloadsRepo, dedupeKeepOrder(req.ItemIDs))
		if err != nil {
			writeServerError(c, err)
			return
		}
		release, ok := locks.TryLockAll(ids)
		if !ok {
			writeItemBusy(c)
			return
		}
		defer release()

		tx, err := db.BeginTx(ctx, nil)
		if err != nil {
			writeServerError(c, err)
			return
		}
		defer tx.Rollback()
		txRepo := repo.WithTx(tx)

		resp := BulkDeleteNFOResponse{Skipped: downloading}
		var sidecars []string
		for _, id := range ids {
			item, err := txRepo.Get(ctx, id)
			if errors.Is(err, repository.ErrNotFound) {
				continue
			}
			if err != nil {
				writeServerError(c, err)
				return
			}
			if item.Path == "" {
				resp.Skipped++
				continue
			}
			if req.DisableGenerateNFO && item.GenerateNFO {
				if err := txRepo.UpdateGenerateNFO(ctx, id, false); err != nil {
					writeServerError(c, err)
					return
				}
				resp.FlagDisabled++
			}
			sidecars = append(sidecars, nfo.SidecarPath(filepath.Join(mediaRoot, filepath.FromSlash(item.Path))))
		}
		if err := tx.Commit(); err != nil {
			writeServerError(c, err)
			return
		}

		// Files only go once the commit has succeeded. One that cannot be removed
		// does not stop the rest, but the request reports it.
		var removeErr error
		for _, path := range sidecars {
			switch err := os.Remove(path); {
			case err == nil:
				resp.Deleted++
			case os.IsNotExist(err):
				resp.NoneFound++
			default:
				removeErr = errors.Join(removeErr, fmt.Errorf("deleting nfo file: %w", err))
			}
		}
		if removeErr != nil {
			writeServerError(c, removeErr)
			return
		}
		c.JSON(http.StatusOK, resp)
	}
}
