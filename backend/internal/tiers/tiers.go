// Package tiers makes lower-resolution copies ("tiers") of videos for
// Packrat's own player: H.264 + AAC in MP4, stored under ImagesRoot as
// library/<id>/tiers/<height>-<uid>.mp4. The original is only read. The copies
// are derived data — they can always be made again — so backups leave them out.
package tiers

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"math"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"

	"packrat/backend/internal/models"
)

// Heights are the tiers that exist, highest first. A tier's height is the
// short side of the picture.
var Heights = []int{720, 480, 360}

// slack lets a source a hair above a tier (726 lines for 720) count as that tier.
const slack = 1.02

// Quality is a choice of encoder settings.
type Quality struct {
	CRF    int
	Preset string
}

// DefaultQuality is used when a request names none.
const DefaultQuality = "balanced"

// Qualities are the accepted quality names.
var Qualities = map[string]Quality{
	"smaller":      {CRF: 26, Preset: "fast"},
	DefaultQuality: {CRF: 23, Preset: "medium"},
	"better":       {CRF: 20, Preset: "medium"},
}

// Reasons an item or a tier is skipped.
const (
	ReasonNoFile      = "no media file"
	ReasonImage       = "images have no video"
	ReasonAudio       = "audio files have no picture"
	ReasonNoVideo     = "no video stream"
	ReasonHDR         = "HDR video is not converted"
	ReasonTooSmall    = "already at or below that resolution"
	ReasonExists      = "already generated"
	ReasonDownloading = "being downloaded"
	ReasonItemChanged = "the item changed while it was being generated"
	ReasonCancelled   = "cancelled"
)

var audioExts = map[string]bool{".mp3": true, ".m4a": true, ".opus": true, ".flac": true, ".wav": true, ".ogg": true, ".aac": true}

// Ineligible returns why item can never have tiers, or "" if it can. Whether it
// really has a (SDR) video stream is only known once the file is probed.
func Ineligible(item *models.LibraryItem) string {
	switch {
	case item.Path == "" || item.Status == "ghost":
		return ReasonNoFile
	case item.IsImageItem():
		return ReasonImage
	case audioExts[strings.ToLower(filepath.Ext(item.Path))] || (item.MediaType != nil && *item.MediaType == "audio"):
		return ReasonAudio
	}
	return ""
}

// Fits reports whether a source of the given dimensions is larger than tier
// height, i.e. a copy would not be an upscale.
func Fits(width, height, tier int) bool {
	return float64(min(width, height)) > float64(tier)*slack
}

// ParseResolution reads a stored "WIDTHxHEIGHT" string.
func ParseResolution(s *string) (width, height int, ok bool) {
	if s == nil {
		return 0, 0, false
	}
	w, h, found := strings.Cut(*s, "x")
	if !found {
		return 0, 0, false
	}
	width, err1 := strconv.Atoi(w)
	height, err2 := strconv.Atoi(h)
	if err1 != nil || err2 != nil || width <= 0 || height <= 0 {
		return 0, 0, false
	}
	return width, height, true
}

// Source describes the parts of a media file an encode depends on.
type Source struct {
	VideoStream   int // absolute stream index, -1 when there is no video
	Width, Height int // as displayed (rotation applied)
	HDR           bool
	AudioCodec    string // "" when there is no audio
	AudioChannels int
	Duration      float64 // seconds, 0 when unknown
}

const probeTimeout = 30 * time.Second

// Probe reads input with ffprobe.
func Probe(ctx context.Context, ffprobePath, input string) (Source, error) {
	ctx, cancel := context.WithTimeout(ctx, probeTimeout)
	defer cancel()
	out, err := exec.CommandContext(ctx, ffprobePath,
		"-v", "error", "-show_streams", "-show_format", "-of", "json", input).Output()
	if err != nil {
		return Source{}, fmt.Errorf("probing %s: %w", filepath.Base(input), err)
	}
	return parseProbe(out)
}

