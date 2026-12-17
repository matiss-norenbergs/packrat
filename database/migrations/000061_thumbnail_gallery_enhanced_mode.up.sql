-- Whether a gallery image's bytes came from the AI enhancer: 'upscale' or
-- 'sharpen', NULL = plain or unknown. "Save in Thumbnail Gallery" copies the
-- item's current thumbnail, and when that is enhanced the copy keeps the mode,
-- so applying it (or reverting to it) restores the item's enhanced marker
-- (library.thumbnail_enhanced_mode). Existing rows get NULL: deliberately no
-- backfill. The column has no FK or index, so the down migration is a plain
-- DROP COLUMN.
ALTER TABLE thumbnail_gallery ADD COLUMN enhanced_mode TEXT;
