package api

import (
	"fmt"
	"net/http"
	"sort"
	"testing"

	"github.com/gin-gonic/gin"

	"packrat/backend/internal/models"
)

// itemIn inserts a completed item in collectionID (nil = none) by artistID (nil = none).
func (f *privacyFixture) itemIn(title string, collectionID, artistID *int64) int64 {
	f.t.Helper()
	id, err := f.library.Create(f.ctx, &models.LibraryItem{
		Title: title, Filename: title + ".mp4", Path: title + ".mp4",
		CollectionID: collectionID, ArtistID: artistID, Status: "completed",
	})
	if err != nil {
		f.t.Fatal(err)
	}
	return id
}

func TestListLibraryArtistAndSubcollectionFilters(t *testing.T) {
	f := newPrivacyFixture(t)
	mount := func(r *gin.Engine) { r.GET("/api/library", ListLibrary(f.library, f.responder())) }

	parent := f.collection("Parent", nil, false)
	child := f.collection("Child", parent, false)
	grand := f.collection("Grand", child, false)
	sibling := f.collection("Sibling", nil, false)
	ann, err := f.artists.Create(f.ctx, "Ann", nil)
	if err != nil {
		t.Fatal(err)
	}
	bob, err := f.artists.Create(f.ctx, "Bob", nil)
	if err != nil {
		t.Fatal(err)
	}

	inParent := f.itemIn("in-parent", parent, &ann.ID)
	inChild := f.itemIn("in-child", child, nil)
	inGrand := f.itemIn("in-grand", grand, &ann.ID)
	inSibling := f.itemIn("in-sibling", sibling, &bob.ID)
	loose := f.itemIn("loose", nil, nil)
	looseAnn := f.itemIn("loose-ann", nil, &ann.ID)

	ids := func(url string) ([]int64, int) {
		t.Helper()
		var got LibraryListResponse
		w := serve(t, mount, http.MethodGet, url, &got)
		if w.Code != http.StatusOK {
			t.Fatalf("%s: status %d: %s", url, w.Code, w.Body.String())
		}
		out := make([]int64, 0, len(got.Items))
		for _, it := range got.Items {
			out = append(out, it.ID)
		}
		sort.Slice(out, func(i, j int) bool { return out[i] < out[j] })
		return out, got.Total
	}
	same := func(t *testing.T, url string, want ...int64) {
		t.Helper()
		sort.Slice(want, func(i, j int) bool { return want[i] < want[j] })
		got, total := ids(url)
		if fmt.Sprint(got) != fmt.Sprint(want) || total != len(want) {
			t.Fatalf("%s: got %v (total %d), want %v", url, got, total, want)
		}
	}
	col := func(id *int64) string { return fmt.Sprintf("collectionId=%d", *id) }

	t.Run("artistId=none returns items without an artist", func(t *testing.T) {
		same(t, "/api/library?artistId=none", inChild, loose)
	})
	t.Run("artistId=<id> is unchanged", func(t *testing.T) {
		same(t, fmt.Sprintf("/api/library?artistId=%d", ann.ID), inParent, inGrand, looseAnn)
	})
	t.Run("artist none combined with a collection", func(t *testing.T) {
		same(t, "/api/library?artistId=none&"+col(child), inChild)
		same(t, "/api/library?artistId=none&collectionId=none", loose)
	})
	t.Run("artist combined with subcollections", func(t *testing.T) {
		same(t, fmt.Sprintf("/api/library?artistId=%d&%s&includeSubcollections=true", ann.ID, col(parent)), inParent, inGrand)
	})
	t.Run("invalid artistId is a 400", func(t *testing.T) {
		if w := serve(t, mount, http.MethodGet, "/api/library?artistId=abc", nil); w.Code != http.StatusBadRequest {
			t.Fatalf("status %d", w.Code)
		}
	})

	t.Run("without the flag a collection is an exact match", func(t *testing.T) {
		same(t, "/api/library?"+col(parent), inParent)
		same(t, "/api/library?"+col(parent)+"&includeSubcollections=false", inParent)
		same(t, "/api/library?"+col(parent)+"&includeSubcollections=1", inParent)
		same(t, "/api/library?"+col(parent)+"&includeSubcollections=TRUE", inParent)
	})
	t.Run("includeSubcollections adds every descendant, not siblings", func(t *testing.T) {
		same(t, "/api/library?"+col(parent)+"&includeSubcollections=true", inParent, inChild, inGrand)
		same(t, "/api/library?"+col(child)+"&includeSubcollections=true", inChild, inGrand)
		same(t, "/api/library?"+col(grand)+"&includeSubcollections=true", inGrand)
		same(t, "/api/library?"+col(sibling)+"&includeSubcollections=true", inSibling)
	})
	t.Run("includeSubcollections does nothing with collectionId=none or collectionIds", func(t *testing.T) {
		same(t, "/api/library?collectionId=none&includeSubcollections=true", loose, looseAnn)
		same(t, "/api/library?collectionIds="+fmt.Sprint(*parent)+"&includeSubcollections=true", inParent)
	})
	t.Run("includeSubcollections alone is no filter", func(t *testing.T) {
		got, total := ids("/api/library?includeSubcollections=true")
		if len(got) != 6 || total != 6 {
			t.Fatalf("got %v (total %d)", got, total)
		}
	})
	t.Run("an unknown collection is an empty page, not an error", func(t *testing.T) {
		same(t, "/api/library?collectionId=999999&includeSubcollections=true")
		same(t, "/api/library?collectionId=999999")
	})
	t.Run("paging total reflects the filters", func(t *testing.T) {
		var got LibraryListResponse
		w := serve(t, mount, http.MethodGet, "/api/library?"+col(child)+"&includeSubcollections=true&page=1&pageSize=1", &got)
		if w.Code != http.StatusOK || got.Total != 2 || len(got.Items) != 1 {
			t.Fatalf("status %d total %d items %d", w.Code, got.Total, len(got.Items))
		}
		w = serve(t, mount, http.MethodGet, "/api/library?artistId=none&page=2&pageSize=1", &got)
		if w.Code != http.StatusOK || got.Total != 2 || len(got.Items) != 1 {
			t.Fatalf("status %d total %d items %d", w.Code, got.Total, len(got.Items))
		}
	})
	t.Run("a parent_id cycle terminates", func(t *testing.T) {
		// Not reachable through the API (Update rejects it), but the walk must not loop on bad data.
		if _, err := f.conn.ExecContext(f.ctx, `PRAGMA foreign_keys = OFF`); err != nil {
			t.Fatal(err)
		}
		if _, err := f.conn.ExecContext(f.ctx, `UPDATE collections SET parent_id = ? WHERE id = ?`, *grand, *parent); err != nil {
			t.Fatal(err)
		}
		same(t, "/api/library?"+col(parent)+"&includeSubcollections=true", inParent, inChild, inGrand)
	})
}
