export interface AuthStatus {
  setupRequired: boolean
  authenticated: boolean
}

export interface SetupRequest {
  username: string
  password: string
}

export interface LoginRequest {
  username: string
  password: string
}

// The password step of login: either a finished login (204 / {token}) or, for an account with
// two-factor auth on, a challenge to complete with login2fa().
export type LoginResult =
  | { twoFactorRequired: false }
  | { twoFactorRequired: true; challengeToken: string; expiresInSeconds: number }

export interface Login2FARequest {
  challengeToken: string
  code?: string
  recoveryCode?: string
}

export interface TwoFactorStatus {
  enabled: boolean
  recoveryCodesRemaining: number
}

export interface TwoFactorSetup {
  secret: string
  otpauthUrl: string
}

export interface TwoFactorDisableRequest {
  password: string
  code?: string
  recoveryCode?: string
}

export interface TwoFactorRegenerateRequest {
  password: string
  code: string
}

// One signed-in device. `id` is a non-secret handle (never the session token).
export interface ActiveSession {
  id: string
  // "web" | "desktop"; "" for a session from before this was recorded.
  client: string
  ip: string
  userAgent: string
  createdAt: string
  lastSeenAt: string
  current: boolean
}

export interface SecurityNotice {
  failedAttempts: number
  since: string
  lastAttemptAt: string | null
}

// Per-account appearance, stored on the server (GET/PATCH /auth/preferences).
export type ThemePreference = "light" | "dark" | "system"
export type AccentPreference = "default" | "blue" | "red" | "green" | "yellow" | "mono"
export interface UserPreferences {
  theme: ThemePreference
  accent: AccentPreference
}

// A table's saved layout (GET/PUT /auth/table-layouts). Sort and widths are in the schema for the
// sorting and column-resize features; DataTable currently edits only `hidden` and carries the rest through.
export interface TableLayout {
  v: 1
  sort?: { key: string; dir: "asc" | "desc" }
  hidden?: string[]
  widths?: Record<string, number>
}
export type TableLayouts = Record<string, TableLayout>

export interface ChangePasswordRequest {
  currentPassword: string
  newPassword: string
}

export type DownloadStatus =
  | "queued"
  | "fetching_metadata"
  | "downloading"
  | "processing"
  | "completed"
  | "failed"
  | "cancelled"
  | "interrupted"
  | "duplicate"

export type MediaType = "video" | "audio" | "image"
export type DownloadType = MediaType
export type AudioFormat = "mp3" | "flac" | "m4a" | "aac" | "wav"
export type VideoQuality = "best" | "2160p" | "1440p" | "1080p" | "720p" | "480p" | "360p" | "worst"

export interface Download {
  id: number
  url: string
  collectionId: number | null
  collectionName: string | null
  folder: string
  filename: string
  downloadType: DownloadType
  quality: string
  audioFormat: string | null
  status: DownloadStatus
  title: string | null
  uploader: string | null
  duration: number | null
  thumbnail: string | null
  errorMessage: string | null
  createdAt: string
  updatedAt: string
  completedAt: string | null
  percent: number
  speedBytesPerSec: number
  etaSeconds: number
  downloadedBytes: number
  totalBytes: number
  blurred: boolean
}

export interface CreateDownloadRequest {
  url: string
  collectionId?: number | null
  folder?: string
  filename?: string
  downloadType: DownloadType
  quality?: string
  audioFormat?: string
  title?: string
  artistId?: number
  year?: number
  seasonNumber?: number
  sequenceNumber?: number
  filenamePrefix?: string
  filenameTemplate?: string
  generateNfo?: boolean
  tags?: string[]
}

export interface Collection {
  id: number
  name: string
  parentId: number | null
  rootPath: string
  path: string
  defaultQuality: string
  defaultDownloadType: DownloadType
  filenameTemplate: string
  isPrivate: boolean
  seasonNumber: number | null
  year: number | null
  sequenceMin: number | null
  sequenceMax: number | null
  artistId: number | null
  coverImagePath: string | null
  coverImageSmallPath: string | null
  coverImageMediumPath: string | null
  browseAsShow: boolean
  itemCount: number
  // Inheritance-aware versions of the two fields above — isPrivate/itemCount
  // are this collection's own flag and its own direct item count (what the
  // tree/folder-tile UI wants); these instead answer "is this private once
  // ancestors are considered, and is there anything at all (including
  // descendants) under here" — needed by the Library toolbar's reveal-all
  // button, which can't otherwise tell if a private parent with no items of
  // its own actually has any blurred content in its children.
  effectiveIsPrivate: boolean
  totalItemCount: number
  // Ghost (no-file placeholder) subset of itemCount/totalItemCount — always
  // <= its counterpart, same direct-vs-rolled-up scoping.
  ghostItemCount: number
  totalGhostItemCount: number
  // Gaps in this collection's own items' sequence numbers (same direct-only
  // scope as itemCount) — null when there are fewer than two sequence-
  // numbered items, or none at all missing between the smallest and largest.
  sequenceGaps: { min: number; max: number; count: number; missing: number[] } | null
  // The thumbnail (original tier — see librarySmallThumbnailUrl for the
  // fallback chain) of the most recently downloaded item anywhere in this
  // collection's subtree — Browse's fallback cover for a show/album tile
  // with no explicit coverImagePath set. Null if the subtree has no
  // thumbnailed item at all.
  latestItemThumbnailPath: string | null
  jellyfinLibraryId: string | null
  createdAt: string
  updatedAt: string
}

