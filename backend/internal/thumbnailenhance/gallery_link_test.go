package thumbnailenhance

import (
	"context"
	"image/color"
	"testing"

	"packrat/backend/internal/repository"
)

func (f *fixture) galleryLink() int64 {
	f.t.Helper()
	if g := f.item().ThumbnailGalleryID; g != nil {
		return *g
	}
	return 0
}

// setGalleryLink adds a gallery row and makes it the item's current thumbnail.
func (f *fixture) setGalleryLink() int64 {
	f.t.Helper()
	ctx := context.Background()
	gid, err := repository.NewThumbnailGalleryRepo(f.conn).Create(ctx, f.itemID, "thumbnail-gallery/o.jpg", nil, nil, nil)
	if err != nil {
		f.t.Fatal(err)
	}
	if _, err := f.conn.Exec(`UPDATE library SET thumbnail_gallery_id = ? WHERE id = ?`, gid, f.itemID); err != nil {
		f.t.Fatal(err)
	}
	return gid
}

func (f *fixture) originalGalleryID() int64 {
	f.t.Helper()
	o, err := f.deps.OriginalsRepo.GetWithCreatedAt(context.Background(), f.itemID)
	if err != nil {
		f.t.Fatal(err)
	}
	if o.OriginalGalleryID == nil {
		return 0
	}
	return *o.OriginalGalleryID
}

// Enhancing clears the link (an enhanced image is not the gallery image) and
// the first backup keeps it; a re-enhance keeps that first backup (and its id);
// a revert points at the original gallery image again.
func TestEnhanceClearsTheGalleryLinkAndRevertRestoresIt(t *testing.T) {
	ctx := context.Background()
	f := newFixture(t, false)
	gid := f.setGalleryLink()
	upscaled := pngBytes(t, 8, color.RGBA{G: 200, A: 255})

	if err := f.run(f.upscaler(upscaled), false); err != nil {
		t.Fatal(err)
	}
	if got := f.galleryLink(); got != 0 {
		t.Errorf("link after enhance = %d, want cleared", got)
	}
	if got := f.originalGalleryID(); got != gid {
		t.Errorf("backup original_gallery_id = %d, want %d", got, gid)
	}

	// Re-enhance: the first backup row (and its id) is kept although the library link is NULL now.
	cfg := config{minDim: 720, factor: 4, targetMode: "factor", upscaler: "u"}
	if err := enhanceOne(ctx, f.deps, f.upscaler(upscaled), cfg, *f.item(), f.thumbAbs, 8, 8, int64(len(upscaled)), "manual", modeSharpen); err != nil {
		t.Fatal(err)
	}
	if got := f.originalGalleryID(); got != gid {
		t.Errorf("backup original_gallery_id after re-enhance = %d, want %d", got, gid)
	}
	if got := f.galleryLink(); got != 0 {
		t.Errorf("link after re-enhance = %d, want cleared", got)
	}

	if err := RevertOriginal(ctx, f.deps, f.itemID); err != nil {
		t.Fatal(err)
	}
	if got := f.galleryLink(); got != gid {
		t.Errorf("link after revert = %d, want %d", got, gid)
	}
}

// If the original gallery image was deleted meanwhile, the FK nulled the
// backup's id and the revert leaves the link empty.
func TestRevertAfterTheOriginalGalleryImageWasDeleted(t *testing.T) {
	ctx := context.Background()
	f := newFixture(t, false)
	gid := f.setGalleryLink()
	upscaled := pngBytes(t, 8, color.RGBA{G: 200, A: 255})
	if err := f.run(f.upscaler(upscaled), false); err != nil {
		t.Fatal(err)
	}
	if _, err := f.conn.Exec(`DELETE FROM thumbnail_gallery WHERE id = ?`, gid); err != nil {
		t.Fatal(err)
	}
	if got := f.originalGalleryID(); got != 0 {
		t.Fatalf("backup id = %d after the gallery delete, want NULL", got)
	}
	if err := RevertOriginal(ctx, f.deps, f.itemID); err != nil {
		t.Fatal(err)
	}
	if got := f.galleryLink(); got != 0 {
		t.Errorf("link after revert = %d, want none", got)
	}
}

