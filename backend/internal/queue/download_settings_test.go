package queue

import (
	"context"
	"testing"

	"packrat/backend/internal/models"
	"packrat/backend/internal/ws"
)

// Every path that ties a library item to a download stores that download's
// type/quality/audio format on the item (library.download_type & co.), so
// they outlive the download row.

// newDownloadQuality is newDownload with a non-default quality (newDownload
// always uses "best", which would not tell the snapshot from a default).
func (e *ghostEnv) newDownloadQuality(d models.Download, quality string) int64 {
	e.t.Helper()
	id := e.newDownload(d)
	if _, err := e.conn.Exec(`UPDATE downloads SET quality = ? WHERE id = ?`, quality, id); err != nil {
		e.t.Fatal(err)
	}
	return id
}

func (e *ghostEnv) settingsOf(itemID int64) models.DownloadSettings {
	e.t.Helper()
	s, err := e.library.DownloadSettings(context.Background(), itemID)
	if err != nil {
		e.t.Fatal(err)
	}
	return s
}

func requireSettings(t *testing.T, what string, got models.DownloadSettings, wantType, wantQuality string, wantFormat *string) {
	t.Helper()
	str := func(p *string) string {
		if p == nil {
			return "<nil>"
		}
		return *p
	}
	if str(got.DownloadType) != wantType || str(got.Quality) != wantQuality || str(got.AudioFormat) != str(wantFormat) {
		t.Fatalf("%s: settings = %s/%s/%s, want %s/%s/%s", what,
			str(got.DownloadType), str(got.Quality), str(got.AudioFormat), wantType, wantQuality, str(wantFormat))
	}
}

func requireNoSettings(t *testing.T, what string, got models.DownloadSettings) {
	t.Helper()
	if got.DownloadType != nil || got.Quality != nil || got.AudioFormat != nil {
		t.Fatalf("%s: want no snapshot, got %+v", what, got)
	}
}

// The ghost a run creates carries the snapshot from the start, and the
// completion (CompleteGhostFromDownload) keeps it.
func TestDownloadSettings_RunCreatedGhostAndCompletion(t *testing.T) {
	e := newGhostEnv(t)
	id := e.newDownloadQuality(models.Download{}, "720")

	var atGhost *models.DownloadSettings
	e.bc.onEvt = func(ev ws.Event) {
		if ev.Type == ws.EventLibraryChanged && ev.Payload.(ws.LibraryChangedPayload).Reason == "ghost_created" {
			s := e.settingsOf(ev.Payload.(ws.LibraryChangedPayload).LibraryID)
			atGhost = &s
		}
	}
	e.mgr.runOne(context.Background(), id)

	if atGhost == nil {
		t.Fatal("no ghost was created")
	}
	requireSettings(t, "ghost", *atGhost, "video", "720", nil)
	items := e.items()
	if len(items) != 1 || items[0].Status != "completed" {
		t.Fatalf("items = %+v", items)
	}
	requireSettings(t, "completed item", e.settingsOf(items[0].ID), "video", "720", nil)
}

// No ghost at completion (it was deleted meanwhile): the item is created by
// the fallback Create from buildLibraryItem, which must carry the snapshot.
func TestDownloadSettings_CreatedItemWithoutGhost(t *testing.T) {
	e := newGhostEnv(t)
	id := e.newDownloadQuality(models.Download{}, "1080")
	e.bc.onEvt = func(ev ws.Event) {
		if ev.Type == ws.EventLibraryChanged && ev.Payload.(ws.LibraryChangedPayload).Reason == "ghost_created" {
			e.library.Delete(context.Background(), ev.Payload.(ws.LibraryChangedPayload).LibraryID)
		}
	}
	e.mgr.runOne(context.Background(), id)
	items := e.items()
	if len(items) != 1 || items[0].Status != "completed" {
		t.Fatalf("items = %+v", items)
	}
	requireSettings(t, "created item", e.settingsOf(items[0].ID), "video", "1080", nil)
}

// A ghost made by hand has no snapshot; the download that fills it sets one.
func TestDownloadSettings_HandMadeGhostGetsSnapshotOnCompletion(t *testing.T) {
	e := newGhostEnv(t)
	ghostID := e.makeGhost("by hand")
	requireNoSettings(t, "hand-made ghost", e.settingsOf(ghostID))

	id := e.newDownloadQuality(models.Download{GhostLibraryItemID: &ghostID}, "480")
	e.mgr.runOne(context.Background(), id)

	items := e.items()
	if len(items) != 1 || items[0].ID != ghostID || items[0].Status != "completed" {
		t.Fatalf("ghost not filled: %+v", items)
	}
	requireSettings(t, "filled ghost", e.settingsOf(ghostID), "video", "480", nil)
}

// A redownload replaces the item's snapshot with its own settings.
func TestDownloadSettings_RedownloadReplacesSnapshot(t *testing.T) {
	e := newGhostEnv(t)
	first := e.newDownloadQuality(models.Download{}, "720")
	e.mgr.runOne(context.Background(), first)
	items := e.items()
	if len(items) != 1 {
		t.Fatalf("items = %+v", items)
	}
	itemID := items[0].ID
	requireSettings(t, "before", e.settingsOf(itemID), "video", "720", nil)

	redo := e.newDownloadQuality(models.Download{TargetLibraryItemID: &itemID}, "2160")
	e.mgr.runOne(context.Background(), redo)
	if e.download(redo).Status != models.StatusCompleted {
		t.Fatalf("redownload status = %s", e.download(redo).Status)
	}
	requireSettings(t, "after redownload", e.settingsOf(itemID), "video", "2160", nil)
}
