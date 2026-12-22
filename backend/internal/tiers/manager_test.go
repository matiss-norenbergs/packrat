package tiers

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"testing"
	"time"

	"packrat/backend/internal/bgtasks"
	"packrat/backend/internal/db"
	"packrat/backend/internal/itemlock"
	"packrat/backend/internal/models"
	"packrat/backend/internal/repository"
)

type noLimit struct{}

func (noLimit) AcquireTranscode(context.Context) (func(), error) { return func() {}, nil }

type env struct {
	mgr                   *Manager
	repo                  *repository.LibraryRepo
	tasks                 *bgtasks.Tracker
	mediaRoot, imagesRoot string
}

func newEnv(t *testing.T, ffmpeg, ffprobe string) *env {
	t.Helper()
	conn, err := db.Open(filepath.Join(t.TempDir(), "packrat.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	if err := db.Migrate(conn, filepath.Join("..", "..", "..", "database", "migrations")); err != nil {
		t.Fatal(err)
	}
	e := &env{repo: repository.NewLibraryRepo(conn), tasks: &bgtasks.Tracker{}, mediaRoot: t.TempDir(), imagesRoot: t.TempDir()}
	e.mgr = NewManager(e.mediaRoot, e.imagesRoot, ffmpeg, ffprobe, e.repo, itemlock.New(), noLimit{}, nil)
	ctx, cancel := context.WithCancel(context.Background())
	e.mgr.SetShutdown(ctx, e.tasks)
	t.Cleanup(func() { cancel(); e.tasks.Wait(10 * time.Second) })
	return e
}

func (e *env) item(t *testing.T, name string) int64 {
	t.Helper()
	id, err := e.repo.Create(context.Background(), &models.LibraryItem{Title: name, Filename: name, Path: name, Status: "completed"})
	if err != nil {
		t.Fatal(err)
	}
	return id
}

// files lists what is in an item's tier folder.
func (e *env) files(id int64) []string {
	entries, _ := os.ReadDir(Dir(e.imagesRoot, id))
	out := []string{}
	for _, entry := range entries {
		out = append(out, entry.Name())
	}
	return out
}

func until(t *testing.T, what string, done func() bool) {
	t.Helper()
	deadline := time.NewTimer(20 * time.Second)
	defer deadline.Stop()
	tick := time.NewTicker(10 * time.Millisecond)
	defer tick.Stop()
	for !done() {
		select {
		case <-tick.C:
		case <-deadline.C:
			t.Fatal("timed out waiting for " + what)
		}
	}
}

// fakeEnv encodes "forever": ffmpeg writes its output file and then sleeps.
func fakeEnv(t *testing.T) *env {
	t.Helper()
	if runtime.GOOS == "windows" {
		t.Skip("uses shell scripts as fake ffmpeg and ffprobe")
	}
	bin := t.TempDir()
	script := func(name, body string) string {
		p := filepath.Join(bin, name)
		if err := os.WriteFile(p, []byte("#!/bin/sh\n"+body+"\n"), 0o755); err != nil {
			t.Fatal(err)
		}
		return p
	}
	ffprobe := script("ffprobe", `echo '{"streams":[{"index":0,"codec_type":"video","width":1920,"height":1080}],"format":{"duration":"60"}}'`)
	ffmpeg := script("ffmpeg", `for last; do :; done; echo partial > "$last"; sleep 60`)
	return newEnv(t, ffmpeg, ffprobe)
}

func startEncode(t *testing.T, e *env) int64 {
	t.Helper()
	if err := os.WriteFile(filepath.Join(e.mediaRoot, "a.mp4"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	id := e.item(t, "a.mp4")
	e.mgr.Enqueue([]Job{{ItemID: id, Heights: []int{720, 480}, Quality: DefaultQuality}})
	until(t, "the encode to start", func() bool { return len(e.files(id)) == 1 })
	return id
}

func assertDiscarded(t *testing.T, e *env, id int64) {
	t.Helper()
	until(t, "the run to end", func() bool { return !e.mgr.Status().Running })
	if got := e.files(id); len(got) != 0 {
		t.Errorf("files left behind: %v", got)
	}
	item, err := e.repo.Get(context.Background(), id)
	if err != nil || len(item.Tiers) != 0 {
		t.Errorf("tiers = %+v, %v", item, err)
	}
}

func TestCancelKillsTheEncodeAndLeavesNothing(t *testing.T) {
	e := fakeEnv(t)
	id := startEncode(t, e)
	e.mgr.CancelAll()
	assertDiscarded(t, e, id)
	if s := e.mgr.Status(); s.Failed != 0 {
		t.Errorf("a cancelled encode is not a failure: %+v", s)
	}
}

func TestReplacedMediaStopsTheEncode(t *testing.T) {
	e := fakeEnv(t)
	id := startEncode(t, e)
	if err := e.repo.InvalidateMedia(context.Background(), id); err != nil {
		t.Fatal(err)
	}
	assertDiscarded(t, e, id)
	if s := e.mgr.Status(); s.Skipped != 2 {
		t.Errorf("status = %+v", s)
	}
}

func TestSweepTemps(t *testing.T) {
	root := t.TempDir()
	dir := Dir(root, 7)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{".tier-123.tmp", "480-abc.mp4"} {
		if err := os.WriteFile(filepath.Join(dir, name), nil, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	if n := SweepTemps(root); n != 1 {
		t.Fatalf("removed %d", n)
	}
	if _, err := os.Stat(filepath.Join(dir, "480-abc.mp4")); err != nil {
		t.Fatal(err)
	}
}

// A real encode of a tiny generated clip: dimensions, codecs and the stored row.
func TestEncodesRealClips(t *testing.T) {
	ffmpeg, err1 := exec.LookPath("ffmpeg")
	ffprobe, err2 := exec.LookPath("ffprobe")
	if err1 != nil || err2 != nil {
		t.Skip("ffmpeg/ffprobe not available")
	}
	for name, tc := range map[string]struct {
		size          string
		width, height int
	}{
		"landscape": {"854x480", 640, 360},
		"portrait":  {"480x854", 360, 640},
	} {
		t.Run(name, func(t *testing.T) {
			e := newEnv(t, ffmpeg, ffprobe)
			media := filepath.Join(e.mediaRoot, "clip.mkv")
			cmd := exec.Command(ffmpeg, "-v", "error", "-f", "lavfi", "-i", "testsrc=size="+tc.size+":rate=10:duration=1",
				"-f", "lavfi", "-i", "sine=duration=1", "-c:v", "mpeg4", "-c:a", "mp3", media)
			if out, err := cmd.CombinedOutput(); err != nil {
				t.Skipf("cannot generate a clip: %v %s", err, out)
			}
			id := e.item(t, "clip.mkv")
			e.mgr.Enqueue([]Job{{ItemID: id, Heights: []int{480, 360}, Quality: "smaller"}})
			until(t, "the run to end", func() bool { return !e.mgr.Status().Running })
			if s := e.mgr.Status(); s.Generated != 1 || s.Skipped != 1 || s.Failed != 0 {
				t.Fatalf("status = %+v", s)
			}
			item, err := e.repo.Get(context.Background(), id)
			if err != nil || len(item.Tiers) != 1 || item.Tiers[0].Height != 360 || item.Tiers[0].Width != tc.width {
				t.Fatalf("tiers = %+v, %v", item.Tiers, err)
			}
			rel, err := e.repo.TierPath(context.Background(), id, 360)
			if err != nil {
				t.Fatal(err)
			}
			src, err := Probe(context.Background(), ffprobe, filepath.Join(e.imagesRoot, filepath.FromSlash(rel)))
			if err != nil || src.Width != tc.width || src.Height != tc.height || src.AudioCodec != "aac" {
				t.Fatalf("output = %+v, %v", src, err)
			}
		})
	}
}
