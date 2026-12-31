package api

import (
	"encoding/json"
	"fmt"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"

	"packrat/backend/internal/backup"
	"packrat/backend/internal/downloader"
	"packrat/backend/internal/models"
	"packrat/backend/internal/nfo"
	"packrat/backend/internal/queue"
	"packrat/backend/internal/repository"
	"packrat/backend/internal/strayfiles"
	"packrat/backend/internal/thumbnailenhance"
)

// isHTTPURL reports whether raw parses as an absolute http(s) URL with a
// host. The `url` binding tag alone accepts any scheme (file://, data:,
// etc.) since it only checks "this parses as a URL" — handlers that hand a
// request's URL field to yt-dlp call this afterward as a defense-in-depth
// check independent of whatever protocol allowlisting yt-dlp itself does.
func isHTTPURL(raw string) bool {
	u, err := url.Parse(raw)
	if err != nil {
		return false
	}
	return (u.Scheme == "http" || u.Scheme == "https") && u.Host != ""
}

type SetupRequest struct {
	Username string `json:"username" binding:"required"`
	Password string `json:"password" binding:"required,min=8"`
}

type LoginRequest struct {
	Username string `json:"username" binding:"required"`
	Password string `json:"password" binding:"required"`
}

// TwoFactorChallengeResponse is the password step's answer for an account with 2FA on: no cookie,
// no token — only a single-use challenge to complete at POST /auth/login/2fa.
type TwoFactorChallengeResponse struct {
	TwoFactorRequired bool   `json:"twoFactorRequired"`
	ChallengeToken    string `json:"challengeToken"`
	ExpiresInSeconds  int    `json:"expiresInSeconds"`
}

type Login2FARequest struct {
	ChallengeToken string `json:"challengeToken" binding:"required"`
	Code           string `json:"code"`
	RecoveryCode   string `json:"recoveryCode"`
}

type TwoFactorStatusResponse struct {
	Enabled                bool `json:"enabled"`
	RecoveryCodesRemaining int  `json:"recoveryCodesRemaining"`
}

type TwoFactorSetupResponse struct {
	Secret     string `json:"secret"`
	OtpauthURL string `json:"otpauthUrl"`
}

type TwoFactorEnableRequest struct {
	Password string `json:"password" binding:"required"`
	Code     string `json:"code" binding:"required"`
}

type TwoFactorDisableRequest struct {
	Password     string `json:"password" binding:"required"`
	Code         string `json:"code"`
	RecoveryCode string `json:"recoveryCode"`
}

type TwoFactorRegenerateRequest struct {
	Password string `json:"password" binding:"required"`
	Code     string `json:"code" binding:"required"`
}

type RecoveryCodesResponse struct {
	RecoveryCodes []string `json:"recoveryCodes"`
}

type SecurityNoticeResponse struct {
	FailedAttempts int     `json:"failedAttempts"`
	Since          string  `json:"since"`
	LastAttemptAt  *string `json:"lastAttemptAt"`
}

type AuthStatusResponse struct {
	SetupRequired bool `json:"setupRequired"`
	Authenticated bool `json:"authenticated"`
}

// TokenResponse carries the session token to the desktop client (see respondWithSession).
type TokenResponse struct {
	Token string `json:"token"`
}

// SessionResponse describes one signed-in device. ID is a non-secret handle, never the token.
type SessionResponse struct {
	ID         string `json:"id"`
	Client     string `json:"client"`
	IP         string `json:"ip"`
	UserAgent  string `json:"userAgent"`
	CreatedAt  string `json:"createdAt"`
	LastSeenAt string `json:"lastSeenAt"`
	Current    bool   `json:"current"`
}

type SessionsResponse struct {
	Sessions []SessionResponse `json:"sessions"`
}

// UserPreferencesResponse is the signed-in user's appearance preferences; both are always present.
type UserPreferencesResponse struct {
	Theme  string `json:"theme"`
	Accent string `json:"accent"`
}

// TableLayoutsResponse holds the signed-in user's saved table layouts by table id; each value is the
// canonical layout document (see models.TableLayout). An empty object when none are saved.
type TableLayoutsResponse struct {
	Layouts map[string]json.RawMessage `json:"layouts"`
}

type RevokeOthersResponse struct {
	Revoked int `json:"revoked"`
}

type ChangePasswordRequest struct {
	CurrentPassword string `json:"currentPassword" binding:"required"`
	NewPassword     string `json:"newPassword" binding:"required,min=8"`
}

type CreateDownloadRequest struct {
	URL          string `json:"url" binding:"required,url"`
	CollectionID *int64 `json:"collectionId"`
	Folder       string `json:"folder"`
	Filename     string `json:"filename"`
	DownloadType string `json:"downloadType" binding:"required,oneof=video audio image"`
	Quality      string `json:"quality"`
	AudioFormat  string `json:"audioFormat"`

	// Optional metadata overrides — when set, used instead of whatever
	// yt-dlp reports for that field once the download completes.
	Title          *string `json:"title"`
	ArtistID       *int64  `json:"artistId"`
	Year           *int    `json:"year"`
	SeasonNumber   *int    `json:"seasonNumber"`
	SequenceNumber *int    `json:"sequenceNumber"`
	// FilenamePrefix is combined with the effective title at completion
	// time to build the final filename — ignored if Filename is also set.
	FilenamePrefix *string `json:"filenamePrefix"`
	// FilenameTemplate is the newer, more general replacement for
	// FilenamePrefix (see internal/nametemplate) — takes priority over it,
	// but still loses to a literal Filename.
	FilenameTemplate *string `json:"filenameTemplate"`
	// Tags are applied to the resulting library item once the download
	// completes (tag names, created if missing) — currently only set by
	// the backup/library import flow (see ImportLibrary), which knows the
	// original item's tags but has no library_id yet to attach them to.
	Tags []string `json:"tags"`
	// GenerateNFO turns on the resulting library item's "Generate NFO"
	// toggle up front and writes its .nfo sidecar once the download
	// completes — the download-time equivalent of enabling it afterward via
	// the Edit dialog.
	GenerateNFO bool `json:"generateNfo"`

	// TargetLibraryItemID/OverwriteFields make this a redownload of an
	// existing library item rather than a new one — json:"-" so a public
	// POST /downloads client can never set them via the JSON body; only
	// RedownloadLibraryItem/RedownloadLibraryItemFromURL set them
	// internally before calling enqueueDownload.
	TargetLibraryItemID *int64   `json:"-"`
	OverwriteFields     []string `json:"-"`
	// GhostLibraryItemID makes the new download fill in an existing ghost
	// (a retry of a failed run) instead of creating a fresh one; json:"-"
	// for the same reason as TargetLibraryItemID.
	GhostLibraryItemID *int64 `json:"-"`
}

// RedownloadFromURLRequest is the body of POST
// /library/:id/redownload/from-url — the "Redownload from different URL"
// dialog's submit action.
type RedownloadFromURLRequest struct {
	URL string `json:"url" binding:"required,url"`
	// OverwriteFields is a subset of {"title","uploader","description",
	// "thumbnail","resolution","duration"} — validated against that
	// allowlist by the handler. OriginalURL/VideoID always update to the
	// new URL regardless of this list; they're identifiers, not optional
	// content.
	OverwriteFields []string `json:"overwriteFields"`
}

// RedownloadPreviewResponse is the "Redownload from different URL" dialog's
// right-hand preview — fetched metadata for a candidate URL, plus whether
// that URL already matches a *different* library item (Duplicate is nil if
// it matches nothing, or matches the item being redownloaded itself).
type RedownloadPreviewResponse struct {
	LibraryItemMetadataPreviewResponse
	Duplicate *DuplicateInfo `json:"duplicate"`
}

type PreviewDownloadRequest struct {
	URL string `json:"url" binding:"required,url"`
}

type PreviewDownloadResponse struct {
	Title      string  `json:"title"`
	Uploader   string  `json:"uploader"`
	UploadDate string  `json:"uploadDate"` // yt-dlp upload_date, YYYYMMDD; "" if unknown
	Duration   int     `json:"duration"`   // seconds, rounded from yt-dlp's float
	Thumbnail  string  `json:"thumbnail"`
	Resolution *string `json:"resolution"` // nil unless yt-dlp reported both width and height

	// Playlist fields — IsPlaylist is false and the rest are zero-valued for
	// a normal single-video URL. When true, the single-video fields above
	// are left zero-valued instead (there is no one "the video" to preview).
	IsPlaylist    bool   `json:"isPlaylist"`
	PlaylistTitle string `json:"playlistTitle,omitempty"`
	PlaylistCount int    `json:"playlistCount,omitempty"`

	// SingleVideoAvailable says whether "Only this video" (playlistMode
	// "current") is meaningful for the URL: always true for a non-playlist URL;
	// for a playlist URL true only when yt-dlp --no-playlist resolves it to one
	// video (watch?v=X&list=Y), false for a pure playlist link. Stays true when
	// that check itself fails, so it never blocks on a flaky second fetch.
	SingleVideoAvailable bool `json:"singleVideoAvailable"`

	// Duplicate is set only for a non-playlist URL that already matches a
	// library item by original URL or video ID; nil otherwise.
	Duplicate *DuplicateInfo `json:"duplicate"`
}

type DuplicateInfo struct {
	LibraryItemID int64   `json:"libraryItemId"`
	Title         string  `json:"title"`
	Thumbnail     *string `json:"thumbnail"`
	DownloadedAt  string  `json:"downloadedAt"`
	// Blurred is the library item privacy rule applied to the matched item (collection, artist,
	// tags); clients show its title hashed and hide its thumbnail.
	Blurred bool `json:"blurred"`
}

// toPreviewDownloadResponse builds the preview response from yt-dlp's
// metadata and (for a non-playlist URL) an already-performed duplicate
// lookup (already shaped and privacy-flagged) — dup is nil when none was found or attempted.
func toPreviewDownloadResponse(m *downloader.Metadata, dup *DuplicateInfo, singleVideoAvailable bool) PreviewDownloadResponse {
	if m.IsPlaylist() {
		return PreviewDownloadResponse{
			IsPlaylist:           true,
			PlaylistTitle:        m.Title,
			PlaylistCount:        len(m.Entries),
			SingleVideoAvailable: singleVideoAvailable,
		}
	}

	resp := PreviewDownloadResponse{
		Title:      m.Title,
		Uploader:   m.Uploader,
		UploadDate: m.UploadDate,
		Duration:   int(m.Duration),
		Thumbnail:  m.Thumbnail,

		SingleVideoAvailable: true,
	}
	if m.Width > 0 && m.Height > 0 {
		res := fmt.Sprintf("%dx%d", m.Width, m.Height)
		resp.Resolution = &res
	}
	resp.Duplicate = dup
	return resp
}

// LibraryItemMetadataPreviewResponse is the read-only "what's currently at
// the source URL" side of the Compare Metadata dialog — the same field set
// RefreshLibraryItemMetadata would overwrite the saved item with, but never
// written to the DB here.
type LibraryItemMetadataPreviewResponse struct {
	Title       string  `json:"title"`
	Uploader    string  `json:"uploader"`
	Duration    int     `json:"duration"`
	Description string  `json:"description"`
	Thumbnail   string  `json:"thumbnail"`
	Resolution  *string `json:"resolution"`
}

func toLibraryItemMetadataPreviewResponse(m *downloader.Metadata) LibraryItemMetadataPreviewResponse {
	resp := LibraryItemMetadataPreviewResponse{
		Title:       m.Title,
		Uploader:    m.Uploader,
		Duration:    int(m.Duration),
		Description: m.Description,
		Thumbnail:   m.Thumbnail,
	}
	if m.Width > 0 && m.Height > 0 {
		res := fmt.Sprintf("%dx%d", m.Width, m.Height)
		resp.Resolution = &res
	}
	return resp
}

type DownloadResponse struct {
	ID               int64   `json:"id"`
	URL              string  `json:"url"`
	CollectionID     *int64  `json:"collectionId"`
	CollectionName   *string `json:"collectionName"`
	Folder           string  `json:"folder"`
	Filename         string  `json:"filename"`
	DownloadType     string  `json:"downloadType"`
	Quality          string  `json:"quality"`
	AudioFormat      *string `json:"audioFormat"`
	Status           string  `json:"status"`
	Title            *string `json:"title"`
	Uploader         *string `json:"uploader"`
	Duration         *int    `json:"duration"`
	Thumbnail        *string `json:"thumbnail"`
	ErrorMessage     *string `json:"errorMessage"`
	CreatedAt        string  `json:"createdAt"`
	UpdatedAt        string  `json:"updatedAt"`
	CompletedAt      *string `json:"completedAt"`
	Percent          float64 `json:"percent"`
	SpeedBytesPerSec float64 `json:"speedBytesPerSec"`
	ETASeconds       int     `json:"etaSeconds"`
	DownloadedBytes  int64   `json:"downloadedBytes"`
	TotalBytes       int64   `json:"totalBytes"`
	Blurred          bool    `json:"blurred"`
}

