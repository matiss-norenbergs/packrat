package repository

import (
	"context"
	"database/sql"
	"fmt"
	"math"
	"strconv"
	"strings"
	"time"

	"packrat/backend/internal/models"
)

// ResolutionSteps are the standard resolution heights the dashboard's
// resolution-breakdown chart buckets into — mirrors frontend/src/lib/
// resolution.ts's RESOLUTION_STEPS (kept in sync manually, same as that
// file's own comment about UpdateSettingsRequest's oneof= constraint).
var ResolutionSteps = []int{480, 720, 1080, 1440, 2160, 4320}

type LibraryRepo struct {
	db dbtx
	// rawDB is always the real connection pool (never a WithTx substitution),
	// for the few methods that open their own transaction.
	rawDB *sql.DB
}

func NewLibraryRepo(db *sql.DB) *LibraryRepo {
	return &LibraryRepo{db: db, rawDB: db}
}

// WithTx returns a copy of r whose queries run against tx instead of the
// underlying connection pool — see TagsRepo.WithTx for the full rationale.
func (r *LibraryRepo) WithTx(tx *sql.Tx) *LibraryRepo {
	cp := *r
	cp.db = tx
	return &cp
}

func (r *LibraryRepo) Create(ctx context.Context, item *models.LibraryItem) (int64, error) {
	return r.create(ctx, r.db, item)
}

// CreateWithTags inserts item and attaches tagIDs in one transaction, so a
// failure while tagging leaves no row behind. tagIDs must already exist (the
// caller resolves them with TagsRepo.GetOrCreateByNames first: that takes the
// tags mutex, which must not be taken inside an open transaction).
func (r *LibraryRepo) CreateWithTags(ctx context.Context, item *models.LibraryItem, tagIDs []int64) (int64, error) {
	tx, err := r.rawDB.BeginTx(ctx, nil)
	if err != nil {
		return 0, fmt.Errorf("beginning library create transaction: %w", err)
	}
	defer tx.Rollback()

	id, err := r.create(ctx, tx, item)
	if err != nil {
		return 0, err
	}
	for _, tagID := range tagIDs {
		if _, err := tx.ExecContext(ctx, `INSERT INTO library_tags (library_id, tag_id) VALUES (?, ?)`, id, tagID); err != nil {
			return 0, fmt.Errorf("attaching tag %d: %w", tagID, err)
		}
	}
	if err := tx.Commit(); err != nil {
		return 0, fmt.Errorf("committing library create: %w", err)
	}
	return id, nil
}

