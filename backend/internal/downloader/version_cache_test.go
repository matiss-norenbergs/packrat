package downloader

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

// fakeClock replaces versionNow for one test.
type fakeClock struct {
	mu sync.Mutex
	t  time.Time
}

func useFakeClock(t *testing.T) *fakeClock {
	t.Helper()
	c := &fakeClock{t: time.Date(2026, 12, 5, 12, 0, 0, 0, time.UTC)}
	old := versionNow
	versionNow = func() time.Time { c.mu.Lock(); defer c.mu.Unlock(); return c.t }
	t.Cleanup(func() { versionNow = old })
	return c
}

func (c *fakeClock) advance(d time.Duration) { c.mu.Lock(); c.t = c.t.Add(d); c.mu.Unlock() }

// versionFixture: a fake yt-dlp that appends a line to <dir>/execs on every run, waits while
// <dir>/hold exists, then prints <dir>/version (exit 1 when that file is missing).
type versionFixture struct {
	dir string
	svc *YtDlpService
}

func newVersionFixture(t *testing.T, version string) *versionFixture {
	t.Helper()
	if runtime.GOOS == "windows" {
		t.Skip("shell-script fakes need a POSIX shell")
	}
	dir := t.TempDir()
	script := fmt.Sprintf(`#!/bin/sh
D=%q
echo run >> "$D/execs"
while [ -e "$D/hold" ]; do sleep 0.02; done
cat "$D/version" 2>/dev/null || exit 1
`, dir)
	bin := filepath.Join(dir, "yt-dlp")
	if err := os.WriteFile(bin, []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	f := &versionFixture{dir: dir, svc: &YtDlpService{BinPath: bin}}
	f.setVersion(t, version)
	return f
}

func (f *versionFixture) setVersion(t *testing.T, v string) {
	t.Helper()
	p := filepath.Join(f.dir, "version")
	if v == "" {
		_ = os.Remove(p)
		return
	}
	if err := os.WriteFile(p, []byte(v+"\n"), 0o644); err != nil {
		t.Fatal(err)
	}
}

func (f *versionFixture) execs() int {
	b, _ := os.ReadFile(filepath.Join(f.dir, "execs"))
	return strings.Count(string(b), "\n")
}

func (f *versionFixture) mustCurrent(t *testing.T, want string) {
	t.Helper()
	got, err := f.svc.CurrentVersion(context.Background())
	if err != nil || got != want {
		t.Fatalf("CurrentVersion = %q, %v; want %q", got, err, want)
	}
}

func TestCurrentVersionConcurrentCallsShareOneExec(t *testing.T) {
	useFakeClock(t)
	f := newVersionFixture(t, "2026.11.23")
	hold := filepath.Join(f.dir, "hold")
	if err := os.WriteFile(hold, nil, 0o644); err != nil {
		t.Fatal(err)
	}

	const n = 20
	var wg sync.WaitGroup
	var bad atomic.Int32
	started := make(chan struct{}, n)
	for range n {
		wg.Add(1)
		go func() {
			defer wg.Done()
			started <- struct{}{}
			if v, err := f.svc.CurrentVersion(context.Background()); err != nil || v != "2026.11.23" {
				bad.Add(1)
			}
		}()
	}
	for range n {
		<-started
	}
	// Lift the hold only once every caller is waiting on a flight: any caller that did not join
	// the first one has started its own exec by then (counted in the execs file).
	deadline := time.Now().Add(10 * time.Second)
	for {
		f.svc.versions.mu.Lock()
		waits := f.svc.versions.waits
		f.svc.versions.mu.Unlock()
		if waits == n {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("only %d of %d callers reached the cache", waits, n)
		}
		time.Sleep(5 * time.Millisecond)
	}
	_ = os.Remove(hold)
	wg.Wait()

	if bad.Load() != 0 {
		t.Fatalf("%d callers got a wrong answer", bad.Load())
	}
	if got := f.execs(); got != 1 {
		t.Fatalf("yt-dlp --version ran %d times for %d concurrent callers, want 1", got, n)
	}
}

func TestCurrentVersionCachedWithinTTLAndRereadAfter(t *testing.T) {
	clock := useFakeClock(t)
	f := newVersionFixture(t, "1.0")
	f.mustCurrent(t, "1.0")
	f.setVersion(t, "1.1") // changed behind the cache's back
	clock.advance(currentVersionTTL - time.Second)
	f.mustCurrent(t, "1.0")
	if got := f.execs(); got != 1 {
		t.Fatalf("execs within TTL = %d, want 1", got)
	}
	clock.advance(2 * time.Second)
	f.mustCurrent(t, "1.1")
	f.mustCurrent(t, "1.1")
	if got := f.execs(); got != 2 {
		t.Fatalf("execs after TTL = %d, want 2", got)
	}
}

func TestCurrentVersionFailureServesLastKnown(t *testing.T) {
	clock := useFakeClock(t)
	f := newVersionFixture(t, "1.0")
	f.mustCurrent(t, "1.0")
	f.setVersion(t, "") // yt-dlp now fails
	clock.advance(currentVersionTTL + time.Second)
	f.mustCurrent(t, "1.0")
	if got := f.execs(); got != 2 {
		t.Fatalf("execs = %d, want 2 (one failed re-read)", got)
	}
	// The failure is not retried on every request: the last known value is served for a while.
	clock.advance(currentVersionRetry - time.Second)
	f.mustCurrent(t, "1.0")
	if got := f.execs(); got != 2 {
		t.Fatalf("execs inside the retry window = %d, want 2", got)
	}
	// Recovery is picked up after the retry window.
	f.setVersion(t, "1.2")
	clock.advance(2 * time.Second)
	f.mustCurrent(t, "1.2")
}

func TestCurrentVersionFailureWithoutLastKnownIsErrVersionUnknown(t *testing.T) {
	useFakeClock(t)
	f := newVersionFixture(t, "")
	_, err := f.svc.CurrentVersion(context.Background())
	if !errors.Is(err, ErrVersionUnknown) {
		t.Fatalf("err = %v, want ErrVersionUnknown", err)
	}
	// Nothing cached: the next call tries again.
	f.setVersion(t, "1.0")
	f.mustCurrent(t, "1.0")
}

// newUpdateCacheFixture: one folder shared by a counting fake yt-dlp and a fake pip running pipBody.
func newUpdateCacheFixture(t *testing.T, version, pipBody string) *versionFixture {
	t.Helper()
	f := newVersionFixture(t, version)
	pip := filepath.Join(f.dir, "pip")
	if err := os.WriteFile(pip, []byte(fmt.Sprintf("#!/bin/sh\nD=%q\n%s\n", f.dir, pipBody)), 0o755); err != nil {
		t.Fatal(err)
	}
	f.svc.PipPath = pip
	return f
}

func TestUpdateRefreshesVersionCache(t *testing.T) {
	cases := []struct {
		name, pip, want string
		wantErr         bool
	}{
		{"success", `echo 2.0 > "$D/version"`, "2.0", false},
		// pip fails after replacing yt-dlp: no repair (it still runs), the new version is cached.
		{"failure", `echo 2.0 > "$D/version"; exit 1`, "2.0", true},
		// the upgrade leaves no yt-dlp; the repair reinstalls 3.0.
		{"repair", `case "$*" in *force-reinstall*) echo 3.0 > "$D/version";; *) rm -f "$D/version"; exit 1;; esac`, "3.0", true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			useFakeClock(t)
			setUpdateTimings(t, 30*time.Second, time.Second)
			f := newUpdateCacheFixture(t, "1.0", tc.pip)
			f.mustCurrent(t, "1.0")
			_, err := f.svc.Update(context.Background())
			if (err != nil) != tc.wantErr {
				t.Fatalf("Update err = %v, wantErr %v", err, tc.wantErr)
			}
			before := f.execs()
			f.mustCurrent(t, tc.want) // well inside the TTL: only a refreshed cache can say this
			if got := f.execs(); got != before {
				t.Fatalf("the read after Update ran yt-dlp again (%d -> %d): Update should have stored its own fresh read", before, got)
			}
		})
	}
}

