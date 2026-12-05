package downloader

import (
	"context"
	"errors"
	"fmt"
	"log"
	"sync"
	"time"
)

// The yt-dlp version cache behind GET /api/ytdlp/version (see docs/architecture.md, "yt-dlp
// version cache"). Every page's sidebar asks for the version, and `yt-dlp --version` is a Python
// start-up that takes seconds on a slow (bind-mounted) volume, so it is read at most once per TTL
// and shared by concurrent callers. The PyPI "latest" lookup is cached far longer and never holds
// a request for more than latestVersionWait.
//
// Package variables only so tests can shorten them or point PyPI at an httptest server; nothing
// here is a user setting.
var (
	// currentVersionTTL: the installed yt-dlp only changes through Update (which refreshes the
	// cache itself) or an image upgrade (a restart, which empties it). The TTL only bounds how
	// long a change made behind Packrat's back (a manual pip run in the container) stays unseen,
	// and keeps the cost at one exec per 10 minutes however many pages are open.
	currentVersionTTL = 10 * time.Minute
	// currentVersionRetry: after a failed read with a last known value, that value is served for
	// this long before the next exec is tried, so a struggling volume is not hit by every request.
	currentVersionRetry = time.Minute
	// latestVersionTTL: yt-dlp publishes a few releases a month; 6 hours is fresh enough for an
	// "update available" hint and keeps PyPI calls to four a day.
	latestVersionTTL = 6 * time.Hour
	// latestVersionRetry: after a failed PyPI refresh, the next one waits this long (the last good
	// value, if any, keeps being served meanwhile).
	latestVersionRetry = 5 * time.Minute
	// latestVersionWait caps how long a request with nothing cached waits for PyPI.
	latestVersionWait = 2 * time.Second
	pypiURL           = "https://pypi.org/pypi/yt-dlp/json"
	versionNow        = time.Now
)

// ErrVersionUnknown is returned by CurrentVersion when `yt-dlp --version` failed and no earlier
// value is known.
var ErrVersionUnknown = errors.New("the yt-dlp version could not be read")

// SetPyPIURLForTest points the latest-version lookup at url (an httptest server) and returns a
// func that restores the real one. For tests outside this package only.
func SetPyPIURLForTest(url string) (restore func()) {
	old := pypiURL
	pypiURL = url
	return func() { pypiURL = old }
}

type versionFlight struct {
	gen  uint64
	done chan struct{}
	val  string
	err  error
}

// versionCache is embedded (zero value ready) in YtDlpService.
type versionCache struct {
	mu sync.Mutex
	// gen is bumped by every invalidate/store/forget: a read that started under an older
	// generation never stores its result, and new callers never join its flight.
	gen         uint64
	current     string    // last known good `yt-dlp --version`
	validUntil  time.Time // serve current without an exec until then (zero: read again)
	staleLogged bool
	flight      *versionFlight

	latest        string
	latestUntil   time.Time
	latestRetryAt time.Time
	latestFlight  chan struct{} // non-nil while a PyPI refresh runs; closed when it ends
	execs         int           // `--version` runs started by the cache (tests)
	waits         int           // callers that waited on a flight (tests)
}

