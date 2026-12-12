package waveform

import (
	"encoding/json"
	"fmt"
	"log"
	"os"
	"path"
	"path/filepath"
	"strconv"
	"time"

	"packrat/backend/internal/pathsafe"
)

// File is the stored JSON: one value of 0-255 per bucket. (A []byte would
// marshal as base64, so the values are ints.)
type File struct {
	Peaks []int `json:"peaks"`
}

// Write stores peaks for item id as library/<id>/waveform/<uid>.json under
// imagesRoot, atomically (temp file, then rename), and returns that path
// relative to imagesRoot with forward slashes. Each write gets a new name, so
// a client can cache by path.
func Write(imagesRoot string, id int64, peaks []byte) (string, error) {
	values := make([]int, len(peaks))
	for i, v := range peaks {
		values[i] = int(v)
	}
	data, err := json.Marshal(File{Peaks: values})
	if err != nil {
		return "", err
	}
	rel := path.Join("library", strconv.FormatInt(id, 10), "waveform", strconv.FormatInt(time.Now().UnixNano(), 36)+".json")
	abs := filepath.Join(imagesRoot, filepath.FromSlash(rel))
	if err := os.MkdirAll(filepath.Dir(abs), 0o755); err != nil {
		return "", fmt.Errorf("creating waveform folder: %w", err)
	}
	tmp, err := os.CreateTemp(filepath.Dir(abs), ".waveform-*.tmp")
	if err != nil {
		return "", fmt.Errorf("creating waveform temp file: %w", err)
	}
	defer os.Remove(tmp.Name()) // a no-op once renamed
	_, err = tmp.Write(data)
	if cerr := tmp.Close(); err == nil {
		err = cerr
	}
	if err == nil {
		err = os.Chmod(tmp.Name(), 0o644)
	}
	if err == nil {
		err = os.Rename(tmp.Name(), abs)
	}
	if err != nil {
		return "", fmt.Errorf("writing waveform: %w", err)
	}
	return rel, nil
}

// Read loads a stored waveform. A missing file reports fs.ErrNotExist.
func Read(imagesRoot, rel string) (File, error) {
	var f File
	abs, err := pathsafe.ResolveUnderRoot(imagesRoot, filepath.FromSlash(rel))
	if err != nil {
		return f, err
	}
	data, err := os.ReadFile(abs)
	if err != nil {
		return f, err
	}
	if err := json.Unmarshal(data, &f); err != nil {
		return f, fmt.Errorf("parsing waveform: %w", err)
	}
	return f, nil
}

// Remove deletes an item's stored waveform file, if it has one. Best effort:
// a failure is logged (the stray-files scan would report the leftover).
func Remove(imagesRoot string, rel *string) {
	if rel == nil || *rel == "" {
		return
	}
	abs, err := pathsafe.ResolveUnderRoot(imagesRoot, filepath.FromSlash(*rel))
	if err != nil {
		log.Printf("waveform: refusing to delete %q: %v", *rel, err)
		return
	}
	if err := os.Remove(abs); err != nil && !os.IsNotExist(err) {
		log.Printf("waveform: failed to delete %s: %v", abs, err)
	}
}
