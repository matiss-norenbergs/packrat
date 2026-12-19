// Package thumbwrite replaces an item's sidecar thumbnail without ever leaving
// the item half-changed. It is the one place that writes the sidecar: AI
// enhancement and revert (thumbnailenhance) and every thumbnail action of the
// API (set, quick grab, gallery apply, frame-match accept, redownload) call
// Replace, so neither package depends on the other's internals.
package thumbwrite

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"image"
	_ "image/jpeg"
	_ "image/png"
	"log"
	"os"
	"path/filepath"
	"strings"

	"packrat/backend/internal/fsutil"
	"packrat/backend/internal/imageproc"
	"packrat/backend/internal/models"
	"packrat/backend/internal/repository"
)

// Tiers is the derivative set generated for every library thumbnail.
var Tiers = []imageproc.Tier{
	{Name: "small", MaxWidth: imageproc.ThumbnailSmallWidth},
	{Name: "medium", MaxWidth: imageproc.ThumbnailMediumWidth},
}

// ErrNotAnImage is returned (wrapped) when the data is not a decodable image.
// Nothing has been changed when it is returned.
var ErrNotAnImage = errors.New("the data is not a decodable image")

// Seams for the failure-injection tests (in any package); production always
// uses the defaults.
var (
	// RenameFile moves the temp file over the sidecar.
	RenameFile = os.Rename
	// UpdateRow writes the thumbnail path, tiers, dimensions, enhanced mode and gallery link in one statement.
	UpdateRow = func(ctx context.Context, repo *repository.LibraryRepo, id int64, thumbnail, small, medium *string, w, h *int, enhancedMode *string, galleryID *int64) error {
		return repo.UpdateThumbnailAndTiers(ctx, id, thumbnail, small, medium, w, h, enhancedMode, galleryID)
	}
)

// ConvertToJPEG converts a non-JPEG image to a JPEG sidecar (a seam so tests can
// inject a failure); production always uses imageproc.BytesToJPEG.
var ConvertToJPEG = imageproc.BytesToJPEG

// Params describes one replacement.
type Params struct {
	Repo       *repository.LibraryRepo
	FFmpegPath string
	ImagesRoot string
	// MediaRoot is the media root; with it Replace can tell that ThumbAbs is the
	// item's own media file (never converted). Empty skips that comparison; image
	// items are always recognised from the row.
	MediaRoot string
	ID        int64
	// ThumbAbs is the sidecar's absolute path.
	ThumbAbs string
	// ThumbRel is the sidecar's path relative to the media root, written to the
	// row's thumbnail column (also when it was NULL). Nil keeps whatever the row has.
	ThumbRel *string
	Data     []byte
	// EnhancedMode is the AI enhancement ("upscale" or "sharpen") that produced
	// Data. Empty means the row's marker is cleared. Only an enhancement run sets
	// it from scratch; applying a gallery copy that carries a mode passes it, and
	// Revert passes the mode of the original's gallery copy when it was one.
	// Every other way of changing the thumbnail passes nothing.
	EnhancedMode string
	// GalleryID is the thumbnail_gallery row Data was copied from (applying a
	// gallery image, or reverting to an original that was one). Nil means Data
	// is not a gallery image, and the row's link is cleared in the same
	// statement: every other way of changing the thumbnail passes nil.
	GalleryID *int64
}

// Result describes the thumbnail that is now in place.
type Result struct {
	Width, Height int
	Size          int64
}

