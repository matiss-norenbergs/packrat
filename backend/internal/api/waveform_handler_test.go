package api

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"
	"time"

	"github.com/gin-gonic/gin"

	"packrat/backend/internal/bgtasks"
	"packrat/backend/internal/downloader"
	"packrat/backend/internal/itemlock"
	"packrat/backend/internal/models"
	"packrat/backend/internal/waveform"
)

// waveformManager builds a manager over e with no real ffmpeg: tests that queue
// work hold the item locks, so the worker waits until they have asserted.
func (e *cleanupEnv) waveformManager(t *testing.T, locks *itemlock.Locks) (*waveform.Manager, *bgtasks.Tracker) {
	t.Helper()
	missing := filepath.Join(t.TempDir(), "missing-binary")
	mgr := waveform.NewManager(e.mediaRoot, e.imagesRoot, missing, missing, e.library, locks, nil)
	tasks := &bgtasks.Tracker{}
	mgr.SetShutdown(context.Background(), tasks)
	return mgr, tasks
}

// withWaveform stores a waveform for item id and returns its file path.
func (e *cleanupEnv) withWaveform(t *testing.T, id int64) string {
	t.Helper()
	item, err := e.library.Get(context.Background(), id)
	if err != nil {
		t.Fatal(err)
	}
	rel, err := waveform.Write(e.imagesRoot, id, []byte{1, 2, 3})
	if err != nil {
		t.Fatal(err)
	}
	if ok, err := e.library.SetWaveformPath(context.Background(), id, item.Path, rel); err != nil || !ok {
		t.Fatalf("SetWaveformPath = %v, %v", ok, err)
	}
	return filepath.Join(e.imagesRoot, filepath.FromSlash(rel))
}

func (e *cleanupEnv) assertNoWaveform(t *testing.T, id int64, file string) {
	t.Helper()
	item, err := e.library.Get(context.Background(), id)
	if err != nil {
		t.Fatal(err)
	}
	if item.WaveformPath != nil {
		t.Errorf("waveform_path = %q, want NULL", *item.WaveformPath)
	}
	assertGone(t, file)
}