// CurrentVersion is Version through the cache: a fresh cached value is returned at once;
// otherwise one `yt-dlp --version` runs (concurrent callers share it, detached from any single
// request). When that read fails, the last known value is served (and logged once); with none,
// the error wraps ErrVersionUnknown.
func (s *YtDlpService) CurrentVersion(ctx context.Context) (string, error) {
	c := &s.versions
	c.mu.Lock()
	if c.current != "" && versionNow().Before(c.validUntil) {
		v := c.current
		c.mu.Unlock()
		return v, nil
	}
	f := c.flight
	if f == nil || f.gen != c.gen {
		f = &versionFlight{gen: c.gen, done: make(chan struct{})}
		c.flight = f
		c.execs++
		go s.runVersionFlight(f)
	}
	c.waits++
	c.mu.Unlock()

	select {
	case <-f.done:
	case <-ctx.Done():
		return "", fmt.Errorf("%w: %v", ErrVersionUnknown, ctx.Err())
	}
	if f.err == nil {
		return f.val, nil
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.current != "" {
		return c.current, nil
	}
	return "", fmt.Errorf("%w: %v", ErrVersionUnknown, f.err)
}

func (s *YtDlpService) runVersionFlight(f *versionFlight) {
	v, err := s.Version(context.Background()) // bounded by versionCheckTimeout
	c := &s.versions
	c.mu.Lock()
	defer c.mu.Unlock()
	if f.gen == c.gen {
		switch {
		case err == nil:
			c.current, c.validUntil, c.staleLogged = v, versionNow().Add(currentVersionTTL), false
		case c.current != "":
			c.validUntil = versionNow().Add(currentVersionRetry)
			if !c.staleLogged {
				c.staleLogged = true
				log.Printf("yt-dlp version: reading it failed, serving the last known %q: %v", c.current, err)
			}
		}
	}
	if c.flight == f {
		c.flight = nil
	}
	f.val, f.err = v, err
	close(f.done)
}

// freshVersion runs `yt-dlp --version` bypassing the cache (Update compares before/after) and
// records the outcome: a success becomes the cached value; a failure forgets the last known one,
// because after an update a yt-dlp that does not run is broken, not slow.
func (s *YtDlpService) freshVersion(ctx context.Context) (string, error) {
	v, err := s.Version(ctx)
	c := &s.versions
	c.mu.Lock()
	defer c.mu.Unlock()
	c.gen++
	if err != nil {
		c.current, c.validUntil = "", time.Time{}
	} else {
		c.current, c.validUntil, c.staleLogged = v, versionNow().Add(currentVersionTTL), false
	}
	return v, err
}

// invalidateVersion makes the next CurrentVersion read yt-dlp again (the last known value is
// kept for the serve-stale fallback).
func (s *YtDlpService) invalidateVersion() {
	c := &s.versions
	c.mu.Lock()
	defer c.mu.Unlock()
	c.gen++
	c.validUntil = time.Time{}
}

// CachedLatestVersion returns the latest yt-dlp release on PyPI, ok=false when unknown. A cached
// value is returned at once, even a stale one (a background refresh then runs, one at a time).
// With nothing cached it waits for the lookup at most latestVersionWait; the lookup goes on in the
// background so a later call has it. A failed refresh keeps the last good value.
func (s *YtDlpService) CachedLatestVersion(ctx context.Context) (string, bool) {
	c := &s.versions
	c.mu.Lock()
	now := versionNow()
	if c.latest != "" && now.Before(c.latestUntil) {
		v := c.latest
		c.mu.Unlock()
		return v, true
	}
	done := s.startLatestRefreshLocked(now)
	if c.latest != "" || done == nil {
		v := c.latest
		c.mu.Unlock()
		return v, v != ""
	}
	c.mu.Unlock()

	timer := time.NewTimer(latestVersionWait)
	defer timer.Stop()
	select {
	case <-done:
	case <-timer.C:
	case <-ctx.Done():
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.latest, c.latest != ""
}

// WarmVersionCache starts reading the current and latest versions in the background (startup), so
// the first sidebar load is served from the cache. It never blocks and its failures only log.
func (s *YtDlpService) WarmVersionCache() {
	go func() { _, _ = s.CurrentVersion(context.Background()) }()
	s.versions.mu.Lock()
	s.startLatestRefreshLocked(versionNow())
	s.versions.mu.Unlock()
}

// startLatestRefreshLocked starts a PyPI refresh unless one runs already (its channel is
// returned) or the last one failed less than latestVersionRetry ago (nil). c.mu is held.
func (s *YtDlpService) startLatestRefreshLocked(now time.Time) chan struct{} {
	c := &s.versions
	if c.latestFlight != nil {
		return c.latestFlight
	}
	if now.Before(c.latestRetryAt) {
		return nil
	}
	ch := make(chan struct{})
	c.latestFlight = ch
	go func() {
		v, err := s.LatestVersion(context.Background()) // bounded by versionCheckTimeout
		c.mu.Lock()
		defer c.mu.Unlock()
		if err == nil {
			c.latest, c.latestUntil, c.latestRetryAt = v, versionNow().Add(latestVersionTTL), time.Time{}
		} else {
			c.latestRetryAt = versionNow().Add(latestVersionRetry)
			log.Printf("yt-dlp version: PyPI lookup failed (keeping %q): %v", c.latest, err)
		}
		c.latestFlight = nil
		close(ch)
	}()
	return ch
}
