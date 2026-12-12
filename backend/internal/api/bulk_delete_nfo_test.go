package api

import (
	"context"
	"fmt"
	"net/http"
	"path/filepath"
	"strings"
	"testing"

	"packrat/backend/internal/itemlock"
	"packrat/backend/internal/models"
	"packrat/backend/internal/repository"
)

// nfoItem creates an item with a media file, its GenerateNFO toggle as given
// and, when sidecar is true, an .nfo next to the file. It returns the id and the
// sidecar's path.
func (e *cleanupEnv) nfoItem(t *testing.T, name string, generate, sidecar bool) (int64, string) {
	t.Helper()
	id, err := e.library.Create(context.Background(), &models.LibraryItem{
		Title: name, Status: "completed", Filename: name + ".mp4", Path: name + ".mp4", GenerateNFO: generate,
	})
	if err != nil {
		t.Fatal(err)
	}
	writeFile(t, filepath.Join(e.mediaRoot, name+".mp4"))
	path := filepath.Join(e.mediaRoot, name+".nfo")
	if sidecar {
		writeFile(t, path)
	}
	return id, path
}

func (e *cleanupEnv) generateNFO(t *testing.T, id int64) bool {
	t.Helper()
	item, err := e.library.Get(context.Background(), id)
	if err != nil {
		t.Fatal(err)
	}
	return item.GenerateNFO
}

func (e *cleanupEnv) deleteNFO(t *testing.T, locks *itemlock.Locks, disable bool, ids ...int64) (int, []byte) {
	t.Helper()
	list := make([]string, len(ids))
	for i, id := range ids {
		list[i] = fmt.Sprint(id)
	}
	h := BulkDeleteLibraryNFO(e.conn, e.library, e.downloads, locks, e.mediaRoot)
	w := e.do(t, h, http.MethodPost, "/library/bulk-delete-nfo", "/library/bulk-delete-nfo",
		fmt.Sprintf(`{"itemIds":[%s],"disableGenerateNfo":%t}`, strings.Join(list, ","), disable))
	return w.Code, w.Body.Bytes()
}

// The mixed selection: flag on with and without a sidecar, flag off with a
// leftover one, a ghost and an item being downloaded.
func TestBulkDeleteNFO(t *testing.T) {
	for _, disable := range []bool{true, false} {
		t.Run(fmt.Sprintf("disableGenerateNfo=%t", disable), func(t *testing.T) {
			e := newCleanupEnv(t)
			ctx := context.Background()
			onWith, onWithPath := e.nfoItem(t, "on-with", true, true)
			onWithout, _ := e.nfoItem(t, "on-without", true, false)
			offLeftover, offPath := e.nfoItem(t, "off-leftover", false, true)
			busy, busyPath := e.nfoItem(t, "busy", true, true)
			if _, err := e.downloads.Create(ctx, &models.Download{URL: "https://example.test/v", DownloadType: "video", Quality: "best", Status: models.StatusQueued, TargetLibraryItemID: &busy}); err != nil {
				t.Fatal(err)
			}
			ghost, err := e.library.Create(ctx, &models.LibraryItem{Title: "ghost", Status: "ghost", GenerateNFO: true})
			if err != nil {
				t.Fatal(err)
			}

			// A repeated id and an unknown one change nothing about the counts.
			code, body := e.deleteNFO(t, itemlock.New(), disable, onWith, onWithout, offLeftover, busy, ghost, onWith, 99999)
			if code != http.StatusOK {
				t.Fatalf("status %d: %s", code, body)
			}
			want := BulkDeleteNFOResponse{Deleted: 2, NoneFound: 1, Skipped: 2}
			if disable {
				want.FlagDisabled = 2
			}
			if got := decode[BulkDeleteNFOResponse](t, body); got != want {
				t.Fatalf("resp = %+v, want %+v", got, want)
			}
			assertGone(t, onWithPath, offPath)
			assertPresent(t, busyPath, filepath.Join(e.mediaRoot, "on-with.mp4"))
			for id, wantFlag := range map[int64]bool{onWith: !disable, onWithout: !disable, offLeftover: false, busy: true, ghost: true} {
				if got := e.generateNFO(t, id); got != wantFlag {
					t.Errorf("item %d generateNfo = %t, want %t", id, got, wantFlag)
				}
			}
		})
	}
}

func TestBulkDeleteNFOBusyItemTouchesNothing(t *testing.T) {
	e := newCleanupEnv(t)
	free, freePath := e.nfoItem(t, "free", true, true)
	held, heldPath := e.nfoItem(t, "held", true, true)
	locks := itemlock.New()
	locks.Lock(held)
	defer locks.Unlock(held)

	code, body := e.deleteNFO(t, locks, true, free, held)
	if code != http.StatusConflict {
		t.Fatalf("status %d: %s", code, body)
	}
	assertPresent(t, freePath, heldPath)
	if !e.generateNFO(t, free) || !e.generateNFO(t, held) {
		t.Fatal("a refused request must leave the toggles alone")
	}
}

// Once the toggle is off a later edit must not bring the sidecar back; with the
// box unticked it does, which proves the edit reaches the writer.
func TestBulkDeleteNFOSidecarIsNotRegeneratedAfterTurningTheToggleOff(t *testing.T) {
	for _, disable := range []bool{true, false} {
		t.Run(fmt.Sprintf("disableGenerateNfo=%t", disable), func(t *testing.T) {
			e := newCleanupEnv(t)
			id, path := e.nfoItem(t, "a", true, true)
			if code, body := e.deleteNFO(t, itemlock.New(), disable, id); code != http.StatusOK {
				t.Fatalf("status %d: %s", code, body)
			}
			assertGone(t, path)

			update := BulkUpdateLibraryItems(e.library, e.mediaRoot, e.mgr, repository.NewTagsRepo(e.conn), repository.NewArtistsRepo(e.conn), e.downloads)
			w := e.do(t, update, http.MethodPost, "/library/bulk-update", "/library/bulk-update",
				fmt.Sprintf(`{"items":[{"id":%d,"changes":{"description":"edited"}}]}`, id))
			if w.Code != http.StatusOK {
				t.Fatalf("update: %d %s", w.Code, w.Body)
			}
			if exists(path) == disable {
				t.Fatalf("sidecar present = %t after an edit with disableGenerateNfo=%t: %s", exists(path), disable, w.Body)
			}
		})
	}
}