func TestGetLibraryWaveform(t *testing.T) {
	e := newCleanupEnv(t)
	id := e.seedTrimItem(t, "vid", 10)
	get := func(path string) *httptest.ResponseRecorder {
		return e.do(t, GetLibraryWaveform(e.library, e.imagesRoot), http.MethodGet, path, "/library/:id/waveform", "")
	}
	url := fmt.Sprintf("/library/%d/waveform", id)

	if w := get(url); w.Code != http.StatusNotFound {
		t.Fatalf("without a waveform: %d %s", w.Code, w.Body)
	}
	if w := get("/library/999/waveform"); w.Code != http.StatusNotFound {
		t.Fatalf("unknown item: %d", w.Code)
	}
	file := e.withWaveform(t, id)
	w := get(url)
	if w.Code != http.StatusOK {
		t.Fatalf("status = %d: %s", w.Code, w.Body)
	}
	var body struct {
		Peaks []int `json:"peaks"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &body); err != nil || len(body.Peaks) != 3 {
		t.Fatalf("body = %s (%v)", w.Body, err)
	}
	removeFileBestEffort(file, "waveform")
	if w := get(url); w.Code != http.StatusNotFound {
		t.Fatalf("file gone: %d", w.Code)
	}
}

// The peaks sit behind the same session check as the item's media files; an item
// being private changes nothing on the server (the client blurs and does not ask).
func TestGetLibraryWaveformNeedsASessionLikeMedia(t *testing.T) {
	e := newBkEnv(t)
	id := e.item("secret")
	anonymous := httptest.NewRecorder()
	e.r.ServeHTTP(anonymous, httptest.NewRequest(http.MethodGet, fmt.Sprintf("/api/library/%d/waveform", id), nil))
	media := httptest.NewRecorder()
	e.r.ServeHTTP(media, httptest.NewRequest(http.MethodGet, "/media-files/secret.mp4", nil))
	if anonymous.Code != http.StatusUnauthorized || media.Code != http.StatusUnauthorized {
		t.Fatalf("anonymous: waveform %d, media %d; want 401 for both", anonymous.Code, media.Code)
	}
	if w := e.send(http.MethodGet, fmt.Sprintf("/api/library/%d/waveform", id), "", false); w.Code != http.StatusNotFound {
		t.Fatalf("signed in, no waveform: %d", w.Code)
	}
}

func TestBulkGenerateWaveformsCounts(t *testing.T) {
	gin.SetMode(gin.TestMode)
	e := newCleanupEnv(t)
	ctx := context.Background()
	fresh := e.seedTrimItem(t, "a", 10)
	other := e.seedTrimItem(t, "b", 10)
	done := e.seedTrimItem(t, "c", 10)
	e.withWaveform(t, done)
	ghost, err := e.library.Create(ctx, &models.LibraryItem{Title: "ghost", Status: "ghost"})
	if err != nil {
		t.Fatal(err)
	}
	imageType := "image"
	image, err := e.library.Create(ctx, &models.LibraryItem{Title: "pic", Filename: "pic.jpg", Path: "pic.jpg", Status: "completed", MediaType: &imageType})
	if err != nil {
		t.Fatal(err)
	}

	locks := itemlock.New()
	mgr, tasks := e.waveformManager(t, locks)
	locks.Lock(fresh)
	locks.Lock(other)
	w := e.do(t, BulkGenerateLibraryWaveforms(e.library, e.downloads, mgr), http.MethodPost, "/b", "/b",
		fmt.Sprintf(`{"itemIds":[%d,%d,%d,%d,%d,999,%d]}`, fresh, other, done, ghost, image, fresh))
	total := mgr.Status().Total
	locks.Unlock(fresh)
	locks.Unlock(other)
	if !tasks.Wait(10 * time.Second) {
		t.Fatal("job did not finish")
	}
	if w.Code != http.StatusAccepted {
		t.Fatalf("status = %d: %s", w.Code, w.Body)
	}
	var resp GenerateWaveformsResponse
	if err := json.Unmarshal(w.Body.Bytes(), &resp); err != nil {
		t.Fatal(err)
	}
	if resp != (GenerateWaveformsResponse{Queued: 2, SkippedExisting: 1, SkippedIneligible: 3}) || total != 2 {
		t.Fatalf("resp = %+v, total %d", resp, total)
	}
}

func TestGenerateWaveformRejectsIneligibleItem(t *testing.T) {
	e := newCleanupEnv(t)
	id, err := e.library.Create(context.Background(), &models.LibraryItem{Title: "ghost", Status: "ghost"})
	if err != nil {
		t.Fatal(err)
	}
	mgr, _ := e.waveformManager(t, itemlock.New())
	w := e.do(t, GenerateLibraryWaveform(e.library, mgr, e.mediaRoot, "ffprobe"), http.MethodPost,
		fmt.Sprintf("/library/%d/waveform", id), "/library/:id/waveform", "")
	if w.Code != http.StatusBadRequest {
		t.Fatalf("status = %d: %s", w.Code, w.Body)
	}
}

func TestDeleteWaveforms(t *testing.T) {
	e := newCleanupEnv(t)
	a, b := e.seedTrimItem(t, "a", 10), e.seedTrimItem(t, "b", 10)
	fileA, fileB := e.withWaveform(t, a), e.withWaveform(t, b)
	locks := itemlock.New()
	mgr, _ := e.waveformManager(t, locks)

	single := DeleteLibraryWaveform(e.library, mgr, locks, e.imagesRoot)
	locks.Lock(a)
	if w := e.do(t, single, http.MethodDelete, fmt.Sprintf("/library/%d/waveform", a), "/library/:id/waveform", ""); w.Code != http.StatusConflict {
		t.Fatalf("busy item: %d", w.Code)
	}
	locks.Unlock(a)
	if w := e.do(t, single, http.MethodDelete, fmt.Sprintf("/library/%d/waveform", a), "/library/:id/waveform", ""); w.Code != http.StatusNoContent {
		t.Fatalf("status = %d: %s", w.Code, w.Body)
	}
	e.assertNoWaveform(t, a, fileA)

	w := e.do(t, BulkDeleteLibraryWaveforms(e.library, mgr, locks, e.imagesRoot), http.MethodPost, "/b", "/b",
		fmt.Sprintf(`{"itemIds":[%d,%d,999]}`, a, b))
	if w.Code != http.StatusOK || w.Body.String() != `{"deleted":1}` {
		t.Fatalf("bulk: %d %s", w.Code, w.Body)
	}
	e.assertNoWaveform(t, b, fileB)
}

// Every way the media changes or goes away clears the waveform, column and file.
func TestMediaChangesClearTheWaveform(t *testing.T) {
	gin.SetMode(gin.TestMode)

	t.Run("trim accept", func(t *testing.T) {
		e := newCleanupEnv(t)
		id := e.seedTrimItem(t, "vid", 120)
		file := e.withWaveform(t, id)
		rel := e.seedPreview(t, "vid", id)
		h := AcceptLibraryItemTrim(e.library, e.mediaRoot, e.imagesRoot, "", &downloader.YtDlpService{}, e.responder(), itemlock.New())
		w := e.do(t, h, http.MethodPost, fmt.Sprintf("/library/%d/trim/accept", id), "/library/:id/trim/accept",
			fmt.Sprintf(`{"previewPath":%q}`, rel))
		if w.Code != http.StatusOK {
			t.Fatalf("status = %d: %s", w.Code, w.Body)
		}
		e.assertNoWaveform(t, id, file)
	})

	t.Run("delete file", func(t *testing.T) {
		e := newCleanupEnv(t)
		id := e.seedTrimItem(t, "vid", 10)
		file := e.withWaveform(t, id)
		h := DeleteLibraryItemFile(e.library, e.originals, itemlock.New(), e.mediaRoot, e.imagesRoot)
		w := e.do(t, h, http.MethodDelete, fmt.Sprintf("/library/%d/file", id), "/library/:id/file", "")
		if w.Code != http.StatusNoContent {
			t.Fatalf("status = %d: %s", w.Code, w.Body)
		}
		e.assertNoWaveform(t, id, file)
	})

	t.Run("bulk delete files", func(t *testing.T) {
		e := newCleanupEnv(t)
		id := e.seedTrimItem(t, "vid", 10)
		file := e.withWaveform(t, id)
		h := BulkDeleteLibraryItemFiles(e.conn, e.library, e.downloads, e.originals, itemlock.New(), e.mediaRoot, e.imagesRoot)
		w := e.do(t, h, http.MethodPost, "/b", "/b", fmt.Sprintf(`{"itemIds":[%d]}`, id))
		if w.Code != http.StatusOK {
			t.Fatalf("status = %d: %s", w.Code, w.Body)
		}
		e.assertNoWaveform(t, id, file)
	})

	t.Run("missing-file scan", func(t *testing.T) {
		e := newCleanupEnv(t)
		keep := e.seedTrimItem(t, "keep", 10)
		id := e.seedTrimItem(t, "gone", 10)
		keptFile, file := e.withWaveform(t, keep), e.withWaveform(t, id)
		removeFileBestEffort(filepath.Join(e.mediaRoot, "gone.mp4"), "media")
		h := ScanMissingLibraryFiles(e.mediaRoot, e.imagesRoot, e.library)
		if w := e.do(t, h, http.MethodPost, "/scan", "/scan", ""); w.Code != http.StatusOK {
			t.Fatalf("status = %d: %s", w.Code, w.Body)
		}
		e.assertNoWaveform(t, id, file)
		if !exists(keptFile) {
			t.Error("the other item's waveform must stay")
		}
	})

	t.Run("item delete", func(t *testing.T) {
		e := newCleanupEnv(t)
		id := e.seedTrimItem(t, "vid", 10)
		file := e.withWaveform(t, id)
		w := e.do(t, DeleteLibraryItem(e.library, e.downloads, e.mgr, e.mediaRoot, e.imagesRoot), http.MethodDelete,
			fmt.Sprintf("/library/%d", id), "/library/:id", "")
		if w.Code != http.StatusNoContent {
			t.Fatalf("status = %d: %s", w.Code, w.Body)
		}
		assertGone(t, file)
	})
}