export interface CreateCollectionRequest {
  name: string
  parentId?: number | null
  rootPath: string
  defaultQuality?: string
  defaultDownloadType?: DownloadType
  filenameTemplate?: string
  isPrivate?: boolean
  jellyfinLibraryId?: string | null
  seasonNumber?: number | null
  year?: number | null
  sequenceMin?: number | null
  sequenceMax?: number | null
  artistId?: number | null
  browseAsShow?: boolean
}

export type UpdateCollectionRequest = CreateCollectionRequest

export interface CollectionCoverCandidate {
  relPath: string
}

// Exactly one of sourceRelPath (copy an existing on-disk file, e.g. a
// candidate from fetchCollectionCoverCandidates) or imageBase64+filename (a
// fresh upload) must be set.
export interface SetCollectionCoverRequest {
  sourceRelPath?: string
  imageBase64?: string
  filename?: string
}

export interface LibraryQueryParams {
  q?: string
  /** number = exact collection; null = uncategorized only (folder view's root); undefined = no filter */
  collectionId?: number | null
  /** IN-match against a set of collection ids — used only to resolve a bulk-selected folder plus its nested subcollections into concrete items; takes precedence over collectionId when set. */
  collectionIds?: number[]
  /** with a numeric collectionId only: match that collection and all its descendants (server-side); no effect otherwise */
  includeSubcollections?: boolean
  /** number = exact artist; "none" = items without an artist; undefined = no filter */
  artistId?: number | "none"
  year?: number
  tags?: string[]
  /** true = only items eligible for "Continue Watching" (tracked position, past the barely-started floor, short of the credits-rolled ceiling) */
  inProgress?: boolean
  /** true = exclude ghost (no-file placeholder) items; default/undefined = show everything, including ghosts */
  hideGhosts?: boolean
  sortKey?: string
  sortDir?: string
  page?: number
  pageSize?: number
  /** "galleryPreview" adds each item's `galleryPreview`; the server requires `page` with it. Part of the query key. */
  include?: "galleryPreview"
}

export interface LibraryListResponse {
  items: LibraryItem[]
  total: number
}

export interface LibraryFacets {
  years: number[]
}

/** GET /api/library/:id/waveform: one value of 0-255 per bucket, spread over the item's duration. */
export interface Waveform {
  peaks: number[]
}

/** A lower-resolution copy of a video. `height` is the tier (the picture's short side), `width` the copy's pixel width. */
export interface LibraryTier {
  height: number
  width: number
  sizeBytes: number
}

export type TierQuality = "smaller" | "balanced" | "better"

/** POST /api/library/bulk-tiers: queued and the two "existing / too small" counts are files, the rest items. */
export interface GenerateTiersResult {
  queued: number
  items: number
  skippedExisting: number
  skippedTooSmall: number
  skippedIneligible: number
  skippedDownloading: number
  reasons: string[]
}

/** POST /api/library/:id/waveform and /library/bulk-waveform. */
export interface GenerateWaveformsResult {
  queued: number
  skippedExisting: number
  skippedIneligible: number
  /** Only for a single item that was skipped. */
  reason?: string
}

export interface LibraryItem {
  id: number
  downloadId: number | null
  title: string
  filename: string
  path: string
  collectionId: number | null
  collectionName: string | null
  folder: string
  originalUrl: string | null
  uploader: string | null
  duration: number | null
  resolution: string | null
  mediaType: MediaType | null
  thumbnail: string | null
  thumbnailSmallPath: string | null
  thumbnailMediumPath: string | null
  /** Whether a waveform was generated for the player's seek bar (manual only). */
  hasWaveform: boolean
  /** The stored waveform's path: a new one on every generation, so it keys the peaks cache. */
  waveformPath: string | null
  /** Lower-resolution copies the player can switch to, highest first. Absent from an older server. */
  tiers?: LibraryTier[]
  thumbnailWidth: number | null
  thumbnailHeight: number | null
  /** The AI enhancement that produced the current thumbnail; null once it was replaced any other way. */
  thumbnailEnhancedMode: "upscale" | "sharpen" | null
  /**
   * The thumbnail-gallery image that is the current thumbnail (applied from, or saved as, a gallery image); null when
   * the thumbnail is not one, or is not known to be (no backfill). Always sent by the server.
   */
  thumbnailGalleryId: number | null
  description: string | null
  artistId: number | null
  artistName: string | null
  year: number | null
  sequenceNumber: number | null
  seasonNumber: number | null
  generateNfo: boolean
  /**
   * Whether the item's `.nfo` sidecar is on disk. Single-item responses (the item page, edit results)
   * always check. In LIST responses (`GET /api/library`, the compare list) it is only checked for items
   * with `generateNfo` true; for the rest it is `false` without having been looked at, so a `false`
   * there with `generateNfo` false means "unknown", not "missing".
   */
  nfoExists: boolean
  downloadedAt: string
  status: string
  blurred: boolean
  fileSizeBytes: number | null
  tags: string[]
  playbackPositionSeconds: number | null
  lastWatchedAt: string | null
  galleryCount: number
  /**
   * Only in `GET /api/library?include=galleryPreview` (the Showcase view), and only for an item with a gallery image other than its
   * current thumbnail: absent otherwise.
   */
  galleryPreview?: GalleryPreview
  /** Id of the item's queued/running download (a ghost being downloaded, or a redownload); null when none. */
  activeDownloadId: number | null
}

