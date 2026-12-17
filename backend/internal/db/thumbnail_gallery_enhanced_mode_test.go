package db

import "testing"

const galleryEnhancedModeVersion = 61

// Existing gallery rows get NULL (no backfill); the down migration is a plain
// DROP COLUMN that keeps the rows; up again restores a NULL column.
func TestThumbnailGalleryEnhancedModeMigration_UpDownUp(t *testing.T) {
	conn := openTest(t)
	dir, add := stagedDirAt(t, galleryEnhancedModeVersion)
	if err := Migrate(conn, dir); err != nil {
		t.Fatal(err)
	}
	if tableColumns(t, conn, "thumbnail_gallery")["enhanced_mode"] {
		t.Fatal("precondition: version 60 must not have the column")
	}
	id := addItem(t, conn, "old")
	if _, err := conn.Exec(`INSERT INTO thumbnail_gallery (library_item_id, image_path) VALUES (?, 'g.jpg')`, id); err != nil {
		t.Fatal(err)
	}

	add()
	if err := Migrate(conn, dir); err != nil {
		t.Fatal(err)
	}
	if !tableColumns(t, conn, "thumbnail_gallery")["enhanced_mode"] {
		t.Fatal("after up: no enhanced_mode column")
	}
	if n := count(t, conn, `SELECT COUNT(*) FROM thumbnail_gallery WHERE enhanced_mode IS NULL`); n != 1 {
		t.Fatalf("after up: %d NULL rows, want 1 (no backfill)", n)
	}
	if _, err := conn.Exec(`UPDATE thumbnail_gallery SET enhanced_mode = 'sharpen'`); err != nil {
		t.Fatal(err)
	}

	m, err := newMigrator(conn, dir)
	if err != nil {
		t.Fatal(err)
	}
	if err := m.Steps(-1); err != nil {
		t.Fatal(err)
	}
	if tableColumns(t, conn, "thumbnail_gallery")["enhanced_mode"] {
		t.Error("after down: the column still exists")
	}
	if n := count(t, conn, `SELECT COUNT(*) FROM thumbnail_gallery`); n != 1 {
		t.Fatalf("after down: %d rows, want 1", n)
	}
	assertHealthy(t, conn)

	if err := Migrate(conn, dir); err != nil {
		t.Fatal(err)
	}
	if n := count(t, conn, `SELECT COUNT(*) FROM thumbnail_gallery WHERE enhanced_mode IS NULL`); n != 1 {
		t.Fatalf("after up again: %d NULL rows, want 1", n)
	}
	if v, d := versionRow(t, conn); v != galleryEnhancedModeVersion || d {
		t.Errorf("version %d dirty %v", v, d)
	}
}
