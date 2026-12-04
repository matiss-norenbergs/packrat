package db

import (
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

// A failure partway through leaves version 56 clean with no new columns: the
// marker makes the ALTERs and the backfill one transaction.
func TestDownloadSettingsMigration_IsAtomic(t *testing.T) {
	conn := openTest(t)
	dir, _ := stagedDirAt(t, downloadSettingsVersion)
	if err := Migrate(conn, dir); err != nil {
		t.Fatal(err)
	}
	src := realMigrationsDir(t)
	for _, suffix := range []string{"up", "down"} {
		name := "000057_library_download_settings." + suffix + ".sql"
		b, err := os.ReadFile(filepath.Join(src, name))
		if err != nil {
			t.Fatal(err)
		}
		if !strings.HasPrefix(strings.TrimSpace(string(b)), RebuildMarker) {
			t.Errorf("%s must start with the rebuild marker", name)
		}
		if suffix == "up" {
			b = append(b, []byte("\nSELECT * FROM does_not_exist;\n")...)
		}
		writeFile(t, dir, name, string(b))
	}
	if err := Migrate(conn, dir); err == nil {
		t.Fatal("expected failure")
	}
	if v, d := versionRow(t, conn); v != downloadSettingsVersion-1 || d {
		t.Errorf("version %d dirty %v, want %d clean", v, d, downloadSettingsVersion-1)
	}
	if libraryColumns(t, conn)["download_type"] {
		t.Error("columns added despite the failed migration")
	}
	assertHealthy(t, conn)
}