func (r *LibraryRepo) create(ctx context.Context, db dbtx, item *models.LibraryItem) (int64, error) {
	res, err := db.ExecContext(ctx, `
		INSERT INTO library (download_id, title, filename, path, collection_id, folder, original_url,
		                      video_id, uploader, duration, resolution, media_type, thumbnail, thumbnail_small_path, thumbnail_medium_path,
		                      description, artist_id, release_year,
		                      sequence_number, season_number, generate_nfo, status, file_size_bytes,
		                      download_type, download_quality, download_audio_format)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		item.DownloadID, item.Title, item.Filename, item.Path, item.CollectionID, item.Folder, item.OriginalURL,
		item.VideoID, item.Uploader, item.Duration, item.Resolution, item.MediaType, item.Thumbnail, item.ThumbnailSmallPath, item.ThumbnailMediumPath,
		item.Description, item.ArtistID, item.ReleaseYear,
		item.SequenceNumber, item.SeasonNumber, item.GenerateNFO, item.Status, item.FileSizeBytes,
		item.DownloadSettings.DownloadType, item.DownloadSettings.Quality, item.DownloadSettings.AudioFormat,
	)
	if err != nil {
		return 0, fmt.Errorf("inserting library item: %w", err)
	}
	return res.LastInsertId()
}

func (r *LibraryRepo) Get(ctx context.Context, id int64) (*models.LibraryItem, error) {
	row := r.db.QueryRowContext(ctx, librarySelectColumns+` WHERE l.id = ?`, id)
	item, err := scanLibraryItem(row)
	if err == sql.ErrNoRows {
		return nil, ErrNotFound
	}
	return item, err
}

// GetByIDs batch-fetches library items by id, keyed by id. It uses the same
// select columns and scan as Get/List/Query (so collection name, artist name,
// thumbnail paths and every privacy-relevant field are identical), chunked so
// an arbitrarily long id list stays under SQLite's variable limit. Ids with no
// row are simply absent from the map.
func (r *LibraryRepo) GetByIDs(ctx context.Context, ids []int64) (map[int64]models.LibraryItem, error) {
	out := make(map[int64]models.LibraryItem, len(ids))
	if len(ids) == 0 {
		return out, nil
	}
	err := inChunks(ids, inChunkSize, func(chunk []int64) error {
		rows, err := r.db.QueryContext(ctx, librarySelectColumns+` WHERE l.id IN (`+placeholderList(len(chunk))+`)`, anySlice(chunk)...)
		if err != nil {
			return fmt.Errorf("batch-fetching library items: %w", err)
		}
		defer rows.Close()
		for rows.Next() {
			item, err := scanLibraryItem(rows)
			if err != nil {
				return err
			}
			out[item.ID] = *item
		}
		return rows.Err()
	})
	if err != nil {
		return nil, err
	}
	return out, nil
}

// ListThumbnailEnhancementCandidates returns, newest downloaded first (the
// order List gives; ties by id, newest first), the library items whose sidecar
// thumbnail MAY be below minDim, decided from the dimensions stored on the row:
// a file-backed item (path and thumbnail set) whose stored width/height is
// missing (never probed — legacy rows) or whose longest stored side is under
// minDim. Items already stored at minDim or above are left out, so the AI
// enhancement scan opens only these files instead of every thumbnail. The file
// stays the authority: the caller probes each candidate and checks it again.
// Image items are never candidates: their thumbnail is the media file itself
// (media_type NULL is kept in SQL, then a legacy row whose file extension says
// image is dropped in Go, via LibraryItem.IsImageItem).
func (r *LibraryRepo) ListThumbnailEnhancementCandidates(ctx context.Context, minDim int) ([]models.LibraryItem, error) {
	query := librarySelectColumns + `
		WHERE l.path != '' AND l.thumbnail IS NOT NULL
		  AND (l.media_type IS NULL OR l.media_type != 'image')
		  AND (l.thumbnail_width IS NULL OR l.thumbnail_height IS NULL
		       OR MAX(l.thumbnail_width, l.thumbnail_height) < ?)` +
		libraryOrderBy("downloadedAt", "desc") + `, l.id DESC`
	rows, err := r.db.QueryContext(ctx, query, minDim)
	if err != nil {
		return nil, fmt.Errorf("listing thumbnail enhancement candidates: %w", err)
	}
	defer rows.Close()
	var out []models.LibraryItem
	for rows.Next() {
		item, err := scanLibraryItem(rows)
		if err != nil {
			return nil, err
		}
		if item.IsImageItem() {
			continue
		}
		out = append(out, *item)
	}
	return out, rows.Err()
}

// FindDuplicate returns the library item matching originalURL or videoID
// (either may be empty, in which case that half of the match is skipped),
// or nil if none exists. Used for duplicate-detection before queuing a new
// download — nil-means-not-found, unlike Get's ErrNotFound, since "no
// duplicate" is an expected, non-exceptional outcome here.
func (r *LibraryRepo) FindDuplicate(ctx context.Context, originalURL, videoID string) (*models.LibraryItem, error) {
	if originalURL == "" && videoID == "" {
		return nil, nil
	}

	var conditions []string
	var args []any
	if originalURL != "" {
		conditions = append(conditions, `l.original_url = ?`)
		args = append(args, originalURL)
	}
	if videoID != "" {
		conditions = append(conditions, `l.video_id = ?`)
		args = append(args, videoID)
	}

	query := librarySelectColumns + ` WHERE (` + strings.Join(conditions, " OR ") + `) LIMIT 1`
	row := r.db.QueryRowContext(ctx, query, args...)
	item, err := scanLibraryItem(row)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	return item, err
}

// DuplicateQuery is one FindDuplicate lookup's input — the batched
// counterpart's per-entry key.
type DuplicateQuery struct {
	URL     string
	VideoID string
}

// FindDuplicates batches FindDuplicate across many URL/videoID pairs into a
// single query instead of one round trip per entry — used by enqueueBatch so
// a large playlist/bulk-download submission with skipDuplicates costs one
// query, not N. The returned map is keyed by the input slice's index;
// entries with no match are simply absent.
func (r *LibraryRepo) FindDuplicates(ctx context.Context, queries []DuplicateQuery) (map[int]*models.LibraryItem, error) {
	result := make(map[int]*models.LibraryItem)
	if len(queries) == 0 {
		return result, nil
	}

	urlSet := make(map[string]bool)
	videoIDSet := make(map[string]bool)
	for _, q := range queries {
		if q.URL != "" {
			urlSet[q.URL] = true
		}
		if q.VideoID != "" {
			videoIDSet[q.VideoID] = true
		}
	}
	if len(urlSet) == 0 && len(videoIDSet) == 0 {
		return result, nil
	}

	var conditions []string
	var args []any
	if len(urlSet) > 0 {
		// One JSON parameter instead of a placeholder per value, so a huge
		// playlist can't exceed SQLite's variable limit.
		conditions = append(conditions, `l.original_url IN (SELECT value FROM json_each(?))`)
		urls := make([]string, 0, len(urlSet))
		for u := range urlSet {
			urls = append(urls, u)
		}
		args = append(args, jsonArrayArg(urls))
	}
	if len(videoIDSet) > 0 {
		conditions = append(conditions, `l.video_id IN (SELECT value FROM json_each(?))`)
		vids := make([]string, 0, len(videoIDSet))
		for v := range videoIDSet {
			vids = append(vids, v)
		}
		args = append(args, jsonArrayArg(vids))
	}

	rows, err := r.db.QueryContext(ctx, librarySelectColumns+` WHERE `+strings.Join(conditions, " OR "), args...)
	if err != nil {
		return nil, fmt.Errorf("batch-finding duplicates: %w", err)
	}
	defer rows.Close()

	byURL := make(map[string]*models.LibraryItem)
	byVideoID := make(map[string]*models.LibraryItem)
	for rows.Next() {
		item, err := scanLibraryItem(rows)
		if err != nil {
			return nil, err
		}
		if item.OriginalURL != nil {
			byURL[*item.OriginalURL] = item
		}
		if item.VideoID != nil && *item.VideoID != "" {
			byVideoID[*item.VideoID] = item
		}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}

	for i, q := range queries {
		if q.URL != "" {
			if item, ok := byURL[q.URL]; ok {
				result[i] = item
				continue
			}
		}
		if q.VideoID != "" {
			if item, ok := byVideoID[q.VideoID]; ok {
				result[i] = item
			}
		}
	}
	return result, nil
}

// List returns the entire library, unfiltered — used by call sites that
// genuinely need every row (ListPaths-adjacent bookkeeping, Stats, the item
// detail page's sibling strip), as opposed to Query's search/filter/sort/
// pagination used by the Library page itself.
func (r *LibraryRepo) List(ctx context.Context) ([]models.LibraryItem, error) {
	items, _, err := r.Query(ctx, LibraryQuery{SortKey: "downloadedAt", SortDir: "desc"})
	return items, err
}

// LibraryQuery describes a filtered, sorted, optionally-paginated fetch of
// the library — built by Query into one parameterized SQL statement rather
// than fetching everything and filtering in Go/JS.
type LibraryQuery struct {
	Search                string   // matched via FTS5 MATCH against library_fts (title/filename/uploader/description/folder/original_url); empty = no filter
	CollectionID          *int64   // exact match; nil (with CollectionIDIsNull false) = no filter
	CollectionIDIsNull    bool     // true = filter to collection_id IS NULL (uncategorized items) — folder view's root, distinct from "no filter at all"
	CollectionIDs         []int64  // IN-match against a set of ids; used by bulk-selection resolution (a folder + its nested subcollections), independent of CollectionID/CollectionIDIsNull — takes precedence over both when non-empty
	ArtistID              *int64   // exact match on artist_id; nil = no filter
	ArtistIDIsNull        bool     // true = filter to artist_id IS NULL (items without an artist), distinct from "no filter"; ignored when ArtistID is set
	IncludeSubcollections bool     // with CollectionID only: match that collection and all its descendants (recursive CTE on parent_id); no effect with CollectionIDs / CollectionIDIsNull
	Year                  *int     // exact match on release_year; nil = no filter
	Tags                  []string // AND semantics — an item must have every tag
	InProgress            bool     // true = filter to items eligible for "Continue Watching": a position tracked, past the barely-started floor, and short of the credits-rolled ceiling (see continueWatching* constants)
	HideGhosts            bool     // true = exclude ghost (no-file placeholder) items; false = no filter (ghosts show inline like any other item, the default)
	SortKey               string   // downloadedAt|title|filename|year|duration|sequenceNumber|lastWatchedAt
	SortDir               string   // asc|desc
	Page                  int      // 1-based; 0 means "no pagination", return every matching row
	PageSize              int      // only used when Page > 0; defaults to 48 if <= 0
}

// Mirrors BrowsePage.tsx's former client-side Continue Watching filter
// (CONTINUE_WATCHING_MIN_SECONDS/CONTINUE_WATCHING_MAX_FRACTION), now
// evaluated in SQL so the endpoint only returns rows actually eligible
// instead of the caller fetching everything to filter itself.
const (
	continueWatchingMinSeconds  = 5
	continueWatchingMaxFraction = 0.95
)

var librarySortColumns = map[string]string{
	"downloadedAt":   "l.downloaded_at",
	"title":          "l.title",
	"filename":       "l.filename",
	"year":           "l.release_year",
	"duration":       "l.duration",
	"sequenceNumber": "l.sequence_number",
	"lastWatchedAt":  "l.last_watched_at",
}

// librarySortNotNull lists the sort columns declared NOT NULL in the schema.
// Those skip the `IS NULL` ordering term: it never changes their result, and
// it stops SQLite from reading the column's index in order (the default
// downloaded_at sort used to plan as a full scan + temp b-tree).
var librarySortNotNull = map[string]bool{
	"l.downloaded_at": true,
	"l.title":         true,
	"l.filename":      true,
}

// libraryOrderBy builds the ORDER BY clause for a Query sort key/direction.
func libraryOrderBy(sortKey, dir string) string {
	sortDir := "DESC"
	if dir == "asc" {
		sortDir = "ASC"
	}
	if sortKey == "seasonNumber" {
		// The list view's combined Season/Episode column sorts on both
		// fields together (season first, sequence as the tiebreaker within
		// a season) — the only sort key backed by two columns instead of one.
		return fmt.Sprintf(
			" ORDER BY l.season_number IS NULL, l.season_number %s, l.sequence_number IS NULL, l.sequence_number %s",
			sortDir, sortDir,
		)
	}
	sortCol, ok := librarySortColumns[sortKey]
	if !ok {
		sortCol = "l.downloaded_at"
	}
	if librarySortNotNull[sortCol] {
		return fmt.Sprintf(" ORDER BY %s %s", sortCol, sortDir)
	}
	// "<col> IS NULL" sorts ASC (0 before 1), so nulls always land last
	// regardless of the requested direction — matches the frontend's old
	// compareValues behavior.
	return fmt.Sprintf(" ORDER BY %s IS NULL, %s %s", sortCol, sortCol, sortDir)
}

// buildFTSMatchQuery turns free-text user input into a safe FTS5 MATCH
// expression: each whitespace-separated word becomes a quoted prefix term
// (quotes prevent the user's text from being parsed as FTS5 query syntax —
// operators like AND/OR/NOT/NEAR, parens, colons — and doubling any embedded
// quote escapes it). Space-separated terms are implicitly ANDed by FTS5, so
// "big meteor" requires both words to match, in any column, in any order.
func buildFTSMatchQuery(search string) string {
	words := strings.Fields(search)
	parts := make([]string, 0, len(words))
	for _, w := range words {
		escaped := strings.ReplaceAll(w, `"`, `""`)
		parts = append(parts, `"`+escaped+`"*`)
	}
	return strings.Join(parts, " ")
}