func TestUpdateRepairFailureForgetsLastKnown(t *testing.T) {
	useFakeClock(t)
	setUpdateTimings(t, 30*time.Second, time.Second)
	f := newUpdateCacheFixture(t, "1.0", `rm -f "$D/version"; exit 1`)
	f.mustCurrent(t, "1.0")
	if _, err := f.svc.Update(context.Background()); err == nil || !strings.Contains(err.Error(), "could not be repaired") {
		t.Fatalf("Update err = %v", err)
	}
	// yt-dlp is broken after the update: the old version must not be passed off as installed.
	if _, err := f.svc.CurrentVersion(context.Background()); !errors.Is(err, ErrVersionUnknown) {
		t.Fatalf("CurrentVersion err = %v, want ErrVersionUnknown", err)
	}
}

// pypiFake serves {"info":{"version": <version>}}; with hold set, each request blocks until
// release is closed; with fail set, it answers 500.
type pypiFake struct {
	mu      sync.Mutex
	version string
	fail    bool
	hold    chan struct{}
	hits    atomic.Int32
}

func newPyPIFake(t *testing.T, version string) *pypiFake {
	t.Helper()
	p := &pypiFake{version: version}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		p.hits.Add(1)
		p.mu.Lock()
		hold, fail, v := p.hold, p.fail, p.version
		p.mu.Unlock()
		if hold != nil {
			select {
			case <-hold:
			case <-r.Context().Done():
				return
			}
			p.mu.Lock()
			fail, v = p.fail, p.version
			p.mu.Unlock()
		}
		if fail {
			http.Error(w, "boom", http.StatusInternalServerError)
			return
		}
		fmt.Fprintf(w, `{"info":{"version":%q}}`, v)
	}))
	t.Cleanup(srv.Close)
	t.Cleanup(SetPyPIURLForTest(srv.URL))
	return p
}

func (p *pypiFake) set(version string, fail bool) {
	p.mu.Lock()
	p.version, p.fail = version, fail
	p.mu.Unlock()
}

