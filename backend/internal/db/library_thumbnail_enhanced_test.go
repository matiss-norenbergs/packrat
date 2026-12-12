package db

import (
	"database/sql"
	"testing"
)

const thumbnailEnhancedVersion = 59

// Existing rows get NULL (deliberately no backfill), and the down migration
// drops the column again without losing rows.
func TestThumbnailEnhancedMigration_UpDownUp(t *testing.T) {
	conn := openTest(t)
	dir, add := stagedDirAt(t, thumbnailEnhancedVersion)
	if err := Migrate(conn, dir); err != nil {
		t.Fatal(err)
	}
	if libraryColumns(t, conn)["thumbnail_enhanced_mode"] {
		t.Fatal("precondition: version 58 must not have the column")
	}
	id := addItem(t, conn, "old")

	check := func(step string) {
		t.Helper()
		var mode sql.NullString
		if err := conn.QueryRow(`SELECT thumbnail_enhanced_mode FROM library WHERE id = ?`, id).Scan(&mode); err != nil {
			t.Fatalf("%s: %v", step, err)
		}
		if mode.Valid {
			t.Errorf("%s: mode = %q, want NULL", step, mode.String)
		}
		if v, d := versionRow(t, conn); v != thumbnailEnhancedVersion || d {
			t.Errorf("%s: version %d dirty %v", step, v, d)
		}
		assertHealthy(t, conn)
	}

	add()
	if err := Migrate(conn, dir); err != nil {
		t.Fatal(err)
	}
	check("up")

	m, err := newMigrator(conn, dir)
	if err != nil {
		t.Fatal(err)
	}
	if err := m.Steps(-1); err != nil {
		t.Fatal(err)
	}
	if libraryColumns(t, conn)["thumbnail_enhanced_mode"] {
		t.Error("after down: the column still exists")
	}
	if n := count(t, conn, `SELECT COUNT(*) FROM library`); n != 1 {
		t.Fatalf("after down: %d library rows, want 1", n)
	}
	assertHealthy(t, conn)

	if err := Migrate(conn, dir); err != nil {
		t.Fatal(err)
	}
	check("up again")
}
