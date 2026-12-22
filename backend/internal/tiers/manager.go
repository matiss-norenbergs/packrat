package tiers

import (
	"bufio"
	"bytes"
	"context"
	"errors"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"packrat/backend/internal/bgtasks"
	"packrat/backend/internal/downloader"
	"packrat/backend/internal/itemlock"
	"packrat/backend/internal/pathsafe"
	"packrat/backend/internal/repository"
	"packrat/backend/internal/sysevents"
	"packrat/backend/internal/ws"
)

// Limiter hands out the shared ffmpeg transcode slots (downloader.YtDlpService).
type Limiter interface {
	AcquireTranscode(ctx context.Context) (release func(), err error)
}

// Job is the tiers to make for one item.
type Job struct {
	ItemID  int64
	Heights []int
	Quality string
}

// Status is a snapshot of the current (or most recent) run. Total and Done
// count items; Generated, Skipped and Failed count files.
type Status struct {
	Running   bool
	Total     int
	Done      int
	Generated int
	Skipped   int
	Failed    int
	ItemID    int64 // the item being encoded, 0 between items
	Height    int   // the tier being encoded
	Percent   int   // of the current item
}

const (
	encodeTimeout   = 24 * time.Hour
	watchInterval   = 2 * time.Second
	progressSpacing = 500 * time.Millisecond
)

var (
	errCancelled = errors.New("cancelled")
	errChanged   = errors.New("media changed")
)

// Manager encodes one item at a time in the background; ids added while a run
// is going join it. The queue lives in memory, so a restart drops it.
//
// The item lock is held only to read the item and to store a finished file, not
// during the encode (which can take hours): an edit, trim or delete goes ahead,
// bumps media_revision (or removes the row) and the encode is thrown away.
type Manager struct {
	mediaRoot, imagesRoot, ffmpegPath, ffprobePath string

	repo        *repository.LibraryRepo
	locks       *itemlock.Locks
	limiter     Limiter
	broadcaster ws.Broadcaster

	rootCtx context.Context
	tasks   *bgtasks.Tracker
	events  *sysevents.Recorder

	mu      sync.Mutex
	pending []Job
	status  Status
	// stop ends the current item's encode; stopped is set once it was cancelled by a user.
	stop       context.CancelCauseFunc
	stopped    bool
	cancelling bool // the whole run was cancelled
}

func NewManager(mediaRoot, imagesRoot, ffmpegPath, ffprobePath string, repo *repository.LibraryRepo, locks *itemlock.Locks, limiter Limiter, broadcaster ws.Broadcaster) *Manager {
	if broadcaster == nil {
		broadcaster = ws.NoopBroadcaster{}
	}
	return &Manager{
		mediaRoot: mediaRoot, imagesRoot: imagesRoot, ffmpegPath: ffmpegPath, ffprobePath: ffprobePath,
		repo: repo, locks: locks, limiter: limiter, broadcaster: broadcaster,
	}
}

// SetEvents sets the system-log recorder (nil is fine).
func (m *Manager) SetEvents(r *sysevents.Recorder) { m.events = r }

// SetShutdown ties runs to the server's lifetime, as waveform.Manager does.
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

// Pending returns the waiting jobs.
func (m *Manager) Pending() []Job {
	m.mu.Lock()
	defer m.mu.Unlock()
	return slices.Clone(m.pending)
}

// Enqueue adds jobs, starting a run if none is going. A job for an item that is
// already waiting is merged into it (the newer quality wins).
func (m *Manager) Enqueue(jobs []Job) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if !m.status.Running {
		m.status = Status{}
		m.cancelling = false
	}
	added := 0
	for _, j := range jobs {
		i := slices.IndexFunc(m.pending, func(p Job) bool { return p.ItemID == j.ItemID })
		if i >= 0 {
			merged, _ := SortHeights(append(slices.Clone(m.pending[i].Heights), j.Heights...))
			m.pending[i].Heights, m.pending[i].Quality = merged, j.Quality
			continue
		}
		m.pending = append(m.pending, j)
		added++
	}
	m.status.Total += added
	if len(m.pending) > 0 && !m.status.Running {
		m.status.Running = true
		m.tasks.Go(m.run)
	}
}

