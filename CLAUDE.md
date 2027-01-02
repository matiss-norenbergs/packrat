# Packrat — agent guide

Self-hosted web UI wrapping `yt-dlp` + `ffmpeg` into a searchable, Jellyfin-friendly media library
(think Sonarr/Radarr for general web media). Go/Gin + SQLite (WAL) backend, React/TS/Vite/Tailwind/
shadcn frontend, shipped as one Docker image. Single admin user, session auth + CSRF.

## Read these first (in this order, only what the task needs)

- `README.md` — short front page: what Packrat is, Docker quick start, stack, links to the docs below.
- `docs/development.md` — native dev, the Docker dev container, desktop client mode in a browser, Dependabot.
- `docs/configuration.md` — environment variables, request size limits, the Docker image / yt-dlp venv.
- `docs/operations.md` — security/admin commands (`--reset-password`, `--disable-2fa`), rolling back an update.
- `docs/integrations.md` — Jellyfin / AI-enhancement / Stable Diffusion launcher, container-networking caveats.
- `docs/FEATURES.md` — page-by-page behavior. **The source of truth for "how should X work".**
- `docs/architecture.md` — backend package layout, data flow, "Deliberate scope cuts" (check before
  adding something that may have been ruled out on purpose).
- `docs/api.md` — REST/WS surface (~95 KB — grep it by endpoint, don't load it whole).
- `CHANGELOG.md` — read only the top ~100 lines for recent context.
- Ignore `../docker-app-plan.md`: the original skeleton-era spec, long outdated.
- `desktop/README.md` — the Tauri desktop shell (a thin client for a remote server; shares `frontend/`).
  Desktop-only code paths are gated on `isDesktop()`/`isTauri()` in `frontend/src/lib/server.ts` —
  the web UI must keep working exactly as before.

## Run / verify

- Frontend (from `frontend/`): `npx tsc -b` (must be clean; it also compiles `src/lib` with
  `noUncheckedIndexedAccess`, see `tsconfig.lib-strict.json` / `npm run typecheck:lib`),
  `npm run test -- --run` (all pass), `npm run lint`, `npm run check:disables`, `npm run dev`
  (Vite, :5173, proxies `/api` to `BACKEND_PORT` in `.env.local`).
  - **Lint ratchet:** `npm run lint` is `oxlint --max-warnings=N`; N is today's real warning count and
    **only goes down**. Fix a warning, then lower N to match; never raise it to make CI pass.
  - **A lint disable needs a reason:** `// eslint-disable-next-line <rule> -- <why>` (the true reason,
    e.g. "runs once on mount"). `npm run check:disables` fails any `eslint/oxlint-disable` without one.
  - **`src/lib` is strict about indexed access** (`noUncheckedIndexedAccess`, non-test files only): handle
    `undefined` (defaults, `.at()`, early return) rather than `!`; new `lib/` code must pass
    `npm run typecheck:lib`. Adoption elsewhere is incremental (`docs/TODO.md`).
  - **Dependencies:** build-only packages (`shadcn`, `tailwindcss`, `@tailwindcss/vite`, `tw-animate-css`,
    tests, tooling) are `devDependencies`; CI runs `npm audit --omit=dev --audit-level=high`.
- Backend (from `backend/`): `gofmt -l .` (must print nothing; CI's gofmt step fails the job otherwise), `go build ./... && go vet ./...`; `go run ./cmd/server`. On Windows the working copy is CRLF (`core.autocrlf`), so plain `gofmt -l .` lists every file; check with CRs stripped instead: `for f in $(git ls-files '*.go'); do tr -d '\r' < $f | gofmt -l | grep -q . && echo $f; done` (Git Bash; prints nothing when clean). (`go vet` also fails on Windows in `internal/downloader` tests, `syscall.Kill`; use `GOOS=linux go vet ./...`.)
  Migrations live in `database/migrations` (numbered, applied automatically at startup).
- **Dev container** (preferred way to run the backend here):
  `cd docker && docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d --build`
  → container `packrat-dev` on host port **51200**, data in `docker/data-dev/*` (gitignored).
  If `docker/docker-compose.local.yml` exists (gitignored, machine-specific — e.g. joins an external
  Docker network), add `-f docker-compose.local.yml` to the command. Never put machine-specific
  config in the committed compose files.
  `frontend/.env.local` has `BACKEND_PORT=51200`.
- Dev container login: see `CLAUDE.local.md` (gitignored, machine-local).
- **The running dev container serves whatever image it was last built from.** After ANY backend
  change, rebuild it before verifying — an un-rebuilt container returns "Settings saved" while
  silently ignoring new fields. Confirm with a changed endpoint/field or file on disk, not a toast.
- **Tests:** `src/test/setup.ts` runs a global `afterEach` (RTL `cleanup`, real timers, `unstubAllGlobals/Envs`, `localStorage`/
  `sessionStorage` cleared); never hand-write those in a test file. No real-timer sleeps (`setTimeout`-based waits): wait on the
  observable result (`waitFor`/`findBy*`) or use fake timers (`vi.useFakeTimers({ shouldAdvanceTime: true })` +
  `vi.advanceTimersByTimeAsync`). A negative assertion ("nothing sent", "stayed closed") needs a positive sentinel proving the
  relevant work finished (await the handler's promise, flush timers, wait for a later state) or it passes vacuously. Helpers:
  `src/test/` (`mockApi.tsx`, `settle.ts` (`flushTasks`, `settleQueries`), `clients.ts`, `tick.ts`, `layoutMock.ts`, `a11yNames.ts`, `tauriShell.ts`).
  The suite runs on Vitest's `vmThreads` pool: don't redefine `window.location` (stub `reloadApp` from `lib/server`).
- Verify UI changes in the browser (screenshot + read the DOM/computed styles), not just tsc/tests.

## Windows dev-machine quirks

- Windows Application Control blocks unsigned freshly-built binaries unpredictably, including
  `go test` binaries and `bin/server.exe`. Try `go test` once; if blocked, fall back to
  `go build` + `go vet` and a throwaway `go run` smoke program (delete it after). Still write real
  `_test.go` files — they run fine in CI.
- `backend/run-dev.cmd` is the `go run` launcher. Port 50505 can fall inside a Hyper-V reserved
  range ("bind: ... forbidden by its access permissions") — use another port + `BACKEND_PORT`.
- Ports: 50505 (release), 51200 (`packrat-dev` container).

## Conventions (follow these; they're deliberate)

**Process**
- **Branches:** name them `DDMMYY-short-slug` — the day the work starts (day, month, two-digit year),
  then a few lowercase words joined by hyphens, e.g. `241026-desktop-e2e` for 24 Oct 2026. Cut each
  one from an up-to-date `main`, one branch per task; never commit to `main` directly. Open a PR only
  when asked. (Dependabot's own `dependabot/...` branches are the exception.) This naming also applies
  when a session is assigned a `claude/...` branch: don't use it; the owner gives explicit permission
  to create and push the `DDMMYY-slug` branch instead.
- **Docs are part of the change.** Whenever a feature is added or behavior changes (UI behavior, API,
  settings, environment variables, desktop behavior), update the docs in the same branch:
  `docs/FEATURES.md` (how it behaves), `docs/api.md` (any endpoint, field or setting), `docs/architecture.md`
  (design decisions, new packages, or something moving in/out of "Deliberate scope cuts"), `docs/configuration.md`
  (environment variables, request limits), `docs/operations.md` (admin commands, rollback), `docs/integrations.md`,
  `docs/development.md` (dev setup), `README.md` (only if the front page's feature list or quick start goes
  stale), `desktop/README.md` and `desktop/TESTING.md` (desktop changes, and the
  Windows checklist when a step changes), plus a bullet under the day's section in `CHANGELOG.md`
  (newest first). Not needed for purely visual fixes (spacing, colors, wording), refactors with no
  behavior change, or dependency bumps. If you notice a doc that's wrong while you're in there, fix it.
- **Commits:** commit on your `DDMMYY-slug` branch as the work reaches a stable point and push it — the
  branch name keeps it separate from `main`. Match the repo's style: short subject, bullet body, wrapped
  at ~72 cols. Machine-local files stay uncommitted
  (`backend/run-dev.cmd`, `.claude/`, `docker/docker-compose.local.yml`, `CLAUDE.local.md`).
- Adding a setting: model const in `models/settings.go`, getter + GET/PATCH wiring in
  `api/settings_handler.go`, DTO fields in `api/dto.go`, TS type in `types/api.ts`, UI in
  the tab's file in `components/settings/tabs/` (each tab is wrapped in `SettingsTabLoader`, keeps its edits in `useSettingsDraft` and ends with the shared `SaveRow`).

**Frontend UI**
- Page footers clear the bottom-left floating dock with the shared `dock-occupied` rule
  (`lib/dockClearance.ts`, `DataTable` does it itself; not inside dialogs), never a hard-coded `pl-12`.
- Pages: `flex h-full min-h-0 flex-col gap-6`; header + toolbar are `shrink-0`; only the content
  region scrolls (`min-h-0 flex-1`, tables use `Table containerClassName="h-full overflow-auto …"`).
  This is the rule for list pages; Settings, Dashboard and Backup are scrolling form/overview pages
  (`space-y-6`, no `min-h-0`) and are exempt — align them if one ever misbehaves.
- Toolbar: action buttons left (primary action first, buttons carry lucide icons), filter/search on
  the right (`ml-auto`, filter before search). Bulk/destructive actions get an `AlertDialog`
  confirmation showing the count; single-item actions don't.
- **New list/table pages use `DataTable`** (`components/data-table`, see `docs/architecture.md`); don't
  hand-roll a table (and `useMemo` its `columns`, or every row re-renders). It enforces the next rules itself: checkbox/radio column on `useIdSelection` with
  drag/shift/ctrl-click, context menu, `getPageNumbers` footer, alignment presets (column `type`), sticky
  header in one scroll container. Pages still own filtering/slicing and use 50 rows/page. Existing pages
  move over as they're touched; Collections (a tree) stays bespoke (selection is click/checkbox only, and it pages 25 root collections, not 50 rows).
- Hand-rolled tables with selection (until migrated): checkbox column + `useIdSelection` with
  drag/shift/ctrl-click, context menu where actions exist, `getPageNumbers`, 50 rows/page.
- Column alignment (global rule): date / status-tag / switch / icon columns centered, numeric
  (counts, sizes, durations, dimensions) right-aligned, everything else left. Bare SVG icons are
  `display:block` under Tailwind preflight — `text-center` won't center them; use `mx-auto`.
- **Touch:** interactive controls are at least 44x44 under `pointer-coarse:` (`size-11`, `min-h-11`, or `TOUCH_HIT_AREA` for a small icon)
  without changing mouse rendering; layouts use `dvh` (`h-dvh`), never `vh`/`h-screen`; hover-only information needs a tap path
  (`useHoverPopover` opens on a *mouse* hover only; a tap toggles it). Details: `docs/architecture.md` → "Touch rules".
- Page titles use `PageHeader` (`components/ui/page-header.tsx`), not a hand-rolled h1 (an optional `info` icon replaces a subtitle).
  It shows the page's sidebar icon (found by title, so the title must equal the label in `navItems.ts`) over a soft accent
  glow; muted text directly under a title uses `text-foreground/75` (`text-muted-foreground` fails contrast on the glow).
- Label/value lists (info panels, details) use `DetailList` (`components/ui/detail-list.tsx`); don't hand-roll a <dl>.
- **Accessible names:** an icon-only button or link uses `TooltipIconButton` (`components/ui/tooltip-icon-button.tsx`; one `label` is both
  the tooltip and the `aria-label`: a tooltip alone is never read on touch or by TalkBack). A label never contains an unmasked private name:
  use the same masking as the visible text (`hashText`, `useTagNameMask`, `useArtistNameMask` with the same reveal state) or a generic label.
- **Hover-only controls must also appear on focus:** anything that is `opacity-0` until hover gets `focus-visible:opacity-100` (or
  `group-focus-within/…:opacity-100` for a group of controls), and a `pointer-events-none` wrapper needs `focus-visible:pointer-events-auto`
  on the control. A dialog opened from a menu item returns focus by itself (`lib/focusReturn`); never fall back to `<body>`.
- Contrast: 4.5:1 for text, 3:1 for non-text UI (ring, control borders), hover states included; `src/styles/contrast.test.ts`
  enforces it. Changing an accent's hue/lightness means re-validating its chart set; status text uses `text-*-text` tokens.
- Colors: never hardcode status colors — use `--success` / `--warning` / `--destructive` tokens
  (`Badge` variants `success|warning|destructive`). Never `text-white` on `bg-primary`; use
  `text-primary-foreground` (the Monochrome accent flips it per theme).
- Accents (`useAccentColor`, `[data-accent=…]` in `styles/globals.css`): Default/Blue/Red/Green/
  Yellow/Monochrome. Chart colors: `--chart-1` = `--primary`; `--chart-2..5` are per-accent sets
  from the 8-hue reference palette, validated with the dataviz skill's `validate_palette.js`
  (both light and dark). Changing an accent's primary means re-deriving and re-validating its set.
- A `Button` positioned with `absolute` must not be centered with translate classes (`Button` has an
  `active:translate-y-px` press nudge that overrides them); use `inset-y-0 my-auto` instead.
- `DialogContent` width overrides need the `sm:` prefix (`sm:max-w-2xl`) or they silently no-op.
- Client-only preferences (e.g. desktop notifications) live in localStorage, not Settings. Theme and accent are
  per user account (`user_preferences`, `GET/PATCH /api/auth/preferences`, instant-apply via `useAppearance`);
  their localStorage values are only a pre-paint cache, never the source of truth once signed in.

**Backend**
- yt-dlp/ffmpeg are always subprocesses, never reimplemented. Image downloads (`downloadType=image`)
  bypass yt-dlp (plain HTTP via `imagefetch`).
- Settings is a generic key/value table with in-code defaults — no migration for a new setting.
- yt-dlp cookies: Settings → yt-dlp → "Cookies file" (cookies.txt content, written next to the DB,
  passed via `--cookies`) is the one that works in Docker; "Cookies browser" cannot reach a host
  browser profile from inside the container and is ignored when a file is set.
