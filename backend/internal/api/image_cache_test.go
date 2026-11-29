package api

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"

	"packrat/backend/internal/models"
)

const (
	testUUID   = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d"
	noCacheCC  = "no-cache"
	immutableC = "private, max-age=31536000, immutable"
)

func TestIsImmutableDerivative(t *testing.T) {
	u := testUUID
	yes := []string{
		"library/1/small/" + u + ".webp",
		"library/12345/medium/" + u + ".webp",
		"collections/7/small/" + u + ".webp",
		"collections/7/medium/" + u + ".webp",
		"collections/7/original/" + u + ".webp",
		"artists/3/image/" + u + ".webp",
		"thumbnail-gallery/5/" + u + ".jpg", // gallery files: ext sniffed from the bytes
		"thumbnail-gallery/5/" + u + ".png",
		"thumbnail-gallery/5/" + u + ".webp",
		"thumbnail-gallery/5/" + u + ".gif",
		"library/5/original/" + u + ".jpg", // AI-enhancement backup, always .jpg
	}
	for _, p := range yes {
		if !isImmutableImage(p) {
			t.Errorf("%q should be a derivative", p)
		}
	}
	no := []string{
		"",
		"library/1/original/" + u + ".webp",        // library has no "original" tier
		"library/1/image/" + u + ".webp",           // wrong tier for the kind
		"artists/3/small/" + u + ".webp",           // wrong tier for the kind
		"library/1/large/" + u + ".webp",           // unknown tier
		"thumbnail-gallery/1/small/" + u + ".webp", // nested extra directory
		"thumbnail-gallery/1/x/" + u + ".jpg",      // nested extra directory
		"thumbnail-gallery/" + u + ".jpg",          // no library id
		"thumbnail-gallery/x/" + u + ".jpg",        // non-numeric id
		"thumbnail-gallery//" + u + ".jpg",         // empty id
		"thumbnail-gallery/1/" + strings.ToUpper(u) + ".jpg",
		"thumbnail-gallery/1/" + strings.ReplaceAll(u, "-", "") + ".jpg",
		"thumbnail-gallery/1/g.jpg", // legacy / non-uuid name
		"thumbnail-gallery/1/" + u + ".txt",
		"thumbnail-gallery/1/" + u + ".jpeg", // the gallery never writes .jpeg
		"thumbnail-gallery/1/" + u + ".JPG",
		"thumbnail-gallery/1/" + u,
		"thumbnail-gallery/1/../2/" + u + ".jpg",
		"thumbnail-gallery/../library/1/original/" + u + ".jpg",
		"collections/1/" + u + ".jpg", // gallery layout under another kind
		"library/1/" + u + ".jpg",
		"library/1/original/" + u + ".png", // backups are only .jpg
		"library/1/original/" + u + ".gif",
		"library/1/original/" + u + ".txt",
		"library/1/original/" + strings.ToUpper(u) + ".jpg",
		"library/x/original/" + u + ".jpg",
		"library/1/original/sub/" + u + ".jpg",
		"library/1/original/../small/" + u + ".jpg",
		"frame-match/1/small/" + u + ".webp",              // unknown kind
		"library/x/small/" + u + ".webp",                  // non-numeric id
		"library//small/" + u + ".webp",                   // empty id
		"library/1/small/" + strings.ToUpper(u) + ".webp", // non-canonical uuid
		"library/1/small/" + strings.ReplaceAll(u, "-", "") + ".webp",
		"library/1/small/" + u + ".jpg",
		"library/1/small/" + u + ".webp.jpg",
		"library/1/small/" + u + ".WEBP",
		"library/1/small/" + u + ".webp/",
		"library/1/small/x" + u + ".webp",
		"library/1/small/" + u + ".webp?x",
		"/library/1/small/" + u + ".webp",
		"library/1/small/../small/" + u + ".webp",
		"library/1/small/../../2/small/" + u + ".webp",
		"../library/1/small/" + u + ".webp",
		"library/1/small/%2e%2e/" + u + ".webp",
		"library/1/small/" + u + ".webp\n",
		"x/library/1/small/" + u + ".webp",
		"library/1/small/" + u + ".webp/library/1/small/" + u + ".webp",
		"frame-match/5/found.jpg",
		"collections/7/cover.jpg",
	}
	for _, p := range no {
		if isImmutableImage(p) {
			t.Errorf("%q must not be a derivative", p)
		}
	}
}