// Query builds one parameterized statement covering search + filters + sort
// + optional pagination, returning the matching page (or everything, when
// Page is 0) along with the total match count (for building "Page X of Y").
func (r *LibraryRepo) Query(ctx context.Context, q LibraryQuery) ([]models.LibraryItem, int, error) {
	var joins strings.Builder
	var conditions []string
	var args []any

	if ftsQuery := buildFTSMatchQuery(q.Search); ftsQuery != "" {
		joins.WriteString(` JOIN library_fts ON library_fts.rowid = l.id`)
		conditions = append(conditions, `library_fts MATCH ?`)
		args = append(args, ftsQuery)
	}
	if len(q.CollectionIDs) > 0 {
		conditions = append(conditions, `l.collection_id IN (SELECT value FROM json_each(?))`)
		args = append(args, jsonArrayArg(q.CollectionIDs))
	} else if q.CollectionIDIsNull {
		conditions = append(conditions, `l.collection_id IS NULL`)
	} else if q.CollectionID != nil {
		if q.IncludeSubcollections {
			// The collection and every descendant, resolved server-side. UNION (not UNION ALL) drops
			// repeated ids, so a parent_id cycle ends instead of looping; the walk uses idx_collections_parent_id.
			conditions = append(conditions, `l.collection_id IN (
				WITH RECURSIVE sub(id) AS (
					SELECT ?
					UNION
					SELECT c.id FROM collections c JOIN sub ON c.parent_id = sub.id
				) SELECT id FROM sub)`)
		} else {
			conditions = append(conditions, `l.collection_id = ?`)
		}
		args = append(args, *q.CollectionID)
	}
	if q.ArtistID != nil {
		conditions = append(conditions, `l.artist_id = ?`)
		args = append(args, *q.ArtistID)
	} else if q.ArtistIDIsNull {
		conditions = append(conditions, `l.artist_id IS NULL`)
	}
	if q.Year != nil {
		conditions = append(conditions, `l.release_year = ?`)
		args = append(args, *q.Year)
	}
	if q.InProgress {
		conditions = append(conditions,
			`l.playback_position_seconds IS NOT NULL AND l.playback_position_seconds >= ? AND (l.duration IS NULL OR l.playback_position_seconds < l.duration * ?) AND l.last_watched_at IS NOT NULL`)
		args = append(args, continueWatchingMinSeconds, continueWatchingMaxFraction)
	}
	if q.HideGhosts {
		conditions = append(conditions, `l.status != 'ghost'`)
	}
	for _, tag := range q.Tags {
		conditions = append(conditions, `EXISTS (SELECT 1 FROM library_tags lt JOIN tags t ON t.id = lt.tag_id WHERE lt.library_id = l.id AND t.name = ?)`)
		args = append(args, tag)
	}

	where := ""
	if len(conditions) > 0 {
		where = " WHERE " + strings.Join(conditions, " AND ")
	}

	var total int
	countQuery := `SELECT COUNT(*) FROM library l` + joins.String() + where
	if err := r.db.QueryRowContext(ctx, countQuery, args...).Scan(&total); err != nil {
		return nil, 0, fmt.Errorf("counting library items: %w", err)
	}

	orderBy := libraryOrderBy(q.SortKey, q.SortDir)

	listQuery := librarySelectPrefix + libraryFromClause + joins.String() + where + orderBy
	listArgs := append([]any{}, args...)
	if q.Page > 0 {
		pageSize := q.PageSize
		if pageSize <= 0 {
			pageSize = 48
		}
		listQuery += " LIMIT ? OFFSET ?"
		listArgs = append(listArgs, pageSize, (q.Page-1)*pageSize)
	}

	rows, err := r.db.QueryContext(ctx, listQuery, listArgs...)
	if err != nil {
		return nil, 0, fmt.Errorf("querying library: %w", err)
	}
	defer rows.Close()

	var out []models.LibraryItem
	for rows.Next() {
		item, err := scanLibraryItem(rows)
		if err != nil {
			return nil, 0, err
		}
		out = append(out, *item)
	}
	if err := rows.Err(); err != nil {
		return nil, 0, err
	}
	return out, total, nil
}

func (r *LibraryRepo) Delete(ctx context.Context, id int64) error {
	res, err := r.db.ExecContext(ctx, `DELETE FROM library WHERE id = ?`, id)
	if err != nil {
		return fmt.Errorf("deleting library item: %w", err)
	}
	n, err := res.RowsAffected()
	if err != nil {
		return err
	}
	if n == 0 {
		return ErrNotFound
	}
	return nil
}

func (r *LibraryRepo) UpdateTitle(ctx context.Context, id int64, title string) error {
	res, err := r.db.ExecContext(ctx, `UPDATE library SET title = ? WHERE id = ?`, title, id)
	if err != nil {
		return fmt.Errorf("updating library title: %w", err)
	}
	return checkRowsAffected(res)
}

// UpdateFilename is used by Rename when the physical filename changes —
// the file itself has already been renamed on disk by the caller via
// fsutil.RenameAll before this is called.
func (r *LibraryRepo) UpdateFilename(ctx context.Context, id int64, filename, path string, thumbnail *string) error {
	res, err := r.db.ExecContext(ctx, `
		UPDATE library SET filename = ?, path = ?, thumbnail = ? WHERE id = ?`,
		filename, path, thumbnail, id,
	)
	if err != nil {
		return fmt.Errorf("updating library filename: %w", err)
	}
	return checkRowsAffected(res)
}

// UpdateLocation is used by Move — the file has already been relocated on
// disk by the caller via fsutil.RenameAll before this is called.
func (r *LibraryRepo) UpdateLocation(ctx context.Context, id int64, collectionID *int64, folder, filename, path string, thumbnail *string) error {
	res, err := r.db.ExecContext(ctx, `
		UPDATE library SET collection_id = ?, folder = ?, filename = ?, path = ?, thumbnail = ? WHERE id = ?`,
		collectionID, folder, filename, path, thumbnail, id,
	)
	if err != nil {
		return fmt.Errorf("updating library location: %w", err)
	}
	return checkRowsAffected(res)
}

// UpdateMetadata is used by Refresh Metadata and the Edit dialog's field
// updates. resolution uses COALESCE since a re-fetch might not include
// width/height — nil leaves the existing value untouched rather than
// clobbering it with an unknown one. artistID/releaseYear/sequenceNumber/
// seasonNumber are plain overwrites (nil clears them), matching how the Edit
// dialog sends them.
func (r *LibraryRepo) UpdateMetadata(ctx context.Context, id int64, title, uploader *string, duration *int, resolution *string, description *string, artistID *int64, releaseYear, sequenceNumber, seasonNumber *int) error {
	res, err := r.db.ExecContext(ctx, `
		UPDATE library
		SET title = COALESCE(?, title), uploader = ?, duration = ?,
		    resolution = COALESCE(?, resolution), description = ?, artist_id = ?, release_year = ?, sequence_number = ?, season_number = ?
		WHERE id = ?`,
		title, uploader, duration, resolution, description, artistID, releaseYear, sequenceNumber, seasonNumber, id,
	)
	if err != nil {
		return fmt.Errorf("updating library metadata: %w", err)
	}
	return checkRowsAffected(res)
}

// UpdateThumbnail sets the item's thumbnail path — used by a redownload after
// it has written a new sidecar image file. That file is not an AI-enhancement
// result, so the enhanced marker is cleared with it.
func (r *LibraryRepo) UpdateThumbnail(ctx context.Context, id int64, thumbnail *string) error {
	res, err := r.db.ExecContext(ctx, `UPDATE library SET thumbnail = ?, thumbnail_enhanced_mode = NULL, thumbnail_gallery_id = NULL WHERE id = ?`, thumbnail, id)
	if err != nil {
		return fmt.Errorf("updating library thumbnail: %w", err)
	}
	return checkRowsAffected(res)
}

// UpdateThumbnailTiers sets the item's small/medium WebP derivative paths
// plus the ORIGINAL sidecar thumbnail's probed pixel dimensions — called
// alongside UpdateThumbnail whenever the original thumbnail is (re)generated,
// and by the one-off backfill tool for pre-existing items. width/height are
// nil when the probe failed (best-effort at every call site).
func (r *LibraryRepo) UpdateThumbnailTiers(ctx context.Context, id int64, small, medium *string, width, height *int) error {
	res, err := r.db.ExecContext(ctx,
		`UPDATE library SET thumbnail_small_path = ?, thumbnail_medium_path = ?, thumbnail_width = ?, thumbnail_height = ? WHERE id = ?`,
		small, medium, width, height, id,
	)
	if err != nil {
		return fmt.Errorf("updating library thumbnail tiers: %w", err)
	}
	return checkRowsAffected(res)
}

