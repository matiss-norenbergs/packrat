package api

import (
	"bytes"
	"encoding/base64"
	"errors"
	"fmt"
	"image"
	_ "image/jpeg"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strconv"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"

	"packrat/backend/internal/itemlock"
	"packrat/backend/internal/models"
	"packrat/backend/internal/repository"
)

// readCurrentThumbnail returns the item's active thumbnail image bytes —
// the full-resolution original under MediaRoot (item.Thumbnail) if present,
// falling back to the best available ImagesRoot derivative for items that
// only have those (e.g. a ghost's fetched thumbnail has no MediaRoot copy,
// see fetchGhostThumbnail). Also returns the extension for the image's real
// format, detected from the bytes: the sidecar is usually a JPEG but can be a
// PNG (an upload or a fetched thumbnail), and derivatives are WebP — the
// caller needs the real extension to save a correctly-labeled copy.
func readCurrentThumbnail(mediaRoot, imagesRoot string, item *models.LibraryItem) (data []byte, ext string, err error) {
	if item.Thumbnail != nil {
		data, err = os.ReadFile(filepath.Join(mediaRoot, filepath.FromSlash(*item.Thumbnail)))
		return data, imageExtFor(data, ".jpg"), err
	}
	if item.ThumbnailMediumPath != nil {
		data, err = os.ReadFile(filepath.Join(imagesRoot, filepath.FromSlash(*item.ThumbnailMediumPath)))
		return data, imageExtFor(data, filepath.Ext(*item.ThumbnailMediumPath)), err
	}
	if item.ThumbnailSmallPath != nil {
		data, err = os.ReadFile(filepath.Join(imagesRoot, filepath.FromSlash(*item.ThumbnailSmallPath)))
		return data, imageExtFor(data, filepath.Ext(*item.ThumbnailSmallPath)), err
	}
	return nil, "", fmt.Errorf("item has no thumbnail")
}

// imageExtFor returns the file extension for the image format of data
// (sniffed from its magic bytes), or fallback when it is not a format we
// recognise.
func imageExtFor(data []byte, fallback string) string {
	switch http.DetectContentType(data) {
	case "image/jpeg":
		return ".jpg"
	case "image/png":
		return ".png"
	case "image/webp":
		return ".webp"
	case "image/gif":
		return ".gif"
	}
	return fallback
}

// SaveLibraryThumbnailToGallery saves an image to a library item's
// thumbnail gallery without touching its active thumbnail. Two frontend
// entry points share this one handler:
//   - The Thumbnail submenu's "Save in Thumbnail Gallery" item calls it
//     with no body — a copy of the item's current active thumbnail is
//     saved to the gallery as-is.
//   - The "Choose from Video" dialog's floating per-frame icon calls it
//     with {imageBase64} — the exact bytes already displayed for that
//     candidate, saved as-is.
//
// The no-body copy is the current thumbnail, so it becomes the item's
// thumbnail_gallery_id (see LinkThumbnailToGallery); a body is a different frame
// and leaves the link alone.
func SaveLibraryThumbnailToGallery(mediaRoot, imagesRoot string, libraryRepo *repository.LibraryRepo, galleryRepo *repository.ThumbnailGalleryRepo) gin.HandlerFunc {
	return func(c *gin.Context) {
		ctx := c.Request.Context()
		id, err := strconv.ParseInt(c.Param("id"), 10, 64)
		if err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": "invalid id"})
			return
		}

		item, err := libraryRepo.Get(ctx, id)
		if err != nil {
			if errors.Is(err, repository.ErrNotFound) {
				c.JSON(http.StatusNotFound, gin.H{"error": "library item not found"})
				return
			}
			writeServerError(c, err)
			return
		}

		var req SaveThumbnailToGalleryRequest
		if c.Request.ContentLength > 0 {
			if err := c.ShouldBindJSON(&req); err != nil {
				c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
				return
			}
		}

		var data []byte
		ext := ".jpg"
		if req.ImageBase64 != "" {
			data, err = base64.StdEncoding.DecodeString(req.ImageBase64)
			if err != nil {
				c.JSON(http.StatusBadRequest, gin.H{"error": "invalid image data: " + err.Error()})
				return
			}
			ext = imageExtFor(data, ext)
		} else {
			data, ext, err = readCurrentThumbnail(mediaRoot, imagesRoot, item)
			if err != nil {
				c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
				return
			}
		}

		var width, height *int
		if cfg, _, err := image.DecodeConfig(bytes.NewReader(data)); err == nil {
			w, h := cfg.Width, cfg.Height
			width, height = &w, &h
		}

		dir := filepath.Join(imagesRoot, "thumbnail-gallery", strconv.FormatInt(id, 10))
		if err := os.MkdirAll(dir, 0o755); err != nil {
			writeServerError(c, err)
			return
		}
		filename := uuid.NewString() + ext
		abs := filepath.Join(dir, filename)
		if err := os.WriteFile(abs, data, 0o644); err != nil {
			writeServerError(c, err)
			return
		}
		rel := filepath.ToSlash(filepath.Join("thumbnail-gallery", strconv.FormatInt(id, 10), filename))

		galleryID, err := galleryRepo.Create(ctx, id, rel, width, height, req.TimestampSeconds)
		if err != nil {
			writeServerError(c, err)
			return
		}
		img, err := galleryRepo.Get(ctx, galleryID)
		if err != nil {
			writeServerError(c, err)
			return
		}
		// A copy of the CURRENT thumbnail is that thumbnail: mark the new row as it. A client-sent
		// frame (imageBase64) is a different image and is not linked. No item lock is held here, so
		// the link is guarded by the tier paths read above: a concurrent replace changes them and
		// this becomes a no-op. Failing to link must not fail the save (the image is already saved).
		//
		// The copy keeps the item's enhanced marker, but only when the guarded link took: the guard
		// (tier paths unchanged since the read) also proves the bytes still match the marker read
		// with the item. A failed link means a concurrent change, so the row stays without a mode.
		if req.ImageBase64 == "" {
			linked, err := libraryRepo.LinkThumbnailToGallery(ctx, id, galleryID, item.ThumbnailSmallPath, item.ThumbnailMediumPath)
			if err != nil {
				log.Printf("thumbnail gallery: linking item %d to gallery image %d failed: %v", id, galleryID, err)
			} else if linked && item.ThumbnailEnhancedMode != nil {
				if err := galleryRepo.SetEnhancedMode(ctx, galleryID, *item.ThumbnailEnhancedMode); err != nil {
					log.Printf("thumbnail gallery: recording enhanced mode on gallery image %d failed: %v", galleryID, err)
				} else if fresh, err := galleryRepo.Get(ctx, galleryID); err == nil {
					img = fresh
				}
			}
		}
		c.JSON(http.StatusCreated, toThumbnailGalleryImageResponse(img))
	}
}

