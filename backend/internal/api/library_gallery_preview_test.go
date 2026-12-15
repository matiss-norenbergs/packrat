package api

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
)

func TestListLibraryGalleryPreview(t *testing.T) {
	f := newPrivacyFixture(t)
	mount := func(r *gin.Engine) { r.GET("/api/library", ListLibrary(f.library, f.responder())) }

	withGallery := f.item("with-gallery", nil)
	without := f.item("without", nil)
	ts := func(v float64) *float64 { return &v }
	// 10 images: 2 favorites -> the preview is those two, in frame order.
	var ids []int64
	for i, v := range []float64{9, 3, 7} {
		id, err := f.gallery.Create(f.ctx, withGallery, "g"+string(rune('a'+i))+".jpg", nil, nil, ts(v))
		if err != nil {
			t.Fatal(err)
		}
		ids = append(ids, id)
	}
	if _, err := f.conn.ExecContext(f.ctx, `UPDATE thumbnail_gallery SET is_favorite = 1 WHERE id IN (?, ?)`, ids[0], ids[2]); err != nil {
		t.Fatal(err)
	}

	t.Run("adds the preview to items that have gallery images only", func(t *testing.T) {
		var got LibraryListResponse
		w := serve(t, mount, http.MethodGet, "/api/library?page=1&pageSize=50&include=galleryPreview", &got)
		if w.Code != http.StatusOK {
			t.Fatalf("status %d: %s", w.Code, w.Body.String())
		}
		byID := map[int64]LibraryItemResponse{}
		for _, it := range got.Items {
			byID[it.ID] = it
		}
		p := byID[withGallery].GalleryPreview
		if p == nil || p.Total != 2 || len(p.Images) != 2 || p.Images[0].ID != ids[2] || p.Images[1].ID != ids[0] || !p.Images[0].IsFavorite {
			t.Fatalf("preview = %+v, want the two favorites, frame 7 then 9", p)
		}
		if byID[without].GalleryPreview != nil {
			t.Fatalf("item without gallery images has a preview: %+v", byID[without].GalleryPreview)
		}
		// Omitted entirely (not null) for an item without a gallery.
		var raw struct {
			Items []map[string]json.RawMessage `json:"items"`
		}
		_ = json.Unmarshal(w.Body.Bytes(), &raw)
		for _, it := range raw.Items {
			var id int64
			_ = json.Unmarshal(it["id"], &id)
			if _, has := it["galleryPreview"]; has != (id == withGallery) {
				t.Errorf("item %d: galleryPreview present = %v", id, has)
			}
		}
	})

	t.Run("without include the response has no galleryPreview", func(t *testing.T) {
		for _, url := range []string{"/api/library", "/api/library?page=1&pageSize=50"} {
			w := serve(t, mount, http.MethodGet, url, nil)
			if w.Code != http.StatusOK || strings.Contains(w.Body.String(), "galleryPreview") {
				t.Fatalf("%s: status %d, body mentions galleryPreview = %v", url, w.Code, strings.Contains(w.Body.String(), "galleryPreview"))
			}
		}
	})

	t.Run("include without page is 400", func(t *testing.T) {
		for _, url := range []string{"/api/library?include=galleryPreview", "/api/library?include=galleryPreview&pageSize=50"} {
			var body map[string]string
			w := serve(t, mount, http.MethodGet, url, &body)
			if w.Code != http.StatusBadRequest || !strings.Contains(body["error"], "page") {
				t.Fatalf("%s: status %d body %s", url, w.Code, w.Body.String())
			}
		}
	})

	t.Run("unknown include is 400", func(t *testing.T) {
		for _, url := range []string{"/api/library?page=1&include=tags", "/api/library?page=1&include=galleryPreview,tags"} {
			w := serve(t, mount, http.MethodGet, url, nil)
			if w.Code != http.StatusBadRequest {
				t.Fatalf("%s: status %d body %s", url, w.Code, w.Body.String())
			}
		}
	})
}
