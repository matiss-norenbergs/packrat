-- packrat:rebuild
-- Marked so the three drops are one transaction.
ALTER TABLE library DROP COLUMN download_audio_format;
ALTER TABLE library DROP COLUMN download_quality;
ALTER TABLE library DROP COLUMN download_type;
