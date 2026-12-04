package queue

import (
	"log"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"

	"packrat/backend/internal/downloader"
	"packrat/backend/internal/importer"
)

// A redownload writes into the shared scratch directory (downloader.TrimTmpDir)
// under "redownload-<library id>-<base36 UnixNano>", a new name on every run.
// So unlike a normal download, whose .part file a retry resumes, a redownload's
// leftovers can never be picked up again: they are removed whenever the run
// ends without success, and at startup (when nothing runs) every file of that
// shape is an orphan.

// redownloadScratchRE matches exactly what yt-dlp can leave for a redownload
// stem: "redownload-<digits>-<base36>", an optional format id (".f137") or
// merger temp marker (".temp"), the extension, then optionally a partial
// suffix (".part", ".ytdl", ".part-Frag<N>", ".part-Frag<N>.part"). The
// extension is checked separately against isScratchExt.
var redownloadScratchRE = regexp.MustCompile(`^(redownload-[0-9]+-[0-9a-z]+)(?:\.f[0-9A-Za-z_-]+)?(?:\.temp)?(\.[0-9a-z]+)(?:\.part|\.ytdl|\.part-Frag[0-9]+(?:\.part)?)?$`)

// isScratchExt: the media types the importer recognizes, the converted
// thumbnail (.jpg) and the original-format thumbnails yt-dlp may leave.
func isScratchExt(ext string) bool {
	return importer.IsMediaExtension(ext) || ext == ".jpg" || slices.Contains(orphanThumbnailExts, ext)
}

// redownloadScratchStem returns the "redownload-<id>-<uid>" stem of name and
// true if name is a redownload scratch file as described above.
func redownloadScratchStem(name string) (string, bool) {
	m := redownloadScratchRE.FindStringSubmatch(name)
	if m == nil || !isScratchExt(m[2]) {
		return "", false
	}
	return m[1], true
}

// removeScratchFiles removes the regular files directly in dir that are
// redownload scratch files and, if stem is not empty, belong to that stem.
// Directories, symlinks and every other name are left alone. Best-effort:
// a failure is logged and the rest continue. Returns the count and bytes removed.
func removeScratchFiles(dir, stem string) (removed int, bytes int64) {
	entries, err := os.ReadDir(dir)
	if err != nil {
		if !os.IsNotExist(err) {
			log.Printf("queue: reading scratch directory %s failed: %v", dir, err)
		}
		return 0, 0
	}
	for _, e := range entries {
		name := e.Name()
		got, ok := redownloadScratchStem(name)
		if !ok || (stem != "" && got != stem) || !e.Type().IsRegular() {
			continue
		}
		var size int64
		if info, err := e.Info(); err == nil {
			size = info.Size()
		}
		if err := os.Remove(filepath.Join(dir, name)); err != nil {
			if !os.IsNotExist(err) {
				log.Printf("queue: removing redownload scratch file %s failed: %v", name, err)
			}
			continue
		}
		removed++
		bytes += size
	}
	return removed, bytes
}

// removeAbandonedScratch removes what a redownload run (partials.scratchStem
// set) left in its scratch directory. No stem, no directory: nothing happens.
func removeAbandonedScratch(p partialFiles) {
	if p.scratchStem == "" || p.dir == "" || strings.ContainsAny(p.scratchStem, `/\`) {
		return
	}
	removeScratchFiles(p.dir, p.scratchStem)
}

// SweepOrphanedRedownloadScratch removes every redownload scratch file left
// directly in mediaRoot's scratch directory. Call it at startup before the
// download workers start: then no redownload is running, so each such file is
// an orphan (a server stop mid-redownload keeps them on purpose). Other files
// (trim previews, thumbnail scratch), subdirectories and symlinks are never
// touched; a missing directory is fine. Best-effort: logs one line when
// anything was removed and never fails.
func SweepOrphanedRedownloadScratch(mediaRoot string) (removed int, bytes int64) {
	removed, bytes = removeScratchFiles(downloader.TrimTmpDir(mediaRoot), "")
	if removed > 0 {
		log.Printf("startup: removed %d orphaned redownload scratch file(s) (%d bytes)", removed, bytes)
	}
	return removed, bytes
}
