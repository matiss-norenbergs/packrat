package queue

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"
	"time"

	"packrat/backend/internal/downloader"
	"packrat/backend/internal/models"
)

// A redownload writes "redownload-<id>-<uid>.*" into the shared scratch
// directory; a new uid every run means no later run resumes those files.

// scratchDecoys are files in the scratch directory that no redownload cleanup
// may touch: a trim preview, thumbnail scratch, near-miss names and another
// run's scratch file (another redownload of another item, still running).
var scratchDecoys = []string{
	"Clip.trim-preview-5-abc123.mp4",
	"redownload-5-abc.trim-preview-5-xyz.mp4", // a preview of an item whose file name looks like a stem
	".packrat-thumb-123.jpg",
	"redownload-abc-xyz.mp4.part", // non-digit id
	"redownload-5-ABC.mp4.part",   // not lower-case base36
	"redownload-5-abc.txt",
	"redownload-5-abc.nfo",
	"redownload-5-abc.mp4.partial",
	"redownload-5-abc.mp4.part-FragX",
	"redownload-5-abc.mp4.part.bak",
	"xredownload-5-abc.mp4.part",
	"redownload-5.mp4.part",
	"redownload--abc.mp4.part",
}

func writeScratchDecoys(t *testing.T, dir string) {
	t.Helper()
	for _, n := range scratchDecoys {
		writeFile(t, filepath.Join(dir, n), "keep")
	}
}

func assertScratchDecoysKept(t *testing.T, dir string) {
	t.Helper()
	for _, n := range scratchDecoys {
		if !exists(filepath.Join(dir, n)) {
			t.Errorf("%s was removed", n)
		}
	}
}

// scratchNames lists the redownload-* entries of dir, sorted.
func scratchNames(t *testing.T, dir string) []string {
	t.Helper()
	entries, err := os.ReadDir(dir)
	if err != nil && !os.IsNotExist(err) {
		t.Fatal(err)
	}
	var out []string
	for _, e := range entries {
		if strings.HasPrefix(e.Name(), "redownload-") && !slices.Contains(scratchDecoys, e.Name()) {
			out = append(out, e.Name())
		}
	}
	return out
}

// redownloadRun starts a redownload of a fresh item whose fake yt-dlp writes
// scratch partials and hangs (or fails with "fail"). It also plants the decoys
// and another running redownload's partial file (a different stem).
func redownloadRun(t *testing.T, e *ghostEnv, flags ...string) (id int64, scratch, other, ownStem string, done chan struct{}) {
	t.Helper()
	e.flag("partial", true)
	e.flag("scratch", true)
	for _, f := range flags {
		e.flag(f, true)
	}
	item, err := e.library.Create(context.Background(), &models.LibraryItem{Title: "Item", Filename: "Item.mp4", Path: "Item.mp4", Status: "completed"})
	if err != nil {
		t.Fatal(err)
	}
	writeFile(t, e.abs("Item.mp4"), "old")
	scratch = downloader.TrimTmpDir(e.mediaRoot)
	if err := os.MkdirAll(scratch, 0o755); err != nil {
		t.Fatal(err)
	}
	writeScratchDecoys(t, scratch)
	other = filepath.Join(scratch, "redownload-999-zzz.mp4.part")
	writeFile(t, other, "another run")
	id = e.newDownload(models.Download{TargetLibraryItemID: &item})
	done = make(chan struct{})
	go func() { e.mgr.runOne(context.Background(), id); close(done) }()
	// Wait on the fake's marker, not on the partials: a failing run removes
	// them at once, possibly before a poll would see them.
	dests := e.waitPartialsWritten()
	if len(dests) != 1 || filepath.Dir(filepath.FromSlash(dests[0])) != scratch || !strings.HasPrefix(filepath.Base(dests[0]), fmt.Sprintf("redownload-%d-", item)) {
		t.Fatalf("fake reported partials for %v, want one redownload-%d-* file in %s", dests, item, scratch)
	}
	ownStem = strings.TrimSuffix(filepath.Base(dests[0]), ".mp4")
	return id, scratch, other, ownStem, done
}

