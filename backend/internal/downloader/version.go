package downloader

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"os/exec"
	"strings"
	"sync"
	"time"
)

const versionCheckTimeout = 10 * time.Second

// Version runs `yt-dlp --version` and returns the trimmed output (e.g. "2024.08.06").
func (s *YtDlpService) Version(ctx context.Context) (string, error) {
	ctx, cancel := context.WithTimeout(ctx, versionCheckTimeout)
	defer cancel()

	cmd := exec.CommandContext(ctx, s.BinPath, "--version")
	out, err := cmd.Output()
	if err != nil {
		if exitErr, ok := err.(*exec.ExitError); ok && len(exitErr.Stderr) > 0 {
			return "", fmt.Errorf("checking yt-dlp version: %w: %s", err, strings.TrimSpace(string(exitErr.Stderr)))
		}
		return "", fmt.Errorf("checking yt-dlp version: %w", err)
	}
	return strings.TrimSpace(string(out)), nil
}

type pypiResponse struct {
	Info struct {
		Version string `json:"version"`
	} `json:"info"`
}

// LatestVersion queries PyPI's JSON API for yt-dlp's latest published release — matching how
// yt-dlp is actually installed here (pip), so "latest" means what an upgrade would actually
// fetch. Any failure (network, bad JSON) is returned as an error — callers should treat that as
// "unknown," not fatal to the whole version check.
func (s *YtDlpService) LatestVersion(ctx context.Context) (string, error) {
	ctx, cancel := context.WithTimeout(ctx, versionCheckTimeout)
	defer cancel()

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, pypiURL, nil)
	if err != nil {
		return "", fmt.Errorf("building PyPI request: %w", err)
	}

	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return "", fmt.Errorf("calling PyPI: %w", err)
	}
	defer res.Body.Close()

	if res.StatusCode >= 300 {
		return "", fmt.Errorf("PyPI returned status %d", res.StatusCode)
	}

	var parsed pypiResponse
	if err := json.NewDecoder(res.Body).Decode(&parsed); err != nil {
		return "", fmt.Errorf("parsing PyPI response: %w", err)
	}
	if parsed.Info.Version == "" {
		return "", fmt.Errorf("PyPI response had no version")
	}
	return parsed.Info.Version, nil
}

// updateTimeout bounds one pip run of the yt-dlp update (the upgrade, and separately the repair).
// Generous on purpose: killing pip between "uninstall old" and "install new" leaves no yt-dlp, so
// a slow link must not be cut off mid-install. A variable only so tests can shorten it.
const defaultUpdateTimeout = 5 * time.Minute

// defaultUpdateStopGrace is how long pip gets after SIGINT to roll back its own uninstall before
// the process tree is killed.
const defaultUpdateStopGrace = 20 * time.Second

var (
	updateTimeout   = defaultUpdateTimeout
	updateStopGrace = defaultUpdateStopGrace
)

// ErrUpdateInProgress is returned by Update when another update (or repair) is still running.
var ErrUpdateInProgress = errors.New("yt-dlp is already being updated. Try again in a moment.")

// UpdateResult is what a successful Update reports.
type UpdateResult struct {
	// Version is the yt-dlp version after the update.
	Version string
	// Warning is set when yt-dlp was updated but the follow-up curl_cffi check failed (see
	// ensureCurlCffi). It never makes the update fail: the new yt-dlp is kept.
	Warning string
}

// Update runs `pip install --upgrade --break-system-packages yt-dlp` and, on success, returns the
// new version by calling Version again (each such read also refreshes the version cache, see
// freshVersion). When CurlCffiSpec is set it then makes sure curl_cffi
// still satisfies that requirement (ensureCurlCffi), because a newer yt-dlp may move the window
// of curl_cffi versions its impersonation accepts and an old volume would otherwise keep a
// version that silently turns impersonation off. If pip rejects --break-system-packages (older pip that
// predates PEP 668 support), retries once without that flag — so this also works for a non-Docker
// pip that doesn't need or recognize it. Deliberately goes through pip (the tool that actually
// installed yt-dlp here) rather than yt-dlp's own -U/--update, which is documented as unreliable
// for pip installs — it only reliably self-replaces standalone release binaries.
//
// Safety, because pip uninstalls the old package before installing the new one:
//   - One update at a time (TryLock); a concurrent call returns ErrUpdateInProgress.
//   - The pip work runs on a context detached from ctx (context.WithoutCancel) with its own
//     timeout, so a closed tab or cancelled request never stops it.
//   - Stopping (timeout) sends SIGINT first so pip can roll back, and only kills after a grace.
//   - After a failed or timed-out update, if yt-dlp no longer runs, one bounded
//     `pip install --force-reinstall yt-dlp` is attempted, and the error says what happened.
func (s *YtDlpService) Update(ctx context.Context) (UpdateResult, error) {
	if !s.updateMu.TryLock() {
		return UpdateResult{}, ErrUpdateInProgress
	}
	defer s.updateMu.Unlock()
	// pip is about to replace yt-dlp: nothing cached before this point may be served as fresh.
	// Every outcome below ends in a fresh read (freshVersion) that refreshes or forgets the cache.
	s.invalidateVersion()

	base := context.WithoutCancel(ctx)

	upCtx, cancel := context.WithTimeout(base, updateTimeout)
	out, err := s.runPip(upCtx, "yt-dlp", "--upgrade")
	cancel()
	if err != nil {
		upErr := fmt.Errorf("updating yt-dlp: %w: %s", err, strings.TrimSpace(out))
		if _, verr := s.freshVersion(base); verr == nil {
			return UpdateResult{}, upErr
		}
		return UpdateResult{}, s.repair(base, upErr)
	}

	version, err := s.freshVersion(base)
	if err != nil {
		return UpdateResult{}, err
	}
	return UpdateResult{Version: version, Warning: s.ensureCurlCffi(base)}, nil
}