export interface UpdateLibraryProgressRequest {
  positionSeconds: number
}

// GET /library/:id/probe-metadata — a read-only ffprobe pass over the item's
// actual media file, used by the Edit dialog's rescan-resolution/duration
// prompt. Never persisted server-side by this endpoint.
export interface LibraryItemProbeResult {
  resolution: string | null
  durationSeconds: number | null
  frameRate: number
}

// POST /library/:id/trim/preview's body — at least one of the two must be
// set; the other means "don't trim that end".
export interface TrimPreviewRequest {
  trimStartSeconds?: number
  trimEndSeconds?: number
}

// The generated preview's MediaRoot-relative path (playable via
// mediaFileUrl()) plus what its actual duration/size came out to.
export interface TrimPreviewResult {
  previewPath: string
  durationSeconds: number
  fileSizeBytes: number
}

// One decoded frame from GET /library/:id/trim/frames — the trim dialog's
// "browse every frame in a short window, click the exact one" picker.
export interface TrimFrame {
  timestampSeconds: number
  imageBase64: string
}

// Response of GET /library/:id/trim/frames. Frames are small downscaled
// previews; `truncated` means the window held `totalFrames` but fewer came back.
export interface TrimFramesResponse {
  frames: TrimFrame[]
  truncated: boolean
  totalFrames: number
}

export interface LibraryItemMetadataPreview {
  title: string
  uploader: string
  duration: number
  description: string
  thumbnail: string
  resolution: string | null
}

// The "Redownload from different URL" dialog's right-hand preview — same
// fields as LibraryItemMetadataPreview, plus whether the candidate URL
// already matches a *different* library item.
export interface RedownloadPreview extends LibraryItemMetadataPreview {
  duplicate: DuplicateInfo | null
}

// Subset of comparable fields the "Redownload from different URL" dialog
// lets the user opt into overwriting — resolution/duration are always
// available and checked by default; the rest default unchecked. Mirrors
// the backend's redownloadOverwritableFields allowlist.
export type RedownloadOverwriteField = "title" | "uploader" | "description" | "thumbnail" | "resolution" | "duration"

export interface BulkAssignTagsRequest {
  itemIds: number[]
  tags: string[]
}

export interface AddToCompareListRequest {
  itemIds: number[]
}

export interface BulkDeleteRequest {
  ids: number[]
}

export interface BulkDeleteResponse {
  deleted: number
  skipped?: number[]
}

// Bulk endpoints that process each entry on its own (library bulk-update, history bulk-retry,
// subscription entries bulk-add) answer HTTP 200 with one result per request entry, in request
// order. K is the id type of the request: a library item / history id, or an entry's source id.
export interface BulkItemResult<K extends number | string = number> {
  id: K
  ok: boolean
  // The HTTP status the failing entry would have produced, and its message.
  status?: number
  error?: string
  // On success: the download that was queued / the ghost library item that was created.
  downloadId?: number
  libraryItemId?: number
}

export interface BulkResultsResponse<K extends number | string = number> {
  results: BulkItemResult<K>[]
  succeeded: number
  failed: number
}

export interface BulkUpdateLibraryItem {
  id: number
  changes: UpdateLibraryItemRequest
}

export interface BulkUpdatedResponse {
  updated: number
}

// 409 body of the all-or-nothing deletes when a listed id cannot be deleted (e.g. an active
// download): nothing was changed. Read from ApiError.body.
export interface BlockedIdsBody {
  error: string
  blockedIds: number[]
}

export interface BulkDeleteLibraryItemsRequest {
  itemIds: number[]
  deleteFiles: boolean
}

export interface BulkDeleteNFORequest {
  itemIds: number[]
  disableGenerateNfo: boolean
}

export interface BulkDeleteNFOResponse {
  deleted: number
  noneFound: number
  skipped: number
  flagDisabled: number
}

export interface BulkDeleteLibraryItemFilesRequest {
  itemIds: number[]
  deleteThumbnail: boolean
}

export interface BulkRedownloadLibraryItemsRequest {
  itemIds: number[]
}

export interface BulkRedownloadResponse {
  queued: number
  skipped: number
  /** The part of `skipped` left out because the item has a queued/running download. */
  skippedDownloading: number
}

export interface BulkAssignTagsResponse {
  updated: number
  skipped: number
  skippedDownloading: number
}

export interface BulkDeleteLibraryItemFilesResponse {
  deleted: number
  skipped: number
  skippedDownloading: number
}

export interface BulkFetchLibraryThumbnailsRequest {
  itemIds: number[]
}

export interface BulkFetchThumbnailsResponse {
  fetched: number
  skipped: number
  skippedDownloading: number
}

// Response shape for the AI Enhancement page's bulk "Keep Enhanced"/"Keep
// Original" actions — Skipped covers items with no stored original backup
// (already committed/reverted, or never enhanced).
export interface BulkThumbnailOriginalsResponse {
  updated: number
  skipped: number
}

export interface UpdateLibraryItemRequest {
  title?: string
  filename?: string
  uploader?: string
  description?: string
  duration?: number
  resolution?: string
  artistId?: number
  year?: number
  sequenceNumber?: number
  seasonNumber?: number
  generateNfo?: boolean
  originalUrl?: string
  tags?: string[]
}

