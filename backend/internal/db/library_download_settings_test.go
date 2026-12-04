package db

import (
	"context"
	"database/sql"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

const downloadSettingsVersion = 57

// downloadSettingsRow is one library row's snapshot columns, "<nil>" for NULL.
func downloadSettingsRow(t *testing.T, conn *sql.DB, id int64) string {
	t.Helper()
	var typ, quality, format sql.NullString
	if err := conn.QueryRow(`SELECT download_type, download_quality, download_audio_format FROM library WHERE id = ?`, id).
		Scan(&typ, &quality, &format); err != nil {
		t.Fatal(err)
	}
	str := func(s sql.NullString) string {
		if !s.Valid {
			return "<nil>"
		}
		return s.String
	}
	return str(typ) + "/" + str(quality) + "/" + str(format)
}

func libraryColumns(t *testing.T, conn *sql.DB) map[string]bool {
	t.Helper()
	rows, err := conn.Query(`SELECT name FROM pragma_table_info('library')`)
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

func insertDownload(t *testing.T, conn *sql.DB, typ, quality string, format any) int64 {
	t.Helper()
	res, err := conn.Exec(`INSERT INTO downloads (url, download_type, quality, audio_format, status) VALUES (?, ?, ?, ?, 'completed')`,
		"https://example.test/"+typ+quality, typ, quality, format)
	if err != nil {
		t.Fatal(err)
	}
	id, _ := res.LastInsertId()
	return id
}

func linkDownload(t *testing.T, conn *sql.DB, itemID, downloadID int64) {
	t.Helper()
	mustExec(t, conn, `UPDATE library SET download_id = ? WHERE id = ?`, downloadID, itemID)
}

// Seeds a version-56 library: items with a live download row (audio with a
// format, video without), one whose row was deleted (download_id nulled by the
// FK) and one that never had a download.
func seedForDownloadSettings(t *testing.T, conn *sql.DB) (audio, video, orphan, imported int64) {
	t.Helper()
	audio = addItem(t, conn, "audio")
	linkDownload(t, conn, audio, insertDownload(t, conn, "audio", "720", "flac"))
	video = addItem(t, conn, "video")
	linkDownload(t, conn, video, insertDownload(t, conn, "video", "1080", nil))
	orphan = addItem(t, conn, "orphan")
	gone := insertDownload(t, conn, "video", "480", nil)
	linkDownload(t, conn, orphan, gone)
	mustExec(t, conn, `DELETE FROM downloads WHERE id = ?`, gone)
	imported = addItem(t, conn, "imported")
	return
}

func TestDownloadSettingsMigration_BackfillUpDownUp(t *testing.T) {
	conn := openTest(t)
	dir, add := stagedDirAt(t, downloadSettingsVersion)
	if err := Migrate(conn, dir); err != nil {
		t.Fatal(err)
	}
	if libraryColumns(t, conn)["download_type"] {
		t.Fatal("precondition: version 56 must not have the columns")
	}
	audio, video, orphan, imported := seedForDownloadSettings(t, conn)
	var orphanLink sql.NullInt64
	if err := conn.QueryRow(`SELECT download_id FROM library WHERE id = ?`, orphan).Scan(&orphanLink); err != nil || orphanLink.Valid {
		t.Fatalf("precondition: deleting the download must null download_id (%v, %v)", orphanLink, err)
	}
	searchBefore := searchSnapshot(t, conn, []string{"audio", "video", "orphan", "imported"})

	want := map[int64]string{
		audio:    "audio/720/flac",
		video:    "video/1080/<nil>",
		orphan:   "<nil>/<nil>/<nil>", // the row was gone before the migration: unrecoverable
		imported: "<nil>/<nil>/<nil>",
	}
	check := func(step string) {
		t.Helper()
		for id, w := range want {
			if got := downloadSettingsRow(t, conn, id); got != w {
				t.Errorf("%s: item %d = %s, want %s", step, id, got, w)
			}
		}
		if got := count(t, conn, `SELECT COUNT(*) FROM library WHERE download_id IS NOT NULL`); got != 2 {
			t.Errorf("%s: %d items with a download row, want 2", step, got)
		}
		if got := count(t, conn, `SELECT COUNT(*) FROM library WHERE download_type IS NOT NULL`); got != 2 {
			t.Errorf("%s: %d items with a snapshot, want 2", step, got)
		}
		if v, d := versionRow(t, conn); v != downloadSettingsVersion || d {
			t.Errorf("%s: version %d dirty %v", step, v, d)
		}
		// The backfill names none of library_au's columns, so search is untouched.
		if got := searchSnapshot(t, conn, []string{"audio", "video", "orphan", "imported"}); !reflect.DeepEqual(got, searchBefore) {
			t.Errorf("%s: search changed: %v", step, got)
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
	if v, d := versionRow(t, conn); v != downloadSettingsVersion-1 || d {
		t.Fatalf("after down: version %d dirty %v", v, d)
	}
	cols := libraryColumns(t, conn)
	for _, c := range []string{"download_type", "download_quality", "download_audio_format"} {
		if cols[c] {
			t.Errorf("after down: column %s still exists", c)
		}
	}
	if n := count(t, conn, `SELECT COUNT(*) FROM library`); n != 4 {
		t.Fatalf("after down: %d library rows, want 4", n)
	}
	assertHealthy(t, conn)

	// Up again re-runs the backfill from the rows that still exist.
	if err := Migrate(conn, dir); err != nil {
		t.Fatal(err)
	}
	check("up again")
}

// The migration must not depend on the rest of the database being FK-clean:
// an earlier version used the rebuild marker, whose whole-database
// foreign_key_check refused it (and the server's start) on a database with
// orphaned library_tags rows that had nothing to do with this change.
func TestDownloadSettingsMigration_AppliesDespiteUnrelatedFKViolations(t *testing.T) {
	conn := openTest(t)
	dir, add := stagedDirAt(t, downloadSettingsVersion)
	if err := Migrate(conn, dir); err != nil {
		t.Fatal(err)
	}
	for _, suffix := range []string{"up", "down"} {
		b, err := os.ReadFile(filepath.Join(realMigrationsDir(t), "000057_library_download_settings."+suffix+".sql"))
		if err != nil {
			t.Fatal(err)
		}
		if strings.HasPrefix(strings.TrimSpace(string(b)), RebuildMarker) {
			t.Errorf("%s file must not use the rebuild marker", suffix)
		}
	}
	audio, _, _, _ := seedForDownloadSettings(t, conn)
	// One pinned connection: the pragma is per connection.
	ctx := context.Background()
	c, err := conn.Conn(ctx)
	if err != nil {
		t.Fatal(err)
	}
	for _, q := range []string{
		"PRAGMA foreign_keys = OFF",
		"INSERT INTO library_tags (library_id, tag_id) VALUES (999999, 999999)",
		"PRAGMA foreign_keys = ON",
	} {
		if _, err := c.ExecContext(ctx, q); err != nil {
			t.Fatal(err)
		}
	}
	c.Close()
	if n := count(t, conn, "SELECT COUNT(*) FROM pragma_foreign_key_check"); n == 0 {
		t.Fatal("precondition: the seed must leave a foreign key violation")
	}

	add()
	if err := Migrate(conn, dir); err != nil {
		t.Fatalf("migration refused on a database with unrelated FK violations: %v", err)
	}
	if v, d := versionRow(t, conn); v != downloadSettingsVersion || d {
		t.Fatalf("version %d dirty %v", v, d)
	}
	if got := downloadSettingsRow(t, conn, audio); got != "audio/720/flac" {
		t.Fatalf("backfill = %s", got)
	}
}
