-- Which thumbnail-gallery image IS the item's current thumbnail. Applying a
-- gallery image copies its bytes into the item's thumbnail files, and "Save in
-- Thumbnail Gallery" copies the current thumbnail into a new gallery row, so
-- nothing linked the two; this nullable pointer does. NULL = the thumbnail is
-- not (or not known to be) a gallery image. Existing rows get NULL
-- (deliberately no backfill); every writer of the thumbnail clears it unless
-- it is applying a gallery image.
--
-- ON DELETE SET NULL: deleting the gallery image keeps the thumbnail and just
-- drops the marker. The indexes are partial so a gallery delete finds its
-- referencing rows without scanning library.
--
-- original_gallery_id keeps the link of the thumbnail an AI enhancement
-- replaced (taken when the first backup is made), so a revert can point at the
-- original gallery image again if it still exists.
--
-- Deliberately NOT marked `-- packrat:rebuild` (like 000057): ADD COLUMN needs
-- no rebuild and the marker's whole-database foreign_key_check would refuse
-- the migration on a database that already holds an unrelated FK violation.
ALTER TABLE library ADD COLUMN thumbnail_gallery_id INTEGER REFERENCES thumbnail_gallery(id) ON DELETE SET NULL;
CREATE INDEX idx_library_thumbnail_gallery_id ON library(thumbnail_gallery_id) WHERE thumbnail_gallery_id IS NOT NULL;

ALTER TABLE thumbnail_enhancement_originals ADD COLUMN original_gallery_id INTEGER REFERENCES thumbnail_gallery(id) ON DELETE SET NULL;
CREATE INDEX idx_thumbnail_enhancement_originals_gallery_id ON thumbnail_enhancement_originals(original_gallery_id) WHERE original_gallery_id IS NOT NULL;