// Cancel drops the waiting jobs of ids and stops the encode of one of them if
// it is running. When it returns, no further tier of those items is stored.
func (m *Manager) Cancel(ids []int64) {
	m.mu.Lock()
	defer m.mu.Unlock()
	before := len(m.pending)
	m.pending = slices.DeleteFunc(m.pending, func(j Job) bool { return slices.Contains(ids, j.ItemID) })
	m.status.Total -= before - len(m.pending)
	if m.status.ItemID != 0 && slices.Contains(ids, m.status.ItemID) {
		m.stopCurrentLocked()
	}
}

// CancelAll ends the run: the queue is dropped and the running encode killed.
func (m *Manager) CancelAll() {
	m.mu.Lock()
	defer m.mu.Unlock()
	if !m.status.Running {
		return
	}
	m.cancelling = true
	m.status.Total -= len(m.pending)
	m.pending = nil
	m.stopCurrentLocked()
}

func (m *Manager) stopCurrentLocked() {
	m.stopped = true
	if m.stop != nil {
		m.stop(errCancelled)
	}
}

// next pops the next job and makes it current, or ends the run.
func (m *Manager) next(ctx context.Context) (Job, context.Context, bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if len(m.pending) == 0 || ctx.Err() != nil {
		m.status.Running = false
		m.pending = nil
		return Job{}, nil, false
	}
	j := m.pending[0]
	m.pending = m.pending[1:]
	jobCtx, stop := context.WithCancelCause(ctx)
	m.stop, m.stopped = stop, false
	m.status.ItemID, m.status.Height, m.status.Percent = j.ItemID, 0, 0
	return j, jobCtx, true
}

func (m *Manager) run() {
	ctx := m.rootCtx
	if ctx == nil {
		ctx = context.Background()
	}
	for {
		j, jobCtx, ok := m.next(ctx)
		if !ok {
			break
		}
		m.broadcast(j.ItemID, ws.TiersProcessing, "")
		reason := m.process(jobCtx, j)
		m.mu.Lock()
		m.stop(nil)
		m.stop = nil
		m.status.Done++
		m.status.ItemID, m.status.Height, m.status.Percent = 0, 0, 0
		cancelledRun := m.cancelling
		m.mu.Unlock()
		if !cancelledRun {
			m.broadcast(j.ItemID, ws.TiersItemDone, reason)
		}
	}
	m.mu.Lock()
	cancelled := m.cancelling && !m.status.Running
	m.cancelling = false
	s := m.status
	m.mu.Unlock()
	if cancelled {
		m.broadcast(0, ws.TiersCancelled, "")
	}
	if s.Failed > 0 {
		m.events.Record(ctx, sysevents.LevelWarning, sysevents.CategoryMaintenance,
			"Lower-resolution generation finished with failures",
			map[string]any{"failed": s.Failed, "generated": s.Generated, "skipped": s.Skipped})
	} else if s.Generated > 0 {
		m.events.Record(ctx, sysevents.LevelInfo, sysevents.CategoryMaintenance,
			"Lower resolutions generated",
			map[string]any{"generated": s.Generated, "skipped": s.Skipped, "cancelled": cancelled})
	}
}

func (m *Manager) broadcast(id int64, status, reason string) {
	s := m.Status()
	m.broadcaster.Broadcast(ws.Event{Type: ws.EventTiersProgress, Payload: ws.TiersProgressPayload{
		LibraryItemID: id, Status: status, Reason: reason, Height: s.Height, Percent: s.Percent,
		Done: s.Done, Total: s.Total, Generated: s.Generated, Skipped: s.Skipped, Failed: s.Failed,
	}})
}