// ownScratchFiles is the fake's four files for stem (see fakeYtDlp "scratch").
func ownScratchFiles(scratch, stem string) []string {
	var out []string
	for _, suffix := range []string{".mp4.part", ".mp4.ytdl", ".mp4.part-Frag1", ".webp"} {
		out = append(out, filepath.Join(scratch, stem+suffix))
	}
	return out
}

func assertOnlyOtherRunLeft(t *testing.T, scratch, other, ownStem string) {
	t.Helper()
	for _, p := range ownScratchFiles(scratch, ownStem) {
		if exists(p) {
			t.Errorf("%s survived", filepath.Base(p))
		}
	}
	if got := scratchNames(t, scratch); !slices.Equal(got, []string{filepath.Base(other)}) {
		t.Errorf("scratch dir redownload files = %v, want only %s", got, filepath.Base(other))
	}
	assertScratchDecoysKept(t, scratch)
}

func TestRedownloadCancelLeavesNoScratchFiles(t *testing.T) {
	e := newGhostEnv(t)
	id, scratch, other, ownStem, done := redownloadRun(t, e)
	// The fake hangs after writing them, so the partials are there until the cancel.
	for _, p := range ownScratchFiles(scratch, ownStem) {
		if !exists(p) {
			t.Fatalf("setup: the fake did not write %s", filepath.Base(p))
		}
	}
	waitFor(t, "downloading", func() bool { return e.download(id).Status == models.StatusDownloading })
	if err := e.mgr.Cancel(context.Background(), id); err != nil {
		t.Fatal(err)
	}
	<-done
	if s := e.download(id).Status; s != models.StatusCancelled {
		t.Fatalf("status = %s", s)
	}
	assertOnlyOtherRunLeft(t, scratch, other, ownStem)
	if got := readFile(t, e.abs("Item.mp4")); got != "old" {
		t.Fatalf("the item's own file changed: %q", got)
	}
}

// The failure variants cannot watch the partials appear (the run removes them
// right after the fake exits); redownloadRun's marker proves they were written.
func TestRedownloadFailureLeavesNoScratchFiles(t *testing.T) {
	e := newGhostEnv(t)
	id, scratch, other, ownStem, done := redownloadRun(t, e, "fail")
	<-done
	if s := e.download(id).Status; s != models.StatusFailed {
		t.Fatalf("status = %s", s)
	}
	assertOnlyOtherRunLeft(t, scratch, other, ownStem)
}

// Even with no destination reported (yt-dlp failed before its first progress
// line), the run's own stem is known, so its files still go.
func TestRedownloadFailureWithoutReportedDestinationLeavesNoScratchFiles(t *testing.T) {
	e := newGhostEnv(t)
	id, scratch, other, ownStem, done := redownloadRun(t, e, "fail", "nodest")
	<-done
	if s := e.download(id).Status; s != models.StatusFailed {
		t.Fatalf("status = %s", s)
	}
	assertOnlyOtherRunLeft(t, scratch, other, ownStem)
}

// scratchSet writes a stem's typical leftovers into dir and returns their paths.
func scratchSet(t *testing.T, dir, stem string) []string {
	t.Helper()
	var out []string
	for _, suffix := range []string{".mp4.part", ".mp4.ytdl", ".f137.mp4.part-Frag3", ".f140.m4a.part-Frag12.part", ".webp", ".jpg", ".temp.mp4", ".mkv"} {
		p := filepath.Join(dir, stem+suffix)
		writeFile(t, p, "partial")
		out = append(out, p)
	}
	return out
}