// ReplaceThumbnailTiers is UpdateThumbnailTiers for tiers made from a
// DIFFERENT image than the ones they replace (ghost items and image items,
// whose shown thumbnail is only the tiers): it also clears the AI-enhanced
// marker, in the same statement. UpdateThumbnailTiers leaves the marker alone,
// for regenerating derivatives of an unchanged thumbnail. galleryID is the
// thumbnail-gallery row the new tiers were copied from (image items applying
// a gallery image); nil clears library.thumbnail_gallery_id.
func (r *LibraryRepo) ReplaceThumbnailTiers(ctx context.Context, id int64, small, medium *string, width, height *int, galleryID *int64) error {
	res, err := r.db.ExecContext(ctx,
		`UPDATE library SET thumbnail_small_path = ?, thumbnail_medium_path = ?, thumbnail_width = ?, thumbnail_height = ?, thumbnail_enhanced_mode = NULL, thumbnail_gallery_id = ? WHERE id = ?`,
		small, medium, width, height, galleryID, id,
	)
	if err != nil {
		return fmt.Errorf("replacing library thumbnail tiers: %w", err)
	}
	return checkRowsAffected(res)
}

// UpdateThumbnailAndTiers sets the sidecar thumbnail path, the small/medium
// WebP derivative paths, the sidecar's probed pixel dimensions and the
// AI-enhanced marker in ONE statement, so they always change together (or not
// at all). thumbnail may be nil (NULL) to clear the path; enhancedMode nil
// means the new thumbnail is not an enhancement result; galleryID is the
// thumbnail-gallery row it was copied from, nil when it is not a gallery image.
func (r *LibraryRepo) UpdateThumbnailAndTiers(ctx context.Context, id int64, thumbnail, small, medium *string, width, height *int, enhancedMode *string, galleryID *int64) error {
	res, err := r.db.ExecContext(ctx,
		`UPDATE library SET thumbnail = ?, thumbnail_small_path = ?, thumbnail_medium_path = ?, thumbnail_width = ?, thumbnail_height = ?, thumbnail_enhanced_mode = ?, thumbnail_gallery_id = ? WHERE id = ?`,
		thumbnail, small, medium, width, height, enhancedMode, galleryID, id,
	)
	if err != nil {
		return fmt.Errorf("updating library thumbnail and tiers: %w", err)
	}
	return checkRowsAffected(res)
}

// LinkThumbnailToGallery marks a gallery row as the item's current thumbnail
// after "Save in Thumbnail Gallery" copied that thumbnail into it. The save
// handler holds no item lock and does not go through thumbwrite, so the UPDATE
// is guarded by the tier paths of the item row the handler read: the tier
// files are uuid-named and change on every replace, so a concurrent thumbnail
// change makes this a harmless 0-row no-op (reported as false, not an error).
func (r *LibraryRepo) LinkThumbnailToGallery(ctx context.Context, itemID, galleryID int64, small, medium *string) (bool, error) {
	res, err := r.db.ExecContext(ctx,
		`UPDATE library SET thumbnail_gallery_id = ? WHERE id = ? AND thumbnail_small_path IS ? AND thumbnail_medium_path IS ?`,
		galleryID, itemID, small, medium,
	)
	if err != nil {
		return false, fmt.Errorf("linking library thumbnail to gallery: %w", err)
	}
	n, err := res.RowsAffected()
	if err != nil {
		return false, err
	}
	return n > 0, nil
}

// GalleryEnhancedMode returns the enhanced_mode of a thumbnail gallery row ("" when the
// row is plain, unknown, or gone): the mode a thumbnail restored from that row carries.
func (r *LibraryRepo) GalleryEnhancedMode(ctx context.Context, galleryID int64) (string, error) {
	var mode sql.NullString
	err := r.db.QueryRowContext(ctx, `SELECT enhanced_mode FROM thumbnail_gallery WHERE id = ?`, galleryID).Scan(&mode)
	if err == sql.ErrNoRows {
		return "", nil
	}
	if err != nil {
		return "", fmt.Errorf("reading thumbnail gallery enhanced mode: %w", err)
	}
	return mode.String, nil
}

// UpdateThumbnailDimensions sets only the original thumbnail's probed pixel
// dimensions, leaving the small/medium derivative paths untouched — used by
// the backfill sweep for items that already have derivatives generated but
// predate this column.
func (r *LibraryRepo) UpdateThumbnailDimensions(ctx context.Context, id int64, width, height *int) error {
	res, err := r.db.ExecContext(ctx,
		`UPDATE library SET thumbnail_width = ?, thumbnail_height = ? WHERE id = ?`,
		width, height, id,
	)
	if err != nil {
		return fmt.Errorf("updating library thumbnail dimensions: %w", err)
	}
	return checkRowsAffected(res)
}

// ThumbnailsByArtist returns the distinct thumbnail paths of every library
// item assigned to an artist — the candidate source for "add from downloaded
// files" in the artist images picker (an artist isn't tied to one folder the
// way a collection is, so this is DB-driven rather than a filesystem walk).
func (r *LibraryRepo) ThumbnailsByArtist(ctx context.Context, artistID int64) ([]string, error) {
	rows, err := r.db.QueryContext(ctx, `SELECT DISTINCT thumbnail FROM library WHERE artist_id = ? AND thumbnail IS NOT NULL`, artistID)
	if err != nil {
		return nil, fmt.Errorf("listing artist thumbnails: %w", err)
	}
	defer rows.Close()

	var out []string
	for rows.Next() {
		var thumbnail string
		if err := rows.Scan(&thumbnail); err != nil {
			return nil, fmt.Errorf("scanning artist thumbnail: %w", err)
		}
		out = append(out, thumbnail)
	}
	return out, rows.Err()
}

// LatestThumbnail is one collection's most-recently-downloaded direct item
// that has a thumbnail — the raw ingredient for Browse's "no explicit cover
// set" fallback (see LatestThumbnailsByCollection).
type LatestThumbnail struct {
	Thumbnail    string
	DownloadedAt time.Time
}

// LatestThumbnailsByCollection returns, per collection, the thumbnail of the
// most recently downloaded item placed *directly* in it (mirrors
// CollectionsRepo.ItemCounts' "direct, not rolled up" scope) — callers that
// want a whole show's fallback cover (rolled up across descendants) combine
// this with the collection tree themselves, the same way toCollectionResponse
// rolls up ItemCounts into TotalItemCount. Collections with no thumbnailed
// item of their own are simply absent from the result. One query for the
// whole library rather than a fetch of every item, so Browse can resolve
// fallback covers without ever pulling item rows for collections that
// already have an explicit cover set.
func (r *LibraryRepo) LatestThumbnailsByCollection(ctx context.Context) (map[int64]LatestThumbnail, error) {
	rows, err := r.db.QueryContext(ctx, `
		SELECT collection_id, thumbnail, downloaded_at FROM (
			SELECT collection_id, thumbnail, downloaded_at,
			       ROW_NUMBER() OVER (PARTITION BY collection_id ORDER BY downloaded_at DESC) AS rn
			FROM library
			WHERE collection_id IS NOT NULL AND thumbnail IS NOT NULL
		) WHERE rn = 1`)
	if err != nil {
		return nil, fmt.Errorf("listing latest collection thumbnails: %w", err)
	}
	defer rows.Close()

	out := make(map[int64]LatestThumbnail)
	for rows.Next() {
		var collectionID int64
		var thumbnail, downloadedAt string
		if err := rows.Scan(&collectionID, &thumbnail, &downloadedAt); err != nil {
			return nil, fmt.Errorf("scanning latest collection thumbnail: %w", err)
		}
		t, err := parseSQLiteTime(downloadedAt)
		if err != nil {
			return nil, err
		}
		out[collectionID] = LatestThumbnail{Thumbnail: thumbnail, DownloadedAt: t}
	}
	return out, rows.Err()
}