func (m *Manager) count(field *int, n int) {
	m.mu.Lock()
	defer m.mu.Unlock()
	*field += n
}

// process makes one item's tiers and returns why any were not made ("" if all were).
func (m *Manager) process(ctx context.Context, j Job) string {
	skipAll := func(why string) string {
		m.count(&m.status.Skipped, len(j.Heights))
		return why
	}
	fail := func(n int, err error) string {
		log.Printf("tiers: library item %d: %v", j.ItemID, err)
		m.count(&m.status.Failed, n)
		return "generation failed (see the server log)"
	}

	m.locks.Lock(j.ItemID)
	item, err := m.repo.Get(ctx, j.ItemID)
	m.locks.Unlock(j.ItemID)
	switch {
	case errors.Is(err, repository.ErrNotFound):
		return skipAll(ReasonItemChanged)
	case ctx.Err() != nil:
		return ReasonCancelled
	case err != nil:
		return fail(len(j.Heights), err)
	}
	if why := Ineligible(item); why != "" {
		return skipAll(why)
	}
	media := filepath.Join(m.mediaRoot, filepath.FromSlash(item.Path))
	if _, err := os.Stat(media); err != nil {
		return skipAll(ReasonNoFile)
	}
	src, err := Probe(ctx, m.ffprobePath, media)
	switch {
	case ctx.Err() != nil:
		return ReasonCancelled
	case err != nil:
		return fail(len(j.Heights), err)
	case src.VideoStream < 0:
		return skipAll(ReasonNoVideo)
	case src.HDR:
		return skipAll(ReasonHDR)
	}

	// Leftovers of an earlier, interrupted encode of this item (only one runs at a time).
	if leftovers, err := filepath.Glob(filepath.Join(Dir(m.imagesRoot, j.ItemID), tempPrefix+"*")); err == nil {
		for _, p := range leftovers {
			os.Remove(p)
		}
	}

	go m.watch(ctx, j.ItemID, item.MediaRevision)

	quality, ok := Qualities[j.Quality]
	if !ok {
		quality = Qualities[DefaultQuality]
	}
	reason := ""
	for i, height := range j.Heights {
		exists := false
		for _, t := range item.Tiers {
			exists = exists || t.Height == height
		}
		if exists || !Fits(src.Width, src.Height, height) {
			m.count(&m.status.Skipped, 1)
			if exists {
				reason = ReasonExists
			} else {
				reason = ReasonTooSmall
			}
			continue
		}
		err := m.encode(ctx, j, item.MediaRevision, media, src, i, quality)
		switch cause := context.Cause(ctx); {
		case err == nil:
			m.count(&m.status.Generated, 1)
			m.broadcast(j.ItemID, ws.TiersTierDone, "")
		case errors.Is(cause, errCancelled):
			return ReasonCancelled
		case errors.Is(cause, errChanged) || errors.Is(err, errChanged):
			m.count(&m.status.Skipped, len(j.Heights)-i)
			return ReasonItemChanged
		case cause != nil: // shutting down
			return ReasonCancelled
		default:
			reason = fail(1, err)
		}
	}
	return reason
}

// watch stops the encode as soon as the file it reads was replaced or removed.
func (m *Manager) watch(ctx context.Context, id, revision int64) {
	ticker := time.NewTicker(watchInterval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
		current, err := m.repo.MediaRevision(ctx, id)
		if errors.Is(err, repository.ErrNotFound) || (err == nil && current != revision) {
			m.mu.Lock()
			if m.status.ItemID == id && m.stop != nil {
				m.stop(errChanged)
			}
			m.mu.Unlock()
			return
		}
	}
}