// Creates a library item with no downloaded file yet — see
// POST /library/ghost. fetchThumbnail is only honored when originalUrl is
// also set.
export interface CreateGhostLibraryItemRequest {
  title: string
  mediaType: "video" | "audio"
  originalUrl?: string
  collectionId?: number
  artistId?: number
  year?: number
  seasonNumber?: number
  sequenceNumber?: number
  generateNfo?: boolean
  tags?: string[]
  fetchThumbnail?: boolean
}

export interface Tag {
  id: number
  name: string
  isPrivate: boolean
  createdAt: string
  usageCount: number
}

export interface CreateTagRequest {
  name: string
  isPrivate?: boolean
}

export interface UpdateTagRequest {
  name: string
  isPrivate?: boolean
}

export interface Artist {
  id: number
  name: string
  selectedImagePath: string | null
  // Date-only string ("2006-01-02"), null when unset.
  birthday: string | null
  // Raw flag; only acted on (blur in the Artists page image panel) while
  // the privacy master switch is on.
  isPrivate: boolean
  createdAt: string
  usageCount: number
}

export interface CreateArtistRequest {
  name: string
  birthday?: string | null
  isPrivate?: boolean
}

export interface UpdateArtistRequest {
  name: string
  birthday?: string | null
  // Omitted means unchanged on the server.
  isPrivate?: boolean
}

export interface ArtistImage {
  id: number
  relativePath: string
  createdAt: string
}

export interface ArtistImageCandidate {
  relPath: string
}

// Exactly one of sourceRelPath (copy an existing on-disk file, e.g. a
// candidate from fetchArtistImageCandidates) or imageBase64+filename (a
// fresh upload) must be set.
export interface SetArtistImageRequest {
  sourceRelPath?: string
  imageBase64?: string
  filename?: string
}

export interface ThumbnailCandidate {
  timestampSeconds: number
  imageBase64: string
}

export type FrameMatchMode = "url" | "current"

export interface StartFrameMatchResponse {
  jobId: string
}

export interface FrameMatchStatus {
  state: "running" | "done" | "error"
  timestampSeconds?: number
  score?: number
  imageBase64?: string
  referenceImageBase64?: string
  error?: string
}

export interface BulkFrameMatchResponse {
  queued: number
  skipped: number
  skippedDownloading: number
  alreadyQueued: number
}

// FrameMatchQueueItem is one row of the "Frame Matching" bulk queue —
// unlike FrameMatchStatus (the single-item dialog's ephemeral job, carrying
// images inline as base64), this is a durable row: found/reference images
// live on disk and are resolved via imageUrl().
export interface FrameMatchQueueItem {
  id: number
  libraryItemId: number
  itemTitle: string
  mode: FrameMatchMode
  state: "queued" | "running" | "done" | "error"
  timestampSeconds?: number
  score?: number
  foundFramePath?: string
  referenceImagePath?: string
  error?: string
}

// ThumbnailGalleryImage is one saved image in a library item's thumbnail
// gallery — imagePath is relative to ImagesRoot, resolved via imageUrl().
export interface ThumbnailGalleryImage {
  id: number
  imagePath: string
  width: number | null
  height: number | null
  // Video position the frame was taken from; null for older rows and for
  // copies of an existing thumbnail.
  timestampSeconds: number | null
  isFavorite: boolean
  createdAt: string
  // The AI enhancement that produced the image (a copy of an enhanced thumbnail); null = plain or unknown.
  enhancedMode: "upscale" | "sharpen" | null
}

/** One image of a library item's `galleryPreview`: a gallery image without its `createdAt` and `enhancedMode` (the Showcase shows no chip). */
export type GalleryPreviewImage = Omit<ThumbnailGalleryImage, "createdAt" | "enhancedMode">

/**
 * The Showcase card's slice of an item's gallery: up to 8 images of the set it shows (the favorites when the item has any,
 * otherwise all its images) in the gallery's default order, and `total`, the size of that whole set (so `total - 7` is the
 * "+N" when it exceeds 8).
 */
export interface GalleryPreview {
  images: GalleryPreviewImage[]
  total: number
}

export interface MissingLibraryFile {
  id: number
  title: string
}

export interface ScanMissingLibraryFilesResult {
  scanned: number
  missing: MissingLibraryFile[]
  // Files that could not be checked (permissions, I/O error); left untouched.
  unreadable: number
}

export type StrayFileRoot = "images" | "media"

export interface StrayFileRef {
  root: StrayFileRoot
  path: string
}

export interface StrayFileEntry extends StrayFileRef {
  sizeBytes: number
  modifiedAt: string
  reason: string
}

export interface StrayFilesResult {
  entries: StrayFileEntry[]
  totals: { count: number; bytes: number }
}

export interface DeleteStrayFilesResult {
  deleted: number
  skipped: number
}

export interface MoveLibraryItemRequest {
  collectionId?: number | null
  folder: string
}

