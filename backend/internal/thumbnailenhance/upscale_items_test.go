package thumbnailenhance

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"image/color"
	"net/http"
	"net/http/httptest"
	"reflect"
	"sync"
	"testing"
	"time"

	"packrat/backend/internal/models"
)

// webuiCall is one /sdapi/v1/extra-single-image request the fake WebUI saw.
type webuiCall struct {
	Model  string
	Resize float64
}

// recordingWebUI is an httptest fake of the Stable Diffusion WebUI that records
// the model and resize factor of every extra-single-image request.
type recordingWebUI struct {
	mu    sync.Mutex
	calls []webuiCall
}

func (r *recordingWebUI) got() []webuiCall {
	r.mu.Lock()
	defer r.mu.Unlock()
	return append([]webuiCall(nil), r.calls...)
}

// webui starts the fake and points the fixture's settings at it (enabled, URL).
func (f *fixture) webui(extra map[string]string) *recordingWebUI {
	f.t.Helper()
	rec := &recordingWebUI{}
	result := base64.StdEncoding.EncodeToString(pngBytes(f.t, 8, color.RGBA{G: 200, A: 255}))
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var req extraSingleImageRequest
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		rec.mu.Lock()
		rec.calls = append(rec.calls, webuiCall{Model: req.Upscaler1, Resize: req.UpscalingResize})
		rec.mu.Unlock()
		json.NewEncoder(w).Encode(map[string]string{"image": result})
	}))
	f.t.Cleanup(srv.Close)
	settings := map[string]string{
		models.SettingThumbnailEnhancementEnabled: "true",
		models.SettingThumbnailEnhancementURL:     srv.URL,
	}
	for k, v := range extra {
		settings[k] = v
	}
	for k, v := range settings {
		if err := f.deps.SettingsRepo.Set(context.Background(), k, v); err != nil {
			f.t.Fatal(err)
		}
	}
	return rec
}

// historyModes returns "mode/trigger/status" for every history row, oldest first.
func (f *fixture) historyModes() []string {
	f.t.Helper()
	rows, err := f.conn.Query(`SELECT mode || '/' || trigger_type || '/' || status FROM thumbnail_enhancement_history ORDER BY id`)
	if err != nil {
		f.t.Fatal(err)
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var s string
		if err := rows.Scan(&s); err != nil {
			f.t.Fatal(err)
		}
		out = append(out, s)
	}
	return out
}

func TestSharpenUsesItsOwnModelOrFallsBackToTheUpscaleModel(t *testing.T) {
	ctx := context.Background()

	t.Run("sharpen model set", func(t *testing.T) {
		f := newFixture(t, false)
		rec := f.webui(map[string]string{
			models.SettingThumbnailEnhancementUpscaler:        "Upscale-Model",
			models.SettingThumbnailEnhancementSharpenUpscaler: "Sharpen-Model",
		})
		if err := SharpenItems(ctx, f.deps, []int64{f.itemID}); err != nil {
			t.Fatal(err)
		}
		if want := []webuiCall{{"Sharpen-Model", 1}}; !reflect.DeepEqual(rec.got(), want) {
			t.Errorf("calls = %v, want %v", rec.got(), want)
		}
	})

	t.Run("sharpen model unset follows the upscale model", func(t *testing.T) {
		f := newFixture(t, false)
		rec := f.webui(map[string]string{models.SettingThumbnailEnhancementUpscaler: "Upscale-Model"})
		if err := SharpenItems(ctx, f.deps, []int64{f.itemID}); err != nil {
			t.Fatal(err)
		}
		if want := []webuiCall{{"Upscale-Model", 1}}; !reflect.DeepEqual(rec.got(), want) {
			t.Errorf("calls = %v, want %v", rec.got(), want)
		}
	})

	t.Run("sharpen model blank follows the upscale model", func(t *testing.T) {
		f := newFixture(t, false)
		rec := f.webui(map[string]string{
			models.SettingThumbnailEnhancementUpscaler:        "Upscale-Model",
			models.SettingThumbnailEnhancementSharpenUpscaler: "",
		})
		if err := SharpenItems(ctx, f.deps, []int64{f.itemID}); err != nil {
			t.Fatal(err)
		}
		if want := []webuiCall{{"Upscale-Model", 1}}; !reflect.DeepEqual(rec.got(), want) {
			t.Errorf("calls = %v, want %v", rec.got(), want)
		}
	})

	t.Run("upscale always uses the upscale model", func(t *testing.T) {
		f := newFixture(t, false)
		rec := f.webui(map[string]string{
			models.SettingThumbnailEnhancementUpscaler:        "Upscale-Model",
			models.SettingThumbnailEnhancementSharpenUpscaler: "Sharpen-Model",
			models.SettingThumbnailEnhancementFactor:          "2",
		})
		if _, err := UpscaleItems(ctx, f.deps, []int64{f.itemID}); err != nil {
			t.Fatal(err)
		}
		if want := []webuiCall{{"Upscale-Model", 2}}; !reflect.DeepEqual(rec.got(), want) {
			t.Errorf("calls = %v, want %v", rec.got(), want)
		}
	})

	t.Run("the sweep path uses the upscale model", func(t *testing.T) {
		f := newFixture(t, false)
		rec := f.webui(map[string]string{
			models.SettingThumbnailEnhancementUpscaler:        "Upscale-Model",
			models.SettingThumbnailEnhancementSharpenUpscaler: "Sharpen-Model",
		})
		if err := EnhanceItems(ctx, f.deps, []int64{f.itemID}); err != nil {
			t.Fatal(err)
		}
		if got := rec.got(); len(got) != 1 || got[0].Model != "Upscale-Model" {
			t.Errorf("calls = %v, want one call with Upscale-Model", got)
		}
	})
}