func TestRedownloadTimeoutLeavesNoScratchFiles(t *testing.T) {
	e := newGhostEnv(t)
	scratch := downloader.TrimTmpDir(e.mediaRoot)
	own := scratchSet(t, scratch, "redownload-7-abc")
	other := scratchSet(t, scratch, "redownload-8-abc")
	writeScratchDecoys(t, scratch)
	id := e.newDownload(models.Download{})
	runCtx, cancel := context.WithDeadline(context.Background(), time.Now().Add(-time.Second))
	defer cancel()
	if !errors.Is(runCtx.Err(), context.DeadlineExceeded) {
		t.Fatalf("setup: runCtx.Err() = %v", runCtx.Err())
	}
	e.mgr.finishErrorKeepingPartials(context.Background(), runCtx, id, "u", "boom", "", "", partialFiles{dir: scratch, scratchStem: "redownload-7-abc"})
	if e.download(id).Status != models.StatusFailed {
		t.Fatalf("status = %s", e.download(id).Status)
	}
	for _, p := range own {
		if exists(p) {
			t.Errorf("%s survived a timed-out redownload", filepath.Base(p))
		}
	}
	for _, p := range other {
		if !exists(p) {
			t.Errorf("%s (another run) was removed", filepath.Base(p))
		}
	}
	assertScratchDecoysKept(t, scratch)
}

// A stop mid-redownload keeps the scratch files (like any partial on
// shutdown); the sweep at the next start removes them.
func TestShutdownMidRedownloadKeepsScratchUntilStartupSweep(t *testing.T) {
	e := newGhostEnv(t)
	scratch := downloader.TrimTmpDir(e.mediaRoot)
	own := scratchSet(t, scratch, "redownload-7-abc")
	id := e.newDownload(models.Download{})
	ctx, cancel := context.WithCancel(context.Background())
	cancel() // parent and run context both done: the server is stopping
	e.mgr.finishErrorKeepingPartials(ctx, ctx, id, "u", "boom", "", "", partialFiles{dir: scratch, scratchStem: "redownload-7-abc"})
	for _, p := range own {
		if !exists(p) {
			t.Fatalf("%s removed on shutdown", filepath.Base(p))
		}
	}
	n, bytes := SweepOrphanedRedownloadScratch(e.mediaRoot)
	if n != len(own) || bytes != int64(len(own)*len("partial")) {
		t.Fatalf("sweep = %d files / %d bytes, want %d / %d", n, bytes, len(own), len(own)*len("partial"))
	}
	for _, p := range own {
		if exists(p) {
			t.Errorf("%s survived the startup sweep", filepath.Base(p))
		}
	}
}

func TestNormalDownloadFailureStillKeepsPartsWithDestinationLine(t *testing.T) {
	e := newGhostEnv(t)
	id, dir, done := partialRun(t, e, "fail", "destline")
	<-done
	if e.download(id).Status != models.StatusFailed {
		t.Fatalf("status = %s", e.download(id).Status)
	}
	for _, name := range []string{"Clip.f137.mp4.part", "Clip.f137.mp4.ytdl"} {
		if !exists(filepath.Join(dir, name)) {
			t.Errorf("%s removed by a failed normal download", name)
		}
	}
}