export interface Settings {
  downloadDirectory: string
  maxConcurrentDownloads: number
  maxConcurrentTranscodes: number
  downloadTimeoutMinutes: number
  defaultQuality: string
  defaultDownloadType: DownloadType
  importIgnoredFolders: string[]
  historyAnonymizeUrls: boolean
  historyRetentionDays: number
  downloadLogRetentionDays: number
  libraryView: string
  libraryMode: string
  libraryPaginationEnabled: boolean
  libraryPageSize: number
  dashboardHiddenWidgets: string[]
  thumbnailFrameCount: number
  thumbnailFrameRangeLow: number
  thumbnailFrameRangeHigh: number
  imageConvertFormat: "original" | "jpg" | "png" | "webp"
  privacyEnabled: boolean
  privacyBlurStrength: string
  browseIgnorePrivacy: boolean
  skipDownloadPreview: boolean
  jellyfinEnabled: boolean
  jellyfinUrl: string
  jellyfinApiKey: string
  jellyfinRefreshMode: string
  libraryAutoplay: boolean
  imageCacheLong: boolean
  ytdlpCookiesBrowser: string
  ytdlpCookiesProfile: string
  ytdlpCookiesFile: string
  ytdlpProxy: string
  ytdlpRateLimit: string
  ytdlpRetries: number
  autoBackupIntervalHours: number
  backupRetentionCount: number
  resolutionTierMediumEnabled: boolean
  resolutionThresholdLow: number
  resolutionThresholdHigh: number
  thumbnailResolutionTierMediumEnabled: boolean
  thumbnailResolutionThresholdLow: number
  thumbnailResolutionThresholdHigh: number
  featureSubscriptionsEnabled: boolean
  featureFrameMatchingEnabled: boolean
  featureCompareListEnabled: boolean
  featureFileImportEnabled: boolean
  /** The system log's switch (Settings → History), default on. */
  featureSystemEventsEnabled: boolean
  /** How many of the newest system events are kept; 0 = Unlimited. */
  systemEventsRetentionCount: number
  thumbnailEnhancementEnabled: boolean
  thumbnailEnhancementUrl: string
  thumbnailEnhancementUsername: string
  thumbnailEnhancementPassword: string
  thumbnailEnhancementUpscaler: string
  /** The Sharpen model; "" = follow the Upscale model. */
  thumbnailEnhancementSharpenUpscaler: string
  thumbnailEnhancementMinDim: number
  thumbnailEnhancementFactor: number
  thumbnailEnhancementTargetMode: "factor" | "resolution"
  thumbnailEnhancementTargetDim: number
  thumbnailEnhancementScheduleEnabled: boolean
  thumbnailEnhancementRetentionDays: number
  thumbnailEnhancementAutoApprove: boolean
  thumbnailEnhancementAutoOnDownload: boolean
  thumbnailEnhancementMaxPerSweep: number
}

export interface YtDlpVersionInfo {
  currentVersion: string
  latestVersion: string | null
  updateAvailable: boolean
}

export interface AppVersion {
  version: string
  latestVersion: string | null
  updateAvailable: boolean
}

// Progress snapshot for the background image-derivative backfill (small/
// medium/original WebP tiers for library thumbnails, artist images, and
// collection covers) — GET/POST /settings/backfill-images both return this.
export interface ImageBackfillStatus {
  running: boolean
  startedAt: string | null
  finishedAt: string | null
  libraryProcessed: number
  libraryFailed: number
  artistProcessed: number
  artistFailed: number
  coverProcessed: number
  coverFailed: number
}

export interface DownloadPreview {
  title: string
  uploader: string
  uploadDate: string
  duration: number
  thumbnail: string
  resolution: string | null
  isPlaylist: boolean
  playlistTitle: string | null
  playlistCount: number
  // false only for a pure playlist link, where "Only this video" has no video to fall back to
  singleVideoAvailable: boolean
  duplicate: DuplicateInfo | null
}

export interface DuplicateInfo {
  libraryItemId: number
  title: string
  thumbnail: string | null
  downloadedAt: string
  /** The matched item is private by the library privacy rule: show its title hashed, hide its thumbnail. */
  blurred: boolean
}

export type PlaylistMode = "current" | "entire" | "range" | "first_n"

export interface CreatePlaylistDownloadRequest {
  url: string
  collectionId?: number | null
  downloadType: DownloadType
  quality?: string
  audioFormat?: string
  playlistMode: PlaylistMode
  playlistStart?: number
  playlistEnd?: number
  playlistLimit?: number
  skipDuplicates: boolean
}

export interface CreateBatchDownloadRequest {
  items: CreateDownloadRequest[]
  skipDuplicates: boolean
}

export interface QueuedItem {
  id: number
  url: string
}

export interface SkippedItem {
  url: string
  title: string
  /** The matched library item. Absent when `reason` is "duplicate_in_batch" (nothing is in the library yet). */
  libraryItemId?: number
  /** The matched item is private by the library privacy rule: show its title hashed. */
  blurred: boolean
  /** "in_library" (also assumed when absent, for older servers) or "duplicate_in_batch". */
  reason?: "in_library" | "duplicate_in_batch"
}

export interface FailedItem {
  url: string
  error: string
}

export interface EnqueueResult {
  queued: QueuedItem[]
  skipped: SkippedItem[]
  failed: FailedItem[]
}

