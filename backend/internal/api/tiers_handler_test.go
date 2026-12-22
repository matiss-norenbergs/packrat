package api

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/gin-gonic/gin"

	"packrat/backend/internal/bgtasks"
	"packrat/backend/internal/downloader"
	"packrat/backend/internal/itemlock"
	"packrat/backend/internal/models"
	"packrat/backend/internal/repository"
	"packrat/backend/internal/tiers"
)

// tierManager builds a manager with no real ffmpeg: tests that queue work hold
// the item locks, so the worker waits until they have asserted.
func (e *cleanupEnv) tierManager(t *testing.T, locks *itemlock.Locks) (*tiers.Manager, *bgtasks.Tracker) {
	t.Helper()
	missing := filepath.Join(t.TempDir(), "missing-binary")
	mgr := tiers.NewManager(e.mediaRoot, e.imagesRoot, missing, missing, e.library, locks, &downloader.YtDlpService{}, nil)
	tasks := &bgtasks.Tracker{}
	mgr.SetShutdown(context.Background(), tasks)
	return mgr, tasks
}

// withTier records a tier for item id and returns its file path.
func (e *cleanupEnv) withTier(t *testing.T, id int64, height int) string {
	t.Helper()
	ctx := context.Background()
	revision, err := e.library.MediaRevision(ctx, id)
	if err != nil {
		t.Fatal(err)
	}
	rel := fmt.Sprintf("library/%d/tiers/%d-test.mp4", id, height)
	file := filepath.Join(e.imagesRoot, filepath.FromSlash(rel))
	writeFile(t, file)
	_, stored, err := e.library.AddTier(ctx, id, revision, repository.NewTier{Height: height, Width: height * 16 / 9, HeightPx: height, Path: rel, SizeBytes: 1})
	if err != nil || !stored {
		t.Fatalf("AddTier = %v, %v", stored, err)
	}
	return file
}

func (e *cleanupEnv) tierHeights(t *testing.T, id int64) []int {
	t.Helper()
	item, err := e.library.Get(context.Background(), id)
	if err != nil {
		t.Fatal(err)
	}
	var out []int
	for _, tier := range item.Tiers {
		out = append(out, tier.Height)
	}
	return out
}

func (e *cleanupEnv) assertNoTiers(t *testing.T, id int64, files ...string) {
	t.Helper()
	if got := e.tierHeights(t, id); len(got) != 0 {
		t.Errorf("tiers = %v, want none", got)
	}
	assertGone(t, files...)
}

func TestLibraryItemTiersAreListedHighestFirst(t *testing.T) {
	e := newCleanupEnv(t)
	id := e.seedTrimItem(t, "vid", 10)
	for _, h := range []int{360, 720, 480} {
		e.withTier(t, id, h)
	}
	if got := fmt.Sprint(e.tierHeights(t, id)); got != "[720 480 360]" {
		t.Fatalf("heights = %s", got)
	}
	items, _, err := e.library.Query(context.Background(), repository.LibraryQuery{Page: 1})
	if err != nil || len(items) != 1 || len(items[0].Tiers) != 3 {
		t.Fatalf("list: %v %+v", err, items)
	}
}

