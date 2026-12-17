-- packrat:rebuild
-- SQLite cannot DROP COLUMN on a column that carries a foreign key, so both
-- tables are rebuilt without the new column. Order: the originals table first
-- (it references library and thumbnail_gallery), then library, whose DROP
-- TABLE also drops its indexes and the library_fts sync triggers, so those
-- are recreated exactly as 000056 left them. The runner has foreign keys off
-- and checks foreign_key_check before committing.
CREATE TABLE thumbnail_enhancement_originals_new (
    library_item_id INTEGER PRIMARY KEY REFERENCES library(id) ON DELETE CASCADE,
    original_path TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
INSERT INTO thumbnail_enhancement_originals_new (library_item_id, original_path, created_at)
SELECT library_item_id, original_path, created_at FROM thumbnail_enhancement_originals;
DROP TABLE thumbnail_enhancement_originals;
ALTER TABLE thumbnail_enhancement_originals_new RENAME TO thumbnail_enhancement_originals;

CREATE TABLE library_new (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    download_id     INTEGER REFERENCES downloads(id) ON DELETE SET NULL,
    title           TEXT NOT NULL,
    filename        TEXT NOT NULL,
    path            TEXT NOT NULL,
    collection_id   INTEGER REFERENCES collections(id) ON DELETE SET NULL,
    folder          TEXT NOT NULL DEFAULT '',
    original_url    TEXT,
    video_id        TEXT,
    uploader        TEXT,
    duration        INTEGER,
    resolution      TEXT,
    thumbnail       TEXT,
    description     TEXT,
    downloaded_at   TEXT NOT NULL DEFAULT (datetime('now')),
    status          TEXT NOT NULL DEFAULT 'completed',
    file_size_bytes INTEGER,
    release_year                INTEGER,
    sequence_number              INTEGER,
    generate_nfo                 INTEGER NOT NULL DEFAULT 0,
    season_number                INTEGER,
    artist_id                    INTEGER REFERENCES artists(id) ON DELETE SET NULL,
    playback_position_seconds    INTEGER,
    last_watched_at              TEXT,
    thumbnail_small_path         TEXT,
    thumbnail_medium_path        TEXT,
    media_type                   TEXT CHECK (media_type IN ('video','audio','image')),
    thumbnail_width              INTEGER,
    thumbnail_height             INTEGER,
    download_type TEXT,
    download_quality TEXT,
    download_audio_format TEXT,
    waveform_path TEXT,
    thumbnail_enhanced_mode TEXT
);

INSERT INTO library_new (id, download_id, title, filename, path, collection_id, folder,
                          original_url, video_id, uploader, duration, resolution, thumbnail,
                          description, downloaded_at, status, file_size_bytes, release_year,
                          sequence_number, generate_nfo, season_number, artist_id,
                          playback_position_seconds, last_watched_at, thumbnail_small_path,
                          thumbnail_medium_path, media_type, thumbnail_width, thumbnail_height,
                          download_type, download_quality, download_audio_format,
                          waveform_path, thumbnail_enhanced_mode)
SELECT id, download_id, title, filename, path, collection_id, folder,
       original_url, video_id, uploader, duration, resolution, thumbnail,
       description, downloaded_at, status, file_size_bytes, release_year,
       sequence_number, generate_nfo, season_number, artist_id,
       playback_position_seconds, last_watched_at, thumbnail_small_path,
       thumbnail_medium_path, media_type, thumbnail_width, thumbnail_height,
       download_type, download_quality, download_audio_format,
       waveform_path, thumbnail_enhanced_mode
FROM library;

DROP TABLE library;
ALTER TABLE library_new RENAME TO library;

CREATE INDEX idx_library_collection_id ON library(collection_id);
CREATE INDEX idx_library_original_url ON library(original_url);
CREATE INDEX idx_library_video_id ON library(video_id);
CREATE INDEX idx_library_status ON library(status);
CREATE INDEX idx_library_downloaded_at ON library(downloaded_at);
CREATE INDEX idx_library_download_id ON library(download_id);
CREATE INDEX idx_library_artist_id ON library(artist_id);

CREATE TRIGGER library_ai AFTER INSERT ON library BEGIN
  INSERT INTO library_fts(rowid, title, filename, uploader, description, folder, original_url)
  VALUES (new.id, new.title, new.filename, new.uploader, new.description, new.folder, new.original_url);
END;

CREATE TRIGGER library_ad AFTER DELETE ON library BEGIN
  INSERT INTO library_fts(library_fts, rowid, title, filename, uploader, description, folder, original_url)
  VALUES ('delete', old.id, old.title, old.filename, old.uploader, old.description, old.folder, old.original_url);
END;

CREATE TRIGGER library_au
AFTER UPDATE OF title, filename, uploader, description, folder, original_url ON library BEGIN
  INSERT INTO library_fts(library_fts, rowid, title, filename, uploader, description, folder, original_url)
  VALUES ('delete', old.id, old.title, old.filename, old.uploader, old.description, old.folder, old.original_url);
  INSERT INTO library_fts(rowid, title, filename, uploader, description, folder, original_url)
  VALUES (new.id, new.title, new.filename, new.uploader, new.description, new.folder, new.original_url);
END;