// Replace puts Data in place as the item's sidecar thumbnail and regenerates
// its WebP tiers. Callers should hold the item lock for the call (the sidecar
// is a companion file of the media file) and must not hold a database
// transaction: the database step is a single statement.
//
// Order — everything that can fail happens before the sidecar is touched:
//
//  0. data the decoder can't read stops here (ErrNotAnImage); then, for a .jpg/.jpeg sidecar of a
//     non-image item, a PNG/WebP/GIF/BMP is converted to a real JPEG (transparency flattened onto
//     black; a JPEG is never re-encoded; a failed conversion is logged and the original bytes kept)
//     a. write the data to a temp file next to the sidecar (.packrat-thumb-*, same filesystem)
//     b. probe the temp file for the dimensions and size that get stored
//     c. generate the tiers from the temp file (new uuid file names, nothing overwritten)
//     d. point the row at the sidecar path, new tiers and dimensions, and set or clear the
//     enhanced mode and gallery link (one statement)
//     e. rename the temp file over the sidecar (atomic); if that fails, restore the row
//     f. only then delete the old derivative files (best effort)
//
// On any error before (f) the sidecar, the old derivatives and the library row
// are as they were, and the temp file and the new tier files are removed.
func Replace(ctx context.Context, p Params) (Result, error) {
	existing, err := p.Repo.Get(ctx, p.ID)
	if err != nil {
		return Result{}, fmt.Errorf("reloading item: %w", err)
	}
	thumbnail := p.ThumbRel
	if thumbnail == nil {
		thumbnail = existing.Thumbnail
	}

	// The gate is applied to the original bytes, so conversion (ffmpeg reads more formats than the
	// Go decoder, e.g. WebP) never makes a refused input acceptable.
	if _, _, err := image.DecodeConfig(bytes.NewReader(p.Data)); err != nil {
		return Result{}, fmt.Errorf("probing thumbnail: %w: %v", ErrNotAnImage, err)
	}
	data := p.Data
	if shouldConvert(p, existing, data) {
		if out, err := ConvertToJPEG(ctx, p.FFmpegPath, data); err != nil {
			log.Printf("thumbwrite: item %d: converting the thumbnail to JPEG failed, keeping the original bytes: %v", p.ID, err)
		} else {
			data = out
		}
	}

	tmpAbs, err := writeSiblingTemp(p.ThumbAbs, data)
	if err != nil {
		return Result{}, err
	}
	committed := false
	defer func() {
		if !committed {
			os.Remove(tmpAbs)
		}
	}()

	w, h, s, err := Probe(tmpAbs)
	if err != nil {
		return Result{}, fmt.Errorf("probing thumbnail: %w", err)
	}

	tiers, err := imageproc.GenerateTiersFromPath(ctx, p.FFmpegPath, p.ImagesRoot, "library", p.ID, tmpAbs, Tiers)
	if err != nil {
		return Result{}, fmt.Errorf("generating thumbnail derivatives: %w", err)
	}
	small, medium := tiers[0], tiers[1]
	removeNewTiers := func() {
		for _, rel := range tiers {
			if err := os.Remove(filepath.Join(p.ImagesRoot, filepath.FromSlash(rel))); err != nil && !os.IsNotExist(err) {
				log.Printf("thumbwrite: item %d: removing unused new derivative %s failed: %v", p.ID, rel, err)
			}
		}
	}

	var enhancedMode *string
	if p.EnhancedMode != "" {
		enhancedMode = &p.EnhancedMode
	}
	if err := UpdateRow(ctx, p.Repo, p.ID, thumbnail, &small, &medium, &w, &h, enhancedMode, p.GalleryID); err != nil {
		removeNewTiers()
		return Result{}, fmt.Errorf("updating thumbnail row: %w", err)
	}

	if err := RenameFile(tmpAbs, p.ThumbAbs); err != nil {
		// Put the row back before anything is deleted: the old derivatives still exist.
		if rerr := UpdateRow(context.WithoutCancel(ctx), p.Repo, p.ID, existing.Thumbnail,
			existing.ThumbnailSmallPath, existing.ThumbnailMediumPath, existing.ThumbnailWidth, existing.ThumbnailHeight, existing.ThumbnailEnhancedMode, existing.ThumbnailGalleryID); rerr != nil {
			// The row still names the new tiers, so they must stay on disk.
			log.Printf("thumbwrite: item %d: restoring the thumbnail row after a failed rename failed: %v", p.ID, rerr)
		} else {
			removeNewTiers()
		}
		return Result{}, fmt.Errorf("replacing thumbnail file: %w", err)
	}
	committed = true

	for _, old := range []*string{existing.ThumbnailSmallPath, existing.ThumbnailMediumPath} {
		if old == nil {
			continue
		}
		abs := filepath.Join(p.ImagesRoot, filepath.FromSlash(*old))
		if err := os.Remove(abs); err != nil && !os.IsNotExist(err) {
			log.Printf("thumbwrite: item %d: failed to delete old derivative %s: %v", p.ID, abs, err)
		}
	}

	return Result{Width: w, Height: h, Size: s}, nil
}

