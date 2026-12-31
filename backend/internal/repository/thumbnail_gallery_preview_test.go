package repository

import (
	"context"
	"errors"
	"fmt"
	"testing"

	"packrat/backend/internal/models"
)

func previewIDs(p models.GalleryPreview) []int64 {
	ids := make([]int64, len(p.Images))
	for i, img := range p.Images {
		ids[i] = img.ID
	}
	return ids
}

// The preview set and order must match the gallery dialog's default view, the
// frontend's applyGalleryView with "frame-time-saved" ascending (see
// frontend/src/lib/thumbnailGalleryView.test.ts): earliest frame first, ties by
// id, images without a frame time last (by id).
func TestPreviewsByLibraryItemIDs(t *testing.T) {
	ctx := context.Background()
	dl := openTestDB(t)
	conn := dl.db
	lib := NewLibraryRepo(conn)
	gallery := NewThumbnailGalleryRepo(conn)

	newItem := func(n string) int64 {
		id, err := lib.Create(ctx, &models.LibraryItem{Title: n, Filename: n + ".mp4", Path: n + ".mp4", Status: "completed"})
		if err != nil {
			t.Fatal(err)
		}
		return id
	}
	seq := 0
	add := func(item int64, ts *float64) int64 {
		seq++
		id, err := gallery.Create(ctx, item, fmt.Sprintf("img-%d.jpg", seq), nil, nil, ts)
		if err != nil {
			t.Fatal(err)
		}
		return id
	}
	favorite := func(ids ...int64) {
		for _, id := range ids {
			if _, err := conn.ExecContext(ctx, `UPDATE thumbnail_gallery SET is_favorite = 1 WHERE id = ?`, id); err != nil {
				t.Fatal(err)
			}
		}
	}
	f := func(v float64) *float64 { return &v }

	// Ordering: untimed images (ids a, c) are inserted between timed ones and must come last, by id;
	// two images at the same frame time are ordered by id.
	ordered := newItem("ordered")
	a := add(ordered, nil)
	b := add(ordered, f(30))
	c := add(ordered, nil)
	d := add(ordered, f(5))
	e := add(ordered, f(30))

	// Favorites win: only the favorites are the set, in the same order, and Total counts the set.
	favs := newItem("favs")
	fa := add(favs, f(50))
	add(favs, f(1))
	fc := add(favs, f(10))
	fd := add(favs, nil)
	favorite(fa, fc, fd)

	// More than 8: 12 images, no favorites -> first 8 and Total 12.
	many := newItem("many")
	var manyIDs []int64
	for i := 0; i < 12; i++ {
		manyIDs = append(manyIDs, add(many, f(float64(100-i))))
	}

	// Exactly 8 favorites among 10 images -> Total 8, no spill.
	eight := newItem("eight")
	var eightFavs []int64
	for i := 0; i < 10; i++ {
		id := add(eight, f(float64(i)))
		if i >= 2 {
			eightFavs = append(eightFavs, id)
		}
	}
	favorite(eightFavs...)

	none := newItem("none")

	ids := []int64{ordered, favs, many, eight, none}
	got, err := gallery.PreviewsByLibraryItemIDs(ctx, ids, GalleryPreviewMaxImages)
	if err != nil {
		t.Fatalf("PreviewsByLibraryItemIDs: %v", err)
	}

	check := func(name string, item int64, wantTotal int, want []int64) {
		t.Helper()
		p, ok := got[item]
		if !ok {
			t.Fatalf("%s: no preview", name)
		}
		if p.Total != wantTotal {
			t.Errorf("%s: Total = %d, want %d", name, p.Total, wantTotal)
		}
		if fmt.Sprint(previewIDs(p)) != fmt.Sprint(want) {
			t.Errorf("%s: ids = %v, want %v", name, previewIDs(p), want)
		}
	}
	check("order: timed by frame then id, untimed last by id", ordered, 5, []int64{d, b, e, a, c})
	check("favorites only", favs, 3, []int64{fc, fa, fd})
	check("cap of 8, total 12", many, 12, []int64{manyIDs[11], manyIDs[10], manyIDs[9], manyIDs[8], manyIDs[7], manyIDs[6], manyIDs[5], manyIDs[4]})
	check("8 favorites of 10", eight, 8, eightFavs)
	for _, p := range []models.GalleryPreview{got[favs], got[eight]} {
		for _, img := range p.Images {
			if !img.IsFavorite {
				t.Errorf("non-favorite image %d in a favorites preview", img.ID)
			}
		}
	}
	if _, ok := got[none]; ok {
		t.Errorf("item without gallery images has a preview: %+v", got[none])
	}

	// The limit caps Images but never Total.
	small, err := gallery.PreviewsByLibraryItemIDs(ctx, []int64{many}, 3)
	if err != nil {
		t.Fatal(err)
	}
	if len(small[many].Images) != 3 || small[many].Total != 12 {
		t.Errorf("limit 3: %d images, total %d, want 3 and 12", len(small[many].Images), small[many].Total)
	}

	if m, err := gallery.PreviewsByLibraryItemIDs(ctx, nil, 8); err != nil || len(m) != 0 {
		t.Errorf("no ids: %v %v", m, err)
	}
}

