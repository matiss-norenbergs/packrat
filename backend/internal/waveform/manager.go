package waveform

import (
	"context"
	"errors"
	"log"
	"os"
	"path/filepath"
	"sync"

	"packrat/backend/internal/bgtasks"
	"packrat/backend/internal/itemlock"
	"packrat/backend/internal/models"
	"packrat/backend/internal/repository"
	"packrat/backend/internal/sysevents"
	"packrat/backend/internal/ws"
)

// Reasons an item is skipped rather than processed.
const (
	ReasonNoFile      = "no media file"
	ReasonImage       = "images have no audio"
	ReasonNoAudio     = "no audio stream"
	ReasonItemChanged = "the item changed while it was being generated"
)

// Ineligible returns why item can never have a waveform, or "" if it can: it
// needs a media file on disk (not a ghost) that is video or audio. Whether it
// really has an audio stream is only known once the file is probed.
func Ineligible(item *models.LibraryItem) string {
	switch {
	case item.Path == "" || item.Status == "ghost":
		return ReasonNoFile
	case item.IsImageItem():
		return ReasonImage
	}
	return ""
}

// Status is a snapshot of the current (or most recent) run.
type Status struct {
	Running   bool
	Total     int
	Done      int
	Generated int
	Skipped   int
	Failed    int
}

// Manager generates waveforms one item at a time in the background. Ids added
// while a run is going join it. Every item holds its itemlock while its media
// file is read and its row is written, like other file-touching operations.
type Manager struct {
	mediaRoot, imagesRoot, ffmpegPath, ffprobePath string

	repo        *repository.LibraryRepo
	locks       *itemlock.Locks
	broadcaster ws.Broadcaster

	// rootCtx ends the run on shutdown and tasks lets shutdown wait for it; see SetShutdown.
	rootCtx context.Context
	tasks   *bgtasks.Tracker
	events  *sysevents.Recorder

	mu      sync.Mutex
	pending []int64
	queued  map[int64]bool
	status  Status
}

func NewManager(mediaRoot, imagesRoot, ffmpegPath, ffprobePath string, repo *repository.LibraryRepo, locks *itemlock.Locks, broadcaster ws.Broadcaster) *Manager {
	if broadcaster == nil {
		broadcaster = ws.NoopBroadcaster{}
	}
	return &Manager{
		mediaRoot: mediaRoot, imagesRoot: imagesRoot, ffmpegPath: ffmpegPath, ffprobePath: ffprobePath,
		repo: repo, locks: locks, broadcaster: broadcaster, queued: map[int64]bool{},
	}
}

// SetEvents sets the system-log recorder (nil is fine).
func (m *Manager) SetEvents(r *sysevents.Recorder) { m.events = r }

// SetShutdown ties runs to the server's lifetime: a run stops when ctx is cancelled and registers
// with t so shutdown can wait for it. Without it a run uses context.Background and is untracked.
func (m *Manager) SetShutdown(ctx context.Context, t *bgtasks.Tracker) {
	m.rootCtx = ctx
	m.tasks = t
}

// Status returns a snapshot of the current (or most recent) run.
func (m *Manager) Status() Status {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.status
}

// Enqueue adds ids to the queue, starting a run if none is going. An id that
// is already waiting is not added twice.
func (m *Manager) Enqueue(ids []int64) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if !m.status.Running {
		m.status = Status{}
	}
	added := 0
	for _, id := range ids {
		if m.queued[id] {
			continue
		}
		m.queued[id] = true
		m.pending = append(m.pending, id)
		added++
	}
	m.status.Total += added
	if added > 0 && !m.status.Running {
		m.status.Running = true
		m.tasks.Go(m.run)
	}
}