// shouldConvert reports whether data must become a JPEG: the destination is a
// .jpg/.jpeg sidecar of an item that is not an image item (an image item's
// "thumbnail" is its media file, which is never re-encoded), and data is a
// raster image in another format.
func shouldConvert(p Params, item *models.LibraryItem, data []byte) bool {
	if ext := strings.ToLower(filepath.Ext(p.ThumbAbs)); ext != ".jpg" && ext != ".jpeg" {
		return false
	}
	if item.IsImageItem() {
		return false
	}
	if p.MediaRoot != "" && item.Path != "" {
		media := filepath.Join(p.MediaRoot, filepath.FromSlash(item.Path))
		if filepath.Clean(media) == filepath.Clean(p.ThumbAbs) {
			return false
		}
	}
	return imageproc.NeedsJPEGConversion(data)
}

// writeSiblingTemp writes data to a new ".packrat-thumb-<random><ext>" file in
// the sidecar's own directory (same filesystem, so the final rename is atomic),
// with the sidecar's permissions (0644 when it doesn't exist), and returns its
// path. The file is removed on any error. Abandoned ones (a crash) are removed
// at startup by fsutil.CleanStaleEmbedTemps and ignored by the importer scan.
func writeSiblingTemp(thumbAbs string, data []byte) (string, error) {
	ext := filepath.Ext(thumbAbs)
	if ext == "" {
		ext = ".jpg"
	}
	perm := os.FileMode(0o644)
	if info, err := os.Stat(thumbAbs); err == nil {
		perm = info.Mode().Perm()
	}
	tmp, err := os.CreateTemp(filepath.Dir(thumbAbs), fsutil.ThumbTmpPrefix+"*"+ext)
	if err != nil {
		return "", fmt.Errorf("creating temp thumbnail file: %w", err)
	}
	tmpAbs := tmp.Name()
	fail := func(err error) (string, error) {
		tmp.Close()
		os.Remove(tmpAbs)
		return "", fmt.Errorf("writing temp thumbnail file: %w", err)
	}
	if _, err := tmp.Write(data); err != nil {
		return fail(err)
	}
	if err := tmp.Sync(); err != nil {
		return fail(err)
	}
	if err := tmp.Close(); err != nil {
		os.Remove(tmpAbs)
		return "", fmt.Errorf("writing temp thumbnail file: %w", err)
	}
	if err := os.Chmod(tmpAbs, perm); err != nil {
		os.Remove(tmpAbs)
		return "", fmt.Errorf("writing temp thumbnail file: %w", err)
	}
	return tmpAbs, nil
}

// Probe reads an image file's dimensions (header only, no full decode)
// and byte size. A file that isn't a decodable image wraps ErrNotAnImage.
func Probe(abs string) (width, height int, size int64, err error) {
	info, err := os.Stat(abs)
	if err != nil {
		return 0, 0, 0, err
	}
	f, err := os.Open(abs)
	if err != nil {
		return 0, 0, 0, err
	}
	defer f.Close()

	cfg, _, err := image.DecodeConfig(f)
	if err != nil {
		return 0, 0, 0, fmt.Errorf("%w: %v", ErrNotAnImage, err)
	}
	return cfg.Width, cfg.Height, info.Size(), nil
}
