package api

import (
	"context"
	"fmt"
	"net/http"
	"path/filepath"
	"testing"

	"packrat/backend/internal/models"
)

// snapshotItem inserts an item tied to a download the way the queue does:
// download_id plus the item's own download-settings snapshot. The file is a
// video (.mp4, media type video), so inference alone would say video/no format.
func (e *bkEnv) snapshotItem(name string, d *models.Download) (itemID, downloadID int64) {
	e.t.Helper()
	ctx := context.Background()
	writeFile(e.t, filepath.Join(e.mediaRoot, name+".mp4"))
	url := "https://example.test/" + name
	dlID, err := e.downloads.Create(ctx, d)
	if err != nil {
		e.t.Fatal(err)
	}
	id, err := e.library.Create(ctx, &models.LibraryItem{
		Title: name, Filename: name + ".mp4", Path: name + ".mp4", Status: "completed", MediaType: strp("video"),
		OriginalURL: &url, DownloadID: &dlID, DownloadSettings: models.DownloadSettingsFrom(d),
	})
	if err != nil {
		e.t.Fatal(err)
	}
	return id, dlID
}

func (e *bkEnv) requireEnqueued(itemID int64, wantType, wantQuality, wantFormat string) {
	e.t.Helper()
	d := e.enqueuedFor(itemID)
	format := ""
	if d.AudioFormat != nil {
		format = *d.AudioFormat
	}
	if d.DownloadType != wantType || d.Quality != wantQuality || format != wantFormat {
		e.t.Fatalf("item %d: enqueued %s/%s/%s, want %s/%s/%s", itemID, d.DownloadType, d.Quality, format, wantType, wantQuality, wantFormat)
	}
}

// The motivating scenario: the item came from an audio/720/flac download, the
// download row was deleted (download_id is nulled by the FK), and Redownload
// still repeats the original settings, through every entry point.
func TestRedownload_SnapshotSurvivesDeletedDownloadsRow(t *testing.T) {
	entry := []struct {
		name string
		call func(e *bkEnv, id int64) int
		want int
	}{
		{"single", func(e *bkEnv, id int64) int { return e.post(fmt.Sprintf("/library/%d/redownload", id), "").Code }, http.StatusCreated},
		{"bulk", func(e *bkEnv, id int64) int {
			return e.post("/library/bulk-redownload", fmt.Sprintf(`{"itemIds":[%d]}`, id)).Code
		}, http.StatusOK},
		{"from-url", func(e *bkEnv, id int64) int {
			return e.post(fmt.Sprintf("/library/%d/redownload/from-url", id), `{"url":"https://example.test/other","overwriteFields":["title"]}`).Code
		}, http.StatusCreated},
	}
	for _, ep := range entry {
		t.Run(ep.name, func(t *testing.T) {
			e := newBkEnv(t)
			flac := "flac"
			id, dlID := e.snapshotItem("song-"+ep.name, &models.Download{
				URL: "https://example.test/song", DownloadType: "audio", Quality: "720", AudioFormat: &flac, Status: models.StatusCompleted,
			})
			if _, err := e.conn.Exec(`DELETE FROM downloads WHERE id = ?`, dlID); err != nil {
				t.Fatal(err)
			}
			if it, _ := e.library.Get(context.Background(), id); it.DownloadID != nil {
				t.Fatalf("precondition: download_id should be NULL after the row was deleted, got %d", *it.DownloadID)
			}
			if code := ep.call(e, id); code != ep.want {
				t.Fatalf("status = %d, want %d", code, ep.want)
			}
			e.requireEnqueued(id, "audio", "720", "flac")
		})
	}
}

// Precedence: the snapshot beats a download row that disagrees with it.
func TestRedownload_SnapshotBeatsDownloadsRow(t *testing.T) {
	e := newBkEnv(t)
	flac := "flac"
	id, dlID := e.snapshotItem("clip", &models.Download{
		URL: "https://example.test/clip", DownloadType: "audio", Quality: "480", AudioFormat: &flac, Status: models.StatusCompleted,
	})
	// The row now says something else (only possible by hand; it pins the order).
	if _, err := e.conn.Exec(`UPDATE downloads SET download_type = 'video', quality = 'best', audio_format = NULL WHERE id = ?`, dlID); err != nil {
		t.Fatal(err)
	}
	e.want(e.post(fmt.Sprintf("/library/%d/redownload", id), ""), http.StatusCreated)
	e.requireEnqueued(id, "audio", "480", "flac")
}
