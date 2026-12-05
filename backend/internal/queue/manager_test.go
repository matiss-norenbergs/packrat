package queue

import (
	"context"
	"reflect"
	"testing"
	"time"

	"packrat/backend/internal/nametemplate"
	"packrat/backend/internal/ws"
)

// TestSetWorkerCount exercises the pool-size bookkeeping in isolation — no
// jobs are ever enqueued, so workers just idle on <-m.jobs and it's safe to
// construct the manager with nil ytdlp/repos (never dereferenced without a
// job). The "shrinking doesn't cancel an in-flight download" behavior itself
// is covered by a real end-to-end run (see docs/architecture.md); this test
// is just the deterministic size-tracking part.
func TestSetWorkerCount(t *testing.T) {
	mgr := NewDownloadManager("", "", "", nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, NewProgressStore(), ws.NoopBroadcaster{})
	t.Cleanup(mgr.Embedder().Wait)

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	mgr.Start(ctx, 3)
	if got := mgr.WorkerCount(); got != 3 {
		t.Fatalf("expected 3 workers after Start, got %d", got)
	}

	mgr.SetWorkerCount(1)
	if got := mgr.WorkerCount(); got != 1 {
		t.Fatalf("expected 1 worker after shrink, got %d", got)
	}

	mgr.SetWorkerCount(5)
	if got := mgr.WorkerCount(); got != 5 {
		t.Fatalf("expected 5 workers after growth, got %d", got)
	}

	mgr.SetWorkerCount(0)
	if got := mgr.WorkerCount(); got != 0 {
		t.Fatalf("expected 0 workers after shrink to zero, got %d", got)
	}

	// Give any exiting goroutines a moment before the context is cancelled,
	// just so a failure here isn't masked by process teardown.
	time.Sleep(10 * time.Millisecond)
}

// TestClassifyRunCtxErr covers the three ways runOne's runCtx can end, since
// finishError's stored status/history/broadcast all hinge on getting this
// right — a configured timeout must be recorded as "failed" (per spec), not
// conflated with an explicit user Cancel() ("cancelled").
func TestClassifyRunCtxErr(t *testing.T) {
	tests := []struct {
		name string
		err  error
		want string
	}{
		{"deadline exceeded (timeout)", context.DeadlineExceeded, "timeout"},
		{"context canceled (manual cancel)", context.Canceled, "cancelled"},
		{"no error (genuine failure)", nil, ""},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := classifyRunCtxErr(tt.err); got != tt.want {
				t.Fatalf("classifyRunCtxErr(%v) = %q, want %q", tt.err, got, tt.want)
			}
		})
	}
}

// TestResolveFilename covers the precedence order documented on
// models.Download.FilenameTemplate: literal Filename > FilenameTemplate >
// legacy FilenamePrefix > yt-dlp's own default naming.
func TestResolveFilename(t *testing.T) {
	vars := nametemplate.Vars{Artist: "Some Artist", Title: "Some Title"}

	t.Run("literal filename wins over everything", func(t *testing.T) {
		filename, extra := resolveFilename("Literal Name", strPtr("{artist}/{title}"), strPtr("Prefix"), "Effective Title", vars)
		if filename != "Literal Name" || extra != nil {
			t.Fatalf("got filename=%q extra=%v, want %q nil", filename, extra, "Literal Name")
		}
	})

	t.Run("template wins over legacy prefix", func(t *testing.T) {
		filename, extra := resolveFilename("", strPtr("{artist}/{title}"), strPtr("Prefix"), "Effective Title", vars)
		if filename != "Some Title" || !reflect.DeepEqual(extra, []string{"Some Artist"}) {
			t.Fatalf("got filename=%q extra=%v, want %q [%q]", filename, extra, "Some Title", "Some Artist")
		}
	})

	t.Run("legacy prefix applies when no template set", func(t *testing.T) {
		filename, extra := resolveFilename("", nil, strPtr("Matt.Iceberg.S01E01"), "My big moment", nametemplate.Vars{})
		if filename != "Matt.Iceberg.S01E01 My big moment" || extra != nil {
			t.Fatalf("got filename=%q extra=%v, want %q nil", filename, extra, "Matt.Iceberg.S01E01 My big moment")
		}
	})

	t.Run("nothing set falls through to yt-dlp default", func(t *testing.T) {
		filename, extra := resolveFilename("", nil, nil, "Effective Title", nametemplate.Vars{})
		if filename != "" || extra != nil {
			t.Fatalf("got filename=%q extra=%v, want empty/nil", filename, extra)
		}
	})

	t.Run("blank template falls through to legacy prefix", func(t *testing.T) {
		filename, extra := resolveFilename("", strPtr("   "), strPtr("Prefix"), "Effective Title", nametemplate.Vars{})
		if filename != "Prefix Effective Title" || extra != nil {
			t.Fatalf("got filename=%q extra=%v, want %q nil", filename, extra, "Prefix Effective Title")
		}
	})
}