func TestImageCachePolicy_NilAndToggle(t *testing.T) {
	var nilPolicy *ImageCachePolicy
	if nilPolicy.Enabled() {
		t.Error("nil policy must be off")
	}
	nilPolicy.Set(true) // must not panic
	p := NewImageCachePolicy(true)
	if !p.Enabled() {
		t.Fatal("want on")
	}
	p.Set(false)
	if p.Enabled() {
		t.Error("want off after Set(false)")
	}
}

// localImagesRouter mounts the real /local-images registration behind a stub
// auth (401 without X-Test-Auth), so these tests run on every OS.
func localImagesRouter(t *testing.T, policy *ImageCachePolicy) (*gin.Engine, string) {
	t.Helper()
	gin.SetMode(gin.TestMode)
	root := t.TempDir()
	r := gin.New()
	auth := func(c *gin.Context) {
		if c.GetHeader("X-Test-Auth") == "" {
			c.AbortWithStatus(http.StatusUnauthorized)
			return
		}
		c.Next()
	}
	registerLocalImages(r, auth, root, policy)
	return r, root
}

func getLocal(r *gin.Engine, method, path string, authed bool, hdr map[string]string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, path, nil)
	if authed {
		req.Header.Set("X-Test-Auth", "1")
	}
	for k, v := range hdr {
		req.Header.Set(k, v)
	}
	w := httptest.NewRecorder()
	r.ServeHTTP(w, req)
	return w
}

func TestLocalImages_DerivativeIsImmutableOnSuccessOnly(t *testing.T) {
	r, root := localImagesRouter(t, NewImageCachePolicy(true))
	rel := "library/1/small/" + testUUID + ".webp"
	writeServedFile(t, root, rel, "RIFFxxxxWEBPdata")
	old := time.Now().Add(-time.Hour)
	if err := os.Chtimes(filepath.Join(root, filepath.FromSlash(rel)), old, old); err != nil {
		t.Fatal(err)
	}
	url := "/local-images/" + rel

	w := getLocal(r, http.MethodGet, url, true, nil)
	if w.Code != http.StatusOK || w.Header().Get("Cache-Control") != immutableC {
		t.Fatalf("200: status %d, Cache-Control %q", w.Code, w.Header().Get("Cache-Control"))
	}
	assertHardened(t, "200", wantInlineCSP, w) // ServedFileHeaders untouched
	lm := w.Header().Get("Last-Modified")
	if lm == "" || w.Header().Get("Content-Type") != "image/webp" {
		t.Errorf("200 lost headers: %v", w.Header())
	}

	if w = getLocal(r, http.MethodHead, url, true, nil); w.Header().Get("Cache-Control") != immutableC {
		t.Errorf("HEAD: Cache-Control %q", w.Header().Get("Cache-Control"))
	}
	w = getLocal(r, http.MethodGet, url, true, map[string]string{"Range": "bytes=0-3"})
	if w.Code != http.StatusPartialContent || w.Header().Get("Cache-Control") != immutableC {
		t.Errorf("206: status %d, Cache-Control %q", w.Code, w.Header().Get("Cache-Control"))
	}
	w = getLocal(r, http.MethodGet, url, true, map[string]string{"If-Modified-Since": lm})
	if w.Code != http.StatusNotModified || w.Header().Get("Cache-Control") != immutableC {
		t.Errorf("304: status %d, Cache-Control %q", w.Code, w.Header().Get("Cache-Control"))
	}
	if w.Header().Get("Last-Modified") == "" {
		t.Error("304 lost Last-Modified")
	}

	// The desktop/Android apps authenticate <img> loads with ?token=<session>: the query must not
	// change the decision (the long cache is keyed by the full URL, so a new login refetches once).
	if w = getLocal(r, http.MethodGet, url+"?token=abc", true, nil); w.Code != http.StatusOK || w.Header().Get("Cache-Control") != immutableC {
		t.Errorf("?token=: status %d, Cache-Control %q", w.Code, w.Header().Get("Cache-Control"))
	}

	// 404 on a derivative-shaped path whose file does not exist: never long-cached.
	missing := "/local-images/library/1/small/ffffffff-4e5f-4a6b-8c7d-9e0f1a2b3c4d.webp"
	w = getLocal(r, http.MethodGet, missing, true, nil)
	if w.Code != http.StatusNotFound {
		t.Fatalf("missing: status %d", w.Code)
	}
	if cc := w.Header().Get("Cache-Control"); cc != noCacheCC {
		t.Errorf("404 Cache-Control = %q, want %q", cc, noCacheCC)
	}
	// 401 without a session: never long-cached either (auth runs before the middleware).
	w = getLocal(r, http.MethodGet, url, false, nil)
	if w.Code != http.StatusUnauthorized || strings.Contains(w.Header().Get("Cache-Control"), "immutable") {
		t.Errorf("401: status %d, Cache-Control %q", w.Code, w.Header().Get("Cache-Control"))
	}
}