func toDownloadResponse(d models.Download, live *queue.LiveProgress, blurred bool) DownloadResponse {
	resp := DownloadResponse{
		ID:             d.ID,
		URL:            d.URL,
		CollectionID:   d.CollectionID,
		CollectionName: d.CollectionName,
		Folder:         d.Folder,
		Filename:       d.Filename,
		DownloadType:   d.DownloadType,
		Quality:        d.Quality,
		AudioFormat:    d.AudioFormat,
		Status:         string(d.Status),
		Title:          d.Title,
		Uploader:       d.Uploader,
		Duration:       d.Duration,
		Thumbnail:      d.Thumbnail,
		ErrorMessage:   d.ErrorMessage,
		CreatedAt:      d.CreatedAt.Format(timeFormat),
		UpdatedAt:      d.UpdatedAt.Format(timeFormat),
		Blurred:        blurred,
	}
	if d.CompletedAt != nil {
		s := d.CompletedAt.Format(timeFormat)
		resp.CompletedAt = &s
	}
	if live != nil {
		resp.Percent = live.Percent
		resp.SpeedBytesPerSec = live.SpeedBytesPerSec
		resp.ETASeconds = live.ETASeconds
		resp.DownloadedBytes = live.DownloadedBytes
		resp.TotalBytes = live.TotalBytes
	} else if d.Status == models.StatusCompleted {
		resp.Percent = 100
	}
	return resp
}

const timeFormat = "2006-01-02T15:04:05Z07:00"

type LibraryItemResponse struct {
	ID                  int64   `json:"id"`
	DownloadID          *int64  `json:"downloadId"`
	Title               string  `json:"title"`
	Filename            string  `json:"filename"`
	Path                string  `json:"path"`
	CollectionID        *int64  `json:"collectionId"`
	CollectionName      *string `json:"collectionName"`
	Folder              string  `json:"folder"`
	OriginalURL         *string `json:"originalUrl"`
	Uploader            *string `json:"uploader"`
	Duration            *int    `json:"duration"`
	Resolution          *string `json:"resolution"`
	MediaType           *string `json:"mediaType"`
	Thumbnail           *string `json:"thumbnail"`
	ThumbnailSmallPath  *string `json:"thumbnailSmallPath"`
	ThumbnailMediumPath *string `json:"thumbnailMediumPath"`
	HasWaveform         bool    `json:"hasWaveform"`
	WaveformPath        *string `json:"waveformPath"` // cache key: changes on every regeneration
	// Tiers are the lower-resolution copies, highest first (never null).
	Tiers           []TierResponse `json:"tiers"`
	ThumbnailWidth  *int           `json:"thumbnailWidth"`
	ThumbnailHeight *int           `json:"thumbnailHeight"`
	// ThumbnailEnhancedMode is "upscale" or "sharpen" while the current
	// thumbnail is an AI-enhancement result; null otherwise.
	ThumbnailEnhancedMode *string `json:"thumbnailEnhancedMode"`
	// ThumbnailGalleryID is the thumbnail-gallery image that is the current
	// thumbnail; null when it is not a gallery image (or not known to be).
	ThumbnailGalleryID      *int64   `json:"thumbnailGalleryId"`
	Description             *string  `json:"description"`
	ArtistID                *int64   `json:"artistId"`
	ArtistName              *string  `json:"artistName"`
	Year                    *int     `json:"year"`
	SequenceNumber          *int     `json:"sequenceNumber"`
	SeasonNumber            *int     `json:"seasonNumber"`
	GenerateNFO             bool     `json:"generateNfo"`
	NFOExists               bool     `json:"nfoExists"`
	DownloadedAt            string   `json:"downloadedAt"`
	Status                  string   `json:"status"`
	Blurred                 bool     `json:"blurred"`
	FileSizeBytes           *int64   `json:"fileSizeBytes"`
	Tags                    []string `json:"tags"`
	PlaybackPositionSeconds *int     `json:"playbackPositionSeconds"`
	LastWatchedAt           *string  `json:"lastWatchedAt"`
	GalleryCount            int      `json:"galleryCount"`
	// ActiveDownloadID is the queued/running download currently filling this
	// item in (a ghost being downloaded, or a redownload); null when none.
	ActiveDownloadID *int64 `json:"activeDownloadId"`
	// GalleryPreview is only present in GET /api/library?include=galleryPreview, and
	// only for an item with a gallery image to preview: one other than the
	// current thumbnail (omitted otherwise).
	GalleryPreview *GalleryPreviewResponse `json:"galleryPreview,omitempty"`
}

// GalleryPreviewResponse is the Library Showcase card's slice of an item's gallery:
// up to 8 images of the set it shows (the favorites when there are any, else all
// images) in the gallery's default order, and Total, the size of that whole set.
type GalleryPreviewResponse struct {
	Images []GalleryPreviewImageResponse `json:"images"`
	Total  int                           `json:"total"`
}

// GalleryPreviewImageResponse is one preview image: the gallery image fields the
// card and its viewer need.
type GalleryPreviewImageResponse struct {
	ID               int64    `json:"id"`
	ImagePath        string   `json:"imagePath"`
	Width            *int     `json:"width"`
	Height           *int     `json:"height"`
	TimestampSeconds *float64 `json:"timestampSeconds"`
	IsFavorite       bool     `json:"isFavorite"`
}

func toGalleryPreviewResponse(p models.GalleryPreview) *GalleryPreviewResponse {
	images := make([]GalleryPreviewImageResponse, len(p.Images))
	for i, img := range p.Images {
		images[i] = GalleryPreviewImageResponse{ID: img.ID, ImagePath: img.ImagePath, Width: img.Width, Height: img.Height, TimestampSeconds: img.TimestampSeconds, IsFavorite: img.IsFavorite}
	}
	return &GalleryPreviewResponse{Images: images, Total: p.Total}
}

// UpdateLibraryProgressRequest is POST /library/:id/progress's body — a
// narrow, frequently-called endpoint (fired every few seconds during video
// playback) kept separate from UpdateLibraryItemRequest's general field-edit
// form.
type UpdateLibraryProgressRequest struct {
	PositionSeconds int `json:"positionSeconds" binding:"gte=0"`
}

// LibraryListResponse wraps GET /api/library's results — always a wrapper
// (not a bare array) whether or not pagination is active, so the shape is
// consistent regardless of query params. Total is the full match count
// (ignoring page/pageSize), used to build "Page X of Y" controls.
type LibraryListResponse struct {
	Items []LibraryItemResponse `json:"items"`
	Total int                   `json:"total"`
}

// LibraryFacetsResponse backs filter pickers that need every possible value
// across the whole library, independent of the current search/filter/page.
type LibraryFacetsResponse struct {
	Years []int `json:"years"`
}

// nfoSidecarExists reports whether the .nfo sidecar of the media file at
// relPath exists. An item without a file (relPath "") has none.
func nfoSidecarExists(mediaRoot, relPath string) bool {
	if relPath == "" {
		return false
	}
	_, err := os.Stat(nfo.SidecarPath(filepath.Join(mediaRoot, filepath.FromSlash(relPath))))
	return err == nil
}

// toLibraryItemResponse builds the API response for a library item. nfoExists
// says whether the item's .nfo sidecar is on disk — GenerateNFO only reflects
// whether the toggle is on, not whether a file is actually present (it can be
// turned off after generating, or deleted independently via the "Delete File"
// action while still on). The caller decides whether to stat the disk for it:
// see ItemResponder.Response (always) and Responses (only GenerateNFO items).
func toLibraryItemResponse(item models.LibraryItem, blurred bool, tags []string, galleryCount int, activeDownloadID *int64, nfoExists bool) LibraryItemResponse {
	if tags == nil {
		tags = []string{}
	}
	var lastWatchedAt *string
	if item.LastWatchedAt != nil {
		s := item.LastWatchedAt.Format(timeFormat)
		lastWatchedAt = &s
	}
	return LibraryItemResponse{
		ID:                      item.ID,
		DownloadID:              item.DownloadID,
		Title:                   item.Title,
		Filename:                item.Filename,
		Path:                    item.Path,
		CollectionID:            item.CollectionID,
		CollectionName:          item.CollectionName,
		Folder:                  item.Folder,
		OriginalURL:             item.OriginalURL,
		Uploader:                item.Uploader,
		Duration:                item.Duration,
		Resolution:              item.Resolution,
		MediaType:               item.MediaType,
		Thumbnail:               item.Thumbnail,
		ThumbnailSmallPath:      item.ThumbnailSmallPath,
		ThumbnailMediumPath:     item.ThumbnailMediumPath,
		HasWaveform:             item.WaveformPath != nil,
		WaveformPath:            item.WaveformPath,
		Tiers:                   toTierResponses(item.Tiers),
		ThumbnailWidth:          item.ThumbnailWidth,
		ThumbnailHeight:         item.ThumbnailHeight,
		ThumbnailEnhancedMode:   item.ThumbnailEnhancedMode,
		ThumbnailGalleryID:      item.ThumbnailGalleryID,
		Description:             item.Description,
		ArtistID:                item.ArtistID,
		ArtistName:              item.ArtistName,
		Year:                    item.ReleaseYear,
		SequenceNumber:          item.SequenceNumber,
		SeasonNumber:            item.SeasonNumber,
		GenerateNFO:             item.GenerateNFO,
		NFOExists:               nfoExists,
		DownloadedAt:            item.DownloadedAt.Format(timeFormat),
		Status:                  item.Status,
		Blurred:                 blurred,
		FileSizeBytes:           item.FileSizeBytes,
		Tags:                    tags,
		PlaybackPositionSeconds: item.PlaybackPositionSeconds,
		LastWatchedAt:           lastWatchedAt,
		GalleryCount:            galleryCount,
		ActiveDownloadID:        activeDownloadID,
	}
}

type UpdateLibraryItemRequest struct {
	Title       *string `json:"title"`
	Filename    *string `json:"filename"`
	Uploader    *string `json:"uploader"`
	Description *string `json:"description"`
	Duration    *int    `json:"duration"`
	Resolution  *string `json:"resolution"`
	// ArtistID: nil means "leave unchanged" (field omitted or absent), 0
	// means "clear the artist" — a real artist id is never 0 since
	// AUTOINCREMENT starts at 1, so 0 is an unambiguous sentinel for
	// explicit clearing within this partial-merge PATCH.
	ArtistID       *int64    `json:"artistId"`
	Year           *int      `json:"year"`
	SequenceNumber *int      `json:"sequenceNumber"`
	SeasonNumber   *int      `json:"seasonNumber"`
	GenerateNFO    *bool     `json:"generateNfo"`
	OriginalURL    *string   `json:"originalUrl"`
	Tags           *[]string `json:"tags"`
}

// BulkIDsRequest is the body of the id-list bulk endpoints added when the
// single-item endpoints were removed (downloads / history / subscriptions /
// backup bulk-delete, history bulk-retry): 1..maxBulkItems ids, duplicates
// silently dropped.
type BulkIDsRequest struct {
	IDs []int64 `json:"ids"`
}

// BulkSourceIDsRequest is the body of the subscription entry bulk-seen and
// bulk-unlink endpoints.
type BulkSourceIDsRequest struct {
	SourceIDs []string `json:"sourceIds"`
}

// BulkUpdatedResponse reports how many rows a bulk update really changed.
type BulkUpdatedResponse struct {
	Updated int `json:"updated"`
}

// BulkAddSubscriptionEntriesRequest is POST /api/subscriptions/:id/entries/bulk-add's
// body; Mode has the same values as AddSubscriptionEntryRequest.
type BulkAddSubscriptionEntriesRequest struct {
	SourceIDs []string `json:"sourceIds"`
	Mode      string   `json:"mode" binding:"required,oneof=ghost download"`
}

// BulkGalleryFavoriteRequest is the body of the gallery bulk-favorite endpoint.
type BulkGalleryFavoriteRequest struct {
	GalleryIDs []int64 `json:"galleryIds"`
	IsFavorite bool    `json:"isFavorite"`
}

// BulkGalleryDeleteRequest is the body of the gallery bulk-delete endpoint.
type BulkGalleryDeleteRequest struct {
	GalleryIDs []int64 `json:"galleryIds"`
}

