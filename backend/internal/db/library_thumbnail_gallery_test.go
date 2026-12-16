package db

import (
	"database/sql"
	"testing"
)

const thumbnailGalleryVersion = 60

func tableColumns(t *testing.T, conn *sql.DB, table string) map[string]bool {
	t.Helper()
	rows, err := conn.Query(`SELECT name FROM pragma_table_info(?)`, table)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	cols := map[string]bool{}
	for rows.Next() {
		var n string
		if err := rows.Scan(&n); err != nil {
			t.Fatal(err)
		}
		cols[n] = true
	}
	return cols
}

// Existing rows get NULL (no backfill); the down migration rebuilds library
// and the originals table without the FK columns, keeping rows, the other
// library columns and the full-text triggers; deleting a gallery row nulls
// both links through the FK.
func TestThumbnailGalleryMigration_UpDownUp(t *testing.T) {
	conn := openTest(t)
	dir, add := stagedDirAt(t, thumbnailGalleryVersion)
	if err := Migrate(conn, dir); err != nil {
		t.Fatal(err)
	}
	if libraryColumns(t, conn)["thumbnail_gallery_id"] {
		t.Fatal("precondition: version 59 must not have the column")
	}
	id := addItem(t, conn, "old")
	if _, err := conn.Exec(`UPDATE library SET thumbnail_enhanced_mode = 'upscale', waveform_path = 'w' WHERE id = ?`, id); err != nil {
		t.Fatal(err)
	}
	if _, err := conn.Exec(`INSERT INTO thumbnail_enhancement_originals (library_item_id, original_path) VALUES (?, 'o.jpg')`, id); err != nil {
		t.Fatal(err)
	}

	check := func(step string) {
		t.Helper()
		var link, orig sql.NullInt64
		if err := conn.QueryRow(`SELECT thumbnail_gallery_id FROM library WHERE id = ?`, id).Scan(&link); err != nil {
			t.Fatalf("%s: %v", step, err)
		}
		if err := conn.QueryRow(`SELECT original_gallery_id FROM thumbnail_enhancement_originals WHERE library_item_id = ?`, id).Scan(&orig); err != nil {
			t.Fatalf("%s: %v", step, err)
		}
		if link.Valid || orig.Valid {
			t.Errorf("%s: links = %v / %v, want NULL", step, link, orig)
		}
		if v, d := versionRow(t, conn); v != thumbnailGalleryVersion || d {
			t.Errorf("%s: version %d dirty %v", step, v, d)
		}
		assertHealthy(t, conn)
	}

	add()
	if err := Migrate(conn, dir); err != nil {
		t.Fatal(err)
	}
	check("up")

	// FK behavior: ON DELETE SET NULL on both columns.
	res, err := conn.Exec(`INSERT INTO thumbnail_gallery (library_item_id, image_path) VALUES (?, 'g.jpg')`, id)
	if err != nil {
		t.Fatal(err)
	}
	gid, _ := res.LastInsertId()
	if _, err := conn.Exec(`UPDATE library SET thumbnail_gallery_id = ? WHERE id = ?`, gid, id); err != nil {
		t.Fatal(err)
	}
	if _, err := conn.Exec(`UPDATE thumbnail_enhancement_originals SET original_gallery_id = ? WHERE library_item_id = ?`, gid, id); err != nil {
		t.Fatal(err)
	}
	if _, err := conn.Exec(`DELETE FROM thumbnail_gallery WHERE id = ?`, gid); err != nil {
		t.Fatal(err)
	}
	check("after gallery delete")

	m, err := newMigrator(conn, dir)
	if err != nil {
		t.Fatal(err)
	}
	if err := m.Steps(-1); err != nil {
		t.Fatal(err)
	}
	if libraryColumns(t, conn)["thumbnail_gallery_id"] || tableColumns(t, conn, "thumbnail_enhancement_originals")["original_gallery_id"] {
		t.Error("after down: a column still exists")
	}
	if n := count(t, conn, `SELECT COUNT(*) FROM library WHERE thumbnail_enhanced_mode = 'upscale' AND waveform_path = 'w'`); n != 1 {
		t.Fatalf("after down: %d intact library rows, want 1", n)
	}
	if n := count(t, conn, `SELECT COUNT(*) FROM thumbnail_enhancement_originals`); n != 1 {
		t.Fatalf("after down: %d originals rows, want 1", n)
	}
	// The FTS triggers were recreated: a title update is searchable.
	if _, err := conn.Exec(`UPDATE library SET title = 'zebrafish' WHERE id = ?`, id); err != nil {
		t.Fatal(err)
	}
	if got := search(t, conn, "zebrafish"); len(got) != 1 || got[0] != id {
		t.Errorf("after down: search = %v, want [%d]", got, id)
	}
	assertHealthy(t, conn)

	if err := Migrate(conn, dir); err != nil {
		t.Fatal(err)
	}
	check("up again")
}
