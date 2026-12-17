package api

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/http"
	"testing"

	"github.com/gin-gonic/gin"

	"packrat/backend/internal/repository"
)

// markItemEnhanced makes the item's current thumbnail an enhancement result.
func (e *swEnv) markItemEnhanced(t *testing.T, mode string) {
	t.Helper()
	ctx := context.Background()
	it, err := e.library.Get(ctx, e.id)
	if err != nil {
		t.Fatal(err)
	}
	if err := e.library.UpdateThumbnailAndTiers(ctx, e.id, it.Thumbnail, it.ThumbnailSmallPath, it.ThumbnailMediumPath, it.ThumbnailWidth, it.ThumbnailHeight, &mode, nil); err != nil {
		t.Fatal(err)
	}
}

func (e *swEnv) itemMode(t *testing.T) string {
	t.Helper()
	it, err := e.library.Get(context.Background(), e.id)
	if err != nil {
		t.Fatal(err)
	}
	if it.ThumbnailEnhancedMode == nil {
		return ""
	}
	return *it.ThumbnailEnhancedMode
}

// saveToGallery posts "Save in Thumbnail Gallery" and returns the 201 body's id and enhancedMode.
func (e *swEnv) saveToGallery(t *testing.T, gal *repository.ThumbnailGalleryRepo, body string) (int64, *string) {
	t.Helper()
	h := SaveLibraryThumbnailToGallery(e.mediaRoot, e.imagesRoot, e.library, gal)
	w := e.do(t, h, http.MethodPost, fmt.Sprintf("/library/%d/thumbnail/gallery", e.id), "/library/:id/thumbnail/gallery", body)
	if w.Code != http.StatusCreated {
		t.Fatalf("status %d: %s", w.Code, w.Body)
	}
	var r struct {
		ID           int64   `json:"id"`
		EnhancedMode *string `json:"enhancedMode"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &r); err != nil {
		t.Fatal(err)
	}
	var raw map[string]json.RawMessage
	_ = json.Unmarshal(w.Body.Bytes(), &raw)
	if _, ok := raw["enhancedMode"]; !ok {
		t.Fatalf("response has no enhancedMode key: %s", w.Body)
	}
	return r.ID, r.EnhancedMode
}

func (e *swEnv) apply(t *testing.T, gal *repository.ThumbnailGalleryRepo, gid int64) {
	t.Helper()
	h := ApplyLibraryThumbnailFromGallery(e.mediaRoot, e.imagesRoot, e.fakeFFmpeg(e.newBytes, false), e.library, gal, e.responder(), e.originals, e.mgr.ItemLocks())
	w := e.do(t, h, http.MethodPost, fmt.Sprintf("/library/%d/thumbnail/gallery/%d/apply", e.id, gid), "/library/:id/thumbnail/gallery/:galleryId/apply", "")
	if w.Code != http.StatusOK {
		t.Fatalf("status %d: %s", w.Code, w.Body)
	}
}

// A copy of an enhanced thumbnail keeps the mode, in the 201 response and the row; a copy of a
// plain thumbnail and a client frame (imageBase64) stay null even while the item is enhanced.
func TestSaveToGalleryCopiesTheEnhancedMarker(t *testing.T) {
	e := newSWEnv(t)
	gal := repository.NewThumbnailGalleryRepo(e.conn)

	if _, mode := e.saveToGallery(t, gal, ""); mode != nil {
		t.Fatalf("plain item: enhancedMode = %q, want null", *mode)
	}

	e.markItemEnhanced(t, "sharpen")
	id, mode := e.saveToGallery(t, gal, "")
	if mode == nil || *mode != "sharpen" {
		t.Fatalf("enhanced item: response enhancedMode = %v, want sharpen", mode)
	}
	row, err := gal.Get(context.Background(), id)
	if err != nil || row.EnhancedMode == nil || *row.EnhancedMode != "sharpen" {
		t.Fatalf("row = %+v (%v), want sharpen", row, err)
	}
	if e.itemMode(t) != "sharpen" {
		t.Errorf("the item's own marker changed to %q", e.itemMode(t))
	}

	frame := fmt.Sprintf(`{"imageBase64":%q}`, base64.StdEncoding.EncodeToString(e.newBytes))
	if _, mode := e.saveToGallery(t, gal, frame); mode != nil {
		t.Errorf("client frame: enhancedMode = %q, want null", *mode)
	}
}

// If the guarded link does not take (a concurrent thumbnail change moved the tier paths between
// the read and the link, simulated with a trigger), the row is saved with no mode.
func TestSaveToGalleryDoesNotCopyTheMarkerWhenTheLinkDoesNotTake(t *testing.T) {
	e := newSWEnv(t)
	gal := repository.NewThumbnailGalleryRepo(e.conn)
	e.markItemEnhanced(t, "upscale")
	if _, err := e.conn.Exec(`CREATE TRIGGER race AFTER INSERT ON thumbnail_gallery BEGIN
		UPDATE library SET thumbnail_small_path = 'moved.webp', thumbnail_enhanced_mode = NULL WHERE id = new.library_item_id; END`); err != nil {
		t.Fatal(err)
	}

	id, mode := e.saveToGallery(t, gal, "")
	if mode != nil {
		t.Fatalf("response enhancedMode = %q, want null", *mode)
	}
	row, err := gal.Get(context.Background(), id)
	if err != nil || row.EnhancedMode != nil {
		t.Fatalf("row = %+v (%v), want no mode", row, err)
	}
	if l := e.galleryLink(t); l != nil {
		t.Errorf("link = %d, want none (the guard failed)", *l)
	}
}

// Applying an enhanced copy restores the item's marker; applying a plain row clears it.
func TestApplyGalleryImageRestoresOrClearsTheEnhancedMarker(t *testing.T) {
	e := newSWEnv(t)
	gal := repository.NewThumbnailGalleryRepo(e.conn)
	plain := e.addGalleryImage(t, gal, e.oldBytes)
	enhanced := e.addGalleryImage(t, gal, e.newBytes)
	if err := gal.SetEnhancedMode(context.Background(), enhanced, "upscale"); err != nil {
		t.Fatal(err)
	}

	e.apply(t, gal, enhanced)
	if got := e.itemMode(t); got != "upscale" {
		t.Fatalf("after applying the enhanced copy: marker = %q, want upscale", got)
	}
	e.apply(t, gal, plain)
	if got := e.itemMode(t); got != "" {
		t.Fatalf("after applying a plain row: marker = %q, want none", got)
	}
}

// The gallery list carries enhancedMode (an explicit null for plain rows).
func TestListGalleryHasEnhancedMode(t *testing.T) {
	e := newSWEnv(t)
	gal := repository.NewThumbnailGalleryRepo(e.conn)
	plain := e.addGalleryImage(t, gal, e.oldBytes)
	enhanced := e.addGalleryImage(t, gal, e.newBytes)
	if err := gal.SetEnhancedMode(context.Background(), enhanced, "sharpen"); err != nil {
		t.Fatal(err)
	}
	h := ListLibraryThumbnailGallery(e.library, gal)
	w := e.do(t, h, http.MethodGet, fmt.Sprintf("/library/%d/thumbnail/gallery", e.id), "/library/:id/thumbnail/gallery", "")
	if w.Code != http.StatusOK {
		t.Fatalf("status %d: %s", w.Code, w.Body)
	}
	var out struct {
		Images []map[string]any `json:"images"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &out); err != nil {
		t.Fatal(err)
	}
	got := map[int64]any{}
	for _, im := range out.Images {
		v, ok := im["enhancedMode"]
		if !ok {
			t.Fatalf("image without an enhancedMode key: %v", im)
		}
		got[int64(im["id"].(float64))] = v
	}
	if got[plain] != nil || got[enhanced] != "sharpen" {
		t.Errorf("modes = %v, want plain null and enhanced sharpen", got)
	}
}

