package waveform

import (
	"bytes"
	"context"
	"encoding/binary"
	"errors"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"packrat/backend/internal/models"
)

func pcm(samples []int16) *bytes.Reader {
	b := make([]byte, 2*len(samples))
	for i, s := range samples {
		binary.LittleEndian.PutUint16(b[2*i:], uint16(s))
	}
	return bytes.NewReader(b)
}

func compute(t *testing.T, samples []int16) []byte {
	t.Helper()
	p, err := Compute(pcm(samples))
	if err != nil {
		t.Fatal(err)
	}
	return p
}

func TestComputeNormalizesAcrossTheWholeDuration(t *testing.T) {
	// Far more samples than the reducer keeps blocks: quiet first half, loud second half.
	s := make([]int16, maxBlocks*40+7)
	for i := range s {
		v := int16(1000)
		if i >= len(s)/2 {
			v = -4000
		}
		s[i] = v
	}
	p := compute(t, s)
	if len(p) != Buckets {
		t.Fatalf("len = %d, want %d", len(p), Buckets)
	}
	if p[0] != 64 || p[Buckets/2-10] != 64 || p[Buckets/2+10] != 255 || p[Buckets-1] != 255 {
		t.Errorf("peaks = %d, %d, %d, %d; want 64, 64, 255, 255", p[0], p[Buckets/2-10], p[Buckets/2+10], p[Buckets-1])
	}
}

func TestComputeShortAndSilentClips(t *testing.T) {
	silent := compute(t, make([]int16, 8000*2))
	if len(silent) != Buckets || !bytes.Equal(silent, make([]byte, Buckets)) {
		t.Errorf("a silent clip must be %d zeros, got len %d", Buckets, len(silent))
	}
	tiny := compute(t, []int16{-32768, 0, 16384})
	if !bytes.Equal(tiny, []byte{255, 0, 128}) {
		t.Errorf("tiny clip = %v", tiny)
	}
}

func TestComputeNoSamplesIsAnError(t *testing.T) {
	if _, err := Compute(pcm(nil)); err == nil {
		t.Fatal("want an error for an empty stream")
	}
}

func TestIneligible(t *testing.T) {
	image, video, audio := "image", "video", "audio"
	cases := []struct {
		name string
		item models.LibraryItem
		want string
	}{
		{"video", models.LibraryItem{Path: "a.mp4", Filename: "a.mp4", MediaType: &video, Status: "completed"}, ""},
		{"audio", models.LibraryItem{Path: "a.mp3", Filename: "a.mp3", MediaType: &audio, Status: "completed"}, ""},
		{"ghost", models.LibraryItem{Status: "ghost", MediaType: &video}, ReasonNoFile},
		{"image", models.LibraryItem{Path: "a.jpg", Filename: "a.jpg", MediaType: &image, Status: "completed"}, ReasonImage},
		{"image by extension", models.LibraryItem{Path: "a.png", Filename: "a.png", Status: "completed"}, ReasonImage},
	}
	for _, c := range cases {
		if got := Ineligible(&c.item); got != c.want {
			t.Errorf("%s: %q, want %q", c.name, got, c.want)
		}
	}
}

func TestWriteReadRemove(t *testing.T) {
	root := t.TempDir()
	first, err := Write(root, 7, []byte{0, 128, 255})
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(first, "library/7/waveform/") || !strings.HasSuffix(first, ".json") {
		t.Fatalf("path = %q", first)
	}
	f, err := Read(root, first)
	if err != nil || len(f.Peaks) != 3 || f.Peaks[1] != 128 || f.Peaks[2] != 255 {
		t.Fatalf("read = %+v, %v", f, err)
	}
	// No temp file is left next to it.
	entries, _ := os.ReadDir(filepath.Join(root, "library", "7", "waveform"))
	if len(entries) != 1 {
		t.Fatalf("%d files in the folder, want 1", len(entries))
	}
	Remove(root, &first)
	if _, err := Read(root, first); !errors.Is(err, fs.ErrNotExist) {
		t.Fatalf("err = %v after Remove", err)
	}
	Remove(root, nil) // no-op
}

// ffmpegClip renders a clip with lavfi; the test is skipped without ffmpeg.
func ffmpegClip(t *testing.T, name string, args ...string) string {
	t.Helper()
	for _, bin := range []string{"ffmpeg", "ffprobe"} {
		if _, err := exec.LookPath(bin); err != nil {
			t.Skipf("%s not installed", bin)
		}
	}
	out := filepath.Join(t.TempDir(), name)
	if b, err := exec.Command("ffmpeg", append(append([]string{"-v", "error"}, args...), out)...).CombinedOutput(); err != nil {
		t.Fatalf("ffmpeg: %v: %s", err, b)
	}
	return out
}

func TestGenerateShortSilentClip(t *testing.T) {
	clip := ffmpegClip(t, "silent.wav", "-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo", "-t", "1")
	ctx := context.Background()
	if ok, err := HasAudio(ctx, "ffprobe", clip); err != nil || !ok {
		t.Fatalf("HasAudio = %v, %v", ok, err)
	}
	p, err := Generate(ctx, "ffmpeg", clip)
	if err != nil {
		t.Fatal(err)
	}
	if len(p) != Buckets || !bytes.Equal(p, make([]byte, Buckets)) {
		t.Fatalf("len %d, want %d zeros", len(p), Buckets)
	}
}

func TestClipWithoutAudio(t *testing.T) {
	clip := ffmpegClip(t, "video.mp4", "-f", "lavfi", "-i", "color=size=64x64:duration=1", "-an")
	ctx := context.Background()
	if ok, err := HasAudio(ctx, "ffprobe", clip); err != nil || ok {
		t.Fatalf("HasAudio = %v, %v; want false", ok, err)
	}
	if _, err := Generate(ctx, "ffmpeg", clip); err == nil {
		t.Fatal("Generate must fail on a file without audio")
	}
}