// ListLibraryThumbnailGallery returns an item's saved gallery images.
func ListLibraryThumbnailGallery(libraryRepo *repository.LibraryRepo, galleryRepo *repository.ThumbnailGalleryRepo) gin.HandlerFunc {
	return func(c *gin.Context) {
		ctx := c.Request.Context()
		id, err := strconv.ParseInt(c.Param("id"), 10, 64)
		if err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": "invalid id"})
			return
		}
		if _, err := libraryRepo.Get(ctx, id); err != nil {
			if errors.Is(err, repository.ErrNotFound) {
				c.JSON(http.StatusNotFound, gin.H{"error": "library item not found"})
				return
			}
			writeServerError(c, err)
			return
		}

		images, err := galleryRepo.ListByLibraryItemID(ctx, id)
		if err != nil {
			writeServerError(c, err)
			return
		}
		out := make([]ThumbnailGalleryImageResponse, len(images))
		for i, img := range images {
			out[i] = toThumbnailGalleryImageResponse(img)
		}
		c.JSON(http.StatusOK, gin.H{"images": out})
	}
}

// ApplyLibraryThumbnailFromGallery makes an already-saved gallery image the
// item's active thumbnail — the gallery-side equivalent of SetLibraryThumbnail,
// reusing the same writeThumbnailAndRespond finish (safe replace, stale
// AI-enhancement backup cleanup, response shape).
func ApplyLibraryThumbnailFromGallery(mediaRoot, imagesRoot, ffmpegPath string, libraryRepo *repository.LibraryRepo, galleryRepo *repository.ThumbnailGalleryRepo, responder *ItemResponder, originalsRepo *repository.ThumbnailEnhancementOriginalsRepo, locks *itemlock.Locks) gin.HandlerFunc {
	return func(c *gin.Context) {
		ctx := c.Request.Context()
		id, err := strconv.ParseInt(c.Param("id"), 10, 64)
		if err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": "invalid id"})
			return
		}
		galleryID, err := strconv.ParseInt(c.Param("galleryId"), 10, 64)
		if err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": "invalid gallery id"})
			return
		}

		img, err := galleryRepo.Get(ctx, galleryID)
		if err != nil {
			if errors.Is(err, repository.ErrNotFound) {
				c.JSON(http.StatusNotFound, gin.H{"error": "gallery image not found"})
				return
			}
			writeServerError(c, err)
			return
		}
		if img.LibraryItemID != id {
			c.JSON(http.StatusBadRequest, gin.H{"error": "gallery image does not belong to this item"})
			return
		}

		item, err := libraryRepo.Get(ctx, id)
		if err != nil {
			if errors.Is(err, repository.ErrNotFound) {
				c.JSON(http.StatusNotFound, gin.H{"error": "library item not found"})
				return
			}
			writeServerError(c, err)
			return
		}
		if item.Path == "" {
			c.JSON(http.StatusBadRequest, gin.H{"error": "item has no media file"})
			return
		}

		data, err := os.ReadFile(filepath.Join(imagesRoot, filepath.FromSlash(img.ImagePath)))
		if err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": "reading gallery image: " + err.Error()})
			return
		}

		if isImageItem(item) {
			setImageItemThumbnailTiers(c, libraryRepo, responder, originalsRepo, item, imagesRoot, ffmpegPath, data, &galleryID)
			return
		}

		mediaAbs := filepath.Join(mediaRoot, filepath.FromSlash(item.Path))
		thumbAbs := thumbnailAbsPathFor(mediaAbs)
		if pathIsMedia(mediaRoot, item, thumbAbs) {
			c.JSON(http.StatusBadRequest, gin.H{"error": errImageItemThumbnail})
			return
		}

		writeThumbnailAndRespond(c, thumbnailCommit{libraryRepo, responder, originalsRepo, locks, mediaRoot, imagesRoot, ffmpegPath}, id, item.Path, thumbAbs, data, false, &galleryID, enhancedModeValue(img.EnhancedMode))
	}
}