func TestBulkGenerateLibraryTiers(t *testing.T) {
	e := newCleanupEnv(t)
	ctx := context.Background()
	collections := repository.NewCollectionsRepo(e.conn)
	parent, err := collections.Create(ctx, &models.Collection{Name: "Parent", RootPath: "Parent", DefaultQuality: "best", DefaultDownloadType: "video"})
	if err != nil {
		t.Fatal(err)
	}
	child, err := collections.Create(ctx, &models.Collection{Name: "Child", ParentID: &parent, RootPath: "Parent/Child", DefaultQuality: "best", DefaultDownloadType: "video"})
	if err != nil {
		t.Fatal(err)
	}
	add := func(name, resolution string, collectionID *int64) int64 {
		writeFile(t, filepath.Join(e.mediaRoot, name))
		var res *string
		if resolution != "" {
			res = &resolution
		}
		id, err := e.library.Create(ctx, &models.LibraryItem{Title: name, Filename: name, Path: name, Status: "completed", Resolution: res, CollectionID: collectionID})
		if err != nil {
			t.Fatal(err)
		}
		return id
	}
	full := add("full.mp4", "1920x1080", nil)
	has480 := add("has480.mp4", "1280x720", nil)
	e.withTier(t, has480, 480)
	small := add("small.mp4", "854x480", nil)
	portrait := add("portrait.mp4", "720x1280", &child)
	audio := add("song.mp3", "", nil)
	image := add("picture.jpg", "", nil)
	busy := add("busy.mp4", "1920x1080", nil)
	if _, err := e.downloads.Create(ctx, &models.Download{URL: "u", DownloadType: "video", Quality: "best", Status: models.StatusDownloading, TargetLibraryItemID: &busy}); err != nil {
		t.Fatal(err)
	}

	locks := itemlock.New()
	release, ok := locks.TryLockAll([]int64{full, has480, portrait})
	if !ok {
		t.Fatal("locks")
	}
	mgr, tasks := e.tierManager(t, locks)
	defer func() { mgr.CancelAll(); release(); tasks.Wait(10 * time.Second) }()

	h := BulkGenerateLibraryTiers(e.library, e.downloads, collections, mgr)
	post := func(body string) *httptest.ResponseRecorder {
		return e.do(t, h, http.MethodPost, "/library/bulk-tiers", "/library/bulk-tiers", body)
	}
	w := post(fmt.Sprintf(`{"ids":[%d,%d,%d,%d,%d,%d,%d],"collectionIds":[%d],"heights":[480,720]}`,
		full, has480, small, audio, image, busy, full, parent))
	if w.Code != http.StatusAccepted {
		t.Fatalf("status %d: %s", w.Code, w.Body)
	}
	var got GenerateTiersResponse
	if err := json.Unmarshal(w.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	// full: 720+480; has480: 480 exists, 720 is not smaller than the source; small: both too small; portrait (via the
	// subcollection): 480 only, its short side is 720.
	want := GenerateTiersResponse{Queued: 3, Items: 2, SkippedExisting: 1, SkippedTooSmall: 4, SkippedIneligible: 2, SkippedDownloading: 1}
	got.Reasons, want.Reasons = nil, nil
	if fmt.Sprintf("%+v", got) != fmt.Sprintf("%+v", want) {
		t.Fatalf("got %+v, want %+v", got, want)
	}
	if total := mgr.Status().Total; total != 2 {
		t.Fatalf("queued items = %d", total)
	}

	for _, body := range []string{`{"heights":[480]}`, `{"ids":[1],"heights":[]}`, `{"ids":[1],"heights":[1080]}`, `{"ids":[1],"heights":[480],"quality":"best"}`} {
		if w := post(body); w.Code != http.StatusBadRequest {
			t.Errorf("%s: status %d", body, w.Code)
		}
	}
}

// Every way the media file is replaced or goes away takes the tiers with it.
func TestTiersFollowTheMediaFile(t *testing.T) {
	ctx := context.Background()

	t.Run("accepted trim", func(t *testing.T) {
		e := newCleanupEnv(t)
		id := e.seedTrimItem(t, "vid", 120)
		file := e.withTier(t, id, 480)
		rel := e.seedPreview(t, "vid", id)
		if w := e.acceptTrim(t, id, filepath.Join(t.TempDir(), "no-ffprobe"), rel); w.Code != http.StatusOK {
			t.Fatalf("%d %s", w.Code, w.Body)
		}
		e.assertNoTiers(t, id, file)
	})

	t.Run("delete file", func(t *testing.T) {
		e := newCleanupEnv(t)
		id := e.seedTrimItem(t, "vid", 10)
		file := e.withTier(t, id, 480)
		h := DeleteLibraryItemFile(e.library, e.originals, itemlock.New(), e.mediaRoot, e.imagesRoot)
		if w := e.do(t, h, http.MethodDelete, fmt.Sprintf("/library/%d/file", id), "/library/:id/file", ""); w.Code != http.StatusNoContent {
			t.Fatalf("%d %s", w.Code, w.Body)
		}
		e.assertNoTiers(t, id, file)
	})

	t.Run("bulk delete file", func(t *testing.T) {
		e := newCleanupEnv(t)
		id := e.seedTrimItem(t, "vid", 10)
		file := e.withTier(t, id, 480)
		h := BulkDeleteLibraryItemFiles(e.conn, e.library, e.downloads, e.originals, itemlock.New(), e.mediaRoot, e.imagesRoot)
		if w := e.do(t, h, http.MethodPost, "/b", "/b", fmt.Sprintf(`{"itemIds":[%d]}`, id)); w.Code != http.StatusOK {
			t.Fatalf("%d %s", w.Code, w.Body)
		}
		e.assertNoTiers(t, id, file)
	})

	t.Run("delete item", func(t *testing.T) {
		for _, deleteFiles := range []bool{false, true} {
			e := newCleanupEnv(t)
			id := e.seedTrimItem(t, "vid", 10)
			file := e.withTier(t, id, 480)
			h := DeleteLibraryItem(e.library, e.downloads, e.mgr, e.mediaRoot, e.imagesRoot)
			path := fmt.Sprintf("/library/%d?deleteFiles=%t", id, deleteFiles)
			if w := e.do(t, h, http.MethodDelete, path, "/library/:id", ""); w.Code != http.StatusNoContent {
				t.Fatalf("%d %s", w.Code, w.Body)
			}
			assertGone(t, file)
			var rows int
			if err := e.conn.QueryRow(`SELECT COUNT(*) FROM library_tiers`).Scan(&rows); err != nil || rows != 0 {
				t.Fatalf("rows = %d, %v", rows, err)
			}
		}
	})

	t.Run("missing-file scan", func(t *testing.T) {
		e := newCleanupEnv(t)
		kept := e.item(t, "kept.mp4", true)
		gone := e.item(t, "gone.mp4", true)
		keptFile, goneFile := e.withTier(t, kept, 480), e.withTier(t, gone, 480)
		removeFileBestEffort(filepath.Join(e.mediaRoot, "gone.mp4"), "test media")
		h := ScanMissingLibraryFiles(e.mediaRoot, e.imagesRoot, e.library)
		if w := e.do(t, h, http.MethodPost, "/scan", "/scan", ""); w.Code != http.StatusOK {
			t.Fatalf("%d %s", w.Code, w.Body)
		}
		e.assertNoTiers(t, gone, goneFile)
		assertPresent(t, keptFile)
		if got := e.tierHeights(t, kept); len(got) != 1 {
			t.Errorf("kept item's tiers = %v", got)
		}
	})

	t.Run("move and rename keep them", func(t *testing.T) {
		e := newCleanupEnv(t)
		id := e.seedTrimItem(t, "vid", 10)
		file := e.withTier(t, id, 480)
		if err := e.library.UpdateLocation(ctx, id, nil, "Elsewhere", "vid.mp4", "Elsewhere/vid.mp4", nil); err != nil {
			t.Fatal(err)
		}
		if err := e.library.UpdateFilename(ctx, id, "new.mp4", "Elsewhere/new.mp4", nil); err != nil {
			t.Fatal(err)
		}
		if got := e.tierHeights(t, id); len(got) != 1 {
			t.Errorf("tiers = %v", got)
		}
		assertPresent(t, file)
	})
}

func TestAddTierRefusesAReplacedFile(t *testing.T) {
	ctx := context.Background()
	e := newCleanupEnv(t)
	id := e.seedTrimItem(t, "vid", 10)
	before, _ := e.library.MediaRevision(ctx, id)
	if err := e.library.InvalidateMedia(ctx, id); err != nil {
		t.Fatal(err)
	}
	_, stored, err := e.library.AddTier(ctx, id, before, repository.NewTier{Height: 480, Path: "x"})
	if err != nil || stored {
		t.Fatalf("stored = %v, %v; want refused", stored, err)
	}
}

func TestDeleteLibraryTiers(t *testing.T) {
	e := newCleanupEnv(t)
	a, b := e.seedTrimItem(t, "a", 10), e.seedTrimItem(t, "b", 10)
	a1, a2, b1 := e.withTier(t, a, 720), e.withTier(t, a, 480), e.withTier(t, b, 480)
	mgr, _ := e.tierManager(t, itemlock.New())

	h := DeleteLibraryTiers(e.library, mgr, e.imagesRoot)
	if w := e.do(t, h, http.MethodDelete, fmt.Sprintf("/library/%d/tiers", a), "/library/:id/tiers", ""); w.Code != http.StatusNoContent {
		t.Fatalf("%d %s", w.Code, w.Body)
	}
	e.assertNoTiers(t, a, a1, a2)
	assertPresent(t, b1)

	bulk := BulkDeleteLibraryTiers(e.library, repository.NewCollectionsRepo(e.conn), mgr, e.imagesRoot)
	w := e.do(t, bulk, http.MethodPost, "/b", "/b", fmt.Sprintf(`{"ids":[%d,%d]}`, a, b))
	if w.Code != http.StatusOK || w.Body.String() != `{"deleted":1}` {
		t.Fatalf("%d %s", w.Code, w.Body)
	}
	e.assertNoTiers(t, b, b1)
}

func TestGetLibraryTierFileServesRanges(t *testing.T) {
	e := newCleanupEnv(t)
	id := e.seedTrimItem(t, "vid", 10)
	file := e.withTier(t, id, 480)
	writeFileContent(t, file, "0123456789")
	h := GetLibraryTierFile(e.library, e.imagesRoot)
	get := func(height int, rangeHeader string) *httptest.ResponseRecorder {
		return doWithHeader(t, h, fmt.Sprintf("/library/%d/tiers/%d", id, height), "/library/:id/tiers/:height", "Range", rangeHeader)
	}
	w := get(480, "bytes=2-5")
	if w.Code != http.StatusPartialContent || w.Body.String() != "2345" || w.Header().Get("Content-Range") != "bytes 2-5/10" {
		t.Fatalf("%d %q %q", w.Code, w.Body, w.Header().Get("Content-Range"))
	}
	if ct := w.Header().Get("Content-Type"); ct != "video/mp4" {
		t.Fatalf("content type = %q", ct)
	}
	if w := get(480, ""); w.Code != http.StatusOK || w.Body.String() != "0123456789" {
		t.Fatalf("whole file: %d %q", w.Code, w.Body)
	}
	if w := get(720, ""); w.Code != http.StatusNotFound {
		t.Fatalf("missing tier: %d", w.Code)
	}
}

// A tier is reachable exactly as the original is: any signed-in session, also
// for a private item (privacy is a client-side blur), and nobody else.
func TestTierFileAccessMatchesTheOriginal(t *testing.T) {
	e := newBkEnv(t)
	id := e.item("secret")
	env := &cleanupEnv{conn: e.conn, library: e.library, mediaRoot: e.mediaRoot, imagesRoot: e.imagesRoot}
	env.withTier(t, id, 480)
	original := "/media-files/secret.mp4"
	tier := fmt.Sprintf("/api/library/%d/tiers/480", id)
	for _, url := range []string{original, tier} {
		anonymous := httptest.NewRecorder()
		e.r.ServeHTTP(anonymous, httptest.NewRequest(http.MethodGet, url, nil))
		if anonymous.Code != http.StatusUnauthorized {
			t.Errorf("anonymous %s: %d", url, anonymous.Code)
		}
		if w := e.send(http.MethodGet, url, "", false); w.Code != http.StatusOK {
			t.Errorf("signed in %s: %d %s", url, w.Code, w.Body)
		}
	}
}

func writeFileContent(t *testing.T, path, content string) {
	t.Helper()
	if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
}

func doWithHeader(t *testing.T, h gin.HandlerFunc, path, route, header, value string) *httptest.ResponseRecorder {
	t.Helper()
	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.GET(route, h)
	req := httptest.NewRequest(http.MethodGet, path, nil)
	if value != "" {
		req.Header.Set(header, value)
	}
	w := httptest.NewRecorder()
	r.ServeHTTP(w, req)
	return w
}