// BulkUpdateLibraryItem is one entry of POST /api/library/bulk-update: the item
// id plus the partial-update body
// (nil = unchanged, artistId 0 clears the artist, ...).
type BulkUpdateLibraryItem struct {
	ID      int64                    `json:"id"`
	Changes UpdateLibraryItemRequest `json:"changes"`
}

// BulkUpdateLibraryItemsRequest is POST /api/library/bulk-update's body.
type BulkUpdateLibraryItemsRequest struct {
	Items []BulkUpdateLibraryItem `json:"items"`
}

// BulkAssignTagsRequest overwrites the tag set on every listed item — not a
// merge, matching the frontend's "assign tags" bulk-edit dialog, which warns
// the user about the overwrite up front rather than offering an add mode.
type BulkAssignTagsRequest struct {
	ItemIDs []int64  `json:"itemIds" binding:"required,min=1"`
	Tags    []string `json:"tags"`
}

// AddToCompareListRequest is POST /api/compare-list's body — a plain id
// list, same shape as BulkDeleteRequest but semantically an add rather than
// a delete.
type AddToCompareListRequest struct {
	ItemIDs []int64 `json:"itemIds" binding:"required,min=1"`
}

// BulkDeleteRequest is shared by the tags/artists/collections bulk-delete
// endpoints — all three delete by plain id list.
type BulkDeleteRequest struct {
	IDs []int64 `json:"ids" binding:"required,min=1"`
}

// BulkDeleteResponse reports how many ids were actually deleted. Skipped is
// only ever populated by collections bulk-delete — a selected collection
// whose child wasn't also selected in the same batch can't be deleted (see
// CollectionsRepo.Delete's ErrHasChildren); tags/artists never reject a
// delete for being "in use", so they have nothing to skip beyond an id
// that's already gone, which isn't worth surfacing.
type BulkDeleteResponse struct {
	Deleted int     `json:"deleted"`
	Skipped []int64 `json:"skipped,omitempty"`
}

// BulkDeleteLibraryItemsRequest mirrors DeleteLibraryItem's per-item
// semantics (see that handler) applied to a batch — DeleteFiles is a single
// flag for the whole batch, not per item.
type BulkDeleteLibraryItemsRequest struct {
	ItemIDs     []int64 `json:"itemIds" binding:"required,min=1"`
	DeleteFiles bool    `json:"deleteFiles"`
}

// BulkDeleteLibraryItemFilesRequest mirrors DeleteLibraryItemFile's
// per-item semantics applied to a batch — see BulkDeleteLibraryItemFiles.
type BulkDeleteLibraryItemFilesRequest struct {
	ItemIDs         []int64 `json:"itemIds" binding:"required,min=1"`
	DeleteThumbnail bool    `json:"deleteThumbnail"`
}

// BulkWaveformRequest is the body of the bulk generate and bulk delete
// waveform endpoints.
type BulkWaveformRequest struct {
	ItemIDs []int64 `json:"itemIds" binding:"required,min=1"`
}

// BulkDeleteNFORequest is the body of the bulk delete NFO endpoint.
// DisableGenerateNFO also turns each eligible item's "Generate NFO" toggle off.
type BulkDeleteNFORequest struct {
	ItemIDs            []int64 `json:"itemIds" binding:"required,min=1"`
	DisableGenerateNFO bool    `json:"disableGenerateNfo"`
}

// BulkDeleteNFOResponse counts what the bulk delete NFO endpoint did: sidecars
// removed, eligible items that had none, items skipped (no media file or an
// active download) and items whose toggle it turned off.
type BulkDeleteNFOResponse struct {
	Deleted      int `json:"deleted"`
	NoneFound    int `json:"noneFound"`
	Skipped      int `json:"skipped"`
	FlagDisabled int `json:"flagDisabled"`
}

// GenerateWaveformsResponse answers a single or bulk generate request. Reason
// is set only when a single item was skipped.
type GenerateWaveformsResponse struct {
	Queued            int    `json:"queued"`
	SkippedExisting   int    `json:"skippedExisting"`
	SkippedIneligible int    `json:"skippedIneligible"`
	Reason            string `json:"reason,omitempty"`
}

// BulkRedownloadLibraryItemsRequest is the "Download file(s)" bulk
// operation's body — one enqueueRedownload call per item, from each item's
// own OriginalURL. Items with no URL at all are silently skipped, same
// convention as every other bulk operation here.
type BulkRedownloadLibraryItemsRequest struct {
	ItemIDs []int64 `json:"itemIds" binding:"required,min=1"`
}

// BulkFetchLibraryThumbnailsRequest is the "Download thumbnail(s)" bulk
// operation's body — same URL-required, silently-skip-the-rest semantics as
// BulkRedownloadLibraryItemsRequest.
type BulkFetchLibraryThumbnailsRequest struct {
	ItemIDs []int64 `json:"itemIds" binding:"required,min=1"`
}

// BulkRedownloadResponse reports how many items were actually queued for
// download vs silently skipped (no source URL, item gone, or the queue
// itself rejected the job).
type BulkRedownloadResponse struct {
	Queued  int `json:"queued"`
	Skipped int `json:"skipped"`
	// SkippedDownloading is the part of Skipped that was left out because the
	// item has a queued/running download (a subset, not an addition).
	SkippedDownloading int `json:"skippedDownloading"`
}

// BulkAssignTagsResponse reports how many items got the new tag set; items
// with an active download are left out (Skipped == SkippedDownloading).
type BulkAssignTagsResponse struct {
	Updated            int `json:"updated"`
	Skipped            int `json:"skipped"`
	SkippedDownloading int `json:"skippedDownloading"`
}

// BulkDeleteLibraryItemFilesResponse reports how many items had their file
// removed; items with an active download are left out.
type BulkDeleteLibraryItemFilesResponse struct {
	Deleted            int `json:"deleted"`
	Skipped            int `json:"skipped"`
	SkippedDownloading int `json:"skippedDownloading"`
}

// BulkFetchThumbnailsResponse reports how many items actually got a new
// thumbnail vs silently skipped (no source URL, item gone, or the fetch
// itself failed — thumbnail fetch is already best-effort per-item, see
// fetchGhostThumbnail).
type BulkFetchThumbnailsResponse struct {
	Fetched int `json:"fetched"`
	Skipped int `json:"skipped"`
	// SkippedDownloading: the part of Skipped with an active download.
	SkippedDownloading int `json:"skippedDownloading"`
}

// MissingLibraryFileResponse is one item ScanMissingLibraryFiles found and
// converted to a ghost — just enough for the frontend's summary toast.
type MissingLibraryFileResponse struct {
	ID    int64  `json:"id"`
	Title string `json:"title"`
}

// ScanMissingLibraryFilesResponse reports how many items were checked and
// which ones (if any) had their file missing and got converted to ghosts.
type ScanMissingLibraryFilesResponse struct {
	Scanned int                          `json:"scanned"`
	Missing []MissingLibraryFileResponse `json:"missing"`
	// Unreadable counts items whose file could not be checked (a stat error other than "does not
	// exist": permissions, I/O error, stale network handle). They are left untouched.
	Unreadable int `json:"unreadable"`
}

// ScanMissingLibraryFilesRequest is the optional body of POST /api/library/scan-missing. Confirm
// lets a scan that would convert a large share of the library proceed (see the mass-clear guard).
type ScanMissingLibraryFilesRequest struct {
	Confirm bool `json:"confirm"`
}

// ThumbnailCandidateResponse is one of the candidate frames returned by
// GET /api/library/:id/thumbnail/candidates for the "choose from video"
// flow — the frontend shows all of them and POSTs back whichever
// imageBase64 the user picked, unchanged.
type ThumbnailCandidateResponse struct {
	TimestampSeconds float64 `json:"timestampSeconds"`
	ImageBase64      string  `json:"imageBase64"`
}

type SetLibraryThumbnailRequest struct {
	ImageBase64 string `json:"imageBase64" binding:"required"`
}

// SaveThumbnailToGalleryRequest is POST /library/:id/thumbnail/gallery's
// optional body — ImageBase64 empty (or the body omitted entirely) means
// "save a copy of the item's current active thumbnail"; a non-empty
// ImageBase64 saves those exact bytes instead, the "Choose from Video"
// dialog's per-frame save icon.
//
// TimestampSeconds, when set, records which point in the video the frame
// came from (picker candidates, frame-match results).
type SaveThumbnailToGalleryRequest struct {
	ImageBase64      string   `json:"imageBase64"`
	TimestampSeconds *float64 `json:"timestampSeconds"`
}

// ThumbnailGalleryImageResponse is one saved gallery image. ImagePath is
// relative to ImagesRoot — resolve via the frontend's imageUrl() helper,
// same convention as FrameMatchQueueItemResponse's FoundFramePath.
type ThumbnailGalleryImageResponse struct {
	ID               int64    `json:"id"`
	ImagePath        string   `json:"imagePath"`
	Width            *int     `json:"width"`
	Height           *int     `json:"height"`
	TimestampSeconds *float64 `json:"timestampSeconds"`
	IsFavorite       bool     `json:"isFavorite"`
	CreatedAt        string   `json:"createdAt"`
	// EnhancedMode is "upscale" or "sharpen" for a copy of an AI-enhanced thumbnail, else null.
	EnhancedMode *string `json:"enhancedMode"`
}

func toThumbnailGalleryImageResponse(img models.ThumbnailGalleryImage) ThumbnailGalleryImageResponse {
	return ThumbnailGalleryImageResponse{
		ID:               img.ID,
		ImagePath:        img.ImagePath,
		Width:            img.Width,
		Height:           img.Height,
		TimestampSeconds: img.TimestampSeconds,
		IsFavorite:       img.IsFavorite,
		CreatedAt:        img.CreatedAt.Format(time.RFC3339),
		EnhancedMode:     img.EnhancedMode,
	}
}

// StartFrameMatchRequest is POST /library/:id/thumbnail/match's body. Mode
// selects which image the video is scanned against: "url" re-fetches the
// item's source thumbnail fresh (not the possibly-missing stored copy —
// see StartFrameMatch's AVIF handling), "current" reads whatever thumbnail
// file the item has right now (including an enhanced one, since enhancement
// overwrites the same file in place).
type StartFrameMatchRequest struct {
	Mode string `json:"mode" binding:"required,oneof=url current"`
}

type StartFrameMatchResponse struct {
	JobID string `json:"jobId"`
}

// FrameMatchStatusResponse is GET /thumbnail-match/:jobId's body. State is
// "running", "done", or "error" — the result/score/image fields are only
// populated once State is "done", and Error only once State is "error".
type FrameMatchStatusResponse struct {
	State            string   `json:"state"`
	TimestampSeconds *float64 `json:"timestampSeconds,omitempty"`
	Score            *float64 `json:"score,omitempty"`
	ImageBase64      *string  `json:"imageBase64,omitempty"`
	// ReferenceImageBase64 is what the found frame was judged against — for
	// mode "url" this is the only copy of that image the frontend ever
	// sees, since the fetched-fresh source thumbnail is never persisted.
	ReferenceImageBase64 *string `json:"referenceImageBase64,omitempty"`
	Error                *string `json:"error,omitempty"`
}

// BulkFrameMatchRequest is the "Match from URL/Current Thumbnail" bulk
// action's body — the same two modes as StartFrameMatchRequest, applied to
// a set of items rather than one, processed as a background queue rather
// than a single held-open request.
type BulkFrameMatchRequest struct {
	ItemIds []int64 `json:"itemIds" binding:"required"`
	Mode    string  `json:"mode" binding:"required,oneof=url current"`
}

// BulkFrameMatchResponse reports how many of the requested items were
// actually enqueued — an item is skipped (not an error) if it's ineligible
// for the requested mode (no source URL, no current thumbnail) or is a
// ghost item with no video file. AlreadyQueued is a distinct reason: the
// item already has a row (any state) sitting in the queue, so re-enqueuing
// it would just waste a redundant scan.
type BulkFrameMatchResponse struct {
	Queued        int `json:"queued"`
	Skipped       int `json:"skipped"`
	AlreadyQueued int `json:"alreadyQueued"`
	// SkippedDownloading: the part of Skipped with an active download.
	SkippedDownloading int `json:"skippedDownloading"`
}