// SequenceGap describes gaps in one collection's own (direct-items-only —
// same scope as ItemCounts, not the recursive subtree) sequence numbers.
// Min/Max are the smallest/largest sequence_number present; Missing lists up
// to sequenceGapSampleCap of the missing integers in [Min,Max], ascending;
// Count is the true total, which can exceed len(Missing) when the range is
// large (e.g. a mistyped sequence number far from the rest).
type SequenceGap struct {
	Min     int
	Max     int
	Count   int
	Missing []int
}

// sequenceGapSampleCap bounds how many missing numbers SequenceGapsByCollection
// actually collects per collection, so a mistyped sequence number (e.g.
// 100000 instead of 10) can't force building — and shipping to the client on
// every collections-list fetch — a six-figure slice. Count still reports the
// true total.
const sequenceGapSampleCap = 50

// SequenceRange overrides the reported min/max for a collection, when its
// own configured Sequence Min/Max should widen the gap range beyond what's
// merely been placed so far (e.g. items 1-8 exist but the collection expects
// up to 12 — without this, gaps only ever get reported between placed
// items). Either field nil falls back to that item-derived bound.
type SequenceRange struct {
	Min *int
	Max *int
}

// SequenceGapsByCollection returns gap info only for collections that
// actually have one — a collection with zero or one sequence-numbered item
// (nothing to have a "range" in) or a fully dense sequence is absent from
// the map, same convention as LatestThumbnailsByCollection. ranges lets a
// collection's own configured Sequence Min/Max widen the reported range
// beyond its placed items' own min/max; a collection missing from ranges (or
// with nil fields) falls back to the item-derived bound, unchanged from
// before ranges existed.
func (r *LibraryRepo) SequenceGapsByCollection(ctx context.Context, ranges map[int64]SequenceRange) (map[int64]SequenceGap, error) {
	rows, err := r.db.QueryContext(ctx, `
		SELECT collection_id, sequence_number FROM library
		WHERE collection_id IS NOT NULL AND sequence_number IS NOT NULL
		ORDER BY collection_id, sequence_number`)
	if err != nil {
		return nil, fmt.Errorf("listing sequence numbers: %w", err)
	}
	defer rows.Close()

	values := make(map[int64][]int)
	for rows.Next() {
		var collectionID int64
		var seq int
		if err := rows.Scan(&collectionID, &seq); err != nil {
			return nil, fmt.Errorf("scanning sequence number: %w", err)
		}
		values[collectionID] = append(values[collectionID], seq)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}

	out := make(map[int64]SequenceGap)
	for collectionID, seqs := range values {
		min, max := seqs[0], seqs[len(seqs)-1] // rows arrive pre-sorted by sequence_number
		if rng, ok := ranges[collectionID]; ok {
			if rng.Min != nil {
				min = *rng.Min
			}
			if rng.Max != nil {
				max = *rng.Max
			}
		}
		if min >= max {
			continue
		}
		gap := SequenceGap{Min: min, Max: max}
		gap.Count, gap.Missing = sequenceGaps(seqs, min, max)
		if gap.Count > 0 {
			out[collectionID] = gap
		}
	}
	return out, nil
}

// sequenceGaps counts the integers in [min, max] that are not in sorted (an
// ascending list, duplicates and values outside the range allowed) and returns
// the first sequenceGapSampleCap of them, ascending. It requires min < max.
//
// The cost is O(len(sorted) + sequenceGapSampleCap) whatever min and max are:
// it walks the gaps between consecutive present values instead of every
// integer in the range (a mistyped bound of 1_000_000_000 used to cost ~15 s per
// request, and math.MaxInt never terminated). The range size is computed in
// uint64 — max-min can exceed MaxInt64 — and Count is clamped to math.MaxInt.
func sequenceGaps(sorted []int, min, max int) (count int, missing []int) {
	// rangeLess1 = (number of integers in [min, max]) - 1, exact in uint64
	// (two's-complement subtraction); adding 1 could overflow, so it is kept
	// as "minus one" until the distinct present values are known.
	rangeLess1 := uint64(max) - uint64(min)

	var distinct uint64 // distinct present values inside [min, max]
	next := min         // smallest integer not yet accounted for
	exhausted := false  // true once next would pass max
	for _, v := range sorted {
		if v < min {
			continue
		}
		if v > max {
			break
		}
		if distinct > 0 && v == next-1 {
			continue // duplicate of the previous value
		}
		distinct++
		for n := next; n < v && len(missing) < sequenceGapSampleCap; n++ {
			missing = append(missing, n)
		}
		if v == max {
			exhausted = true // also avoids next = max+1 overflowing at MaxInt
			break
		}
		next = v + 1
	}
	if !exhausted {
		for n := next; len(missing) < sequenceGapSampleCap; n++ {
			missing = append(missing, n)
			if n == max {
				break
			}
		}
	}

	// missing total = (rangeLess1 + 1) - distinct. distinct >= 1 makes this
	// rangeLess1 - (distinct - 1), which cannot overflow.
	var total uint64
	if distinct > 0 {
		total = rangeLess1 - (distinct - 1)
	} else if rangeLess1 == math.MaxUint64 {
		total = math.MaxUint64
	} else {
		total = rangeLess1 + 1
	}
	if total > uint64(math.MaxInt) {
		return math.MaxInt, missing
	}
	return int(total), missing
}

// UpdateGenerateNFO toggles whether a .nfo sidecar file should be kept in
// sync for this item — kept separate from the metadata bundle (UpdateMetadata)
// since toggling it needs to trigger NFO generation itself, not just persist
// a flag.
func (r *LibraryRepo) UpdateGenerateNFO(ctx context.Context, id int64, generateNFO bool) error {
	res, err := r.db.ExecContext(ctx, `UPDATE library SET generate_nfo = ? WHERE id = ?`, generateNFO, id)
	if err != nil {
		return fmt.Errorf("updating library generate_nfo: %w", err)
	}
	return checkRowsAffected(res)
}

// UpdateOriginalURL sets or clears (when url is nil) the item's source URL —
// used both to fill in a URL for a previously URL-less imported item, and by
// the Edit dialog's normal field-editing flow.
func (r *LibraryRepo) UpdateOriginalURL(ctx context.Context, id int64, url *string) error {
	res, err := r.db.ExecContext(ctx, `UPDATE library SET original_url = ? WHERE id = ?`, url, id)
	if err != nil {
		return fmt.Errorf("updating library original_url: %w", err)
	}
	return checkRowsAffected(res)
}

// UpdatePlaybackPosition records how far into playback (in seconds) the
// user has gotten, and stamps last_watched_at — powers the Browse page's
// "Continue Watching" row. Called frequently (throttled client-side) while
// a video plays, so it's kept as a narrow, single-purpose update rather
// than folded into UpdateMetadata.
func (r *LibraryRepo) UpdatePlaybackPosition(ctx context.Context, id int64, positionSeconds int) error {
	res, err := r.db.ExecContext(ctx, `
		UPDATE library SET playback_position_seconds = ?, last_watched_at = datetime('now') WHERE id = ?`,
		positionSeconds, id,
	)
	if err != nil {
		return fmt.Errorf("updating library playback position: %w", err)
	}
	return checkRowsAffected(res)
}

// UpdateDurationAndSize is used after accepting a trim — the file on disk
// changed size/length outside the normal download/import/metadata-edit
// paths, so it's kept as its own narrow update rather than folded into
// UpdateMetadata. A nil durationSeconds stores NULL ("unknown"), never 0.
// The media changed, so the waveform no longer describes it and is cleared
// (the caller removes its file).
func (r *LibraryRepo) UpdateDurationAndSize(ctx context.Context, id int64, durationSeconds *int, fileSizeBytes int64) error {
	res, err := r.db.ExecContext(ctx, `
		UPDATE library SET duration = ?, file_size_bytes = ?, waveform_path = NULL, media_revision = media_revision + 1 WHERE id = ?`,
		durationSeconds, fileSizeBytes, id,
	)
	if err != nil {
		return fmt.Errorf("updating library duration/size: %w", err)
	}
	return checkRowsAffected(res)
}