// ensureCurlCffi runs one bounded `pip install --break-system-packages "<CurlCffiSpec>"` (no
// --upgrade: pip leaves a version that already satisfies the requirement alone and otherwise
// installs the newest one in range). A failure is returned as a warning text, never as an error:
// yt-dlp itself was updated successfully and stays. "" means nothing to report (not configured,
// or curl_cffi is fine). The update lock is held by the caller.
func (s *YtDlpService) ensureCurlCffi(base context.Context) string {
	if s.CurlCffiSpec == "" {
		return ""
	}
	ctx, cancel := context.WithTimeout(base, updateTimeout)
	defer cancel()
	out, err := s.runPip(ctx, s.CurlCffiSpec)
	if err == nil {
		return ""
	}
	tail := strings.TrimSpace(out)
	if len(tail) > 300 {
		tail = "..." + tail[len(tail)-300:]
	}
	warning := fmt.Sprintf("yt-dlp was updated, but curl_cffi could not be brought to %q (browser impersonation may be unavailable): %v", s.CurlCffiSpec, err)
	if tail != "" {
		warning += ": " + tail
	}
	log.Printf("ytdlp update: %s", warning)
	return warning
}

// repair reinstalls yt-dlp after a failed update left it unusable, and returns upErr annotated
// with the outcome. The update lock is held by the caller.
func (s *YtDlpService) repair(base context.Context, upErr error) error {
	rCtx, cancel := context.WithTimeout(base, updateTimeout)
	defer cancel()
	out, err := s.runPip(rCtx, "yt-dlp", "--force-reinstall")
	if err == nil {
		_, err = s.freshVersion(base)
	}
	if err != nil {
		return fmt.Errorf("%w; the update failed and yt-dlp could not be repaired: %v %s", upErr, err, strings.TrimSpace(out))
	}
	return fmt.Errorf("%w; the update failed and yt-dlp was reinstalled", upErr)
}

// runPip runs `pip install [flags...] [--break-system-packages] <requirement>`, retrying once
// without the break flag when pip does not know it.
func (s *YtDlpService) runPip(ctx context.Context, requirement string, flags ...string) (string, error) {
	out, err := s.runPipOnce(ctx, requirement, flags, true)
	if err != nil && strings.Contains(strings.ToLower(out), "no such option") {
		out, err = s.runPipOnce(ctx, requirement, flags, false)
	}
	return out, err
}

func (s *YtDlpService) runPipOnce(ctx context.Context, requirement string, flags []string, breakSystemPackages bool) (string, error) {
	args := append([]string{"install"}, flags...)
	if breakSystemPackages {
		args = append(args, "--break-system-packages")
	}
	args = append(args, requirement)

	cmd, done := newGracefulStopCmd(ctx, updateStopGrace, s.PipPath, args...)
	defer done()
	out, err := cmd.CombinedOutput()
	return string(out), err
}

// newGracefulStopCmd is newTreeKillCmd's gentler sibling for commands that must not be
// SIGKILLed first (pip mid-install): on cancel/timeout it sends SIGINT to the process group
// (a plain kill on Windows, which has no child SIGINT), then kills the tree if it is still
// alive after grace. The returned func must be called once the command has finished; it
// disarms the pending kill.
func newGracefulStopCmd(ctx context.Context, grace time.Duration, name string, args ...string) (*exec.Cmd, func()) {
	cmd := exec.CommandContext(ctx, name, args...)
	configureProcessGroup(cmd)
	var (
		mu    sync.Mutex
		timer *time.Timer
		over  bool
	)
	cmd.Cancel = func() error {
		err := interruptProcessTree(cmd)
		mu.Lock()
		defer mu.Unlock()
		if !over {
			timer = time.AfterFunc(grace, func() { _ = killProcessTree(cmd) })
		}
		return err
	}
	// Backstop only: the timer above kills the tree first; this closes pipes held by strays.
	cmd.WaitDelay = grace + processTreeKillGrace
	return cmd, func() {
		mu.Lock()
		defer mu.Unlock()
		over = true
		if timer != nil {
			timer.Stop()
		}
	}
}

// VersionsEqual compares a yt-dlp --version string (zero-padded date, e.g.
// "2026.07.04") against a PyPI version string (PEP 440-normalized, leading
// zeros stripped per segment, e.g. "2026.7.4") — confirmed live that these
// two sources format the same release differently, so a naive string
// comparison would report a false "update available" for users already on
// the latest version.
func VersionsEqual(a, b string) bool {
	return normalizeVersion(a) == normalizeVersion(b)
}

func normalizeVersion(v string) string {
	parts := strings.Split(v, ".")
	for i, p := range parts {
		trimmed := strings.TrimLeft(p, "0")
		if trimmed == "" {
			trimmed = "0"
		}
		parts[i] = trimmed
	}
	return strings.Join(parts, ".")
}

// FFmpegVersion runs `ffmpeg -version` and returns the version token of the first line (e.g.
// "6.1.1"), or "" with an error when the binary cannot be run.
func FFmpegVersion(ctx context.Context, ffmpegPath string) (string, error) {
	ctx, cancel := context.WithTimeout(ctx, versionCheckTimeout)
	defer cancel()
	out, err := exec.CommandContext(ctx, ffmpegPath, "-version").Output()
	if err != nil {
		return "", fmt.Errorf("checking ffmpeg version: %w", err)
	}
	first, _, _ := strings.Cut(string(out), "\n")
	fields := strings.Fields(first)
	if len(fields) >= 3 && fields[0] == "ffmpeg" && fields[1] == "version" {
		return fields[2], nil
	}
	return strings.TrimSpace(first), nil
}