// Gallery files and enhancement backups get the same treatment as tiers: the
// header on 200/206/304 only, never on 404 or 401.
func TestLocalImages_GalleryAndBackupAreImmutableOnSuccessOnly(t *testing.T) {
	r, root := localImagesRouter(t, NewImageCachePolicy(true))
	for _, rel := range []string{
		"thumbnail-gallery/5/" + testUUID + ".png",
		"library/5/original/" + testUUID + ".jpg",
	} {
		writeServedFile(t, root, rel, "0123456789")
		old := time.Now().Add(-time.Hour)
		if err := os.Chtimes(filepath.Join(root, filepath.FromSlash(rel)), old, old); err != nil {
			t.Fatal(err)
		}
		url := "/local-images/" + rel
		w := getLocal(r, http.MethodGet, url, true, nil)
		if w.Code != http.StatusOK || w.Header().Get("Cache-Control") != immutableC {
			t.Fatalf("%s 200: status %d, Cache-Control %q", rel, w.Code, w.Header().Get("Cache-Control"))
		}
		assertHardened(t, rel, wantInlineCSP, w)
		lm := w.Header().Get("Last-Modified")
		w = getLocal(r, http.MethodGet, url, true, map[string]string{"Range": "bytes=0-3"})
		if w.Code != http.StatusPartialContent || w.Header().Get("Cache-Control") != immutableC {
			t.Errorf("%s 206: status %d, Cache-Control %q", rel, w.Code, w.Header().Get("Cache-Control"))
		}
		w = getLocal(r, http.MethodGet, url, true, map[string]string{"If-Modified-Since": lm})
		if w.Code != http.StatusNotModified || w.Header().Get("Cache-Control") != immutableC {
			t.Errorf("%s 304: status %d, Cache-Control %q", rel, w.Code, w.Header().Get("Cache-Control"))
		}
		if w = getLocal(r, http.MethodGet, url, false, nil); w.Code != http.StatusUnauthorized || strings.Contains(w.Header().Get("Cache-Control"), "immutable") {
			t.Errorf("%s 401: status %d, Cache-Control %q", rel, w.Code, w.Header().Get("Cache-Control"))
		}
	}
	for _, rel := range []string{
		"thumbnail-gallery/5/ffffffff-4e5f-4a6b-8c7d-9e0f1a2b3c4d.jpg",
		"library/5/original/ffffffff-4e5f-4a6b-8c7d-9e0f1a2b3c4d.jpg",
	} {
		w := getLocal(r, http.MethodGet, "/local-images/"+rel, true, nil)
		if w.Code != http.StatusNotFound || w.Header().Get("Cache-Control") != noCacheCC {
			t.Errorf("%s 404: status %d, Cache-Control %q", rel, w.Code, w.Header().Get("Cache-Control"))
		}
	}
	// Setting off: back to no-cache.
	r2, root2 := localImagesRouter(t, NewImageCachePolicy(false))
	for _, rel := range []string{"thumbnail-gallery/5/" + testUUID + ".png", "library/5/original/" + testUUID + ".jpg"} {
		writeServedFile(t, root2, rel, "x")
		if w := getLocal(r2, http.MethodGet, "/local-images/"+rel, true, nil); w.Header().Get("Cache-Control") != noCacheCC {
			t.Errorf("%s off: Cache-Control = %q", rel, w.Header().Get("Cache-Control"))
		}
	}
}

