package api

import (
	"fmt"
	"net/http"
	"testing"

	"github.com/gin-gonic/gin"
)

// Both the list and the single-item response carry thumbnailEnhancedMode: the
// mode for an enhanced item, null otherwise.
func TestLibraryResponsesCarryThumbnailEnhancedMode(t *testing.T) {
	f := newPrivacyFixture(t)
	s := f.scenario()
	mode := "sharpen"
	if err := f.library.UpdateThumbnailAndTiers(f.ctx, s.plain, nil, nil, nil, nil, nil, &mode, nil); err != nil {
		t.Fatal(err)
	}
	responder := f.responder()
	mount := func(r *gin.Engine) {
		r.GET("/api/library", ListLibrary(f.library, responder))
		r.GET("/api/library/:id", GetLibraryItem(f.library, responder))
	}
	check := func(step string, id int64, got *string) {
		t.Helper()
		switch {
		case id == s.plain && (got == nil || *got != mode):
			t.Errorf("%s: item %d mode = %v, want %q", step, id, got, mode)
		case id != s.plain && got != nil:
			t.Errorf("%s: item %d mode = %q, want null", step, id, *got)
		}
	}

	var list LibraryListResponse
	serve(t, mount, http.MethodGet, "/api/library", &list)
	if len(list.Items) < 2 {
		t.Fatalf("list has %d items, want the whole scenario", len(list.Items))
	}
	for _, item := range list.Items {
		check("list", item.ID, item.ThumbnailEnhancedMode)
	}
	for _, id := range []int64{s.plain, s.privateTagged} {
		var item LibraryItemResponse
		serve(t, mount, http.MethodGet, fmt.Sprintf("/api/library/%d", id), &item)
		check("get", id, item.ThumbnailEnhancedMode)
	}
}