// ApplyRedownloadParams is ApplyRedownload's input. Filename/Path/
// FileSizeBytes/OriginalURL/VideoID are always overwritten — the file
// genuinely changed, and the URL/VideoID are identifiers tied to whatever
// source the redownload actually came from, not optional content. The rest
// are nil-able "leave alone unless overwriting" fields, matching
// UpdateMetadata's existing COALESCE idiom — the caller resolves which are
// nil from the redownload's chosen overwrite-field set.
type ApplyRedownloadParams struct {
	Filename      string
	Path          string
	FileSizeBytes int64
	OriginalURL   string
	VideoID       string
	Duration      *int
	Resolution    *string
	Title         *string
	Uploader      *string
	Description   *string
	// DownloadSettings is the redownload's own type/quality/audio format;
	// it replaces the item's snapshot (the file now comes from that
	// download). Left alone when unset.
	DownloadSettings models.DownloadSettings
}

// ApplyRedownload updates an existing library item in place after a
// redownload — the completion path used instead of Create when the
// download's TargetLibraryItemID is set (see queue/manager.go's
// completeRedownload). Deliberately never touches tags, artist, year,
// season/sequence number, generate_nfo, or thumbnail (thumbnail is handled
// by UpdateThumbnail/UpdateThumbnailTiers separately, only when checked).
// status is unconditionally set to 'completed' — a successful redownload
// always means a real file now exists, including the ghost-item-fill-in
// case (see ClearFile, the inverse operation).
func (r *LibraryRepo) ApplyRedownload(ctx context.Context, id int64, p ApplyRedownloadParams) error {
	// All three together or none: a nil audio format must clear an old one.
	setDS := p.DownloadSettings.IsSet()
	res, err := r.db.ExecContext(ctx, `
		UPDATE library
		SET filename = ?, path = ?, file_size_bytes = ?, original_url = ?, video_id = ?, status = 'completed',
		    waveform_path = NULL, media_revision = media_revision + 1,
		    duration = COALESCE(?, duration), resolution = COALESCE(?, resolution),
		    title = COALESCE(?, title), uploader = COALESCE(?, uploader), description = COALESCE(?, description),
		    download_type = CASE WHEN ? THEN ? ELSE download_type END,
		    download_quality = CASE WHEN ? THEN ? ELSE download_quality END,
		    download_audio_format = CASE WHEN ? THEN ? ELSE download_audio_format END
		WHERE id = ?`,
		p.Filename, p.Path, p.FileSizeBytes, p.OriginalURL, p.VideoID,
		p.Duration, p.Resolution, p.Title, p.Uploader, p.Description,
		setDS, p.DownloadSettings.DownloadType, setDS, p.DownloadSettings.Quality, setDS, p.DownloadSettings.AudioFormat, id,
	)
	if err != nil {
		return fmt.Errorf("applying redownload: %w", err)
	}
	return checkRowsAffected(res)
}

// CompleteGhostFromDownload fills an existing ghost row in place with the
// result of a finished download (the queue worker's completion path when it
// created/reused a ghost at the start of the run): file fields, thumbnail,
// probed resolution/duration/size and the metadata the download resolved,
// with status 'completed'. Artist/year/season/sequence only overwrite when
// the download supplies a value, so a retried download that carries no
// overrides never blanks what the ghost already holds. The download-settings
// snapshot is always replaced by item.DownloadSettings (the completing
// download's). keepMetadata leaves
// the row's own title, uploader and description untouched (a ghost the
// download merely reused, whose text the user may have edited since); false
// takes them from item. Only matches a row
// that is still a ghost; ErrNotFound means it was deleted (or already
// filled) meanwhile and the caller falls back to Create.
func (r *LibraryRepo) CompleteGhostFromDownload(ctx context.Context, id int64, item *models.LibraryItem, keepMetadata bool) error {
	metadataSet := `title = ?, uploader = ?, description = ?`
	metadataArgs := []any{item.Title, item.Uploader, item.Description}
	if keepMetadata {
		metadataSet = `title = title, uploader = uploader, description = description`
		metadataArgs = nil
	}
	args := []any{item.DownloadID}
	args = append(args, metadataArgs...)
	args = append(args,
		item.Filename, item.Path, item.CollectionID, item.Folder, item.OriginalURL,
		item.VideoID, item.Duration, item.Resolution, item.MediaType, item.Thumbnail,
		item.GenerateNFO, item.FileSizeBytes,
		item.ArtistID, item.ReleaseYear, item.SequenceNumber, item.SeasonNumber,
		item.DownloadSettings.DownloadType, item.DownloadSettings.Quality, item.DownloadSettings.AudioFormat, id)
	res, err := r.db.ExecContext(ctx, `
		UPDATE library
		SET download_id = ?, `+metadataSet+`, filename = ?, path = ?, collection_id = ?, folder = ?, original_url = ?,
		    video_id = ?, duration = ?, resolution = ?, media_type = ?, thumbnail = ?, thumbnail_enhanced_mode = NULL, thumbnail_gallery_id = NULL,
		    generate_nfo = ?, file_size_bytes = ?, status = 'completed', waveform_path = NULL, media_revision = media_revision + 1,
		    artist_id = COALESCE(?, artist_id), release_year = COALESCE(?, release_year),
		    sequence_number = COALESCE(?, sequence_number), season_number = COALESCE(?, season_number),
		    download_type = ?, download_quality = ?, download_audio_format = ?
		WHERE id = ? AND status = 'ghost'`, args...)
	if err != nil {
		return fmt.Errorf("completing ghost library item: %w", err)
	}
	n, err := res.RowsAffected()
	if err != nil {
		return err
	}
	if n == 0 {
		return ErrNotFound
	}
	return nil
}

// DownloadSettings returns item id's download-settings snapshot (all nil
// when it has none). Deliberately a separate query: the snapshot is only
// needed by Redownload, so Get/List/Query and their DTOs never carry it.
func (r *LibraryRepo) DownloadSettings(ctx context.Context, id int64) (models.DownloadSettings, error) {
	var s models.DownloadSettings
	err := r.db.QueryRowContext(ctx,
		`SELECT download_type, download_quality, download_audio_format FROM library WHERE id = ?`, id,
	).Scan(&s.DownloadType, &s.Quality, &s.AudioFormat)
	if err == sql.ErrNoRows {
		return s, ErrNotFound
	}
	if err != nil {
		return s, fmt.Errorf("loading download settings: %w", err)
	}
	return s, nil
}

// DownloadSettingsByItem returns every item's snapshot that has one, keyed by
// library id, in one query — for the backup export, which walks the whole
// library. Items without a snapshot are absent.
func (r *LibraryRepo) DownloadSettingsByItem(ctx context.Context) (map[int64]models.DownloadSettings, error) {
	rows, err := r.db.QueryContext(ctx,
		`SELECT id, download_type, download_quality, download_audio_format FROM library WHERE download_type IS NOT NULL`)
	if err != nil {
		return nil, fmt.Errorf("listing download settings: %w", err)
	}
	defer rows.Close()
	out := map[int64]models.DownloadSettings{}
	for rows.Next() {
		var id int64
		var s models.DownloadSettings
		if err := rows.Scan(&id, &s.DownloadType, &s.Quality, &s.AudioFormat); err != nil {
			return nil, fmt.Errorf("scanning download settings: %w", err)
		}
		out[id] = s
	}
	return out, rows.Err()
}

// ClearFile detaches an item's media file — used both by the "delete file
// only" action on a real item and, structurally, produces the same state a
// ghost item is created in directly (see ApplyRedownload, the inverse
// operation, for filling one back in). filename/path go back to "" (the
// same empty-string sentinel a freshly-created ghost item uses — the
// library.filename/path columns are NOT NULL but otherwise unconstrained,
// so this needs no schema change) and status flips to 'ghost'. When
// clearThumbnail is true, the thumbnail fields are cleared too; otherwise
// they're left untouched so the item keeps showing its existing thumbnail.
func (r *LibraryRepo) ClearFile(ctx context.Context, id int64, clearThumbnail bool) error {
	query := `UPDATE library SET filename = '', path = '', file_size_bytes = NULL, status = 'ghost', waveform_path = NULL, media_revision = media_revision + 1`
	if clearThumbnail {
		query += `, thumbnail = NULL, thumbnail_small_path = NULL, thumbnail_medium_path = NULL, thumbnail_width = NULL, thumbnail_height = NULL, thumbnail_enhanced_mode = NULL, thumbnail_gallery_id = NULL`
	}
	query += ` WHERE id = ?`

	res, err := r.db.ExecContext(ctx, query, id)
	if err != nil {
		return fmt.Errorf("clearing library item file: %w", err)
	}
	return checkRowsAffected(res)
}

