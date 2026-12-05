package downloader

import (
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func TestBuildFormatSelector(t *testing.T) {
	capped := func(h string) string {
		return "bestvideo[height<=" + h + "]+bestaudio/best[height<=" + h + "]/bestvideo[height<=?" + h + "]+bestaudio/best[height<=?" + h + "]"
	}
	cases := map[string]string{
		"best":     "bestvideo*+bestaudio/best",
		"2160p":    capped("2160"),
		"1440p":    capped("1440"),
		"1080p":    capped("1080"),
		"720p":     capped("720"),
		"480p":     capped("480"),
		"360p":     capped("360"),
		"worst":    "worstvideo*+worstaudio/worst",
		"":         "bestvideo*+bestaudio/best",
		"nonsense": "bestvideo*+bestaudio/best",
		"480":      "bestvideo*+bestaudio/best",
	}
	for quality, want := range cases {
		if got := BuildFormatSelector(quality); got != want {
			t.Errorf("BuildFormatSelector(%q) = %q, want %q", quality, got, want)
		}
	}
	// Every tier in the map is covered above.
	for quality := range videoFormatSelectors {
		if _, ok := cases[quality]; !ok {
			t.Errorf("tier %q has no expectation", quality)
		}
	}
}

// Crafted yt-dlp info files: no network, deterministic.
func craftedFormat(id string, height int, video, audio bool) map[string]any {
	f := map[string]any{"format_id": id, "url": "http://127.0.0.1:9/" + id, "ext": "mp4", "protocol": "http"}
	if height > 0 {
		f["height"], f["width"], f["tbr"] = height, height*16/9, height*3
	}
	switch {
	case video && audio:
		f["vcodec"], f["acodec"] = "avc1.4d401f", "mp4a.40.2"
	case video:
		f["vcodec"], f["acodec"] = "avc1.4d401f", "none"
	case audio:
		f["vcodec"], f["acodec"], f["ext"], f["abr"], f["tbr"] = "none", "mp4a.40.2", "m4a", 128, 128
	}
	return f
}

func craftedInfo(id, extractor string, formats ...map[string]any) map[string]any {
	return map[string]any{"id": id, "title": id, "extractor": extractor, "extractor_key": extractor,
		"webpage_url": "http://127.0.0.1:9/" + id, "formats": formats}
}

// TestFormatSelectorsWithRealYtDlp runs the real yt-dlp (`--load-info-json … --simulate`) over
// crafted info files; skipped when yt-dlp is not installed (YTDLP_BIN can point at one).
func TestFormatSelectorsWithRealYtDlp(t *testing.T) {
	bin, err := exec.LookPath("yt-dlp")
	if err != nil {
		if env := os.Getenv("YTDLP_BIN"); env != "" {
			bin = env
		} else {
			t.Skip("yt-dlp not installed")
		}
	}
	// A bare direct-file URL as the generic extractor reports it: one format, no height or codecs.
	direct := map[string]any{"format_id": "mp4", "url": "http://127.0.0.1:9/direct.mp4", "ext": "mp4", "protocol": "http"}
	directInfo := craftedInfo("direct", "generic", direct)
	directInfo["direct"] = true
	unknownVideoOnly := craftedFormat("vsrc", 0, true, false)
	infos := map[string]map[string]any{
		"direct": directInfo,
		"separate": craftedInfo("sep", "crafted",
			craftedFormat("v360", 360, true, false), craftedFormat("v480", 480, true, false),
			craftedFormat("v720", 720, true, false), craftedFormat("v1080", 1080, true, false),
			craftedFormat("a128", 0, false, true)),
		"tallerOnly": craftedInfo("tall", "crafted",
			craftedFormat("v720", 720, true, false), craftedFormat("v1080", 1080, true, false),
			craftedFormat("a128", 0, false, true), craftedFormat("p720", 720, true, true)),
		"progressive": craftedInfo("prog", "crafted", craftedFormat("p360", 360, true, true), craftedFormat("p720", 720, true, true)),
		// An unknown-height format next to a known taller one: the unknown one is the only candidate.
		"unknownPlus1080": craftedInfo("mixed", "crafted", map[string]any{"format_id": "src", "url": "http://127.0.0.1:9/src", "ext": "mp4", "protocol": "http"}, craftedFormat("p1080", 1080, true, true)),
		// A known format within the cap wins over an unknown-height one.
		"unknownPlus360":   craftedInfo("mixed2", "crafted", map[string]any{"format_id": "src", "url": "http://127.0.0.1:9/src", "ext": "mp4", "protocol": "http"}, craftedFormat("p360", 360, true, true)),
		"unknownVideoOnly": craftedInfo("vuo", "crafted", unknownVideoOnly, craftedFormat("a128", 0, false, true)),
	}
	dir := t.TempDir()
	for name, info := range infos {
		b, _ := json.Marshal(info)
		if err := os.WriteFile(filepath.Join(dir, name+".json"), b, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	pick := func(name, quality string) string {
		t.Helper()
		cmd := exec.Command(bin, "--no-warnings", "--load-info-json", filepath.Join(dir, name+".json"),
			"-f", BuildFormatSelector(quality), "--simulate", "--print", "format_id")
		out, err := cmd.CombinedOutput()
		if err != nil {
			if strings.Contains(string(out), "Requested format is not available") {
				return "FAIL"
			}
			t.Fatalf("yt-dlp %s/%s: %v\n%s", name, quality, err, out)
		}
		return strings.TrimSpace(string(out))
	}
	cases := []struct{ info, quality, want string }{
		{"direct", "480p", "mp4"}, // the bug: failed with "Requested format is not available"
		{"separate", "480p", "v480+a128"},
		{"separate", "720p", "v720+a128"},
		{"separate", "360p", "v360+a128"},
		{"separate", "best", "v1080+a128"},
		{"separate", "worst", "v360+a128"},
		{"tallerOnly", "480p", "FAIL"}, // unchanged: no silent fallback above the cap
		{"progressive", "480p", "p360"},
		{"unknownPlus1080", "480p", "src"},
		{"unknownPlus360", "480p", "p360"},
		{"unknownVideoOnly", "480p", "vsrc+a128"},
	}
	for _, q := range []string{"2160p", "1440p", "1080p", "720p", "360p", "best", "worst"} {
		cases = append(cases, struct{ info, quality, want string }{"direct", q, "mp4"})
	}
	for _, c := range cases {
		t.Run(fmt.Sprintf("%s/%s", c.info, c.quality), func(t *testing.T) {
			if got := pick(c.info, c.quality); got != c.want {
				t.Errorf("%s at %s picked %q, want %q", c.info, c.quality, got, c.want)
			}
		})
	}
}
