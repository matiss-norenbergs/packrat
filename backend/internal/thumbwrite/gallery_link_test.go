package thumbwrite

import (
	"context"
	"errors"
	"image/color"
	"testing"

	"packrat/backend/internal/models"
	"packrat/backend/internal/repository"
)

func (f *fixture) galleryLink() int64 {
	f.t.Helper()
	if g := f.item().ThumbnailGalleryID; g != nil {
		return *g
	}
	return 0
}

func (f *fixture) addGallery() int64 {
	f.t.Helper()
	id, err := repository.NewThumbnailGalleryRepo(f.db).Create(context.Background(), f.id, "thumbnail-gallery/x.jpg", nil, nil, nil)
	if err != nil {
		f.t.Fatal(err)
	}
	return id
}

// Params.GalleryID is written in the same single statement as the rest of the
// thumbnail; a Replace without it clears the link again.
func TestReplaceSetsAndClearsTheGalleryLink(t *testing.T) {
	f := newFixture(t, false, true)
	calls := setHooks(t, nil, nil)
	gid := f.addGallery()
	data := pngBytes(t, 8, color.RGBA{G: 200, A: 255})

	p := f.params(data)
	p.GalleryID = &gid
	if _, err := Replace(context.Background(), p); err != nil {
		t.Fatal(err)
	}
	if got := f.galleryLink(); got != gid {
		t.Fatalf("link = %d, want %d", got, gid)
	}
	if *calls != 1 {
		t.Errorf("database update ran %d times, want 1 statement", *calls)
	}

	if _, err := Replace(context.Background(), f.params(data)); err != nil {
		t.Fatal(err)
	}
	if got := f.galleryLink(); got != 0 {
		t.Errorf("link after a Replace without GalleryID = %d, want cleared", got)
	}
}

// A failed Replace (row update or rename) leaves the previous link in place;
// after a failed rename the restoring statement puts the old link back too.
func TestReplaceFailuresKeepTheGalleryLink(t *testing.T) {
	data := pngBytes(t, 8, color.RGBA{G: 200, A: 255})
	for _, tc := range []struct {
		name    string
		rename  func(string, string) error
		update  func(calls int) error
		wantRun int
	}{
		{name: "row update fails", update: func(int) error { return errors.New("db down") }, wantRun: 1},
		{name: "rename fails", rename: func(string, string) error { return errors.New("rename refused") }, wantRun: 2},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := newFixture(t, false, true)
			old, next := f.addGallery(), f.addGallery()
			if err := f.repo.UpdateThumbnailAndTiers(context.Background(), f.id, f.item().Thumbnail, f.item().ThumbnailSmallPath, f.item().ThumbnailMediumPath, nil, nil, nil, &old); err != nil {
				t.Fatal(err)
			}
			calls := setHooks(t, tc.rename, tc.update)
			p := f.params(data)
			p.GalleryID = &next
			if _, err := Replace(context.Background(), p); err == nil {
				t.Fatal("want an error")
			}
			if *calls != tc.wantRun {
				t.Errorf("update ran %d times, want %d", *calls, tc.wantRun)
			}
			if got := f.galleryLink(); got != old {
				t.Errorf("link = %d, want the old %d", got, old)
			}
		})
	}
}

// Every writer that changes what the item shows clears the link; the ones
// that keep the thumbnail (and the tier-only derivative writers) keep it.
func TestRepositoryThumbnailWritersAndTheGalleryLink(t *testing.T) {
	ctx := context.Background()
	str := "x.jpg"
	cases := []struct {
		name  string
		ghost bool
		keep  bool
		write func(f *fixture) error
	}{
		{name: "UpdateThumbnail", write: func(f *fixture) error { return f.repo.UpdateThumbnail(ctx, f.id, &str) }},
		{name: "ReplaceThumbnailTiers(nil)", write: func(f *fixture) error { return f.repo.ReplaceThumbnailTiers(ctx, f.id, &str, &str, nil, nil, nil) }},
		{name: "UpdateThumbnailAndTiers(nil)", write: func(f *fixture) error {
			return f.repo.UpdateThumbnailAndTiers(ctx, f.id, &str, &str, &str, nil, nil, nil, nil)
		}},
		{name: "ClearThumbnail", write: func(f *fixture) error { return f.repo.ClearThumbnail(ctx, f.id) }},
		{name: "ClearThumbnailPointer", write: func(f *fixture) error { return f.repo.ClearThumbnailPointer(ctx, f.id) }},
		{name: "ClearFile with the thumbnail", write: func(f *fixture) error { return f.repo.ClearFile(ctx, f.id, true) }},
		{name: "CompleteGhostFromDownload", ghost: true, write: func(f *fixture) error {
			item := f.item()
			item.Thumbnail = &str
			return f.repo.CompleteGhostFromDownload(ctx, f.id, item, true)
		}},
		{name: "ClearFile keeping the thumbnail", keep: true, write: func(f *fixture) error { return f.repo.ClearFile(ctx, f.id, false) }},
		{name: "UpdateThumbnailTiers (derivatives only)", keep: true, write: func(f *fixture) error { return f.repo.UpdateThumbnailTiers(ctx, f.id, &str, &str, nil, nil) }},
		{name: "UpdateFilename (rename)", keep: true, write: func(f *fixture) error { return f.repo.UpdateFilename(ctx, f.id, "B.mp4", "show/B.mp4", &str) }},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			conn := openTestDB(t)
			f := &fixture{t: t, db: conn, repo: repository.NewLibraryRepo(conn)}
			status, mt := "completed", "video"
			if tc.ghost {
				status = "ghost"
			}
			id, err := f.repo.Create(ctx, &models.LibraryItem{Title: "Video", Filename: "Video.mp4", Path: "show/Video.mp4", MediaType: &mt, Status: status})
			if err != nil {
				t.Fatal(err)
			}
			f.id = id
			gid := f.addGallery()
			thumb := "show/Video.jpg"
			if err := f.repo.UpdateThumbnailAndTiers(ctx, id, &thumb, nil, nil, nil, nil, nil, &gid); err != nil {
				t.Fatal(err)
			}
			if f.galleryLink() != gid {
				t.Fatal("precondition: link not set")
			}
			if err := tc.write(f); err != nil {
				t.Fatal(err)
			}
			want := int64(0)
			if tc.keep {
				want = gid
			}
			if got := f.galleryLink(); got != want {
				t.Errorf("link = %d, want %d", got, want)
			}
		})
	}
}