// FrameMatchQueueItemResponse is one row of GET /frame-match/queue — the
// "Frame Matching" page's working-queue view. FoundFramePath/
// ReferenceImagePath are relative to ImagesRoot (resolve via the frontend's
// imageUrl()), populated once State is "done".
type FrameMatchQueueItemResponse struct {
	ID                 int64    `json:"id"`
	LibraryItemID      int64    `json:"libraryItemId"`
	ItemTitle          string   `json:"itemTitle"`
	Mode               string   `json:"mode"`
	State              string   `json:"state"` // "queued" | "running" | "done" | "error"
	TimestampSeconds   *float64 `json:"timestampSeconds,omitempty"`
	Score              *float64 `json:"score,omitempty"`
	FoundFramePath     *string  `json:"foundFramePath,omitempty"`
	ReferenceImagePath *string  `json:"referenceImagePath,omitempty"`
	Error              *string  `json:"error,omitempty"`
}

type MoveLibraryItemRequest struct {
	CollectionID *int64 `json:"collectionId"`
	Folder       string `json:"folder"`
}

// TrimPreviewRequest is POST /library/:id/trim/preview's body. At least one
// of TrimStartSeconds/TrimEndSeconds must be set (validated in the
// handler) — nil means "don't trim that end".
type TrimPreviewRequest struct {
	TrimStartSeconds *float64 `json:"trimStartSeconds"`
	TrimEndSeconds   *float64 `json:"trimEndSeconds"`
}

// TrimPreviewResponse describes the generated preview file — PreviewPath is
// MediaRoot-relative, same shape as LibraryItemResponse.Path, so the client
// can build a playable URL with the existing mediaFileUrl() helper.
type TrimPreviewResponse struct {
	PreviewPath     string `json:"previewPath"`
	DurationSeconds int    `json:"durationSeconds"`
	FileSizeBytes   int64  `json:"fileSizeBytes"`
}

// TrimActionRequest is shared by POST /library/:id/trim/accept and
// POST /library/:id/trim/discard — both just need to know which preview
// file to act on.
type TrimActionRequest struct {
	PreviewPath string `json:"previewPath" binding:"required"`
}

// TrimFrameResponse is one decoded frame returned by
// GET /library/:id/trim/frames — the "browse every frame in a short window,
// click the exact one" mechanism the trim dialog uses to set a precise
// Start/End point without relying on the browser <video> element's own
// (not reliably frame-accurate) seeking.
type TrimFrameResponse struct {
	TimestampSeconds float64 `json:"timestampSeconds"`
	ImageBase64      string  `json:"imageBase64"`
}

type CreateCollectionRequest struct {
	Name                string  `json:"name" binding:"required"`
	ParentID            *int64  `json:"parentId"`
	RootPath            string  `json:"rootPath" binding:"required"`
	DefaultQuality      string  `json:"defaultQuality" binding:"omitempty,oneof=best 2160p 1440p 1080p 720p 480p 360p worst"`
	DefaultDownloadType string  `json:"defaultDownloadType" binding:"omitempty,oneof=video audio image"`
	FilenameTemplate    string  `json:"filenameTemplate"`
	IsPrivate           bool    `json:"isPrivate"`
	JellyfinLibraryID   *string `json:"jellyfinLibraryId"`
	SeasonNumber        *int    `json:"seasonNumber"`
	Year                *int    `json:"year"`
	SequenceMin         *int    `json:"sequenceMin"`
	SequenceMax         *int    `json:"sequenceMax"`
	ArtistID            *int64  `json:"artistId"`
	BrowseAsShow        bool    `json:"browseAsShow"`
}

// UpdateCollectionRequest is a merge: name and rootPath are required, every
// other field left out of the body keeps its stored value. The nullable
// fields use Optional so an explicit null clears them; the rest are pointers
// (nil = keep).
type UpdateCollectionRequest struct {
	Name                string           `json:"name" binding:"required"`
	RootPath            string           `json:"rootPath" binding:"required"`
	DefaultQuality      *string          `json:"defaultQuality"`
	DefaultDownloadType *string          `json:"defaultDownloadType"`
	FilenameTemplate    *string          `json:"filenameTemplate"`
	IsPrivate           *bool            `json:"isPrivate"`
	JellyfinLibraryID   Optional[string] `json:"jellyfinLibraryId"`
	SeasonNumber        Optional[int]    `json:"seasonNumber"`
	Year                Optional[int]    `json:"year"`
	SequenceMin         Optional[int]    `json:"sequenceMin"`
	SequenceMax         Optional[int]    `json:"sequenceMax"`
	ArtistID            Optional[int64]  `json:"artistId"`
	BrowseAsShow        *bool            `json:"browseAsShow"`
}

type SequenceGapResponse struct {
	Min     int   `json:"min"`
	Max     int   `json:"max"`
	Count   int   `json:"count"`
	Missing []int `json:"missing"`
}

type CollectionResponse struct {
	ID                   int64   `json:"id"`
	Name                 string  `json:"name"`
	ParentID             *int64  `json:"parentId"`
	RootPath             string  `json:"rootPath"`
	Path                 string  `json:"path"`
	DefaultQuality       string  `json:"defaultQuality"`
	DefaultDownloadType  string  `json:"defaultDownloadType"`
	FilenameTemplate     string  `json:"filenameTemplate"`
	IsPrivate            bool    `json:"isPrivate"`
	SeasonNumber         *int    `json:"seasonNumber"`
	Year                 *int    `json:"year"`
	SequenceMin          *int    `json:"sequenceMin"`
	SequenceMax          *int    `json:"sequenceMax"`
	ArtistID             *int64  `json:"artistId"`
	CoverImagePath       *string `json:"coverImagePath"`
	CoverImageSmallPath  *string `json:"coverImageSmallPath"`
	CoverImageMediumPath *string `json:"coverImageMediumPath"`
	BrowseAsShow         bool    `json:"browseAsShow"`
	ItemCount            int     `json:"itemCount"`
	// EffectiveIsPrivate and TotalItemCount account for inheritance down the
	// collection tree — IsPrivate/ItemCount above are this collection's own,
	// non-inherited flag and its own direct (non-rolled-up) item count,
	// which is what the tree UI and folder-view tiles want to show. These
	// two instead answer "does this collection (or an ancestor) mark it
	// private, and is there anything actually private under here at all" —
	// needed by the Library toolbar's reveal-all button, which otherwise
	// can't tell if there's any blurred content when a private *parent*
	// holds no items directly and its items live in unmarked children.
	EffectiveIsPrivate bool `json:"effectiveIsPrivate"`
	TotalItemCount     int  `json:"totalItemCount"`
	// GhostItemCount/TotalGhostItemCount are the ghost (no-file placeholder)
	// subset of ItemCount/TotalItemCount respectively — always <= their
	// counterpart, same direct-vs-rolled-up scoping.
	GhostItemCount      int `json:"ghostItemCount"`
	TotalGhostItemCount int `json:"totalGhostItemCount"`
	// SequenceGaps summarizes gaps in this collection's own items' sequence
	// numbers (same direct-only scope as ItemCount). Nil when there's
	// nothing to report — see LibraryRepo.SequenceGapsByCollection.
	SequenceGaps *SequenceGapResponse `json:"sequenceGaps"`
	// LatestItemThumbnailPath is the thumbnail of the most recently
	// downloaded item anywhere in this collection's subtree (rolled up the
	// same way TotalItemCount is) — Browse's fallback cover for a show/album
	// tile that has no explicit CoverImagePath set. Nil when the subtree has
	// no thumbnailed item at all.
	LatestItemThumbnailPath *string `json:"latestItemThumbnailPath"`
	JellyfinLibraryID       *string `json:"jellyfinLibraryId"`
	CreatedAt               string  `json:"createdAt"`
	UpdatedAt               string  `json:"updatedAt"`
}

type TagResponse struct {
	ID         int64  `json:"id"`
	Name       string `json:"name"`
	IsPrivate  bool   `json:"isPrivate"`
	CreatedAt  string `json:"createdAt"`
	UsageCount int    `json:"usageCount"`
}

type CreateTagRequest struct {
	Name      string `json:"name" binding:"required"`
	IsPrivate bool   `json:"isPrivate"`
}

type UpdateTagRequest struct {
	Name      string `json:"name" binding:"required"`
	IsPrivate bool   `json:"isPrivate"`
}

func toTagResponse(t models.TagWithCount) TagResponse {
	return TagResponse{
		ID:         t.ID,
		Name:       t.Name,
		IsPrivate:  t.IsPrivate,
		CreatedAt:  t.CreatedAt.Format(timeFormat),
		UsageCount: t.UsageCount,
	}
}

type ArtistResponse struct {
	ID                int64   `json:"id"`
	Name              string  `json:"name"`
	SelectedImagePath *string `json:"selectedImagePath"`
	// Birthday is a date-only string ("2006-01-02"), nil when unset.
	Birthday *string `json:"birthday"`
	// IsPrivate is the raw flag; the frontend only acts on it while the
	// privacy master switch is on.
	IsPrivate  bool   `json:"isPrivate"`
	CreatedAt  string `json:"createdAt"`
	UsageCount int    `json:"usageCount"`
}

type CreateArtistRequest struct {
	Name      string  `json:"name" binding:"required"`
	Birthday  *string `json:"birthday"`
	IsPrivate bool    `json:"isPrivate"`
}

type UpdateArtistRequest struct {
	Name     string  `json:"name" binding:"required"`
	Birthday *string `json:"birthday"`
	// IsPrivate nil (field omitted) means "leave unchanged".
	IsPrivate *bool `json:"isPrivate"`
}

func toArtistResponse(a models.ArtistWithCount) ArtistResponse {
	return ArtistResponse{
		ID:                a.ID,
		Name:              a.Name,
		SelectedImagePath: a.SelectedImagePath,
		Birthday:          a.Birthday,
		IsPrivate:         a.IsPrivate,
		CreatedAt:         a.CreatedAt.Format(timeFormat),
		UsageCount:        a.UsageCount,
	}
}

// ArtistImageResponse is one entry in an artist's image gallery.
type ArtistImageResponse struct {
	ID           int64  `json:"id"`
	RelativePath string `json:"relativePath"`
	CreatedAt    string `json:"createdAt"`
}

func toArtistImageResponse(img models.ArtistImage) ArtistImageResponse {
	return ArtistImageResponse{
		ID:           img.ID,
		RelativePath: img.RelativePath,
		CreatedAt:    img.CreatedAt.Format(timeFormat),
	}
}

// ArtistImageCandidateResponse is a suggested image the frontend can offer
// to copy into an artist's gallery — sourced from that artist's library
// items' thumbnails, not yet copied anywhere. RelPath is relative to
// MediaRoot, resolved into a URL client-side the same way LibraryItem
// thumbnails already are (via mediaFileUrl()).
type ArtistImageCandidateResponse struct {
	RelPath string `json:"relPath"`
}

// SetArtistImageRequest adds one image to an artist's gallery from exactly
// one of two sources: SourceRelPath copies an existing file already on disk
// under MediaRoot (e.g. a candidate from ThumbnailsByArtist), or
// ImageBase64+Filename is a fresh browser upload — mirrors
// SetLibraryThumbnailRequest's base64 pattern since this codebase has no
// multipart upload anywhere.
type SetArtistImageRequest struct {
	SourceRelPath *string `json:"sourceRelPath"`
	ImageBase64   *string `json:"imageBase64"`
	Filename      *string `json:"filename"`
}

// CollectionCoverCandidateResponse is a suggested cover image found by
// scanning the collection's own resolved folder, full depth.
type CollectionCoverCandidateResponse struct {
	RelPath string `json:"relPath"`
}

// SetCollectionCoverRequest sets a collection's cover from exactly one of
// two sources — same dual-mode shape as SetArtistImageRequest.
type SetCollectionCoverRequest struct {
	SourceRelPath *string `json:"sourceRelPath"`
	ImageBase64   *string `json:"imageBase64"`
	Filename      *string `json:"filename"`
}

