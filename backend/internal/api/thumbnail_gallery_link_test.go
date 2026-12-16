package api

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"testing"

	"packrat/backend/internal/repository"
)

func (e *swEnv) galleryLink(t *testing.T) *int64 {
	t.Helper()
	it, err := e.library.Get(context.Background(), e.id)
	if err != nil {
		t.Fatal(err)
	}
	return it.ThumbnailGalleryID
}

func (e *swEnv) addGalleryImage(t *testing.T, gal *repository.ThumbnailGalleryRepo, data []byte) int64 {
	t.Helper()
	rel := fmt.Sprintf("thumbnail-gallery/%d/g%d.jpg", e.id, len(data))
	abs := filepath.Join(e.imagesRoot, filepath.FromSlash(rel))
	if err := os.MkdirAll(filepath.Dir(abs), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(abs, data, 0o644); err != nil {
		t.Fatal(err)
	}
	gid, err := gal.Create(context.Background(), e.id, rel, nil, nil, nil)
	if err != nil {
		t.Fatal(err)
	}
	return gid
}

func (e *swEnv) getItemJSON(t *testing.T) map[string]any {
	t.Helper()
	w := e.do(t, GetLibraryItem(e.library, e.responder()), http.MethodGet, fmt.Sprintf("/library/%d", e.id), "/library/:id", "")
	if w.Code != http.StatusOK {
		t.Fatalf("status %d: %s", w.Code, w.Body)
	}
	var m map[string]any
	if err := json.Unmarshal(w.Body.Bytes(), &m); err != nil {
		t.Fatal(err)
	}
	return m
}

// Applying a gallery image links the item to it (response included); a later
// direct set of a thumbnail clears the link again.
func TestApplyGalleryImageLinksAVideoItemAndASetClearsIt(t *testing.T) {
	e := newSWEnv(t)
	gal := repository.NewThumbnailGalleryRepo(e.conn)

	before := e.getItemJSON(t)
	if v, ok := before["thumbnailGalleryId"]; !ok || v != nil {
		t.Fatalf("thumbnailGalleryId before = %v (present %v), want an explicit null", v, ok)
	}

	gid := e.addGalleryImage(t, gal, e.newBytes)
	h := ApplyLibraryThumbnailFromGallery(e.mediaRoot, e.imagesRoot, e.fakeFFmpeg(e.newBytes, false), e.library, gal, e.responder(), e.originals, e.mgr.ItemLocks())
	w := e.do(t, h, http.MethodPost, fmt.Sprintf("/library/%d/thumbnail/gallery/%d/apply", e.id, gid), "/library/:id/thumbnail/gallery/:galleryId/apply", "")
	if w.Code != http.StatusOK {
		t.Fatalf("status %d: %s", w.Code, w.Body)
	}
	var resp map[string]any
	if err := json.Unmarshal(w.Body.Bytes(), &resp); err != nil {
		t.Fatal(err)
	}
	if got, _ := resp["thumbnailGalleryId"].(float64); int64(got) != gid {
		t.Errorf("apply response thumbnailGalleryId = %v, want %d", resp["thumbnailGalleryId"], gid)
	}
	if l := e.galleryLink(t); l == nil || *l != gid {
		t.Fatalf("link = %v, want %d", l, gid)
	}
	if got, _ := e.getItemJSON(t)["thumbnailGalleryId"].(float64); int64(got) != gid {
		t.Errorf("GET thumbnailGalleryId = %v, want %d", got, gid)
	}

	set := SetLibraryThumbnail(e.mediaRoot, e.imagesRoot, e.fakeFFmpeg(e.oldBytes, false), e.library, e.responder(), e.originals, e.mgr.ItemLocks())
	w = e.do(t, set, http.MethodPut, fmt.Sprintf("/library/%d/thumbnail", e.id), "/library/:id/thumbnail",
		fmt.Sprintf(`{"imageBase64":%q}`, base64.StdEncoding.EncodeToString(e.oldBytes)))
	if w.Code != http.StatusOK {
		t.Fatalf("status %d: %s", w.Code, w.Body)
	}
	if l := e.galleryLink(t); l != nil {
		t.Errorf("link after a direct set = %d, want none", *l)
	}
}

// "Save in Thumbnail Gallery" without a body copies the current thumbnail, so
// the new row becomes the link (the latest one when saved twice); with
// imageBase64 it is another frame and leaves the link alone.
func TestSaveToGalleryLinksOnlyACopyOfTheCurrentThumbnail(t *testing.T) {
	e := newSWEnv(t)
	gal := repository.NewThumbnailGalleryRepo(e.conn)
	save := SaveLibraryThumbnailToGallery(e.mediaRoot, e.imagesRoot, e.library, gal)
	do := func(body string) int64 {
		t.Helper()
		w := e.do(t, save, http.MethodPost, fmt.Sprintf("/library/%d/thumbnail/gallery", e.id), "/library/:id/thumbnail/gallery", body)
		if w.Code != http.StatusCreated {
			t.Fatalf("status %d: %s", w.Code, w.Body)
		}
		var r struct {
			ID int64 `json:"id"`
		}
		if err := json.Unmarshal(w.Body.Bytes(), &r); err != nil {
			t.Fatal(err)
		}
		return r.ID
	}

	frame := fmt.Sprintf(`{"imageBase64":%q}`, base64.StdEncoding.EncodeToString(e.newBytes))
	do(frame)
	if l := e.galleryLink(t); l != nil {
		t.Fatalf("saving a client frame linked the item to %d", *l)
	}

	first := do("")
	if l := e.galleryLink(t); l == nil || *l != first {
		t.Fatalf("link after saving the current thumbnail = %v, want %d", l, first)
	}

	do(frame)
	if l := e.galleryLink(t); l == nil || *l != first {
		t.Fatalf("saving a client frame moved the link to %v, want %d", l, first)
	}

	second := do("")
	if second == first {
		t.Fatal("a second copy must be a new row")
	}
	if l := e.galleryLink(t); l == nil || *l != second {
		t.Fatalf("link after saving twice = %v, want the latest %d", l, second)
	}
}

// Deleting the highlighted gallery image drops the link and keeps the thumbnail.
func TestDeletingTheLinkedGalleryImageClearsTheLink(t *testing.T) {
	e := newSWEnv(t)
	gal := repository.NewThumbnailGalleryRepo(e.conn)
	gid := e.addGalleryImage(t, gal, e.newBytes)
	it, _ := e.library.Get(context.Background(), e.id)
	if err := e.library.UpdateThumbnailAndTiers(context.Background(), e.id, it.Thumbnail, it.ThumbnailSmallPath, it.ThumbnailMediumPath, it.ThumbnailWidth, it.ThumbnailHeight, nil, &gid); err != nil {
		t.Fatal(err)
	}
	if _, _, err := gal.DeleteForItem(context.Background(), e.id, []int64{gid}); err != nil {
		t.Fatal(err)
	}
	if l := e.galleryLink(t); l != nil {
		t.Errorf("link = %d after deleting its gallery image, want none", *l)
	}
	after, _ := e.library.Get(context.Background(), e.id)
	if after.ThumbnailSmallPath == nil {
		t.Error("the thumbnail must stay")
	}
}
