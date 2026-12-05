package api

import (
	"context"
	"errors"
	"log"
	"net/http"

	"github.com/gin-gonic/gin"

	"packrat/backend/internal/downloader"
	"packrat/backend/internal/sysevents"
)

type YtDlpVersionResponse struct {
	CurrentVersion  string  `json:"currentVersion"`
	LatestVersion   *string `json:"latestVersion"` // nil if the PyPI lookup failed
	UpdateAvailable bool    `json:"updateAvailable"`
}

// ytdlpVersionUnknownMessage is the 503 answer while the installed version cannot be read.
const ytdlpVersionUnknownMessage = "The yt-dlp version could not be read right now. Try again in a moment."

// GetYtDlpVersion reports the installed yt-dlp version and, best-effort, the latest version
// published on PyPI, both from YtDlpService's version cache (see docs/architecture.md): the
// installed version is read at most once per TTL and shared by concurrent requests, and the PyPI
// lookup never holds the response for more than a couple of seconds. A missing latest version
// never fails the request — it just leaves LatestVersion nil and UpdateAvailable false, since
// "can't check for updates right now" isn't the same failure as "yt-dlp itself is broken."
// When the installed version cannot be read and none is known, the answer is a retryable 503.
func GetYtDlpVersion(ytdlp *downloader.YtDlpService) gin.HandlerFunc {
	return func(c *gin.Context) {
		ctx := c.Request.Context()

		current, err := ytdlp.CurrentVersion(ctx)
		if err != nil {
			log.Printf("api: %s %s: %v", c.Request.Method, c.Request.URL.Path, err)
			c.Header("Retry-After", "10")
			c.JSON(http.StatusServiceUnavailable, gin.H{"error": ytdlpVersionUnknownMessage})
			return
		}

		resp := YtDlpVersionResponse{CurrentVersion: current}
		if latest, ok := ytdlp.CachedLatestVersion(ctx); ok {
			resp.LatestVersion = &latest
			resp.UpdateAvailable = !downloader.VersionsEqual(current, latest)
		}

		c.JSON(http.StatusOK, resp)
	}
}

// UpdateYtDlp upgrades yt-dlp via pip and reports the resulting version (plus a "warning" when the
// follow-up curl_cffi check failed: the update itself still succeeded, so it is a 200). Unlike the debounced,
// log-only Jellyfin auto-refresh, this is always a direct user action (a button click), so
// failures are surfaced straight back to the caller rather than just logged.
//
// The update itself is single-flight (a second request gets 409) and runs detached from the
// request: closing the tab never interrupts pip, and the result is still recorded in the system
// log, so the user simply sees the new version when they come back.
func UpdateYtDlp(ytdlp *downloader.YtDlpService) gin.HandlerFunc {
	return func(c *gin.Context) {
		// Detached for the same reason as the update: a cancelled request must not drop the event.
		ctx := context.WithoutCancel(c.Request.Context())
		before, _ := ytdlp.CurrentVersion(ctx)
		res, err := ytdlp.Update(ctx)
		if errors.Is(err, downloader.ErrUpdateInProgress) {
			c.JSON(http.StatusConflict, gin.H{"error": err.Error()})
			return
		}
		if err != nil {
			eventsOf(c).Record(ctx, sysevents.LevelError, sysevents.CategoryYtdlp, "yt-dlp update failed",
				map[string]any{"versionBefore": before, "error": maskedError(err)})
			c.JSON(http.StatusBadGateway, gin.H{"error": err.Error()})
			return
		}
		if res.Warning != "" {
			eventsOf(c).Record(ctx, sysevents.LevelWarning, sysevents.CategoryYtdlp, "yt-dlp updated, but curl_cffi could not be updated",
				map[string]any{"versionBefore": before, "versionAfter": res.Version, "warning": downloader.RedactText(res.Warning)})
			c.JSON(http.StatusOK, gin.H{"version": res.Version, "warning": res.Warning})
			return
		}
		eventsOf(c).Record(ctx, sysevents.LevelInfo, sysevents.CategoryYtdlp, "yt-dlp updated",
			map[string]any{"versionBefore": before, "versionAfter": res.Version})
		c.JSON(http.StatusOK, gin.H{"version": res.Version})
	}
}
