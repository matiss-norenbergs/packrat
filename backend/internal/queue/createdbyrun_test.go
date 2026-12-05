package queue

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"packrat/backend/internal/models"
	"packrat/backend/internal/ws"
)

// A failed library write removes only what the run created. Whether a file was
// created by the run is decided from a listing of the destination taken before
// yt-dlp ran, never from yt-dlp's stdout (under --print it prints no "already
// downloaded" line, and the fake yt-dlp prints none either).

// runFailingLibraryWrite runs d with every library write failing from the
// moment its ghost exists, and checks the download failed.
func (e *ghostEnv) runFailingLibraryWrite(d models.Download) {
	e.t.Helper()
	e.bc.onEvt = func(ev ws.Event) {
		if ev.Type == ws.EventLibraryChanged && ev.Payload.(ws.LibraryChangedPayload).Reason == "ghost_created" {
			e.failLibraryWrites()
		}
	}
	if d.URL == "" {
		d.URL = vidURL("A")
	}
	id := e.newDownload(d)
	e.mgr.runOne(context.Background(), id)
	if got := e.download(id).Status; got != models.StatusFailed {
		e.t.Fatalf("status = %s, want failed", got)
	}
}

func (e *ghostEnv) mustKeep(rel, content string) {
	e.t.Helper()
	if got := readFile(e.t, e.abs(rel)); got != content {
		e.t.Errorf("%s was removed or changed: %q, want %q", rel, got, content)
	}
}

func (e *ghostEnv) mustBeGone(rel string) {
	e.t.Helper()
	if exists(e.abs(rel)) {
		e.t.Errorf("%s should have been removed", rel)
	}
}

func TestLibraryWriteFailureKeepsUntrackedFileWithoutStdoutMarker(t *testing.T) {
	cases := []struct {
		name  string
		d     models.Download
		media string // the name yt-dlp resolves the output to
	}{
		{"explicit filename", models.Download{Filename: "Clip"}, "Clip.mp4"},
		{"default naming", models.Download{}, "Fake_Title.mp4"},
		{"subfolder template", models.Download{FilenameTemplate: strPtr("Sub/Clip")}, "Sub/Clip.mp4"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			e := newGhostEnv(t)
			e.flag("writethumb", true) // yt-dlp rewrites the sidecar even when it skips the video
			thumb := thumbnailPathFor(c.media)
			writeFile(t, e.abs(c.media), "leftover")
			writeFile(t, e.abs(thumb), "old-thumb")

			e.runFailingLibraryWrite(c.d)

			e.mustKeep(c.media, "leftover")
			if !exists(e.abs(thumb)) {
				t.Errorf("pre-existing sidecar %s was removed", thumb)
			}
		})
	}
}

func TestLibraryWriteFailureRemovesFilesTheRunCreated(t *testing.T) {
	cases := []struct {
		name  string
		d     models.Download
		media string
	}{
		{"explicit filename", models.Download{Filename: "Clip"}, "Clip.mp4"},
		{"default naming", models.Download{}, "Fake_Title.mp4"},
		{"subfolder template", models.Download{FilenameTemplate: strPtr("Sub/Clip")}, "Sub/Clip.mp4"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			e := newGhostEnv(t)
			e.flag("writethumb", true)
			writeFile(t, e.abs("Unrelated.mp4"), "keep") // a neighbor in the same folder

			e.runFailingLibraryWrite(c.d)

			e.mustBeGone(c.media)
			e.mustBeGone(thumbnailPathFor(c.media))
			e.mustKeep("Unrelated.mp4", "keep")
		})
	}
}

func TestLibraryWriteFailureKeepsPreExistingSidecarOfNewFile(t *testing.T) {
	e := newGhostEnv(t)
	e.flag("writethumb", true)
	writeFile(t, e.abs("Clip.jpg"), "user-image")

	e.runFailingLibraryWrite(models.Download{Filename: "Clip"})

	e.mustBeGone("Clip.mp4")
	if !exists(e.abs("Clip.jpg")) {
		t.Error("Clip.jpg existed before the run and was removed")
	}
}

func TestLibraryWriteFailureRemovesNewSidecarOfAdoptedFile(t *testing.T) {
	e := newGhostEnv(t)
	e.flag("writethumb", true)
	writeFile(t, e.abs("Clip.mp4"), "leftover")

	e.runFailingLibraryWrite(models.Download{Filename: "Clip"})

	e.mustKeep("Clip.mp4", "leftover")
	e.mustBeGone("Clip.jpg") // the thumbnail this run wrote next to it
}

func TestLibraryWriteFailureImageRemovesOnlyItsOwnFile(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "image/png")
		w.Write([]byte("png-bytes"))
	}))
	defer srv.Close()

	t.Run("free name", func(t *testing.T) {
		e := newGhostEnv(t)
		e.failLibraryWrites() // an image has no ghost: fail from the start
		writeFile(t, e.abs("Cat.jpg"), "other-cat")
		id := e.newDownload(models.Download{DownloadType: "image", URL: srv.URL + "/Cat.png", Filename: "Cat"})
		e.mgr.runOne(context.Background(), id)

		if got := e.download(id).Status; got != models.StatusFailed {
			t.Fatalf("status = %s, want failed", got)
		}
		e.mustBeGone("Cat.png")
		e.mustKeep("Cat.jpg", "other-cat") // an image's "sidecar" name is never touched
	})

	t.Run("taken name", func(t *testing.T) {
		e := newGhostEnv(t)
		e.failLibraryWrites()
		writeFile(t, e.abs("Cat.png"), "untracked")
		id := e.newDownload(models.Download{DownloadType: "image", URL: srv.URL + "/Cat.png", Filename: "Cat"})
		e.mgr.runOne(context.Background(), id)

		if got := e.download(id).Status; got != models.StatusFailed {
			t.Fatalf("status = %s, want failed", got)
		}
		e.mustKeep("Cat.png", "untracked")
		entries, _ := os.ReadDir(e.mediaRoot)
		if len(entries) != 1 {
			var names []string
			for _, en := range entries {
				names = append(names, en.Name())
			}
			t.Fatalf("only the untracked Cat.png should remain, got %v", names)
		}
	})
}

func TestDirSnapshot(t *testing.T) {
	dir := t.TempDir()
	writeFile(t, filepath.Join(dir, "Clip.mp4"), "x")
	s := snapshotDir(dir)
	writeFile(t, filepath.Join(dir, "New.mp4"), "x")

	cases := []struct {
		path string
		want bool
	}{
		{filepath.Join(dir, "Clip.mp4"), true},
		{filepath.Join(dir, "clip.MP4"), true}, // case-insensitive filesystems report either spelling
		{filepath.Join(dir, "New.mp4"), false},
		{filepath.Join(dir, "Clip.jpg"), false},
		{filepath.Join(dir, "sub", "New.mp4"), true}, // outside the listed folder: unknown, keep
	}
	for _, c := range cases {
		if got := s.existedBefore(c.path); got != c.want {
			t.Errorf("existedBefore(%s) = %v, want %v", c.path, got, c.want)
		}
	}
	if !snapshotDir(filepath.Join(dir, "missing")).existedBefore(filepath.Join(dir, "missing", "a.mp4")) {
		t.Error("a failed listing must report everything as pre-existing")
	}
}