type SettingsResponse struct {
	DownloadDirectory           string   `json:"downloadDirectory"`
	MaxConcurrentDownloads      int      `json:"maxConcurrentDownloads"`
	MaxConcurrentTranscodes     int      `json:"maxConcurrentTranscodes"`
	DownloadTimeoutMinutes      int      `json:"downloadTimeoutMinutes"`
	DefaultQuality              string   `json:"defaultQuality"`
	DefaultDownloadType         string   `json:"defaultDownloadType"`
	ImportIgnoredFolders        []string `json:"importIgnoredFolders"`
	HistoryAnonymizeURLs        bool     `json:"historyAnonymizeUrls"`
	HistoryRetentionDays        int      `json:"historyRetentionDays"`
	DownloadLogRetentionDays    int      `json:"downloadLogRetentionDays"`
	LibraryView                 string   `json:"libraryView"`
	LibraryMode                 string   `json:"libraryMode"`
	LibraryPaginationEnabled    bool     `json:"libraryPaginationEnabled"`
	LibraryPageSize             int      `json:"libraryPageSize"`
	DashboardHiddenWidgets      []string `json:"dashboardHiddenWidgets"`
	ThumbnailFrameCount         int      `json:"thumbnailFrameCount"`
	ThumbnailFrameRangeLow      int      `json:"thumbnailFrameRangeLow"`
	ThumbnailFrameRangeHigh     int      `json:"thumbnailFrameRangeHigh"`
	ImageConvertFormat          string   `json:"imageConvertFormat"`
	PrivacyEnabled              bool     `json:"privacyEnabled"`
	PrivacyBlurStrength         string   `json:"privacyBlurStrength"`
	BrowseIgnorePrivacy         bool     `json:"browseIgnorePrivacy"`
	SkipDownloadPreview         bool     `json:"skipDownloadPreview"`
	JellyfinEnabled             bool     `json:"jellyfinEnabled"`
	JellyfinURL                 string   `json:"jellyfinUrl"`
	JellyfinAPIKey              string   `json:"jellyfinApiKey"`
	JellyfinRefreshMode         string   `json:"jellyfinRefreshMode"`
	LibraryAutoplay             bool     `json:"libraryAutoplay"`
	ImageCacheLong              bool     `json:"imageCacheLong"`
	YtdlpCookiesBrowser         string   `json:"ytdlpCookiesBrowser"`
	YtdlpCookiesProfile         string   `json:"ytdlpCookiesProfile"`
	YtdlpCookiesFile            string   `json:"ytdlpCookiesFile"`
	YtdlpProxy                  string   `json:"ytdlpProxy"`
	YtdlpRateLimit              string   `json:"ytdlpRateLimit"`
	YtdlpRetries                int      `json:"ytdlpRetries"`
	AutoBackupIntervalHours     int      `json:"autoBackupIntervalHours"`
	BackupRetentionCount        int      `json:"backupRetentionCount"`
	ResolutionTierMediumEnabled bool     `json:"resolutionTierMediumEnabled"`
	ResolutionThresholdLow      int      `json:"resolutionThresholdLow"`
	ResolutionThresholdHigh     int      `json:"resolutionThresholdHigh"`

	ThumbnailResolutionTierMediumEnabled bool `json:"thumbnailResolutionTierMediumEnabled"`
	ThumbnailResolutionThresholdLow      int  `json:"thumbnailResolutionThresholdLow"`
	ThumbnailResolutionThresholdHigh     int  `json:"thumbnailResolutionThresholdHigh"`

	// Feature toggles (Settings → Features); each defaults to true.
	FeatureSubscriptionsEnabled bool `json:"featureSubscriptionsEnabled"`
	FeatureFrameMatchingEnabled bool `json:"featureFrameMatchingEnabled"`
	FeatureCompareListEnabled   bool `json:"featureCompareListEnabled"`
	FeatureFileImportEnabled    bool `json:"featureFileImportEnabled"`

	// System log (Settings → History): the on/off switch (defaults to true) and how many of the
	// newest events are kept (0 = Unlimited).
	FeatureSystemEventsEnabled bool `json:"featureSystemEventsEnabled"`
	SystemEventsRetentionCount int  `json:"systemEventsRetentionCount"`

	ThumbnailEnhancementEnabled  bool   `json:"thumbnailEnhancementEnabled"`
	ThumbnailEnhancementURL      string `json:"thumbnailEnhancementUrl"`
	ThumbnailEnhancementUsername string `json:"thumbnailEnhancementUsername"`
	ThumbnailEnhancementPassword string `json:"thumbnailEnhancementPassword"`
	ThumbnailEnhancementUpscaler string `json:"thumbnailEnhancementUpscaler"`
	// ThumbnailEnhancementSharpenUpscaler is "" while Sharpen follows the Upscale model.
	ThumbnailEnhancementSharpenUpscaler string `json:"thumbnailEnhancementSharpenUpscaler"`
	ThumbnailEnhancementMinDim          int    `json:"thumbnailEnhancementMinDim"`
	ThumbnailEnhancementFactor          int    `json:"thumbnailEnhancementFactor"`
	ThumbnailEnhancementTargetMode      string `json:"thumbnailEnhancementTargetMode"`
	ThumbnailEnhancementTargetDim       int    `json:"thumbnailEnhancementTargetDim"`
	ThumbnailEnhancementScheduleEnabled bool   `json:"thumbnailEnhancementScheduleEnabled"`
	ThumbnailEnhancementRetentionDays   int    `json:"thumbnailEnhancementRetentionDays"`
	ThumbnailEnhancementAutoApprove     bool   `json:"thumbnailEnhancementAutoApprove"`
	ThumbnailEnhancementAutoOnDownload  bool   `json:"thumbnailEnhancementAutoOnDownload"`
	ThumbnailEnhancementMaxPerSweep     int    `json:"thumbnailEnhancementMaxPerSweep"`
}

type UpdateSettingsRequest struct {
	MaxConcurrentDownloads      *int      `json:"maxConcurrentDownloads" binding:"omitempty,min=1"`
	MaxConcurrentTranscodes     *int      `json:"maxConcurrentTranscodes" binding:"omitempty,min=1"`
	DownloadTimeoutMinutes      *int      `json:"downloadTimeoutMinutes" binding:"omitempty,min=0"`
	DefaultQuality              *string   `json:"defaultQuality"`
	DefaultDownloadType         *string   `json:"defaultDownloadType"`
	ImportIgnoredFolders        *[]string `json:"importIgnoredFolders"`
	HistoryAnonymizeURLs        *bool     `json:"historyAnonymizeUrls"`
	HistoryRetentionDays        *int      `json:"historyRetentionDays" binding:"omitempty,min=0"`
	DownloadLogRetentionDays    *int      `json:"downloadLogRetentionDays" binding:"omitempty,min=0"`
	LibraryView                 *string   `json:"libraryView"`
	LibraryMode                 *string   `json:"libraryMode"`
	LibraryPaginationEnabled    *bool     `json:"libraryPaginationEnabled"`
	LibraryPageSize             *int      `json:"libraryPageSize" binding:"omitempty,min=1"`
	DashboardHiddenWidgets      *[]string `json:"dashboardHiddenWidgets"`
	ThumbnailFrameCount         *int      `json:"thumbnailFrameCount" binding:"omitempty,oneof=2 4 6 8 12 24"`
	ThumbnailFrameRangeLow      *int      `json:"thumbnailFrameRangeLow"`
	ThumbnailFrameRangeHigh     *int      `json:"thumbnailFrameRangeHigh"`
	ImageConvertFormat          *string   `json:"imageConvertFormat"`
	PrivacyEnabled              *bool     `json:"privacyEnabled"`
	PrivacyBlurStrength         *string   `json:"privacyBlurStrength"`
	BrowseIgnorePrivacy         *bool     `json:"browseIgnorePrivacy"`
	SkipDownloadPreview         *bool     `json:"skipDownloadPreview"`
	JellyfinEnabled             *bool     `json:"jellyfinEnabled"`
	JellyfinURL                 *string   `json:"jellyfinUrl"`
	JellyfinAPIKey              *string   `json:"jellyfinApiKey"`
	JellyfinRefreshMode         *string   `json:"jellyfinRefreshMode"`
	LibraryAutoplay             *bool     `json:"libraryAutoplay"`
	ImageCacheLong              *bool     `json:"imageCacheLong"`
	YtdlpCookiesBrowser         *string   `json:"ytdlpCookiesBrowser"`
	YtdlpCookiesProfile         *string   `json:"ytdlpCookiesProfile"`
	YtdlpCookiesFile            *string   `json:"ytdlpCookiesFile"`
	YtdlpProxy                  *string   `json:"ytdlpProxy"`
	YtdlpRateLimit              *string   `json:"ytdlpRateLimit"`
	YtdlpRetries                *int      `json:"ytdlpRetries" binding:"omitempty,min=0"`
	AutoBackupIntervalHours     *int      `json:"autoBackupIntervalHours" binding:"omitempty,oneof=0 6 12 24 72 168"`
	BackupRetentionCount        *int      `json:"backupRetentionCount" binding:"omitempty,min=0"`
	ResolutionTierMediumEnabled *bool     `json:"resolutionTierMediumEnabled"`
	ResolutionThresholdLow      *int      `json:"resolutionThresholdLow" binding:"omitempty,oneof=480 720 1080 1440 2160 4320"`
	ResolutionThresholdHigh     *int      `json:"resolutionThresholdHigh" binding:"omitempty,oneof=480 720 1080 1440 2160 4320"`

	ThumbnailResolutionTierMediumEnabled *bool `json:"thumbnailResolutionTierMediumEnabled"`
	ThumbnailResolutionThresholdLow      *int  `json:"thumbnailResolutionThresholdLow" binding:"omitempty,oneof=480 720 1080 1440 2160 4320"`
	ThumbnailResolutionThresholdHigh     *int  `json:"thumbnailResolutionThresholdHigh" binding:"omitempty,oneof=480 720 1080 1440 2160 4320"`

	FeatureSubscriptionsEnabled *bool `json:"featureSubscriptionsEnabled"`
	FeatureFrameMatchingEnabled *bool `json:"featureFrameMatchingEnabled"`
	FeatureCompareListEnabled   *bool `json:"featureCompareListEnabled"`
	FeatureFileImportEnabled    *bool `json:"featureFileImportEnabled"`
	FeatureSystemEventsEnabled  *bool `json:"featureSystemEventsEnabled"`
	SystemEventsRetentionCount  *int  `json:"systemEventsRetentionCount" binding:"omitempty,min=0"`

	ThumbnailEnhancementEnabled         *bool   `json:"thumbnailEnhancementEnabled"`
	ThumbnailEnhancementURL             *string `json:"thumbnailEnhancementUrl"`
	ThumbnailEnhancementUsername        *string `json:"thumbnailEnhancementUsername"`
	ThumbnailEnhancementPassword        *string `json:"thumbnailEnhancementPassword"`
	ThumbnailEnhancementUpscaler        *string `json:"thumbnailEnhancementUpscaler"`
	ThumbnailEnhancementSharpenUpscaler *string `json:"thumbnailEnhancementSharpenUpscaler"`
	ThumbnailEnhancementMinDim          *int    `json:"thumbnailEnhancementMinDim" binding:"omitempty,min=1"`
	ThumbnailEnhancementFactor          *int    `json:"thumbnailEnhancementFactor" binding:"omitempty,min=1"`
	ThumbnailEnhancementTargetMode      *string `json:"thumbnailEnhancementTargetMode"`
	ThumbnailEnhancementTargetDim       *int    `json:"thumbnailEnhancementTargetDim" binding:"omitempty,min=1"`
	ThumbnailEnhancementScheduleEnabled *bool   `json:"thumbnailEnhancementScheduleEnabled"`
	ThumbnailEnhancementRetentionDays   *int    `json:"thumbnailEnhancementRetentionDays" binding:"omitempty,min=0"`
	ThumbnailEnhancementAutoApprove     *bool   `json:"thumbnailEnhancementAutoApprove"`
	ThumbnailEnhancementAutoOnDownload  *bool   `json:"thumbnailEnhancementAutoOnDownload"`
	ThumbnailEnhancementMaxPerSweep     *int    `json:"thumbnailEnhancementMaxPerSweep" binding:"omitempty,min=1"`
}

func toCollectionResponse(c models.Collection, path string, itemCount int, effectiveIsPrivate bool, totalItemCount int, ghostItemCount int, totalGhostItemCount int, latestItemThumbnailPath *string, sequenceGap *SequenceGapResponse) CollectionResponse {
	return CollectionResponse{
		ID:                      c.ID,
		Name:                    c.Name,
		ParentID:                c.ParentID,
		RootPath:                c.RootPath,
		Path:                    path,
		DefaultQuality:          c.DefaultQuality,
		DefaultDownloadType:     c.DefaultDownloadType,
		FilenameTemplate:        c.FilenameTemplate,
		IsPrivate:               c.IsPrivate,
		SeasonNumber:            c.SeasonNumber,
		Year:                    c.Year,
		SequenceMin:             c.SequenceMin,
		SequenceMax:             c.SequenceMax,
		ArtistID:                c.ArtistID,
		CoverImagePath:          c.CoverImagePath,
		CoverImageSmallPath:     c.CoverImageSmallPath,
		CoverImageMediumPath:    c.CoverImageMediumPath,
		BrowseAsShow:            c.BrowseAsShow,
		ItemCount:               itemCount,
		EffectiveIsPrivate:      effectiveIsPrivate,
		TotalItemCount:          totalItemCount,
		GhostItemCount:          ghostItemCount,
		TotalGhostItemCount:     totalGhostItemCount,
		SequenceGaps:            sequenceGap,
		LatestItemThumbnailPath: latestItemThumbnailPath,
		JellyfinLibraryID:       c.JellyfinLibrary,
		CreatedAt:               c.CreatedAt.Format(timeFormat),
		UpdatedAt:               c.UpdatedAt.Format(timeFormat),
	}
}

