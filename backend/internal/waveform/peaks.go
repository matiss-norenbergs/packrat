// Package waveform generates the small peak files the player draws on its seek
// bar: ffmpeg decodes an item's audio to low-rate mono PCM through a pipe, the
// peaks are computed here (no temp media file), and about Buckets one-byte
// values are stored per item under ImagesRoot. The data is derived — it can
// always be generated again — so it is never exported by backups.
package waveform

import (
	"bufio"
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os/exec"
	"strings"
	"time"
)

const (
	// Buckets is how many peaks a waveform holds (fewer only for a clip with fewer samples than that).
	Buckets = 1500
	// sampleRate of the decoded PCM: plenty for a picture of the loudness.
	sampleRate = 8000
	// maxBlocks bounds the memory of the running reduction, whatever the duration.
	maxBlocks = Buckets * 4

	decodeTimeout = 30 * time.Minute
	probeTimeout  = 30 * time.Second
)

// ErrNoAudio means the file has no audio stream, so there is nothing to draw.
var ErrNoAudio = errors.New("no audio stream")

// reducer keeps the peak of consecutive blocks of samples. The duration is not
// known up front, so the block size starts at one sample and doubles whenever
// the list fills up (merging neighbours), which keeps memory constant.
type reducer struct {
	blocks []uint16
	size   int // samples per finished block
	cur    uint16
	n      int // samples in cur
}

func newReducer() *reducer { return &reducer{blocks: make([]uint16, 0, maxBlocks), size: 1} }

func (r *reducer) add(sample int16) {
	v := int(sample)
	if v < 0 {
		v = -v // -32768 becomes 32768, which still fits a uint16
	}
	if uint16(v) > r.cur {
		r.cur = uint16(v)
	}
	r.n++
	if r.n < r.size {
		return
	}
	r.blocks = append(r.blocks, r.cur)
	r.cur, r.n = 0, 0
	if len(r.blocks) == maxBlocks {
		half := r.blocks[:maxBlocks/2]
		for i := range half {
			half[i] = max(r.blocks[2*i], r.blocks[2*i+1])
		}
		r.blocks = half
		r.size *= 2
	}
}

// peaks reduces the blocks to at most Buckets values spread over the whole
// length and normalizes them so the loudest is 255. Silence stays all zero.
func (r *reducer) peaks() []byte {
	blocks := r.blocks
	if r.n > 0 {
		blocks = append(blocks, r.cur)
	}
	count := min(len(blocks), Buckets)
	raw := make([]uint16, count)
	var loudest uint16
	for i := range raw {
		from, to := i*len(blocks)/count, (i+1)*len(blocks)/count
		for _, v := range blocks[from:to] {
			raw[i] = max(raw[i], v)
		}
		loudest = max(loudest, raw[i])
	}
	out := make([]byte, count)
	if loudest == 0 {
		return out
	}
	for i, v := range raw {
		out[i] = byte((int(v)*255 + int(loudest)/2) / int(loudest))
	}
	return out
}

// Compute reads signed 16-bit little-endian mono PCM and returns its peaks. A
// stream with no samples is an error; a silent one is all zeros.
func Compute(pcm io.Reader) ([]byte, error) {
	br := bufio.NewReaderSize(pcm, 64<<10)
	r := newReducer()
	var buf [4096]byte
	samples := 0
	for {
		n, err := io.ReadFull(br, buf[:])
		for i := 0; i+1 < n; i += 2 {
			r.add(int16(binary.LittleEndian.Uint16(buf[i:])))
			samples++
		}
		if errors.Is(err, io.EOF) || errors.Is(err, io.ErrUnexpectedEOF) {
			break
		}
		if err != nil {
			return nil, fmt.Errorf("reading audio: %w", err)
		}
	}
	if samples == 0 {
		return nil, errors.New("no audio samples decoded")
	}
	return r.peaks(), nil
}

// HasAudio reports whether ffprobe finds an audio stream in the file.
func HasAudio(ctx context.Context, ffprobePath, input string) (bool, error) {
	ctx, cancel := context.WithTimeout(ctx, probeTimeout)
	defer cancel()
	out, err := exec.CommandContext(ctx, ffprobePath,
		"-v", "error", "-select_streams", "a", "-show_entries", "stream=index", "-of", "json", input).Output()
	if err != nil {
		return false, fmt.Errorf("probing audio streams: %w", err)
	}
	var parsed struct {
		Streams []json.RawMessage `json:"streams"`
	}
	if err := json.Unmarshal(out, &parsed); err != nil {
		return false, fmt.Errorf("parsing ffprobe output: %w", err)
	}
	return len(parsed.Streams) > 0, nil
}

// Generate decodes the first audio stream of input (an absolute path) and
// returns its peaks.
func Generate(ctx context.Context, ffmpegPath, input string) ([]byte, error) {
	ctx, cancel := context.WithTimeout(ctx, decodeTimeout)
	defer cancel()
	cmd := exec.CommandContext(ctx, ffmpegPath,
		"-nostdin", "-v", "error", "-i", input,
		"-map", "0:a:0", "-vn", "-sn", "-dn",
		"-ac", "1", "-ar", fmt.Sprint(sampleRate), "-f", "s16le", "pipe:1")
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return nil, err
	}
	if err := cmd.Start(); err != nil {
		return nil, fmt.Errorf("starting ffmpeg: %w", err)
	}
	peaks, computeErr := Compute(stdout)
	// Drain so ffmpeg can never block on a full pipe before Wait.
	_, _ = io.Copy(io.Discard, stdout)
	if err := cmd.Wait(); err != nil {
		return nil, fmt.Errorf("ffmpeg: %w: %s", err, lastLine(stderr.String()))
	}
	return peaks, computeErr
}

func lastLine(s string) string {
	s = strings.TrimSpace(s)
	return s[strings.LastIndexByte(s, '\n')+1:]
}