func TestLocalImages_NonDerivativeKeepsNoCache(t *testing.T) {
	r, root := localImagesRouter(t, NewImageCachePolicy(true))
	u := testUUID
	files := []string{
		"frame-match/5/found.jpg",
		"thumbnail-gallery/1/" + u + ".txt", // right dir, wrong extension
		"thumbnail-gallery/1/x/" + u + ".jpg",
		"thumbnail-gallery/1/g.jpg",
		"library/1/original/" + u + ".png",  // backups are only .jpg
		"library/1/small/" + u + ".jpg",     // right dir, wrong extension
		"library/1/large/" + u + ".webp",    // unknown tier
		"library/1/original/" + u + ".webp", // tier the kind does not have
		"library/1/small/" + strings.ToUpper(u) + ".webp",
		"library/1/small/not-a-uuid.webp",
		"somefile.webp",
	}
	for _, f := range files {
		writeServedFile(t, root, f, "x")
		w := getLocal(r, http.MethodGet, "/local-images/"+f, true, nil)
		if w.Code != http.StatusOK && !strings.Contains(f, strings.ToUpper(u)) { // upper-case may 404 on a case-sensitive FS; asserted below either way
			t.Errorf("%s: status %d", f, w.Code)
		}
		if cc := w.Header().Get("Cache-Control"); cc != noCacheCC {
			t.Errorf("%s: Cache-Control = %q, want %q", f, cc, noCacheCC)
		}
	}
	// Traversal attempts (raw, so the client does not normalise them away).
	writeServedFile(t, root, "library/2/small/"+u+".webp", "x")
	for _, p := range []string{
		"/local-images/library/1/small/../../2/small/" + u + ".webp",
		"/local-images/library/1/small/%2e%2e/%2e%2e/2/small/" + u + ".webp",
		"/local-images/../local-images/library/2/small/" + u + ".webp",
	} {
		req := httptest.NewRequest(http.MethodGet, "/", nil)
		req.URL.Path, req.URL.RawPath, req.RequestURI = p, "", p
		req.Header.Set("X-Test-Auth", "1")
		w := httptest.NewRecorder()
		r.ServeHTTP(w, req)
		if strings.Contains(w.Header().Get("Cache-Control"), "immutable") {
			t.Errorf("%s: got %q", p, w.Header().Get("Cache-Control"))
		}
	}
}

func TestLocalImages_SettingOffRestoresNoCache(t *testing.T) {
	policy := NewImageCachePolicy(false)
	r, root := localImagesRouter(t, policy)
	rel := "collections/4/original/" + testUUID + ".webp"
	writeServedFile(t, root, rel, "x")
	url := "/local-images/" + rel
	if w := getLocal(r, http.MethodGet, url, true, nil); w.Header().Get("Cache-Control") != noCacheCC {
		t.Errorf("off: Cache-Control = %q", w.Header().Get("Cache-Control"))
	}
	policy.Set(true) // live toggle, no restart
	if w := getLocal(r, http.MethodGet, url, true, nil); w.Header().Get("Cache-Control") != immutableC {
		t.Errorf("on: Cache-Control = %q", w.Header().Get("Cache-Control"))
	}
	policy.Set(false)
	if w := getLocal(r, http.MethodGet, url, true, nil); w.Header().Get("Cache-Control") != noCacheCC {
		t.Errorf("off again: Cache-Control = %q", w.Header().Get("Cache-Control"))
	}
	// A nil policy (Deps without ImageCache) is off.
	r2, root2 := localImagesRouter(t, nil)
	writeServedFile(t, root2, rel, "x")
	if w := getLocal(r2, http.MethodGet, url, true, nil); w.Header().Get("Cache-Control") != noCacheCC {
		t.Errorf("nil policy: Cache-Control = %q", w.Header().Get("Cache-Control"))
	}
}