func parseProbe(out []byte) (Source, error) {
	var parsed struct {
		Streams []struct {
			Index         int    `json:"index"`
			CodecType     string `json:"codec_type"`
			CodecName     string `json:"codec_name"`
			Width         int    `json:"width"`
			Height        int    `json:"height"`
			Channels      int    `json:"channels"`
			ColorTransfer string `json:"color_transfer"`
			Disposition   struct {
				AttachedPic int `json:"attached_pic"`
			} `json:"disposition"`
			Tags struct {
				Rotate string `json:"rotate"`
			} `json:"tags"`
			SideData []struct {
				Rotation float64 `json:"rotation"`
			} `json:"side_data_list"`
		} `json:"streams"`
		Format struct {
			Duration string `json:"duration"`
		} `json:"format"`
	}
	if err := json.Unmarshal(out, &parsed); err != nil {
		return Source{}, fmt.Errorf("parsing ffprobe output: %w", err)
	}
	src := Source{VideoStream: -1}
	src.Duration, _ = strconv.ParseFloat(parsed.Format.Duration, 64)
	for _, s := range parsed.Streams {
		switch {
		case s.CodecType == "video" && s.Disposition.AttachedPic == 0 && src.VideoStream < 0 && s.Width > 0 && s.Height > 0:
			src.VideoStream, src.Width, src.Height = s.Index, s.Width, s.Height
			src.HDR = s.ColorTransfer == "smpte2084" || s.ColorTransfer == "arib-std-b67"
			rotation, _ := strconv.ParseFloat(s.Tags.Rotate, 64)
			for _, d := range s.SideData {
				if d.Rotation != 0 {
					rotation = d.Rotation
				}
			}
			// ffmpeg applies the rotation before scaling, so a sideways clip is portrait.
			if int(math.Abs(rotation))%180 == 90 {
				src.Width, src.Height = src.Height, src.Width
			}
		case s.CodecType == "audio" && src.AudioCodec == "":
			src.AudioCodec, src.AudioChannels = s.CodecName, s.Channels
		}
	}
	return src, nil
}

// encodeArgs builds the ffmpeg command line for one tier.
func encodeArgs(input, output string, src Source, height int, q Quality) []string {
	// The tier is the short side; -2 keeps the other one proportional and even.
	scale := fmt.Sprintf("scale=-2:%d", height)
	if src.Height > src.Width {
		scale = fmt.Sprintf("scale=%d:-2", height)
	}
	args := []string{
		"-nostdin", "-v", "error", "-y", "-i", input,
		"-map", fmt.Sprintf("0:%d", src.VideoStream), "-map", "0:a:0?",
		"-sn", "-dn", "-map_chapters", "-1",
		"-vf", scale + ",format=yuv420p",
		"-c:v", "libx264", "-preset", q.Preset, "-crf", strconv.Itoa(q.CRF),
	}
	if src.AudioCodec == "aac" {
		args = append(args, "-c:a", "copy")
	} else if src.AudioCodec != "" {
		args = append(args, "-c:a", "aac", "-b:a", "128k")
		if src.AudioChannels > 2 {
			args = append(args, "-ac", "2")
		}
	}
	return append(args, "-movflags", "+faststart", "-progress", "pipe:1", "-nostats", "-f", "mp4", output)
}

// tempPrefix starts the name of every unfinished encode.
const tempPrefix = ".tier-"

// Dir is an item's tier folder.
func Dir(imagesRoot string, id int64) string {
	return filepath.Join(imagesRoot, "library", strconv.FormatInt(id, 10), "tiers")
}

// relPath is the stored form of a finished tier's path.
func relPath(id int64, height int) string {
	return path.Join("library", strconv.FormatInt(id, 10), "tiers",
		fmt.Sprintf("%d-%s.mp4", height, strconv.FormatInt(time.Now().UnixNano(), 36)))
}

// RemoveFiles deletes an item's tier folder. Best effort; the rows are the
// caller's business (media_revision's trigger, or LibraryRepo.DeleteTiers).
func RemoveFiles(imagesRoot string, id int64) {
	if err := os.RemoveAll(Dir(imagesRoot, id)); err != nil {
		log.Printf("tiers: removing the folder of item %d: %v", id, err)
	}
}

// SweepTemps removes unfinished encodes left by a stopped server. Call it only
// while no encode can be running.
func SweepTemps(imagesRoot string) int {
	matches, err := filepath.Glob(filepath.Join(imagesRoot, "library", "*", "tiers", tempPrefix+"*"))
	if err != nil {
		return 0
	}
	removed := 0
	for _, m := range matches {
		if err := os.Remove(m); err == nil {
			removed++
		}
	}
	return removed
}

// SortHeights returns the known tiers among heights, highest first, without
// repeats; ok is false if any value is not a tier or none is given.
func SortHeights(heights []int) (out []int, ok bool) {
	for _, h := range heights {
		if !slices.Contains(Heights, h) {
			return nil, false
		}
		if !slices.Contains(out, h) {
			out = append(out, h)
		}
	}
	slices.SortFunc(out, func(a, b int) int { return b - a })
	return out, len(out) > 0
}