func TestUpscaleItemsIgnoresMinDimAndTheReprobeGuard(t *testing.T) {
	f := newFixture(t, false)
	// The 4x4 thumbnail is far above this minimum: the sweep gate would refuse it.
	rec := f.webui(map[string]string{
		models.SettingThumbnailEnhancementUpscaler: "U",
		models.SettingThumbnailEnhancementMinDim:   "2",
		models.SettingThumbnailEnhancementFactor:   "3",
	})
	ctx := context.Background()

	// Every gated trigger still refuses it.
	if n, err := WouldRunCount(ctx, f.deps); err != nil || n != 0 {
		t.Fatalf("WouldRunCount = %d, %v; want 0", n, err)
	}
	if n, err := RunOnce(ctx, f.deps); err != nil || n != 0 {
		t.Fatalf("RunOnce = %d, %v; want 0", n, err)
	}
	if err := EnhanceItems(ctx, f.deps, []int64{f.itemID}); err != nil {
		t.Fatal(err)
	}
	if err := f.deps.SettingsRepo.Set(ctx, models.SettingThumbnailEnhancementAutoOnDownload, "true"); err != nil {
		t.Fatal(err)
	}
	if err := MaybeAutoEnhanceOnDownload(ctx, f.deps, f.itemID); err != nil {
		t.Fatal(err)
	}
	if got := rec.got(); len(got) != 0 {
		t.Fatalf("a gated trigger reached the WebUI: %v", got)
	}

	// The manual Upscale runs anyway, at the configured factor, twice in a row.
	for i := 0; i < 2; i++ {
		if n, err := UpscaleItems(ctx, f.deps, []int64{f.itemID}); err != nil || n != 0 {
			t.Fatalf("UpscaleItems = %d, %v", n, err)
		}
	}
	if want := []webuiCall{{"U", 3}, {"U", 3}}; !reflect.DeepEqual(rec.got(), want) {
		t.Errorf("calls = %v, want %v", rec.got(), want)
	}
	// Manual trigger, upscale mode.
	want := []string{"upscale/manual/success", "upscale/manual/success"}
	if got := f.historyModes(); !reflect.DeepEqual(got, want) {
		t.Errorf("history = %v, want %v", got, want)
	}
}

func TestUpscaleItemsResolutionMode(t *testing.T) {
	ctx := context.Background()
	resolution := func(target string) map[string]string {
		return map[string]string{
			models.SettingThumbnailEnhancementUpscaler:   "U",
			models.SettingThumbnailEnhancementTargetMode: "resolution",
			models.SettingThumbnailEnhancementTargetDim:  target,
		}
	}

	t.Run("requests targetDim / longest side", func(t *testing.T) {
		f := newFixture(t, false)
		rec := f.webui(resolution("10")) // 4x4 thumbnail -> 2.5
		if n, err := UpscaleItems(ctx, f.deps, []int64{f.itemID}); err != nil || n != 0 {
			t.Fatalf("UpscaleItems = %d, %v", n, err)
		}
		if want := []webuiCall{{"U", 2.5}}; !reflect.DeepEqual(rec.got(), want) {
			t.Errorf("calls = %v, want %v", rec.got(), want)
		}
	})

	t.Run("skips and counts an item at or above the target", func(t *testing.T) {
		for _, target := range []string{"4", "3"} { // equal, below
			f := newFixture(t, false)
			rec := f.webui(resolution(target))

			keep, atTarget, err := PartitionUpscalable(ctx, f.deps, []int64{f.itemID})
			if err != nil || len(keep) != 0 || atTarget != 1 {
				t.Fatalf("target %s: PartitionUpscalable = %v, %d, %v; want none kept, 1 skipped", target, keep, atTarget, err)
			}
			n, err := UpscaleItems(ctx, f.deps, []int64{f.itemID})
			if err != nil || n != 1 {
				t.Fatalf("target %s: UpscaleItems = %d, %v; want 1 skipped", target, n, err)
			}
			if got := rec.got(); len(got) != 0 {
				t.Errorf("target %s: the WebUI was called: %v", target, got)
			}
			if h := f.historyModes(); len(h) != 0 {
				t.Errorf("target %s: a history row was recorded for a skipped item: %v", target, h)
			}
			if f.backupRows() != 0 {
				t.Errorf("target %s: a backup was created for a skipped item", target)
			}
		}
	})

	t.Run("factor mode never skips at target", func(t *testing.T) {
		f := newFixture(t, false)
		f.webui(map[string]string{models.SettingThumbnailEnhancementTargetDim: "1"})
		keep, atTarget, err := PartitionUpscalable(ctx, f.deps, []int64{f.itemID})
		if err != nil || atTarget != 0 || !reflect.DeepEqual(keep, []int64{f.itemID}) {
			t.Errorf("PartitionUpscalable = %v, %d, %v", keep, atTarget, err)
		}
	})
}