// totalItemCounts sums each collection's own direct item count together
// with every descendant's, so an organizational parent collection (no items
// placed directly on it) still reports whether there's anything under it at
// all. Same memoized-recursion shape as effectivePrivacyMap/collectionPaths.
func totalItemCounts(cols []models.Collection, direct map[int64]int) map[int64]int {
	children := make(map[int64][]int64, len(cols))
	for _, c := range cols {
		if c.ParentID != nil {
			children[*c.ParentID] = append(children[*c.ParentID], c.ID)
		}
	}
	totals := make(map[int64]int, len(cols))
	var sum func(id int64) int
	sum = func(id int64) int {
		if v, ok := totals[id]; ok {
			return v
		}
		total := direct[id]
		for _, childID := range children[id] {
			total += sum(childID)
		}
		totals[id] = total
		return total
	}
	for _, c := range cols {
		sum(c.ID)
	}
	return totals
}

// rollupLatestThumbnails resolves, per collection, the thumbnail of the most
// recently downloaded item anywhere in its subtree — same memoized-recursion
// shape as totalItemCounts, but keeping whichever of "this collection's own
// direct latest" and "each child's already-rolled-up latest" has the newer
// DownloadedAt, rather than summing. A collection with no thumbnailed item
// anywhere under it (including itself) is simply absent from the result.
func rollupLatestThumbnails(cols []models.Collection, direct map[int64]repository.LatestThumbnail) map[int64]string {
	children := make(map[int64][]int64, len(cols))
	for _, c := range cols {
		if c.ParentID != nil {
			children[*c.ParentID] = append(children[*c.ParentID], c.ID)
		}
	}
	resolved := make(map[int64]*repository.LatestThumbnail, len(cols))
	var resolve func(id int64) *repository.LatestThumbnail
	resolve = func(id int64) *repository.LatestThumbnail {
		if v, ok := resolved[id]; ok {
			return v
		}
		var best *repository.LatestThumbnail
		if d, ok := direct[id]; ok {
			d := d
			best = &d
		}
		for _, childID := range children[id] {
			if childBest := resolve(childID); childBest != nil && (best == nil || childBest.DownloadedAt.After(best.DownloadedAt)) {
				best = childBest
			}
		}
		resolved[id] = best
		return best
	}
	out := make(map[int64]string, len(cols))
	for _, c := range cols {
		if best := resolve(c.ID); best != nil {
			out[c.ID] = best.Thumbnail
		}
	}
	return out
}

// effectivePrivacyMap builds, for every collection in cols, whether it or
// any ancestor is marked private — using the same in-memory memoized-
// recursion shape as collectionPaths, so it costs O(N) total for list
// responses that have already fetched the full collections list.
func effectivePrivacyMap(cols []models.Collection) map[int64]bool {
	byID := make(map[int64]models.Collection, len(cols))
	for _, c := range cols {
		byID[c.ID] = c
	}
	private := make(map[int64]bool, len(cols))
	var resolve func(id int64) bool
	resolve = func(id int64) bool {
		if v, ok := private[id]; ok {
			return v
		}
		c := byID[id]
		v := c.IsPrivate
		if !v && c.ParentID != nil {
			v = resolve(*c.ParentID)
		}
		private[id] = v
		return v
	}
	for _, c := range cols {
		resolve(c.ID)
	}
	return private
}

// collectionPaths builds a full path (e.g. "Shows/Anime") for every
// collection in cols by walking each one's parent_id chain using an
// in-memory id->Collection map built once, so this costs O(N) total instead
// of O(N * depth) database round trips.
func collectionPaths(cols []models.Collection) map[int64]string {
	byID := make(map[int64]models.Collection, len(cols))
	for _, c := range cols {
		byID[c.ID] = c
	}
	paths := make(map[int64]string, len(cols))
	var resolve func(id int64) string
	resolve = func(id int64) string {
		if p, ok := paths[id]; ok {
			return p
		}
		c := byID[id]
		if c.ParentID == nil {
			paths[id] = c.RootPath
		} else {
			paths[id] = path.Join(resolve(*c.ParentID), c.RootPath)
		}
		return paths[id]
	}
	for _, c := range cols {
		resolve(c.ID)
	}
	return paths
}

type HistoryResponse struct {
	ID           int64   `json:"id"`
	DownloadID   *int64  `json:"downloadId"`
	URL          string  `json:"url"`
	Title        *string `json:"title"`
	Thumbnail    *string `json:"thumbnail"`
	Status       string  `json:"status"`
	ErrorMessage *string `json:"errorMessage"`
	CreatedAt    string  `json:"createdAt"`
}

// toHistoryResponse builds the API response for a history row. When
// anonymize is true, url is replaced with a hash placeholder (see
// anonymizeURL) and title/thumbnail are nulled out too — otherwise a
// completed download's title (e.g. "Me at the zoo") would still give away
// exactly what was downloaded even with the URL hidden.
func toHistoryResponse(h models.History, anonymize bool) HistoryResponse {
	resp := HistoryResponse{
		ID:           h.ID,
		DownloadID:   h.DownloadID,
		URL:          h.URL,
		Title:        h.Title,
		Thumbnail:    h.Thumbnail,
		Status:       h.Status,
		ErrorMessage: redactedPtr(h.ErrorMessage),
		CreatedAt:    h.CreatedAt.Format(timeFormat),
	}
	if anonymize {
		resp.URL = anonymizeURL(h.URL)
		resp.Title = nil
		resp.Thumbnail = nil
		resp.ErrorMessage = redactedPtr(anonymizedPtr(h.ErrorMessage, h.URL, h.VideoID))
	}
	return resp
}

type LogEntryResponse struct {
	ID           int64   `json:"id"`
	Title        *string `json:"title"`
	URL          string  `json:"url"`
	Status       string  `json:"status"`
	YtDlpCommand *string `json:"ytdlpCommand"`
	ExitCode     *int    `json:"exitCode"`
	StdoutTail   *string `json:"stdoutTail"`
	StderrTail   *string `json:"stderrTail"`
	RetryCount   int     `json:"retryCount"`
	ErrorMessage *string `json:"errorMessage"`
	CreatedAt    string  `json:"createdAt"`
	CompletedAt  *string `json:"completedAt"`
}

// toLogEntryResponse builds the API response for a logs row. When anonymize
// is true, url is replaced with a hash placeholder (see anonymizeURL) and
// title is nulled out too, matching History's anonymization behavior.
func toLogEntryResponse(d models.Download, anonymize bool) LogEntryResponse {
	resp := LogEntryResponse{
		ID:           d.ID,
		Title:        d.Title,
		URL:          d.URL,
		Status:       string(d.Status),
		YtDlpCommand: redactedCommandPtr(d.YtDlpCommand),
		ExitCode:     d.ExitCode,
		StdoutTail:   redactedPtr(d.StdoutTail),
		StderrTail:   redactedPtr(d.StderrTail),
		RetryCount:   d.RetryCount,
		ErrorMessage: redactedPtr(d.ErrorMessage),
		CreatedAt:    d.CreatedAt.Format(timeFormat),
	}
	if d.CompletedAt != nil {
		s := d.CompletedAt.Format(timeFormat)
		resp.CompletedAt = &s
	}
	if anonymize {
		resp.URL = anonymizeURL(d.URL)
		resp.Title = nil
		// The command line, output tails and error text all repeat the URL (or its video id).
		resp.YtDlpCommand = nil
		resp.StdoutTail = nil
		resp.StderrTail = nil
		resp.ErrorMessage = redactedPtr(anonymizedPtr(d.ErrorMessage, d.URL, d.VideoID))
	}
	return resp
}

// redactedPtr masks URL credentials in a stored free-text field.
func redactedPtr(s *string) *string {
	if s == nil {
		return nil
	}
	r := downloader.RedactText(*s)
	return &r
}

// redactedCommandPtr masks credentials and private paths in a stored yt-dlp command line,
// covering rows written before the command was redacted at build time.
func redactedCommandPtr(s *string) *string {
	if s == nil {
		return nil
	}
	r := downloader.RedactCommand(*s)
	return &r
}

// minVideoIDLen keeps a very short id from mangling unrelated words in a message.
const minVideoIDLen = 4

// minDerivedTokenLen is the shortest URL-derived token (path segment or query value) that is
// masked in a message; shorter ones are too likely to match ordinary words.
const minDerivedTokenLen = 6

// nonIdentifierTokens are common words that are not identifiers and must stay readable.
var nonIdentifierTokens = map[string]bool{
	"watch": true, "playlist": true, "playlists": true, "videos": true, "video": true,
	"embed": true, "shorts": true, "channel": true, "channels": true, "download": true,
	"downloads": true, "destination": true, "https": true, "http": true,
}

// extractorPrefixRe matches yt-dlp's "[extractor] <token>:" message prefix.
var extractorPrefixRe = regexp.MustCompile(`(\[[A-Za-z0-9:_-]+\] )([^\s:]+):`)

// urlDerivedTokens returns identifiers taken from the URL itself (path segments and query
// values), longest first, so a token containing another is replaced before the shorter one.
func urlDerivedTokens(rawURL string) []string {
	u, err := url.Parse(rawURL)
	if err != nil {
		return nil
	}
	host := strings.ToLower(u.Hostname())
	seen := map[string]bool{}
	var tokens []string
	add := func(t string) {
		if len(t) < minDerivedTokenLen || seen[t] {
			return
		}
		lt := strings.ToLower(t)
		if lt == host || nonIdentifierTokens[lt] {
			return
		}
		seen[t] = true
		tokens = append(tokens, t)
	}
	for _, seg := range strings.Split(u.Path, "/") {
		add(seg)
	}
	for _, vals := range u.Query() {
		for _, v := range vals {
			add(v)
		}
	}
	sort.SliceStable(tokens, func(i, j int) bool { return len(tokens[i]) > len(tokens[j]) })
	return tokens
}

// anonymizedPtr replaces occurrences of the item's URL, its video id and identifiers derived
// from the URL (path segments, query values) in s with the same hash placeholder shown in the
// URL field. It also masks the token in yt-dlp's "[extractor] <token>:" prefix, which carries
// the bare video id even when none is stored yet (a failure during the metadata fetch).
func anonymizedPtr(s *string, rawURL string, videoID *string) *string {
	if s == nil {
		return nil
	}
	hash := anonymizeURL(rawURL)
	out := *s
	if rawURL != "" {
		out = strings.ReplaceAll(out, rawURL, hash)
	}
	if videoID != nil && len(*videoID) >= minVideoIDLen {
		out = strings.ReplaceAll(out, *videoID, hash)
	}
	for _, t := range urlDerivedTokens(rawURL) {
		if strings.Contains(hash, t) {
			continue
		}
		out = strings.ReplaceAll(out, t, hash)
	}
	out = extractorPrefixRe.ReplaceAllStringFunc(out, func(m string) string {
		sub := extractorPrefixRe.FindStringSubmatch(m)
		if nonIdentifierTokens[strings.ToLower(sub[2])] {
			return m
		}
		return sub[1] + hash + ":"
	})
	return &out
}

type ScannedFileResponse struct {
	Path              string  `json:"path"`
	Filename          string  `json:"filename"`
	SizeBytes         int64   `json:"sizeBytes"`
	DurationSeconds   *int    `json:"durationSeconds"`
	Resolution        *string `json:"resolution"`
	CollectionPath    string  `json:"collectionPath"`    // "" means it belongs at the media root
	NewCollectionPath string  `json:"newCollectionPath"` // the prefix of CollectionPath that doesn't exist yet, "" if all segments already exist
}

type ImportRequest struct {
	Path        string  `json:"path" binding:"required"`
	OriginalURL *string `json:"originalUrl"`
}

// CreateGhostLibraryItemRequest creates a library item with no file yet —
// see CreateGhostLibraryItem (ghost_handler.go). FetchThumbnail is only
// honored when OriginalURL is also set.
type CreateGhostLibraryItemRequest struct {
	Title          string   `json:"title" binding:"required"`
	MediaType      string   `json:"mediaType" binding:"required,oneof=video audio"`
	OriginalURL    *string  `json:"originalUrl"`
	CollectionID   *int64   `json:"collectionId"`
	ArtistID       *int64   `json:"artistId"`
	Year           *int     `json:"year"`
	SeasonNumber   *int     `json:"seasonNumber"`
	SequenceNumber *int     `json:"sequenceNumber"`
	GenerateNFO    bool     `json:"generateNfo"`
	Tags           []string `json:"tags"`
	FetchThumbnail bool     `json:"fetchThumbnail"`
}

