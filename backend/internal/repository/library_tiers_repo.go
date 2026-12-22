package repository

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"slices"
	"strings"

	"packrat/backend/internal/models"
)

// NewTier is a finished lower-resolution file to record.
type NewTier struct {
	Height, Width, HeightPx int
	Path                    string // relative to ImagesRoot, forward slashes
	SizeBytes               int64
}

// AddTier records a tier, but only while the item still has a file and its
// media_revision is the one the tier was encoded from; stored is false
// otherwise. replaced is the path of the row it overwrote, if any.
func (r *LibraryRepo) AddTier(ctx context.Context, id, revision int64, t NewTier) (replaced string, stored bool, err error) {
	replaced, err = r.TierPath(ctx, id, t.Height)
	if err != nil && !errors.Is(err, ErrNotFound) {
		return "", false, err
	}
	res, err := r.db.ExecContext(ctx, `
		INSERT INTO library_tiers (library_id, height, width, height_px, path, size_bytes)
		SELECT id, ?, ?, ?, ?, ? FROM library WHERE id = ? AND media_revision = ? AND path <> ''
		ON CONFLICT (library_id, height) DO UPDATE SET
			width = excluded.width, height_px = excluded.height_px, path = excluded.path,
			size_bytes = excluded.size_bytes, created_at = datetime('now')`,
		t.Height, t.Width, t.HeightPx, t.Path, t.SizeBytes, id, revision)
	if err != nil {
		return "", false, fmt.Errorf("saving library tier: %w", err)
	}
	n, err := res.RowsAffected()
	if err != nil {
		return "", false, err
	}
	return replaced, n > 0, nil
}

// TierPath is the stored file of one tier, or ErrNotFound.
func (r *LibraryRepo) TierPath(ctx context.Context, id int64, height int) (string, error) {
	var p string
	err := r.db.QueryRowContext(ctx, `SELECT path FROM library_tiers WHERE library_id = ? AND height = ?`, id, height).Scan(&p)
	if errors.Is(err, sql.ErrNoRows) {
		return "", ErrNotFound
	}
	if err != nil {
		return "", fmt.Errorf("reading library tier: %w", err)
	}
	return p, nil
}

// DeleteTiers drops an item's tier rows and returns how many there were; the
// caller removes the files.
func (r *LibraryRepo) DeleteTiers(ctx context.Context, id int64) (int, error) {
	res, err := r.db.ExecContext(ctx, `DELETE FROM library_tiers WHERE library_id = ?`, id)
	if err != nil {
		return 0, fmt.Errorf("deleting library tiers: %w", err)
	}
	n, err := res.RowsAffected()
	return int(n), err
}

// MediaRevision is what a running encode compares against: the item's current
// media_revision, or ErrNotFound once the item is gone.
func (r *LibraryRepo) MediaRevision(ctx context.Context, id int64) (int64, error) {
	var rev int64
	err := r.db.QueryRowContext(ctx, `SELECT media_revision FROM library WHERE id = ?`, id).Scan(&rev)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, ErrNotFound
	}
	if err != nil {
		return 0, fmt.Errorf("reading media revision: %w", err)
	}
	return rev, nil
}

// InvalidateMedia says the item's media file changed: its tier rows go (by
// trigger) and an encode of the old file is discarded. The methods that
// replace or clear the file (UpdateDurationAndSize, ApplyRedownload,
// ClearFile, ...) do this themselves.
func (r *LibraryRepo) InvalidateMedia(ctx context.Context, id int64) error {
	if _, err := r.db.ExecContext(ctx, `UPDATE library SET media_revision = media_revision + 1 WHERE id = ?`, id); err != nil {
		return fmt.Errorf("invalidating media: %w", err)
	}
	return nil
}

// parseTiers reads the "height:width:size,..." column of librarySelectPrefix,
// highest tier first.
func parseTiers(s sql.NullString) ([]models.Tier, error) {
	if !s.Valid || s.String == "" {
		return nil, nil
	}
	var out []models.Tier
	for _, part := range strings.Split(s.String, ",") {
		var t models.Tier
		if _, err := fmt.Sscanf(part, "%d:%d:%d", &t.Height, &t.Width, &t.SizeBytes); err != nil {
			return nil, fmt.Errorf("parsing library tiers %q: %w", s.String, err)
		}
		out = append(out, t)
	}
	slices.SortFunc(out, func(a, b models.Tier) int { return b.Height - a.Height })
	return out, nil
}
