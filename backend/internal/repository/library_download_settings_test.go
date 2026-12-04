package repository

import (
	"context"
	"testing"

	"packrat/backend/internal/models"
)

func dsOf(t *testing.T, r *LibraryRepo, id int64) models.DownloadSettings {
	t.Helper()
	s, err := r.DownloadSettings(context.Background(), id)
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func dsString(s models.DownloadSettings) string {
	str := func(p *string) string {
		if p == nil {
			return "<nil>"
		}
		return *p
	}
	return str(s.DownloadType) + "/" + str(s.Quality) + "/" + str(s.AudioFormat)
}

func TestLibraryRepo_DownloadSettingsWrites(t *testing.T) {
	ctx := context.Background()
	downloads := openTestDB(t)
	repo := NewLibraryRepo(downloads.db)
	flac := "flac"
	audio := models.DownloadSettingsFrom(&models.Download{DownloadType: "audio", Quality: "720", AudioFormat: &flac})

	// Create stores the snapshot; an item created without one (an import, a
	// hand-made ghost) stays NULL.
	withID, err := repo.Create(ctx, &models.LibraryItem{Title: "a", Filename: "a.m4a", Path: "a.m4a", Status: "completed", DownloadSettings: audio})
	if err != nil {
		t.Fatal(err)
	}
	if got := dsString(dsOf(t, repo, withID)); got != "audio/720/flac" {
		t.Fatalf("created item = %s", got)
	}
	plainID, err := repo.Create(ctx, &models.LibraryItem{Title: "b", Filename: "b.mp4", Path: "b.mp4", Status: "completed"})
	if err != nil {
		t.Fatal(err)
	}
	if got := dsString(dsOf(t, repo, plainID)); got != "<nil>/<nil>/<nil>" {
		t.Fatalf("plain item = %s", got)
	}

	// Get/List never load it (write-only on the struct).
	if it, _ := repo.Get(ctx, withID); it.DownloadSettings.DownloadType != nil {
		t.Fatalf("Get loaded the snapshot: %+v", it.DownloadSettings)
	}

	// CompleteGhostFromDownload sets it from the completing download.
	ghostID, err := repo.Create(ctx, &models.LibraryItem{Title: "g", Status: "ghost"})
	if err != nil {
		t.Fatal(err)
	}
	video := models.DownloadSettingsFrom(&models.Download{DownloadType: "video", Quality: "480"})
	fill := &models.LibraryItem{Title: "g", Filename: "g.mp4", Path: "g.mp4", DownloadSettings: video}
	if err := repo.CompleteGhostFromDownload(ctx, ghostID, fill, true); err != nil {
		t.Fatal(err)
	}
	if got := dsString(dsOf(t, repo, ghostID)); got != "video/480/<nil>" {
		t.Fatalf("filled ghost = %s", got)
	}
	// A ghost that already holds settings (left by a failed run) takes the
	// completing download's, all three: a retry with other settings wins.
	retryGhost, err := repo.Create(ctx, &models.LibraryItem{Title: "r", Status: "ghost", DownloadSettings: audio})
	if err != nil {
		t.Fatal(err)
	}
	if err := repo.CompleteGhostFromDownload(ctx, retryGhost, &models.LibraryItem{Title: "r", Filename: "r.mp4", Path: "r.mp4", DownloadSettings: video}, true); err != nil {
		t.Fatal(err)
	}
	if got := dsString(dsOf(t, repo, retryGhost)); got != "video/480/<nil>" {
		t.Fatalf("ghost refilled by another download = %s", got)
	}

	// ApplyRedownload replaces all three (a nil audio format clears the old
	// one) and leaves them alone when the params carry none.
	if err := repo.ApplyRedownload(ctx, withID, ApplyRedownloadParams{Filename: "a.mp4", Path: "a.mp4", DownloadSettings: video}); err != nil {
		t.Fatal(err)
	}
	if got := dsString(dsOf(t, repo, withID)); got != "video/480/<nil>" {
		t.Fatalf("after redownload = %s", got)
	}
	if err := repo.ApplyRedownload(ctx, withID, ApplyRedownloadParams{Filename: "a.mp4", Path: "a.mp4"}); err != nil {
		t.Fatal(err)
	}
	if got := dsString(dsOf(t, repo, withID)); got != "video/480/<nil>" {
		t.Fatalf("redownload without settings changed them: %s", got)
	}

	// DownloadSettingsByItem lists only items that have one.
	all, err := repo.DownloadSettingsByItem(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(all) != 3 || dsString(all[withID]) != "video/480/<nil>" || dsString(all[ghostID]) != "video/480/<nil>" {
		t.Fatalf("by item = %v", all)
	}
	if _, ok := all[plainID]; ok {
		t.Fatal("an item without a snapshot was listed")
	}
	if _, err := repo.DownloadSettings(ctx, 999999); err != ErrNotFound {
		t.Fatalf("missing item: err = %v, want ErrNotFound", err)
	}
}

// Deleting the download row nulls library.download_id but leaves the snapshot.
func TestLibraryRepo_DownloadSettingsSurviveDownloadDelete(t *testing.T) {
	ctx := context.Background()
	downloads := openTestDB(t)
	repo := NewLibraryRepo(downloads.db)
	flac := "flac"
	d := &models.Download{URL: "https://example.test/a", DownloadType: "audio", Quality: "720", AudioFormat: &flac, Status: models.StatusCompleted}
	dlID, err := downloads.Create(ctx, d)
	if err != nil {
		t.Fatal(err)
	}
	id, err := repo.Create(ctx, &models.LibraryItem{Title: "a", Filename: "a.flac", Path: "a.flac", Status: "completed", DownloadID: &dlID, DownloadSettings: models.DownloadSettingsFrom(d)})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := downloads.db.ExecContext(ctx, `DELETE FROM downloads WHERE id = ?`, dlID); err != nil {
		t.Fatal(err)
	}
	it, err := repo.Get(ctx, id)
	if err != nil {
		t.Fatal(err)
	}
	if it.DownloadID != nil {
		t.Fatalf("download_id = %v, want NULL after the row was deleted", *it.DownloadID)
	}
	if got := dsString(dsOf(t, repo, id)); got != "audio/720/flac" {
		t.Fatalf("snapshot after download delete = %s", got)
	}
}