type BackupExportRequest struct {
	Password *string `json:"password"` // empty/absent = unencrypted export
}

type BackupImportRequest struct {
	Data     string  `json:"data" binding:"required"` // raw text of a previously-exported file
	Password *string `json:"password"`
	// Mode is "download" (default, empty also means download) or
	// "ghostOnly" — ghostOnly recreates every library item as a ghost
	// placeholder instead of enqueueing a redownload for ones that have a
	// saved URL.
	Mode string `json:"mode,omitempty"`
}

// RestoreBackupRequest is the body for restoring a full backup already
// sitting in backup history (see RestoreFullBackup) — no Data/Password,
// since the file is read directly off disk and auto-backups are always
// unencrypted.
type RestoreBackupRequest struct {
	Mode string `json:"mode,omitempty"`
}

// BackupRestoreFullResponse reports what a full-backup restore did across
// both halves of the bundle it applied.
type BackupRestoreFullResponse struct {
	SettingsApplied int                         `json:"settingsApplied"`
	Library         BackupImportLibraryResponse `json:"library"`
	// Adjusted lists the settings values the restore clamped, skipped or
	// dropped instead of writing verbatim (always an array, [] when none).
	Adjusted []SettingAdjustmentDTO `json:"adjusted"`
}

// SettingAdjustmentDTO is one adjusted settings value of a restore: the shape
// of the response's `adjusted` list and of the System log event's details.
// From/To are set for a clamp only; text from the file is never echoed.
type SettingAdjustmentDTO struct {
	Key    string `json:"key"`
	Action string `json:"action"` // "clamped" | "skipped" | "dropped"
	From   *int   `json:"from,omitempty"`
	To     *int   `json:"to,omitempty"`
}

// toSettingAdjustmentDTOs converts a restore's adjustments (never nil).
func toSettingAdjustmentDTOs(adjustments []backup.SettingAdjustment) []SettingAdjustmentDTO {
	out := make([]SettingAdjustmentDTO, 0, len(adjustments))
	for _, a := range adjustments {
		out = append(out, SettingAdjustmentDTO{Key: a.Key, Action: a.Action, From: a.From, To: a.To})
	}
	return out
}

// FullImportPreviewResponse previews an ad-hoc uploaded full-kind backup
// file before committing to ImportFullBackup — settings are summarized as a
// plain count (an import always overwrites every key, nothing to diff),
// while the library half reuses backup.PreviewLibraryBundle's existing
// new/duplicate diffing, serialized as-is (same pattern PreviewLibraryImport
// already uses for backup.LibraryBundlePreview).
type FullImportPreviewResponse struct {
	SettingsCount int                         `json:"settingsCount"`
	Library       backup.LibraryBundlePreview `json:"library"`
}

type BackupImportSettingsResponse struct {
	Applied int `json:"applied"`
	// Adjusted lists the values the import clamped, skipped or dropped
	// (always an array, [] when none).
	Adjusted []SettingAdjustmentDTO `json:"adjusted"`
}

type BackupImportLibraryResponse struct {
	CollectionsEnsured int `json:"collectionsEnsured"`
	// CollectionsCreated counts the collections the restore created (the only
	// ones that take the backup's settings); matched ones are left untouched.
	CollectionsCreated int `json:"collectionsCreated"`
	TagsCreated        int `json:"tagsCreated"`
	ArtistsCreated     int `json:"artistsCreated"`
	DownloadsQueued    int `json:"downloadsQueued"`
	GhostsCreated      int `json:"ghostsCreated"`
	// CollectionsMatchedByName / MatchedByName: collections matched by display
	// name because no collection had the bundle's folder name.
	CollectionsMatchedByName int                      `json:"collectionsMatchedByName"`
	MatchedByName            []backup.CollectionMatch `json:"matchedByName"`
	// CollectionsNameKept: collections created under their folder name because
	// the bundle's display name was taken by a sibling.
	CollectionsNameKept []backup.CollectionNameKept `json:"collectionsNameKept"`
	// UnresolvedCollections: chains that could be neither matched nor created;
	// their items were imported uncategorized.
	UnresolvedCollections []backup.UnresolvedCollection `json:"unresolvedCollections"`
}

type BackupHistoryResponse struct {
	ID                int64   `json:"id"`
	CreatedAt         string  `json:"createdAt"`
	TriggerType       string  `json:"triggerType"`
	Status            string  `json:"status"`
	FileName          *string `json:"fileName"`
	FileSizeBytes     *int64  `json:"fileSizeBytes"`
	LibraryItemsCount *int    `json:"libraryItemsCount"`
	CollectionsCount  *int    `json:"collectionsCount"`
	TagsCount         *int    `json:"tagsCount"`
	ArtistsCount      *int    `json:"artistsCount"`
	ErrorMessage      *string `json:"errorMessage"`
}

func toBackupHistoryResponse(b models.BackupHistory) BackupHistoryResponse {
	return BackupHistoryResponse{
		ID:                b.ID,
		CreatedAt:         b.CreatedAt.Format(timeFormat),
		TriggerType:       b.TriggerType,
		Status:            b.Status,
		FileName:          b.FileName,
		FileSizeBytes:     b.FileSizeBytes,
		LibraryItemsCount: b.LibraryItemsCount,
		CollectionsCount:  b.CollectionsCount,
		TagsCount:         b.TagsCount,
		ArtistsCount:      b.ArtistsCount,
		ErrorMessage:      b.ErrorMessage,
	}
}

// BackupContentPreviewResponse is a read-only, human-readable summary of
// what's inside a backup file — no isNew/alreadyInLibrary diffing like
// backup.LibraryBundlePreview, since this is just inspection, not a step
// before importing.
type BackupContentPreviewResponse struct {
	SettingsCount int                       `json:"settingsCount"`
	Collections   []BackupPreviewCollection `json:"collections"`
	Tags          []string                  `json:"tags"`
	Artists       []string                  `json:"artists"`
	Items         []BackupPreviewItem       `json:"items"`
}

type BackupPreviewCollection struct {
	Path []string `json:"path"`
	Name string   `json:"name"`
}

type BackupPreviewItem struct {
	Title          string   `json:"title"`
	OriginalURL    string   `json:"originalUrl"`
	CollectionPath []string `json:"collectionPath,omitempty"`
	ArtistName     string   `json:"artistName,omitempty"`
	Tags           []string `json:"tags,omitempty"`
	// IsGhost mirrors backup.PreviewLibraryItem.IsGhost — true means this
	// entry has no URL to redownload from, so a restore recreates it as a
	// placeholder rather than queuing anything.
	IsGhost bool `json:"isGhost,omitempty"`
}

type StatsResponse struct {
	ActiveDownloads   int `json:"activeDownloads"`
	QueuedDownloads   int `json:"queuedDownloads"`
	CompletedToday    int `json:"completedToday"`
	LibraryVideoCount int `json:"libraryVideoCount"`
	LibraryAudioCount int `json:"libraryAudioCount"`
	LibraryImageCount int `json:"libraryImageCount"`
	// Ghost (no-file placeholder) subset of the three counts above — always
	// <= their counterpart. Lets the dashboard split each bar/legend entry
	// by ghost vs real without a separate chart.
	LibraryVideoGhostCount int   `json:"libraryVideoGhostCount"`
	LibraryAudioGhostCount int   `json:"libraryAudioGhostCount"`
	LibraryImageGhostCount int   `json:"libraryImageGhostCount"`
	TotalStorageBytes      int64 `json:"totalStorageBytes"`
	// DiskTotalBytes/DiskFreeBytes describe the filesystem underlying
	// MediaRoot, not the whole host — 0 if the disk-usage lookup failed
	// (unsupported filesystem, permissions, etc).
	DiskTotalBytes int64 `json:"diskTotalBytes"`
	DiskFreeBytes  int64 `json:"diskFreeBytes"`
}

// CreateSubscriptionRequest saves a channel/playlist URL to be periodically
// re-checked for new uploads — see CreateSubscription (subscriptions_handler.go).
// Title is resolved server-side from a metadata fetch, not taken from the
// request. CheckIntervalHours defaults to 6 when omitted/zero.
type CreateSubscriptionRequest struct {
	URL                string   `json:"url" binding:"required,url"`
	MediaType          string   `json:"mediaType" binding:"required,oneof=video audio"`
	CollectionID       *int64   `json:"collectionId"`
	Tags               []string `json:"tags"`
	AutoDownload       bool     `json:"autoDownload"`
	GenerateNFO        bool     `json:"generateNfo"`
	CheckIntervalHours int      `json:"checkIntervalHours"`
}

// UpdateSubscriptionRequest — URL/MediaType are immutable after creation
// (changing the source is really "delete and re-add"). Unlike
// UpdateSettingsRequest's per-field-independent PATCH, EditSubscriptionDialog
// is a single buffered-save form that always submits its full current
// state, so CollectionID/Tags apply as given (nil CollectionID means "no
// collection," same as MoveLibraryItemRequest) — only AutoDownload/
// GenerateNFO/CheckIntervalHours/Enabled are pointers, purely so the zero
// value can't be mistaken for "not sent" by a caller other than the one
// dialog this is built for.
type UpdateSubscriptionRequest struct {
	CollectionID       *int64   `json:"collectionId"`
	Tags               []string `json:"tags"`
	AutoDownload       *bool    `json:"autoDownload" binding:"required"`
	GenerateNFO        *bool    `json:"generateNfo" binding:"required"`
	CheckIntervalHours *int     `json:"checkIntervalHours" binding:"required"`
	Enabled            *bool    `json:"enabled" binding:"required"`
}

type SubscriptionResponse struct {
	ID                 int64    `json:"id"`
	URL                string   `json:"url"`
	Title              string   `json:"title"`
	MediaType          string   `json:"mediaType"`
	CollectionID       *int64   `json:"collectionId"`
	CollectionName     *string  `json:"collectionName"`
	Tags               []string `json:"tags"`
	AutoDownload       bool     `json:"autoDownload"`
	GenerateNFO        bool     `json:"generateNfo"`
	CheckIntervalHours int      `json:"checkIntervalHours"`
	Enabled            bool     `json:"enabled"`
	LastCheckedAt      *string  `json:"lastCheckedAt"`
	LastCheckError     *string  `json:"lastCheckError"`
	KnownEntryCount    int      `json:"knownEntryCount"`
	UnseenEntryCount   int      `json:"unseenEntryCount"`
	CreatedAt          string   `json:"createdAt"`
}

func toSubscriptionResponse(s models.Subscription, collectionName *string, knownEntryCount, unseenCount int) SubscriptionResponse {
	resp := SubscriptionResponse{
		ID:                 s.ID,
		URL:                s.URL,
		Title:              s.Title,
		MediaType:          s.MediaType,
		CollectionID:       s.CollectionID,
		CollectionName:     collectionName,
		Tags:               s.Tags,
		AutoDownload:       s.AutoDownload,
		GenerateNFO:        s.GenerateNFO,
		CheckIntervalHours: s.CheckIntervalHours,
		Enabled:            s.Enabled,
		LastCheckError:     s.LastCheckError,
		KnownEntryCount:    knownEntryCount,
		UnseenEntryCount:   unseenCount,
		CreatedAt:          s.CreatedAt.Format(time.RFC3339),
	}
	if s.LastCheckedAt != nil {
		t := s.LastCheckedAt.Format(time.RFC3339)
		resp.LastCheckedAt = &t
	}
	return resp
}

type CheckSubscriptionResponse struct {
	NewItemsFound int `json:"newItemsFound"`
}

// SubscriptionEntryResponse is one row of the "Known items" dialog — see
// ListSubscriptionEntries (subscriptions_handler.go). Entries recorded
// before migration 000033 have empty Title/URL and nil DurationSeconds.
type SubscriptionEntryResponse struct {
	SourceID        string   `json:"sourceId"`
	Title           string   `json:"title"`
	URL             string   `json:"url"`
	DurationSeconds *float64 `json:"durationSeconds"`
	LibraryItemID   *int64   `json:"libraryItemId"`
	SeenAt          *string  `json:"seenAt"`
	FirstSeenAt     string   `json:"firstSeenAt"`
	// LinkedLibraryItemID/LinkedLibraryItemIsGhost report the library item
	// this entry is effectively associated with, if any — LibraryItemID
	// (whether set by a prior ghost/download or a manual "Link to library
	// item…") when present, otherwise a fallback URL/video-id soft match
	// (same lookup PreviewDownloadMetadata's duplicate warning uses). A
	// video already in the library through some other route (manual
	// download, a different subscription, import, or an explicit manual
	// link) shows up here even when LibraryItemID itself is nil.
	LinkedLibraryItemID      *int64 `json:"linkedLibraryItemId"`
	LinkedLibraryItemIsGhost bool   `json:"linkedLibraryItemIsGhost"`
}

