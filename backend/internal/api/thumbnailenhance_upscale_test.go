package api

import (
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"

	"packrat/backend/internal/bgtasks"
	"packrat/backend/internal/models"
)

// The Sharpen model setting: unset reads as "" (follow the Upscale model), a model
// name and "" both round-trip through PATCH, like the Upscale model next to it.
func TestSharpenUpscalerSettingRoundTrips(t *testing.T) {
	e := newAtomicEnv(t)
	read := func() string {
		t.Helper()
		v, err := ThumbnailEnhancementSharpenUpscaler(t.Context(), e.settings)
		if err != nil {
			t.Fatal(err)
		}
		return v
	}
	if got := read(); got != "" {
		t.Errorf("default = %q, want \"\" (follow the Upscale model)", got)
	}
	patch := func(body map[string]any) {
		t.Helper()
		if w := e.do(http.MethodPatch, "/settings", body); w.Code != http.StatusNoContent {
			t.Fatalf("PATCH %v: %d %s", body, w.Code, w.Body)
		}
	}
	patch(map[string]any{"thumbnailEnhancementSharpenUpscaler": "4x-UltraSharp"})
	if got := read(); got != "4x-UltraSharp" {
		t.Errorf("after PATCH = %q", got)
	}
	if got, _ := ThumbnailEnhancementUpscaler(t.Context(), e.settings); got != defaultThumbnailEnhancementUpscaler {
		t.Errorf("the Sharpen model changed the Upscale model to %q", got)
	}
	patch(map[string]any{"thumbnailEnhancementSharpenUpscaler": ""})
	if got := read(); got != "" {
		t.Errorf("after clearing = %q, want \"\"", got)
	}
	// Omitting the field leaves it alone.
	patch(map[string]any{"thumbnailEnhancementSharpenUpscaler": "X"})
	patch(map[string]any{"thumbnailEnhancementMinDim": 800})
	if got := read(); got != "X" {
		t.Errorf("an unrelated PATCH changed it to %q", got)
	}
}

func TestBulkUpscaleSkipsImageItemsAndRefusesASingleOne(t *testing.T) {
	f := newImageEnhanceFixture(t)
	runner := bgtasks.Runner{Tracker: &bgtasks.Tracker{}}
	h := UpscaleThumbnailItemsNow(f.deps, runner)

	w := f.post(h, `{"itemIds":[`+itoa(f.imageID)+`]}`)
	if w.Code != http.StatusBadRequest || !strings.Contains(w.Body.String(), errImageItemThumbnail) {
		t.Errorf("single image item: %d %s, want 400", w.Code, w.Body.String())
	}
	w = f.post(h, `{"itemIds":[`+itoa(f.videoID)+`,`+itoa(f.imageID)+`]}`)
	if w.Code != http.StatusAccepted || !strings.Contains(w.Body.String(), `"queued":1`) || !strings.Contains(w.Body.String(), `"skipped":1`) {
		t.Errorf("bulk: %d %s, want 202 queued 1 skipped 1", w.Code, w.Body.String())
	}
	if strings.Contains(w.Body.String(), "skippedAtTarget") {
		t.Errorf("factor mode reported skippedAtTarget: %s", w.Body.String())
	}
	runner.Tracker.Wait(5 * time.Second)
}

// In "resolution" scaling mode the response reports the items already at or above
// the target; in "factor" mode (and for the other endpoints) the field is absent.
func TestBulkUpscaleReportsItemsAlreadyAtTheTarget(t *testing.T) {
	f := newImageEnhanceFixture(t)
	writeSmallPNG(t, f.mediaRoot, "video.jpg") // 8x8
	for k, v := range map[string]string{
		models.SettingThumbnailEnhancementTargetMode: "resolution",
		models.SettingThumbnailEnhancementTargetDim:  "8",
	} {
		if err := f.settings.Set(f.ctx, k, v); err != nil {
			t.Fatal(err)
		}
	}
	runner := bgtasks.Runner{Tracker: &bgtasks.Tracker{}}
	body := `{"itemIds":[` + itoa(f.videoID) + `]}`

	w := f.post(UpscaleThumbnailItemsNow(f.deps, runner), body)
	if w.Code != http.StatusAccepted || !strings.Contains(w.Body.String(), `"queued":0`) || !strings.Contains(w.Body.String(), `"skippedAtTarget":1`) {
		t.Errorf("at target: %d %s, want 202 queued 0 skippedAtTarget 1", w.Code, w.Body.String())
	}

	// A larger target makes it upscalable again.
	if err := f.settings.Set(f.ctx, models.SettingThumbnailEnhancementTargetDim, "16"); err != nil {
		t.Fatal(err)
	}
	w = f.post(UpscaleThumbnailItemsNow(f.deps, runner), body)
	if w.Code != http.StatusAccepted || !strings.Contains(w.Body.String(), `"queued":1`) || strings.Contains(w.Body.String(), "skippedAtTarget") {
		t.Errorf("below target: %d %s, want queued 1 and no skippedAtTarget", w.Code, w.Body.String())
	}

	// Sharpen is not scaled, so it never reports it.
	if err := f.settings.Set(f.ctx, models.SettingThumbnailEnhancementTargetDim, "8"); err != nil {
		t.Fatal(err)
	}
	var h gin.HandlerFunc = SharpenThumbnailItemsNow(f.deps, runner)
	w = f.post(h, body)
	if !strings.Contains(w.Body.String(), `"queued":1`) || strings.Contains(w.Body.String(), "skippedAtTarget") {
		t.Errorf("sharpen: %d %s", w.Code, w.Body.String())
	}
	runner.Tracker.Wait(5 * time.Second)
}
