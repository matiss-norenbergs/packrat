package tiers

import (
	"fmt"
	"slices"
	"strings"
	"testing"

	"packrat/backend/internal/models"
)

func TestEligibility(t *testing.T) {
	kind := func(s string) *string { return &s }
	for name, tc := range map[string]struct {
		item models.LibraryItem
		want string
	}{
		"video":          {models.LibraryItem{Path: "a.mp4"}, ""},
		"no file":        {models.LibraryItem{}, ReasonNoFile},
		"ghost":          {models.LibraryItem{Path: "a.mp4", Status: "ghost"}, ReasonNoFile},
		"image":          {models.LibraryItem{Path: "a.jpg", Filename: "a.jpg", MediaType: kind("image")}, ReasonImage},
		"audio file":     {models.LibraryItem{Path: "a.mp3"}, ReasonAudio},
		"audio download": {models.LibraryItem{Path: "a.webm", MediaType: kind("audio")}, ReasonAudio},
	} {
		if got := Ineligible(&tc.item); got != tc.want {
			t.Errorf("%s: %q, want %q", name, got, tc.want)
		}
	}
}

func TestFits(t *testing.T) {
	for _, tc := range []struct {
		width, height, tier int
		want                bool
	}{
		{1920, 1080, 720, true},
		{1280, 720, 720, false},
		{1290, 726, 720, false}, // within the slack
		{1320, 742, 720, true},
		{854, 480, 720, false}, // never an upscale
		{854, 480, 480, false},
		{854, 480, 360, true},
		{720, 1280, 720, false}, // portrait: the short side counts
		{720, 1280, 480, true},
		{1080, 1920, 720, true},
	} {
		if got := Fits(tc.width, tc.height, tc.tier); got != tc.want {
			t.Errorf("Fits(%d, %d, %d) = %v", tc.width, tc.height, tc.tier, got)
		}
	}
}

func TestParseProbe(t *testing.T) {
	probe := func(streams string) Source {
		t.Helper()
		src, err := parseProbe([]byte(`{"streams":[` + streams + `],"format":{"duration":"12.5"}}`))
		if err != nil {
			t.Fatal(err)
		}
		return src
	}
	video := `{"index":0,"codec_type":"video","width":1920,"height":1080}`
	audio := `{"index":1,"codec_type":"audio","codec_name":"opus","channels":6}`
	if got := probe(video + "," + audio); got.VideoStream != 0 || got.HDR || got.AudioCodec != "opus" || got.Duration != 12.5 {
		t.Errorf("plain: %+v", got)
	}
	for _, transfer := range []string{"smpte2084", "arib-std-b67"} {
		if got := probe(`{"index":0,"codec_type":"video","width":3840,"height":2160,"color_transfer":"` + transfer + `"}`); !got.HDR {
			t.Errorf("%s is not seen as HDR", transfer)
		}
	}
	if got := probe(audio); got.VideoStream != -1 {
		t.Errorf("audio only: %+v", got)
	}
	cover := `{"index":0,"codec_type":"video","width":600,"height":600,"disposition":{"attached_pic":1}}`
	if got := probe(cover + "," + audio); got.VideoStream != -1 {
		t.Errorf("cover art is not a video stream: %+v", got)
	}
	rotated := `{"index":0,"codec_type":"video","width":1920,"height":1080,"side_data_list":[{"rotation":-90}]}`
	if got := probe(rotated); got.Width != 1080 || got.Height != 1920 {
		t.Errorf("rotated: %+v", got)
	}
}

func TestEncodeArgs(t *testing.T) {
	join := func(src Source, q string) string {
		return strings.Join(encodeArgs("in", "out", src, 480, Qualities[q]), " ")
	}
	landscape := join(Source{Width: 1920, Height: 1080, AudioCodec: "aac"}, "balanced")
	for _, want := range []string{"scale=-2:480,format=yuv420p", "-crf 23", "-preset medium", "-c:a copy", "+faststart", "-sn -dn"} {
		if !strings.Contains(landscape, want) {
			t.Errorf("landscape args lack %q: %s", want, landscape)
		}
	}
	portrait := join(Source{Width: 720, Height: 1280, AudioCodec: "opus", AudioChannels: 2}, "smaller")
	for _, want := range []string{"scale=480:-2,", "-crf 26", "-preset fast", "-c:a aac -b:a 128k"} {
		if !strings.Contains(portrait, want) {
			t.Errorf("portrait args lack %q: %s", want, portrait)
		}
	}
}

func TestSortHeights(t *testing.T) {
	got, ok := SortHeights([]int{360, 720, 360})
	if !ok || !slices.Equal(got, []int{720, 360}) {
		t.Errorf("got %v %v", got, ok)
	}
	for _, bad := range [][]int{nil, {1080}, {480, 0}} {
		if _, ok := SortHeights(bad); ok {
			t.Error(fmt.Sprint(bad), "accepted")
		}
	}
}