// The image that is the item's current thumbnail is not previewed, and is left out before the
// favorites rule.
func TestPreviewsLeaveOutCurrentThumbnail(t *testing.T) {
	ctx := context.Background()
	conn := openTestDB(t).db
	lib := NewLibraryRepo(conn)
	gallery := NewThumbnailGalleryRepo(conn)

	// newItem makes an item with n images at frame times 0..n-1, returned in preview order.
	newItem := func(name string, n int) (int64, []int64) {
		item, err := lib.Create(ctx, &models.LibraryItem{Title: name, Filename: name + ".mp4", Path: name + ".mp4", Status: "completed"})
		if err != nil {
			t.Fatal(err)
		}
		ids := make([]int64, n)
		for i := range ids {
			ts := float64(i)
			if ids[i], err = gallery.Create(ctx, item, fmt.Sprintf("%s-%d.jpg", name, i), nil, nil, &ts); err != nil {
				t.Fatal(err)
			}
		}
		return item, ids
	}
	exec := func(query string, args ...any) {
		if _, err := conn.ExecContext(ctx, query, args...); err != nil {
			t.Fatal(err)
		}
	}
	link := func(item, image int64) {
		exec(`UPDATE library SET thumbnail_gallery_id = ? WHERE id = ?`, image, item)
	}

	unlinked, unlinkedIDs := newItem("unlinked", 3)
	many, manyIDs := newItem("many", 12)
	link(many, manyIDs[2])
	onlyFav, onlyFavIDs := newItem("onlyfav", 3)
	exec(`UPDATE thumbnail_gallery SET is_favorite = 1 WHERE id = ?`, onlyFavIDs[1])
	link(onlyFav, onlyFavIDs[1])
	single, singleIDs := newItem("single", 1)
	link(single, singleIDs[0])

	got, err := gallery.PreviewsByLibraryItemIDs(ctx, []int64{unlinked, many, onlyFav, single}, GalleryPreviewMaxImages)
	if err != nil {
		t.Fatal(err)
	}
	check := func(name string, item int64, wantTotal int, want []int64) {
		t.Helper()
		p := got[item]
		if p.Total != wantTotal || fmt.Sprint(previewIDs(p)) != fmt.Sprint(want) {
			t.Errorf("%s: total %d, ids %v; want %d, %v", name, p.Total, previewIDs(p), wantTotal, want)
		}
	}
	check("no link", unlinked, 3, unlinkedIDs)
	// The ninth image moves up into the eighth place.
	check("linked among 12", many, 11, []int64{manyIDs[0], manyIDs[1], manyIDs[3], manyIDs[4], manyIDs[5], manyIDs[6], manyIDs[7], manyIDs[8]})
	check("linked is the only favorite", onlyFav, 2, []int64{onlyFavIDs[0], onlyFavIDs[2]})
	if p, ok := got[single]; ok {
		t.Errorf("linked is the only image: preview %+v, want none", p)
	}
}

// enhanced_mode round-trips through Get/List/SetEnhancedMode, and the preview query (which shares
// the row scanner and appends set_total) still scans.
func TestThumbnailGalleryEnhancedModeRoundTrip(t *testing.T) {
	ctx := context.Background()
	conn := openTestDB(t).db
	repo := NewThumbnailGalleryRepo(conn)
	itemID, err := NewLibraryRepo(conn).Create(ctx, &models.LibraryItem{Title: "x", Filename: "x.mp4", Path: "x.mp4", Status: "completed"})
	if err != nil {
		t.Fatal(err)
	}
	gid, err := repo.Create(ctx, itemID, "g.jpg", nil, nil, nil)
	if err != nil {
		t.Fatal(err)
	}
	got, err := repo.Get(ctx, gid)
	if err != nil || got.EnhancedMode != nil {
		t.Fatalf("new row = %+v (%v), want no mode", got, err)
	}
	if err := repo.SetEnhancedMode(ctx, gid, "sharpen"); err != nil {
		t.Fatal(err)
	}
	if got, _ = repo.Get(ctx, gid); got.EnhancedMode == nil || *got.EnhancedMode != "sharpen" {
		t.Fatalf("after set = %+v", got)
	}
	list, err := repo.ListByLibraryItemID(ctx, itemID)
	if err != nil || len(list) != 1 || list[0].EnhancedMode == nil || *list[0].EnhancedMode != "sharpen" {
		t.Fatalf("list = %+v (%v)", list, err)
	}
	previews, err := repo.PreviewsByLibraryItemIDs(ctx, []int64{itemID}, 8)
	if err != nil || previews[itemID].Total != 1 || len(previews[itemID].Images) != 1 {
		t.Fatalf("previews = %+v (%v)", previews, err)
	}
	if err := repo.SetEnhancedMode(ctx, gid, ""); err != nil {
		t.Fatal(err)
	}
	if got, _ = repo.Get(ctx, gid); got.EnhancedMode != nil {
		t.Fatalf("after clear = %+v", got)
	}
	if err := repo.SetEnhancedMode(ctx, 9999, "upscale"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("missing row: err = %v, want ErrNotFound", err)
	}
}
