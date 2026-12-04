package backup

import (
	"context"
	"testing"

	"packrat/backend/internal/models"
)

// An entry's downloadType/quality/audioFormat come from the item's own
// snapshot first (it survives the download row), then the download row, else
// they are omitted — the same precedence Redownload uses.
func TestBuildLibraryBundle_DownloadSettingsPrecedence(t *testing.T) {
	ctx := context.Background()
	repos := openTestRepos(t)
	flac := "flac"

	newDownload := func(typ, quality string, format *string) (*models.Download, int64) {
		d := &models.Download{URL: "https://example.test/" + typ + quality, DownloadType: typ, Quality: quality, AudioFormat: format, Status: models.StatusCompleted}
		id, err := repos.downloads.Create(ctx, d)
		if err != nil {
			t.Fatal(err)
		}
		return d, id
	}
	newItem := func(title string, downloadID *int64, s models.DownloadSettings) {
		url := "https://example.test/" + title
		if _, err := repos.library.Create(ctx, &models.LibraryItem{
			Title: title, Filename: title + ".mp4", Path: title + ".mp4", OriginalURL: &url, Status: "completed",
			DownloadID: downloadID, DownloadSettings: s,
		}); err != nil {
			t.Fatal(err)
		}
	}

	// 1) Snapshot, download row deleted afterwards (the motivating case).
	orig, origID := newDownload("audio", "720", &flac)
	newItem("deleted-row", &origID, models.DownloadSettingsFrom(orig))
	if _, err := repos.db.Exec(`DELETE FROM downloads WHERE id = ?`, origID); err != nil {
		t.Fatal(err)
	}
	// 2) Snapshot and a row that disagree: the snapshot wins.
	_, rowID := newDownload("video", "best", nil)
	newItem("snapshot-wins", &rowID, models.DownloadSettingsFrom(&models.Download{DownloadType: "audio", Quality: "480", AudioFormat: &flac}))
	// 3) No snapshot (an item from before the migration whose row was gone
	//    then), row present: the row's values.
	_, legacyID := newDownload("video", "1080", nil)
	newItem("row-only", &legacyID, models.DownloadSettings{})
	// 4) Neither: omitted.
	newItem("neither", nil, models.DownloadSettings{})

	bundle, err := BuildLibraryBundle(ctx, repos.collections, repos.tags, repos.artists, repos.library, repos.downloads)
	if err != nil {
		t.Fatal(err)
	}
	got := map[string]string{}
	for _, e := range bundle.LibraryItems {
		got[e.Title] = e.DownloadType + "/" + e.Quality + "/" + e.AudioFormat
	}
	want := map[string]string{
		"deleted-row":   "audio/720/flac",
		"snapshot-wins": "audio/480/flac",
		"row-only":      "video/1080/",
		"neither":       "//",
	}
	for title, w := range want {
		if got[title] != w {
			t.Errorf("%s: bundle entry = %q, want %q", title, got[title], w)
		}
	}
}