func TestUpscaleItemsSkipsImageItemsAndItemsWithoutAThumbnail(t *testing.T) {
	ctx := context.Background()

	t.Run("image item", func(t *testing.T) {
		f := newFixture(t, false)
		f.asImageItem()
		rec := f.webui(nil)
		before := f.snapshot()
		if n, err := UpscaleItems(ctx, f.deps, []int64{f.itemID}); err != nil || n != 0 {
			t.Fatalf("UpscaleItems = %d, %v", n, err)
		}
		if len(rec.got()) != 0 || len(f.historyStatuses()) != 0 || f.backupRows() != 0 {
			t.Errorf("an image item was processed: calls=%v history=%v", rec.got(), f.historyStatuses())
		}
		f.assertUnchanged(before)
	})

	t.Run("no thumbnail and unknown id", func(t *testing.T) {
		f := newFixture(t, false)
		if _, err := f.conn.Exec(`UPDATE library SET thumbnail = NULL WHERE id = ?`, f.itemID); err != nil {
			t.Fatal(err)
		}
		rec := f.webui(nil)
		if n, err := UpscaleItems(ctx, f.deps, []int64{f.itemID, 999999}); err != nil || n != 0 {
			t.Fatalf("UpscaleItems = %d, %v", n, err)
		}
		if len(rec.got()) != 0 || len(f.historyStatuses()) != 0 {
			t.Errorf("calls=%v history=%v", rec.got(), f.historyStatuses())
		}
	})

	t.Run("ghost item", func(t *testing.T) {
		f := newFixture(t, false)
		if _, err := f.conn.Exec(`UPDATE library SET path = '' WHERE id = ?`, f.itemID); err != nil {
			t.Fatal(err)
		}
		rec := f.webui(nil)
		if _, err := UpscaleItems(ctx, f.deps, []int64{f.itemID}); err != nil {
			t.Fatal(err)
		}
		if len(rec.got()) != 0 {
			t.Errorf("a ghost item was processed: %v", rec.got())
		}
	})
}

func TestUpscaleItemsIgnoresTheFailureCooldown(t *testing.T) {
	f := newFixture(t, false)
	rec := f.webui(nil)
	ctx := context.Background()
	if _, err := f.deps.HistoryRepo.Create(ctx, &models.ThumbnailEnhancementHistoryEntry{
		LibraryItemID: &f.itemID, ItemTitle: "Video", Status: "failed", TriggerType: "scheduled", Mode: "upscale",
	}); err != nil {
		t.Fatal(err)
	}
	failures, err := f.deps.HistoryRepo.RecentlyFailedItemIDs(ctx, time.Now().Add(-failureCooldown))
	if err != nil || len(failures) != 1 {
		t.Fatalf("setup: item is not inside the cooldown: %v %v", failures, err)
	}
	// The automatic trigger honors the cooldown (and the item is eligible otherwise)...
	if n, err := RunOnce(ctx, f.deps); err != nil || n != 0 {
		t.Fatalf("RunOnce = %d, %v; want 0 (cooldown)", n, err)
	}
	if len(rec.got()) != 0 {
		t.Fatalf("the sweep ignored the cooldown: %v", rec.got())
	}
	// ...the manual Upscale does not.
	if _, err := UpscaleItems(ctx, f.deps, []int64{f.itemID}); err != nil {
		t.Fatal(err)
	}
	if len(rec.got()) != 1 {
		t.Errorf("calls = %v, want one", rec.got())
	}
	want := []string{"upscale/scheduled/failed", "upscale/manual/success"}
	if got := f.historyModes(); !reflect.DeepEqual(got, want) {
		t.Errorf("history = %v, want %v", got, want)
	}
}

func TestUpscaleItemsRequiresEnhancementEnabled(t *testing.T) {
	f := newFixture(t, false)
	if _, err := UpscaleItems(context.Background(), f.deps, []int64{f.itemID}); err == nil {
		t.Error("UpscaleItems succeeded with enhancement disabled")
	}
}