export interface UpdateSettingsRequest {
  maxConcurrentDownloads?: number
  maxConcurrentTranscodes?: number
  downloadTimeoutMinutes?: number
  defaultQuality?: string
  defaultDownloadType?: DownloadType
  importIgnoredFolders?: string[]
  historyAnonymizeUrls?: boolean
  historyRetentionDays?: number
  downloadLogRetentionDays?: number
  libraryView?: string
  libraryMode?: string
  libraryPaginationEnabled?: boolean
  libraryPageSize?: number
  dashboardHiddenWidgets?: string[]
  thumbnailFrameCount?: number
  thumbnailFrameRangeLow?: number
  thumbnailFrameRangeHigh?: number
  imageConvertFormat?: "original" | "jpg" | "png" | "webp"
  privacyEnabled?: boolean
  privacyBlurStrength?: string
  browseIgnorePrivacy?: boolean
  skipDownloadPreview?: boolean
  jellyfinEnabled?: boolean
  jellyfinUrl?: string
  jellyfinApiKey?: string
  jellyfinRefreshMode?: string
  libraryAutoplay?: boolean
  imageCacheLong?: boolean
  ytdlpCookiesBrowser?: string
  ytdlpCookiesProfile?: string
  ytdlpCookiesFile?: string
  ytdlpProxy?: string
  ytdlpRateLimit?: string
  ytdlpRetries?: number
  autoBackupIntervalHours?: number
  backupRetentionCount?: number
  resolutionTierMediumEnabled?: boolean
  resolutionThresholdLow?: number
  resolutionThresholdHigh?: number
  thumbnailResolutionTierMediumEnabled?: boolean
  thumbnailResolutionThresholdLow?: number
  thumbnailResolutionThresholdHigh?: number
  featureSubscriptionsEnabled?: boolean
  featureFrameMatchingEnabled?: boolean
  featureCompareListEnabled?: boolean
  featureFileImportEnabled?: boolean
  featureSystemEventsEnabled?: boolean
  systemEventsRetentionCount?: number
  thumbnailEnhancementEnabled?: boolean
  thumbnailEnhancementUrl?: string
  thumbnailEnhancementUsername?: string
  thumbnailEnhancementPassword?: string
  thumbnailEnhancementUpscaler?: string
  thumbnailEnhancementSharpenUpscaler?: string
  thumbnailEnhancementMinDim?: number
  thumbnailEnhancementFactor?: number
  thumbnailEnhancementTargetMode?: "factor" | "resolution"
  thumbnailEnhancementTargetDim?: number
  thumbnailEnhancementScheduleEnabled?: boolean
  thumbnailEnhancementRetentionDays?: number
  thumbnailEnhancementAutoApprove?: boolean
  thumbnailEnhancementAutoOnDownload?: boolean
  thumbnailEnhancementMaxPerSweep?: number
}

export interface BackupHistoryEntry {
  id: number
  createdAt: string
  triggerType: "manual" | "scheduled"
  status: "success" | "failed"
  fileName: string | null
  fileSizeBytes: number | null
  libraryItemsCount: number | null
  collectionsCount: number | null
  tagsCount: number | null
  artistsCount: number | null
  errorMessage: string | null
}

export interface BackupPreviewCollection {
  path: string[]
  name: string
}

export interface BackupPreviewItem {
  title: string
  originalUrl: string
  collectionPath?: string[]
  artistName?: string
  tags?: string[]
  isGhost?: boolean
}

export interface BackupContentPreview {
  settingsCount: number
  collections: BackupPreviewCollection[]
  tags: string[]
  artists: string[]
  items: BackupPreviewItem[]
}

export interface ScannedFile {
  path: string
  filename: string
  sizeBytes: number
  durationSeconds: number | null
  resolution: string | null
  collectionPath: string
  newCollectionPath: string
}

export interface ImportRequest {
  path: string
  originalUrl?: string
}

export interface HistoryItem {
  id: number
  downloadId: number | null
  url: string
  title: string | null
  thumbnail: string | null
  status: DownloadStatus
  errorMessage: string | null
  createdAt: string
}

export interface LogEntry {
  id: number
  title: string | null
  url: string
  status: DownloadStatus
  ytdlpCommand: string | null
  exitCode: number | null
  stdoutTail: string | null
  stderrTail: string | null
  retryCount: number
  errorMessage: string | null
  createdAt: string
  completedAt: string | null
}

export interface BackupEnvelope {
  packrat: boolean
  version: number
  kind: "settings" | "library"
  exportedAt: string
  encrypted: boolean
  salt?: string
  data: string
}

// A settings value a restore changed or left out instead of writing it as it was in the file:
// "clamped" (a number lowered to its limit; `from`/`to` are set), "skipped" (the stored value
// stays) or "dropped" (unknown entries of a list removed).
export interface SettingAdjustment {
  key: string
  action: "clamped" | "skipped" | "dropped"
  from?: number
  to?: number
}

export interface BackupImportSettingsResult {
  applied: number
  // Absent on an older server.
  adjusted?: SettingAdjustment[]
}

// A bundle collection matched to an existing one by display name, because no collection had the
// bundle's folder name (the folder was renamed after the backup). `path` is the bundle's folder
// chain, `existingPath` the folder chain of the collection it matched.
export interface CollectionMatch {
  path: string[]
  name: string
  existingPath: string[]
}

// A collection a restore created under its folder name because the bundle's display name was taken.
export interface CollectionNameKept {
  path: string[]
  wantedName: string
  keptName: string
}

// A bundle collection that could be neither matched nor created; its `items` were imported
// uncategorized.
export interface UnresolvedCollection {
  path: string[]
  reason: string
  items: number
}