// An item whose thumbnail was no gallery image has a NULL original id, and Keep
// Enhanced (DeleteOriginal) just drops the backup row.
func TestBackupWithoutAGalleryLinkAndKeepEnhanced(t *testing.T) {
	ctx := context.Background()
	f := newFixture(t, false)
	upscaled := pngBytes(t, 8, color.RGBA{G: 200, A: 255})
	if err := f.run(f.upscaler(upscaled), false); err != nil {
		t.Fatal(err)
	}
	if got := f.originalGalleryID(); got != 0 {
		t.Errorf("backup id = %d, want NULL", got)
	}
	if err := DeleteOriginal(ctx, f.deps, f.itemID); err != nil {
		t.Fatal(err)
	}
	if f.backupRows() != 0 {
		t.Error("the backup row must be gone")
	}
	if got := f.galleryLink(); got != 0 {
		t.Errorf("link = %d, want none", got)
	}
}

func (f *fixture) enhancedMode() string {
	f.t.Helper()
	if m := f.item().ThumbnailEnhancedMode; m != nil {
		return *m
	}
	return ""
}

// An original that was itself an enhanced gallery copy keeps its chip after a revert: the revert
// reads the mode of the gallery row the backup points at.
func TestRevertToAnEnhancedGalleryCopyRestoresTheMode(t *testing.T) {
	ctx := context.Background()
	f := newFixture(t, false)
	gid := f.setGalleryLink()
	if err := repository.NewThumbnailGalleryRepo(f.conn).SetEnhancedMode(ctx, gid, "sharpen"); err != nil {
		t.Fatal(err)
	}
	upscaled := pngBytes(t, 8, color.RGBA{G: 200, A: 255})
	if err := f.run(f.upscaler(upscaled), false); err != nil {
		t.Fatal(err)
	}
	if got := f.enhancedMode(); got != "upscale" {
		t.Fatalf("mode after enhance = %q, want upscale", got)
	}
	if err := RevertOriginal(ctx, f.deps, f.itemID); err != nil {
		t.Fatal(err)
	}
	if got := f.galleryLink(); got != gid {
		t.Errorf("link after revert = %d, want %d", got, gid)
	}
	if got := f.enhancedMode(); got != "sharpen" {
		t.Errorf("mode after revert = %q, want sharpen (the copy's mode)", got)
	}
}

// A plain original gallery row restores no mode, and with the row deleted the revert does not
// error and clears the mode.
func TestRevertWithAPlainOrDeletedOriginalGalleryRowClearsTheMode(t *testing.T) {
	ctx := context.Background()
	upscaled := pngBytes(t, 8, color.RGBA{G: 200, A: 255})

	f := newFixture(t, false)
	f.setGalleryLink()
	if err := f.run(f.upscaler(upscaled), false); err != nil {
		t.Fatal(err)
	}
	if err := RevertOriginal(ctx, f.deps, f.itemID); err != nil {
		t.Fatal(err)
	}
	if got := f.enhancedMode(); got != "" {
		t.Errorf("plain original row: mode after revert = %q, want none", got)
	}

	f = newFixture(t, false)
	gid := f.setGalleryLink()
	if err := repository.NewThumbnailGalleryRepo(f.conn).SetEnhancedMode(ctx, gid, "upscale"); err != nil {
		t.Fatal(err)
	}
	if err := f.run(f.upscaler(upscaled), false); err != nil {
		t.Fatal(err)
	}
	if _, err := f.conn.Exec(`DELETE FROM thumbnail_gallery WHERE id = ?`, gid); err != nil {
		t.Fatal(err)
	}
	if err := RevertOriginal(ctx, f.deps, f.itemID); err != nil {
		t.Fatalf("revert with the gallery row deleted: %v", err)
	}
	if got := f.enhancedMode(); got != "" {
		t.Errorf("deleted original row: mode after revert = %q, want none", got)
	}
	if got := f.galleryLink(); got != 0 {
		t.Errorf("link = %d, want none", got)
	}
}