func (p *pypiFake) holdRequests() (release func()) {
	ch := make(chan struct{})
	p.mu.Lock()
	p.hold = ch
	p.mu.Unlock()
	return func() {
		p.mu.Lock()
		p.hold = nil
		p.mu.Unlock()
		close(ch)
	}
}

// waitLatestRefresh blocks until the running PyPI refresh, if any, has finished.
func waitLatestRefresh(s *YtDlpService) {
	s.versions.mu.Lock()
	ch := s.versions.latestFlight
	s.versions.mu.Unlock()
	if ch != nil {
		<-ch
	}
}

func latestRefreshRunning(s *YtDlpService) bool {
	s.versions.mu.Lock()
	defer s.versions.mu.Unlock()
	return s.versions.latestFlight != nil
}

func setLatestWait(t *testing.T, d time.Duration) {
	t.Helper()
	old := latestVersionWait
	latestVersionWait = d
	t.Cleanup(func() { latestVersionWait = old })
}

func TestLatestVersionHangingPyPIDoesNotHoldTheCallerAndFillsTheCacheLater(t *testing.T) {
	useFakeClock(t)
	setLatestWait(t, 100*time.Millisecond)
	p := newPyPIFake(t, "2026.12.1")
	release := p.holdRequests()
	s := &YtDlpService{}

	start := time.Now()
	v, ok := s.CachedLatestVersion(context.Background())
	if elapsed := time.Since(start); elapsed > 2*time.Second {
		t.Fatalf("CachedLatestVersion took %v with a hanging PyPI, want about the %v cap", elapsed, latestVersionWait)
	}
	if ok {
		t.Fatalf("got %q before PyPI answered", v)
	}
	if !latestRefreshRunning(s) {
		t.Fatal("the lookup should go on in the background")
	}
	release()
	waitLatestRefresh(s)
	if v, ok := s.CachedLatestVersion(context.Background()); !ok || v != "2026.12.1" {
		t.Fatalf("after the background lookup: %q, %v", v, ok)
	}
	if got := p.hits.Load(); got != 1 {
		t.Fatalf("PyPI hits = %d, want 1", got)
	}
}

func TestLatestVersionStaleValueIsReturnedAtOnceWhileRefreshing(t *testing.T) {
	clock := useFakeClock(t)
	setLatestWait(t, 5*time.Second) // a blocking implementation would show up as a slow call
	p := newPyPIFake(t, "1.0")
	s := &YtDlpService{}
	if v, ok := s.CachedLatestVersion(context.Background()); !ok || v != "1.0" {
		t.Fatalf("first lookup: %q, %v", v, ok)
	}
	clock.advance(latestVersionTTL + time.Minute)
	p.set("2.0", false)
	release := p.holdRequests()

	start := time.Now()
	v, ok := s.CachedLatestVersion(context.Background())
	if elapsed := time.Since(start); elapsed > time.Second {
		t.Fatalf("stale lookup took %v", elapsed)
	}
	if !ok || v != "1.0" {
		t.Fatalf("stale lookup = %q, %v; want the cached 1.0", v, ok)
	}
	if !latestRefreshRunning(s) {
		t.Fatal("a stale value should start a background refresh")
	}
	// One refresh at a time.
	_, _ = s.CachedLatestVersion(context.Background())
	release()
	waitLatestRefresh(s)
	if v, _ := s.CachedLatestVersion(context.Background()); v != "2.0" {
		t.Fatalf("after refresh = %q, want 2.0", v)
	}
	if got := p.hits.Load(); got != 2 {
		t.Fatalf("PyPI hits = %d, want 2", got)
	}
}

func TestLatestVersionFailedRefreshKeepsLastGoodValue(t *testing.T) {
	clock := useFakeClock(t)
	p := newPyPIFake(t, "1.0")
	s := &YtDlpService{}
	if v, _ := s.CachedLatestVersion(context.Background()); v != "1.0" {
		t.Fatalf("first lookup: %q", v)
	}
	clock.advance(latestVersionTTL + time.Minute)
	p.set("", true)
	if v, ok := s.CachedLatestVersion(context.Background()); !ok || v != "1.0" {
		t.Fatalf("stale lookup = %q, %v", v, ok)
	}
	waitLatestRefresh(s)
	if v, ok := s.CachedLatestVersion(context.Background()); !ok || v != "1.0" {
		t.Fatalf("after a failed refresh = %q, %v; want the last good 1.0", v, ok)
	}
	if got := p.hits.Load(); got != 2 {
		t.Fatalf("PyPI hits = %d, want 2 (no retry inside the back-off)", got)
	}
	// After the back-off the next call refreshes again.
	p.set("2.0", false)
	clock.advance(latestVersionRetry + time.Second)
	_, _ = s.CachedLatestVersion(context.Background())
	waitLatestRefresh(s)
	if v, _ := s.CachedLatestVersion(context.Background()); v != "2.0" {
		t.Fatalf("after the back-off = %q, want 2.0", v)
	}
}
