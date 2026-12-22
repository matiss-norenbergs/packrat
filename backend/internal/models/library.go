package models

import "time"

type LibraryItem struct {
	ID             int64
	DownloadID     *int64
	Title          string
	Filename       string
	Path           string // relative to MediaRoot
	CollectionID   *int64
	CollectionName *string
	Folder         string
	OriginalURL    *string
	VideoID        *string
	Uploader       *string
	Duration       *int
	Resolution     *string
	// MediaType is "video", "audio", or "image" — explicit rather than
	// inferred, since a ghost item (no file, no linked download) has neither
	// of the signals (Resolution, the linked download's own type) real items
	// are otherwise inferred from.
	MediaType           *string
	Thumbnail           *string
	ThumbnailSmallPath  *string // WebP derivative, relative to ImagesRoot
	ThumbnailMediumPath *string // WebP derivative, relative to ImagesRoot
	// WaveformPath is the generated peaks file (internal/waveform), relative
	// to ImagesRoot; nil when the item has none. Derived data: cleared
	// whenever the media file changes or goes away, and never exported.
	WaveformPath *string
	// Tiers are the lower-resolution copies the player can switch to (internal/tiers),
	// highest first. Derived data like the waveform: never exported.
	Tiers []Tier
	// MediaRevision counts replacements of the media file; see migration 000062.
	MediaRevision int64
	// ThumbnailWidth/Height are the ORIGINAL sidecar thumbnail's pixel
	// dimensions (not the small/medium derivative's) — probed once,
	// header-only, whenever the original is (re)written, so the frontend
	// never has to load an image client-side just to read its size.
	// Deliberately excluded from LibraryItemEntry (backup export).
	ThumbnailWidth  *int
	ThumbnailHeight *int
	// ThumbnailEnhancedMode is "upscale" or "sharpen" while the current
	// thumbnail is an AI-enhancement result, nil otherwise. thumbwrite.Replace
	// owns it. Only an enhancement run sets it from scratch; applying a gallery
	// copy that carries a mode restores it, and Revert restores the mode of the
	// original's gallery copy when the original was one. Every other thumbnail
	// change clears it. Never exported.
	ThumbnailEnhancedMode *string
	// ThumbnailGalleryID is the thumbnail_gallery row that IS the current
	// thumbnail (applied from, or saved as, a gallery image); nil when the
	// thumbnail is not a gallery image or is not known to be. Every thumbnail
	// writer clears it except applying a gallery image. Never exported.
	ThumbnailGalleryID *int64
	Description        *string
	ArtistID           *int64
	ArtistName         *string
	ReleaseYear        *int
	SequenceNumber     *int
	SeasonNumber       *int
	GenerateNFO        bool
	DownloadedAt       time.Time
	Status             string
	FileSizeBytes      *int64
	// PlaybackPositionSeconds/LastWatchedAt back the Browse page's "Continue
	// Watching" row — nil means never played (or played to completion and
	// cleared). Only meaningful for video; music playback never sets these.
	PlaybackPositionSeconds *int
	LastWatchedAt           *time.Time
	// DownloadSettings is WRITE-ONLY on this struct: Create and
	// CompleteGhostFromDownload store it, but Get/List/Query never load it
	// (the list queries stay as cheap as before). Read it with
	// LibraryRepo.DownloadSettings / DownloadSettingsByItem.
	DownloadSettings DownloadSettings
}

// DownloadSettings is the snapshot of the download settings a library item
// was fetched with (library.download_type / download_quality /
// download_audio_format), copied from the download when the item is tied to
// one. It outlives the download row, so Redownload and the backup export can
// reuse it after the download history is cleared. All nil = unknown (an
// import, a hand-made ghost, or an item whose download row was gone before
// the snapshot existed). Internal: never part of an API response.
type DownloadSettings struct {
	DownloadType *string
	Quality      *string
	AudioFormat  *string
}

// IsSet reports whether the snapshot holds a download type; the three are
// always written together, so a type means the snapshot is usable.
func (s DownloadSettings) IsSet() bool {
	return s.DownloadType != nil && *s.DownloadType != ""
}

// DownloadSettingsFrom copies d's type, quality and audio format.
func DownloadSettingsFrom(d *Download) DownloadSettings {
	downloadType, quality := d.DownloadType, d.Quality
	s := DownloadSettings{DownloadType: &downloadType, Quality: &quality}
	if d.AudioFormat != nil {
		format := *d.AudioFormat
		s.AudioFormat = &format
	}
	return s
}

// Tier is one lower-resolution copy of a video. Height is the tier (720: the
// SHORT side of the picture, so a portrait 720p copy is 720 wide); Width is
// the copy's actual pixel width.
type Tier struct {
	Height    int
	Width     int
	SizeBytes int64
}