// Cancel drops ids that are still waiting. The item being generated right now
// is not interrupted (it holds its item lock, so callers that need it see it busy).
func (m *Manager) Cancel(ids []int64) {
	m.mu.Lock()
	defer m.mu.Unlock()
	drop := make(map[int64]bool, len(ids))
	for _, id := range ids {
		if m.queued[id] {
			drop[id] = true
			delete(m.queued, id)
		}
	}
	if len(drop) == 0 {
		return
	}
	keep := m.pending[:0]
	for _, id := range m.pending {
		if !drop[id] {
			keep = append(keep, id)
		}
	}
	m.pending = keep
	m.status.Total -= len(drop)
}

// next pops the next id, or ends the run.
func (m *Manager) next(ctx context.Context) (int64, bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if len(m.pending) == 0 || ctx.Err() != nil {
		m.status.Running = false
		m.pending = nil
		clear(m.queued)
		return 0, false
	}
	id := m.pending[0]
	m.pending = m.pending[1:]
	delete(m.queued, id)
	return id, true
}

func (m *Manager) run() {
	ctx := m.rootCtx
	if ctx == nil {
		ctx = context.Background()
	}
	for {
		id, ok := m.next(ctx)
		if !ok {
			break
		}
		m.broadcast(id, ws.WaveformProcessing, "")
		status, reason := m.process(ctx, id)
		m.mu.Lock()
		m.status.Done++
		switch status {
		case ws.WaveformSuccess:
			m.status.Generated++
		case ws.WaveformSkipped:
			m.status.Skipped++
		default:
			m.status.Failed++
		}
		m.mu.Unlock()
		m.broadcast(id, status, reason)
	}
	if s := m.Status(); s.Failed > 0 {
		m.events.Record(ctx, sysevents.LevelWarning, sysevents.CategoryMaintenance,
			"Waveform generation finished with failures",
			map[string]any{"failed": s.Failed, "generated": s.Generated, "skipped": s.Skipped})
	}
}

func (m *Manager) broadcast(id int64, status, reason string) {
	s := m.Status()
	m.broadcaster.Broadcast(ws.Event{Type: ws.EventWaveformProgress, Payload: ws.WaveformProgressPayload{
		LibraryItemID: id, Status: status, Reason: reason,
		Done: s.Done, Total: s.Total, Generated: s.Generated, Skipped: s.Skipped, Failed: s.Failed,
	}})
}

// process generates one item's waveform and returns its outcome.
func (m *Manager) process(ctx context.Context, id int64) (status, reason string) {
	m.locks.Lock(id)
	defer m.locks.Unlock(id)

	fail := func(err error) (string, string) {
		log.Printf("waveform: library item %d: %v", id, err)
		return ws.WaveformFailed, "generation failed (see the server log)"
	}

	item, err := m.repo.Get(ctx, id)
	if errors.Is(err, repository.ErrNotFound) {
		return ws.WaveformSkipped, ReasonItemChanged
	}
	if err != nil {
		return fail(err)
	}
	if why := Ineligible(item); why != "" {
		return ws.WaveformSkipped, why
	}
	media := filepath.Join(m.mediaRoot, filepath.FromSlash(item.Path))
	if _, err := os.Stat(media); err != nil {
		return ws.WaveformSkipped, ReasonNoFile
	}
	audio, err := HasAudio(ctx, m.ffprobePath, media)
	if err != nil {
		return fail(err)
	}
	if !audio {
		return ws.WaveformSkipped, ReasonNoAudio
	}
	peaks, err := Generate(ctx, m.ffmpegPath, media)
	if err != nil {
		return fail(err)
	}
	rel, err := Write(m.imagesRoot, id, peaks)
	if err != nil {
		return fail(err)
	}
	stored, err := m.repo.SetWaveformPath(ctx, id, item.Path, rel)
	if err != nil || !stored {
		Remove(m.imagesRoot, &rel)
		if err != nil {
			return fail(err)
		}
		return ws.WaveformSkipped, ReasonItemChanged
	}
	Remove(m.imagesRoot, item.WaveformPath)
	return ws.WaveformSuccess, ""
}