func toSubscriptionEntryResponse(e models.SubscriptionSeenEntry, linked *models.LibraryItem) SubscriptionEntryResponse {
	resp := SubscriptionEntryResponse{
		SourceID:        e.SourceID,
		Title:           e.Title,
		URL:             e.URL,
		DurationSeconds: e.DurationSeconds,
		LibraryItemID:   e.LibraryItemID,
		FirstSeenAt:     e.FirstSeenAt.Format(time.RFC3339),
	}
	if e.SeenAt != nil {
		t := e.SeenAt.Format(time.RFC3339)
		resp.SeenAt = &t
	}
	if linked != nil {
		resp.LinkedLibraryItemID = &linked.ID
		resp.LinkedLibraryItemIsGhost = linked.Status == "ghost"
	}
	return resp
}

// LinkSubscriptionEntryRequest drives the "Known items" dialog's manual
// "Link to library item…" action — see LinkSubscriptionEntry
// (subscriptions_handler.go).
type LinkSubscriptionEntryRequest struct {
	LibraryItemID int64 `json:"libraryItemId" binding:"required"`
}

// ThumbnailEnhancementHistoryResponse is the camelCase mirror of
// models.ThumbnailEnhancementHistoryEntry — see thumbnailenhance_handler.go.
type ThumbnailEnhancementHistoryResponse struct {
	ID                int64   `json:"id"`
	LibraryItemID     *int64  `json:"libraryItemId"`
	ItemTitle         string  `json:"itemTitle"`
	Status            string  `json:"status"`
	OriginalWidth     *int    `json:"originalWidth"`
	OriginalHeight    *int    `json:"originalHeight"`
	EnhancedWidth     *int    `json:"enhancedWidth"`
	EnhancedHeight    *int    `json:"enhancedHeight"`
	OriginalSizeBytes *int64  `json:"originalSizeBytes"`
	EnhancedSizeBytes *int64  `json:"enhancedSizeBytes"`
	Error             *string `json:"error"`
	CreatedAt         string  `json:"createdAt"`
	// HasOriginalBackup/OriginalThumbnailPath/EnhancedThumbnailPath reflect
	// the item's *current* live state (whether a pre-enhancement backup
	// still exists), not this specific historical attempt — every row for
	// the same item shows the same values, and they change together once
	// the item is reverted or its backup explicitly deleted.
	HasOriginalBackup bool `json:"hasOriginalBackup"`
	// OriginalThumbnailPath is relative to ImagesRoot (servable via
	// /local-images/*) — the backup lives there, same convention as the
	// WebP derivative tiers.
	OriginalThumbnailPath *string `json:"originalThumbnailPath"`
	// EnhancedThumbnailPath is relative to MediaRoot (servable via
	// /media-files/*), unlike OriginalThumbnailPath above — it points at
	// the raw sidecar file, not a WebP tier, so Compare shows the
	// enhancement at its actual output resolution.
	EnhancedThumbnailPath *string `json:"enhancedThumbnailPath"`
	// RevertedAt is set once this specific row's enhancement was undone via
	// a later revert — unlike HasOriginalBackup above, this IS per-row
	// historical fact, not live item state. See models.ThumbnailEnhancementHistoryEntry.
	RevertedAt *string `json:"revertedAt"`
	// TriggerType is per-row historical fact — "manual" | "scheduled" | "auto".
	TriggerType string `json:"triggerType"`
	// Mode is per-row historical fact — "upscale" | "sharpen". See
	// models.ThumbnailEnhancementHistoryEntry.Mode.
	Mode string `json:"mode"`
	// Blurred follows the library-item rule (ItemPrivacy.Blurred) for the
	// item's *current* collection/tags; false when privacy is off or the
	// item no longer exists (LibraryItemID nil).
	Blurred bool `json:"blurred"`
}

func toThumbnailEnhancementHistoryResponse(e models.ThumbnailEnhancementHistoryEntry, hasBackup, blurred bool, originalPath, enhancedPath *string) ThumbnailEnhancementHistoryResponse {
	var revertedAt *string
	if e.RevertedAt != nil {
		s := e.RevertedAt.Format(time.RFC3339)
		revertedAt = &s
	}
	return ThumbnailEnhancementHistoryResponse{
		ID:                    e.ID,
		LibraryItemID:         e.LibraryItemID,
		ItemTitle:             e.ItemTitle,
		Status:                e.Status,
		OriginalWidth:         e.OriginalWidth,
		OriginalHeight:        e.OriginalHeight,
		EnhancedWidth:         e.EnhancedWidth,
		EnhancedHeight:        e.EnhancedHeight,
		OriginalSizeBytes:     e.OriginalSizeBytes,
		EnhancedSizeBytes:     e.EnhancedSizeBytes,
		Error:                 e.Error,
		CreatedAt:             e.CreatedAt.Format(time.RFC3339),
		HasOriginalBackup:     hasBackup,
		OriginalThumbnailPath: originalPath,
		EnhancedThumbnailPath: enhancedPath,
		RevertedAt:            revertedAt,
		TriggerType:           e.TriggerType,
		Mode:                  e.Mode,
		Blurred:               blurred,
	}
}

// ThumbnailEnhancementHistoryListResponse is the paginated wrapper for
// ListThumbnailEnhancementHistory — mirrors LibraryListResponse's
// {items,total} convention.
type ThumbnailEnhancementHistoryListResponse struct {
	Entries []ThumbnailEnhancementHistoryResponse `json:"entries"`
	Total   int                                   `json:"total"`
}

// RunThumbnailEnhancementResponse is returned immediately after "Enhance
// Now"/a bulk-select spawns its background run — Queued is how many items
// were handed off, not how many have finished yet (live progress arrives
// separately over the enhance_progress WebSocket event).
type RunThumbnailEnhancementResponse struct {
	Queued int `json:"queued"`
	// Skipped counts the requested image items left out of a bulk enhance/sharpen
	// (their thumbnail is the image file itself, which is never enhanced). Omitted when 0.
	Skipped int `json:"skipped,omitempty"`
	// SkippedAtTarget counts the requested items a bulk Upscale left out because, in
	// "resolution" scaling mode, their thumbnail's longest side is already at or above the
	// target size (a pointless run). Only the bulk-upscale endpoint sets it. Omitted when 0.
	SkippedAtTarget int `json:"skippedAtTarget,omitempty"`
}

// EnhanceItemsRequest backs the bulk "Upscale Selected" endpoint.
type EnhanceItemsRequest struct {
	ItemIds []int64 `json:"itemIds" binding:"required,min=1"`
}

// BulkThumbnailOriginalsRequest backs the AI Enhancement page's bulk "Keep
// Enhanced"/"Keep Original" actions — a plain library-item-id list (the
// page dedupes selected history rows down to distinct library item ids
// before calling either).
type BulkThumbnailOriginalsRequest struct {
	ItemIds []int64 `json:"itemIds" binding:"required,min=1"`
}

// BulkThumbnailOriginalsResponse reports how many items were actually
// updated vs skipped (no backup — already committed/reverted, or never
// enhanced).
type BulkThumbnailOriginalsResponse struct {
	Updated int `json:"updated"`
	Skipped int `json:"skipped"`
}

// ThumbnailEnhancementEligibleItemResponse backs the "preview eligible
// items" dialog — a live snapshot of what the next "Upscale Now" (or
// scheduled sweep) would consider, not a completed-attempt audit row like
// ThumbnailEnhancementHistoryResponse.
type ThumbnailEnhancementEligibleItemResponse struct {
	LibraryItemID  int64   `json:"libraryItemId"`
	ItemTitle      string  `json:"itemTitle"`
	Width          int     `json:"width"`
	Height         int     `json:"height"`
	ArtistName     *string `json:"artistName"`
	CollectionName *string `json:"collectionName"`
	// RecentlyFailedAt (RFC3339) is set when this item's most recent
	// attempt failed within the last hour — automatic runs skip it, but it
	// still appears here so it stays manually retryable.
	RecentlyFailedAt *string `json:"recentlyFailedAt"`
}

func toThumbnailEnhancementEligibleItemResponse(e thumbnailenhance.EligibleItem) ThumbnailEnhancementEligibleItemResponse {
	var recentlyFailedAt *string
	if e.RecentlyFailedAt != nil {
		s := e.RecentlyFailedAt.Format(time.RFC3339)
		recentlyFailedAt = &s
	}
	return ThumbnailEnhancementEligibleItemResponse{
		LibraryItemID:    e.LibraryItemID,
		ItemTitle:        e.ItemTitle,
		Width:            e.Width,
		Height:           e.Height,
		ArtistName:       e.ArtistName,
		CollectionName:   e.CollectionName,
		RecentlyFailedAt: recentlyFailedAt,
	}
}

// ThumbnailUpscalersRequest is the body of the "Load models" lookup: the
// instance URL and optional credentials as currently typed in the form.
type ThumbnailUpscalersRequest struct {
	URL      string `json:"url"`
	Username string `json:"username"`
	Password string `json:"password"`
}

// ThumbnailUpscalersResponse backs the Settings tab's "Load models" button —
// queried against whatever URL/credentials are currently typed in the form,
// not necessarily what's saved yet.
type ThumbnailUpscalersResponse struct {
	Upscalers []string `json:"upscalers"`
}

// ThumbnailEnhancementStatusResponse backs the AI Enhancement page's status
// badge. Configured is false whenever the feature is disabled or has no URL
// saved yet, in which case Reachable/Error are meaningless (both left
// zero-valued) — there's nothing to probe.
type ThumbnailEnhancementStatusResponse struct {
	Configured bool    `json:"configured"`
	Reachable  bool    `json:"reachable"`
	Error      *string `json:"error"`
}

// DeleteStrayFilesRequest lists entries from a previous stray-files scan; each
// is re-validated server-side before anything is removed.
type DeleteStrayFilesRequest struct {
	Paths []strayfiles.Ref `json:"paths" binding:"required,min=1"`
}

type DeleteStrayFilesResponse struct {
	Deleted int `json:"deleted"`
	Skipped int `json:"skipped"`
}

// TierResponse is one lower-resolution copy. Height is the tier (the picture's
// short side), Width the copy's actual pixel width.
type TierResponse struct {
	Height    int   `json:"height"`
	Width     int   `json:"width"`
	SizeBytes int64 `json:"sizeBytes"`
}

func toTierResponses(tiers []models.Tier) []TierResponse {
	out := make([]TierResponse, len(tiers))
	for i, t := range tiers {
		out[i] = TierResponse{Height: t.Height, Width: t.Width, SizeBytes: t.SizeBytes}
	}
	return out
}

// BulkTiersRequest selects items for the lower-resolution endpoints: the ids,
// plus every item in the listed collections and their subcollections. Heights
// and Quality are used by generation only.
type BulkTiersRequest struct {
	IDs           []int64 `json:"ids"`
	CollectionIDs []int64 `json:"collectionIds"`
	Heights       []int   `json:"heights"`
	Quality       string  `json:"quality"`
}

// GenerateTiersResponse counts what a generate request queued and left out.
// Queued, SkippedExisting and SkippedTooSmall count files; Items,
// SkippedIneligible and SkippedDownloading count items.
type GenerateTiersResponse struct {
	Queued             int `json:"queued"`
	Items              int `json:"items"`
	SkippedExisting    int `json:"skippedExisting"`
	SkippedTooSmall    int `json:"skippedTooSmall"`
	SkippedIneligible  int `json:"skippedIneligible"`
	SkippedDownloading int `json:"skippedDownloading"`
	// Reasons names why ineligible items were left out, without repeats.
	Reasons []string `json:"reasons"`
}

// TiersStatusResponse is GET /api/library/tiers/status.
type TiersStatusResponse struct {
	Running       bool  `json:"running"`
	Total         int   `json:"total"`
	Done          int   `json:"done"`
	Generated     int   `json:"generated"`
	Skipped       int   `json:"skipped"`
	Failed        int   `json:"failed"`
	LibraryItemID int64 `json:"libraryItemId"`
	Height        int   `json:"height"`
	Percent       int   `json:"percent"`
}