// encode makes tier j.Heights[index] into a temp file and, if the item is still
// the same, renames it into place and records it.
func (m *Manager) encode(ctx context.Context, j Job, revision int64, media string, src Source, index int, q Quality) error {
	height := j.Heights[index]
	release, err := m.limiter.AcquireTranscode(ctx)
	if err != nil {
		return err
	}
	defer release()
	ctx, cancel := context.WithTimeout(ctx, encodeTimeout)
	defer cancel()

	dir := Dir(m.imagesRoot, j.ItemID)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return fmt.Errorf("creating tier folder: %w", err)
	}
	tmp, err := os.CreateTemp(dir, tempPrefix+"*.tmp")
	if err != nil {
		return fmt.Errorf("creating tier temp file: %w", err)
	}
	tmp.Close()
	defer os.Remove(tmp.Name()) // a no-op once renamed

	m.progress(j, index, 0)
	if err := m.ffmpeg(ctx, encodeArgs(media, tmp.Name(), src, height, q), src.Duration, func(fraction float64) {
		m.progress(j, index, fraction)
	}); err != nil {
		return err
	}

	out, err := Probe(ctx, m.ffprobePath, tmp.Name())
	if err != nil || out.VideoStream < 0 {
		return fmt.Errorf("the encoded file cannot be read: %v", err)
	}
	info, err := os.Stat(tmp.Name())
	if err != nil {
		return err
	}
	if err := os.Chmod(tmp.Name(), 0o644); err != nil {
		return err
	}
	rel := relPath(j.ItemID, height)
	abs := filepath.Join(m.imagesRoot, filepath.FromSlash(rel))

	m.locks.Lock(j.ItemID)
	defer m.locks.Unlock(j.ItemID)
	// Held over the rename and the insert, so Cancel cannot return in between.
	m.mu.Lock()
	defer m.mu.Unlock()
	if ctx.Err() != nil {
		return ctx.Err()
	}
	if err := os.Rename(tmp.Name(), abs); err != nil {
		return fmt.Errorf("storing tier: %w", err)
	}
	replaced, stored, err := m.repo.AddTier(ctx, j.ItemID, revision, repository.NewTier{
		Height: height, Width: out.Width, HeightPx: out.Height, Path: rel, SizeBytes: info.Size(),
	})
	if err != nil || !stored {
		os.Remove(abs)
		if err != nil {
			return err
		}
		return errChanged
	}
	if replaced != "" && replaced != rel {
		if old, err := pathsafe.ResolveUnderRoot(m.imagesRoot, filepath.FromSlash(replaced)); err == nil {
			os.Remove(old)
		}
	}
	return nil
}

// progress records how far the current item is and broadcasts it.
func (m *Manager) progress(j Job, index int, fraction float64) {
	percent := int((float64(index) + min(max(fraction, 0), 1)) / float64(len(j.Heights)) * 100)
	m.mu.Lock()
	changed := m.status.Percent != percent || m.status.Height != j.Heights[index]
	m.status.Percent, m.status.Height = percent, j.Heights[index]
	m.mu.Unlock()
	if changed {
		m.broadcast(j.ItemID, ws.TiersProcessing, "")
	}
}

// ffmpeg runs one encode, reporting the done fraction from -progress output.
// Cancelling ctx kills the whole process tree.
func (m *Manager) ffmpeg(ctx context.Context, args []string, duration float64, report func(float64)) error {
	cmd := downloader.NewTreeKillCmd(ctx, m.ffmpegPath, args...)
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return err
	}
	if err := cmd.Start(); err != nil {
		return fmt.Errorf("starting ffmpeg: %w", err)
	}
	var last time.Time
	scanner := bufio.NewScanner(stdout)
	for scanner.Scan() {
		value, ok := strings.CutPrefix(scanner.Text(), "out_time_us=")
		if !ok || duration <= 0 || time.Since(last) < progressSpacing {
			continue
		}
		if us, err := strconv.ParseInt(value, 10, 64); err == nil {
			last = time.Now()
			report(float64(us) / 1e6 / duration)
		}
	}
	if err := cmd.Wait(); err != nil {
		msg := strings.TrimSpace(stderr.String())
		return fmt.Errorf("ffmpeg: %w: %s", err, msg[strings.LastIndexByte(msg, '\n')+1:])
	}
	return nil
}