// ClearFileIfPath is ClearFile for the missing-file scan: it only clears the
// item if it still points at path, in one statement. The scan stats files for a
// while between listing the items and clearing them; an item that was
// redownloaded, moved or renamed in the meantime must not be turned into a ghost
// because of the file it used to have. Returns whether a row was cleared.
func (r *LibraryRepo) ClearFileIfPath(ctx context.Context, id int64, path string) (bool, error) {
	res, err := r.db.ExecContext(ctx,
		`UPDATE library SET filename = '', path = '', file_size_bytes = NULL, status = 'ghost', waveform_path = NULL, media_revision = media_revision + 1 WHERE id = ? AND path = ?`, id, path)
	if err != nil {
		return false, fmt.Errorf("clearing library item file: %w", err)
	}
	n, err := res.RowsAffected()
	return n > 0, err
}

// SetWaveformPath records a generated waveform, but only while the item still
// points at mediaPath: an item whose file changed or went away while it was
// being decoded is left alone. Returns whether a row was updated.
func (r *LibraryRepo) SetWaveformPath(ctx context.Context, id int64, mediaPath, waveformPath string) (bool, error) {
	res, err := r.db.ExecContext(ctx,
		`UPDATE library SET waveform_path = ? WHERE id = ? AND path = ?`, waveformPath, id, mediaPath)
	if err != nil {
		return false, fmt.Errorf("saving waveform path: %w", err)
	}
	n, err := res.RowsAffected()
	return n > 0, err
}

// ClearWaveformPath detaches an item's waveform; the caller removes the file.
func (r *LibraryRepo) ClearWaveformPath(ctx context.Context, id int64) error {
	if _, err := r.db.ExecContext(ctx, `UPDATE library SET waveform_path = NULL WHERE id = ?`, id); err != nil {
		return fmt.Errorf("clearing waveform path: %w", err)
	}
	return nil
}

// ClearThumbnailPointer nulls only the plain thumbnail column (the
// MediaRoot-relative path), leaving the resized tiers and their dimensions.
// Used when an image item's file is deleted: its thumbnail was the file itself,
// so an enhanced result went with it and the marker is cleared.
func (r *LibraryRepo) ClearThumbnailPointer(ctx context.Context, id int64) error {
	res, err := r.db.ExecContext(ctx, `UPDATE library SET thumbnail = NULL, thumbnail_enhanced_mode = NULL, thumbnail_gallery_id = NULL WHERE id = ?`, id)
	if err != nil {
		return fmt.Errorf("clearing library thumbnail pointer: %w", err)
	}
	return checkRowsAffected(res)
}

// FrameMatchQueueIDs returns the ids of every frame_match_queue row for a
// library item — those rows (and their images/frame-match/<id>/ snapshot
// dirs) are removed by ON DELETE CASCADE / by the delete handlers, so callers
// collect the ids BEFORE deleting the library row.
func (r *LibraryRepo) FrameMatchQueueIDs(ctx context.Context, libraryItemID int64) ([]int64, error) {
	rows, err := r.db.QueryContext(ctx, `SELECT id FROM frame_match_queue WHERE library_item_id = ?`, libraryItemID)
	if err != nil {
		return nil, fmt.Errorf("listing frame match queue ids for item %d: %w", libraryItemID, err)
	}
	defer rows.Close()

	var ids []int64
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			return nil, fmt.Errorf("scanning frame match queue id: %w", err)
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}

// ClearThumbnail wipes just an item's thumbnail fields — the raw sidecar
// path and both derivative tiers — leaving filename/path/status (and
// therefore the media file itself) untouched. The counterpart to
// writeThumbnailAndRespond (thumbnail_handler.go), which writes all three
// fields whenever a thumbnail is (re)generated.
func (r *LibraryRepo) ClearThumbnail(ctx context.Context, id int64) error {
	res, err := r.db.ExecContext(ctx,
		`UPDATE library SET thumbnail = NULL, thumbnail_small_path = NULL, thumbnail_medium_path = NULL, thumbnail_width = NULL, thumbnail_height = NULL, thumbnail_enhanced_mode = NULL, thumbnail_gallery_id = NULL WHERE id = ?`,
		id,
	)
	if err != nil {
		return fmt.Errorf("clearing library item thumbnail: %w", err)
	}
	return checkRowsAffected(res)
}

// DistinctYears returns every distinct release_year present in the library,
// descending — backs the year filter dropdown, which needs every possible
// value regardless of whatever search/filter/page is currently active.
func (r *LibraryRepo) DistinctYears(ctx context.Context) ([]int, error) {
	rows, err := r.db.QueryContext(ctx, `SELECT DISTINCT release_year FROM library WHERE release_year IS NOT NULL ORDER BY release_year DESC`)
	if err != nil {
		return nil, fmt.Errorf("listing distinct years: %w", err)
	}
	defer rows.Close()

	out := []int{}
	for rows.Next() {
		var y int
		if err := rows.Scan(&y); err != nil {
			return nil, fmt.Errorf("scanning year: %w", err)
		}
		out = append(out, y)
	}
	return out, rows.Err()
}

// LibraryFileRef is the minimal per-item info a missing-file scan needs —
// enough to check disk and report back which title was affected, without
// loading a full LibraryItem for every row.
type LibraryFileRef struct {
	ID    int64
	Title string
	Path  string
}

// ListNonGhostFiles returns id/title/path for every item that currently
// claims to have a file — the working set for the missing-file scan
// (ScanMissingLibraryFiles). Ghosts are excluded since they have no file by
// definition, not because one might be missing.
func (r *LibraryRepo) ListNonGhostFiles(ctx context.Context) ([]LibraryFileRef, error) {
	rows, err := r.db.QueryContext(ctx, `SELECT id, title, path FROM library WHERE status != 'ghost' AND path != ''`)
	if err != nil {
		return nil, fmt.Errorf("listing library files: %w", err)
	}
	defer rows.Close()

	out := []LibraryFileRef{}
	for rows.Next() {
		var ref LibraryFileRef
		if err := rows.Scan(&ref.ID, &ref.Title, &ref.Path); err != nil {
			return nil, fmt.Errorf("scanning library file ref: %w", err)
		}
		out = append(out, ref)
	}
	return out, rows.Err()
}

// ListPaths returns the set of relative media paths already tracked in the
// library table, for the import scanner to skip on disk.
// PathExists reports whether any library row (ghosts have an empty path) has
// exactly this path.
func (r *LibraryRepo) PathExists(ctx context.Context, path string) (bool, error) {
	var exists bool
	if err := r.db.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM library WHERE path = ?)`, path).Scan(&exists); err != nil {
		return false, fmt.Errorf("checking library path: %w", err)
	}
	return exists, nil
}

func (r *LibraryRepo) ListPaths(ctx context.Context) (map[string]bool, error) {
	rows, err := r.db.QueryContext(ctx, `SELECT path FROM library`)
	if err != nil {
		return nil, fmt.Errorf("listing library paths: %w", err)
	}
	defer rows.Close()

	out := make(map[string]bool)
	for rows.Next() {
		var p string
		if err := rows.Scan(&p); err != nil {
			return nil, fmt.Errorf("scanning library path: %w", err)
		}
		out[p] = true
	}
	return out, rows.Err()
}

// PathClaimedByOther reports whether a library row other than exceptID
// already points at relPath (the forward-slash, media-root-relative form
// stored in library.path). The download queue uses it to avoid reusing a file
// that another item owns; pass the run's own ghost id (0 for none) so that row
// does not count. The match is exact: file systems the app runs on are
// case-sensitive.
func (r *LibraryRepo) PathClaimedByOther(ctx context.Context, relPath string, exceptID int64) (bool, error) {
	if relPath == "" {
		return false, nil
	}
	var claimed bool
	err := r.db.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM library WHERE path = ? AND id != ?)`, relPath, exceptID).Scan(&claimed)
	if err != nil {
		return false, fmt.Errorf("checking library path claim: %w", err)
	}
	return claimed, nil
}

