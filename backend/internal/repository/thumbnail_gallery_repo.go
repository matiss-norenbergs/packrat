package repository

import (
	"context"
	"database/sql"
	"fmt"

	"packrat/backend/internal/models"
)

type ThumbnailGalleryRepo struct {
	db *sql.DB
}

func NewThumbnailGalleryRepo(db *sql.DB) *ThumbnailGalleryRepo {
	return &ThumbnailGalleryRepo{db: db}
}

// Create records a saved gallery image and returns its new id.
func (r *ThumbnailGalleryRepo) Create(ctx context.Context, libraryItemID int64, imagePath string, width, height *int, timestampSeconds *float64) (int64, error) {
	res, err := r.db.ExecContext(ctx, `
		INSERT INTO thumbnail_gallery (library_item_id, image_path, width, height, timestamp_seconds)
		VALUES (?, ?, ?, ?, ?)`,
		libraryItemID, imagePath, width, height, timestampSeconds,
	)
	if err != nil {
		return 0, fmt.Errorf("inserting thumbnail gallery image for item %d: %w", libraryItemID, err)
	}
	return res.LastInsertId()
}

// SetEnhancedMode records that a gallery image's bytes came from the AI enhancer
// ("upscale" or "sharpen"); "" clears it. ErrNotFound when the row is gone.
func (r *ThumbnailGalleryRepo) SetEnhancedMode(ctx context.Context, id int64, mode string) error {
	var v *string
	if mode != "" {
		v = &mode
	}
	res, err := r.db.ExecContext(ctx, `UPDATE thumbnail_gallery SET enhanced_mode = ? WHERE id = ?`, v, id)
	if err != nil {
		return fmt.Errorf("setting thumbnail gallery enhanced mode: %w", err)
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

// ListByLibraryItemID returns an item's saved gallery images, newest first.
func (r *ThumbnailGalleryRepo) ListByLibraryItemID(ctx context.Context, libraryItemID int64) ([]models.ThumbnailGalleryImage, error) {
	rows, err := r.db.QueryContext(ctx, `
		SELECT id, library_item_id, image_path, width, height, timestamp_seconds, is_favorite, created_at, enhanced_mode
		FROM thumbnail_gallery WHERE library_item_id = ? ORDER BY id DESC`, libraryItemID,
	)
	if err != nil {
		return nil, fmt.Errorf("listing thumbnail gallery for item %d: %w", libraryItemID, err)
	}
	defer rows.Close()

	var out []models.ThumbnailGalleryImage
	for rows.Next() {
		img, err := scanThumbnailGalleryRow(rows)
		if err != nil {
			return nil, fmt.Errorf("scanning thumbnail gallery row: %w", err)
		}
		out = append(out, img)
	}
	return out, rows.Err()
}

// Get returns one gallery image by id, or ErrNotFound.
func (r *ThumbnailGalleryRepo) Get(ctx context.Context, id int64) (models.ThumbnailGalleryImage, error) {
	row := r.db.QueryRowContext(ctx, `
		SELECT id, library_item_id, image_path, width, height, timestamp_seconds, is_favorite, created_at, enhanced_mode
		FROM thumbnail_gallery WHERE id = ?`, id,
	)
	img, err := scanThumbnailGalleryRow(row)
	if err == sql.ErrNoRows {
		return models.ThumbnailGalleryImage{}, ErrNotFound
	}
	if err != nil {
		return models.ThumbnailGalleryImage{}, fmt.Errorf("loading thumbnail gallery image %d: %w", id, err)
	}
	return img, nil
}

// CountByLibraryItemID returns how many gallery images one item has —
// for single-item response endpoints (see CountsByLibraryItemIDs for the
// batched equivalent used by list endpoints).
func (r *ThumbnailGalleryRepo) CountByLibraryItemID(ctx context.Context, libraryItemID int64) (int, error) {
	var count int
	err := r.db.QueryRowContext(ctx,
		`SELECT COUNT(*) FROM thumbnail_gallery WHERE library_item_id = ?`, libraryItemID,
	).Scan(&count)
	if err != nil {
		return 0, fmt.Errorf("counting thumbnail gallery images for item %d: %w", libraryItemID, err)
	}
	return count, nil
}

// CountsByLibraryItemIDs batch-fetches gallery image counts for a page of
// library items in one query — the same shape as TagsByLibraryIDs, so a
// list endpoint never does a per-item query. ids not present in the
// returned map have zero gallery images.
func (r *ThumbnailGalleryRepo) CountsByLibraryItemIDs(ctx context.Context, ids []int64) (map[int64]int, error) {
	out := make(map[int64]int, len(ids))
	if len(ids) == 0 {
		return out, nil
	}

	err := inChunks(ids, inChunkSize, func(chunk []int64) error {
		rows, err := r.db.QueryContext(ctx, `
			SELECT library_item_id, COUNT(*) FROM thumbnail_gallery
			WHERE library_item_id IN (`+placeholderList(len(chunk))+`)
			GROUP BY library_item_id`, anySlice(chunk)...)
		if err != nil {
			return fmt.Errorf("batch-counting thumbnail gallery images: %w", err)
		}
		defer rows.Close()

		for rows.Next() {
			var libraryItemID int64
			var count int
			if err := rows.Scan(&libraryItemID, &count); err != nil {
				return fmt.Errorf("scanning thumbnail gallery count: %w", err)
			}
			out[libraryItemID] += count
		}
		return rows.Err()
	})
	if err != nil {
		return nil, err
	}
	return out, nil
}

// scanThumbnailGalleryRow uses the shared rowScanner interface (see
// downloads_repo.go), satisfied by both *sql.Row and *sql.Rows.
func scanThumbnailGalleryRow(s rowScanner) (models.ThumbnailGalleryImage, error) {
	var img models.ThumbnailGalleryImage
	var createdAt string
	var width, height sql.NullInt64
	var timestamp sql.NullFloat64
	var favorite int
	var enhancedMode sql.NullString

	if err := s.Scan(&img.ID, &img.LibraryItemID, &img.ImagePath, &width, &height, &timestamp, &favorite, &createdAt, &enhancedMode); err != nil {
		return models.ThumbnailGalleryImage{}, err
	}

	if width.Valid {
		w := int(width.Int64)
		img.Width = &w
	}
	if height.Valid {
		h := int(height.Int64)
		img.Height = &h
	}

	if timestamp.Valid {
		ts := timestamp.Float64
		img.TimestampSeconds = &ts
	}
	img.IsFavorite = favorite != 0
	if enhancedMode.Valid {
		m := enhancedMode.String
		img.EnhancedMode = &m
	}

	var err error
	img.CreatedAt, err = parseSQLiteTime(createdAt)
	if err != nil {
		return models.ThumbnailGalleryImage{}, err
	}
	return img, nil
}

// GalleryPreviewMaxImages is how many images of an item's set a gallery preview carries.
const GalleryPreviewMaxImages = 8

// PreviewsByLibraryItemIDs batch-fetches the gallery preview of a page of
// library items in one grouped query (window functions), the same shape as
// CountsByLibraryItemIDs. The image that is the item's current thumbnail
// (library.thumbnail_gallery_id) is left out first; of the rest, the set an item
// previews is its favorites when it has any, otherwise all of them, ordered like the gallery's default view
// (the frontend's applyGalleryView with "frame-time-saved" ascending): earliest
// frame first, ties by id, images without a frame time last, by id. At most
// limit images per item are returned; Total is the size of the whole set. ids
// with no image to preview are absent from the map.
func (r *ThumbnailGalleryRepo) PreviewsByLibraryItemIDs(ctx context.Context, ids []int64, limit int) (map[int64]models.GalleryPreview, error) {
	out := make(map[int64]models.GalleryPreview, len(ids))
	if len(ids) == 0 || limit <= 0 {
		return out, nil
	}

	err := inChunks(ids, inChunkSize-1, func(chunk []int64) error {
		rows, err := r.db.QueryContext(ctx, `
			WITH g AS (
				SELECT t.*, MAX(t.is_favorite) OVER (PARTITION BY t.library_item_id) AS set_has_favorites
				FROM thumbnail_gallery t
				JOIN library l ON l.id = t.library_item_id
				-- IS NOT, not !=: the link is NULL for most items.
				WHERE t.library_item_id IN (`+placeholderList(len(chunk))+`) AND t.id IS NOT l.thumbnail_gallery_id
			), s AS (
				SELECT g.*,
					COUNT(*) OVER (PARTITION BY library_item_id) AS set_total,
					ROW_NUMBER() OVER (
						PARTITION BY library_item_id
						ORDER BY timestamp_seconds IS NULL, timestamp_seconds, id
					) AS rn
				FROM g
				WHERE set_has_favorites = 0 OR is_favorite = 1
			)
			SELECT id, library_item_id, image_path, width, height, timestamp_seconds, is_favorite, created_at, enhanced_mode, set_total
			FROM s WHERE rn <= ?
			ORDER BY library_item_id, rn`, append(anySlice(chunk), limit)...)
		if err != nil {
			return fmt.Errorf("batch-loading thumbnail gallery previews: %w", err)
		}
		defer rows.Close()

		for rows.Next() {
			var total int
			img, err := scanThumbnailGalleryRow(rowScannerWith{rows, &total})
			if err != nil {
				return fmt.Errorf("scanning thumbnail gallery preview row: %w", err)
			}
			p := out[img.LibraryItemID]
			p.Images = append(p.Images, img)
			p.Total = total
			out[img.LibraryItemID] = p
		}
		return rows.Err()
	})
	if err != nil {
		return nil, err
	}
	return out, nil
}

// rowScannerWith scans the nine gallery columns plus one extra trailing
// column into extra, so the preview query reuses scanThumbnailGalleryRow.
type rowScannerWith struct {
	rows  *sql.Rows
	extra *int
}

func (s rowScannerWith) Scan(dest ...any) error {
	return s.rows.Scan(append(dest, s.extra)...)
}
