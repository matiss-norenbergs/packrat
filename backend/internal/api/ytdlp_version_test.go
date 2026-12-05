package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"testing"

	"github.com/gin-gonic/gin"

	"packrat/backend/internal/downloader"
)

// No yt-dlp version can be read and none is known: a retryable 503, never a 500.
func TestGetYtDlpVersionUnknownIs503WithRetryAfter(t *testing.T) {
	e := newBkEnv(t) // its yt-dlp is /bin/false
	w := e.send(http.MethodGet, "/api/ytdlp/version", "", false)
	if w.Code != http.StatusServiceUnavailable {
		t.Fatalf("status = %d, body %s", w.Code, w.Body)
	}
	if got := w.Header().Get("Retry-After"); got != "10" {
		t.Fatalf("Retry-After = %q", got)
	}
	if !strings.Contains(w.Body.String(), ytdlpVersionUnknownMessage) {
		t.Fatalf("body = %s", w.Body)
	}
}

// ytdlpVersionEnv: GET /ytdlp/version and POST /ytdlp/update over shell fakes sharing dir. yt-dlp
// counts its runs in dir/execs and prints dir/version; pip installs 2.0. PyPI is an httptest server.
func ytdlpVersionEnv(t *testing.T) (r *gin.Engine, dir string) {
	t.Helper()
	if runtime.GOOS == "windows" {
		t.Skip("shell-script fakes need a POSIX shell")
	}
	gin.SetMode(gin.TestMode)
	dir = t.TempDir()
	must := func(err error) {
		if err != nil {
			t.Fatal(err)
		}
	}
	must(os.WriteFile(filepath.Join(dir, "version"), []byte("2026.11.23\n"), 0o644))
	must(os.WriteFile(filepath.Join(dir, "yt-dlp"), []byte(fmt.Sprintf("#!/bin/sh\necho run >> %[1]q/execs\ncat %[1]q/version\n", dir)), 0o755))
	must(os.WriteFile(filepath.Join(dir, "pip"), []byte(fmt.Sprintf("#!/bin/sh\necho 2026.12.1 > %q/version\n", dir)), 0o755))
	pypi := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		fmt.Fprint(w, `{"info":{"version":"2026.12.1"}}`)
	}))
	t.Cleanup(pypi.Close)
	t.Cleanup(downloader.SetPyPIURLForTest(pypi.URL))

	svc := downloader.NewYtDlpService(filepath.Join(dir, "yt-dlp"), "", filepath.Join(dir, "pip"), nil, 1)
	r = gin.New()
	r.GET("/ytdlp/version", GetYtDlpVersion(svc))
	r.POST("/ytdlp/update", UpdateYtDlp(svc))
	return r, dir
}

func countExecs(t *testing.T, dir string) int {
	t.Helper()
	b, _ := os.ReadFile(filepath.Join(dir, "execs"))
	return strings.Count(string(b), "\n")
}

func getVersion(t *testing.T, r *gin.Engine) (int, YtDlpVersionResponse) {
	t.Helper()
	w := httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/ytdlp/version", nil))
	var resp YtDlpVersionResponse
	if w.Code == http.StatusOK {
		if err := json.Unmarshal(w.Body.Bytes(), &resp); err != nil {
			t.Errorf("bad JSON %s: %v", w.Body, err)
		}
	}
	return w.Code, resp
}

func TestGetYtDlpVersionConcurrentRequestsShareOneExec(t *testing.T) {
	r, dir := ytdlpVersionEnv(t)
	const n = 20
	var wg sync.WaitGroup
	codes := make([]int, n)
	resps := make([]YtDlpVersionResponse, n)
	for i := range n {
		wg.Add(1)
		go func() {
			defer wg.Done()
			codes[i], resps[i] = getVersion(t, r)
		}()
	}
	wg.Wait()
	for i := range n {
		if codes[i] != http.StatusOK || resps[i].CurrentVersion != "2026.11.23" {
			t.Fatalf("request %d: %d %+v", i, codes[i], resps[i])
		}
	}
	if got := countExecs(t, dir); got != 1 {
		t.Fatalf("yt-dlp --version ran %d times for %d requests, want 1", got, n)
	}
	// The JSON shape is unchanged; the PyPI value arrives within the wait cap (or on a later call).
	_, resp := getVersion(t, r)
	if resp.LatestVersion == nil || *resp.LatestVersion != "2026.12.1" || !resp.UpdateAvailable {
		t.Fatalf("latest = %+v", resp)
	}
}

func TestGetYtDlpVersionAfterUpdateShowsTheNewVersion(t *testing.T) {
	r, _ := ytdlpVersionEnv(t)
	if _, resp := getVersion(t, r); resp.CurrentVersion != "2026.11.23" {
		t.Fatalf("before: %+v", resp)
	}
	w := httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest(http.MethodPost, "/ytdlp/update", nil))
	if w.Code != http.StatusOK {
		t.Fatalf("update: %d %s", w.Code, w.Body)
	}
	code, resp := getVersion(t, r)
	if code != http.StatusOK || resp.CurrentVersion != "2026.12.1" || resp.UpdateAvailable {
		t.Fatalf("after update: %d %+v", code, resp)
	}
}
