package downloader

import (
	"path/filepath"
	"strconv"
	"testing"
)

func TestParseProgressLine(t *testing.T) {
	cases := []struct {
		name string
		line string
		want ProgressEvent
		ok   bool
	}{
		{
			name: "downloading with unknown total, falls back to estimate",
			line: "PACKRAT-PROGRESS:downloading|test4.mp4|102648|NA|500000|65894.76|NA|  4.1%",
			want: ProgressEvent{Status: "downloading", Filename: "test4.mp4", DownloadedBytes: 102648, TotalBytes: 500000, SpeedBytesPerSec: 65894.76, ETASeconds: -1, Percent: 4.1},
			ok:   true,
		},
		{
			name: "finished with known total",
			line: "PACKRAT-PROGRESS:finished|test4.mp4|4493576|4493576|NA|179802.46|NA|100.0%",
			want: ProgressEvent{Status: "finished", Filename: "test4.mp4", DownloadedBytes: 4493576, TotalBytes: 4493576, SpeedBytesPerSec: 179802.46, ETASeconds: -1, Percent: 100.0},
			ok:   true,
		},
		{
			name: "eta and speed present",
			line: "PACKRAT-PROGRESS:downloading|test4.mp4|4445016|NA|4500000|182484.75|1.77|97.6%",
			want: ProgressEvent{Status: "downloading", Filename: "test4.mp4", DownloadedBytes: 4445016, TotalBytes: 4500000, SpeedBytesPerSec: 182484.75, ETASeconds: 1, Percent: 97.6},
			ok:   true,
		},
		{
			name: "not a progress line",
			line: "[youtube] Extracting URL: https://example.com",
			ok:   false,
		},
		{
			name: "malformed progress line (wrong field count)",
			line: "PACKRAT-PROGRESS:downloading|only|three",
			ok:   false,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got, ok := ParseProgressLine(tc.line)
			if ok != tc.ok {
				t.Fatalf("ok = %v, want %v", ok, tc.ok)
			}
			if !ok {
				return
			}
			if got != tc.want {
				t.Fatalf("got %+v, want %+v", got, tc.want)
			}
		})
	}
}

func TestParseFilepathLine(t *testing.T) {
	path, ok := ParseFilepathLine(`PACKRAT-FILEPATH:C:\media\video.mp4`)
	if !ok {
		t.Fatal("expected ok = true")
	}
	if path != `C:\media\video.mp4` {
		t.Fatalf("got %q", path)
	}

	_, ok = ParseFilepathLine("[download] Destination: video.mp4")
	if ok {
		t.Fatal("expected ok = false for non-filepath line")
	}
}

func TestBuildFormatSelector(t *testing.T) {
	if got := BuildFormatSelector("1080p"); got != "bestvideo[height<=1080]+bestaudio/best[height<=1080]" {
		t.Fatalf("unexpected selector: %s", got)
	}
	if got := BuildFormatSelector("nonsense"); got != videoFormatSelectors["best"] {
		t.Fatalf("expected fallback to best, got %s", got)
	}
}

func TestParseDestinationLine(t *testing.T) {
	cases := []struct {
		line string
		want string
		ok   bool
	}{
		{"[download] Destination: /media/Clip.f137.mp4", "/media/Clip.f137.mp4", true},
		{"  [download] Destination: /media/Clip.mp4  ", "/media/Clip.mp4", true},
		{"[download] Destination: ", "", false},
		{"[ExtractAudio] Destination: /media/Clip.mp3", "", false},
		{"[download] /media/Clip.mp4 has already been downloaded", "", false},
	}
	for _, tc := range cases {
		got, ok := ParseDestinationLine(tc.line)
		if got != tc.want || ok != tc.ok {
			t.Errorf("ParseDestinationLine(%q) = %q, %v; want %q, %v", tc.line, got, ok, tc.want, tc.ok)
		}
	}
}

func TestAddDestination(t *testing.T) {
	abs, err := filepath.Abs("Clip.mp4")
	if err != nil {
		t.Fatal(err)
	}
	var got []string
	for _, p := range []string{abs, "NA", "", "relative/Clip.mp4", abs} {
		got = addDestination(got, p)
	}
	if len(got) != 1 || got[0] != abs {
		t.Fatalf("got %v, want only %s", got, abs)
	}
	for i := 0; i < maxDestinations+5; i++ {
		got = addDestination(got, filepath.Join(filepath.Dir(abs), strconv.Itoa(i)+".mp4"))
	}
	if len(got) != maxDestinations {
		t.Fatalf("len = %d, want the cap %d", len(got), maxDestinations)
	}
}