// enhancedModeValue is a gallery row's enhanced mode as thumbwrite wants it ("" for none).
func enhancedModeValue(m *string) string {
	if m == nil {
		return ""
	}
	return *m
}

// writeGalleryForeign answers the 400 for gallery ids that do not belong to the
// item in the URL.
func writeGalleryForeign(c *gin.Context, foreign []int64) {
	c.JSON(http.StatusBadRequest, gin.H{
		"error":      "gallery images do not belong to this item",
		"invalidIds": foreign,
	})
}

// BulkSetLibraryThumbnailGalleryFavorite is
// POST /api/library/:id/thumbnail/gallery/bulk-favorite: it sets the favorite
// flag of the listed gallery images in one transaction. A gallery id that
// belongs to another item, or does not exist at all, fails the WHOLE request
// with 400 listing the offending ids ("invalidIds") and changes nothing. The
// notDownloading route guard applies to the whole request (409).
func BulkSetLibraryThumbnailGalleryFavorite(galleryRepo *repository.ThumbnailGalleryRepo) gin.HandlerFunc {
	return func(c *gin.Context) {
		itemID, err := strconv.ParseInt(c.Param("id"), 10, 64)
		if err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": "invalid id"})
			return
		}
		var req BulkGalleryFavoriteRequest
		if err := c.ShouldBindJSON(&req); err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
			return
		}
		if !checkBulkCount(c, len(req.GalleryIDs)) {
			return
		}
		updated, foreign, missing, err := galleryRepo.SetFavoriteForItem(c.Request.Context(), itemID, dedupeKeepOrder(req.GalleryIDs), req.IsFavorite)
		if err != nil {
			writeServerError(c, err)
			return
		}
		if bad := append(append([]int64{}, foreign...), missing...); len(bad) > 0 {
			writeGalleryForeign(c, bad)
			return
		}
		c.JSON(http.StatusOK, BulkUpdatedResponse{Updated: updated})
	}
}

// BulkDeleteLibraryThumbnailGalleryImages is
// POST /api/library/:id/thumbnail/gallery/bulk-delete: rows are deleted in one
// transaction, and only after the commit are the image files removed, best
// effort. A gallery id that belongs to another item fails the WHOLE request
// with 400 listing the offending ids; ids that do not exist at all are ignored.
func BulkDeleteLibraryThumbnailGalleryImages(imagesRoot string, galleryRepo *repository.ThumbnailGalleryRepo) gin.HandlerFunc {
	return func(c *gin.Context) {
		itemID, err := strconv.ParseInt(c.Param("id"), 10, 64)
		if err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": "invalid id"})
			return
		}
		var req BulkGalleryDeleteRequest
		if err := c.ShouldBindJSON(&req); err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
			return
		}
		if !checkBulkCount(c, len(req.GalleryIDs)) {
			return
		}
		removed, foreign, err := galleryRepo.DeleteForItem(c.Request.Context(), itemID, dedupeKeepOrder(req.GalleryIDs))
		if err != nil {
			writeServerError(c, err)
			return
		}
		if len(foreign) > 0 {
			writeGalleryForeign(c, foreign)
			return
		}
		for _, img := range removed {
			abs := filepath.Join(imagesRoot, filepath.FromSlash(img.ImagePath))
			if err := os.Remove(abs); err != nil && !os.IsNotExist(err) {
				log.Printf("thumbnail gallery: failed to delete %s: %v", abs, err)
			}
		}
		c.JSON(http.StatusOK, BulkDeleteResponse{Deleted: len(removed)})
	}
}
