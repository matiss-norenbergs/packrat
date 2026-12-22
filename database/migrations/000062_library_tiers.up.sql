-- Lower-resolution copies of videos (internal/tiers), used only by the player.
-- media_revision is bumped whenever the item's media file is replaced or goes
-- away: the trigger drops the rows that described the old file, and a running
-- encode of it is discarded. Moving or renaming the item does not bump it.
ALTER TABLE library ADD COLUMN media_revision INTEGER NOT NULL DEFAULT 0;

CREATE TABLE library_tiers (
    library_id INTEGER NOT NULL REFERENCES library(id) ON DELETE CASCADE,
    height     INTEGER NOT NULL,
    width      INTEGER NOT NULL,
    height_px  INTEGER NOT NULL,
    path       TEXT    NOT NULL,
    size_bytes INTEGER NOT NULL,
    created_at TEXT    NOT NULL DEFAULT (datetime('now')),
    UNIQUE (library_id, height)
);

CREATE TRIGGER library_tiers_stale AFTER UPDATE OF media_revision ON library
BEGIN
    DELETE FROM library_tiers WHERE library_id = new.id;
END;