// The real router: GET/PATCH /api/settings round trip, default on, and the
// atomic that /local-images reads follows the PATCH without a restart.
func TestSettings_ImageCacheLong_RoundTripAndLive(t *testing.T) {
	e := newBkEnv(t)
	get := func() bool {
		w := e.send(http.MethodGet, "/api/settings", "", false)
		e.want(w, http.StatusOK)
		return bkDecode[SettingsResponse](t, w).ImageCacheLong
	}
	if !get() {
		t.Fatal("default must be on")
	}
	rel := "library/9/medium/" + testUUID + ".webp"
	writeServedFile(t, e.imagesRoot, rel, "x")
	cc := func() string {
		return e.fileReq(http.MethodGet, "/local-images/"+rel, nil).Header().Get("Cache-Control")
	}
	if cc() != immutableC {
		t.Fatalf("on: Cache-Control = %q", cc())
	}

	e.want(e.send(http.MethodPatch, "/api/settings", `{"imageCacheLong":false}`, true), http.StatusNoContent)
	if get() {
		t.Error("GET after PATCH false still on")
	}
	if cc() != noCacheCC {
		t.Errorf("off: Cache-Control = %q", cc())
	}
	if v, err := e.settings.Get(context.Background(), "image_cache_long"); err != nil || v != "false" {
		t.Errorf("stored = %q, %v", v, err)
	}

	e.want(e.send(http.MethodPatch, "/api/settings", `{"imageCacheLong":true}`, true), http.StatusNoContent)
	if !get() || cc() != immutableC {
		t.Error("turning it back on did not take effect")
	}
	// An unrelated PATCH leaves the setting alone.
	e.want(e.send(http.MethodPatch, "/api/settings", `{"libraryAutoplay":false}`, true), http.StatusNoContent)
	if !get() {
		t.Error("unrelated PATCH changed imageCacheLong")
	}
}

// Runs on every OS (no fake-ffmpeg fixture): the handlers alone, with the
// policy the PATCH is meant to update.
func TestSettings_ImageCacheLong_HandlersUpdatePolicy(t *testing.T) {
	e := newAtomicEnv(t)
	policy := NewImageCachePolicy(true)
	e.router.GET("/settings-ic", GetSettings(e.settings, e.mgr, e.ytdlp, t.TempDir()))
	e.router.PATCH("/settings-ic", UpdateSettings(e.settings, e.mgr, e.ytdlp, nil, nil, policy))
	got := func() bool {
		w := e.do(http.MethodGet, "/settings-ic", nil)
		if w.Code != http.StatusOK {
			t.Fatalf("GET status %d: %s", w.Code, w.Body)
		}
		return bkDecode[SettingsResponse](t, w).ImageCacheLong
	}
	if !got() {
		t.Fatal("default must be on")
	}
	if w := e.do(http.MethodPatch, "/settings-ic", map[string]any{"imageCacheLong": false}); w.Code != http.StatusNoContent {
		t.Fatalf("PATCH status %d: %s", w.Code, w.Body)
	}
	if got() || policy.Enabled() || e.get(models.SettingImageCacheLong) != "false" {
		t.Error("PATCH false did not reach GET, the stored value and the live policy")
	}
	if w := e.do(http.MethodPatch, "/settings-ic", map[string]any{"libraryAutoplay": false}); w.Code != http.StatusNoContent {
		t.Fatalf("PATCH status %d: %s", w.Code, w.Body)
	}
	if got() || policy.Enabled() {
		t.Error("an unrelated PATCH changed imageCacheLong")
	}
	if w := e.do(http.MethodPatch, "/settings-ic", map[string]any{"imageCacheLong": true}); w.Code != http.StatusNoContent {
		t.Fatalf("PATCH status %d: %s", w.Code, w.Body)
	}
	if !got() || !policy.Enabled() {
		t.Error("PATCH true did not take effect")
	}
}

func TestImageCacheLong_Getter(t *testing.T) {
	e := newAtomicEnv(t)
	if v, err := ImageCacheLong(context.Background(), e.settings); err != nil || !v {
		t.Fatalf("default = %v, %v; want true", v, err)
	}
	if err := e.settings.Set(context.Background(), models.SettingImageCacheLong, "false"); err != nil {
		t.Fatal(err)
	}
	if v, err := ImageCacheLong(context.Background(), e.settings); err != nil || v {
		t.Fatalf("stored false read as %v, %v", v, err)
	}
}
