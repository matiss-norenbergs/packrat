# To do (maybe, someday)

Ideas and loose ends that are **not** planned for any release. Nothing here is promised; it's a
parking lot so they aren't forgotten. Things that were ruled out on purpose live in
[`architecture.md` → Deliberate scope cuts](architecture.md#deliberate-scope-cuts); the manual Windows
test items that haven't been run live in [`../desktop/TESTING.md`](../desktop/TESTING.md).

Effort is a rough guess: **S** = under an hour of agent work, **M** = a few hours, **L** = a project.

## Dependencies

- **Node 22 to the next LTS (S), the most time-sensitive item here.** Node 22 ("Jod") entered maintenance in
  October 2025 and reaches end of life on **30 April 2027** (nodejs/Release schedule, checked 2026-12-05).
  Node 24 is in maintenance and **26 ("Lithium")** is the current LTS (since 2026-10-28, supported to April
  2029). Moved by hand across `docker/Dockerfile` and the four workflows that pin it (`android.yml`, `ci.yml`,
  `desktop.yml`, `desktop-e2e.yml`); Dependabot ignores Node major versions on purpose. Do it well before April 2027.

## Security hardening

- **Short-lived media tokens (L).** The desktop app puts its real session token in `?token=` on media
  and WebSocket URLs (`<img>`, `<video>`, `/ws` can't send headers). Anyone who sees such a URL gets
  the whole login. Plan: `POST /api/auth/media-token` returns a separate token that works only for
  `GET`/`HEAD` on media routes and `/ws`, tied to the session (revoking the session kills it),
  stateless (HMAC with the existing server secret key), about 2 h long, refreshed hourly.
  - Hard part: URLs embed the token, so a rotation changes every URL (thumbnails reload) and a video
    open past expiry fails on its next range request, so the frontend needs one URL-building place that
    recovers from a 401 by fetching a fresh token and retrying.
  - Compatibility: the first server release must accept both token forms (older desktop apps only know
    the query session token); a follow-up release removes the old form.
  - Worth doing mainly if the server is ever reachable beyond a private network (Tailscale/LAN).
- **App-wide Content-Security-Policy (M).** The SPA (web) sends no CSP today. The desktop's
  `tauri.conf.json` already runs `script-src 'self'; style-src 'self' 'unsafe-inline'; ...` for the same
  frontend and `index.html` has no inline script, so a web CSP is feasible. Plan: reuse the desktop policy,
  ship it first as `Content-Security-Policy-Report-Only`, load every page in a real browser and check the
  console, then enforce.
  - Watch: Safari's WebSocket handling under `connect-src 'self'`, remote thumbnails needing
    `img-src http: https:` (until audit finding S2-02 is fixed), injected styles, and the Vite dev server.
  - Deferred because there is no known injection point today, so it is defense in depth, and a policy
    that is too tight breaks things silently. The served-file routes already have their own CSP, see
    [`architecture.md` → Served files](architecture.md#served-files).
- **Failed-attempts notice edge (S).** The "failed attempts since last login" notice compares timestamps
  at one-second resolution with a strict `>`, so failures in the same second as the last
  acknowledgement aren't counted. Harmless in real use.

## Large libraries

The windowing work is finished and documented: the Library grid, the Folders view and the Library list are
windowed above 200 items (pagination off no longer renders everything; it used to take about 2 s at 3,000
items and 10 s at 10,000), and the memory measurements are recorded too. See
[`architecture.md` → ResponsiveGrid](architecture.md#responsivegrid) and
[`architecture.md` → List tables](architecture.md#list-tables-datatable). One optional item is left:

- **Window the thumbnail gallery (S, only if it ever matters).** `virtualize` is off for the gallery dialog:
  500 images open in under a second and windowing made warm scrolling worse. Only a gallery of about 1,000
  images would justify it; the checks to make then are in
  [`architecture.md` → ResponsiveGrid](architecture.md#responsivegrid) ("Gallery windowing, measured").

## Image caching leftovers

- **Versioned `?v=` URLs for in-place images (M, deliberately not built).** The Browse hero, the sidecar
  fallback (`/media-files/<name>.jpg`) and the frame-match snapshots still revalidate on every visit (a small
  share of image traffic: 2 of 42 requests on the Browse home). Build them only if a Browse-heavy library shows
  it matters. The measurements and the design (helpers in `lib/api.ts`, immutable header only with `?v=`, the
  remote-thumbnail proxy's deliberate one-hour max-age) are in
  [`architecture.md` → Image caching](architecture.md#image-caching).

## Desktop app

- **Code signing (M, costs money).** Windows builds are unsigned. Windows Smart App Control can block a
  new unsigned build the first time it's seen (v0.18.0 was blocked on one PC while v0.17.0 and v0.18.1 ran),
  and an in-app update could replace a working install with a blocked one. Signing is the real fix.
  Options to research before spending anything: Microsoft's signing service, a standard code-signing
  certificate from a CA, a free program for open-source projects (each has eligibility and price
  conditions that must be checked at the time). Until then: don't press "Install and restart" on a machine
  where a new build might be blocked.
- **Self-signed HTTPS, "trust this server" (L).** Connect to a server with a self-signed certificate:
  show its fingerprint and expiry, pin that exact certificate per server profile (like SSH known_hosts),
  warn again if it changes. WebView2 can allow a pinned certificate via a browser flag but needs a
  window re-create or relaunch after trusting; Linux and macOS need separate code. Do a short spike on
  Windows first. Alternative with no code: Tailscale gives real, trusted certificates (`tailscale cert` /
  `tailscale serve`).
- **CORS origins editable in Settings (S).** Today `CORS_ALLOWED_ORIGINS` is an environment variable (it
  defaults to the Tauri app origins).
- **"Incognito"-style session (M).** An option to not persist the login token at all (memory only), so
  closing the app signs you out.
- **macOS (L).** Not built or shipped: the macOS builds were removed from `desktop.yml` because waiting
  for macOS runners slowed releases. The app code still supports macOS, but nothing has been run on a Mac
  (downloads, notifications, window-state, the LaunchAgent for launch at login, the Keychain). Needs a
  Mac to test, and the builds restored: in `desktop.yml` the two matrix entries (with their Rust target and
  arch), the `--target` build argument and the macOS collect step, plus
  the two `darwin-*` platforms in `desktop/scripts/update-manifest.mjs` (and its test).
- **Windows end-to-end automation (M).** The desktop e2e suite (`desktop/e2e`) runs on Linux only. The
  Windows variant (WebView2 + `msedgedriver`, the registry `Run` value instead of the autostart file)
  would go in `desktop/e2e/lib/platform.mjs`.
- **Real keychain in CI (M).** CI has no Secret Service, so only the `localStorage` fallback is exercised.
- **Make `desktop-e2e` a required check (S).** After the job has proven stable over a few weeks, add it to
  branch protection (configured outside the repo).

## Manual Windows checks never run

From the v0.18.1 / v0.18.2 runs of the checklist in `desktop/TESTING.md`: **W-14** (upgrade from a
pre-profiles release), **W-71 to W-73** and the install half of **W-74/W-76** (real in-app updates and
"Match server version"; each installs another build), and **W-21/W-22** done only by simulation (running
the `Run` command; a real sign-out/sign-in of Windows wasn't tested).

## Backend audit leftovers

From the full backend audit: every numbered finding is fixed. What follows is its "low confidence" list
(real but unlikely to matter, or needing a decision), plus a few loose ends found while fixing the rest.
None are scheduled. Sizes are guesses.

**Behavior to decide or finish**

- **The untracked-file scan/import still doesn't know a collection's old folder name (S to M, verified by tests).**
  A library bundle restore now finds a renamed collection by display name and never modifies an existing one, but
  the Import page's untracked-file scan (`CollectionsRepo.EnsureChain` through `api/import_handler.go`) still
  matches by folder name only. Renaming a folder moves nothing on disk, so a tracked item in the old folder is not
  untracked (the scan matches files to rows by stored path, never by folder) and nothing changes for it. An
  *untracked* file in the old folder (copied in by hand, or left by another tool) is offered as "new collection
  `concerts`", and importing it creates a duplicate collection named after the old folder with defaults (not
  private even if the renamed one is) or, when the renamed collection's display name equals the old folder name
  (`Podcasts` / `Podcasts`, renamed to `Pods`), creates it as `Podcasts (2)` (it used to fail with a `500`). Evidence:
  `api/collection_rename_import_test.go` (`TestImportScan_UntrackedFileInOldFolderCreatesDuplicate`,
  `TestImportScan_UntrackedFileInOldFolderNameClash`). Likelihood is low: the redownload bug that left files in the
  old folder is fixed, and downloads, Move and redownload keep rows and files consistent. Fix idea: reuse the
  restore's resolver idea, but a scan has no bundle entry and so no display name to match; the only signals are the
  folder name, so the realistic fix is to refuse or warn ("a collection named `concerts` exists under a different
  folder") instead of creating a duplicate.
- **A stable collection id in library bundles (M, deferred).** Matching by folder, then display name, is a heuristic:
  it can still miss when both were changed since the backup (the bundle then creates a new collection), and an
  ambiguous display name (legacy rows that share one) matches nothing and is reported as unresolved. A
  `collections.uid` column (migration, backfilled), exported on entries and items and matched before the chain,
  would make it exact and survive any rename. Costs: a migration, old bundles still need the name fallback, an id
  carried to another install that renamed things independently has to be handled, and a bundle with the new field
  is only needed by new servers (old servers ignore unknown fields). Only worth it if bundles ever move between
  installs that renamed things independently.
- **Serial bulk thumbnail fetch (S).** One yt-dlp run per id inside the request, with no cap or dedupe.
- **`ScanImport` runs one ffprobe per untracked file inside the request (M).** Move it to a background job with
  progress, like the other scans.
- **Backfill progress shows 0 during the library pass (S).**
- **No per-click cancel for an AI enhancement (S).** The goroutines are tracked and stop on shutdown, but a single
  Enhance or Sharpen can't be cancelled.
- **N+1 queries in the subscriptions list and bulk frame match (S).** Only visible at large sizes.

**Loose ends**

- **Trim frame picker timeout headroom on very heavy windows (S to M).** `ExtractFrameThumbnails` and
  `ExtractFrameRange` share a 30 s `frameRangeTimeout`. A synthetic 4K 120 fps, 15 s window took about 20 s here, of
  which about 15.5 s was ffprobe listing every frame's timestamp (`probeAllFrameTimestamps`, which decodes the
  frames). Slower hardware (a NAS or a Pi, which Packrat targets) could pass 30 s on very heavy windows. Ideas, none
  decided: list timestamps with `-show_packets` instead of decoding, run ffprobe and ffmpeg concurrently, or scale
  the timeout with the window's expected frame count. Unmeasured on slow hardware; not scheduled.

- **Migration `-- packrat:rebuild` marker: the foreign-key check is whole-database (S).** After a marked
  migration's body runs, `execRebuild` in `backend/internal/db/rebuild.go` runs a plain `PRAGMA foreign_key_check`
  (no table argument) and fails and rolls back the migration if any table reports a row. So a pre-existing orphan
  row in an unrelated table blocks a migration that never touched it, and with it the server's start. Seen on a
  dev database with orphaned `library_tags` rows; migration 000057 avoids the marker (plain `ADD COLUMN`) for that
  reason (see its header comment). Fix idea: scope the check to the table(s) the migration rebuilt
  (`PRAGMA foreign_key_check(<table>)`), or compare against the violations present before the body ran, so old
  orphans don't block it. Update `database/migrations/README.md` with it.

## CI flakes

- **`internal/queue` `TestImageConversionDoesNotOverwriteExistingTarget`: "TempDir RemoveAll cleanup: directory not
  empty" (S).** Seen once in CI, not reproduced. About 420 runs under `-race` (6 parallel processes, `-count=35
  -cpu 1,2`, Linux container) all passed. Nothing in the production queue code starts a goroutine, and `runOne`,
  `imagefetch.Fetch` and `imageproc.ConvertImage` are synchronous, so "work still running after `runOne`" is not
  the cause. Open suspects: SQLite WAL files of `newGhostEnv`'s DB (opened with `synchronous(FULL)`) or an orphaned
  fake-ffmpeg/yt-dlp child on the contended runner. Next step: on the next CI failure, log the leftover entries
  of the directory that failed to delete.
- **Load-sensitive 5 s test timeouts (S).** `frontend/src/pages/ImportPage.table.test.tsx` and
  `frontend/src/pages/ThumbnailEnhancementPage.table.test.tsx` occasionally hit Vitest's default 5 s per-test
  timeout (no `testTimeout` is configured and neither file sets one) on a loaded machine or CI runner; they pass on
  a re-run. Both render a full table page per test. Ideas, none decided: a higher per-test timeout on the heavy
  table renders, or cheaper rendering in those tests. Not a case for sleeps, and not for raising the lint ratchet.
- **`internal/api` `TestBulkAddSubscriptionEntriesQueuesHundredsInstantly` asserts wall-clock time (S).** Failed once
  in a full `go test -race ./...` in a Docker container on a Windows host ("bulk add of 300 took 5.86s"), passed on
  an isolated re-run (`internal/api` alone, 114 s). Found while verifying, outside the ws/queue scope, not fixed.
  Same family as the other flakes: a timing bound on a contended machine.

## Watch list

Seen once or intermittently, not reproduced, no known cause. Investigate only if one recurs, and capture the
request and the console log when it does.

- One `500` from `GET /api/library/facets`.
- One `401` on a media file under `/media-files` for a signed-in session.
- An intermittent `Uncaught (in promise)` in the console on mobile.
- CI "Install Linux dependencies" (`desktop`, `e2e`): a slow mirror made every attempt fail, because the killed
  first attempt left `apt-get` running with the dpkg lock. `apt-install.sh` was rewritten on 2026-12-23; a slow
  runner can't be forced, so drop this entry after several clean CI runs. A `stalled` warning followed by a
  successful retry is the fix working; `Unable to acquire the dpkg frontend lock` would mean it is not. Possible
  follow-up if downloads often stall: cache `/var/cache/apt/archives` between runs.

## Frontend tooling

- **`noUncheckedIndexedAccess` outside `src/lib` (M, incremental).** Only the non-test `src/lib` files are
  checked (`tsconfig.lib-strict.json`, `npm run typecheck:lib`). Turning it on for all of `src/` reports 568
  errors (counted 2026-12-05 with a throwaway tsconfig extending `tsconfig.app.json`): 63 in non-test code
  (DataTable, BulkDownloadDialog, EditSequenceDialog, `player/playerMath.ts`, `LibraryListView`,
  `BackupHistoryTable`, the two slider components, …) and 505 in tests and `src/test`. Widen the `include` of
  that tsconfig directory by directory as each one is fixed (handle `undefined`, no `!`), tests last.
- **oxlint `--type-aware` (S to enable, M to clear).** Works with `oxlint-tsgolint` as a dev dependency and runs
  in about 2 s, but adds a few hundred warnings on top of the current ratchet (`--max-warnings=63` in
  `frontend/package.json`), which would blow it. The breakdown below was measured when the ratchet was 65 and
  is approximate (about 254 warnings: 151 `no-floating-promises`, 72 `unbound-method`, 18
  `no-meaningless-void-operator`, 10 `require-array-sort-compare`, 3 `no-misused-spread`, 1 `await-thenable`);
  re-measure before starting. Enable it, with the ratchet raised once to the new honest total, after the
  floating promises are triaged (most are `mutate()` calls that are fine to leave unawaited, so decide the
  rule's scope first).