// Stats returns dashboard counts for the library: video/audio split and
// total storage used. Video/audio is inferred per row: prefer the
// originating download's download_type when the item came from a real
// download (LEFT JOIN downloads), falling back to "has a resolution ->
// video, else audio" for imported files with no linked download.
func (r *LibraryRepo) Stats(ctx context.Context) (videoCount, audioCount, imageCount, videoGhostCount, audioGhostCount, imageGhostCount int, totalBytes int64, err error) {
	row := r.db.QueryRowContext(ctx, `
		WITH typed AS (
			SELECT
				l.status,
				l.file_size_bytes,
				COALESCE(l.media_type, d.download_type, CASE WHEN l.resolution IS NOT NULL THEN 'video' ELSE 'audio' END) AS media_type
			FROM library l
			LEFT JOIN downloads d ON d.id = l.download_id
		)
		SELECT
			COALESCE(SUM(CASE WHEN media_type = 'video' THEN 1 ELSE 0 END), 0),
			COALESCE(SUM(CASE WHEN media_type = 'audio' THEN 1 ELSE 0 END), 0),
			COALESCE(SUM(CASE WHEN media_type = 'image' THEN 1 ELSE 0 END), 0),
			COALESCE(SUM(CASE WHEN media_type = 'video' AND status = 'ghost' THEN 1 ELSE 0 END), 0),
			COALESCE(SUM(CASE WHEN media_type = 'audio' AND status = 'ghost' THEN 1 ELSE 0 END), 0),
			COALESCE(SUM(CASE WHEN media_type = 'image' AND status = 'ghost' THEN 1 ELSE 0 END), 0),
			COALESCE(SUM(file_size_bytes), 0)
		FROM typed`,
	)
	if err = row.Scan(&videoCount, &audioCount, &imageCount, &videoGhostCount, &audioGhostCount, &imageGhostCount, &totalBytes); err != nil {
		return 0, 0, 0, 0, 0, 0, 0, fmt.Errorf("computing library stats: %w", err)
	}
	return videoCount, audioCount, imageCount, videoGhostCount, audioGhostCount, imageGhostCount, totalBytes, nil
}

// LibraryGrowthPoint is one calendar day's new-item tally for the
// dashboard's growth chart.
type LibraryGrowthPoint struct {
	Date  string
	Count int
}

// GrowthByDay returns one row per calendar day with at least one library
// item, oldest first, using idx_library_downloaded_at. No date-range limit —
// per-day granularity keeps this small even for a library with years of
// history. The dashboard handler turns this into a running cumulative total.
func (r *LibraryRepo) GrowthByDay(ctx context.Context) ([]LibraryGrowthPoint, error) {
	rows, err := r.db.QueryContext(ctx, `
		SELECT date(downloaded_at), COUNT(*)
		FROM library
		GROUP BY date(downloaded_at)
		ORDER BY date(downloaded_at)`,
	)
	if err != nil {
		return nil, fmt.Errorf("querying library growth: %w", err)
	}
	defer rows.Close()

	var out []LibraryGrowthPoint
	for rows.Next() {
		var p LibraryGrowthPoint
		if err := rows.Scan(&p.Date, &p.Count); err != nil {
			return nil, fmt.Errorf("scanning library growth row: %w", err)
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

// ResolutionStepCount is one standard resolution step's item tally for the
// dashboard's resolution-breakdown chart.
type ResolutionStepCount struct {
	Step  int
	Count int
}

// CountByResolutionStep groups every library item with a parseable
// "WIDTHxHEIGHT" resolution into the nearest of ResolutionSteps (by absolute
// difference in height, ties broken toward the lower step) and returns one
// row per step that has at least one item, in ResolutionSteps order. Items
// with no resolution (audio-only, or unparsed) are excluded rather than
// bucketed, since there's no meaningful step for them.
func (r *LibraryRepo) CountByResolutionStep(ctx context.Context) ([]ResolutionStepCount, error) {
	rows, err := r.db.QueryContext(ctx, `
		SELECT resolution, COUNT(*)
		FROM library
		WHERE resolution IS NOT NULL AND resolution LIKE '%x%'
		GROUP BY resolution`,
	)
	if err != nil {
		return nil, fmt.Errorf("querying resolution breakdown: %w", err)
	}
	defer rows.Close()

	counts := make(map[int]int, len(ResolutionSteps))
	for rows.Next() {
		var resolution string
		var n int
		if err := rows.Scan(&resolution, &n); err != nil {
			return nil, fmt.Errorf("scanning resolution breakdown row: %w", err)
		}
		idx := strings.LastIndex(resolution, "x")
		if idx < 0 || idx == len(resolution)-1 {
			continue
		}
		height, err := strconv.Atoi(resolution[idx+1:])
		if err != nil || height <= 0 {
			continue
		}
		counts[nearestResolutionStep(height)] += n
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}

	out := make([]ResolutionStepCount, 0, len(ResolutionSteps))
	for _, step := range ResolutionSteps {
		if n, ok := counts[step]; ok {
			out = append(out, ResolutionStepCount{Step: step, Count: n})
		}
	}
	return out, nil
}

func nearestResolutionStep(height int) int {
	best := ResolutionSteps[0]
	bestDiff := abs(height - best)
	for _, step := range ResolutionSteps[1:] {
		diff := abs(height - step)
		if diff < bestDiff {
			best = step
			bestDiff = diff
		}
	}
	return best
}

func abs(n int) int {
	if n < 0 {
		return -n
	}
	return n
}

func checkRowsAffected(res sql.Result) error {
	n, err := res.RowsAffected()
	if err != nil {
		return err
	}
	if n == 0 {
		return ErrNotFound
	}
	return nil
}

const librarySelectPrefix = `
	SELECT l.id, l.download_id, l.title, l.filename, l.path, l.collection_id, c.name, l.folder, l.original_url, l.video_id,
	       l.uploader, l.duration, l.resolution, l.media_type, l.thumbnail, l.thumbnail_small_path, l.thumbnail_medium_path, l.thumbnail_width, l.thumbnail_height, l.description, l.artist_id, a.name, l.release_year, l.sequence_number, l.season_number, l.generate_nfo, l.downloaded_at, l.status, l.file_size_bytes,
	       l.playback_position_seconds, l.last_watched_at, l.waveform_path, l.thumbnail_enhanced_mode, l.thumbnail_gallery_id,
	       l.media_revision, (SELECT group_concat(t.height || ':' || t.width || ':' || t.size_bytes) FROM library_tiers t WHERE t.library_id = l.id)`

const libraryFromClause = `
	FROM library l
	LEFT JOIN collections c ON c.id = l.collection_id
	LEFT JOIN artists a ON a.id = l.artist_id`

const librarySelectColumns = librarySelectPrefix + libraryFromClause

func scanLibraryItem(row rowScanner) (*models.LibraryItem, error) {
	var item models.LibraryItem
	var downloadedAt string
	var lastWatchedAt, tierList sql.NullString

	err := row.Scan(
		&item.ID, &item.DownloadID, &item.Title, &item.Filename, &item.Path, &item.CollectionID, &item.CollectionName, &item.Folder,
		&item.OriginalURL, &item.VideoID, &item.Uploader, &item.Duration, &item.Resolution, &item.MediaType, &item.Thumbnail, &item.ThumbnailSmallPath, &item.ThumbnailMediumPath, &item.ThumbnailWidth, &item.ThumbnailHeight,
		&item.Description, &item.ArtistID, &item.ArtistName, &item.ReleaseYear, &item.SequenceNumber, &item.SeasonNumber, &item.GenerateNFO, &downloadedAt, &item.Status, &item.FileSizeBytes,
		&item.PlaybackPositionSeconds, &lastWatchedAt, &item.WaveformPath, &item.ThumbnailEnhancedMode, &item.ThumbnailGalleryID,
		&item.MediaRevision, &tierList,
	)
	if err != nil {
		if err == sql.ErrNoRows {
			return nil, err
		}
		return nil, fmt.Errorf("scanning library item: %w", err)
	}

	if item.Tiers, err = parseTiers(tierList); err != nil {
		return nil, err
	}
	item.DownloadedAt, err = parseSQLiteTime(downloadedAt)
	if err != nil {
		return nil, err
	}
	if lastWatchedAt.Valid {
		t, err := parseSQLiteTime(lastWatchedAt.String)
		if err != nil {
			return nil, err
		}
		item.LastWatchedAt = &t
	}
	return &item, nil
}
