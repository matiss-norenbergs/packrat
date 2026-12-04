-- packrat:rebuild
-- The download settings an item was fetched with (type, quality, audio
-- format), kept on the item itself so Redownload and the backup export still
-- have them after the download row is deleted (Clear download log, the
-- history retention sweep, deleting a download: library.download_id is
-- ON DELETE SET NULL, so the link and everything behind it was lost).
--
-- Names: download_type mirrors downloads.download_type and is the type that
-- was REQUESTED ("video" | "audio" | "image"); media_type stays what the item
-- IS. download_quality / download_audio_format mirror downloads.quality /
-- downloads.audio_format; the prefix keeps them apart from resolution and the
-- file's own extension. All three are NULL when unknown (imports, ghosts
-- created by hand, items whose download row was already gone).
--
-- The marker is used for atomicity, not for a table rebuild: the three ALTERs
-- and the backfill commit together, so a failure leaves version 56 clean and
-- the next boot simply retries.
ALTER TABLE library ADD COLUMN download_type TEXT;
ALTER TABLE library ADD COLUMN download_quality TEXT;
ALTER TABLE library ADD COLUMN download_audio_format TEXT;

-- One pass over the items that still have a download row; downloads.id is the
-- primary key, so each correlated lookup is an index seek.
UPDATE library
SET download_type = (SELECT d.download_type FROM downloads d WHERE d.id = library.download_id),
    download_quality = (SELECT d.quality FROM downloads d WHERE d.id = library.download_id),
    download_audio_format = (SELECT d.audio_format FROM downloads d WHERE d.id = library.download_id)
WHERE download_id IS NOT NULL;