// The Showcase preview images never carry enhancedMode, even for an enhanced row.
func TestGalleryPreviewJSONHasNoEnhancedMode(t *testing.T) {
	f := newPrivacyFixture(t)
	item := f.item("with-gallery", nil)
	gid, err := f.gallery.Create(f.ctx, item, "g.jpg", nil, nil, nil)
	if err != nil {
		t.Fatal(err)
	}
	if err := f.gallery.SetEnhancedMode(f.ctx, gid, "upscale"); err != nil {
		t.Fatal(err)
	}
	mount := func(r *gin.Engine) { r.GET("/api/library", ListLibrary(f.library, f.responder())) }
	w := serve(t, mount, http.MethodGet, "/api/library?page=1&pageSize=50&include=galleryPreview", nil)
	if w.Code != http.StatusOK {
		t.Fatalf("status %d: %s", w.Code, w.Body.String())
	}
	var raw struct {
		Items []struct {
			ID             int64 `json:"id"`
			GalleryPreview *struct {
				Images []map[string]json.RawMessage `json:"images"`
			} `json:"galleryPreview"`
		} `json:"items"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &raw); err != nil {
		t.Fatal(err)
	}
	seen := false
	for _, it := range raw.Items {
		if it.ID != item || it.GalleryPreview == nil {
			continue
		}
		for _, im := range it.GalleryPreview.Images {
			seen = true
			if _, has := im["enhancedMode"]; has {
				t.Errorf("preview image has enhancedMode: %v", im)
			}
			for _, k := range []string{"id", "imagePath", "width", "height", "timestampSeconds", "isFavorite"} {
				if _, ok := im[k]; !ok {
					t.Errorf("preview image lost %q", k)
				}
			}
		}
	}
	if !seen {
		t.Fatal("no preview image returned")
	}
}