func TestSweepRemovesOnlyExactRedownloadScratchFiles(t *testing.T) {
	mediaRoot := t.TempDir()
	scratch := downloader.TrimTmpDir(mediaRoot)
	removed := append(scratchSet(t, scratch, "redownload-12-k3j9x1"), scratchSet(t, scratch, "redownload-3-0")...)
	writeScratchDecoys(t, scratch)
	// Same names in a subdirectory and in a collection folder: not the scratch dir itself.
	sub := filepath.Join(scratch, "sub")
	col := filepath.Join(mediaRoot, "Collection")
	writeFile(t, filepath.Join(sub, "redownload-12-k3j9x1.mp4.part"), "x")
	writeFile(t, filepath.Join(col, "redownload-12-k3j9x1.mp4.part"), "x")
	// A directory with a matching name.
	if err := os.Mkdir(filepath.Join(scratch, "redownload-13-abc.mp4.part"), 0o755); err != nil {
		t.Fatal(err)
	}
	// A matching symlink to a file outside: neither the link nor its target goes.
	target := filepath.Join(t.TempDir(), "precious.mp4")
	writeFile(t, target, "precious")
	link := filepath.Join(scratch, "redownload-14-abc.mp4.part")
	symlinked := os.Symlink(target, link) == nil

	n, bytes := SweepOrphanedRedownloadScratch(mediaRoot)
	if n != len(removed) || bytes != int64(len(removed)*len("partial")) {
		t.Errorf("sweep = %d files / %d bytes, want %d / %d", n, bytes, len(removed), len(removed)*len("partial"))
	}
	for _, p := range removed {
		if exists(p) {
			t.Errorf("%s should have been removed", filepath.Base(p))
		}
	}
	assertScratchDecoysKept(t, scratch)
	for _, p := range []string{filepath.Join(sub, "redownload-12-k3j9x1.mp4.part"), filepath.Join(col, "redownload-12-k3j9x1.mp4.part"), filepath.Join(scratch, "redownload-13-abc.mp4.part"), target} {
		if !exists(p) {
			t.Errorf("%s should have been kept", p)
		}
	}
	if symlinked {
		if _, err := os.Lstat(link); err != nil {
			t.Errorf("the symlink was removed: %v", err)
		}
	}
	// Nothing left to do: a second sweep removes nothing.
	if n, _ := SweepOrphanedRedownloadScratch(mediaRoot); n != 0 {
		t.Errorf("second sweep removed %d", n)
	}
}

func TestSweepSurvivesMissingDirectoryAndReadOnlyEntries(t *testing.T) {
	if n, b := SweepOrphanedRedownloadScratch(filepath.Join(t.TempDir(), "nope")); n != 0 || b != 0 {
		t.Fatalf("missing dir: %d / %d", n, b)
	}
	mediaRoot := t.TempDir()
	scratch := downloader.TrimTmpDir(mediaRoot)
	// A read-only file in a writable directory is still removable.
	ro := filepath.Join(scratch, "redownload-1-a.mp4.part")
	writeFile(t, ro, "x")
	if err := os.Chmod(ro, 0o444); err != nil {
		t.Fatal(err)
	}
	if n, _ := SweepOrphanedRedownloadScratch(mediaRoot); n != 1 || exists(ro) {
		t.Fatalf("read-only file: removed %d, still there %v", n, exists(ro))
	}
	// A read-only directory: removal fails; the sweep logs, removes nothing and returns.
	if runtime.GOOS == "windows" || os.Geteuid() == 0 {
		t.Skip("directory permissions do not stop removal here")
	}
	writeFile(t, ro, "x")
	if err := os.Chmod(scratch, 0o555); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { os.Chmod(scratch, 0o755) })
	if n, _ := SweepOrphanedRedownloadScratch(mediaRoot); n != 0 || !exists(ro) {
		t.Fatalf("read-only dir: removed %d, still there %v", n, exists(ro))
	}
}

func TestRedownloadScratchStem(t *testing.T) {
	for name, want := range map[string]string{
		"redownload-12-k3j9x1.mp4":                  "redownload-12-k3j9x1",
		"redownload-12-k3j9x1.mp4.part":             "redownload-12-k3j9x1",
		"redownload-12-k3j9x1.f137.mp4.part-Frag3":  "redownload-12-k3j9x1",
		"redownload-12-k3j9x1.mp3.ytdl":             "redownload-12-k3j9x1",
		"redownload-12-k3j9x1.webp":                 "redownload-12-k3j9x1",
		"redownload-12-k3j9x1.temp.mkv":             "redownload-12-k3j9x1",
		"redownload-12-k3j9x1.trim-preview-1-x.mp4": "",
		"redownload-12-k3j9x1.exe":                  "",
		"redownload-12-k3j9x1":                      "",
		"redownload-12-k3j9x1.mp4.part.mp4":         "",
	} {
		got, ok := redownloadScratchStem(name)
		if got != want || ok != (want != "") {
			t.Errorf("redownloadScratchStem(%q) = %q, %v; want %q", name, got, ok, want)
		}
	}
}