export interface BackupImportLibraryResult {
  collectionsEnsured: number
  tagsCreated: number
  artistsCreated: number
  downloadsQueued: number
  ghostsCreated: number
  // Added later than the fields above: optional so a result from an older server still type-checks.
  collectionsCreated?: number
  collectionsMatchedByName?: number
  matchedByName?: CollectionMatch[] | null
  collectionsNameKept?: CollectionNameKept[] | null
  unresolvedCollections?: UnresolvedCollection[] | null
}

// LibraryImportMode picks what an import does with an item that has a saved
// URL — "download" (default) queues a redownload, "ghostOnly" recreates
// every item as a placeholder instead. Items with no URL (or already
// ghost-status) become ghosts either way.
export type LibraryImportMode = "download" | "ghostOnly"

export interface BackupRestoreFullResult {
  settingsApplied: number
  library: BackupImportLibraryResult
  adjusted?: SettingAdjustment[]
}

export interface FullImportPreview {
  settingsCount: number
  library: LibraryImportPreview
}

export interface PreviewCollectionEntry {
  path: string[]
  name: string
  isNew: boolean
  // The import will use the existing collection at `existingPath` (matched by display name).
  matchedByName?: boolean
  existingPath?: string[]
  unresolved?: boolean
}

export interface PreviewLibraryItem {
  title: string
  originalUrl: string
  collectionPath?: string[]
  artistName?: string
  tags?: string[]
  downloadType?: string
  quality?: string
  year?: number
  alreadyInLibrary: boolean
  isGhost?: boolean
}

export interface LibraryImportPreview {
  collections: PreviewCollectionEntry[]
  collectionsNew: number
  collectionsMatchedByName?: number
  collectionsNameKept?: CollectionNameKept[] | null
  unresolvedCollections?: UnresolvedCollection[] | null
  tags: string[]
  tagsNew: number
  artists: string[]
  artistsNew: number
  items: PreviewLibraryItem[]
  alreadyInLibrary: number
}

export interface Stats {
  activeDownloads: number
  queuedDownloads: number
  completedToday: number
  libraryVideoCount: number
  libraryAudioCount: number
  libraryImageCount: number
  // Ghost (no-file placeholder) subset of the three counts above.
  libraryVideoGhostCount: number
  libraryAudioGhostCount: number
  libraryImageGhostCount: number
  totalStorageBytes: number
  // Describe the filesystem underlying the server's media root, not the
  // whole host — 0/0 if the disk-usage lookup failed server-side.
  diskTotalBytes: number
  diskFreeBytes: number
}

// One calendar day's tally from GET /stats/library-growth, oldest first.
// cumulative is a running total over the item's entire history, not just
// the returned range.
export interface LibraryGrowthPoint {
  date: string
  count: number
  cumulative: number
}

// One standard resolution step's item count from GET
// /stats/resolution-breakdown — always includes every step (0 count if
// empty), in ascending step order.
export interface ResolutionBreakdownPoint {
  step: number
  count: number
}

// A saved channel/playlist URL, periodically re-checked for new uploads —
// see internal/subscriptions on the backend. knownEntryCount is how many
// entries have ever been seen (baseline + every new one found since).
export interface Subscription {
  id: number
  url: string
  title: string
  mediaType: "video" | "audio"
  collectionId: number | null
  collectionName: string | null
  tags: string[]
  autoDownload: boolean
  generateNfo: boolean
  checkIntervalHours: number
  enabled: boolean
  lastCheckedAt: string | null
  lastCheckError: string | null
  knownEntryCount: number
  unseenEntryCount: number
  createdAt: string
}

// url/mediaType are immutable after creation — see UpdateSubscriptionRequest.
export interface CreateSubscriptionRequest {
  url: string
  mediaType: "video" | "audio"
  collectionId?: number
  tags?: string[]
  autoDownload: boolean
  generateNfo: boolean
  checkIntervalHours: number
}

export interface UpdateSubscriptionRequest {
  collectionId?: number | null
  tags: string[]
  autoDownload: boolean
  generateNfo: boolean
  checkIntervalHours: number
  enabled: boolean
}

export interface CheckSubscriptionResult {
  newItemsFound: number
}

// One row of a subscription's "Known items" dialog. Entries recorded before
// the metadata migration have title/url as "" and durationSeconds as null —
// there's nothing to act on for those, they just render as "Unknown."
export interface SubscriptionEntry {
  sourceId: string
  title: string
  url: string
  durationSeconds: number | null
  libraryItemId: number | null
  seenAt: string | null
  firstSeenAt: string
  // The library item this entry is effectively associated with, if any —
  // libraryItemId (whether set by a prior ghost/download or a manual
  // "Link to library item…") when present, otherwise a fallback URL/
  // video-id soft match. A video already in the library through some
  // other route (manual download, a different subscription, import, or
  // an explicit manual link) shows up here even when libraryItemId itself
  // is null.
  linkedLibraryItemId: number | null
  linkedLibraryItemIsGhost: boolean
}