func TestReplaceThumbnailTiersSetsTheGalleryLink(t *testing.T) {
	f := newFixture(t, false, false)
	gid := f.addGallery()
	s := "s.webp"
	if err := f.repo.ReplaceThumbnailTiers(context.Background(), f.id, &s, &s, nil, nil, &gid); err != nil {
		t.Fatal(err)
	}
	if got := f.galleryLink(); got != gid {
		t.Fatalf("link = %d, want %d", got, gid)
	}
}

// Deleting the gallery row nulls the link (FK ON DELETE SET NULL) and keeps the thumbnail.
func TestGalleryRowDeleteNullsTheLink(t *testing.T) {
	f := newFixture(t, false, true)
	gid := f.addGallery()
	it := f.item()
	if err := f.repo.UpdateThumbnailAndTiers(context.Background(), f.id, it.Thumbnail, it.ThumbnailSmallPath, it.ThumbnailMediumPath, nil, nil, nil, &gid); err != nil {
		t.Fatal(err)
	}
	if _, err := f.db.Exec(`DELETE FROM thumbnail_gallery WHERE id = ?`, gid); err != nil {
		t.Fatal(err)
	}
	after := f.item()
	if after.ThumbnailGalleryID != nil {
		t.Errorf("link = %v, want NULL", *after.ThumbnailGalleryID)
	}
	if after.Thumbnail == nil || after.ThumbnailSmallPath == nil {
		t.Error("the thumbnail must stay")
	}
}

// The guarded save-link: sets when the item still has the tier paths the
// caller read, and is a harmless no-op (false, no error) once they changed.
func TestLinkThumbnailToGalleryIsGuardedByTheTierPaths(t *testing.T) {
	ctx := context.Background()
	f := newFixture(t, false, true)
	gid := f.addGallery()
	it := f.item()

	// A concurrent replace changed the tiers after the caller read the row.
	other := "library/1/small/other.webp"
	ok, err := f.repo.LinkThumbnailToGallery(ctx, f.id, gid, &other, it.ThumbnailMediumPath)
	if err != nil || ok {
		t.Fatalf("stale small path: ok=%v err=%v, want false/nil", ok, err)
	}
	ok, err = f.repo.LinkThumbnailToGallery(ctx, f.id, gid, it.ThumbnailSmallPath, &other)
	if err != nil || ok {
		t.Fatalf("stale medium path: ok=%v err=%v, want false/nil", ok, err)
	}
	if f.galleryLink() != 0 {
		t.Fatal("a guarded no-op must not set the link")
	}

	ok, err = f.repo.LinkThumbnailToGallery(ctx, f.id, gid, it.ThumbnailSmallPath, it.ThumbnailMediumPath)
	if err != nil || !ok {
		t.Fatalf("matching tiers: ok=%v err=%v, want true/nil", ok, err)
	}
	if got := f.galleryLink(); got != gid {
		t.Fatalf("link = %d, want %d", got, gid)
	}

	// Items without tiers (NULL paths) match with IS NULL.
	g := newFixture(t, false, false)
	gid2 := g.addGallery()
	if ok, err := g.repo.LinkThumbnailToGallery(ctx, g.id, gid2, nil, nil); err != nil || !ok {
		t.Fatalf("NULL tiers: ok=%v err=%v, want true/nil", ok, err)
	}
}