// One row of the AI Enhancement page's history table — one attempted item,
// success or failed. The dimension/size fields are null when the
// corresponding step never completed (e.g. a connection failure leaves
// enhancedWidth/Height/SizeBytes null but originalWidth/Height/SizeBytes
// set).
export interface ThumbnailEnhancementHistoryEntry {
  id: number
  libraryItemId: number | null
  itemTitle: string
  status: "success" | "failed"
  originalWidth: number | null
  originalHeight: number | null
  enhancedWidth: number | null
  enhancedHeight: number | null
  originalSizeBytes: number | null
  enhancedSizeBytes: number | null
  error: string | null
  createdAt: string
  // Reflect the item's *current* live state (whether a pre-enhancement
  // backup still exists), not this specific historical attempt — every
  // row for the same item shows the same values.
  hasOriginalBackup: boolean
  // Relative to ImagesRoot — serve via imageUrl(). The backup, at its
  // original (pre-enhancement) resolution.
  originalThumbnailPath: string | null
  // Relative to MediaRoot — serve via mediaFileUrl(), NOT imageUrl(). The
  // raw sidecar file at its actual enhanced resolution, not a downscaled
  // WebP tier, so it's a fair visual comparison against originalThumbnailPath.
  enhancedThumbnailPath: string | null
  // Set once this row's own enhancement was undone by a later revert — a
  // real historical fact about this specific row, unlike hasOriginalBackup
  // above which reflects current item state.
  revertedAt: string | null
  triggerType: "manual" | "scheduled" | "auto"
  // "upscale" (the original feature, resized per the factor/target-size
  // setting) or "sharpen" (denoise/detail pass only, output stays the same
  // size — manual-only, from the Library toolbar or an item's Thumbnail menu).
  mode: "upscale" | "sharpen"
  // Same rule as LibraryItem.blurred for the item's current collection/tags;
  // false when privacy is off or the item was deleted (libraryItemId null).
  blurred: boolean
}

// ThumbnailEnhancementHistoryListResponse is the paginated wrapper around
// ThumbnailEnhancementHistoryEntry rows — {entries,total} convention, same
// as the Library page's list response.
export interface ThumbnailEnhancementHistoryListResponse {
  entries: ThumbnailEnhancementHistoryEntry[]
  total: number
}

// Queued (not "enhanced") — the run is fire-and-forget: this is how many
// items were handed off to the background sweep, not how many have
// finished. Live per-item progress arrives separately over the
// enhance_progress WebSocket event.
export interface RunThumbnailEnhancementResult {
  queued: number
  /** Image items left out of a bulk upscale/sharpen (their thumbnail is the image file itself); absent when 0. */
  skipped?: number
  /** Bulk Upscale only, target-size scaling: items left out because their thumbnail is already at or above the target size; absent when 0. */
  skippedAtTarget?: number
}

// Configured is false whenever the feature is disabled or has no URL saved
// yet — reachable/error are meaningless in that case, there's nothing to
// probe.
export interface ThumbnailEnhancementStatus {
  configured: boolean
  reachable: boolean
  error: string | null
}

// Configured is false whenever no ytdlp_proxy is saved — reachable is
// meaningless in that case, there's nothing to probe.
export interface ProxyStatus {
  configured: boolean
  reachable: boolean
}

// One row of the "Preview eligible items" dialog — a live snapshot of what
// the next "Enhance now" click (or scheduled sweep) would consider, not a
// completed attempt like ThumbnailEnhancementHistoryEntry.
export interface ThumbnailEnhancementEligibleItem {
  libraryItemId: number
  itemTitle: string
  width: number
  height: number
  artistName: string | null
  collectionName: string | null
  // Set when this item's most recent attempt failed within the last hour —
  // automatic runs skip it, but it still appears here so it stays manually
  // retryable.
  recentlyFailedAt: string | null
  // Client-only — patched in live by useDownloadsSocket from the
  // enhance_progress WebSocket event, not part of the initial fetch.
  isProcessing?: boolean
}

export type AddSubscriptionEntryMode = "ghost" | "download"

export interface AddSubscriptionEntryResult {
  mode: AddSubscriptionEntryMode
  libraryItemId?: number
  downloadId?: number
}

// A sidebar Actions menu entry, defined server-side by PACKRAT_ACTION_<N>_*
// env vars. Its URL and token never reach the browser.
export interface HostAction {
  id: string
  label: string
  confirm: boolean
}

// What the action's target answered. ok mirrors a 2xx status; message is the
// target's JSON "message" (or the start of its body).
export interface RunHostActionResult {
  ok: boolean
  status: number
  message: string
}

// --- System log (Logs page → System, Settings → History) ---

export type SystemEventLevel = "info" | "warning" | "error"
export type SystemEventSortKey = "createdAt" | "level" | "category"

export interface SystemEvent {
  id: number
  /** RFC 3339, UTC. */
  createdAt: string
  level: SystemEventLevel
  category: string
  message: string
  /** A small JSON object, or null. */
  details: Record<string, unknown> | null
}

/** The server-side query of GET /api/system-events. Empty / undefined fields are not sent. */
export interface SystemEventQuery {
  levels?: string[]
  categories?: string[]
  q?: string
  /** YYYY-MM-DD or RFC 3339; inclusive. */
  from?: string
  to?: string
  sort?: SystemEventSortKey
  dir?: "asc" | "desc"
  page?: number
  pageSize?: number
}

export interface SystemEventsResponse {
  items: SystemEvent[]
  total: number
  page: number
  pageSize: number
}

export interface SystemEventFacet {
  value: string
  count: number
}

export interface SystemEventFacets {
  levels: SystemEventFacet[]
  categories: SystemEventFacet[]
}

/** Exactly one of the two. */
export type DeleteSystemEventsRequest = { ids: number[] } | { all: true }
