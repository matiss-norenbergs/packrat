# Architecture

Packrat's backend is a Go/Gin service with SQLite (WAL mode) storage; the frontend is a
React/TypeScript SPA served by the same binary in production. This document covers what's actually
implemented today.

## Backend package layout

```
backend/
  cmd/server/main.go     entrypoint: config, DB, migrations, queue, WS hub, cleanup sweeps, HTTP server
  internal/
    config/               env-var configuration
    db/                    SQLite connection (WAL, busy_timeout) + migration runner
    models/                domain structs (Download, LibraryItem, Collection, Tag, Artist, Settings, ...)
    repository/            database/sql-based repositories, no ORM
    downloader/             yt-dlp subprocess wrapper: metadata fetch, args, progress parsing, thumbnail fetch
    queue/                  worker-pool DownloadManager + in-memory ProgressStore
    api/                    Gin router, handlers, DTOs
    ws/                     WebSocket hub/client, event types
    backup/                 export/import envelopes, encryption, settings + library + full bundles,
                             scheduled/history-tracked backup runner
    importer/               media-root scanning + ffprobe-based file import
    jellyfin/                Jellyfin client + refresh debouncer
    nfo/                     .nfo sidecar XML generation
    pathsafe/                path traversal prevention (collections, folders, imports)
    fsutil/                  filename sanitization, atomic rename pairs, directory helpers
    imageproc/               shared ffmpeg-based WebP derivative generation + dimension probing,
                             used by library thumbnails, collection covers, and artist images;
                             also full-resolution format conversion for downloadType=image
    imagefetch/               plain-HTTP fetch for downloadType=image (no yt-dlp involved) and the
                             New Download dialog's proxied preview passthrough — both proxy-aware
                             via the same ytdlp_proxy setting yt-dlp itself reads
    imagebackfill/           one-off background sweep: regenerates missing derivatives and
                             backfills thumbnail dimensions for pre-existing rows
    framematch/              perceptual-hash frame matching (ad-hoc job store + durable queue)
    subscriptions/           periodic channel/playlist re-check + ghost/download creation
    thumbnailenhance/        AI upscale/sharpen via a self-hosted Stable Diffusion instance
    hostactions/             env-defined sidebar "Actions" (PACKRAT_ACTION_<N>_*): fixed HTTP
                             requests, e.g. to tools/sd-launcher; never editable from the UI
    nametemplate/            filename templates: {artist}/{title}-style tokens → sanitized path segments
    features/                the optional-feature toggles (Settings → Features) the API and sweeps consult
    sysevents/               the system log's recorder (nil-safe, flood-guarded) and retention pruning
    strayfiles/              finds files on disk no DB record references (Settings → Library → Find
                             Stray Files); report-only until a delete is requested; paths are
                             matched case-insensitively (conservative on case-insensitive mounts)
    waveform/                peak files for the player's seek bar and the one-at-a-time generation queue (see Waveforms)
    ratelimit/               in-memory throttling of failed logins (delays only; see Login throttling)
    twofactor/               TOTP, secret-at-rest encryption, recovery codes, login challenges
    bgtasks/                 goroutine tracker for graceful shutdown (Go/Wait) and terminal-write contexts
    admincmd/                host-side recovery commands (--reset-password, --disable-2fa)
    version/                 the release version, stamped at build time
```

`backend/cmd/server` also holds `admin.go` (the recovery-command entry point) and `backend/cmd/framematch-bench`
is a standalone tool for measuring the frame matcher; it never touches the app's data.

## API routes live under `/api`

The frontend has client-side routes named `/downloads`, `/library`, `/collections`, etc. — the same
names as several REST resources. Registering the API at those exact top-level paths meant a hard
refresh (or a shared link) on those pages returned raw JSON instead of the app shell, since Gin
matches a registered route before ever falling back to serving `index.html`. All JSON API routes
are grouped under `/api` (see `internal/api/router.go`) to make that collision structurally
impossible, no matter how many more pages are added later. `/media-files`, `/local-images` and `/ws` stay
unprefixed since no frontend route shares those names. `GET /api/version` (the running and latest
version) is public, like `/api/health`.

## Request body limits

`limitRequestBody` (router.go) caps every request body at `maxRequestBodyBytes` (50 MB) with
`http.MaxBytesReader`. The five routes that take an uploaded backup file (`POST /api/backup/import/settings`,
`.../preview/library`, `.../import/library`, `.../preview/full`, `.../import/full`) replace it with the route
middleware `allowLargeBody(maxBackupImportBodyBytes)` (128 MB, `internal/api/body_limits.go`); the global
limit is untouched for everything else. A declared `Content-Length` over the limit is refused with 413
before anything is read; an undeclared (chunked) body is cut off while read, and `bindBackupImport` turns
that into the same 413. The number comes from a measurement: a synthetic 20,000-item full backup is a
18.7 MiB body (about 980 bytes of request per item), so 128 MB is ~6.8x that. It is not higher because
decoding holds several copies at once (request string, parsed envelope, base64-decoded bytes, decrypted
bytes, the unmarshalled bundle): the peak heap measured ~7.3x the body, so a body at the limit needs
roughly 0.9 GiB of live heap. Streaming the decode would lift that; until then the limit stays
conservative.

## Response compression and static caching

`Compress()` (`internal/api/compress.go`) is a global middleware that gzips SPA assets and JSON API
bodies for clients sending `Accept-Encoding: gzip`, at `gzip.BestSpeed` (this runs on NAS/Pi-class
CPUs: level 1 is ~3x cheaper than level 6 for ~20% larger output). It decides lazily from the
status, headers and first 1 KiB of the body, so handlers don't know it exists. It never touches
`/media-files`, `/local-images`, `/api/image`, `/ws`, `Range` requests (video seeking), non-GET,
non-200, already-encoded or `no-transform` responses, non-text content types, or bodies under
1 KiB; compressed responses get `Vary: Accept-Encoding`, lose `Content-Length`/`Accept-Ranges` and
have strong ETags weakened. Files under `/assets/*` are Vite content-hashed, so `serveSPA` sends
them `public, max-age=31536000, immutable`; `index.html` (including the SPA fallback) is
`no-cache`. There is deliberately no build-time precompression yet — the JS bundle is re-gzipped
per request.

## Image caching

Browsers revalidate most images on every page load (`Cache-Control: no-cache` plus `Last-Modified`
→ one conditional request per image). Only images whose URL changes whenever their content does can
be cached for a long time:

| Route | Header |
|---|---|
| `/assets/*` (Vite, content-hashed) | `public, max-age=31536000, immutable` |
| `/local-images/<kind>/<id>/<tier>/<uuid>.webp` (derivative tiers), `thumbnail-gallery/<id>/<uuid>.{jpg,png,webp,gif}` (gallery files), `library/<id>/original/<uuid>.jpg` (AI-enhancement backups), on `200`/`206`/`304` | `private, max-age=31536000, immutable` while `image_cache_long` is on |
| `/api/image?root=images&path=<one of those>`, on `200`/`304` | same |
| every other `/local-images` and `/media-files` path, `/api/image` of any other source, any error | `no-cache` (revalidates via `Last-Modified` / ETag) |
| `/api/downloads/preview-image` (remote thumbnail proxy) | `private, max-age=3600` |

**Why these files are safe.** `imageproc.GenerateTiers*` writes `<imagesRoot>/<kind>/<entityID>/<tier>/<uuid>.webp`
with a fresh uuid on every generation, and `thumbwrite.Replace` writes the new tiers before deleting
the old ones, so the content at a tier path never changes; replacing an image changes the URL stored in
the library/collection/artist row, and the API hands the browser the new one. The same holds for the other two
kinds: a gallery file (`SaveLibraryThumbnailToGallery`) and an enhancement backup
(`thumbnailenhance.backupOriginalIfAbsent`) are each created once under a fresh `uuid.NewString()` name and
afterwards only deleted (gallery delete, revert, delete-original, library/file delete, stray-file cleanup);
nothing renames, copies over or rewrites a file at an existing name, the repositories have no "update path"
call, and backups/restores do not carry the images folder. A new save, apply or re-enhance therefore always
produces a new URL. `LongCacheImmutableImages` (`api/image_cache.go`) matches the path with a strict regex per
kind (known directory layout, numeric id, canonical lower-case uuid, and exactly the extensions that kind
writes: tiers `.webp`; gallery `.jpg`/`.png`/`.webp`/`.gif`, sniffed from the bytes; backups `.jpg`), so a
near-miss — `..`, a nested extra directory, another extension, an upper-case uuid, a non-uuid name —
keeps `no-cache`. (`/api/image` only resizes `.jpg`/`.jpeg`/`.png`/`.webp`, so a gallery `.gif` is served
only through `/local-images`.) `private` because the bytes sit behind the session; a shared cache must not store them.
The header is set when the status becomes known (a small `gin.ResponseWriter` wrapper), not before:
`http.FileServer` flushes the headers inside the handler, and a header set before it would also mark `404`s.

**Why in-place files are not.** These are rewritten at the same path while their URL stays the same,
so a year-long cache would show the old image after a replace:

- the sidecar thumbnail under `MEDIA_ROOT` (`item.thumbnail`; `thumbwrite.Replace`, redownload, quick grab,
  AI enhancement/revert, frame match, gallery apply), also the source of `/api/image` resizes (the Browse hero);
- `frame-match/<queueId>/{found,reference}.jpg` (fixed names, written when a queue row completes);
- imported/downloaded media files under `MEDIA_ROOT` in general (a redownload overwrites).

Gallery images (`thumbnail-gallery/<id>/<uuid>.<ext>`) and the enhancement backup
(`library/<id>/original/<uuid>.jpg`) are uuid-named and never rewritten, so they are in the cached set above
(files from before uuid naming, if any, do not match the pattern and keep `no-cache`). Artist images are tiers
(`artists/<id>/image/<uuid>.webp`). There is no `collections/<id>/cover.jpg`: collection covers are tiers too.

**The setting.** `image_cache_long` ("Cache images aggressively" in Settings → General, default on) lives in
an `atomic.Bool` (`ImageCachePolicy`) that is loaded from the settings table at startup and updated by
`PATCH /api/settings`; the file routes read the atomic, so an image request never queries the database.
Turning it off takes effect for the next request, but a browser keeps what it already cached for up to a
year (clearing the browser cache, or a hard reload of that image, drops it). The desktop shell and the
Android app load images cross-origin from the server with the same `<img>` requests as before (`serverUrl()`
appends `?token=<session token>`, which the header decision ignores: it looks at the path only); `private` and
`max-age` do not change what credentials or CORS headers are sent. Their cache key includes the token, so a new
login fetches each image once more, and an already-cached image stays viewable after the token is revoked
(it is bytes the user already saw).

**Browser behavior to know.** An image cached before the setting existed (stored `no-cache`) is revalidated on
its next visit; most entries then pick up the long lifetime from the `304`, but in testing a few kept
revalidating on every visit until evicted, so the gain shows fully for images first loaded after the upgrade. A
page reload (F5) still revalidates some images that are requested while the page loads, even if they are
`immutable`; ordinary navigation does not.

**What still revalidates, and why versioned URLs are not built.** Measured in the dev container (a 300-item library, Chromium): with the setting on, the tier images of the Library grid, Folders, the Browse home and show pages, the item page and the Collections detail come from the browser cache on a normal visit. What still revalidates is a small part of the image traffic on those pages:

- *Browse hero*: `/api/image?root=media&path=<sidecar>.jpg` (and its hidden preload), 2 of the 42 image requests on the Browse home (about 5%). The sidecar is overwritten in place, and `ResizeRequest.Key` already includes mtime and size, so a version in the URL would be safe.
- *Sidecar fallback*: `/media-files/<name>.jpg` shown for an item without tiers (a ghost with a failed thumbnail fetch, or a library not yet backfilled); one image per such item.
- *Frame-match snapshots*: `frame-match/<queueId>/{found,reference}.jpg`, fixed names written when a queue row completes; they stay `no-cache`.

Not built (decided). If the sidecar/hero revalidations ever matter (a Browse-heavy library), the design (Part B of the original plan) is: return an `mtime`-based `?v=` from the API only while `image_cache_long` is on, centralize it in `lib/api.ts` (`mediaFileUrl`, `resizedImageUrl`, `resizedImageSrcSet`, `BrowseHero`, `ThumbnailGalleryTile`, the `urlToBase64` callers), and give `/media-files`, `/local-images` and `/api/image` the immutable header **only for requests that carry `?v=`** (a bare in-place path must never get it). The remote-thumbnail proxy's one hour (`private, max-age=3600`) is deliberate (the remote image can change) and not worth lengthening.

## Frontend bundle is split per route

`frontend/src/routes/index.tsx` loads every page through react-router's route-level `lazy`
(not `React.lazy`/Suspense: a Suspense fallback made first content ~300 ms slower because of React's
reveal throttle, and route `lazy` also keeps the old page on screen until the next is ready). The
layouts, sidebar and auth gate stay in the entry chunk. `vite.config.ts` groups node_modules into
named chunks (without groups rolldown emits ~100 tiny shared chunks, one per lucide icon / radix
primitive): `vendor-react` (React, react-dom, react-router), `vendor` (everything else the startup
path needs: TanStack Query, radix, lucide, sonner, tailwind-merge…) and `app-shared` (`components/ui`,
`hooks`, `lib`, `types`, except `calendar.tsx`/`resizable.tsx`, which travel with their consumers),
plus on-demand groups: `vendor-charts` (recharts, d3 and its helpers; Dashboard only), `vendor-dnd`
(@dnd-kit) and `vendor-panels` (react-resizable-panels) for the Edit Sequence dialog,
`vendor-calendar` (react-day-picker, date-fns) for the Artist dialog, Artists page and the
Dashboard growth chart, `vendor-qr` (qrcode.react) for 2FA setup, `vendor-virtual` (@tanstack/react-virtual) for the Library's
windowed grid and windowed list (the table's `WindowedTableBody` is its own tiny chunk, fetched only when a table windows) and `vendor-tauri` (the `@tauri-apps/*` plugins). **Rolldown groups capture a matched module's dependencies
recursively by default**, so an on-demand group must set `includeDependenciesRecursively: false`
and `vendor-react` must outrank it; otherwise the group swallows React core and `clsx`, every startup
chunk imports it, and `index.html` modulepreloads it (this is what once made `/login` download
recharts). These libraries load with the page/dialog chunk that imports them (`LibraryPage` pulls
`vendor-dnd`/`vendor-panels` because the dialog is part of it; opening the dialog needs no further
request). `MiniPlayerDock` (and with it the player skin) is its own chunk, fetched when Browse
shows an item page or a mini player is open, so the entry chunk stays small. **`frontend/scripts/check-bundle.mjs`
(`npm run check:bundle`, run by CI after `npm run build`) fails if `index.html` or anything it
statically imports is one of the on-demand chunks** (matched by name prefix, so hashes don't matter)
and prints the startup size; add a new page-only library to its denylist and to the groups together.
A delegated `pointerover`/`focusin` listener preloads the chunk of any in-app link.
The auth status query is prefetched at module load so it runs in parallel with the initial chunk.

**Dependencies and frontend gates.** `dependencies` in `frontend/package.json` are what the shipped
code imports; everything only used to build or check (`shadcn` and `tw-animate-css` via CSS `@import`,
`tailwindcss`, `@tailwindcss/vite`, Vite, vitest, oxlint, TypeScript) is a `devDependency`. The image
ships `dist/` only, and its builder stage runs a plain `npm ci`, so the dev tools are installed there.
That keeps `npm audit --omit=dev` about runtime code (CI fails it at `high`; shadcn's CLI stack used to
make it permanently noisy). The frontend CI job runs, in order: `npm run lint` (oxlint with
`--max-warnings` as a ratchet that only goes down), `npm run check:disables` (every lint-disable
comment needs `-- <why>`), `npm run typecheck:lib` (`src/lib` non-test files with
`noUncheckedIndexedAccess`, `tsconfig.lib-strict.json`), the tests, `npm run build` (which runs
`tsc -b`), `check:bundle` and the audit.
Tests run on Vitest's `vmThreads` pool (one jsdom per worker, a VM context per file; workers recycle at
`vmMemoryLimit`). `src/test/setup.ts` cleans up after every test (see CLAUDE.md), and tests never sleep on
real timers: they wait on the result, flush with `src/test/settle.ts`, or advance fake timers.

**Desktop client mode.** `frontend/src/lib/server.ts` decides where the app talks to. On the web
(`isDesktop()` false: no Tauri, no `VITE_DESKTOP=true`) every URL stays relative and auth is the
cookie — unchanged. On desktop, `request()` prefixes the saved server address and sends
`Authorization: Bearer` (no cookies, no CSRF header), and every URL the browser loads itself —
`mediaFileUrl`, `imageUrl`, `resizedImageUrl`/`SrcSet`, `previewImageUrl`, `backupDownloadUrl` and
the `/ws` URL — goes through `serverUrl()`/`websocketUrl()`, which add the prefix and `?token=`
(an `<img>`/`<video>` request can't set headers). The backend only ever returns relative paths, so
these helpers are the single place URLs are built. `App.tsx` shows `ConnectPage` until a server is
saved, and the route module skips its auth prefetch until then; `DesktopGate` covers an unreachable
server; a 401 from any non-`/auth/` route clears the token and fires `UNAUTHORIZED_EVENT`.
`request()` captures the profile id and token it was *sent with* (`captureAuth()`); on a 401 (and in
`fetchAuthStatus`'s dead-token clear) `clearTokenIf()` only clears and signals while that profile is
still active and still holds that token. A request that belonged to a profile since switched away
from — a poll or socket reconnect in the gap `switchProfile` leaves before the reload — must not
delete the *new* profile's saved login.

The Tauri shell is `desktop/` (see its README): `src-tauri/` points `frontendDist` at
`frontend/dist` and `devUrl` at the Vite dev server, so there is one frontend codebase, not a fork.
It is a pure client — no sidecar, no bundled backend — and only the plugin-backed behavior
(notifications, opening links in the system browser) is guarded by `isTauri()`, with the plugins
imported dynamically and grouped into the separate `vendor-tauri` chunk, which is never preloaded, so
a web visit never requests it. `desktop/` is excluded from the Docker build
context (`.dockerignore`).

**Android (experimental spike).** The same shell also builds for Android (see `desktop/README.md`).
`src-tauri` is a library crate (`lib.rs`, `run()` with `#[cfg_attr(mobile, tauri::mobile_entry_point)]`)
that Android loads as a shared library, plus a thin desktop binary (`main.rs`) that calls `run()`.
Desktop-only code — tray, single instance, autostart, updater and match-update, window state,
downloads, shell prefs, the `keyring` keychain — is behind `cfg(desktop)` (tauri-build's aliases for
the `target_os` conditions its `Cargo.toml` target tables use), so desktop behavior is unchanged and
mobile gets only the shared plugins and the `token_*` commands; capabilities are split per platform.
`keyring` has no Android backend, so on mobile the same `SecretStore` trait is implemented by a JSON
file in the app's private data directory, written atomically with 0600 permissions — sandboxed per
app but not encrypted, accepted for the spike; an Android Keystore-backed store is the planned
replacement. The frontend distinguishes the two shells with `isTauriMobile()`/`isTauriDesktop()` (an
Android user agent inside Tauri) and gates the desktop-only features on the latter. The page origin
on Android stays `http://tauri.localhost` (no `useHttpsScheme`) so both http and https servers are
reachable, and the spike's network security config allows cleartext. `android.yml` builds a
debug-signed arm64 APK in CI as a workflow artifact; it is not a required check and not part of
releases.

**Android app mode (Browse-only).** The Android app shows only the Browse area; one check,
`isBrowseOnlyApp()` in `lib/appMode.ts` (= `isTauriMobile()`), gates everything app-specific, so the web
UI and the desktop app run exactly the code they did before. The gate is the redirect, not the route
table: every admin route stays registered, but `AppLayout` and `ImmersiveLayout` render
`<BrowseOnlyRedirect />` (a replace to `/browse`) before anything else, and `RouteError` does the same
for a 404, so `/` (the Dashboard), any admin page and unknown paths land on Browse home; `/login` and
`BrowseLayout` are untouched and keep their own auth redirects. In the Browse area the same check swaps
`BrowseHeader`'s Manage link for `BrowseAppMenu` (server switching through the shared
`ServerSwitcherItems` — the desktop switcher's entries without "Manage servers" — and `useLogout`), hides
`LibraryItemDetail`'s actions menu (`showActions`) and its Minimize button (no `onMinimize`, so the
app never uses the mini player; `MiniPlayerContext`/`MiniPlayerDock` stay for web and desktop) on the
item page and drops the "use Download now from the Library page" hint on a ghost item. Those were the
only ways from Browse into admin/edit features. There is no bottom navigation or other app chrome.

**Per-device Browse preferences (Android app).** `BrowseAppMenu`'s "Settings" opens
`BrowseSettingsDialog` (not a route, so the Browse-only gate is untouched). Its two switches (and the Autoplay
switch in the player's settings menu) override server settings on this device only: `useBrowsePrefs()` (`hooks/`) returns the effective `autoplay`
(`libraryAutoplay`) and `blurPrivate` (`!browseIgnorePrivacy`) plus setters and resets, and every Browse
read of those two settings goes through it (`BrowsePage`, `BrowseShowPage`, `BrowseArtistPage`,
`BrowseItemPage`, `BrowseTile`, `BrowseShowTile`, and `LibraryItemDetail`'s autoplay). An override is a
localStorage value (`packrat:browse-autoplay`, `packrat:browse-blur-private`, `"true"`/`"false"`), absent
by default ("follow the server"), read through `useSyncExternalStore` (the `storage` event plus a
same-tab event) so a change reaches every tile at once and is never stale on remount; storage errors fall
back to an in-memory value. Overrides are **ignored unless `isBrowseOnlyApp()`**, so web and desktop read
the server settings exactly as before, and nothing in the app writes `PATCH /api/settings`. The version
line reuses `useDesktopAppVersion` (Tauri `getVersion()`) and `useAppVersion` (`/api/version`).

**The Settings dialog and Back.** Radix dialogs add no history entry, so Android's Back (below) would
leave the page under an open dialog. The dialog's open state is therefore the history entry itself:
opening it navigates to the same URL with `location.state.browseSettings = true` (the page's own state,
e.g. an item's `from`, is kept), so Back pops that entry and the dialog closes. The ✕ (or Escape) calls
`navigate(-1)` to pop the same entry, leaving no extra entry behind; an entry the menu didn't push (the
WebView restored it with the dialog open) is replaced with a copy without the flag instead.

**Back gesture on Android.** `TauriActivity` sets wry's `handleBackNavigation` to false, and Tauri's
`AppPlugin` owns back: with no JS `back-button` listener (we register none) it calls the WebView's
`goBack()` while `canGoBack()`, else the activity's default (leaving the app). React Router's
`pushState` entries are in the WebView's history, so back walks the router history; every redirect in
the app (sign-in, the Browse-only gate, `/` → `/browse`) is a replace, so at Browse home there is
normally nothing to go back to and back leaves the app. While a video is fullscreen, `MainActivity`
registers its own callback (added last, so it runs first) that leaves fullscreen instead.

**Launcher icon (Android).** `gen/android/.../res/mipmap-anydpi-v26/ic_launcher.xml` (and `_round`) is an
adaptive icon with three layers: the background is `drawable/ic_launcher_background.xml`, the favicon's
purple gradient as a full-bleed square `<shape>` (the launcher masks it); the foreground is
`drawable/ic_launcher_foreground.xml`, only the white Lucide `package` glyph of
`frontend/public/favicon.svg` as a `<vector>`, scaled ×2.4 (stroke 4.8 dp) and centred so it is ~53 dp
tall inside the 66 dp safe zone; the same vector is the `<monochrome>` layer for Android 13+ themed
icons. The `mipmap-*/ic_launcher*.png` files are only the legacy icons below API 26, rendered from
`favicon.svg`. `npx tauri icon` must not be run over this directory (it writes a whole-square PNG
foreground that launchers magnify and crop); `tauri android build` doesn't touch these resources.

**Fullscreen bridge (Android).** Android's WebView doesn't hide the system bars for HTML fullscreen —
the host app must, and wry's `RustWebChromeClient.onShowCustomView` only calls `onCustomViewHidden()` —
so the status and navigation bars stayed visible over a fullscreen video. `MainActivity.kt` adds one
`@JavascriptInterface` object, `window.PackratAndroid`, in `onWebViewCreate` (wry calls it before the
first page loads) with a single method, `setImmersive(enabled)`: on the UI thread it hides or shows the
system bars with `WindowInsetsControllerCompat` (`BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE`), drops or
restores the content's system-bar/keyboard padding (the display cutout always stays inset) and
adds/removes the back callback above. The page calls it from `useAndroidImmersive` (`components/player/`,
used by `PlayerSkin`): `true` when the skin's own frame becomes the fullscreen element, `false` when it
stops being it, when the page becomes hidden (and it leaves fullscreen) and when the player unmounts; the
hook does nothing unless `isTauriMobile()` and the object with that method exists. The shell also
restores the bars itself on `onStop` (app backgrounded) and on back, and then tells the page to leave
fullscreen. Orientation is not touched. **Security:** the bridge exists only in the Android shell and
exposes nothing but that one method, which only changes the system bars. The WebView only ever loads the
bundled frontend: the `main` window in `tauri.conf.json` has no `url`, so it opens the app's own
`frontendDist` at `http://tauri.localhost`; the CSP has `frame-src 'none'` (no iframes) and only the
bundled scripts (`script-src 'self'`); `capabilities/mobile.json` grants nothing to remote origins; and
http(s) links are opened in the system browser (`lib/desktop.ts`), not in the WebView. As a second
guard, `setImmersive` ignores calls unless the WebView's current URL is on `tauri.localhost` (so it also
does nothing under `tauri android dev`, which loads the Vite dev server).

**Safe areas.** The app keeps the native insets: `MainActivity` pads the content view by the status bar,
navigation bar, cutout and keyboard, so the frontend has no `env(safe-area-inset-*)` handling and
`index.html` no `viewport-fit=cover` (the existing `env(safe-area-inset-bottom)` on the floating dock
stays as it was). It was the smaller change, it leaves every other page's layout as it was, and only
immersive fullscreen needs edge-to-edge, which the bridge handles natively.

**Responsive Browse.** The Browse pages adapt with Tailwind classes only, no separate mobile components:
touch-only behavior uses Tailwind 4's `pointer-coarse:` variant (`HorizontalScroller` snaps rows and hides
its arrows, hover-only buttons are shown, tap areas grow to 44 px; snap stays off for a mouse so it can't
fight the arrows' computed "peek" stops), `hover:` is already scoped to `(hover: hover)`, short landscape
screens use a `[@media(max-height:500px)]` variant, and the item page's player box is `aspect-video` in
portrait and `h-dvh` in landscape (`PLAYER_BOX` in `BrowseItemPage`).

**Stale chunks after a deploy.** A tab opened before an update still references the old hashed chunk
names; the server answers the missing file with the SPA fallback (200 `text/html`), the dynamic import
rejects and the router surfaces it as a route error. The `RouteError` element on each top-level route recognises
that (`lib/chunkReload.ts`) and reloads once, which fetches the new `index.html`. A `sessionStorage`
timestamp (30 s window) prevents loops: a second failure — or unusable storage — shows the error
page with a Reload button instead. Only the route error is handled: `vite:preloadError` also fires
for the same failure but is redundant, and a handler that calls `preventDefault` there would make
`lazy` resolve to `undefined` before the reload.

## Auth and CSRF

The app is single-user (no registration beyond a one-time setup wizard) but is fully
session-gated: `RequireAuth` covers every `/api/*` route except `/api/health`, `/api/version` and
`/api/auth/{status,setup,login,login/2fa,logout}`, plus `/media-files/*`, `/local-images/*` and `/ws`. Sessions are opaque
64-char hex tokens validated against a server-side sessions table (not signed/stateless JWTs),
30-day sliding expiry (`UsersRepo.TouchSession` writes `last_seen_at` and extends `expires_at` in one `UPDATE … RETURNING`, at most once a minute / once a day; `RequireAuth` re-issues the cookies when it reports an extension), cookie `packrat_session` (`HttpOnly`, `SameSite=Lax`). Each row also records the
device that logged in (client, IP, truncated User-Agent), a throttled `last_seen_at`, and a separate
random `public_id` — the only handle the sessions list/revoke API exposes, so the token never leaves
the server after login.

**A dead session returns to login (web and desktop).** `request()` treats a 401 from any non-`/auth/`
route as "the session is gone" (revoked from another device, "Sign out other sessions", a password
change or `--disable-2fa`, expiry) on the web too and fires `UNAUTHORIZED_EVENT`; the web has no token
to clear. `App.tsx` handles it like a logout (`markLoggedOut`: auth status `authenticated:false`,
every other cached query removed, so revealed private items don't stay on screen) and skips the work
when the status already says logged out, so a burst of 401s acts once. `/auth/*` 401s (wrong
password/code) never fire it; the public `/api/health` and `/api/version` never answer 401. An idle
page has no request to notice a revoked session, so a real WebSocket drop (`useDownloadsSocket`
`close`, not the quiet replacement on wake) calls `recheckAuthAfterSocketDrop()` (`lib/authRecheck.ts`):
re-read `/auth/status` at most once per 30 s, never while the tab is hidden, only while the page
believes it is signed in; "not authenticated" → `markLoggedOut`. Network failures are ignored there
(the connection monitor owns those). `urlToBase64` (plain `fetch` for image bytes) shares the same
401 handling (`handleUnauthorized`). Known gap: a 401 for a request sent *before* a quick
logout→login can still land after it and log the new session out; reload recovers.

**Token hashing rule:** the `sessions.token` column holds `hex(SHA-256(token))` (migration 000055,
which deleted all existing sessions: unhashable in SQLite, so everyone signed in once after that
upgrade). `UsersRepo` is the only place that hashes (`HashSessionToken`): every method takes the RAW
token (`CreateSession`, `GetValidSession`, `TouchSession`, `DeleteSession`, `DeleteOtherSessions`,
`ChangePassword`) and hashes it, so no caller can forget. `models.Session.TokenHash` is the stored
value; `models.Session.Token` is the raw token the caller presented, copied from the lookup
argument (never read from the database, empty in `ListSessions`), kept in memory only. Plain SHA-256
without salt is deliberate: the token is 256 random bits, not a password.

`Secure=false` is deliberate, not an oversight — the app is commonly run over plain HTTP on a
trusted LAN, and requiring HTTPS would break that default deployment. CSRF is handled separately
via a double-submit cookie (`packrat_csrf`, readable by JS, echoed back as `X-CSRF-Token` on every
mutating request) rather than relying on cookie security flags alone. `POST /api/auth/logout` sits in the
public group (so a stale cookie can always be cleared) and therefore does the double-submit check itself: a
cookie-authenticated logout without the matching header gets `403` and keeps its session, while a bearer
request or one with no valid session is not checked. Its value is an independent
random string, never the session token: the cookie is script-readable, so sharing the secret would
hand any XSS a working session credential (it is also accepted as a bearer token). Pre-fix sessions
are healed on their next cookie-authenticated GET (`healLegacyCSRFCookie`). See
[`api.md`](api.md#auth-and-csrf) for the full mechanics.

The same session token can also be presented as a bearer token (or, GET-only, a `?token=` query
parameter for `<img>`/`<video>`/WebSocket URLs) so the desktop app — a different origin, where
cookies and `document.cookie` don't work — can authenticate. `RequireAuth` records how each request
authenticated, and `RequireCSRF` only enforces the double-submit check for cookie-authenticated ones
(and fails closed if that marker is missing). A small allowlist-only CORS middleware
(`CORS_ALLOWED_ORIGINS`) admits the desktop app's origin; the web UI is same-origin and unaffected.

### Login throttling and the client IP

Gin trusts every proxy by default, which would let any client pick its own address with a forged
`X-Forwarded-For`. `SetupRouter` therefore trusts **none** unless `TRUSTED_PROXIES` (comma-separated
IPs/CIDRs) says otherwise, so `c.ClientIP()` is the real connection address. (Behind Docker Desktop on
Windows/macOS the container may see every client as one gateway IP, so per-IP limits then behave like
global ones — which is why the limits below delay rather than lock.)

`internal/ratelimit` counts **failures only** — wrong passwords (login, change password, disabling 2FA
or regenerating recovery codes) and wrong 2FA/recovery codes. Normal authenticated traffic is never
limited. Limits (constants in the package): 10 failures per IP per 15 min block that IP for 15 min
(correct attempts included); globally, 30 password failures or 10 code failures per hour start a
cool-down on that step for everyone — 15 min, doubling on repeated trips up to 4 h, relaxing after a
quiet day. A completed login resets that IP's counters. It is in memory, mutex-guarded, bounded
(oldest IP evicted), uses an injectable clock, and resets on restart. Blocks answer `429` +
`Retry-After` + `{error, retryAfterSeconds}` and are logged by IP only. There is deliberately **no
permanent lockout**: with one account, a hard lock would let anyone lock the owner out on purpose.

An attempt is **reserved when it is checked**, not recorded after it fails: `Limiter.Reserve` counts
the attempt under the limiter's lock (pending attempts count toward both budgets), so parallel
requests cannot all pass before the first failure lands. The handler turns the reservation into a
failure (`fail`), and a deferred `release` gives it back otherwise (success, bad body), so nothing
leaks. A login challenge works the same way: `Challenges.Lookup` counts a code attempt atomically,
so at most five codes are ever checked per challenge, however many arrive at once.

**Expired-session cleanup:** an expired row is already rejected on lookup; `UsersRepo.DeleteExpiredSessions`
(one `DELETE … WHERE expires_at <= now`) only reclaims the rows. `cmd/server/session_sweep.go`
(`runSessionSweep`) runs it once at startup, after migrations, and every 24 h from a goroutine
started with `tasks.Go` (so shutdown cancels it and waits for it). It logs only a count > 0; a busy
database (`db.IsBusy`) logs one line and waits for the next tick. It does not call
`onSessionsRevoked`: expired sessions are already invalid, and the hub's ping-tick check closes any
socket bound to one.

A WebSocket client carries the raw token of the session that opened it (in memory only) and re-checks
it with `GetValidSession`, which hashes it, so revocation by hash still closes it. `UsersRepo` calls a hook after
any session delete; `Hub.RevalidateSessions` then re-checks every client's session (off the hub
goroutine) and closes the ones that are gone. The same check runs on each client's ping tick, so a
revocation made by another process (the `--disable-2fa` command) still takes effect within a minute.
Clients never send anything meaningful, so `readPump` sets a 4 KiB read limit (an oversized message closes
the connection instead of being buffered), and its `unregister` send selects on the hub's `done` channel so
no pump blocks forever once the hub has stopped (`register` already did, and `Broadcast` never blocks).

### Two-factor auth (TOTP)

Opt-in per account (`internal/twofactor`). TOTP is RFC 6238 via `github.com/pquerna/otp`
(Apache-2.0): SHA-1, 6 digits, 30 s, 160-bit base32 secret, ±1 step of drift, and the last accepted
step is stored so a code can't be replayed. Secrets are encrypted at rest with AES-256-GCM (bound to
the user id) under a key from `PACKRAT_SECRET_KEY`, or by default an auto-generated `0600` key file
`packrat-secret.key` next to the database (so it lives in the data volume). Without the key the
secret can't be read; `packrat --disable-2fa` needs no key and is the way out. Recovery codes
(10 × `XXXX-XXXX`, ~40 bits) are stored only as keyed HMAC-SHA256 hashes, compared in constant time,
deleted on use.

With 2FA on, `POST /api/auth/login` with the right password returns a **challenge**
(`{twoFactorRequired, challengeToken, expiresInSeconds}`) and **no session** — no cookie, and no
token for `X-Client: desktop` either. The challenge is 256 random bits kept in memory (hashed),
single-use, valid 5 minutes, and destroyed after 5 wrong codes. Only `POST /api/auth/login/2fa`
turns it into a session (via the same `respondWithSession`), and `respondWithSession` is reachable
only from setup (no user yet, so no 2FA possible), a login of a non-2FA account, and that endpoint.
The public `/auth/status` reveals nothing about 2FA. Backups are built from settings and library
tables only, so they never contain 2FA secrets, recovery hashes or the key (pinned by a test).

### Appearance preferences
Theme and accent live in `user_preferences(user_id, key, value, updated_at)` — user-scoped
(`ON DELETE CASCADE`, like `sessions`), unlike the global `settings` table, so they follow the
account. `models.UserPreferenceSpecs` is the single allowlist (keys, allowed values, defaults);
`UserPreferencesRepo` fills defaults for unset keys, so a new key needs no migration. Served by
`GET/PATCH /api/auth/preferences`. Like 2FA data they are not in any backup bundle (pinned by a test).
On the client the server is the source of truth once signed in, while localStorage (next-themes' own
key, `packrat-accent-color`) is only a cache read before first paint and on the logged-out pages, so
nothing flashes. `useSyncAppearance`, mounted in every authenticated layout (management, Browse and the compare player) and never on logged-out pages, applies the server
values on the **first fetch that completes after mount** — never on a later refetch, so a slow
response can't overwrite a choice just made — which also refreshes the cache. Changes apply locally
at once and PATCH only the changed key; a failed save toasts and keeps the local value. There is no
migration of old browser values: an account with nothing stored gets the defaults.

### Color contrast
Targets (WCAG 2.x): **4.5:1** for normal text (button labels, badge text, the Saved message) and **3:1** for
non-text UI (focus ring, form-control edges), measured with translucent layers composited over the real
surface (page, card, popover), hover states included; disabled controls are exempt. `frontend/src/styles/contrast.test.ts`
reads the tokens from `globals.css` and fails below these targets, so a token edit can't silently regress them.
- **Status text** uses `text-success-text` / `text-warning-text` / `text-destructive-text` (light mode: the same hue
  as the fill, darker; dark mode: equal to the fill). The fills `--success|--warning|--destructive` (bars, dots,
  borders, charts) are not text colors. The light hover tint of badges and the destructive button is `/15` (not
  `/20`) so hovered status text keeps 4.5:1. Never use palette classes (`amber-*`, `green-*`) for a status.
- **Primary buttons**: Green (L 0.52) and Yellow (L 0.54) are darkened so the near-white label reaches 4.5:1.
  The hover fill is the solid `--primary-hover` (`hover:bg-primary-hover`; the accent mixed 10 % toward black,
  Monochrome 15 % toward its label color), not a `/80` fade. A change of an accent's hue/lightness needs its
  `--chart-2..5` re-validated (both themes, `validate_palette.js`, with `--chart-1` = the primary first).
- **Focus ring**: `--ring` follows the accent (dark mode: lightened 20 % toward white) and is used solid
  (`ring-ring`, never `/50`). The media player skin pins its own light-gray ring because it sits on a dark scrim
  (a lighter one in the minimal video bar, whose pills are more see-through).
- **Form-control edges** use `--control` (`border-control`; unchecked switch track `bg-control` in light mode), 3:1
  on every surface. `--border` stays the soft decorative edge (cards, tables, separators) and `--input` the
  dark-mode field fill tint.
- **Secondary text** (`text-muted-foreground`) is `oklch(0.545 0 0)` in light mode (the stock 0.556 was 4.34:1 on the
  `--muted`/`--secondary`/`--accent` fills) and `oklch(0.708 0 0)` in dark mode (>= 5.8:1 everywhere); the test asserts 4.5:1
  on the page, cards, popovers, sidebar, those fills and `bg-muted/30..60`. Not covered, by design: the `/40` placeholder icons
  (decorative), the disabled calendar days and the grey sidebar status dot (non-text, with its own accessible label).

### Saved table layouts
What a user did to a list table (which columns are hidden, how it is sorted and how wide the columns are) is stored per account in `user_table_layouts(user_id, table_id, layout, updated_at)`,
primary key `(user_id, table_id)`, `ON DELETE CASCADE`. It has its own table rather than rows in `user_preferences` because
the value is a structured JSON document that the client fetches **once for every table** (`GET /api/auth/table-layouts`),
whereas preferences are a fixed set of enum keys. Like preferences and 2FA data it is not in any backup, export or bundle
(pinned by `backup/no_table_layouts_test.go`). The API is the only validator: `models.ParseTableLayout` accepts exactly
`v` (1), `sort`, `hidden` and `widths` with the bounds in `docs/api.md`, rejects unknown fields and stores canonical JSON,
so later client features need no backend change. At most 100 tables per account (a 409 for a new one beyond that).

On the client `useTableLayouts` (key `["tableLayouts"]`, `staleTime: Infinity`, mounted in `AppLayout`) holds all layouts;
saving or clearing writes the cache with `setQueryData`. The key is outside `["auth", ...]`, so `markLoggedOut` and the 401
handler drop it with every other protected query, and the desktop's server switch reloads the app, so a signed-out user's
layouts never survive. `useTableLayout(tableId, defaults, opts)` is the reusable state (it knows nothing about DataTable, so a
non-table list can use it): **saved** (the account's layout or null), **baseline** (`saved ?? defaults`) and **working**. The working
layout lives in component state only and is never saved automatically; until the user edits, `working` simply *is* the
baseline, so a saved layout that arrives after mount is adopted without overriding an edit made meanwhile, and leaving the
page and coming back starts from the baseline again. `dirty` compares normalized forms (field and key order, empty versus
missing `hidden`, keys of columns that no longer exist, non-hideable keys in `hidden` and widths equal to the default are ignored).
`widths` holds **overrides only**: normalization (`normalizeTableLayout`, fed the per-column default and minimum by DataTable through
`resizableWidths`) drops a width equal to the column's default width (its `width` or the type default, raised to its `minWidth`), one
for a column that does not exist or is not resizable (flex, icon, switch, `resizable: false`), raises a width below the
column's minimum to it (never below the backend's 24) and caps it at 2000; keys are sorted and an empty map is omitted. Hidden
columns keep their stored width. So dragging a column back to its default is not a change, and the default widths can change in code
without invalidating saved layouts of columns the user never resized. `save()` PUTs the working
layout, `clear()` DELETEs and applies the defaults, `restore()` is local; Save and Clear toast only when the server responds
(an error toast leaves the working state alone) and a second one while a request is in flight is ignored.

**Library sort.** The Library sort is not a Settings key any more (`library_sort`, `librarySortKey` and `librarySortDir` were removed;
migration 000051 deletes the row and clients that still send the fields are ignored). `LibrarySortProvider` (`components/library/LibrarySortContext.tsx`,
mounted in `AppLayout` next to `RevealAllProvider` so it sits above both `/library` and `/library/:id` and survives navigation between them)
wraps `useTableLayout("library", ...)` configured from the list view's column specs (`lib/libraryListColumns.ts`, see "Library list view" below: known, hideable, sortable
and resizable keys, the default hidden columns) with `downloadedAt` descending as `defaultSort`. It exposes the working **layout** (sort, hidden, widths) and `setLayout`
as well as the sort.
The **baseline** is the sort of the saved `library` layout, else the default; the **working** sort starts as the baseline (a late layout is adopted unless
the user already changed the sort), applies instantly to every view, and is gone on a reload. `useLibrarySort()` (`hooks/useLibrarySort.ts`) exposes
`sort`, `baseline`, `ready`, `differs`, `setSort` and `saveSortAsDefault`; without the provider (`BrowseLayout`, the Browse item page) it returns the saved
layout's sort or the default, read-only. Library data queries wait for `ready` (the layouts answered or failed) so they never fire with the default
and refire with the saved sort. `saveSortAsDefault` (`useSaveTableLayoutSort` in `useTableLayout.ts`, reusable by other lists) reads the **raw** stored layout
(not the normalized one, which drops `hidden`/`widths` of columns the Library sort does not know), replaces only `sort` (omitted when equal to the default),
and PUTs it, or DELETEs the layout when only `v` is left; one request at a time, a toast only when the server answers, and the layouts cache is updated, so the
baseline becomes the saved sort. Backups: `ApplySettingsBundle` skips retired setting keys (`library_sort`) and does not count them, so an old backup or settings
file cannot bring the row back.

**Library list view.** `LibraryListView` is a `DataTable` in **controlled (server) mode** (`tableId="library"`, the id of the shared sort layout): `rows` is the
current page's items, the page owns the query (URL filters, `useLibraryPage`, the sort from `useLibrarySort`, pagination from Settings), and the table never sorts.
- *Shared column specs.* `lib/libraryListColumns.ts` (no JSX, no component imports, so no cycle) is the single source of the column keys, labels, widths, hideable /
  default-visible and sortable flags, the two extra sort keys and the default layout. The list builds its `ColumnDef`s from it (adding header cell, cell and `sortValue`), and
  `LibrarySortProvider` builds its `useTableLayout` options from it. The provider needs them because it sits above the page and cannot see the columns, while the layout
  normalization drops `hidden` and `widths` for keys it does not know: without the specs a saved layout's hidden columns and widths would be ignored on load and lost on
  Restore. Its default layout hides the columns that are off by default, the same set `DataTable` computes, so Restore / Clear and the dirty dot agree. A sortable
  column's key **is** the server sort key (`title`, `seasonNumber` for Season/Episode, `year`, `duration`, `downloadedAt`), so `layout.sort.key` is what the queries send;
  `sortValue` only marks the column sortable. The toolbar's `filename` and `sequenceNumber` sorts are not columns and go through `extraSortKeys`.
- *Layout ownership.* The table's `layout` / `onLayoutChange` are the provider's working layout, so a header click, the toolbar dialog, the grid and the folder
  view all read and write the same sort. The old `LibraryColumnsContext` / `LibraryColumnsProvider` / `LIBRARY_COLUMNS` and the toolbar's Columns dropdown are gone:
  hidden columns are part of the saved layout now, and the table's own Columns menu and Layout popover (in its toolbar row) replace them. "Save as default" still saves
  only the sort (`useSaveTableLayoutSort`, which keeps the stored `hidden` / `widths`).
- *Selection adapter.* `useLibraryListSelection(items)` returns an `IdSelection<number>` over the Library's persisting `SelectionContext`, passed as `selectionState`:
  `toggle` (ctrl / cmd click, the checkboxes) adds or removes one item and accumulates across pages; `selectOnly`, `selectAll` (a click, a drag, a shift range, the header
  checkbox) and `clear` replace the whole selection and clear selected collections too. Ids always come from the current page, so they are turned back into items there.
  The returned object changes only when the selection does (its mutators are `useEvent`s), so the memoized rows re-render only when their `selected` flag flips. The
  controlled table does not clear the selection on a page, search or sort change, so it persists like the grid's. The grid and folder views keep using the context directly.
- *Row actions and height.* The "⋮" column is gone; row actions are the table's `contextMenu`, for exactly one target row (a right-click on an unselected row selects only it through the adapter first; on one of several selected items it returns `[]`, so no menu). `libraryItemActions.tsx` is the single definition of an item's actions as data (`LibraryItemAction`: labels, icons, order, separators, submenus, destructive / disabled flags, ghost / image / audio / feature gating) plus `useLibraryItemActions(fixedItem?, liveItems?)`, which returns `actionsFor(item)` and a `host` with every dialog and mutation hook. `LibraryItemActionsMenu` (grid cards, folders, the item page) renders the data with `DropdownMenu`. Inside the grid and Folders view it renders only the dropdown: `LibraryCardsProvider` (`LibraryItemActionsProvider`) mounts **one** host for the whole view with `liveItems` = the rendered items and gives the cards a never-changing `actionsFor` through context (a host per card cost ~100 hook calls and ~25 closed subtrees each, so 3,000 cards took ~38 s to mount). The provider passes `children` through untouched, so a dialog opening re-renders the host, never the cards, and the dropdown builds its action list only while open. Without that provider (the item page) the menu mounts its own host, bound to its item; the list mounts one host for the table and `actionsFor` makes the clicked item the dialogs' target (`toContextMenuItems` converts the data; the dialog opens from `onSelect` like on the other pages with a context menu). Without `fixedItem` the hook keeps only the picked item's id plus a last-known snapshot and resolves the item from `liveItems` (the list passes its current rows) on every render, so a dialog that stays open across a refetch (gallery, NFO, Edit after a failed save) shows the fresh item; an item that left the page (moved, deleted, other page) keeps the dialog on the snapshot instead of blanking it. `LibraryPage` gives the list branch a `flex h-full min-h-0 flex-col gap-6` root (title a `shrink-0` `PageHeader`), so DataTable's `min-h-0 flex-1` fills `<main>` and the scroll box is `h-full`; nothing guesses a `calc(100vh - N)` any more, and `<main>` never scrolls in the list. The grid and folder branch uses the same shell (`flex h-full min-h-0 flex-col gap-6`, `PageHeader` title, toolbar row `shrink-0 border-b pb-3`, no sticky wrapper) and its view renders `LibraryScrollView`: a `flex min-h-0 flex-1 flex-col gap-4` column with an optional fixed `header` (the Folders breadcrumb), the [`ResponsiveGrid`](#responsivegrid) (the ONE scroll region, `data-testid="library-scroll"`, `min-h-0 flex-1 overflow-y-auto`: skeletons, error, empty state and the card grid) and an optional fixed `footer` (`LibraryPagination`, only with pagination on and items present). `LibraryScrollView` is only that column; the region belongs to `ResponsiveGrid`. The flex column owns the height (no `calc`/`max-h`); the region is borderless, with `-mr-2 pr-2` and `scrollbar-gutter: stable` so the scrollbar sits clear of the cards without shifting the columns, and 4px of padding (cancelled by negative margins) so card rings and shadows are not clipped. `<main>` never scrolls on the Library page in any view. The views pass the `ResponsiveGrid` a `resetKey` (grid: page, search, collection, year, tags, hideGhosts, sort; folders: page, folder id, search, tags, hideGhosts, sort) and the grid sets the region's `scrollTop` to 0 when it changes, via `useScrollTopOnChange` (a layout effect compared on every render, not on mount; the same hook backs DataTable's own reset). `useLibraryPage` already yields page 1 in the pass that sees a changed filter, so a filter change is one key change and one reset.
- *Grid and Folders cards (render cost).* Pagination is off by default, so the whole library is in the DOM and a card must be cheap to mount and to leave alone:
  - `LibraryCard` is `memo`'d with the item as its only prop. What does not depend on the item (the "details" card mode and the tag / artist privacy masks, i.e. the settings / tags / artists queries) is read once by `LibraryCardsProvider` and handed down through a context, so a card subscribes to no query itself (except in details mode, where its chip row, `LibraryCardChips`, reads the cached settings for the tier colours).
  - **Selection and reveal are external stores** (`SelectionContext.tsx`, `RevealAllContext.tsx`; `useSyncExternalStore`). The context value is the store object, which never changes, so the providers (`RevealAllProvider` sits in `AppLayout`, which used to re-render on every URL change and rebuilt its value each time) never re-render consumers. Cards use the narrow hooks: `useIsItemSelected(id)` / `useIsRevealed(id)` (re-render only when that item's flag flips), `useSelectionActive()` (flips only when the selection goes empty <-> non-empty) and the stable `useSelectionActions()` / `useRevealActions()`. `useSelection()` / `useRevealAll()` still return the whole state (rebuilt only when it changes) for the toolbar, the bulk dialogs and the other pages; semantics are unchanged (the Library selection persists across search, sort, pagination and folders and resets only through `clear()`, a successful bulk save or leaving the page). Rule: a long list's cell takes the narrow hook, never the whole-state one.
  - A card must not call `useLocation()` or `useNavigate()` (their context is rebuilt on every navigation, which re-renders every memoized card on each filter change); `useNavigateFromHere()` reads the current location only when the user navigates, and the list view's title cell uses it too.
  - Starting or clearing a selection re-renders **no card**: `LibraryCardGrid` (the grid element, handed to `ResponsiveGrid` as its `gridComponent`) carries `data-selecting` while anything is selected and the card's differences are CSS variants of it (`group-data-[selecting]/lib-grid:…`: pointer cursor, always-visible checkbox, the "⋮" menu and the play button `hidden`, i.e. display: none, which also removes them from the tab order; none is unmounted), while the card's click handler asks the store (`isSelectionActive()`) when it runs. Only a blurred item's thumbnail and title (their hover / click-to-reveal structure differs) subscribe to `useSelectionActive()`. Tailwind only emits classes it finds verbatim, so those variants are written out in full.
  - Cards carry `content-visibility: auto` (with `contain-intrinsic-size`), so the browser skips style, layout and paint for the ones scrolled out of view: restyling 3,000 cards for a selection cost ~1 s of rendering pipeline (not React) before it. A card also ignores a new object for an unchanged item (`sameItem`: primitive fields plus `tags`), and the list view keeps the previous row object of an unchanged item (`useStableItems`), so a refetch or a switch to another query re-renders only what changed.
  - Bulk Edit (`BulkEditLibraryItemsDialog`) builds one fully editable row per resolved file, so it refuses more than `MAX_BULK_EDIT_FILES` (100): over the limit no row or input is built, a message asks to narrow the selection and Save is disabled (showing only the first N would silently leave the rest uneditable). The other bulk dialogs only list a capped preview (`MAX_VISIBLE_FILES`), so they are not affected.
  - Above `VIRTUALIZE_THRESHOLD` (200) items the grid and the Folders view are windowed (see [`ResponsiveGrid`](#responsivegrid)), so the DOM stays bounded however large the library is; below it, and with pagination on at a page size under 200, they are the plain DOM and everything above applies as is. The measurements in the PR (3,000 and 10,000 items) are what the design is held to.
  - *Why windowing exists.* Pagination defaults to off, so the Library grid, Folders view and list rendered every item: about 2 s at 3,000 items and about 10 s at 10,000 (the list about 3.8 s and 12 s), with select/clear about 0.4 s, even after the render-cost work above. With pagination on, 10,000 items show in well under a second, so the cost only hit very large libraries kept on one page.
  - *Memory of the big Library views (measured, nothing planned).* Looked at because a 10.5k-item Folders view seemed to hold a lot: the list is one copy per item in the query cache (JS heap 14.9 MB at 10.5k items, about 0.57 KB per item), and windowing bounds the DOM, so nothing scales with the library except that one list. The plain-DOM band just under the threshold (170 to 199 cells, about 5 to 6k nodes, about +6 MB) is left as is on purpose. The list payload is about 800 B per item on the wire; trimming fields or paginating the endpoint was judged not worth the churn (the pages already window, and pagination is a user setting). A leak check over 5 open/close cycles was inconclusive (noise larger than any drift). What did waste memory is fixed: the first socket open re-downloaded and re-parsed the list, and every visited folder or search stayed cached for 5 minutes (see "The first socket open of a page…" and "Big list queries are not held…" in the data-layer section). Not touched: the downloads, history and logs lists are unbounded too, but small per row.
- *Cells.* The cells that depend on page state (the item's own reveal flag through `useIsRevealed`, the current URL for the title link's `from` state read when the link is followed) are small components, so `COLUMNS` is a
  module constant and a reveal or a filter change re-renders only the cells whose state changed. The old "selection active" coupling is gone: the title link, the thumbnail reveal, the tags popover and the actions menu stay live with a selection and
  never select the row (links and buttons are skipped by the table's interactive-target guard; a blurred thumbnail's wrapper carries `data-no-row-select`).
  `getRowLabel` hashes the title of a blurred, unrevealed item.
- *One toolbar.* `useLibraryToolbar()` (`useLibraryToolbar.ts`) holds all state of the Library toolbar (bulk dialogs, the Filters & Sort draft, the display
  settings draft, the URL filters and the `update` helper). `LibraryToolbarActions` (Add item, Bulk operations + dialogs, Clear, "N selected"),
  `LibraryFiltersButton` (button + dialog) and `LibrarySettingsPopover` (the cog) render from it. The classic `LibraryToolbar` (grid, folders; a fixed row, not sticky)
  composes them with its own search input; the list view calls the hook once and passes them to DataTable's `toolbar`, `filters` and `layoutActions`
  slots and the shared `update("q", …)` to `search` (controlled; the page-state reset keeps it at one request per query). `LibraryPage` mounts either
  the classic toolbar row + the grid / Folders view or the list view, never both. The "Select files or collections to bulk edit" hint is gone from all views.
- *Saved layout without `hidden`.* A stored `library` layout with no `hidden` key (one written by "Save as default") gets the default hidden columns:
  `useTableLayout`'s `hiddenWhenUnset` option, set by the provider, and DataTable's `defaultHiddenWhenUnset` prop for the table's own copy of the
  hook (Restore, dirty). An explicit `hidden`, even `[]`, wins; other tables are unchanged and `saveSortAsDefault` still edits the raw layout's `sort` only.
- *Footer.* The table's own, through the `pagination` prop (with pagination off a count-only config: `hidePages: true`, so "N items" and the selected count show without page buttons), and
  `selectedCount={approxCount}`, so the footer shows the toolbar's number. `LibraryPagination` is now used by the grid and the folder view only.

`DataTable` uses it when a table passes a `tableId` and has a `hideable`, a sortable or a resizable column; without a `tableId` hiding and
sorting still work but nothing can be saved. Passing both `layout` and `onLayoutChange` makes the page own the working layout (the
future Library list); the Layout popover then acts on that layout. `hidden`, `sort` and `widths` are all edited by the table (controlled mode carries all three).
Dialog tables do not opt in. While the layouts query has not answered, a table with a `tableId` shows its loading state (and the
footer placeholder) instead of rendering the defaults and re-arranging a moment later; if the fetch fails the defaults apply.

Failed attempts are stored (time, IP, step; pruned after 30 days) in `login_failures` and exposed to
the owner after login as the dismissible "N failed login attempts since your last login" notice.

### Admin commands

`cmd/server` handles `--reset-password` (prompts twice without echo, or `--password-stdin`; never a
password argument) and `--disable-2fa` before the server starts. They open the database from the
normal config, apply pending migrations, act, exit non-zero on error, and delete **all** sessions. A new password must be 8 characters to 72 bytes (bcrypt's limit); a longer one is an error, never truncated.

## Migration runner

`db.Migrate` (`internal/db`) applies `database/migrations` through golang-migrate's sqlite driver with
`NoTxWrap: true`. That is required: golang-migrate would otherwise wrap each file in a transaction, and
SQLite's `PRAGMA foreign_keys` is a no-op inside one. A table rebuild (create `X_new`, copy, `DROP TABLE X`,
rename) must run with foreign keys off, or the implicit `DELETE` of `DROP TABLE` fires `ON DELETE
CASCADE` / `SET NULL` on every table that references X. Every caller goes through `db.Migrate`: the server,
the admin commands (`--reset-password`, `--disable-2fa`) and the test helpers. (`scripts/migrate.sh` uses the
golang-migrate CLI instead and does not know the rebuild marker.)

Plain files are therefore not atomic, so a rebuild that dies partway used to leave a half-rebuilt schema and a
dirty version row. A file whose first non-empty line is `-- packrat:rebuild` is a **rebuild migration** and is
run by a `database.Driver` wrapper (`rebuild.go`) on one pinned connection:

1. `PRAGMA foreign_keys = OFF` (outside any transaction), then `BEGIN`;
2. the file's statements;
3. `PRAGMA foreign_key_check`, read in Go: any row rolls back and fails the migration, naming the table(s);
4. `COMMIT`; then `PRAGMA foreign_keys = ON` on every path, including failures, and `ROLLBACK` on any error
   after `BEGIN`, so the connection never stays with foreign keys off or an open transaction.

A marked file may not contain `BEGIN`/`COMMIT`/`ROLLBACK`/`SAVEPOINT` or `PRAGMA foreign_keys` (trigger bodies
may use `BEGIN … END`); it is rejected before anything runs. It must recreate the dropped table's indexes and
triggers itself. Works for `.up.sql` and `.down.sql`. The rules are in `database/migrations/README.md`;
migrations 000004, 000005 and 000044 predate the marker and were not changed.

**Dirty flag.** golang-migrate marks the target version dirty before running a file. For a marked file the
wrapper remembers the version before that, and when the file fails (everything rolled back) resets the row to it
with `dirty = false` and returns the original error, so a retry on the next boot just works. If the process is
killed instead, the next `Migrate` finds the row dirty at version N; when migration N's up file is marked it was
transactional, so the schema is at N-1 and the flag is reset (logged) and N is applied again. `Migrate` only
runs migrations upward, so a dirty row is read as an interrupted up migration. A dirty row at any unmarked
version is never repaired: the server refuses to start with a `DirtyError` ("database is dirty at migration
version N: an earlier migration did not finish… restore the database from a backup", pointing at the `data/db`
and `data/backups` folders).

Not covered: a database that already has foreign-key violations makes a rebuild fail the check (the error
names the table); and an interrupted *down* migration is not auto-cleared.

### Pre-migration safety copy

`db.MigrateWithSnapshot` (`internal/db/snapshot.go`) wraps `Migrate` for `cmd/server/main.go` and the
admin CLI mode (`admin.go`); `Migrate` itself is unchanged, so tests and helpers still call it directly.
It returns a `MigrationResult` (see System log) so the caller can record what happened.
It reads `schema_migrations` and the highest `.up.sql` in the migrations directory. A database with no
migration applied (new install), a dirty one (`Migrate` reports it) or nothing pending just runs `Migrate`.
With migrations pending it writes the copy first, then migrates, then prunes.

- **Method:** `VACUUM INTO` on the open connection. A plain file copy of `packrat.db` can miss data that
  only lives in `-wal`; `VACUUM INTO` is a consistent snapshot of everything committed and works with the
  pooled connections (one autocommit statement, so it needs no pinning and does not block readers).
  It writes a `.packrat-pre-migration-*.tmp` file in the target folder, fsyncs, then
  renames it into place, so a crash never leaves a half-written file under a final name (stale temp files
  are removed on the next copy and removed on any failure).
- **Where and what:** `<BACKUPS_ROOT>/pre-migration/` (0700), files 0600, named
  `packrat-pre-migration-v<from>-to-v<to>.db`. The same name is replaced atomically, so a failing migration
  retried on every boot keeps one file per upgrade instead of pushing good older copies out. Free space of
  about the database size is checked first (best effort, via gopsutil); otherwise `VACUUM INTO`'s own error
  is used.
- **Retention:** the newest `PreMigrationKeep` (5) files by modification time, by count only (no timer),
  and only names matching `packrat-pre-migration-v<n>-to-v<n>.db` that are regular files. Pruning runs only
  after `Migrate` succeeds; a failed migration keeps the new copy and all older ones.
- **Independent of the Backup tab:** Backup history is driven by `backup_history` rows (list, retention,
  download, restore all resolve the recorded file name under `BACKUPS_ROOT`); nothing scans that directory,
  so the subfolder is never listed, pruned or restored by it (`TestRunBackup_IgnoresPreMigrationFolder`). The
  stray-file and import scans walk `MEDIA_ROOT`/`IMAGES_ROOT`, not `BACKUPS_ROOT`.
- **Failure:** if the copy cannot be made, `Migrate` is not run: a `*db.SnapshotError` is returned (main.go
  logs it and exits before serving; the admin command prints it and exits non-zero) saying no migration was
  applied and the database is unchanged, the likely causes and the escape hatch. The old image can still run.
  `SKIP_PRE_MIGRATION_BACKUP=true` skips the copy with a logged warning (default off).
- **Not in the copy:** `packrat-secret.key` sits next to the live database and a migration never changes it,
  so restoring a copy keeps the existing key in place. Rollback steps are in [`operations.md`](operations.md#rolling-back-an-update).

## Collection root paths stay under `MEDIA_ROOT`

The original spec's Collections examples show absolute paths (`/media/music`), Sonarr-root-folder
style. Since only one Docker volume is mounted, letting the Collections API accept arbitrary
absolute filesystem paths would be a straightforward arbitrary-file-write primitive. A
collection's `rootPath` is instead validated exactly like a download's `folder` field, via
`pathsafe.ResolveUnderRoot(MediaRoot, rootPath)`: it's a named folder preset *under* `MEDIA_ROOT`,
not an arbitrary path. When a download specifies both a collection and a `folder`, the folder
resolves as a subfolder within that collection's root (nested `ResolveUnderRoot` calls). The same
function backs collection creation, download folder resolution, move, and import.

## Concurrency limit is runtime-editable

`DownloadManager.SetWorkerCount` resizes the worker pool live — each worker has its own `stop`
channel that only gates whether it picks up its *next* job, while every in-flight download derives
its context from a single stable `rootCtx` set once in `Start`. Shrinking the pool (e.g. via
`PATCH /api/settings`) never cancels a download that's already running; it just stops that many
workers from claiming new jobs. The setting is persisted via `SettingsRepo` and re-read at startup,
so a saved value survives a restart instead of reverting to the `MAX_CONCURRENT_DOWNLOADS` env var.
`models.MaxConcurrentDownloadsLimit` (16) bounds it (one of the shared settings rules below): PATCH answers 400 above
it, a settings import / restore clamps (a restore must not fail halfway), and `SetWorkerCount` clamps as a last guard
(a saved or env value from before the limit).

A separate `downloadTimeoutMinutes` setting (0 = no limit) derives each download's context from
`rootCtx` with a deadline; a run that exceeds it is killed and classified as a timeout-flavored
failure rather than a generic error.

## Settings validation rules are shared

`models/settings_rules.go` holds the rules that apply to a setting's *value* as plain data plus pure functions:
upper limits for the numbers where a huge value does real harm (`SettingMaxValues`, limits next to
`MaxConcurrentDownloadsLimit` in `models/limits.go`), two-sided ranges (`SettingRanges`: the thumbnail frame range
percentages, 0-100, clamped on restore before the pair is judged), the fixed value lists (`SettingEnums`), the low/high pairs
(`SettingPairs`, with the defaults the getters fall back to) and the known Dashboard widget IDs. **Both**
`PATCH /api/settings` (`UpdateSettings`) and the settings import / full restore (`backup.ApplySettingsBundle`) must use
them, so the two paths cannot drift: a new capped, enumerated or paired setting is added there once, never as a
separate check in a handler. The handler answers `400` for a violation; the restore, which must never fail halfway,
clamps a number over its limit, skips an unknown fixed-list value or an inverted pair (the stored value stays) and drops
unknown widget names, returning the adjustments (`SettingsApplyResult`) so the handlers log them (console, plus one
warning in the `restore` System log category) and push the *stored* worker/transcode limits to the running server. Only keys where a large value overflows a `time.Duration`/date, sizes a pool or loop or is
sent to an external service are capped; a bound that only compares against a row count (retention counts, page size,
min dimension, max per sweep) is deliberately left alone. The request DTO no longer carries `oneof=` tags for the
enumerated settings (the shared list gives the clear message); the numeric `min=`/`oneof=` tags that remain are
stricter than the shared limits and stay.

## Download queue: unbounded FIFO over persisted rows

The `downloads` rows are the source of truth; what waits for a worker is only their *order*, kept by
`queue.jobQueue` (`queue/jobqueue.go`), an unbounded in-memory FIFO of download ids owned by the
`DownloadManager`. It replaced a `chan int64` with 100 slots: once 100 ids were waiting, `Enqueue`
blocked until a worker finished a whole download (hours, potentially) and ignored its context, so a
200-item bulk request created about 100 rows and then hung until the 2-minute request bound or the
client gave up, leaving the caller unable to tell what had been queued; at shutdown an in-flight
`Enqueue` blocked for ever.

- **`Push(id)` never blocks** — a mutex-guarded append (the lock covers slice bookkeeping only, never a DB
  call or I/O, so it respects the lock-order rule). `Enqueue` therefore returns as soon as the row
  exists, whatever the queue length, and does not depend on `rootCtx`, so enqueueing before `Start` (tests,
  the API fixtures) works.
- **FIFO and wakeups.** A worker calls `Pop(rootCtx, stop)`. If the queue is empty it registers a private
  one-slot channel in a waiter list *under the same lock that saw "empty"*, then sleeps on it, its `stop`
  channel (pool shrinking) and `rootCtx`. `Push` appends and hands one token to the oldest waiter. Because
  "saw empty" and "registered" are one critical section a push cannot fall between them (no lost wakeup),
  and one push wakes one worker, so with N sleeping workers and M pushes exactly min(N, M) wake. A worker
  that is woken but loses the item to a worker that was not sleeping just re-registers; a worker that leaves
  (stop or shutdown) after being handed a token passes it on, so an id never sits unserved next to a sleeping
  worker. Shrinking the pool keeps queued ids queued for the remaining workers.
- **`Len()` is the Queued number** of the `queue_update` broadcast (it replaced a separate atomic
  counter), so "Queued" is always exactly what is waiting.
- **`Cancel` of a still-queued download** marks the row cancelled *and* removes the id from the FIFO
  (`Remove`), so the count drops at once and no worker ever pops it. `runOne` still skips a row that is
  already cancelled when it dequeues it — the safety net for a worker that popped the id just before.
- **Cancel vs. a worker starting the same download (S4-7).** Cancelling a queued download races with a
  worker dequeuing it, and the old `runOne` made the start unconditional (`UpdateStatus(...,
  fetching_metadata)`), so a cancel landing between the worker's "is it cancelled?" check and that write
  was overwritten and the download ran anyway ("cancelled", then a completed download). Two rules close it:
  1. `runOne` registers its cancel func in `m.cancels` **first**, and only then makes the start
     conditional: `DownloadsRepo.MarkFetchingMetadataIfQueued` (`... WHERE id = ? AND status = 'queued'`).
     Zero rows changed means the download was cancelled (or deleted) after the worker loaded it, so the run
     is skipped — cancel func and counters released like the early-return path, no subprocess, no history.
  2. `Cancel`'s not-running branch uses `DownloadsRepo.MarkCancelledIfPending` (`... AND status IN
     ('queued','fetching_metadata')`) and reports "not cancellable" when it changed nothing (the download
     already started or finished). The worker's own `MarkCancelled` stays unconditional on purpose: it
     records a cancelled run from `downloading`/`processing`.

  The order is what makes it airtight. *Cancel before the cancel func is registered:* Cancel finds nothing
  running, its `MarkCancelledIfPending` lands while the row is still `queued`, and the worker's
  conditional start changes 0 rows. *Cancel after it is registered:* Cancel takes the running branch and
  cancels the run context; the worker's start (on that context) fails, and it records the cancel without
  starting yt-dlp. Redownloads and history retries are `queued` rows like any other, so they take the same
  path. Tests drive both interleavings deterministically through two unexported hooks on the manager
  (`hookAfterLoad`, `hookAfterRegister`, nil in production).
- **Shutdown.** Workers return when `rootCtx` is done. Ids still in the FIFO are simply `queued` rows and
  are marked `interrupted` at the next startup (see [Crash recovery](#crash-recovery)); nothing tries to
  run or persist them. While `rootCtx` is done, `Enqueue` returns `queue.ErrShuttingDown` *before*
  creating a row (a row no worker will ever run would just be interrupted at the next start). The API
  maps it to `503` (`enqueueErrorStatus`, the bulk endpoints report it as that item's `503`), and the
  subscription checker treats it like a cancelled context: the entry's claim is released and the check
  stops, so the upload is picked up again after the restart instead of being left "seen" with no download.
- **Queued rows are still not durable.** On restart `MarkInterruptedIfActive` marks every active status,
  `queued` included, as `interrupted`, and the FIFO starts empty. Making the queue survive a restart is a
  deliberate non-goal here.

## "Only this video" needs a video: the `--no-playlist` probe

`BuildArgs` always passes `--no-playlist`, which makes `watch?v=X&list=Y` download just X. A pure
`playlist?list=Y` link has no video to fall back to, so yt-dlp would download every entry inside one job
and only the last path would become a library item. Rather than special-casing sites by URL shape,
`YtDlpService.FetchSingleVideoMetadata` runs the usual flat metadata fetch **with** `--no-playlist`: if the
result is still a playlist, there is no single video. It runs only when needed — the preview makes it when the
first fetch came back as a playlist (`singleVideoAvailable`), and `POST /downloads/playlist` makes it for mode
`current` alone. Both fail open: an error or timeout in the probe never blocks a download or a preview.

## Frontend data layer: query keys, socket refresh, polling

TanStack Query holds all server state. `invalidateQueries` matches by key **prefix** and `staleTime`
does not protect a query from it, so where a query sits in the key tree decides what refetches it.

- **Previews live under their own roots.** `POST /downloads/preview` and
  `GET /library/:id/metadata-preview` run yt-dlp, so their keys are `["download-preview", url]` and
  `["library-metadata-preview", id]` (builders exported next to the hooks), not under `["downloads"]`
  or `["library"]`, which every socket event invalidates. A preview refetches only when its URL/id
  changes or the dialog reopens. Other queries under those prefixes are plain DB reads (list, facets,
  one item, NFO file read, queue, history).
- **Socket-driven refresh is coalesced** (`lib/queryInvalidation.ts`, used by `useDownloadsSocket`):
  `completed`/`failed`/`library_changed`/`queue_update`/`subscription_new_items`/`frame_match_progress`
  and the refetch on (re)connect go through one scheduler per `QueryClient`. A burst inside a 1.5 s
  trailing window becomes one `invalidateQueries` per key group, so the last event always lands and a
  terminal event still shows within the window. Invalidations use `refetchType: "active"`: only
  queries on screen refetch, the rest are marked stale and refetch when next used. While the tab is
  hidden nothing refetches; the pending keys are flushed once when it becomes visible. Direct cache
  patches (`progress`, AI-enhancement progress) and notifications are not delayed.
- **The first socket open of a page does not re-download what was just fetched.** The socket starts
  on mount, in the same tick as the Library/collections queries, so refetching them on its `open`
  downloaded the same body twice (about 7 MB for 10,000 items, 16 MB for 20,000, plus the parse). The
  first `open` per `QueryClient` therefore schedules the library/collections refresh with
  `schedule(keys, { staleBefore })` (`invalidateLibraryContent(qc, { coalesce: true,
  skipFresherThanMs })`): only queries whose data is older than `FIRST_OPEN_SKIP_FRESHER_THAN_MS`
  (10 s, measured at the open, evaluated when the coalescing window flushes), missing or failed are
  refetched; one fetching right now is left alone (invalidating it would cancel and restart it). The
  cutoff is 10 s so a slow handshake through a proxy still counts as "just fetched" while the events a
  page could have missed before its socket was up stay bounded. **Every later open refetches
  everything, whatever its age** (reconnect, server restart, sleep/wake): the first-open flag is a
  module-level `WeakSet` of clients, not effect state, so StrictMode's double mount (the retired socket
  never opens for real) cannot make a later open count as the first, and a wake sets it too. An
  unconditional request for a key in the same window wins over a conditional one. Downloads and the
  progress-map reset are small and stay unconditional.
- **Big list queries are not held after you leave them.** `useLibraryQuery` (every folder, search and
  grid page is its own entry, thousands of items each, about 0.6 KB of heap per item) uses
  `gcTime: LIBRARY_LIST_GC_TIME_MS` (60 s) instead of the 5-minute default: going to an item and back,
  or between two folders, still hits the cache (and `useLibraryItem`'s placeholder still finds the
  item in a cached list), but a 10,000-item list is collected a minute after its last observer left.
  Other queries keep the default; the collections tree is small.
- **Library content changes refresh collections too.** `invalidateLibraryContent` invalidates
  `["library"]` and `["collections"]` together (folder tile counts and Browse rows derive from them).
  The socket events use the coalesced path; the user's own mutations (delete, move, edit, ghost
  create, scan, bulk delete) use the same helper with an immediate flush.
- **Cancelled fetches abort on the wire.** `request()` passes `init.signal` to `fetch`; the library,
  facets, item, collections, downloads and stats fetchers take TanStack's `signal`. An `AbortError`
  is rethrown without `reportNetworkFailure`.
- **Polling only while the socket is down.** The 10 s `["downloads"]` safety-net poll runs only
  while `lib/socketState` says the socket is not open (it resumes the moment it drops; the
  reconnect itself refetches). Library cards' progress strips read a socket-fed map
  (`["download-progress"]`, written by the `progress` event, cleared on `completed`/`failed`/
  reconnect) instead of `GET /api/downloads`, which returns every download ever made and is
  deliberately unbounded. A card shows its strip after the first progress event (about a second).
- **Live cache patches are not server truth.** The socket writes some lists directly with
  `setQueryData` (`progress` into `["downloads"]`, `enhance_progress` into the eligible-items list).
  In TanStack Query v5 every such write counts as a successful fetch: it resets the cache's age
  (`dataUpdatedAt`) and clears `isInvalidated`, even when the updater changes no row, and a patch only
  maps existing rows, never adds one. So a page whose cached list is patched while it is closed cannot
  trust "fresh" when it comes back: a Library redownload's or a `queue_update`'s invalidation was
  wiped by the next tick, and the new row stayed missing until the next queue event. Views whose
  cache the socket patches therefore always ask the server when they show up:
  `useDownloads` (Downloads page) has `refetchOnMount: "always"`; `useThumbnailEnhancementEligible`
  (the eligible-items dialog, mounted with the query disabled until it opens, where only `staleTime`
  is checked) has `staleTime: 0`. Pure socket channels with no server copy (`["download-progress"]`,
  the AI Enhancement page's active-item entry) are left as they are.
- **Downloads queued from elsewhere refresh the cached list in the background.** The mount refetch alone
  still painted the cached list first and added a new row only when it returned (about 0.1 to 0.5 s; the
  Library redownload, from-URL and bulk endpoints answer only an id or counts, so there is nothing to
  insert, and no placeholder row is invented). So the mutations that queue downloads away from the
  Downloads page (`useRedownloadLibraryItem`, `useRedownloadLibraryItemFromUrl`,
  `useBulkRedownloadLibraryItems`, a subscription's Queue download, a History retry) call
  `refreshDownloadsInBackground` (`hooks/useDownloads.ts`) after their invalidation:
  `refetchQueries({ queryKey: ["downloads"], exact: true, type: "all" }, { cancelRefetch: false })`.
  `invalidateQueries` only refetches *active* queries; `type: "all"` also takes the cached, unobserved
  list, while a list never loaded has no entry (or counts as disabled) and costs no request. It is not
  awaited and its failure is swallowed, so it never touches the mutation's result or toasts. With
  `cancelRefetch: false` a fetch already running is reused, and the page's mount fetch (no
  `cancelRefetch`) likewise reuses this one while it is in flight, so opening the page right away makes
  one request, not two; `refetchOnMount: "always"` still asks the server otherwise. Socket events
  (`queue_update`) still refresh only an active list through the coalescing scheduler: refetching an
  unobserved list on every queue event would be too chatty. A second GET seen about a second after
  opening the page is that scheduler's coalesced `queue_update` refresh (the queued row turning into a
  running one), a request of its own, not a duplicate of the mount fetch.
  Where a forced refetch on mount is too expensive (the Library lists are 8 to 16 MB for a big
  library), a patch is written with `patchCachedQueriesQuietly` (`lib/quietCachePatch.ts`) instead:
  per matched query it skips one without data, writes with `{ updatedAt: <old dataUpdatedAt> }` so the
  entry keeps its age, and re-marks an entry that was invalidated (`invalidateQueries({ exact: true,
  refetchType: "none" })`, which never fetches). A fetch in flight is not cancelled. Today the
  playback-position autosave (`useUpdateLibraryProgress`, the item entry and every
  `["library", "query", …]` list) uses it, so a `library_changed` that arrives while a video plays
  still makes the Library refetch when the user goes back to it.
- **A socket is not trusted across a long absence.** The browser cannot see the server's ping frames
  and the client sends nothing, so a socket that dies without a close event (laptop sleep, a locked
  phone, a flaky Tailscale/mobile link, a NAT dropping an idle connection) still looks open, its events
  never arrive and, with the poll off, the pages go stale until the browser notices minutes later.
  The poll therefore cannot be assumed unnecessary. When the tab becomes visible after being hidden
  for `WAKE_AFTER_HIDDEN_MS` (30 s, `hooks/useDownloadsSocket.ts`), or the browser fires `online`,
  the hook refetches downloads, library and collections through the same coalescing scheduler and
  replaces the socket at once (no backoff). The old socket is marked retired, so its `close` neither
  calls `reportNetworkFailure` nor schedules a second reconnect, and `setSocketOpen` is false until
  the new one opens (the poll covers that gap); the `open` handler's refetch and progress reset then
  apply as for any reconnect. One action per wake (5 s cooldown), nothing while hidden (`online`
  while hidden waits for the tab to return). Only standard `document`/`window` events are used, so
  the desktop and Android WebViews behave the same.
- **Browse fallback rows are capped.** Each top-level collection without a browse-as-show
  collection loads its own query: newest first, `page=1&pageSize=100` (the search-results size,
  above the 24-tile Recently Added row), so a large collection no longer loads its whole subtree.

### Form dialogs, browser storage and socket handlers

- **A form dialog re-seeds on open or target change only.** `useSeedOnOpen(open, targetId, seed)`
  (`hooks/useSeedOnOpen.ts`) runs `seed` when the dialog goes closed → open and when the id of what is
  being edited changes, never because a refetch handed the same row a new object (a socket event
  shifting the library list or changing a subscription's `unseenEntryCount` would otherwise wipe what
  the user typed). The actions host keeps passing the live row; the dialog just must not depend on its
  identity in an effect. Used by the library item (edit, move), subscription, collection, tag and artist
  dialogs. Bulk Edit / Edit Sequence already build their rows once per open (a ref guard).
- **Browser storage never throws.** Chromium throws `SecurityError` on `window.localStorage` when site
  data is blocked and `QuotaExceededError` on `setItem` when it is full, so every read/write goes
  through `lib/safeStorage.ts` (`readStorage`/`writeStorage`/`removeStorage`, in-memory fallback for a
  value whose write failed) or a local try/catch that does the same (`serverProfiles`, `useBrowsePrefs`,
  `usePersistedWidth`/`Volume`, `useVersionMismatchNotice`, `chunkReload`). Never touch `localStorage`
  unguarded, least of all at module load (`useAccentColor`) or inside a socket handler (`notify`).
- **A throwing socket handler is logged, never swallowed.** `lib/ws.ts` puts only `JSON.parse` in the
  malformed-frame try/catch (ignored quietly); `onMessage` runs outside it and its errors go to
  `console.error` with the event type only (never the payload), so one bad handler neither vanishes nor
  stops later events. In `useDownloadsSocket` the cache invalidation of a case comes before its
  notification, so a throwing notification cannot stop it.

## System log event details: a generic list, no per-key table

`components/logs/EventDetailsList.tsx` renders a system event's `details` (any JSON object) as a `DetailList` (see below) by value type, and
`lib/humanizeKey.ts` turns a key into its label (camelCase, snake_case, kebab-case, acronyms). Nothing is keyed by event or
field name, so a new event or a new field in `details` shows up readable with no frontend change; the cost is that values
appear as the JSON has them (milliseconds stay milliseconds). Rows are `DetailList` rows, like the Collections panel: a short single-line value (`INLINE_VALUE_MAX_CHARS`) shares its label's line, long text and nested values stack below it (nested objects are `<DetailList nested>`). Anything deeper than four levels falls back to compact JSON.
The list lives in `SystemEventPanel`, shown in the shared `CollapsiblePanel` on the System view (no new fetch: it reads the
selected row from the loaded page). Below `md` the panel starts collapsed (`usePanelOpen`, shared with Artists and Collections) and, when open, is the `CollapsiblePanel` overlay.

## DetailList: the shared label/value list

`components/ui/detail-list.tsx` (`DetailList`, `DetailListItem`) is the one way to draw a label/value list; don't hand-roll a
`<dl>`. `DetailList` renders the `<dl>`; each `DetailListItem` is a `<div>` row holding a `<dt>` label and a `<dd>` value.
Variants: `divided` (default) has an inset 1px divider between rows (drawn with `after:` rather than a border so a hovered row's
rounded corners don't bend it) and a faint `hover:bg-muted/50` tint, the same tint the table rows use. Its rows reach 0.5rem
past the text (`-mx-2 px-2`), so the container needs 0.5rem of room on each side (the Collections and event panels add
`pr-2`; the panel already has `pl-4`). `plain` has no dividers or hover and is tighter (compact spots). `nested` is a sub-list
inside a row: left border, indent, no tint. Rows are decorative: no cursor, and the tint carries no information (no touch
equivalent needed). Row layout: `inline` (label left, value right, wraps, or `truncate`), `stacked` (value below, left-aligned,
`whitespace-pre-wrap`) or `auto`: inline for a string of at most `INLINE_VALUE_MAX_CHARS` (40, exported from the file, the one
source of truth) without a newline, a number, a boolean or an element (a Badge); stacked otherwise. `mono` gives the value
`font-mono text-xs`; an empty value (undefined, null, `""`) shows the `empty` placeholder (default "—").
Used by `CollectionInfoPanel` and `EventDetailsList`. Still hand-rolled, to migrate when touched: the node details in
`CollectionTree` and the version block in `BrowseSettingsDialog` (a fit for `variant="plain"`).

## Data flow (single download, end to end)

URL schemes are enforced in one place, `DownloadManager.Enqueue` (`queue.ErrInvalidURL`, mapped to
`400`), and URLs are always passed to yt-dlp after `--`.

1. `POST /downloads` validates the request, resolves the destination folder against `MEDIA_ROOT`
   via `pathsafe.ResolveUnderRoot`, inserts a `queued` row, and pushes the ID onto the queue
   manager's in-memory FIFO (see [Download queue](#download-queue-unbounded-fifo-over-persisted-rows));
   the push never waits for a free worker.
2. A worker goroutine (one of `maxConcurrentDownloads`) picks up the job, fetches metadata via
   `yt-dlp --dump-json`, then runs the actual download with `--progress-template` emitting
   structured progress lines.
3. Progress is kept in an in-memory `ProgressStore` and flushed to SQLite only on status change —
   the DB is never written to on every progress tick.
4. `progress`/`completed`/`failed`/`queue_update` events are broadcast over WebSocket, throttled to
   roughly once per second per download.
5. On success, a `library` row is created (with any `tags`/override fields from the request
   applied), an `.nfo` sidecar is written if enabled, a Jellyfin refresh is triggered if configured,
   and the frontend's Library page picks the new row up via the WS `completed` event triggering a
   (coalesced) refetch — see [Frontend data layer](#frontend-data-layer-query-keys-socket-refresh-polling).
6. A `history` row is written for every terminal outcome (completed/failed/cancelled/interrupted),
   independent of the live queue — deleting a download's queue row never removes its history entry.

Playlist (`POST /downloads/playlist`) and batch (`POST /downloads/batch`) submissions both funnel
through the same per-item enqueue path (`enqueueDownload`), just with the entry list resolved
server-side (playlist) or supplied as an array (batch) instead of one URL at a time.

### Quality tiers: the yt-dlp format selector (`downloader/format.go`)

`best` and `worst` are `bestvideo*+bestaudio/best` and `worstvideo*+worstaudio/worst`. A capped tier
(`2160p` … `360p`, height N) is

```
bestvideo[height<=N]+bestaudio/best[height<=N]/bestvideo[height<=?N]+bestaudio/best[height<=?N]
```

read left to right: separate streams of known height within the cap, then a progressive format of known
height within the cap, then the same two with yt-dlp's "or unknown" operator `<=?`, which also accepts a
format whose height is unknown. That last step is what makes a capped tier work on a bare direct-file URL
(the generic extractor reports no height, so `[height<=N]` alone excluded its only format and the download
failed with "Requested format is not available", leaving a ghost). Because it comes last, a format of
unknown height is only taken when nothing of known height fits, and a source whose formats are all known and
all taller than the cap still fails (no silent `/best` fallback: that one was rejected because it downloads
above the cap). Two alternatives were checked with yt-dlp 2026.11.23 against crafted info files and rejected:
adding `/best` (breaks the cap) and only appending `best[height<=?N]` (fails a video-only stream of unknown
height that needs merging). `TestFormatSelectorsWithRealYtDlp` keeps that matrix (it runs the real yt-dlp
when one is installed or `YTDLP_BIN` points at one, and skips otherwise).

## `downloadType=image`: a direct-URL download with no `yt-dlp` involved

`yt-dlp`'s extractors are built for video-hosting pages, not a bare link straight to an image file —
rather than stretch it to fit, `imagefetch.Fetch` does a plain HTTP GET (Content-Type validated
against an allowlist, written atomically via temp-file-then-rename). `queue.DownloadManager.runOne`
forks on `d.DownloadType == "image"` at exactly two points: the metadata-fetch step (skipped
entirely — `titleFromURL` derives a fallback title from the URL itself) and the actual
fetch/download step (`runImageDownload` instead of `ytdlp.Run`). Everything after that — duplicate
detection, thumbnail-tier generation (the image doubles as its own thumbnail), redownload, the
queue's progress model — is unmodified, since both paths converge back onto the same
`downloader.RunResult` shape.

Because the image doubles as its own thumbnail (`library.thumbnail` = the media file), handlers must never
treat that path as a disposable sidecar: for `mediaType=image` items the thumbnail delete / redownload /
quick-grab / frame-match endpoints answer `400`, setting a thumbnail (`POST .../thumbnail`, gallery apply,
frame-match accept) only regenerates the `ImagesRoot` small/medium tiers (`setImageItemThumbnailTiers`),
and `pathIsMedia` guards every sidecar write/delete. Deleting such an item's file clears `thumbnail` too.
AI enhancement must never write it either: `ListThumbnailEnhancementCandidates`, `checkEligible`,
`SharpenItems`, `UpscaleItems` and the bulk handlers exclude image items (`LibraryItem.IsImageItem`: the stored media type, or
the file extension for a legacy row with none), and `enhanceOne` refuses an image item or a sidecar path equal to
the media path (`ErrThumbnailIsMedia`, before any backup or write, no history row). The guard covers upscale and
sharpen only; revert and `writeThumbnailFile` stay unguarded so an old enhancement of an image item can be undone.

**AI Enhancement operations** (`thumbnailenhance`). "AI Enhancement" is the group; `enhanceOne` runs one of two
modes through the same Extras call (`Client.Upscale`), and each history row records its `mode`:

| Mode | Factor requested | Model | Reached by |
|---|---|---|---|
| `upscale` | `config.effectiveFactor` (the factor, or target size ÷ longest side, at least 1.0) | the Upscale model (`thumbnail_enhancement_upscaler`) | the hourly sweep, "Upscale Now", `EnhanceItems` (eligible-items dialog) and `MaybeAutoEnhanceOnDownload`, all **gated** by `checkEligible` (longest side under the minimum dimension; the automatic ones also by the failure cooldown) and by `enhanceOne`'s re-probe guard; and `UpscaleItems` (Library), which skips both the gate and the guard and ignores the cooldown |
| `sharpen` | 1.0 (the result is resized back to the input's size) | the Sharpen model (`thumbnail_enhancement_sharpen_upscaler`), else the Upscale model when it is `""` (`config.modelFor`) | `SharpenItems` (Library), manual only, no size gate |

`UpscaleItems` is the manual twin of the sweep: same scaling, no eligibility. Because "multiply by a factor"
compounds and "scale to a target size" with a thumbnail already at the target would request factor 1.0 (a pointless
run recorded as an upscale), `UpscaleItems` skips such items in resolution mode (`config.atOrAboveTarget`) and
returns the count. The bulk-upscale handler calls `PartitionUpscalable` first, synchronously (it probes the
thumbnails), so its response can carry `skippedAtTarget`; the field is additive and only that endpoint sets it
(`queueEnhanceBatch` takes an optional `narrow` step for it). The re-probe guard is skipped through
`enhanceItem(…, skipUpscaleGuard)`; `enhanceOne` keeps its signature and always guards.

**Proxy routing.** yt-dlp reads the `ytdlp_proxy` setting via its own `--proxy` flag, but a plain
`http.Client` fetch doesn't get that for free — `imagefetch.Fetch`/`imagefetch.Open` both take a
`proxyURL` parameter and build an `http.Transport{Proxy: http.ProxyURL(...)}` from it, reusing the
exact setting value/scheme convention (`socks5://`/`http://`/`https://`) yt-dlp already uses. This
matters beyond just the real download: the New Download dialog's live preview `<img>` — for an
image-type URL *and* for a regular video/audio URL's yt-dlp-reported thumbnail — used to be a raw
client-side `<img src>` pointing straight at the external URL, which has no way to honor a
backend-configured proxy at all. `GET /api/downloads/preview-image` (`imagefetch.Open`, streaming
instead of writing to disk) fixes both at once: the frontend's `previewImageUrl()` helper rewrites
every preview `<img src>` to go through this endpoint rather than the raw external URL, so a preview
never leaks outside whatever network path the real download would use. `GET /api/proxy/status`
(a short-timeout `HEAD` through the configured transport) backs the sidebar's live reachability dot,
independent of any actual download or preview happening.

**Untrusted URLs and size limits (`imagefetch.Policy`).** Every `Fetch`/`Open` takes a `Policy`:

- *Where private addresses are blocked.* Only for URLs a remote party chose: the thumbnail URL from
  yt-dlp's metadata for a download's ghost item (`queue.fetchRemoteThumbnail`, `ThumbnailPolicy`) and
  the New Download dialog's preview of that same yt-dlp-reported thumbnail
  (`GET /api/downloads/preview-image?kind=thumbnail`, also `ThumbnailPolicy`; the frontend's
  `previewImageUrl(url, "thumbnail")`). The page being downloaded controls that value, so without the
  block it is an SSRF primitive (`169.254.169.254`, `127.0.0.1:<port>`, a LAN admin UI). Admin-typed
  URLs are **not** blocked — the image-type download (`DownloadPolicy`) and the preview of a typed image
  URL (`kind=image`, the default; `PreviewPolicy`) — because fetching from a LAN host is a legitimate
  thing for an admin to ask for and those requests are chosen by the admin, not the page. The endpoint
  can't tell the two apart on its own, so the caller says which it is.
  **Every** remote thumbnail goes through this endpoint, not just the New Download dialog's: the
  Downloads queue, History, the bulk-download rows, the subscription and ghost-item dialogs, the
  redownload and compare dialogs all build their `<img src>` with `remoteThumbnailSrc()` (`lib/api.ts`):
  an absolute http(s) URL → `previewImageUrl(url, "thumbnail")`; a server-local `/…` path →
  `serverUrl()`; anything else (empty, `javascript:`, `data:`, `//host`) → no image. A browser never
  fetches a metadata-supplied URL itself, so a page's `og:image` can't reveal the admin's IP past the
  proxy or poke a LAN device. Responses carry `Cache-Control: private, max-age=3600` so re-renders of
  those lists don't re-fetch each image through the backend.
  Other thumbnail fetches (`ghostthumb` callers, subscriptions, import) call yt-dlp as a subprocess and
  are out of scope here.
- *Connect-time check.* The transport's `net.Dialer.Control` hook sees the resolved IP being dialed and
  refuses loopback, unspecified, link-local (incl. the cloud-metadata address), private, CGNAT
  (100.64/10), multicast, broadcast/reserved and `0.0.0.0/8` ranges, after unmapping IPv4-mapped IPv6
  (and NAT64 `64:ff9b::/96`) forms. One rule therefore covers DNS rebinding and every redirect hop.
  Redirects are capped at 10 and re-checked for an http/https scheme (all policies). Untrusted direct
  fetches do not use `HTTP_PROXY`-style environment proxies.
- *Proxy mode.* With `ytdlp_proxy` set the dialer only ever connects to the proxy, which may legitimately
  be on the LAN and is never blocked. Instead the request URL and each redirect target get a
  pre-flight check: `localhost`, `*.localhost` and literal IPs in the blocked ranges are refused.
  Name-based private targets (a public hostname that resolves to a private IP) are the proxy's job.
- *Size limits.* `MaxThumbnailBytes` (25 MB: thumbnails and previews) and `MaxImageDownloadBytes`
  (200 MB: image downloads). A known `Content-Length` over the limit is rejected before reading; otherwise
  the body is counted while streaming and fails with "image larger than the N MB limit" (`Fetch` removes
  its temp file; `Open`'s body returns that error so a stream can't outlive the preview timeout window).

## The yt-dlp update (`YtDlpService.Update`)

`POST /api/ytdlp/update` runs `pip install --upgrade [--break-system-packages] yt-dlp`. Because pip
removes the old package before it installs the new one, killing it in the middle leaves a container
with no yt-dlp at all, so the flow is built to never do that:

- **One at a time.** `Update` takes `updateMu.TryLock()`; a second request while one is running (a
  double click, a second tab) gets `ErrUpdateInProgress`, which the handler maps to `409` ("yt-dlp is
  already being updated. Try again in a moment."). The lock is held until the update, including the
  repair below, has ended.
- **Detached from the request.** pip runs on `context.WithoutCancel(requestCtx)` with its own
  timeout (`updateTimeout`, 5 minutes — a slow link must not be cut off mid-install), so closing the
  tab never stops it. The handler records the system-log event on the same detached context, so the
  result is logged and the user sees the new version when they come back.
- **SIGINT, then kill.** When the timeout fires, `newGracefulStopCmd` sends SIGINT to the pip process
  group (like Ctrl-C, so pip can roll back its own uninstall) and only kills the group if it is still
  alive after `updateStopGrace` (20 s). Unlike `newTreeKillCmd` (SIGKILL straight away, used for
  yt-dlp/ffmpeg) this is for a command that must not be killed first. Windows has no SIGINT for a
  child process, so there it is the same forced tree kill.
- **Self-heal.** After a failed or timed-out update the service runs `yt-dlp --version`. If yt-dlp
  still works nothing more happens. If not, one bounded `pip install --force-reinstall yt-dlp` runs
  (same lock, same detached-context and timeout rules, same `--break-system-packages` retry) and the
  error says what happened: "...the update failed and yt-dlp was reinstalled" or "...the update
  failed and yt-dlp could not be repaired: ...". Both are still `502`.
- **curl_cffi re-check.** yt-dlp's impersonation accepts only a window of curl_cffi versions and reports
  every target unavailable, silently, outside it, so a later yt-dlp that raises the lower bound would
  break impersonation on an old volume that the upgrade alone cannot fix. After a *successful* upgrade,
  when `YtDlpService.CurlCffiSpec` is set, `Update` runs one more bounded
  `pip install [--break-system-packages] "<spec>"` through the same `runPip` (same lock, detached context,
  `updateTimeout`, SIGINT-then-kill, `no such option` retry). No `--upgrade`: pip leaves a curl_cffi that
  already satisfies the requirement untouched and only replaces one outside the window. Its failure never
  fails the update (yt-dlp stays updated): `Update` returns `UpdateResult{Version, Warning}`, the handler
  answers `200 {"version", "warning"}`, records a *warning*-level system event, and the Settings page shows
  a warning toast. The self-heal path does not run this step. **One definition of the spec:** the
  Dockerfile's `ENV YTDLP_CURL_CFFI_SPEC` (with the note on how the window was verified) is read by
  `entrypoint.sh` for the venv bootstrap and by the server (`config.YtDlpCurlCffiSpec` →
  `YtDlpService.CurlCffiSpec`), so the two cannot drift; an env var rather than a baked file so a native
  install simply leaves it unset (no curl_cffi step, exactly the old behavior) and the range stays
  overridable in compose.

### The yt-dlp version cache (`downloader/version_cache.go`)

Every page's sidebar (and Settings → yt-dlp) asks `GET /api/ytdlp/version`. Reading the installed
version means starting yt-dlp's Python (`yt-dlp --version`), which takes 3 to 10 s on a Windows bind
mount and longer while downloads run, and the PyPI lookup is a network call. Doing both per request made
the endpoint slow and, past the 10 s exec timeout, a `500`. `YtDlpService` now keeps both in a small
in-memory cache (`versionCache`, zero value ready, nothing persisted):

- **Installed version (`CurrentVersion`).** Served from the cache for `currentVersionTTL` (10 minutes).
  On a miss one `yt-dlp --version` runs, detached from any single request and shared by every caller
  that arrives meanwhile (a mutex plus one in-flight record; `golang.org/x/sync` is not a dependency). The
  binary only changes through `Update` (which refreshes the cache itself) or an image upgrade (a restart,
  which empties it), so the TTL only bounds how long a change made behind Packrat's back (a manual `pip`
  in the container) stays unseen, at the cost of one exec per 10 minutes however many pages are open.
- **Invalidation.** `Update` bumps the cache's generation before pip runs (an exec that started earlier
  never stores its result, and new callers never join it) and every fresh read it already makes (after
  the upgrade, after a failure, after the repair) goes through `freshVersion`, which stores the result. A
  fresh read that *fails* there forgets the last known value: after an update, a yt-dlp that does not
  run is broken, not slow, and the old version must not be passed off as installed.
- **Serve stale on failure.** When the exec fails or times out and a last known value exists, that value
  is served (logged once per failure streak) and kept for `currentVersionRetry` (1 minute) before the next
  exec is tried, so a struggling volume is not hit by every request. With no value known the handler
  answers `503` with `Retry-After: 10` and "The yt-dlp version could not be read right now. Try again in a
  moment." (never a `500`); the sidebar simply hides the version line while the query has no data.
- **Latest version (`CachedLatestVersion`), stale-while-revalidate.** Cached for `latestVersionTTL`
  (6 hours: yt-dlp releases a few times a month). A cached value, even an expired one, is returned at once;
  an expired one starts a background refresh (one at a time, its own 10 s timeout). With nothing cached
  the request waits at most `latestVersionWait` (2 s) and otherwise answers without `latestVersion`
  (exactly like a PyPI failure) while the lookup continues, so the next call has it. A failed refresh keeps
  the last good value and is not retried for `latestVersionRetry` (5 minutes).
- **Warm start.** `main` calls `WarmVersionCache()` in the background at startup (the startup system event's
  version read joins it), so the first sidebar load is served from the cache; it never blocks or fails
  startup.
- **Tests.** The TTLs, the PyPI URL and the clock are unexported package variables (`versionNow`,
  `pypiURL`, plus `SetPyPIURLForTest` for the `api` tests), not settings. The app's own GitHub
  "latest release" check (`internal/version.Cache`) is a separate, simpler cache.

### The yt-dlp venv guard (`docker/entrypoint.sh`)

yt-dlp lives in a venv on the data volume (`/app/data/ytdlp-venv`), and a venv is tied to the Python that
built it (`pyvenv.cfg`, `lib/pythonX.Y/site-packages`). After an image upgrade that changes the
interpreter's major.minor (the 3.12 to 3.14 bump) the old venv keeps its `bin/yt-dlp` but cannot import
anything, so "is `bin/yt-dlp` there?" is not a good enough check. On every start the entrypoint treats the
venv as usable only if `bin/yt-dlp` exists, the `pyvenv.cfg` Python version equals the image's `python3`
major.minor **and** `yt-dlp --version` succeeds. A usable venv is left alone (no network on a normal
restart). Otherwise it is rebuilt (pip, yt-dlp, curl_cffi), which resets yt-dlp to the latest version and
needs network once.

- **Rebuilt in place, old one kept until the new one works.** The venv directory is a bind-mount point in the
  compose files (it cannot be renamed or removed) and a venv's scripts hold absolute shebangs (it cannot be
  built elsewhere and moved), so the old contents are renamed into `ytdlp-venv/.old` (same filesystem,
  instant), the new venv is built in the directory, and `.old` is deleted on success or put back on failure.
- **Failure policy.** A failed rebuild with an old venv present logs a `WARNING` and still starts Packrat
  (yt-dlp errors show in the UI, the next start retries) rather than crash-looping; a failed first install
  still fails loudly. Offline, pip's retries make the failure take about two minutes.
- **Tested** by `docker/entrypoint.test.sh` (stub python/pip, no network; run in CI's `docker` job).
- **curl_cffi** is installed when the venv is (re)built, with the requirement in `YTDLP_CURL_CFFI_SPEC`
  (`curl_cffi>=0.10,<0.18`, defined once in the Dockerfile with the note on the window yt-dlp's
  impersonation module accepts; unset, the step is skipped). "Update yt-dlp" re-applies the same
  requirement after upgrading yt-dlp (above).

## Renaming and moving an item's files (`fsutil.RenameAll`)

Rename (the Edit dialog's filename) and Move relocate more than the media file: the thumbnail and the
Jellyfin `.nfo` sidecar (`nfo.SidecarPath(media)`) belong to it by name and move with it, whether or not the
item's `generateNfo` flag is on. Both go through `fsutil.RenameAll`, which takes an ordered list of
`RenameStep{Old, New, Label}` (media file first, built by `libraryRenameSteps`) and guarantees:

- **check all first** — every destination is tested (`CheckRenameDestinations`, also exported on its own) before
  any rename; an occupied destination returns `ErrDestinationExists` (handlers answer `409`) and nothing moves.
  A destination counts as occupied even when that step's source is missing, so an item never adopts a stray
  thumbnail or `.nfo` already sitting at the new name;
- **skip what isn't there** — a step whose source doesn't exist when its turn comes (no `.nfo`, a lost
  thumbnail, or an image item whose "thumbnail" is the media file that was just moved) is skipped;
- **roll back in reverse** — if a rename fails, the ones already done are undone last-to-first, so the files
  are never split between the old and new locations (a failed undo is named in the error).

`fsutil.SetRenameFuncForTest` swaps the rename function so tests can fail a chosen step. Other flows that
rename files keep the item's name and are deliberately not routed through it: the redownload swap
(`completeRedownload`), trim accept, the yt-dlp/image temp-file finalisation and the image conversion.

### Edit order: validate, rename, record the path, then the rest

`libraryUpdater.update` (the per-item core of `POST /api/library/bulk-update`) runs in three phases so that a
request that cannot be applied changes nothing: (1) **validate** with no side effects — the item has a media
file when a filename is given, the sanitized name is not empty, the destinations (media, thumbnail, `.nfo`) are
free (`CheckRenameDestinations`), the tag ids are resolved (`GetOrCreateByNames`) and the artist exists; (2)
**rename** the files (the only fallible disk step) and **record the new path at once** (`UpdateFilename`),
undoing the rename if recording fails, so files and row never disagree; (3) the remaining writes in their
usual order (title, metadata, remux scheduling, original URL, tags, NFO flag, sidecar rewrite). The phase 3
writes stay independent statements, not one transaction: the ordering removes the partial application the old
title-first order caused (a rename collision used to leave the title saved and every other field unapplied),
it does not make the edit atomic. The filename-change item-lock rule and the coalesced remux scheduling are
unchanged.

## Database connections (`internal/db`)

One `*sql.DB` (repositories keep their signatures) over a **pool of `db.MaxOpenConns` (8)** SQLite
connections in WAL mode. Reads run concurrently with a write; **writes still happen one at a time**
(SQLite has one write lock), so a write that arrives while another is in progress waits.

- **DSN, applied to every connection the pool opens** (the driver runs each `_pragma` per connection;
  `TestEveryPooledConnectionGetsTheSetup` checks all eight): `busy_timeout(15000)` first (so the
  journal-mode change itself waits), `journal_mode(WAL)`, `foreign_keys(on)`, `synchronous(FULL)`, and `_txlock=immediate`.
- **`synchronous=FULL`, kept on purpose and set explicitly.** It is SQLite's default, and the DSN now says it
  so a driver default can't change it silently (the test reads `PRAGMA synchronous` = 2 on every pooled
  connection). With FULL the WAL is fsynced at every commit, so a power cut or OS crash cannot lose a
  committed transaction. `NORMAL` is the usual WAL setting and is faster on slow storage (a NAS, an SD card),
  but a power cut can then lose the last few commits (the database stays consistent); Packrat targets those
  machines and the data is small, so durability won over speed. Revisit it only with a measured write
  bottleneck.
- **`_txlock=immediate`: every `BeginTx` takes the write lock at BEGIN.** A deferred transaction that
  reads and then writes fails *instantly* with `SQLITE_BUSY` (busy_timeout does not apply to the
  read-to-write upgrade) if another connection committed in between. With immediate, two
  read-then-write transactions queue and neither loses an update
  (`TestConcurrentReadModifyWriteTransactionsLoseNothing`; `TestDeferredReadThenWriteFailsWithoutImmediate`
  shows the failure it prevents). Read-only transactions (`sql.TxOptions{ReadOnly: true}`) stay
  deferred. A raw `BEGIN` sent as SQL is still deferred, so the rebuild runner sends `BEGIN IMMEDIATE`.
- **What is no longer true: "a transaction owns the only connection".** Other goroutines' *reads* now run
  while a write transaction is open and see the last committed state (snapshot); they no longer wait for
  the commit. Anything that relied on a read waiting for an in-flight transaction must wait on the
  transaction's commit instead. Non-transactional check-then-write sequences were never atomic (the
  connection was free between statements) and still are not: they are guarded by a repo mutex or a
  conditional single statement (`CreateFirst`, `AdvanceTOTPStep`, `MarkFetchingMetadataIfQueued`, …) as
  before.
- **Check-then-write paths without a mutex or constraint use one statement or one transaction.** The
  single connection never made a multi-statement sequence atomic (it was free between statements), but
  the pool makes overlapping requests more likely, so every path whose check guards an invariant has a
  mechanism: a transaction (`deleteExceeding`, `MarkInterruptedIfActive`, `DeleteOlderThan`,
  `SelectImageForArtist`, `UsersRepo.ChangePassword`), one conditional statement (`FrameMatchQueueRepo.CreateIfAbsent`,
  `LibraryRepo.ClearFileIfPath`, history `Delete ... RETURNING`), a mutex (`itemEnqueueGuard`, a per-item keyed
  lock held only across "no active download? -> enqueue" in the redownload, bulk redownload and ghost-reusing
  history retry paths, so two quick requests for one item queue one download; `importMu` around the
  import's "path taken?" check and insert, because `library.path` has no UNIQUE constraint; `enhanceMu`
  around "last history row gone? free the backup"), a UNIQUE/FK constraint (tags, artists, users,
  `subscription_seen_entries`, `collections.parent_id ON DELETE RESTRICT`) or a repo mutex (collection
  names, which are unique per parent only in application code). `check_then_write_test.go` and the
  tests next to the other fixes race many goroutines at each.
- **What is still a rule: lock order.** A repo mutex (`TagsRepo.mu`, `ArtistsRepo.mu`,
  `CollectionsRepo.mu`) is taken *before* the transaction, never inside one, and nothing that writes the DB
  (including `sysevents` `Record`) runs inside an open transaction. Violations no longer hang the whole
  app: the waiting writer fails with "database is locked" after 15 s (a 503). It is still a bug. See
  "Lock order" under Persistence rules.
- **Connection-scoped state needs a pinned connection.** `PRAGMA foreign_keys` (and `ATTACH`, temp
  tables, any other per-connection PRAGMA) set on `db.Exec` lands on an arbitrary pooled connection. The
  rebuild-migration runner (`db/rebuild.go`) therefore runs its whole sequence (`foreign_keys` OFF,
  `BEGIN IMMEDIATE`, body, `foreign_key_check`, COMMIT, `foreign_keys` ON) on one `*sql.Conn`, and
  *discards* that connection (`driver.ErrBadConn`) if it cannot be put back into the pool's state.
  `VACUUM INTO` (the pre-migration copy) is a single autocommit statement and needs no pinning. The
  old unmarked migrations (4, 5, 44) switch the pragma off and on inside one multi-statement `Exec`, i.e.
  on one connection. `TestRebuildOnAWarmPoolKeepsSiblingsAndForeignKeys` runs a rebuild on a full pool
  with readers active and checks every connection afterwards. golang-migrate's lock is an in-process
  flag, not a database lock, and files are applied strictly one after another before the server starts
  serving.
- **Busy handling.** `db.IsBusy(err)` recognises `SQLITE_BUSY`/`SQLITE_LOCKED`. Handlers answer an
  unexpected failure through `writeServerError` (`internal/api/server_error.go`): `503` with
  `Retry-After: 2` and a short message for a busy database (logged), `500` with the error text
  otherwise. Background writers log and continue; the writes that decide whether finished work is kept
  (library row, completed status, history, redownload apply, frame-match `SetDone`) additionally
  `db.RetryBusy` until their `CompletionContext` bound, because one attempt gives up after the busy
  timeout and a failed library write deletes the downloaded file. Only single-statement writes are
  wrapped (a busy error means nothing was applied). Failure bookkeeping (5 s) and the system log (3 s)
  are shorter than the busy timeout, so they simply fail and log.
- **Not changed:** `synchronous` stays at SQLite's default (FULL). `synchronous=NORMAL` is the usual WAL
  setting but trades durability of the last commits on power loss, and is a separate decision.

### Parallel imports

`POST /api/import` is safe to fire many times at once (the Import page does, four at a time). Checked on the
dev container with 10 to 60 simultaneous requests for one new folder, one new folder per file, a nested chain,
media-root files, sidecar thumbnails and `originalUrl`: all `201`, one collection per folder, one row per file.
The only 5xx found was not a race: `EnsureChain` named a new collection after its folder, and when a sibling
already had that **display name** (a collection renamed away from the folder name, or made by hand) the create
failed with `ErrDuplicateName`, which `writeServerError` answers as a plain `500`, for every file in that folder
(sequentially too). `EnsureChain` now takes the next free display name (`freeSiblingName`: `Name`, `Name (2)`, …,
exact comparison like `nameInUse`) while `root_path` stays the exact folder, so the folder match, case-variant
handling and the restore's resolver are unchanged. Guarantees kept: one collection per folder (the collections
mutex around the whole chain walk), one library row per path (`importMu`), `409 file already imported`.
Tests: `api/import_parallel_test.go`. Each request still lists all paths and probes its file; the Import page
limits itself to 4 in flight (`IMPORT_CONCURRENCY`) so "Import all" of hundreds of files does not queue them all
on the server at once.

## Persistence rules (SQLite)

- **Every foreign-key child column needs an index.** SQLite doesn't create one, so deleting a parent
  row (download, library item, tag, artist, collection) scans each child table once per deleted row —
  while it holds the write lock, so every other write (and the delete itself) waits for it. Migration 53 added the missing ones;
  `TestEveryForeignKeyChildColumnIsIndexed` (`repository/schema_indexes_test.go`) fails if a later
  migration adds an FK column without an index whose leading column it is, and
  `TestParentDeletesDoNotScanChildTables` checks the parent-delete query plans.
- **No unbounded `IN (?,?,…)`.** SQLite allows 32,766 bound variables per statement. Read paths that
  take a list of ids go through `inChunks` (`repository/inchunks.go`, `inChunkSize` = 500) and merge the
  results; writes chunk inside the same transaction. Filter conditions inside one larger list query
  (`FindDuplicates`, `LibraryQuery.CollectionIDs`) bind a single JSON array instead:
  `col IN (SELECT value FROM json_each(?))`. Callers must not ignore the returned error.
- **"Include subcollections" is resolved on the server.** `LibraryQuery.IncludeSubcollections` (with `CollectionID`
  only; the handler drops it for `collectionId=none` and `collectionIds`) turns the collection condition into
  `l.collection_id IN (WITH RECURSIVE sub(id) AS (SELECT ? UNION SELECT c.id FROM collections c JOIN sub ON
  c.parent_id = sub.id) SELECT id FROM sub)`. The browser sends one flag, not a list of ids, so a deep tree
  costs one request; `UNION` (not `UNION ALL`) discards repeated ids so a `parent_id` cycle would end instead of
  looping, and the walk uses `idx_collections_parent_id`. `artistId=none` is `artist_id IS NULL`
  (`ArtistIDIsNull`), the same idiom as `collectionId=none`.
- **Sort columns that are `NOT NULL` skip the `IS NULL` term.** `libraryOrderBy` emits
  `ORDER BY <col> IS NULL, <col>` only for nullable columns (nulls last in both directions); for
  `downloaded_at`, `title` and `filename` that term did nothing but force a full scan + temp b-tree, so
  the default sort now walks `idx_library_downloaded_at`.
- **Settings writes are validate, then one transaction, then side effects.** `UpdateSettings` first validates every
  field (including the cross-field low/high pairs, which read the stored value for a side not in the
  request) and only collects the rows into a pending map; then `SettingsRepo.SetMany` writes them all in
  one transaction; only after the commit does it apply the live side effects (`SetWorkerCount`,
  `SetMaxConcurrentTranscodes`, the subscriptions-enabled callback). A request that fails validation, or
  whose write fails, changes nothing, so the worker pool never grows for a row that was not saved.
  `ApplySettingsBundle` (settings import, full restore) is likewise a single `SetMany`. `SettingsRepo` has
  no mutex, so `SetMany` only needs the DB connection and trivially respects the lock order below. The
  side effects of a settings map are one helper, `applySettingsSideEffects`, shared by `UpdateSettings`,
  `ImportSettings` and the full restore.
- **Full restore order: library, then settings, then redownloads** (`applyFullBundle`). The library step
  is the one that can fail, and it is its own transaction, so it runs first: if it fails, nothing else
  happens and the existing settings (credentials included) are intact. Settings are then replaced in one
  transaction and their side effects applied, and only then are the redownloads enqueued, so they use
  the restored settings (`enqueueResolvedDownloads`). If the settings write fails after the library
  committed, the response is a `500` that says the library half was applied (a small window: one local
  transaction). Imported setting values go through the shared validation rules (clamped, skipped or dropped, never a failure; see "Settings validation rules are shared"); anything else is written verbatim.
- **The yt-dlp cookies file is synced from one helper.** `api.SyncCookiesFile` makes `ytdlp-cookies.txt` (next to the
  database) match the `ytdlp_cookies_file` row: written 0600 when non-empty, removed when empty, left alone
  (no write) when it already matches; `writeCookiesFile` is the only code that touches the file. It runs after
  the commit in `UpdateSettings` (when the field is in the request; a failure there stays a `500`), after
  `ImportSettings` and after the settings step of a full restore (a failure is logged, not fatal: the
  committed settings are not undone), and once at startup in `cmd/server/main.go`, so an install that
  restored cookies before this existed, or whose file went missing or stale, is reconciled with the
  database. Startup logs one line only when it changed something, never the content.
- **Lock order: repo mutex first, write transaction second.** `TagsRepo`, `ArtistsRepo` and
  `CollectionsRepo` each have a `mu` that serializes their check-then-write name-uniqueness sequences
  (`GetOrCreateByNames`, `Create`, `Update`, `EnsureChain`, …). A goroutine holding `mu` and waiting for
  the write lock, while another holds the write lock (an open tx) and waits for `mu`, is a deadlock
  between the two; the mutex holder gives up with "database is locked" after the 15 s busy timeout (it
  used to hang every DB call until restart, when there was a single connection). So never call a locking
  repo method inside an open `BeginTx`. A flow that needs one tx across those repos
  (only the library restore, `backup.ApplyLibraryBundle`) calls
  `repository.LockForRestore(tags, artists, collections)` before `BeginTx` (fixed order: tags, artists,
  collections), holds it until after commit/rollback, and builds the tx-scoped repos with
  `WithLockedTx(tx, lock)`. Those copies skip taking `mu` (it is not reentrant); `WithLockedTx` panics
  if the lock does not cover that repo. Plain `WithTx` copies still lock as before, so use `WithTx`
  only for calls that do not lock (the bulk deletes). A restore therefore waits briefly for in-flight
  tag/artist/collection writes. Covered by `backup/restore_deadlock_test.go` (its deadline is kept
  under the busy timeout so the timeout cannot hide a regression) and
  `repository/restore_lock_test.go`.

## Full-text search

The `library` table has an FTS5 virtual table (`library_fts`) kept in sync via triggers, covering
title/uploader/artist/description. `GET /api/library?q=...` queries it directly rather than a
`LIKE` scan. Pagination, sorting, and collection/year/tag filters all compose with the search query
in the same `LibraryRepo.Query` method.

The update trigger `library_au` is `AFTER UPDATE OF title, filename, uploader, description, folder, original_url`
(migration 000056), so writes to other columns (the playback-position heartbeat, thumbnail paths, status) do not touch
the index; a statement that changes an indexed column must name it in its `SET` clause.

## Privacy: private collections, tags and artists

Artists have the same explicit flag (`artists.is_private`, migration 000049; `PATCH` with the field omitted means
unchanged). It is no longer panel-only: an item is also blurred when its *own* artist is private (an item's artist is
always its own stored `artist_id` — a collection's artist only fills the field as a default when a download starts, so
there is no tree-walking), and the Artists page's right-hand image panel still blurs on it (frontend-gated on
`privacyEnabled && artist.isPrivate`; the API returns the raw flag). Private artist *names* are hashed on the Artists
page and in the Library (`useArtistNameMask`, below). Browse and dialogs don't use the flag. Library backups carry it
(with the birthday) as `ArtistEntry` objects; a restore only ever upgrades an existing artist (private never cleared,
birthday only fills a blank), so restoring can't un-blur content.

An item is `blurred` if the privacy master switch (`privacy_enabled`) is on **and** any of three
independent things is true: its collection (or an ancestor collection) is marked private, its own artist
is marked private, or any tag assigned to it is marked private. Collection privacy is inheritance-aware (`effectivePrivacyMap`
over the full collections list, resolving the `parentId` chain); tag and artist privacy have no hierarchy — a
tag or artist is just private or not. Blur status is computed at read time from current collection/tag state,
never cached on the item row.

That decision lives in exactly one place: `ItemPrivacy.Blurred(collectionID, artistID, tagNames)`
(`internal/api/item_privacy.go`), loaded once per request with `LoadItemPrivacy` (master switch,
effective collection privacy, private tag names, private artist ids via `ArtistsRepo.PrivateArtistIDs`;
the last three queries are skipped when the switch is off). It returns false whenever privacy is off, so no
endpoint can leak a blur flag with the switch off. Every endpoint that returns library items builds
its response through `ItemResponder` (`Responses` for lists, `Response` for one item), which
batch-loads tags and gallery counts and applies the resolver: `GET /api/library` and
`/library/:id`, the compare list, refresh-metadata, trim accept, the thumbnail writes
(`writeThumbnailAndRespond`, shared by thumbnail set/quick-grab/redownload, gallery apply and
frame-match accept), file import and ghost creation. Duplicate-URL warnings (`DuplicateInfo`,
batch `skipped` entries) are not library items but follow the same rule through
`ItemResponder.BlurredItems`, exposed as a `blurred` flag. Single-item responses re-read the item's tags
from the DB, so they reflect what was actually stored.

The downloads list is the one deliberate exception to the *tags* and *artist* parts of the rule: queue rows blur
by collection only (`Blurred(d.CollectionID, nil, nil)`), because a download has no tags until it
completes into a library item, and the queue deliberately ignores the artist. It still gets the master switch and ancestor handling from the same
resolver. The collections list's `effectiveIsPrivate` uses `effectivePrivacyMap` directly (it is
not an item response). The compare list shares all of this, so a private item shows blurred in the
compare grid too, gated by the same reveal-all mechanism.

The AI Enhancement history list (`GET /api/thumbnail-enhancement/history`) carries `blurred` from the same
resolver (loaded once per request, tags batched for the page's items; the handler takes the collections/tags
repos, `thumbnailenhance.Deps` is unchanged). The "Enhancing:" header has no flag in the `enhance_progress`
event, so it asks the single-item endpoint (`useLibraryItem`) and fails closed (hashed) until that answers.

## Ghost items are not a separate table

A ghost item is just a `library` row with `status="ghost"` and empty `filename`/`path` (the same
empty-string sentinel `LibraryRepo.ClearFile` uses elsewhere) — no schema change was needed to
support them. Three independent paths converge on this state: creating one directly
(`CreateGhostLibraryItem`), deleting just a real item's file (`DeleteLibraryItemFile`/
`ClearFile`), or the on-demand `scan-missing` sweep finding a file gone from disk.
Because `ClearFile` blanks `path`/`filename` irreversibly, `scan-missing` is conservative: it
converts an item only on `fs.ErrNotExist` (any other `os.Stat` error counts as "unreadable" and is
left alone), refuses with `409` when the media root is missing, unreadable or empty while the
library has non-ghost items (an unmounted bind mount looks exactly like a library whose files are
all gone), and decides the whole to-clear list before writing — a scan that would clear 10 or more
items and at least half of those scanned answers `409 requiresConfirm` unless the optional body says
`{"confirm": true}`.
`fetchGhostThumbnail` (`ghost_handler.go`) is shared between ghost creation and the Library
toolbar's bulk "Download thumbnail(s)" action — it always writes only the `ImagesRoot`-relative
WebP tiers, never the `MediaRoot`-relative `thumbnail` field, since a ghost has no `MediaRoot`
location to anchor a sidecar file to.

### A ghost while a download runs

`queue.runOne` creates a ghost for a video/audio download (`ensureGhost`) right after the yt-dlp
metadata fetch and the collection-root / destination / `EnsureDir` checks pass, immediately before
the status becomes `downloading` — so a bad URL or folder never leaves one. Image downloads (no
metadata fetch) and redownloads (`TargetLibraryItemID`) get none. The ghost carries the title,
collection, folder, URL, video id, uploader, duration, description, media type, the download's
artist/year/season/sequence/Generate-NFO overrides and its override tags, and a best-effort
thumbnail from `meta.Thumbnail` (ImagesRoot WebP tiers only, via the shared `ghostthumb.Generate`,
which `api.fetchGhostThumbnail` also calls — `queue` cannot import `api`). `library_changed` is
broadcast so the Library refetches.

- **Fill-in vs `completeRedownload`.** On success `fillOrCreateLibraryItem` calls
  `LibraryRepo.CompleteGhostFromDownload`, which updates the *same* row (file fields, thumbnail,
  probed resolution/duration/size, status `completed`; artist/year/season/sequence only when the
  download supplies them) and the rest of the completion flow (thumbnail tiers — the ghost's
  placeholder tiers are deleted — override tags, NFO, Jellyfin, metadata embedding, `completed`)
  runs on that id. The file keeps the normal filename/template/prefix handling; this is *not*
  `completeRedownload`, which names a scratch file after an existing item and ignores them. If the
  ghost is gone (or no longer a ghost) the row is created instead, so a file is never lost.
- **Completion is file-safe and row-first.** Nothing a download completes ever overwrites a file that
  belongs to something else: `completeRedownload` (ghost fill-in via "Download now", Redownload) and
  the image format conversion take `fsutil.UniquePath` (`Name (2).ext`, first free) when the target
  name is occupied by anything other than the item's own current file — replacing that one in place
  stays the point of a same-extension redownload. The library row is written *before* the download is
  marked `completed` (normal path: `fillOrCreateLibraryItem`, then `MarkCompleted` + history; a
  failure removes the run's file and sidecar and fails the download with "creating library item: …",
  the ghost stays; redownload: `ApplyRedownload` first, then the stale old file is removed — a failed
  update after an extension change drops the new file and leaves the old file and row intact). A run
  that ends without an existing `FinalPath` fails ("yt-dlp finished without reporting an output
  file") whatever the exit code, so no item with an empty path is created. After a non-zero exit with
  the file present, only known thumbnail leftovers at exactly `base + .webp/.avif/.png/…` are removed
  — never a glob over the folder.
- **A file another item owns is never reused.** yt-dlp skips a download whose output path exists
  (`--no-force-overwrites`: "has already been downloaded", exit 0), which would give a second library
  row the first one's file (`library.path` has no UNIQUE). The final name isn't known before yt-dlp
  runs (`%(title)s`, the extension), so `runOne` checks *after* it reports its path:
  `LibraryRepo.PathClaimedByOther(rel, ghostID)` (the run's own ghost excepted). If another row has
  the path, `resolveNameClash` re-runs yt-dlp (same download id, same progress) under a new
  `job.Filename` — default naming: `<stem> [<video id>]`, explicit naming: `<filename> (2)`, `(3)`, …
  (`(n)` also when the id is empty or that name clashes too). "Explicit naming" means any *chosen*
  name — a collection's filename template, a literal Filename or a filename prefix all make
  `job.Filename` non-empty; only fully default naming (none of the three) gets ` [video id]` — at most 5 times, then the download
  fails ("no free name") and no row is created. The clashing file and its sidecars are never touched,
  and thumbnail cleanup/derivation use the new path only. A file no row claims is not a clash and is
  adopted as before. Redownloads (scratch file) and images (own name check) skip this. `runYtDlp` is
  the shared run + exit-code leniency + output validation step.
- **A failed library write removes only what the run created.** When the download finished but its
  library row can't be written, the output file and (not for images) its `<stem>.jpg` thumbnail
  sidecar are deleted so a retry downloads afresh, each only if this run created it. "Created" is
  decided from a listing of the destination folder taken just before yt-dlp (or the image fetch)
  runs (`snapshotDir`, names only: one directory read, no stat per entry): a name that was already
  there is never deleted, whatever yt-dlp did to it. yt-dlp's output can't decide it: Packrat runs it
  with `--print`, which implies `--quiet`, so "has already been downloaded" is never printed; mtime/
  ctime can't either, because on a skipped download `--embed-metadata` still rewrites the existing
  file (new inode and ctime, mtime restored), and file times also depend on yt-dlp's `--mtime`
  default and the file server's clock. Names compare case-insensitively (a case-insensitive
  filesystem may report either spelling); a path outside the listed folder, or a failed listing,
  counts as pre-existing (when in doubt nothing is deleted, at worst a file is left behind). A file
  another row claims (`pathClaimedByOther`) is never deleted either. Redownloads write a fresh
  scratch name and handle their own failure (`completeRedownload`).
- **Partial files and the scratch lifecycle.** A run learns which files it is writing from yt-dlp's
  progress lines (`%(progress.filename)s`, collected into `RunResult.Destinations`; a
  `[download] Destination:` line is collected too, but yt-dlp never prints one here because `--print`
  implies `--quiet`). What happens to the unfinished files (`<dest>.part`, `.ytdl`,
  `.part-Frag<N>[.part]`) when a run ends without success:

  | | normal download | redownload (scratch) |
  |---|---|---|
  | user cancel | removed (`removePartialFiles`, exact names of the reported destinations) | removed |
  | failure, timeout | kept: a retry resumes from the `.part` | removed |
  | server stop | kept (row marked `interrupted` at startup) | kept, removed by the startup sweep |

  A redownload writes into the shared scratch directory `<MEDIA_ROOT>/.packrat-tmp` as
  `redownload-<library id>-<base36 UnixNano>`, a new name on every run, so nothing ever resumes its
  partials: `finishErrorKeepingPartials` removes the files of that run's own stem on any unsuccessful end
  (`removeAbandonedScratch`, even when yt-dlp reported nothing), and other runs' files stay. At startup,
  before `mgr.Start`, `queue.SweepOrphanedRedownloadScratch` deletes every redownload scratch file left
  directly in that directory (nothing runs yet, so each is an orphan) and logs one line with the count
  and bytes when it removed any. It matches names exactly
  (`redownload-<digits>-<base36>[.f<format>][.temp].<ext>[.part|.ytdl|.part-Frag<N>[.part]]`, `<ext>` from
  the importer's media types plus the thumbnail extensions) and only regular files: trim previews,
  thumbnail scratch (`thumb-*` dirs), subdirectories, symlinks and other names are never touched. It is
  best-effort (an unreadable directory or a failed delete is logged, startup goes on).
- **`downloads.ghost_library_item_id`** (migration 52, FK `library(id)` `ON DELETE SET NULL`) is set
  by the worker when a run creates or reuses a ghost, and by `RetryHistoryItem` on the new download
  when the earlier run's ghost still exists and is still a ghost; `ensureGhost` then reuses that row
  (never created-by-run) instead of creating another. Tag assignment is idempotent and a filled-in
  ghost keeps the tags it already has. Deleting the item nulls the column.
- **Cancel / failure / interrupt.** The worker remembers which ghost the run *created*
  (`runGhosts`). A user cancel (`finishError` "cancelled", not a shutdown) deletes only that ghost
  and its `library/<id>` ImagesRoot directory (an already-deleted row is not an error — a library
  delete cancels the download first and the two may race). A ghost that pre-existed the run is never
  removed. Plain failure, timeout and startup interruption (`MarkInterruptedIfActive`) leave the
  ghost as an ordinary ghost; the Downloads/History row carries the error.
- **Progress bar on the ghost's thumbnail (frontend only).** `DownloadProgressBar` (`components/library`,
  `size` card/list) is rendered by `LibraryCard` and the list's `ThumbCell` *only* when
  `item.activeDownloadId != null`, so plain cards never touch the downloads data. It calls
  `useDownloadProgress(id)` (`hooks/useDownloads.ts`): the same `downloadsQueryKey` + `fetchDownloads` +
  10 s refetch as `useDownloads()`, with a `select` returning just `{status, percent}` (structurally shared,
  so a card re-renders only on its own download's change, not other downloads' ticks). The downloads query
  stays the single owner of progress: `useDownloadsSocket` patches `progress` events into it, and a mounted
  card now creates that query even if the Downloads page was never opened. Only `downloading` / `processing`
  render (processing = full bar); the bar vanishes when `activeDownloadId` goes null via the existing
  `library_changed` / `completed` / `failed` refetch.
- **`activeDownloadId`.** `ItemResponder.Responses` batch-loads
  `DownloadsRepo.ActiveDownloadIDsByLibraryItem` (queued/fetching/downloading/processing downloads by
  `ghost_library_item_id` or `target_library_item_id`; one query per response). Library delete / bulk
  delete call `Manager.Cancel` for it first.
- **The lock rule.** An item with an active download is locked, because finishing the download
  rewrites the row (and a redownload swaps its file). The server enforces it in one place:
  `blockWhenDownloadActive` route middleware (`library_handler.go`, wired as `notDownloading` in
  `router.go`) answers `409` via `rejectIfDownloadActive` on every single-item route that changes an
  item or its files (PATCH, move, refresh-metadata, trim accept, every thumbnail write, gallery
  save/apply/favorite/delete, frame match, NFO write, delete-file, and the AI-enhancement
  revert / delete-original routes; the two redownload handlers keep their inline check). Reads,
  `POST .../progress` and `DELETE /library/:id` (which cancels the download) stay open.
  `TestRouterGuardsMutatingItemRoutes` scans `router.go` so a new mutating route can't be forgotten
  from the list. The bulk endpoints (`bulk-tags`, `bulk-delete-file`, `bulk-delete-nfo`, `bulk-fetch-thumbnails`,
  `bulk-redownload`, frame-match bulk) don't fail: `splitActiveItems` / one batched lookup leaves the
  busy items out and the response reports `skippedDownloading`. The frontend hides (not disables) all
  but Copy URL / Metadata → Compare / Delete in `libraryItemActions.tsx` (`pruneSeparators` keeps no
  separator dangling) and its multi-item dialogs that PATCH per item filter such items out first. Not
  covered: the AI-enhancement bulk/sweep endpoints (they select items themselves) and the frame-match
  queue accept (a queued item already has a file).
- **The per-item file lock** (`internal/itemlock`, a keyed mutex by library item id whose map entries
  are deleted when unused; `DownloadManager` owns the instance and hands it to the handlers via
  `ItemLocks()`). It is separate from the active-download rule above and does not replace it: that rule
  is about a *download* owning the row; this one stops two writers of the same *media file* overlapping.
  The background metadata remux (`metaembed.Scheduler` → `YtDlpService.EmbedMetadataGuarded`, started
  from `UpdateLibraryItem` and from the two completion paths in `queue/manager.go`) holds the lock for
  the whole ffmpeg run plus the final rename; it can take minutes on a multi-GB file. Every operation
  that writes, moves or deletes an item's media file takes the same lock:
  - **Requests use `TryLock`** and answer `409 "This item is being updated. Try again in a moment."`
    instead of waiting, before anything is changed: `POST .../move`, `POST .../trim/accept`,
    `DELETE .../file`, an item of `POST /library/bulk-update` **only when its changes carry `filename`**
    (the rename is the file operation; edits of title/artist/etc. never need the lock, and a busy item
    fails on its own without aborting the rest of the batch), and `DELETE /library/:id` **only with
    `deleteFiles=true`** (dropping just the row needs no lock: a remux finishing later sees the row gone
    and discards its output). The bulk endpoints (`bulk-delete` with `deleteFiles`, `bulk-delete-file`,
    `bulk-delete-waveform`, `bulk-delete-nfo`) use `TryLockAll`, all-or-nothing: if any selected item is busy the whole request is refused with the
    same `409` and nothing is touched. The lock is taken before the item row is read so the row is current.
  - **Workers use `Lock`** (blocking): `completeRedownload` holds the lock for the whole swap, so it
    waits for an in-flight remux of the old file, and keeps user operations out until the row points at
    the new file. Waiting is bounded by `MetadataEmbedTimeout` (5 min).
  - **Coalescing.** `Scheduler.Submit(itemID, path, req)` never blocks. Per item there is at most one run
    in flight plus one pending request; a new `Submit` while one runs replaces the pending request, so
    the latest values win and a burst of N saves costs at most two remuxes (a bulk edit still fans out
    across items, bounded by the scheduler's semaphore of 4 concurrent remuxes). The semaphore is taken
    *before* the item lock, so a remux queued behind the cap does not make the item refuse requests.
  - **Safe replace.** The remux writes to a uniquely named temp file (`os.CreateTemp` in the media file's
    own directory: `.packrat-embed-<digits><ext>`, original permissions kept) instead of a fixed name.
    Under the lock, immediately before the rename, the scheduler re-checks that the item row still
    exists, its `path` still equals the path being re-tagged and the file still exists; otherwise the temp
    file is deleted and the media file left alone (never recreated). The temp file is also removed on every
    failure path.
  - **Leftovers.** `importer.Scan` skips the temp names (current and the old `<name>.packrat-tmp<ext>`;
    `fsutil.IsEmbedTmpName`), and at startup `fsutil.CleanStaleEmbedTemps` deletes regular files with
    exactly those names under the media root that are older than `MetadataEmbedTimeout`.
  - **Not covered, on purpose:** thumbnail / NFO sidecar / derivative writes and deletes (they are not
    the media file; an image item's thumbnail *is* its file but those routes reject image items), the
    stray-files cleanup (it deletes files that belong to no library item), `ScanMissingLibraryFiles`
    (database only), and temp files under a collection's custom root outside the media root (the startup
    cleanup only walks `MEDIA_ROOT`). A fresh download's first embed needs no wait: the item had no file
    before.
- **A reused ghost keeps its own text.** `CompleteGhostFromDownload(..., keepMetadata)` is driven by
  `ghostRun.createdByRun`: a ghost the run *created* takes the download's title/uploader/description
  (it was built from the same metadata); one the run merely *reused* (History retry, or any ghost that
  existed before) keeps its own, which the user may have edited since, while everything file-related is
  filled in. The `libItem` used for the NFO / embedding / notification is synced to the row's text.

## Thumbnail/image derivatives

`imageproc.GenerateTiers`/`GenerateTiersFromPath` (ffmpeg shell-out, never a cgo image library) is
the one shared pipeline behind every resized-image feature in the app: library thumbnails
(small/medium), collection covers (small/medium/original), and artist images (a single 400px
tier). All tiers of one call come from a single ffmpeg invocation (`split` filter, one scaled
branch + output per tier), so the source is decoded once. Collection-cover and artist-image writes additionally share a common dual-source request
pattern (`sourceRelPath` — an existing file under `MEDIA_ROOT` — or `imageBase64`+`filename`, a
fresh upload) via `resolveImageSourceBytes` (`internal/api/image_source.go`). All of these
derivatives live under a separate `ImagesRoot`/`/local-images/*` static tree, distinct from
`MEDIA_ROOT`/`/media-files/*`.

A library item's **original** sidecar thumbnail's pixel dimensions (`thumbnail_width`/
`thumbnail_height` columns) are probed once, header-only (`image.DecodeConfig` — no full pixel
decode), whenever the original file is (re)written — set, redownloaded, imported, enhanced, applied
from the gallery or a frame match, etc. — and persisted alongside the small/medium derivative
paths. This avoids the frontend ever loading an image client-side just to read its size. There's no
single funnel every write path shares (`writeThumbnailAndRespond` only covers the four gin-routed
thumbnail endpoints), so the probe is duplicated at each of the ~9 independent write sites rather
than centralized. Pre-existing rows are backfilled via the `imagebackfill` sweep. These two columns
are deliberately excluded from `backup.LibraryItemEntry` — a disposable derived value, not worth
including in a portable export.

The **thumbnail gallery** (`thumbnail_gallery` table, `ON DELETE CASCADE` with the library item) is
a separate, per-item list of saved candidate images, independent of the one active thumbnail —
populated from "Save in Thumbnail Gallery," a specific frame from "Choose from Video," or a Frame
Matching result. `readCurrentThumbnail` (`thumbnail_gallery_handler.go`) falls back from the
full-res `MediaRoot` original to the best available `ImagesRoot` derivative, so even a ghost item's
URL-fetched thumbnail (which only ever gets derivative tiers) can be saved to its gallery. Applying
a gallery image reuses the same `writeThumbnailAndRespond` finish path as `SetLibraryThumbnail`,
Quick Grab, Redownload and Frame Matching's accept action, keeping derivatives and stale
AI-enhancement backups consistent across all five thumbnail-setting entry points (all of them go
through `thumbwrite.Replace`, below).

## Replacing a sidecar thumbnail safely (`internal/thumbwrite`)

`thumbwrite.Replace` is the **only** code that writes an item's sidecar thumbnail (the file Jellyfin
reads) and its small/medium WebP derivatives. It lives in its own small package so `thumbnailenhance`
and `api` share it without depending on each other's internals; `thumbwrite.Tiers` is the one tier-set
definition (`api.libraryThumbnailTiers` aliases it). Nothing is changed until everything that can fail
has succeeded:

1. Write the bytes to a temp file in the **same directory** as the sidecar (same filesystem, so the
   final rename is atomic): `os.CreateTemp` → `.packrat-thumb-<random><ext>`, permissions copied from
   the existing sidecar (0644 if none).
2. Data the Go decoder can't read (`image.DecodeConfig`, JPEG/PNG only — so WebP is refused too) stops here
   with `thumbwrite.ErrNotAnImage`, judged on the **original** bytes before anything else. Then, for a
   `.jpg`/`.jpeg` sidecar of a non-image item (never an image item, never a path equal to its media file —
   `Params.MediaRoot` makes that comparison), PNG/WebP/GIF/BMP data (`imageproc.NeedsJPEGConversion`) is
   converted with `imageproc.BytesToJPEG` (`thumbwrite.ConvertToJPEG` is the test seam); a JPEG is written
   untouched and a failed conversion is logged and the original bytes kept. The temp file is written from
   the result and probed: the stored dimensions and size describe the converted file.
3. Generate the tiers **from the temp file** (new uuid file names; the old derivatives are not touched).
4. `LibraryRepo.UpdateThumbnailAndTiers` — **one statement** — points the row at the sidecar path
   (`Params.ThumbRel`, set also when the item had no thumbnail; nil keeps the row's path), the new tiers,
   the dimensions and `thumbnail_enhanced_mode` (below). No transaction is opened, so the lock-order rule (no repo mutex or
   system-log call inside a transaction) cannot be violated.
5. Rename the temp file over the sidecar. If that fails, the row is put back (path, tiers and
   dimensions) and the new tier files are deleted (if even that restore fails it is logged and the new
   tiers are kept, since the row names them).
6. Only now delete the old derivative files (best effort).

| Fails at | State left |
|---|---|
| 1, 2, 3 | sidecar, old derivatives and row untouched; temp file and any new tiers removed |
| 4 | same (new tiers and temp removed) |
| 5 | sidecar and old derivatives untouched, row restored, new tiers and temp removed |
| 6 | replacement done; an old derivative may linger (logged) |

**The enhanced marker (`library.thumbnail_enhanced_mode`, migration 000059).** `NULL`, `upscale` or `sharpen`.
`Replace` owns it: `Params.EnhancedMode` is written with the row, and empty means `NULL`. Only an enhancement run
(`enhanceOne`) sets it from scratch; applying a gallery copy that carries a mode passes that mode, and Revert passes
the mode of the original's gallery copy when the original was one. Every other caller passes nothing, which clears it
without doing anything. A failed run restores the
previous value with the rest of the row. It is a column because nothing else is a reliable signal: the backup row goes
with Keep Enhanced and Revert, and history rows are swept and outlive later thumbnail changes. There is no backfill.

Writers that change what an item shows **without** `Replace` clear it in their own statement: `UpdateThumbnail`
(redownload's sidecar swap and image redownload), `ReplaceThumbnailTiers` (ghost and image-item thumbnails, which are
tiers only), `ClearThumbnail`, `ClearFile(…, true)`, `ClearThumbnailPointer` (an image item's file deleted) and
`CompleteGhostFromDownload`. Writers that keep the image leave it: `UpdateThumbnailTiers` (derivatives of the same
thumbnail, image backfill, new rows), rename and move, `ClearFile(…, false)`, `ClearFileIfPath`, trim and Keep
Enhanced. A new writer of a thumbnail has to pick one of the two.

**The gallery link (`library.thumbnail_gallery_id`, migration 000060).** The `thumbnail_gallery` row that *is* the
current thumbnail, `NULL` when it is none or not known to be (no backfill). A second marker written in the same
statements as the enhanced one: `Params.GalleryID` goes through the `UpdateRow` seam into `UpdateThumbnailAndTiers`,
nil clears, and only the gallery apply passes an id (`writeThumbnailAndRespond(…, galleryID)`, which every other
caller passes nil to). Image items go through `ReplaceThumbnailTiers(…, galleryID)` instead, with the same rule.
Every writer that clears the enhanced marker clears the link too (`UpdateThumbnail`, `ReplaceThumbnailTiers` with nil,
the ghost completion, `ClearFile(…, true)`, `ClearThumbnailPointer`, `ClearThumbnail`, `UpdateThumbnailAndTiers` with
nil); the tier-only writers (`UpdateThumbnailTiers`) regenerate derivatives of the same image and leave it. The FK is
`ON DELETE SET NULL` (foreign keys are on in the DSN), so removing a gallery image drops the mark and keeps the
thumbnail; the index is partial (`WHERE … IS NOT NULL`) so that delete does not scan `library`. Because SQLite cannot
`DROP COLUMN` a foreign-key column, the down migration is a marked rebuild of `library` and
`thumbnail_enhancement_originals`.

*Save in Thumbnail Gallery.* The handler takes no item lock and does not go through `thumbwrite`, so a body-less save
(a copy of the current thumbnail) links through `LibraryRepo.LinkThumbnailToGallery(item, gallery, small, medium)`:
`UPDATE … WHERE id = ? AND thumbnail_small_path IS ? AND thumbnail_medium_path IS ?` with the tier paths of the row
the handler read. Tier files are uuid-named and change on every replace, so a concurrent replace makes it a 0-row
no-op (not an error). A save with `imageBase64` is another frame and never links.

*Enhanced mode on gallery rows (`thumbnail_gallery.enhanced_mode`, migration 000061).* `'upscale'` / `'sharpen'` /
`NULL` = plain or unknown; no FK, no index, so the down migration is a plain `DROP COLUMN`; no backfill. Three rules
keep it honest. **Copy on a guarded link:** a body-less save copies the item's `thumbnail_enhanced_mode` onto the new
row only when `LinkThumbnailToGallery` reports it linked (`ThumbnailGalleryRepo.SetEnhancedMode`, then the row is
re-read so the 201 already has it). The same guard that proves the tier paths are unchanged since the read proves the
bytes still match the marker read with them; when it did not link, a concurrent change happened and the row keeps no
mode. **Apply passes the row's mode:** `ApplyLibraryThumbnailFromGallery` hands `img.EnhancedMode` to
`writeThumbnailAndRespond(…, galleryID, enhancedMode)` (and on to `thumbwrite.Params.EnhancedMode`); every other caller
passes `""`, which keeps "every other thumbnail write clears the marker". The image-item path never carries one.
**Revert reads the original's row:** `RevertOriginal` looks up `backup.OriginalGalleryID`'s `enhanced_mode`
(`LibraryRepo.GalleryEnhancedMode`, `""` for a missing or plain row) and restores it with the link, so an original that
was itself an enhanced copy keeps its chip, and a deleted copy (FK-nulled id) restores no mode and no error. Frame saves
and imports never set it. It is on `ThumbnailGalleryImageResponse` and deliberately not on `GalleryPreviewImageResponse`
(the Showcase mosaic shows no chip; the preview query selects the column only because it shares the row scanner).

*AI enhancement.* An enhancement writes with `GalleryID` nil (an enhanced image is not the gallery image), so the link
clears. `thumbnail_enhancement_originals.original_gallery_id` keeps the link the item had when the **first** backup was
made (`Create` stays `DO NOTHING`, so a re-enhance keeps the first row and its id); `RevertOriginal` passes it as
`GalleryID`, which points at the original gallery image again if it still exists (the FK already nulled it if it was
removed). Keep Enhanced just drops the backup row.

**Callers.** `thumbnailenhance` (enhance, sharpen, Revert; keeps the row's path, so `ThumbRel` is nil) and
the API's `writeThumbnailAndRespond`, used by Set thumbnail, Quick Grab, Gallery apply, Frame-match
accept and Redownload. Not touched: ghost thumbnails (`fetchGhostThumbnail`, no media file), image items
(`setImageItemThumbnailTiers`, the thumbnail is the image file itself) and the delete-thumbnail handler.

**`writeThumbnailAndRespond` order.** (a) `itemlock` `TryLock(id)` — the sidecar is a companion file of
the media file, which a concurrent Rename/Move relocates; a busy item (or one whose path changed while
waiting) answers `409` `itemBusyMessage`. The lock covers only the swap: the image is fetched or extracted
*before* it is taken. The locks come from `DownloadManager.ItemLocks()` through the handler constructors.
(b) `thumbwrite.Replace`. (c) **Only after success**, delete the now-stale AI-enhancement backup
(`thumbnailenhance.DeleteOriginal`, best effort). (d) Build and send the response. On any failure the
backup is left alone. Status codes: `409` busy; `400` for undecodable data on Set thumbnail only (the bytes
come from the client); every other failure `500` with the error message (bytes from our own storage or
produced by ffmpeg). Frame-match accept deletes its queue row only when `writeThumbnailAndRespond`
reports success.

**Redownload** runs `ytdlp.FetchThumbnail` in a unique scratch directory (`.packrat-tmp/thumb-<random>`
under the downloader's trim scratch root, same volume as the media root), reads the resulting jpg and
removes the whole directory on every path, then passes the bytes to `Replace`. yt-dlp therefore never
writes onto the sidecar, nothing it leaves behind (converted or intermediate files) ends up next to the
media file, and its exact-name matching cannot collide with another file.

**What enhancement writes.** The Stable Diffusion WebUI returns a PNG by default; `enhanceOne` hands it to
`thumbwrite.Replace` as is, and `Replace` converts it (content sniffing, never headers; ffmpeg through pipes,
mjpeg `-q:v 2`, the app's usual JPEG quality; alpha flattened onto black; dimensions verified equal). The same
conversion covers every other caller (Set thumbnail, gallery apply, Quick Grab, frame-match accept,
redownload) and Revert, so a revert of an old PNG-under-`.jpg` backup writes a JPEG with the same pixels,
while the normal backup (the previous JPEG) is restored byte for byte. A conversion error is logged and the
original bytes are written instead (never a failed run).

`enhanceOne` backs the original up *before* writing (`backupOriginalIfAbsent` now reports whether it
created the backup); if the write fails, a backup created by that run is removed again (an earlier
run's backup never is), so a failed run offers no "Revert". `thumbwrite.RenameFile` and
`thumbwrite.UpdateRow` are package variables only so tests (in any package) can inject failures.

**Temp file name and cleanup.** `fsutil.ThumbTmpPrefix` (`.packrat-thumb-`) + random letters/digits +
the sidecar's extension; `fsutil.IsThumbTmpName` matches that exact shape (`IsInternalTmpName` = this or
the metadata-embed temp). A crash between steps 1 and 5 leaves such a file; the importer scan and the
stray-files scan ignore it, and the startup `fsutil.CleanStaleEmbedTemps` (regular files only, older
than 5 minutes) removes abandoned ones along with `.packrat-embed-*`.

## Waveforms (`internal/waveform`)

**Derived data, manual only.** `library.waveform_path` points at `ImagesRoot/library/<id>/waveform/<uid>.json`
(`{"peaks": [...]}`, 1500 values of 0–255, 3–6 KB), written to a temp file and renamed. It is never generated on its
own and never exported by a backup: it can always be made again from the media. ffmpeg stays a subprocess: the
audio is decoded to 8 kHz mono PCM through a pipe and reduced to peaks in Go, with no temporary media file and
bounded memory whatever the length.

**One at a time.** `waveform.Manager` queues and de-duplicates requests, holds the per-item lock (`itemlock`) while
it works, and records the result with a conditional update on the media path, so a file that moved or changed
meanwhile does not get the old file's waveform. Progress goes out as `waveform_progress`; failures leave a warning
in the System log.

**Invalidation rule:** every writer that replaces or removes an item's media sets `waveform_path = NULL` in the same
statement as its change and removes the file: trim accept, redownload, ghost completion, delete file (single and
bulk) and the missing-file scan. Move and rename need nothing, the file is filed under the item id. **A new code
path that rewrites media must do the same.** The stray-files scan treats `library/<id>/waveform/*` not referenced by
the column as stray.

In the player, `useWaveform` caches peaks by item id and path (outside the `["library"]` query prefix) and
`SeekBar` draws them in one of two styles (`waveStyle`, chosen by the host from the media type, not a setting):
`"bars"` (audio; `WaveformBars`) replaces the track with a row of bars, and `"wave"` (video; `WaveformArea`) keeps
the plain track and stands a smooth SVG area on it, inside the slider so it is part of the hit area. Either way there
are two copies, the accent one inside a width-clipped played layer, and both are decorative. The math
(`waveformMath.ts`: resampling to the measured width, the area path) is pure; sizes are in `playerTheme.ts`. In
wave mode the slider's height is fixed (silhouette, track and padding, at least the plain hit area), so nothing
around it moves on hover, focus or drag. Without peaks the seek bar's DOM is unchanged.

## Lower resolutions (`internal/tiers`)

**Derived data, manual only.** One row per copy in `library_tiers` (unique per item and height); files at
`ImagesRoot/library/<id>/tiers/<height>-<uid>.mp4`, encoded into a `.tier-*` temp file in the same folder and renamed.
Temp files are never recorded, are removed at startup and before the item's next encode. Never exported by a backup.
ffmpeg is a subprocess (libx264 + AAC, `yuv420p`, `+faststart`); `-progress pipe:1` against the probed duration gives
the percentage, and cancelling kills the process tree. Each encode takes one of the `maxConcurrentTranscodes` slots
that trim previews use, so with a limit of 1 a preview waits for it. The queue is in memory.

**The item lock is not held during an encode**, unlike waveforms: an encode can take hours and must not block edits.
It is held to read the item and to store a finished file. `library.media_revision` is raised by every repository
method that replaces or removes the media; the insert requires the revision the encode started from, a watcher polls
it and stops a stale encode, and the trigger `library_tiers_stale` deletes the item's rows when it changes.

**Invalidation rule:** a code path that rewrites or removes media must raise `media_revision` (in the repository
method, or `InvalidateMedia`) and call `tiers.RemoveFiles`. The stray-files scan treats files under
`library/<id>/tiers/` without a row as stray.

The list query reads the tiers with a `group_concat` subquery, so there is no query per item. In the player,
`useVideoQuality` sets the `<video>` element's `src` itself (no remount, so no poster flash), restoring time, play
state and speed after the switch. The choice (a height, `auto`, or nothing for the original) is a `localStorage` value,
per device; anything unrecognised reads as the original.

The compare page drives the same swap with an explicit height (`useTierSource`): no preference, probe or adapting loop.
Its choice is a separate `localStorage` value (`packrat:compare-quality`, a height or nothing) plus per-cell overrides
held by the page. The two differ in one point: there the position, speed and play state are put back on the element
as soon as `src` is set (a position set before the metadata is the start position), not on `loadedmetadata`, so a
Pause all, speed change or seek made while a cell loads is not undone. An element has no duration during that moment,
so `useCompareGroup` keeps the last one each element reported for the global seek bar.

No Auto on that page: up to six players probing and switching would compete for one connection.

A cell's quality menu is mounted in `document.fullscreenElement`, else the body, not in the player frame as the settings
menu is: the frame is a stacking context (`isolate`), so neighbouring cells would paint over a menu wider than a
narrow cell.

### Auto quality

No segmented streaming: each rung is a whole MP4 (the tiers, with the original on top), and a change is the same
"swap `src`, seek back" as a manual one. Bitrate is file size / duration, so no API was needed. `lib/autoQuality.ts`
holds the rules and every constant as pure functions of (state, what the element reports, `now`);
`lib/qualityProbe.ts` does the start measurement; the hook feeds them media events and a 1 s tick.

| Constant | Value | Why |
|---|---|---|
| `HEADROOM` | 1.5 | A rung needs 1.5 x its average bitrate: encodes peak above the average. |
| `DISPLAY_SLACK` | 1.25 | A rung's short side may exceed the element's short side x `devicePixelRatio` by 25 %. |
| `PROBE_BYTES` / `PROBE_TIMEOUT_MS` | 768 KiB / 3 s | Long enough to measure a slow link, short enough to wait for before playing. |
| `STALL_AHEAD_S` / `STALL_AFTER_MS` | 2 s / 1 s | `stalled` also fires with plenty buffered; a momentary hiccup is not a stall. |
| `DRAIN_AHEAD_S` / `DRAIN_WINDOW_MS` / `DRAIN_RATIO` | 8 s / 12 s / 0.7 | Step down before the stall: under 8 s all window long, filled at under 70 % of what played, peaks falling. |
| `PROBE_REUSE_MS` | 2 min | Long enough for browsing from video to video, short enough that the connection is likely the same. |
| `HEALTHY_AHEAD_S` | 20 s | What stepping up requires. |
| `MIN_SWITCH_GAP_MS` / `UP_GAP_MS` | 30 s / 60 s | Hysteresis: a switch costs a reload. |
| `MAX_DOWNS` | 2 | After two step-downs the item session stays down, so a flaky link cannot oscillate. |
| `SEEK_GRACE_MS` / `LOAD_GRACE_MS` | 5 s / 10 s | Waiting caused by a seek or by the switch's own reload is not the network. |

- **Probe.** A `Range` request for the lowest tier, `cache: "no-store"`, with the media element's credentials (cookie;
  the URL token on desktop, where CORS already allows `Range`). Request time is included, so it errs low. Timing out
  with nothing means a very slow link (lowest rung); a failed request means the original. `navigator.connection`, when
  present (Chromium), caps the result only for `effectiveType` `2g` and `slow-2g`: its `downlink` and `3g` readings are
  smoothed guesses about traffic in general (seen: `3g`, 1.55 Mbit/s, next to a server delivering over 20 Mbit/s), so
  they don't overrule a measurement of this server. `saveData` pins the lowest rung and skips the probe.
- **Reuse.** The last complete probe (after the `2g` cap) is kept in memory in `lib/qualityProbe.ts`, per page load and
  shared by every player in the tab. A new video within `PROBE_REUSE_MS` is picked from it through the same `pickStart`,
  in a layout effect, so no probing state is painted. A step-down, a failed or timed-out probe and `saveData` drop it.
  Choosing Auto in the menu always measures. Playback itself never updates it (there is no second estimator).
- **No tiers.** The hook returns no choice (no Quality row), sets the original as `src` and runs neither the probe nor
  the watching loop; the saved preference is left alone.
- **Measuring while playing.** Fill rate is the growth of the buffered range per wall second, averaged over the last
  8 samples, taken only while the browser is downloading (it grew, or less than 8 s is buffered): a browser with enough
  buffered stops, which says nothing about the connection. Fill rate x current bitrate is the throughput. The probe
  stands in until there is a sample, and only before the first switch.
- **Small buffers.** How much a browser buffers is its own business, in places a byte budget: a phone-sized Chromium
  held 3 to 8 s of 720p on a fast link, topping up in bursts. That is why draining is judged over 12 s and by its peaks
  (a shorter rule stepped down on a 277 Mbit/s connection), and it means a rung whose buffer never reaches
  `HEALTHY_AHEAD_S` is never left upwards.
- **Up** also needs the video to be playing (not paused), so a paused picture never reloads by itself. A rung of
  unknown bitrate is judged by the display rule only. A smaller window or leaving fullscreen never forces a step down;
  it only stops further steps up.

## Frame matching

`internal/framematch` finds the video frame that best perceptually matches a reference image
(pHash: a coarse 4fps sweep, then a fine windowed pass over the best distinct regions) — not duplicate
detection. Two independently-triggered paths share the same `Match()` core and a package-level
mutex that serializes every match regardless of trigger, since the CPU-bound ffmpeg decode
shouldn't run two-at-once on a resource-capped container:

- An in-memory, non-persistent `framematch.JobStore` backs the single-item ad-hoc endpoint — a job
  vanishes on server restart.
- The `frame_match_queue` table plus `framematch.RunQueue`, a single long-lived background
  goroutine started once at server boot, polls the table and processes rows one at a time — backs
  the bulk action and the Frame Matching review page. Accepting or discarding a row deletes it
  (a working queue, not a history).

**Memory and time limits.** The coarse sweep runs ffmpeg with `fps=4,scale=256:-2:flags=bicubic` (`coarseScaleWidth`; the hash resizes to 64x64 itself, so 256px keeps 4x headroom while a frame shrinks from hundreds of KB to a few KB) and reads the MJPEG pipe incrementally: `frameSplitter` finds SOI/EOI markers, each frame is hashed as soon as it completes, and only `(timestamp, hash)` is kept — peak memory is one frame plus the hash list, not the video. ffmpeg stderr is kept as a bounded tail. The "one match at a time" rule is a cancellable semaphore (`matchSem`) rather than a mutex; `runExclusive` acquires it (waiting does not count against the match, and is cancellable) and then applies a time limit to that one match — to every queue item as well as to single-item jobs, so a hung ffmpeg fails the item ("match timed out after 5m0s"). The limit is 5 minutes (`matchTimeout`), or `duration/4 + 2 minutes` for videos longer than about 12 minutes, capped at 60 minutes (`matchTimeoutFor`, `maxMatchTimeout`; a match costs roughly 4.8 s per minute of video, so this leaves ~3x headroom). The duration is the library item's stored one, else a 10 s ffprobe, read before waiting for the lock (so it is not counted against the match); if it is unknown the flat 5 minutes applies and the queue moves on. `JobStore` drops finished jobs 30 minutes after they finish (`jobTTL`, swept on each `Start`/`Get`; running jobs are never evicted), so a late poll gets the same 404 as an unknown id.

**Search strategy and constants.** (1) *Coarse sweep:* one ffmpeg run over the whole video at `coarseFPS` = 4 (timestamp = frame index / fps). Decoding dominates, so 4 fps costs only ~10% more than 1 fps on a 39-minute video (1m41s → 1m52s) but fixes fast-motion misses where a 1 fps sample lands half a second off the true frame; 8 fps fixed one more case at +15% and wasn't needed. (2) *Candidate selection:* the frames are ranked by pHash distance and walked with non-maximum suppression (`selectCandidates`) — a frame is shortlisted only if it is at least `candidateSeparation` (= `fineWindowSeconds / 2` = 7.5 s) from every shortlisted one — until `topK` = 10 distinct regions are chosen (the top frames used to be adjacent seconds of one scene; the hardest measured case needed the 8th region). (3) *Fine pass:* for each region, `fineWindow` probes the window's frame timestamps (`downloader.ProbeFrameTimestamps`), runs ffmpeg once over the 15 s window (`-ss`/`-t`, `-vsync 0`, same 256px downscale, safety ceiling `maxFineFrames` = 2000, no 300-frame cap), hashes each frame as it streams through `streamMJPEG` (the ffmpeg lifecycle helper shared with the coarse sweep: kill/reap, bounded stderr, cancellation) and keeps only the best hit; the i-th frame pairs with the i-th timestamp. Equal-distance frames (flat or fading scenes) are ordered by a 16×16 luma signature difference. (4) *Result:* only after the best timestamp is known is that one frame extracted at full quality (`extractFullFrame`, a narrow `ExtractFrameRange`) for `Result.ImageBase64`. `ExtractFrameRange` itself (trim UI) is unchanged, including its 300-frame cap. The opt-in harness `TestAccuracyHarness` (`PACKRAT_FM_VIDEO`, see its doc comment) reports the true location's rank per setting.


`ResolveReferenceImage` is shared by both paths so `"url"`/`"current"` mode resolves identically
either way; it deliberately avoids `YtDlpService.FetchThumbnail`'s `--convert-thumbnails`
postprocessor (known to fail silently on AVIF) in favor of an explicit fetch-raw-then-decode step.

## Subscriptions

`internal/subscriptions` periodically re-checks a saved channel/playlist URL and, for each
genuinely new upload, either enqueues a real download (`AutoDownload` on) or creates a ghost
placeholder (off) — reusing the ghost-creation and download-enqueue *logic*, but **not the code**:
`checker.go`'s comment is explicit that this is a deliberate duplication to avoid an import cycle
(package `api` already imports `subscriptions` to expose the "check now" endpoint, so the reverse
import isn't possible). Downloads triggered this way go through the exact same
`queue.DownloadManager.Enqueue` as every other download source — same live queue, same WebSocket
progress events, same worker-pool concurrency limit. Subscribing baselines every currently-existing
upload as already-seen without creating anything, so a new subscription only
ever surfaces uploads from that point forward. There is no per-subscription goroutine/ticker — see
Retention sweeps below.

Every entry is recorded (`RecordSeenEntry`) under a `sourceID` — the extractor's own `entry.ID` when
`--flat-playlist` provides one, `entry.URL` otherwise. Not every extractor populates `id` in flat-
playlist mode (some sites' channel/listing pages only ever return `url`/`title`); without the URL
fallback, every entry from such a source would fail the "have we seen this?" check forever, since
there'd be nothing to key it by — baselining, scheduled checks, and manual "Check now" would all
silently record zero entries no matter how many uploads actually exist. `RecordSeenEntry` also runs
regardless of whether the auto-download/ghost-creation step it's paired with actually succeeded — an
entry that fails to enqueue is still recorded (with no `library_item_id`, same shape as an
unactioned new entry) rather than skipped, which is what stops a persistent per-entry failure from
being silently retried on every future check and never surfacing anywhere.

**Claim, then act.** `processEntries` no longer reads the seen set once and writes the row last. For each
entry it first *claims* it — `ClaimSeenEntry`, an `INSERT OR IGNORE` on the `UNIQUE (subscription_id,
source_id)` constraint that reports whether this call inserted the row — and only the caller that inserted
it creates the ghost or enqueues the download; the result is then linked to the claimed row
(`SetSeenEntryLibraryItemID`) on a `context.WithoutCancel` + 10 s context, so a cancelled request cannot
leave an action without its link. Ids repeated within one listing are deduplicated first, and the claim
makes that safe even if two checks overlap. An entry whose action fails stays recorded with no
`library_item_id` (as before). **Trade-off, on purpose:** a crash between the claim and the action loses that
single entry (it is marked seen but never acted on, and still shows in Known items) instead of duplicating
it on the next check. **Cancellation is not a failure:** if the action fails while the check's context is
cancelled (the "Check now" tab closed), the claim is released instead (`ReleaseSeenEntryClaim`, a delete that
only touches a row with no `library_item_id`, on a `WithoutCancel` context) and processing stops with the
context error, so the next check starts clean for that entry and the rest; only a real failure with a live
context keeps the claim.

**Atomic create and healing.** `CreateSubscription` does the slow yt-dlp metadata fetch first, then
`subscriptions.CreateBaselined` -> `SubscriptionsRepo.CreateWithSeenEntries`: one transaction (prepared
insert, `context.WithoutCancel` + 2 min timeout) that inserts the subscription with `last_checked_at` set and
every baseline entry, so a closed tab or a failure cannot leave a committed subscription whose back catalog
looks new. No repo mutex is taken inside it (lock order: repo mutex before the write transaction).
`last_checked_at IS NULL` is therefore the marker of a never-baselined subscription (only an
interrupted create from an older version): `CheckOne` records its current entries as seen
(`BaselineOnCreate`, the same bulk path, one transaction) without acting on them, marks it checked and
logs one line; later checks act on genuinely new uploads only. A failed fetch never ends that state: for a
subscription with `last_checked_at IS NULL` the error text is stored (`SetLastCheckError`) but the timestamp
stays NULL, so the next attempt baselines it (a checked subscription still gets the timestamp and error, so a
dead URL is retried on its interval). The hourly sweep treats NULL as due, i.e. one fetch per hour.

**Check interval.** `subscriptions.MinCheckIntervalHours` (1) and `MaxCheckIntervalHours` (8760) bound the
interval; `ValidateCheckIntervalHours` is the one shared check (create defaults a missing/`<= 0` value to 6,
then validates; update validates as given). The due calculation clamps the stored value (`checkInterval`)
so a bad value already in the database can neither make a subscription due on every tick nor overflow
`time.Duration`.

**One check per subscription.** `CheckOne` takes a keyed lock (an `itemlock.Locks` instance, `TryLock` by
subscription id) and re-reads the subscription once it holds it; a concurrent call returns
`ErrCheckInProgress`. "Check now" maps that to `409`, the sweep logs one line and moves on. `sweepMu` (one
sweep at a time) is unchanged. Neither lock is held across a DB transaction.

## PATCH bodies merge: `Optional[T]`

`PATCH /api/collections/:id` overlays the request onto the stored row instead of replacing it, so a
field missing from the body is left alone. A plain pointer can't tell "key omitted" from `"key": null`,
so nullable fields use `api.Optional[T]` (`internal/api/optional.go`): `UnmarshalJSON` runs only when
the key is present, giving omitted / explicit null / value, and `Apply(current)` overlays it (omitted
keeps, null clears, value sets). Non-nullable fields are plain pointers (nil = keep). Validation that
spans fields (the sequence range) runs on the merged row. Other PATCH endpoints can adopt it the same way.

## Collection-level defaults for new downloads

Optional collection fields exist to save repetitive manual entry when adding files to a collection.
`seasonNumber` and `artistId` (below) and `year` (direct only, like the season) are applied
client-side when a collection is picked in the download dialogs and are not enforced server-side.
The collection's **`filenameTemplate`** is different: `POST /api/downloads` applies it server-side
whenever the request names the collection and carries neither a literal filename nor a template of its
own (an explicit choice at request time always wins); that is the shared enqueue path of the single and
batch endpoints, so subscription-queued downloads don't get it. The two season/artist rules:

- **`seasonNumber`** — **direct only**. A download placed into a collection with this set
  defaults its own Season # to it; a sub-collection with no season of its own is *not* defaulted
  from an ancestor, even if one has a value. This matches "current parent collection," not a
  tree-wide inheritance search.
- **`artistId`** — **ancestor-aware**. A download placed into a collection walks up the
  `parentId` chain (starting at the selected collection itself) and defaults its Artist to the
  first one it finds set, supporting layouts like `root/some-folder/artist/season/file` where the
  artist is set several levels above where files actually land. Implemented client-side as a pure
  helper (`resolveInheritedArtistId` in `frontend/src/lib/collectionTree.ts`) over the full
  collection list already in memory — there's no server-side computed field for it, unlike
  `effectiveIsPrivate`, since it only affects a UI default-fill, not blur/access logic.

In both dialogs, selecting a *different* collection only fills the field when that collection (or,
for Artist, an ancestor) actually has a value — it never clears a value the user already typed in.

## Backup and restore

The `backup` package builds and applies **three** kinds of portable JSON bundle — settings,
library, and `full` (settings + library combined) — each wrapped in a shared envelope
(`packrat`/`version`/`kind`/`exportedAt`/`encrypted`/`data`) optionally encrypted with a
user-supplied passphrase (`backup/crypto.go`). `full` isn't a separate data model: `BuildFullBundle`
just calls the existing `BuildSettingsBundle`/`BuildLibraryBundle` verbatim and wraps both under one
envelope. The settings/library import endpoints were widened to accept `kind: "full"` in addition
to their own (`OpenAny`, checking membership in an allowed-kinds list instead of one exact kind) and
just pull out their own half — so a full-kind file can be fed into any of the three import entry
points, not only the dedicated one. The library bundle never ships media bytes: it references
collections/artists/tags by name/path rather than local numeric ID (so it's portable across
installs) and re-populates a library by **re-queuing downloads** from each item's saved
`originalUrl` on import (or recreating it as a ghost placeholder, in `ghostOnly` mode), not by
copying files. Import is additive-only — it matches existing tags/artists by name and creates only
what's missing, and a conflict on one entry is reported rather than aborting the whole import.

**Collections: one resolver, and a restore only fills.** `backup/collection_resolver.go`
(`chainResolver`) is the single place that turns a bundle's folder chains into collections, and both
`ApplyLibraryBundle` and `PreviewLibraryBundle` (a dry run of the same code, so the preview cannot
disagree with the restore) use it. Each level of a chain is matched by folder name
(`repository.FindChildByRootPath`: exact, then case variant), else by the one sibling whose display name
equals the bundle entry's name (`repository.FindUniqueChildByName`, matched against the library as it was
before the restore, so a collection created mid-restore is never "matched"), else created. Display-name
matching is what survives a folder rename (a rename moves nothing on disk, so an older bundle carries the
old folder); a level without a bundle entry has no name and matches by folder only. The design rule is
**only fill, never overwrite**: the entry's settings are written once, in the same insert, to a collection
the restore creates (a display-name clash falls back to the folder name instead of dropping the other
settings), and an existing collection is never touched, which also means a backup can never make a private
collection public again. A chain that can be neither matched nor created does not fail the restore: its items
import uncategorized and it is returned in `ApplyResult.UnresolvedCollections` (plus
`MatchedByName`/`CollectionsNameKept`) so the caller can show it. `CollectionsRepo.EnsureChain` (the
untracked-file scan/import) is deliberately unchanged: folder match only. A stable collection id in the bundle
was considered and deferred (it needs a migration and a bundle field; see `docs/TODO.md`).

`backup.RunBackup`/`RunScheduledBackupIfDue` (`backup/auto.go`) is a second, disk-resident path
layered on top of the same bundle builders — it always writes an **unencrypted** `full` bundle to
`BackupsRoot` (there's nowhere to prompt for a password unattended) and records a `backup_history`
row for every attempt, success or failure, so the history table doubles as a health check. It isn't
a dedicated cron: "due" is checked on the same shared hourly sweep described in Retention sweeps
below, so worst-case drift from the configured interval is under an hour. Old backups are pruned to
a configurable retention count after every run.

## Crash recovery

On startup, `DownloadsRepo.MarkInterruptedIfActive` scans for rows left in `queued`,
`fetching_metadata`, `downloading`, or `processing` status (i.e. anything a crashed/restarted
process was mid-flight on) and marks them `interrupted`. Nothing is silently resumed — the user
must manually retry from the Downloads or History page. That includes `queued` rows: the in-memory FIFO
is not rebuilt from them (see [Download queue](#download-queue-unbounded-fifo-over-persisted-rows)).

Frame-match rows get the same treatment at startup: `framematch.ResetInterrupted` (called in
`main.go` right after `MarkInterruptedIfActive`, before `RunQueue` starts) moves every `running` row
to `error` with the message "Interrupted by a restart. Queue it again." (`FrameMatchQueueRepo.ResetRunning`).
They are deliberately not put back to `queued`: a file that crashes the process (say, by running out of
memory) would otherwise crash-loop the server. `queued` and `done` rows are untouched. The error row
still makes `ExistsForLibraryItem` true, so the user discards it (the existing Discard action) and
queues the item again. A shutdown that cancels a match mid-run writes the same message through a
detached context (see Graceful shutdown), so a clean restart never leaves a `running` row either.

## Graceful shutdown

On SIGTERM/SIGINT `run()` in `cmd/server/main.go` shuts down in a fixed order, so nothing is writing
when the database closes:

1. `srv.Shutdown` stops accepting requests and lets in-flight ones finish (up to
   `httpShutdownTimeout` = 10 s). Background jobs keep running meanwhile.
2. The **root context** is cancelled. Every long-lived or detached job derives from it, not from
   `context.Background()`: the download workers, `framematch.RunQueue`, the hourly sweep goroutine,
   the WS hub, the image backfill, and the handler-triggered jobs ("Upscale Now", bulk upscale/sharpen,
   the catch-up subscription check). A second signal during shutdown kills the process at once.
3. `run()` waits up to `backgroundWaitTimeout` = 15 s for those jobs and for running metadata
   embeds (`metaembed.Scheduler.Wait`; a remux is never cancelled, and the startup cleanup removes a
   temp file an interrupted one left). What happened is logged: finished cleanly, or how many jobs
   were still running when it gave up.
4. Only then does `run()` return, and the deferred `conn.Close()` closes the database (last).

The tracker is `internal/bgtasks`: `Tracker.Go(fn)` starts a tracked goroutine, `Wait(timeout)`
reports whether all finished (`Running()` says how many are left), and a nil `*Tracker` just starts an
untracked goroutine, so code that is not wired to one (tests) is unaffected. `bgtasks.Runner` (root
context + tracker) is what handlers use for work that outlives the request.

**Terminal writes use a detached context, of two kinds.** By the time a job reports its outcome, the
root context is usually already cancelled, and a write made with it fails — leaving a row in a stale
state. Both kinds use `context.WithoutCancel`, so they survive that, but differ in their bound:
- *Completion writes* (`bgtasks.CompletionContext`, `CompletionWriteTimeout` = 2 min) record a
  success and decide whether finished work is kept: the library row of a completed download, marking
  it completed and its history row (also for a redownload's `ApplyRedownload`), the frame-match
  queue's `SetDone`. The bound is only a safety net against a wedged DB. A short one would be a
  regression in normal operation: only one transaction writes at a time, so a restore or big delete
  can make a write wait, and a timed-out library write sends the run down the error path that deletes
  the file it just downloaded. The same writes retry a busy database (`db.RetryBusy`) until this bound,
  because a single attempt gives up after the 15 s busy timeout. It does not stretch shutdown (the 15 s wait is bounded; a write cut off
  by process exit is recovered at the next start).
- *Failure bookkeeping* (`bgtasks.TerminalContext`, 5 s) only records a failure — failed/cancelled
  status and history, the frame-match `SetError` — where a failed write just logs, so a short bound is
  fine.

One exception is deliberate: a download cut short *by the shutdown itself* is not written as
"cancelled by user"; its row is left for startup recovery to mark `interrupted`, and its partial
files are kept so a retry resumes (a redownload's scratch files cannot be resumed; the startup sweep
removes them, see "Partial files and the scratch lifecycle"). A frame-match item cut short by shutdown is recorded as an error
row with the "Interrupted by a restart. Queue it again." message.

**Budget.** 10 s (HTTP) + 15 s (jobs) = 25 s, and `docker/docker-compose.yml` /
`docker-compose.dev.yml` set `stop_grace_period: 30s` (Docker's default is 10 s and would SIGKILL the
container mid-wait), leaving 5 s for final writes and the close. `entrypoint.sh` ends in `exec
/app/packrat`, so the server is PID 1 and receives the signal directly. Left untracked on purpose:
goroutines with no database or file writes of their own (the ffmpeg/yt-dlp pipe readers, WS
read/write pumps, the single-item `framematch.JobStore` jobs, the debounced Jellyfin refresh, the
version-check cache refresh) and the startup stale-temp-file sweep.

## Live image resizing

`GET /api/image` (`api/image_handler.go`, `imageproc/resize.go`) resizes a stored image on demand
to a whitelisted width (and optional height cap) as WebP, reusing the ffmpeg path of
`imageproc.GenerateWebP` (`GenerateWebPBox` adds the height cap). It is an addition to, not a
replacement for, the pre-generated small/medium tiers, which stay the path for the hot
grid/list/strip views; today only the Browse hero uses it.

- **Cache:** `CACHE_ROOT` (default `./data/cache`, created on first use, deliberately outside the
  static trees). Key = sha256 of (root, path, source mtime, source size, w, h), so an in-place
  overwrite of the source simply misses. Files are written to a temp name then atomically renamed;
  every hit touches the file's mtime, which is the "last accessed" time.
- **Concurrency:** identical in-flight keys are coalesced in a small in-flight map (one ffmpeg
  per key; followers wait on the leader, which runs detached from any single request's context),
  and at most 2 resizes run at once (a channel semaphore, same shape as the one in `metaembed`).
- **Eviction:** `cleanupImageCache` runs on the shared hourly ticker and deletes cache files not
  accessed within `imageproc.ResizeCacheMaxAge` (7 days, one constant). Orphaned variants of
  overwritten sources age out the same way.

## Retention sweeps

A single shared hourly ticker in `main.go` (`historyCleanupInterval = time.Hour`) also runs the
image-cache sweep (see Live image resizing) and the system log's count-based pruning (see System log), and drives five
independent, sequential, no-op-if-not-due sweeps per tick — one goroutine, not five separate
tickers: history/download-log retention, thumbnail-enhancement history cleanup, due subscription
checks (`subscriptions.RunDueChecks`), and due scheduled backups
(`backup.RunScheduledBackupIfDue`). History/log retention deletes terminal (non-active) rows older
than two independently-configurable settings — `historyRetentionDays` (History page) and
`downloadLogRetentionDays` (Downloads/Logs pages), `0` meaning keep forever — each with a manual
"clear all now" action that ignores age entirely. Hourly granularity is deliberate: the smallest
configurable subscription/backup interval is 6h, so checking hourly is more than sufficient
resolution without needing per-feature scheduling infrastructure.

## System log

A small database-backed record of curated server events (list and privacy rules in `docs/FEATURES.md`). It
exists because an update recreates the container and stdout with it. It is not a logging framework: the
~200 `log.Printf` calls are untouched and are not mirrored.

- **Storage.** Migration `000054_system_events`: `system_events(id, created_at, level, category, message,
  details)` with `level` limited to `info|warning|error` by a CHECK, no foreign keys, and indexes on
  `(created_at)`, `(level, created_at)` and `(category, created_at)`. `details` is a small JSON object or
  NULL. `repository.SystemEventsRepo` has `Create`, `Query`, `Facets`, `DeleteByIDs` (one transaction, ids that
  do not exist ignored), `DeleteAll` and `PruneToCount`.
- **The recorder** (`internal/sysevents`): `Recorder.Record(ctx, level, category, message, details)`.
  - *Never inside a transaction or under a repo mutex.* A write from
    inside a transaction would wait for that transaction's own write lock (until the busy timeout);
    callers record after the commit / unlock.
  - *Never fails or slows the operation:* errors go to stdout and are swallowed; the write uses
    `context.WithoutCancel` plus a 3 s timeout so a cancelled request or a shutdown does not drop it.
  - *Nil-safe:* a nil `*Recorder` does nothing, so tests and unwired code paths keep working. Handlers reach
    the recorder through a request-context middleware (`eventsMiddleware` in `internal/api/system_events.go`)
    instead of a new constructor argument on every handler; background code gets it as a `Events` field on its
    `Deps` struct.
  - *The switch is read on every call* through `features.Enabled` (default on when unset or unreadable); off
    means no-op, and stored events are kept.
  - *Flood guard:* an event identical in (level, category, message) to one recorded in the last 60 s is
    dropped, with one stdout line per key per window. In memory, mutex-protected, with an injectable clock;
    expired keys are swept once the map reaches 256 entries. A failed write releases its slot.
  - *Privacy backstop:* every string in the message and details has URLs replaced by `[url]` and is capped at
    500 characters; details over 8 KB are dropped (the event is still recorded). Callers are still responsible
    for not passing titles, file names, tokens or passwords, and mask error text with `downloader.RedactText`.
- **Retention is by count only** (`system_events_retention_count`, `0` = Unlimited, no hidden hard cap).
  `sysevents.Prune` deletes the oldest events beyond the count; it runs once at startup (after migrating),
  in the hourly sweep in `cmd/server/main.go`, and right after a `PATCH /api/settings` that includes the count.
  It runs even while the log is off, so a stored backlog still obeys its limit.
- **Server-side query.** `GET /api/system-events` filters (level and category lists, case-insensitive
  substring on the message through `instr(lower(...))` so `%` and `_` are literal, a time range), sorts
  (allowlist `createdAt|level|category`, time then id as tie-breakers) and pages in SQL, and returns the
  matching total. The Logs page's System view is a `DataTable` in controlled mode (like the Library list):
  the page owns the query, keeps the filters and sort in the URL and the page number in `usePageState`, so a
  filter change returns to page 1. Facets (`GET .../facets`) are two `GROUP BY` counts over all rows.
- **Why the migration event is written after migrating.** The table is created by a migration, so the event
  can only be recorded once migrations have finished; the recorder is created right after them. A migration
  that fails therefore cannot be recorded (it stays in stdout). `db.MigrateWithSnapshot` returns a
  `MigrationResult` (`Applied`, `From`, `To`, `Duration`, `SnapshotPath`, `SnapshotSize`) for that;
  `Applied` is true only when the schema version went up (a brand-new database counts), `db.Migrate` itself is
  unchanged. The server and the admin command (`recordMigration` in `cmd/server/events.go`) record one event
  only when `Applied`.
- **Login lockouts** come from the throttle: `ratelimit.Limiter.SetOnLockout` is called once when a block starts
  (per-address or global), after the limiter's lock is released, never per failed attempt.
- **Subscription transitions** are derived from the stored `last_check_error` (a failed check while it is empty
  records the failure; a successful check while it is set records the recovery), so they survive a restart and
  repeated failures stay silent.

## Media player skin

`components/player/` is a control skin around a media element the *host* renders: `LibraryItemDetail`
and `MiniPlayerDock` keep their `<video>`/`<audio>`, its ref (`usePersistedVolume`, the playback-position
heartbeat, `syncMediaOnReady`), autoplay and `key` remounts, and wrap it in `<PlayerSkin mediaRef kind variant>`
(`full` or `compact`; remount it together with the element). The skin only listens (`useMediaState`, a
capture `error` listener because `<source>` errors don't bubble) and drives the element; native `controls`
is gone. Fullscreen is requested on the skin's frame, and the settings (speed) menu is portaled into that frame, so both
survive it (standard Fullscreen API; the only webkit fallback is the iPhone native-player one described under touch mode below). Text and icons drawn over arbitrary video use scoped,
theme-independent `--player-*` variables in `globals.css` (the one exception to theme-only colors);
the seek fill follows `--primary`.

**Bar style** (`BarStyle` in `playerFx.ts`). `PlayerSkin` picks it from `kind`, not from a setting: `video` = `"minimal"`,
`audio` = `"panel"` (one rounded, solid-scrim panel holding the seek bar and buttons; `PlayerControls` defaults to it).
In minimal mode `[data-slot=player-bar]` paints nothing and gets `.player-minimal`: the full variant renders the seek
slider on its own above the button row, and each control group (compact: each control) sits in a `.player-pill`
(`PLAYER_PILL_OPACITY`), with a `.player-bottom-fade` gradient inside the bar so both show and hide together. The
`.player-minimal` rules in `globals.css` also retune a few tokens (lighter focus ring, fainter hover, stronger track and
unplayed waveform) and add the shadows that keep the line readable; `contrast.test.ts` measures the pills over a white and
a black picture. The element still spans the frame's width down to its bottom edge, so "pointer on the bar" covers the
floating line, the pills and the gaps between them (`playerVisibility.test.ts`). Touch mode has its own layout and only borrows the pills and tokens.
The compact minimal row has no panel padding, so its container-query thresholds are 1.25rem above the panel's.

No bar has a `backdrop-filter`, pills included: a blurred layer over a video made Chromium flicker or not paint the bar in fullscreen, and bounce the picture when the seek bar was hovered on a scrolled item page (no DOM box moves, so it is compositing, presumably a hardware overlay; don't add a blur over video back without testing on such a machine). Permanent URL-only diagnostics exist for future cases: `?playerDebug=1|log` (`PlayerDebug.tsx`, pure helpers in `playerDiagnostics.ts`; the box can itself mask the bug, the log mode adds no DOM) and the `?playerFx=` switches (`playerFx.ts`), which do nothing and cost nothing when absent. Every size, duration, blur and opacity is a named constant in
`playerTheme.ts`; pure logic (time formatting, pointer-to-time, stepping, ARIA text) is in `playerMath.ts`, and the
bar-visibility rules in `playerVisibility.ts`: "pointer on the bar" is decided from geometry on every move (bar box or the
bottom hot zone), never from `pointerenter`/`leave`, and while fullscreen the skin also listens on `document`.
`PlayerSkin` has a `shortcuts` option: `"hover-or-focus"` (default) or `"focus"` (keys act only while the frame has focus, never
because of hover; several players share one page). Fullscreen is tracked as two things: `isFullscreen` (this frame *is* the fullscreen
element, for the button icon) and `inFullscreen` (a fullscreen element exists and *contains* the frame, `isInFullscreen` in
`playerVisibility.ts`), which decides cursor hiding, the `noanim` diagnostic and the document pointer listener. The compare page
requests fullscreen on its whole page, so a frame-only check would keep the windowed cursor and pointer handling there; under an ancestor, the
document listener only reacts to moves over the frame itself.
Fullscreen is off for the `compact` variant unless the host opts in with `compactFullscreen` (`allowFullscreen = overlay && (!compact
|| compactFullscreen) && fsMode !== "none"`, so the Fullscreen API or the iPhone native player is still required): only
`ComparePlayerCell` sets it, the Browse mini player does not. It brings the button (right end of the one-row bar, the last control a
narrow cell drops: time and volume use 2rem wider container-query thresholds when it is there; a 44 px `pointer-coarse` hit area via
`touchHitArea(32)`), double-click and `F`, and with them the `PLAYER_CLICK_DELAY_MS` single-click delay. A pointer click on that button
moves focus to the frame (Space on the still-focused button would press it again). A compact skin whose ancestor is already the
fullscreen element requests fullscreen on its own frame (nested on top, Chromium keeps a stack) instead of exiting, and exits only when
it is itself the fullscreen element; `document.exitFullscreen()` then pops back to the page's fullscreen, while the browser's `Esc`
fully exits. The full variant keeps "exit whenever anything is fullscreen". The control pieces (play button, volume, time, speed menu, seek bar)
are presentational components (`PlayerParts.tsx`, `SeekBar.tsx`) shared by `PlayerControls` and the compare page's global bar
(`CompareGlobalBar`), which sits on the page background and so uses the `.player-themed` color scope (the `--player-*` variables
mapped to theme tokens) instead of the light-on-dark `.player-skin` one. `useCompareGroup` drives all cell elements (any-playing,
longest duration, same-time seek, relative seek, master volume/speed that later-mounted cells adopt); its `mode` argument
(`"time"` | `"percent"`, the page's `packrat:compare-sync-mode` localStorage preference) only changes how the one global seek slider
maps onto the cells: `seekScale` is the slider's value/range in the mode's units (seconds over the longest duration, or 0–100 percent
points of the reference cell's own fraction) and `seekAll` takes the same units, converting to a per-cell target (`globalSeekTarget`
or `globalSeekPercentTarget`); a mode switch seeks nothing and drops a still-pending throttled scrub. The pure parts are in `groupMedia.ts`
and the keyboard scope decision (`resolveGlobalKey`: global keys act only when no cell has focus and the focused control doesn't
handle the key itself) in `playerKeys.ts`; a focused cell's `F` is handled (and `preventDefault`ed) by the cell's skin, so the
page's handler stays out by both `inCell` and `defaultPrevented`. A locked (private) cell mounts no skin at all, so it has no
fullscreen; `ComparePlayerCell` also swallows the rest of a click sequence whose first click revealed it (capture-phase
`click`/`dblclick` with `detail >= 2`), or the second click and the `dblclick` would land on the freshly mounted skin. The Trim
dialog deliberately keeps native controls.

**Touch mode.** Only the full video variant (the item page) has one; compact and audio skins keep the mouse
layout everywhere. The skin keeps the *last input kind* as state, decided per pointer event from `pointerType`
(`touch`/`pen` vs `mouse`, `inputKindFromPointerType` in `playerTouch.ts`; first guess `(pointer: coarse)`), not
per device, so a touch-screen laptop flips with whatever was used last. A press that starts on a control switches
only when the gesture ends (the layouts render different controls, so switching mid-drag would remount the seek
bar under the finger). In touch mode the bar is `PlayerTouchControls` (scrim, center play/pause, title and cog
on top, seek/time/fullscreen at the bottom, an unmute button only while muted or at volume 0). Taps on the video
surface are sequenced from `pointerdown`/`pointerup`, not `click`/`dblclick` (on touch those are delayed,
synthesized, or swallowed by double-tap zoom), by the pure machine `feedTap`/`resolveTapTimeout` with injectable
timestamps: a single tap toggles the controls only after the double-tap window (`PLAYER_DOUBLE_TAP_MS`) expired,
so a double tap never flashes them; a double tap on the left/right third starts a skip streak that further taps
on the same side extend within `PLAYER_SKIP_ACCUMULATE_MS`; the middle third does nothing. A press that moved
more than `PLAYER_TAP_SLOP_PX` is a drag, not a tap. The surface has `touch-action: manipulation` so the browser
neither zooms on a double tap nor delays taps; the compatibility mouse events, click and focus that follow a tap
are ignored for about a second. "Hidden by a tap" is the `dismissed` input of `computeShowBar` (it overrides
paused/active, not an open menu; any activity or a play/pause change clears it). Fullscreen is decided by
`fullscreenMode`: the frame via the Fullscreen API, else the `<video>`'s `webkitEnterFullscreen` (iPhone Safari,
where `document.fullscreenEnabled` is false; the native player replaces the skin there), else no button. The
settings cog (`SettingsMenu` in `PlayerParts.tsx`) replaces the speed pill in the skin: a Speed submenu and the
Autoplay row (`AutoplayMenuItem`, a checkbox menu item drawn with a switch). `SpeedMenu` stays for the compare page's
global bar and both render the same speed items. The row goes through `useAutoplaySetting()`: the web UI and desktop
app `PATCH` just `libraryAutoplay`, shown optimistically and rolled back on failure, one save at a time (a toggle
during a save is ignored); the Android app writes its per-device override instead (see "Android app mode").
The skin's menus are portaled into the player frame, so they also show in fullscreen. Tailwind v4 already scopes `hover:` to
`@media (hover: hover)`, so hover styles don't stick after a tap.

## Floating action dock

`components/FloatingActionDock.tsx` is a reusable slot for floating buttons. `<FloatingActionDock>`
is mounted once per layout (only `AppLayout` for now) wrapping the page content; it renders a fixed
container (bottom-left of the content area, `md:left` past the 14rem sidebar, `z-40` — above content,
below dialogs `z-50` and banners `z-[100]`, `flex-col-reverse` so the first action is at the bottom,
`pointer-events-none` except on the buttons and the pill, `empty:hidden`) and exposes that DOM node through context.
Pages/features render `<FloatingAction icon label onClick active? order? />` (or `panel` instead of `onClick`: the button
then opens a popover to its right, closed by Escape, an outside click or a route change), which portals a round icon
button into the node (state-backed callback ref, so it works on the first render); mounting adds the
button, unmounting removes it, and without a dock above it renders nothing. The dock owns all
positioning, so features never position themselves. `RevealAllFloatingAction` is the first user; the AI Enhancement page also uses it and reads only the provider's
`revealAll` flag (no per-item keys, no click-to-reveal), as does the Tags page, where `useTagNameMask` (display-only; fails closed while settings/tags load) hashes private tag names, and likewise `useArtistNameMask` (matched by `artistId`) hashes private artist names on the Artists page — the Library surfaces pass their per-item reveal state to the same hooks.

**The pill.** Actions register with the dock (id and `order`), so each knows whether it is alone. Alone, a button keeps
its own outline and shadow; with two or more, the dock draws one pill (an inset ring, not a border, so it is exactly one
button wide and footers need no change), the buttons drop their outlines, and every button but the lowest draws the
divider under itself. A further action stacks in without any change to the dock. On touch each button has a 44px tap
area; the 8px gap keeps neighbours' areas apart.

**Card size** (`CardSizeFloatingAction`, rendered by `LibraryPage` for the Grid and Folders views) stores a step from -2
to 2 in localStorage (`hooks/useCardSize`, the same pattern as `usePageTitles`). `LIBRARY_PRESETS` in
`responsive-grid/columns.ts` holds one column preset per step; step 0 is `COLUMN_PRESETS.library` itself. The slider
offers one stop per distinct column count at the current width.

**Dock-aware footers.** A page footer must not sit under the dock button, but only while the dock actually has one
(`RevealAllFloatingAction` renders nothing with privacy off or no private content). `styles/globals.css` defines the
custom variant `dock-occupied`: `body:has([data-slot="floating-action-dock"]:not(:empty)) &`. `:has()` on `body` is needed
because the dock is a *sibling* of the layout content, not an ancestor of any footer; `:empty` works because the dock
renders nothing but portaled buttons (and is `empty:hidden`). `lib/dockClearance.ts` exports the two class strings
(`DOCK_FOOTER_ROW`, `DOCK_FOOTER_LABEL`; the `pl-12` is the button size plus gap, defined only there). `TablePagination`
(so every `DataTable` page) and the hand-rolled footers of Downloads and Collections use them, so the
count label shifts when the button appears or disappears and is not indented otherwise. The Library's `LibraryPagination`
(grid and folder views, only when its pagination setting is on) renders `TablePagination` too, as a fixed sibling below the
scroll region (the `ResponsiveGrid` inside `LibraryScrollView`, 16px gap), since the cards scroll and the footer does not; the list view is a `DataTable` and has the footer itself. Needs `:has()` (Chromium 105+,
Safari 15.4+, Firefox 121+), which covers the web UI and the desktop webviews; older engines just get no indent.
The variant does not apply inside dialogs or alert dialogs (`&:not([role="dialog"] *, [role="alertdialog"] *)`): they are
portaled above the dock, so a table in a dialog never gets the dock indent.
jsdom can't evaluate `:has`, so tests assert the class strings (and that the dock is `:empty` without a button).

`AppLayout` also mounts a single `RevealAllProvider`, so reveal-all (in-memory only) survives
navigation between Library, Compare list, Downloads and Collections pages; those pages no longer create their
own provider. The shared provider (`clearOnNavigate`) clears individually revealed items when the matched route changes (moving to a
different page); moving between items of the same page (`/library/1` -> `/library/2`, e.g. the "More from this
collection" strip), query-string changes and the Library view mode keep them, and reveal-all persists. It keys on
`useMatches()`, so it needs a data router (the app's `createBrowserRouter`). Browse and the compare player still use their own per-page providers and have no dock. `LibraryItemPage` also owns a
provider (no `clearOnNavigate`, like Browse), so it is unaffected by the shared reveal-all state: a private item always
opens locked, its reveals survive strip navigation (same route) and die with the page, and it renders no reveal action.
It reads the shared context *above* its own provider (a component under the nested one only sees the nested state)
and calls `hideAll()` from a mount-only effect, so opening the page switches the shared reveal-all off.
The provider's reveal set is keyed by plain numbers: library item ids (positive integers), Browse show tiles
(negated collection ids) and Downloads rows, which use `downloadRevealKey(id)` in `lib/revealKeys.ts`
(`id + 0.5`, never an integer, so it can't collide with either) and the Collections info panel's cover, which
uses `collectionRevealKey(id)` (`id + 0.25`, a non-integer that never ends in .5, so it is distinct from all three),
and the Artists image panel, which uses `artistRevealKey(id)` (`id + 0.75`, likewise distinct), one key shared by all of
that artist's panel images.
Both panels are a single focused view, so they drop their key (`hideItem(key)` from an effect cleanup) when the selection
changes or the panel closes; reveal-all is unaffected.
`useHasPrivateContent` (the one rule behind the floating button) also counts any artist with `isPrivate`.
The panel blurs on `effectiveIsPrivate` and finds the "Inherited from …" ancestor with `nearestPrivateAncestor`
(`lib/collectionTree.ts`).

## Resizable side panel (`CollapsiblePanel`)

The Artists and Collections right-hand panels share `CollapsiblePanel`. From `md` up its left edge is a drag/keyboard
handle. The width is a **pixel value the user chose**, remembered per page in localStorage (`usePersistedWidth`;
keys `packrat:artists-panel-width` / `packrat:collections-panel-width`; written when a drag ends and on each keyboard
change, invalid stored values ignored). Reset (double-click / Enter) **removes the key** (`set(null)`) rather
than persisting the default, so the panel follows `defaultWidth` again, including a future change to it. Sizing is
configurable via props `minWidth` (280px), `maxRatio` (0.5 of the row) and `defaultWidth` (500px). The width is
clamped to `minWidth..maxRatio × row` (the minimum wins if it exceeds the share; the default is clamped too) only **at render time**, so the
stored value is never overwritten by the clamp: shrinking the window narrows the panel, growing it restores the
remembered width. The 50% is resolved by measuring the flex row with a `ResizeObserver` (a percentage inside the
animating wrapper would resolve against the wrong box) and exposing the pixels as `--panel-w`. The width
transition is switched off only while dragging.

**Below `md` it is an overlay.** A wrapper that is `display: contents` from `md` up (so the docked layout is untouched)
becomes `fixed` at the right edge below it: `h-dvh`, `min(20rem, 85vw)` wide, opaque `bg-background`, left border and
shadow, `z-[45]` (above the floating dock at `z-40`, below dialogs/sheets/toasts at `z-50`), sliding with a `transform`
transition (off under `prefers-reduced-motion`; `visibility` is in the transition so a closed panel leaves the tab order
only once the slide ends). It takes no width in the row, so the pages' row class (`lib/panelRow.ts` `panelRowClass`)
puts its gap on from `md` only. The notch is a child of that wrapper, so it slides with the overlay and, closed, rests on
the viewport edge. A scrim (`z-[44]`, a real "Close {label}" button taken out of the tab order because the notch and
Escape already close the panel) closes on tap and swallows the tap. While the overlay is open the body's `overflow` is
`hidden` (restored on close, on crossing `md` and on unmount) and Escape closes it unless a dialog or menu is open.
Opening moves focus into the overlay (two frames later: the root is still `visibility: hidden` on the first frame of its
transition; focus already inside, e.g. System log's "View details", is left alone); closing returns it to the notch
when it was inside or had fallen to `<body>`. Crossing `md` keeps the open state and width, and moves no focus.
The default open state lives in one hook, `usePanelOpen(key)` (`hooks/usePanelOpen.ts`): open from `md` up, collapsed below
it when nothing is stored; a stored choice wins everywhere.

## Accessibility: names, labels and the private-item reveal

- **Icon-only controls are named with `TooltipIconButton`** (`components/ui/tooltip-icon-button.tsx`). A Radix tooltip only
  describes its trigger while it is open and never opens on touch, so a bare `<Tooltip><TooltipTrigger asChild><Button size="icon">`
  is announced as just "button" (TalkBack on the Android app included). The wrapper takes one `label` that is both the tooltip
  text and the `aria-label`, forwards every `Button` prop (ref, `disabled`, `asChild` for links, `aria-pressed`) and renders the
  same elements as before, so nothing visual changes. Where the wrapper does not fit (a trigger that is also a
  `DropdownMenuTrigger`/`DialogTrigger` child, a plain `<button>`) the control gets a plain `aria-label`. A label follows the state
  of the control when its tooltip does ("Reveal image" / "Hide image"), and a toggle carries `aria-pressed` (or `aria-expanded`).
- **Labels never leak private names.** A label is read aloud and sits in the DOM, so it is held to the rule of the visible text:
  where it includes an item's title it uses the same masking (`hashText` while the item is blurred and not revealed; tags and
  artists go through `useTagNameMask` / `useArtistNameMask` with the same reveal state), and where masking is not at hand it is
  generic ("Actions", "Reveal title"). The ⋮ trigger of a card is just "Actions": it renders 3,000 times, and a label built from
  the title would need a per-card hook. `LibraryCard`'s checkbox label ("Select <title>") derives from props the card already
  has. `src/test/a11yNames.ts` (`expectControlsNamed`, `expectNoPrivateText`) pins both in tests, without `axe-core`.
- **The reveal toggle is the `<img>` itself, not a wrapping `<button>`** (`BlurredThumbnail`, `lib/revealToggle.ts`). The image's
  classes size and position it in about twenty places (`absolute inset-0`, `h-full w-full`, `aspect-video`…), so a wrapper would
  change layout, and a `display: contents` button is not focusable in Chromium. The image gets `role="button"`, `tabIndex=0`,
  Enter/Space handling, `aria-pressed` and a state-aware label, only while it is blurred **and** interactive; box, object-fit,
  blur transition and the `key={src}` remount (so a switched private image never flashes sharp) are untouched. The image's own
  blur filter would smear an outline drawn on it, so the keyboard focus ring is an outline on the image's parent
  (`[data-reveal-focus]` in `globals.css`, set only for `:focus-visible`). Hashed titles use the same props
  (`revealToggleProps`). `data-no-row-select` guards on table cells stay as they were.
- **Hover vs focus in the player** (`PlayerSkin`): the document key handler also acts while the pointer merely hovers the
  frame, but only when focus is on `body` or a non-interactive element. A focused button, link, field, slider or menu
  outside the frame (`focusedControlOwnsKeys` in `playerKeys.ts`, a superset of `targetHandlesKey`) keeps its keys and the
  handler neither acts nor `preventDefault`s. Inside the frame, and `shortcuts="focus"` scopes, nothing changed.
- **Hover-only controls also show on focus.** Every `opacity-0 … group-hover:opacity-100` control carries
  `focus-visible:opacity-100` (a button) or `group-focus-within/…:opacity-100` on its row (the hero's Previous/Pause/Next, like
  `BrowseTile`'s menu); a `pointer-events-none` wrapper (LibraryCard's Play) adds `focus-visible:pointer-events-auto`. CSS classes only:
  the memoized card gets no hook or prop, and the mouse/touch look is pixel-identical. Same-class sites fixed: the thumbnail
  gallery / picker / compare / frame-match overlays, artist and collection dialog remove buttons, the collection folder
  checkbox, the scroller arrows and the sequence gap inserter. Not touched: `CollectionDialog`'s decorative `pointer-events-none`
  overlay (not focusable) and `BrowseTile` (already right).
- **Reduced motion** (`lib/motion.ts`, `hooks/useReducedMotion.ts`): the Browse hero starts paused (the user's Play / Pause
  choice overrides the preference afterwards, and the hero follows a change of the preference until they choose), pauses
  while focus is inside it (a blur from the window losing focus keeps the pause), and `HorizontalScroller` scrolls with
  `behavior: "auto"` (read at call time) plus `motion-reduce:scroll-auto` on its list.
- **Focus returns after menu-opened dialogs** (`lib/focusReturn.ts`, wired once in `DropdownMenuItem`, `ContextMenuItem`,
  `DialogContent` and `AlertDialogContent`): selecting a menu item records the control that opened the menu (the ⋮ trigger,
  found from the menu's `aria-labelledby` chain; for a context menu the right-clicked row, or the focused element when the menu
  was opened from the keyboard); the dialog that opens next arms it, and on close focus goes back there. If it is gone or cannot
  take focus (deleted item, the card ⋮ hidden during a selection) it falls to the enclosing `[data-focus-region]` /
  `[data-slot=table-container]`, then `<main>`, never `<body>`; a region is made script-focusable on demand
  (`tabindex=-1`, no tab stop). While another dialog element is still in the DOM, open or closing (a chain such as custom range → picker; the first stays mounted for its exit animation) the origin is kept for the
  last one. A dialog not opened from a menu is untouched. Because it lives in the shared ui components, the library host, the
  list view, Collections, Artists, Tags, Subscriptions and History all use it without changes.
- **Page header** (`components/ui/page-header.tsx`): every page title is a `PageHeader`, not a hand-rolled `<h1>`. Its root
  is `shrink-0` (the list-page layout rule: header fixed, only the content region scrolls) and holds a `flex items-center gap-2`
  title row: exactly one `<h1 class="text-lg leading-6 font-semibold">` (plain text, no bar, icon or underline) whose text is the `title`, then the optional slots. `info` renders
  an `md` `InfoPopover` named "About <title>" (`infoLabel` overrides it); it is a *sibling* of the `<h1>`, never inside it, so
  the heading's accessible name stays exactly the title. `badge` sits next to the title (AI Enhancement's instance status),
  `actions` at the right edge (`ml-auto`; Dashboard's settings popover) and `children` under the title row (AI Enhancement's
  active-item line). The root carries `data-slot="page-header"` for tests, and pulls itself closer to the page edge and
  content (`-mt-1 md:-mt-2`, 12px instead of 24px below). Pages space their parts with `gap-6` or `space-y-6`, so the
  root has one parent-selector variant for each (`[.gap-6>&]:-mb-3`, `[.space-y-6>&]:mb-3`).
  *Hiding titles:* Settings → Appearance → "Show page titles" is a client-only preference (`hooks/usePageTitles.ts`,
  localStorage `packrat:show-page-titles`, only `"false"` hides; read through `lib/safeStorage`). It is deliberately not
  part of `user_preferences`: it is per device, and in the desktop app one value for the whole app, not per saved server.
  Only `PageHeader` reads it, so it never depends on the sidebar or window size. Hidden means `sr-only` on the `<h1>`;
  the slots stay in a right-aligned compact row, and a header with none of them is `sr-only` as a whole (out of flow, so
  no margin or gap). Six pages have an info icon instead of a subtitle (at most two short sentences each):
  Compare list, Frame Matching, History, File Import, Logs (System view only, "About System logs") and AI Enhancement
  (normal state; its wording is one constant, `AI_ENHANCEMENT_INFO`, in `ThumbnailEnhancementPage.tsx`). Every other page has neither.
  Browse's hero titles, its "Results for…" heading and the Compare player heading keep their own styles.
- **Settings cards and hints** (`components/settings/SettingsCard.tsx`): a Settings tab groups its controls into
  `SettingsCard`s. `description` is a *visible* line under the title, kept for the few things that must be read before using
  the card (Features: "its data is kept"); `info` renders an `sm` `InfoPopover` right after the card title instead, named
  "About <title>" (`infoLabel` overrides it, e.g. Notifications' "About where this preference is stored", which would otherwise
  repeat the checkbox's own icon name). Cards that build their own `Card` (Account's Two-factor card, Desktop's Servers and
  Downloads) use the exported `SettingsCardTitle`, so every card title row looks the same. `FieldLabel` and `SettingRow` take
  `info` optionally (no icon without it, same wrapper, so nothing moves); a self-evident field gets no icon rather than an
  empty one. Hint rules: an info popover is at most two short sentences (~200 characters) and gives no implementation reasons;
  buttons that run immediately carry no "not part of Save" note (their label or their confirmation already says so), except
  where the action uses the *saved* values (Jellyfin's "Rescan Library Now": "Uses the saved URL and API key — save changes
  first."); destructive confirmations and setup steps stay visible.
- **Dialog descriptions**: a `DialogDescription` / `AlertDialogDescription` stays visible only for a consequence or a
  requirement (what is overwritten, deleted or left out; that something can't be undone). An explanation sits behind an
  `sm` `InfoPopover` right after the `DialogTitle` (a `flex items-center gap-1` row inside `DialogHeader`, the icon a sibling
  of the title so the dialog's name stays the title), named "About <dialog title>", or on the field it is about
  (`FieldLabel` `info`); the same two-short-sentences rule as Settings hints applies. A title icon is the dialog's first focusable element, so a dialog that relied on Radix
  focusing its first field gives that field `autoFocus` (Choose from video (custom)), or the icon takes the initial focus. A self-evident description is
  deleted: the title is then the dialog's only name, and its content gets `aria-describedby={undefined}` (an `AlertDialog`
  keeps a short `sr-only` description instead). The installed Radix version no longer logs the "Missing `Description`"
  warning, but the explicit prop keeps the intent visible and stays correct if a version that warns comes back. Library
  dialogs follow this (see docs/FEATURES.md → Library → Dialog hints), and so do the Downloads, Subscriptions, Collections,
  Artists, Tags, Backup, AI Enhancement and sidebar ones. Where no field is the natural first focus (the filename template
  builder, Known items, Items eligible for upscaling) or `autoFocus` loses to Radix inside a nested dialog (Link to a library item),
  `onOpenAutoFocus={focusPastHeader}` (`lib/dialogFocus.ts`) focuses
  the first tabbable element outside the dialog header, i.e. what Radix chose before the title icon existed. A checkbox's
  explanation is an `InfoPopover` sibling of its `Label` (the label stays plain text, so the checkbox keeps its name); a
  section heading (New Download → Advanced) puts the icon beside the heading or toggle button, never inside a button.
- **Touch rules** (mouse and desktop rendering never change; every touch rule is a `pointer-coarse:` variant or a pointer-type check):
  - `CollapsiblePanel`'s 20x56 px notch gets a 44 px wide hit area from an invisible `::after` that grows leftwards only (never off the viewport edge it rests on); below `md` the panel itself is an overlay with a scrim (see "Resizable side panel").
  - *Hover-only information needs a tap path.* `InfoPopover` and every other hover popover (`LastCheckErrorBadge`, the
    Frame matching / Thumbnail enhancement error and status badges, Backup's export info, the Collections tree and folder-tile
    popovers) use `lib/useHoverPopover`: it opens on hover only for `pointerType === "mouse"` (not the compatibility
    `mouseenter`, which on touch can commit right before the `click` and make the click toggle it shut again), while a tap, Enter/Space and
    Escape are Radix's normal trigger behavior. The trigger and the content both take `hoverProps`, as before.
    `InfoPopover` requires a `label`, written "About <field name>" (e.g. "About Download timeout"), which names both the trigger
    and the popover content, so a screen reader hears which field each icon belongs to; `FieldLabel` derives it from plain-text
    children ("About " + the text) and its type requires an explicit `infoLabel` otherwise (`SettingRow` passes its string
    `label` through, or its own `infoLabel`). Where the visible label doesn't read on its own ("Keep", "Keep the last", "Keep
    history for", "Keep download log for") the Settings tabs pass a clearer `infoLabel`, e.g. "About backup retention". `size` is `"sm"` (default, the 14 px field-label icon) or `"md"` (18 px, for page headers, see
    "Page header"); each gets an exactly 44x44 tap area: `sm` keeps `TOUCH_HIT_AREA` (15 px inset), `md` uses
    `pointer-coarse:relative` plus `touchHitArea(18)` (13 px inset).
  - *Chips.* `components/ui/info-chip.tsx` (`InfoChip`: icon, short label, optional quality tier, tooltip) is such a hover popover
    that also opens on keyboard focus (never on the focus a tap or click brings, which its click would undo), keeps focus on
    itself and stops its click, so it can sit inside a clickable card. It has any width, so it uses `TOUCH_HIT_CENTERED` (a
    centred 44x44 `::after`); its row adds `pointer-coarse:gap-x-3 pointer-coarse:gap-y-6` so neighbouring areas don't overlap.
  - *44 px.* An interactive control is at least 44x44 under `pointer-coarse:` (`size-11` / `min-h-11`; the small icons that must not
    grow use `lib/touchTarget.ts`'s `TOUCH_HIT_AREA`, an invisible `::after` that adds a 44 px tap area without moving the layout,
    as the Browse tile's Remove button does). Applied in Browse (hero Play and Previous/Pause/Next, header home link, search
    and clear, mini player, app menu, settings rows), the item page's ⋮ (`LibraryItemActionsMenu`'s `triggerClassName`; the
    card's ⋮ sits in a thumbnail corner and stays 28 px) and the info icons. A Browse tile has one tab stop for navigation:
    its title is plain caption text and the poster link is the single link (plus Remove / reveal when present).
  - *Hover-revealed buttons are always shown on touch.* A small icon button that is `opacity-0` until hover (the gallery tile's Set as thumbnail / favorite / Remove, the Save-to-gallery buttons in Frame matching, the AI Enhancement comparison and the frame picker, the artist/collection image Remove buttons, the select checkboxes on `LibraryCard` and `CollectionFolderTile`) gets `touchRevealedHitArea(size)` from `lib/touchTarget.ts`: `pointer-coarse:opacity-100` (touch has no hover; `pointer-coarse:disabled:opacity-50` keeps a disabled one dimmed) plus a 44 px `::after` whose inset is (44 - size) / 2 for the control's rendered size (16, 20, 24 or 26 px; add a literal entry for another size, Tailwind needs the full class). Unlike `TOUCH_HIT_AREA` it does not add `relative`: these controls are already `absolute`, and `pointer-coarse:relative` would override that. The mouse classes (`group-hover:`, `focus-visible:`) are untouched. A destructive one must not be a one-tap action: the artist dialog's image Delete (a 16 px button on a 72 px tile) opens an `AlertDialog` first, for every pointer type; since a controlled `AlertDialog` has no trigger, the dialog restores focus itself (Cancel/Escape to the tile's button, after a delete to the next control). Exceptions: `LibraryCard`'s ⋮ (28 px in the thumbnail corner), its Play overlay (the whole card already opens the item) and the Edit sequence "reserve a number here" strip (an 8 px row separator, no icon; reordering uses the row arrows), the Browse tile Remove and hero buttons (already 44 px), and the Browse scroller arrows (hidden on touch, rows swipe).
  - *`dvh`, not `vh`.* Screen-filling layouts (`AppLayout`, `ImmersiveLayout`, `Sidebar`, `ComparePlayPage`, the item page
    skeleton/player, Login, Connect, `DesktopGate`, `RouteError`) use `h-dvh` / `min-h-dvh` / `100dvh`: on a mobile browser `vh` is
    the *large* viewport, so the bottom of the page sat behind the URL bar. `dvh` equals `vh` where the browser chrome does not
    collapse (desktop, the Tauri webviews, the Android WebView). Dialog body caps (`max-h-[60vh]`) and Browse banners
    (`h-[50vh]`) deliberately stay `vh`. `lib/viewportUnits.test.ts` fails on `h-screen`, `min-h-screen` and `100vh`.
  - *Focus return resets.* `armFocusReturn()` drops an armed origin when a dialog opens with no fresh menu selection and no other dialog
    element in the DOM in any state (a stale origin from a dialog that never fired its close event); a chain, including a first
    dialog that is closed but still animating out, keeps it.
- **Mobile navigation** (`MobileNav`) is the new `components/ui/sheet.tsx` (Radix Dialog): modal dialog with a hidden title, focus
  trap, Escape, focus in on open and back to the toggle (a `SheetTrigger`, so it reports `aria-expanded`). Same width, side,
  backdrop, links and button names as the old overlay; navigation still closes it.
- **Compare tile**: `CompareListTile` shows the artist through `useArtistNameMask` with the item's reveal state (the uploader
  fallback stays unmasked, as on `LibraryCard`).
- **Dialogs and popovers are named**: every `DialogContent` has a `DialogDescription` (or `sr-only` text) so Radix logs no
  "Missing Description" warning, and every `PopoverContent` (role `dialog`) has an `aria-label`.

## `ImageViewer` (fullscreen, display-only)

`components/image-viewer/ImageViewer.tsx` is a generic fullscreen image viewer: raw Radix `Dialog` (no boxed card, no
overlay), black in both themes, `h-dvh`, actual size by default with a fit-to-screen toggle, body scroll locked by Radix. It imports nothing
feature-specific (no gallery, collection or artist types). Users: the Collections and Artists panels (read-only) and the
thumbnail gallery (`ThumbnailGalleryViewerDialog`, with `actions`) and the item page's Favorite thumbnails strip
(`FavoriteThumbnailsStrip`, read-only, without `actions`).

- **API:** `images: readonly ViewerImage[]` (`{ key, src, alt?, caption? }`), `initialIndex`, `open`, `onOpenChange`,
  `label` (the visually hidden `Dialog.Title`), and `actions?: (current, index) => ReactNode`, a slot in the bottom bar
  for per-image controls (the gallery's Set as thumbnail / favorite / Remove), `onInteractOutside` (Radix's, passed
  through; see the gallery below), and `loop?: boolean` (default `false`): wrap around the ends.
  The index is **uncontrolled** (`initialIndex`, applied on each open): callers only know where to start, and the viewer
  owns moving and clamping, so no caller re-implements "the list shrank under me".
- **Two display modes** (`mode`, plain `useState`): **"actual"**, the default, renders the `<img>` at its natural size
  in CSS pixels (`naturalWidth` x `naturalHeight`, not divided by `devicePixelRatio`, like a browser showing an image
  on its own), centred with `absolute inset-2 m-auto` and auto width/height, capped by `max-w/max-h-[calc(100%-1rem)]`
  (the 8 px inset), so a larger picture shrinks to fit with its aspect ratio and the element's box *is* the drawn
  picture. **"fit"** is the old markup: the `<img>` fills the stage with `object-contain`, enlarging a small picture.
  **State lifetime:** reset to "actual" whenever `open` turns true (adjusted during render, next to the `initialIndex`
  reset, no effect), kept across Previous/Next/swipe/loop, never persisted (no localStorage, no preference).
  **Visibility rule:** the toggle (top-right, `right-17`/`pointer-coarse:right-18`, 12 px left of Close, before it in Tab
  order; a `TooltipIconButton` labelled with the action, "Fit to screen" / "Actual size", no `aria-pressed`) renders only
  when `fitScale(stage, natural) > 1` (`geometry.ts`: min(stageW / natW, stageH / natH) after the inset): the stage
  is measured with a `ResizeObserver` on a callback-ref'd stage (window resize and rotation update it), the natural
  size is read at `load`; unknown sizes (still loading, 0 x 0, no `ResizeObserver`) mean no button. When the focused
  toggle unmounts (the next image is large or still loading) a stable ref cleanup moves focus to the viewer, not
  `<body>`.
- **Behaviour:** Esc, Close and a click on the background close. In "fit" that is the stage or the image's letterbox
  bars (`isOnContainedPicture` works out the drawn picture from the natural size); in "actual" the image box equals
  the picture, so any click on the `<img>` is on the picture and only the stage itself closes. A click on the picture
  never closes, and a click within 400 ms of a swipe is ignored in both modes. With more than one image, Previous/Next buttons, ←/→ (only when focus is not in a text field; handled on the viewer, plus a document listener for when focus has fallen to `<body>`, e.g. a focused action button got disabled, so a key pressed in a dialog above the viewer never moves it) and a
  one-finger horizontal swipe (`swipe.ts`: ≥ 50 px and |dx| > 2·|dy|; a second pointer cancels it; the stage is
  `touch-action: pan-y pinch-zoom`) move. By default the index is clamped and the arrow at an end is hidden; with `loop`
  (and 2+ images) one step from either end wraps to the other for the buttons, keys and swipe alike (`stepIndex`), both
  arrows stay visible, and the preloaded neighbours are the wrapped ones. **Only the thumbnail gallery's wrapper passes
  `loop`**: the Collections/Artists panels and the Favorite thumbnails strip stay clamped. A shrinking list is always
  clamped, never wrapped (deleting the last image shows the new last one). Neighbours are preloaded. Each image has its own loading /
  error state (keyed by `ViewerImage.key`). A shrinking list clamps the index during render; an empty list closes it.
  Focus goes to the viewer itself on open (no tooltip flash) and back to the opener on close; when the opener has gone
  (a removed gallery tile) to the grid / table region it was in (`focusRegionOf`, remembered at open, focused through
  `focusFirst` from `lib/focusReturn`), then `<main>`; it carries `data-slot="dialog-content"` so `lib/focusReturn` treats it as part of a dialog chain. Chrome
  buttons are 40 px, 44 px under `pointer-coarse:`; transitions honour `motion-reduce`.
- **The thumbnail gallery as a user.** `ThumbnailGalleryViewerDialog` is a thin wrapper: it maps the displayed gallery
  list to `ViewerImage`s (key = row id, `src` = `imageUrl(imagePath)`, the original file; caption = size and frame time,
  the counter being the viewer's own), passes `loop` (browsing a gallery goes round), the generic label "Thumbnail
  gallery" (the item title can be private) and
  fills `actions` with Set as thumbnail / favorite / Remove (32 px with a mouse, 44 px under `pointer-coarse:`; the icon
  ones are `TooltipIconButton`s). Remove opens the **parent's** confirm `AlertDialog`, portaled outside the viewer. With
  a mouse the confirm is the top Radix layer, so it alone gets Esc and outside clicks; but on touch Radix judges a tap
  outside only at its `click`, when the confirm the tap just closed is already unmounted, so the viewer would read that
  tap as outside and close. The wrapper therefore passes `onInteractOutside={(e) => e.preventDefault()}` (the viewer is
  fullscreen, so "outside" is only ever another layer). Tests: `ThumbnailGalleryViewerDialog.test.tsx`, including an
  integration with the real `ThumbnailGalleryDialog`.
- **Gallery tiles are keyboard buttons.** Outside manage mode a tile's `<img>` is its "view" control, the same pattern as
  `BlurredThumbnail`'s `onActivate` (the image itself, so its `aspect-video object-cover` box and lazy loading stay):
  `role="button"`, `tabIndex=0`, an index-based name "View thumbnail N" (never the item's title), Enter / Space (default
  prevented, so Space doesn't scroll the dialog) open the viewer at that index exactly like a click. Tab order per tile:
  the image, then its hover buttons (revealed on focus). The focus ring is an outline with a negative offset
  (`focus-visible:outline-3 -outline-offset-3 outline-ring/80`): drawn on top of the picture and inside its box, so the
  tile's `overflow-hidden` doesn't clip it (an inset box-shadow would sit under the image). A click focuses the image
  first (`preventScroll`), because a tap or Safari's click doesn't, and the viewer returns focus to whatever was
  focused when it opened. The gallery's own raw `DialogPrimitive.Content` carries the shared focus-return wiring
  (`data-slot="dialog-content"`, `armFocusReturn` on open, `restoreFocusAfterDialog` on close): without it the menu origin of
  "View Gallery…" stayed pending, and a tile opened within 1.5 s of choosing it sent focus back to the ⋮ trigger behind the
  gallery. Manage mode is unchanged (the tile is a `role="checkbox"`; the image is not focusable). The handlers are made
  inside the memoized tile from its own props, so a selection change still re-renders only the changed tiles.
- **The item page's favorites strip as a user (read-only).** `FavoriteThumbnailsStrip` (rendered by
  `LibraryItemDetail` above "More from this collection", so the admin and Browse item pages both have it) is the
  viewer's second gallery consumer and passes no `actions`. It takes the page's `locked` (blurred, privacy not ignored,
  not revealed) and calls `useThumbnailGallery(id, galleryCount > 0 && !locked)`, so a locked item or one without
  gallery images makes no request; the same gate is applied to what it renders, since the query cache keeps the last
  answer. It filters to favorites with `applyGalleryView(…, DEFAULT_GALLERY_SORT, …, "favorites")` (the gallery
  dialog's starting order, `lib/thumbnailGalleryView.ts`) and renders nothing (no heading, no skeleton) while loading,
  on error or with no favorites. Tiles are `<button>`s (`w-36`, `sm:w-40` like the siblings strip, 16:9) with a
  `ResizedImage` over the gallery's `[320, 480, 720]` widths and `sizes="(min-width: 640px) 160px, 144px"`, generic
  names ("Favorite thumbnail 2 of 5") and a focus ring drawn inside the tile (`HorizontalScroller` clips outside its
  track). Its open state is the tapped index; when the strip stops being visible (the item locks, the last favorite
  goes) the index is reset during render, so the viewer closes and doesn't come back with the strip. Freshness comes
  from the gallery mutations' existing invalidation (the gallery key, plus the library key for `galleryCount` on
  add/remove). The caption ("1280×720 — frame at 0:12.345") is `galleryImageCaption` in `lib/thumbnailGalleryView.ts`,
  used by both the gallery's wrapper and the strip so they can't drift. A backend `favoriteCount` on the item would
  save the request for items with gallery images but no favorites; not added (yet).
- **Deliberately not:** zoom/pan (the size toggle is the only size control, with no keyboard shortcut), slideshow, downloads, or fetching another size: the caller passes the
  largest `src` it has (`collectionLargestCoverUrl` for a cover: original tier, then medium, then small; the artist's
  single capped tier).
- **Privacy is the caller's job.** The viewer shows whatever it is given unblurred, so callers pass an image only while
  it is not blurred or is revealed, and close the viewer when that stops (the panels derive `open` from the selection id
  and that state, so a re-blur, a selection change or a closed panel closes it in the same render). `label`, `alt` and
  `caption` must never contain an unmasked private name.
- **Entry points on the panels (the click rule).** An image that is **not blurred** (privacy off, or the collection/artist
  not private) opens the viewer itself: the panels pass `onActivate` to `BlurredThumbnail`, which then makes the `<img>`
  a button (`role="button"`, `tabIndex=0`, name "View image", Enter/Space, `cursor-zoom-in`; same pattern as its reveal
  toggle, so the image's box and `object-fit` don't change). Its keyboard focus ring goes on the parent through the
  same `[data-reveal-focus]` attribute as the reveal toggle (an outline on the image would be clipped by the
  `overflow-hidden` box or caught in a `muted` grayscale filter); a stable ref callback clears that mark when the
  `<img>` unmounts, since a focused image replaced by a new `src` (another selection) fires no blur. The whole image is the touch target, so no extra 44 px
  work is needed. `onActivate` is ignored while `blurred`, even revealed: there a click keeps hiding the image again,
  so a private image is never opened by a stray click. For a **blurred** image that is revealed, the entry is
  `ViewImageButton` (same folder), a 24 px dark circle in the image box's corner (the box is `relative`; a 10 px offset
  keeps its 44 px `touchHitArea(24)` inside an `overflow-hidden` box), labelled "View image", `stopPropagation` so the
  image's own hide click is untouched; it is not rendered for a non-blurred image. Its `compact` variant, used only
  by the Artists panel's small "Other images" tiles (about 72 px, where the 10 px inset put the button near the
  middle), is 20 px and 4 px from the corner with a mouse (the 3 px focus ring still fits inside the box); under
  `pointer-coarse:` it keeps the regular 24 px and 10 px inset, so its 44 px tap area stays inside the tile. The main
  artist image and the Collections panel use the regular button.

  | Image state | Click on the image | Corner "View image" button |
  | --- | --- | --- |
  | Not blurred (privacy off, or not private) | opens the viewer | not rendered |
  | Blurred, hidden | reveals | not rendered |
  | Blurred, revealed | hides again (closes an open viewer) | shown, opens the viewer |
- **Loading:** imported statically by the Collections and Artists pages and by the thumbnail gallery dialog (Library item
  actions), all of which load with their route-lazy pages, so it is not on the startup path (same as the other
  fullscreen dialogs).

## Library Showcase view

The fourth Library view (`libraryView` = `showcase`; `LibraryShowcaseView` and `LibraryShowcaseCard`): one large card per row with the item's thumbnail and a 4×2 mosaic of its gallery images. Decisions:

- **The previews ride along on the list, on request, and the view always pages.** `GET /api/library?include=galleryPreview` adds a `galleryPreview` (up to 8 images of the set it shows, plus the set's size) to each item that has a gallery image to preview, instead of a separate batch endpoint the card would call per page. The server **requires `page`** with it (`400` otherwise) and **clamps `pageSize` to 200** (a larger value is cut down, not rejected; lists without `include` are not capped): pagination is off by default, so an unpaged list with previews, or one with a huge `pageSize`, would carry them for the whole library (thousands of items, up to 8 images each) and run the grouped query over every id. The Showcase view therefore always requests `page` and `pageSize=50` itself, whatever the Library pagination setting says, and always shows the pagination footer; the setting itself is not touched and the cog disables its control while Showcase is chosen. A batch endpoint would add a second round trip per page and a loading state per card for no gain: the list already batch-loads tags, counts and download ids the same way (`ItemResponder`).
- **One grouped query.** `ThumbnailGalleryRepo.PreviewsByLibraryItemIDs` loads the previews of the page's ids with window functions (`MAX(is_favorite) OVER`, `COUNT(*) OVER`, `ROW_NUMBER() OVER`, in chunks of `inChunkSize` ids), next to `CountsByLibraryItemIDs`. It joins `library` to leave out the linked current thumbnail (`t.id IS NOT l.thumbnail_gallery_id`, NULL-safe because the link is usually NULL) before the favorites rule, so the next image takes its place and `Total` excludes it; no pixels or hashes are compared and old items are not backfilled. The favorites-or-all rule and the order (frame time ascending, untimed last, ties by id) are the gallery dialog's default view (`applyGalleryView`, `frame-time-saved` ascending); the SQL and `applyGalleryView` are separate implementations pinned by tests on both sides. `ItemResponder.ResponsesWithGalleryPreview` is the only caller, so without `include` the response is byte-identical to before and no query is added. The field is omitted (not `null`) on items with no image to preview; the card tells "no gallery" from "only the current thumbnail" by `galleryCount`, which still counts every image.
- **Cache.** `include` is part of the library query key, so a Showcase page never shares an entry with the other views. Gallery saves and removals already invalidate the whole `["library"]` prefix; favorite toggles change no `galleryCount`, so they additionally invalidate the lists that include previews (`invalidateFavoriteCaches`). `sameItem` compares `galleryPreview` by its ids, paths, sizes, frame times, favorite flags and total (never by identity), so a refetch re-renders only a card whose gallery changed.
- **Layout and windowing.** The wide card (≥ 900 px of the card's own width, a container query, not the window's) is a fixed 304 px tall; the stacked card derives its mosaic height from the container width (`cqw`), and a card without a mosaic (no gallery, a ghost) reserves the same height, so stacked rows are all equal too and the windowed grid's measured heights never jump. The `showcase` column preset windows with a threshold of 0 (the default threshold is 200, above one page's 50).
- **Privacy.** A locked item (blurred, not revealed) renders neutral placeholders for the tiles and requests no gallery image; the "+N" cell and the tiles are inert until the item is revealed, because the viewer and the gallery dialog would fetch private images. The same rule as the item page's `FavoriteThumbnailsStrip`.
- **Scope cuts for the first version:** no display-**Mode** handling (the card ignores Manage/Details), no chips or extra fields, no per-tile actions.

## Library return position

Coming back from an item page keeps the page number and the scroll position, in every view.

- **The page is in the URL** (`?page=`, `hooks/useLibraryPage`), written with `replace`. While the Library is mounted, a changed
  filter, search, folder or sort returns to page 1 (the hook compares a key, as `usePageState` does, which the System log still
  uses); on mount the URL's page stands. The sort is not in the URL and its saved default can arrive after mount, so the key only
  counts once the sort is ready. The URL is rewritten from the router's current location, so a navigation made in the same click
  (the Filters dialog sets sort and filters together) is not undone.
- **Scroll positions are in memory only** (`LibraryReturnProvider` in `AppLayout`, keyed by history entry), never persisted,
  and hold a scroll offset plus the key or row id of the item at the top, never a title or name. The item is the anchor because a
  raw pixel offset is wrong where row heights are estimates (windowed lists, and the cards' `content-visibility`), and after the
  window or the list changed. The raw offset is the fallback when the item is gone.
- **Only a return from an item page restores** (`hooks/useLibraryReturn`): browser Back to the entry that was left, or a back link
  carrying `state.restoreKey`. `useNavigateFromHere` records the entry as `state.fromKey`, and the item page and its strip tiles
  pass it on. The sidebar link goes to the same URL without it (and with `state.startAtTop`, for a click while the Library is
  already open).
- **The list owns it** (`hooks/useScrollMemory`): `ResponsiveGrid` and `DataTable` take an optional `scrollMemory`, save when they
  unmount (a parent's layout cleanup runs with its DOM still attached) and restore once the items are rendered, correcting frame by
  frame until the anchor stops moving (a windowed list is first scrolled to the virtualizer's offset for that item). Any wheel,
  touch, pointer or key input, or a changed `resetKey`, ends it. `ResponsiveGrid` anchors on its cells by position, so with
  `scrollMemory` a cell must render one element.

## `ResponsiveGrid`

`components/responsive-grid/` is a generic grid that owns its scroll region. The Library grid, the Folders view and the thumbnail gallery dialog use it. It knows nothing about cards.

- **Props.** `items`, `getKey(item, index)` and `renderItem(item, index)` (the item type may be a union: the Folders view passes folder nodes followed by library items and `renderItem` decides; keys must be unique across the whole list, so it prefixes them by kind). `columns` names a preset or is a preset object (the Library passes `LIBRARY_PRESETS[size]`). `resetKey` sends the region back to the top when it changes (`useScrollTopOnChange`: compared on every render, not on mount). `loading` (with `skeletonCount` / `renderSkeleton`, default three `aspect-video` skeletons), `error` and `empty` are shown inside the region instead of the cells, with the precedence loading, error, empty, items. `gridClassName` is appended to the preset's classes (the Library adds `group/lib-grid`), `scrollTestId` and `className` go on the region. `virtualize` (default off) and `virtualizeThreshold` / `estimateRowHeight` opt in to windowing, see below.
- **Scroll-region ownership.** `ResponsiveGrid` renders the one `overflow-y-auto` div (`-my-1 -ml-1 -mr-2 py-1 pl-1 pr-2 [scrollbar-gutter:stable]`, `min-h-0 flex-1`, so its parent must be a flex column with a height) and nothing else: no header, no footer. `LibraryScrollView` is only the `flex min-h-0 flex-1 flex-col gap-4` column that puts the Folders breadcrumb above it and `LibraryPagination` below it. Nothing nests a second scroller inside.
- **Keeping the place** (`useKeepPlace`). When the column count changes (a card size step or a breakpoint), the item that was at the top of the region is scrolled back to the top and corrected frame by frame until it stops moving (windowed: `scrollToIndex` on its row first). The item is remembered until the next wheel, touch, pointer or key input in the region, not re-read from the app's own scrolls, so dragging the slider does not drift. A changed `resetKey` forgets it.
- **Column presets** (`columns.ts`): `library` (2 / 3 / 4 columns, 16px gap: the Library grid and Folders view) and `gallery` (2 / 4 / 6, 12px gap: the thumbnail gallery dialog) and `showcase` (one column, 16px gap: the Showcase view, which windows even one page of 50 with `virtualizeThreshold={0}`). Each carries the Tailwind class string **and** the breakpoint table (`[{ minWidth: 0, columns: 2 }, { minWidth: 640, ... }, { minWidth: 1024, ... }]`, Tailwind's `sm` / `lg`, viewport-based). The classes are what the browser lays out today and have to be written out literally for Tailwind's scanner; the table is what a JS column-count calculation (a windowed grid needs the count to compute rows) will read. `columns.test.ts` parses the class string and fails if the two drift. `columnsAtWidth` reads the table.
- **The selecting invariant.** Starting or clearing a selection re-renders no card. `ResponsiveGrid` builds the cells in a `useMemo` over `items`, `getKey` and `renderItem` (callers keep `renderItem` stable) and hands them as `children` to the optional `gridComponent`. The Library's `LibraryCardGrid` subscribes to `useSelectionActive()` and sets `data-selecting` on the grid element; since it passes `children` through untouched, only that wrapper re-renders. Folder tiles subscribe to the flag themselves (their checkbox shows while selecting), so they re-render once per start/clear, as before the grid existed. Render-count tests: `LibraryCardsProvider.test.tsx` (goes through `ResponsiveGrid`), `LibraryFolderView.renderCounts.test.tsx`, `ResponsiveGrid.test.tsx`.
- **The thumbnail gallery as a user.** `ThumbnailGalleryDialog` (a fullscreen raw Radix dialog) puts the grid in a `flex min-h-0 flex-1 flex-col p-4` wrapper, which keeps the dialog's 16px of outer spacing: the region's negative margins cancel its own padding, so the tiles sit exactly where they did and only the scrollbar moves (8px in from the dialog's edge, in a stable gutter). It passes the `gallery` preset, `skeletonCount={4}`, the two empty messages as `empty` (nothing saved yet, or nothing matches the filter), `items` = the displayed (filtered, then sorted) list, `getKey` = the image id and `resetKey` = sort, direction and filter. `virtualize` is **off**: measured at 50 to 1,000 images (table in *Gallery windowing, measured* below), the plain grid opens in 0.76 s at 500 images and scrolls better than the windowed one. The tile is `ThumbnailGalleryTile`, a `memo` component taking primitives plus stable callbacks (`onSelect` reads the latest list and selection through a ref); `renderItem` is a `useCallback` over the manage mode, the selected set and the apply-pending flag, so a selection change rebuilds the cells but re-renders only the tiles whose `selected` changed (`ThumbnailGalleryDialog.test.tsx` counts renders). `TILE_SIZES` (the tiles' `srcset` `sizes`) is the viewport minus 32px of padding, a 15px scrollbar gutter and the gaps, divided by the columns (`100vw - 107px` / 6, `- 83px` / 4, `- 59px` / 2). The viewer indexes into the same displayed list the grid gets.
- **Gallery windowing, measured (decision: `virtualize` stays off).** Measured in the dev container with galleries of 50 to 1,000 generated 1280x720 JPEGs (ghost items filled through `POST /api/library/:id/thumbnail/gallery`), in the browser pane with `performance.now()` plus two `requestAnimationFrame`s, on a fresh page load per size:

  | Images | Mode | Open to painted grid | DOM nodes | Select all | Clear |
  |---|---|---|---|---|---|
  | 50 | plain | about 0.2 s (0.4 s cold, with the fetch) | 1,032 | 57 ms | 45 ms |
  | 200 | plain (the threshold) | 0.38 s | 4,017 | 83 ms | 76 ms |
  | 500 | plain | 0.76 s | 9,987 | 198 ms | 154 ms |
  | 500 | `virtualize` | about 0.15 s plus the fetch | 1,126 | 52 ms | 49 ms |
  | 1,000 | plain | 1.45 s | 19,937 | 428 ms | 306 ms |
  | 1,000 | `virtualize` | about 0.15 s plus the fetch (0.6 s) | 1,126 | 75 ms | 61 ms |

  Scrolling (a 90-frame programmatic sweep over the whole grid, median frame time): with the images already loaded the plain grid at 500 is smooth (7 ms, no frame over 33 ms) and the windowed one is not (25 ms, 10 frames over 33 ms: rows are mounted while scrolling); a first sweep is bound by the server resizing and the browser decoding the images, so it is slow in both modes (plain 41 ms, windowed 27 ms at 500). **Off, because** at 500 images (the most a hand-saved gallery plausibly reaches) the dialog opens in under a second and select all is not janky, and windowing makes warm scrolling worse; 1,000 images take about 1.5 s to open, which is not a realistic gallery. If a 1,000-image gallery ever matters, add `virtualize` to the dialog's grid (ranges and select all work on ids and the viewer indexes the full list, so they should carry over), check shift-click, select all, the viewer's next/prev and the kept-rows logic in the windowed grid, then re-measure.
- **Windowing (`virtualize`).** A page's choice, never a user setting (the Library grid and the Folders view pass it; `DataTable` has the same opt-in, see [List tables](#list-tables-datatable)). It takes effect only when `virtualize` is set **and** there are more than `VIRTUALIZE_THRESHOLD` (200, or the `virtualizeThreshold` prop; the constant lives in `lib/windowing.ts` and `DataTable` shares it) items; otherwise the grid is exactly the plain DOM grid above (same markup, same render counts, nothing windowed is even mounted), so a small library, a small folder, or pagination on at a page size under 200 sees no change. `WindowedCells.tsx` does the work with `@tanstack/react-virtual` (`useVirtualizer`, pinned to 3.15.4) over **rows**:
  - *Rows.* The memoized cells array is chunked into rows of `columns` cells (`cells.slice(row * columns, ...)`, so a row hands React the same elements and a cell whose row stays mounted does not re-render; `renderItem` runs once per item when `items` changes, never while scrolling). A row is its own grid carrying the preset's class string (the same column rule and `gap-4` as the plain grid, so cells stretch to the row's tallest cell, folder tiles and cards in one row included) and is positioned absolutely (`translateY`) inside a `relative` container whose height is the total of all rows. The row gap is the virtualizer's `gap` (the preset's, 16px), the 4px region padding is its `scrollMargin`, so the content is where it is in the plain grid. Overscan is 3 rows.
  - *Columns.* The count comes from the preset's breakpoint table through `matchMedia` (`useColumnCount`, `useSyncExternalStore`), not `innerWidth` (which counts the scrollbar and differs from a media query). The queries are in `rem` (`(min-width: 40rem)`) because Tailwind 4's `sm` / `lg` are, so the count equals the CSS even when the user's default font size is not 16px. When a breakpoint is crossed the first visible item is kept: the row index is converted to the new column count and scrolled to (not the old pixel offset).
  - *Heights.* Rows are measured (`measureElement`, ResizeObserver, the border box) because cards are not one height (titles wrap, tags, the ghost strip); a row not yet measured counts as the mean of the rows measured so far, or the preset's `estimateRowHeight` (280 for `library`, the card's `contain-intrinsic-size`; override with the prop) before there is one. The mean matters: a real row follows the column width (about 237px at 4 columns, the thumbnail is 16:9), so a constant 280 made the total height shrink as the user scrolled into new rows. (The plain grid has the opposite quirk: cards never rendered keep `contain-intrinsic-size`, so its total height starts too large and the scrollbar rescales as cards are first shown; the windowed grid's total is the real one.) A row is keyed by its first cell's key and the measurements are cached by that key, so a refetch with the same items keeps them and the rows' DOM nodes. The scrollbar can still move a little while rows far from the viewport are measured for the first time (their estimate was off); rows near the viewport are measured before they are seen.
  - *`gridComponent` in windowed mode.* The wrapper receives `windowed`, `style` (the total height) and `className` = `relative w-full` plus `gridClassName`, **without** the column rule (the rows carry it), and the mounted rows as `children`. It must put all of them on one element and pass `children` through; the Library's `LibraryCardGrid` still only adds `data-selecting`, so starting or clearing a selection still re-renders no card. The scroll region and `data-focus-region` are unchanged (the virtualizer scrolls that element), `resetKey` still sends it to the top (the virtualizer is told in the same commit, not on mount).
  - *`content-visibility`.* Cards skip rendering off screen with `content-visibility: auto` and report only their `contain-intrinsic-size` (280px) meanwhile, so an overscan row would be measured at the estimate and then jump when it comes into view. The windowed container turns it off for `[data-slot=card]` (one class on the container; plain mode keeps it).
  - *Kept mounted.* `rangeExtractor` (the shared `withKeptRows` of `lib/windowing.ts`, which the table uses too) adds the row holding `document.activeElement` and the rows holding an element `lib/focusReturn` knows (`focusReturnElements()`: the armed dialog origin, the item a menu has just selected, the last right-click target), whatever the scroll position, in item order. So a card with keyboard focus keeps it while the wheel scrolls, and a dialog opened from a card's ⋮ can still give focus back after the user scrolled away.
  - *Trade-offs (decided).* Only the mounted cells exist: **browser find-in-page (Ctrl+F) cannot find items outside the window** (it could before, thanks to `content-visibility: auto`; the Library's own search covers it), and Tab and screen readers meet only the mounted cells (about 4 x (rows in view + 6)), so Tab past the last mounted cell goes to the next focusable element after the grid (the footer), not to the next, not yet mounted, card. Nothing claims otherwise: there is no `role=grid` (that would need its keyboard model), no `aria-rowcount`, the mounted cells are in item order in the DOM. Select all and the selection work on ids and items, never on the DOM. jsdom has no layout, so tests of a windowed grid install `src/test/layoutMock.ts` (matchMedia, element sizes, ResizeObserver, scrolling).
  - *Bundle.* The library is its own on-demand group, `vendor-virtual` (`includeDependenciesRecursively: false`), in the `DENYLIST` of `scripts/check-bundle.mjs`, so it loads with the Library route chunk and not on the startup path.

## List tables (`DataTable`)

`components/data-table/` is the shared list-table component; `TagsPage` is the reference migration and `ArtistsPage` (the table beside its `CollapsiblePanel`, passing
`className="overflow-hidden"`) is on it too, as is `SubscriptionsPage` — the reference for **interactive cells** (a `Switch` and a
hover-popover button inside rows) and for the **stable-handler rule** below. `ThumbnailEnhancementPage` (AI Enhancement history) is the
reference for **controlled (server-side) mode**: the server filters and pages, so the page owns the search / filter / page
state, feeds `rows` (the current page) and `pagination`, and clears its own selection when any of them changes, while
`DataTable` debounces the search box and renders the footer. `HistoryPage`, `LogsPage` (a page-owned status Select next to the
table's own search, via `resetKey`) and `FrameMatchingPage` (no search at all) are client-mode pages as well. The Backup page's
`BackupHistoryTable` is the reference for a table **embedded in a card** rather than filling a page column: controlled mode with
no `pagination` or `search`, `className="gap-4"` (tailwind-merge lets it beat the default `gap-6`) and a `containerClassName` equal
to the plain `Table` default (`relative w-full overflow-x-auto`, no border, no `h-full`) so the card keeps its height; the
toolbar is the `toolbar` slot and the context menu is built from the rows it was opened on (file actions only for one backup that has a file).
The Settings cards follow the same recipe with no toolbar at all: `SessionsCard` and `ServersSection` pass `className="gap-0"`
and the card's own `containerClassName="relative max-h-80 w-full overflow-auto"` (controlled mode, `selection="none"`), keep the surrounding
buttons outside the table, and list the cell dependencies (`isPending`, the active profile id) in the `columns` memo; `ServersSection`'s
`empty` node replaces the whole table, header included. **Dialogs**: `EligibleItemsDialog` (controlled, all rows on one page via a single-page `pagination` config so the footer shows "N items · M selected"),
`KnownItemsDialog` (client mode, 20 per page, `resetKey` = the subscription id) and `StrayFilesRow` (client mode, 50 per page,
`resetKey` bumped by every scan) put the table in the dialog with `className="gap-4"` (the dialog's own
spacing instead of `gap-6`), the action buttons in the `toolbar` slot and the bordered box in `regionClassName`: a fixed
`h-[60vh] flex-none overflow-hidden rounded-md border` (Known items, so the dialog never resizes between loading / empty /
loaded) or a capped `flex max-h-[60vh] flex-col overflow-hidden rounded-md border` (Eligible) with `containerClassName="min-h-0 flex-1
overflow-auto"`, and the skeletons come from `loadingContent`. A box whose parent has no definite height (the Stray files
dialog, only a `max-h`) must be a flex column all the way down (`min-h-0 flex-1` at every level) because `h-full` would resolve to
`auto` there and the table would be clipped instead of scrolling.
**The component owns**
the table chrome and the interaction logic that used to be copy-pasted per page: the column model, alignment, widths and
scroll, the checkbox/radio column, click / ctrl / shift / drag selection (`useTableSelection`, on top of a *controlled*
`useIdSelection` the page passes as `selectionState`, so its toolbar reads the same state), the context menu (including
the Radix remount-key workaround), the debounced search box, the pagination footer (`TablePagination`), and the
loading / error / empty states. **The page owns** the data: fetching, filtering, slicing the current page (`rows` is only
the visible page), resetting the page/selection when the search changes, and what the actions do. It is generic over the
row type and the id type (number or string).

- **Columns** (`ColumnDef<T>`): `key`, `header`, `cell(row)` (any React), `type` (text/number/date/status/icon/switch),
  optional `align`, `width`, `minWidth`, `flex`, `wrap`, `tooltip`, `tooltipText`, `headerClassName`, `cellClassName`. The `type` presets enforce the repo's
  alignment rule for header and cells alike: date/status/switch/icon centre, number right, text left; `align` overrides.
  `icon` cells are wrapped in a flex box so bare (display:block) SVGs centre without `mx-auto`.
- **Selection** (`"multi" | "single" | "none"`): the selection column is generated (default 32px, `selectionColumn` to
  tweak). `multi` = checkboxes + select-all, plain click selects one row, ctrl/cmd toggles, shift ranges, mouse-drag ranges
  (window-level mouseup). `single` = radios inside a `radiogroup` wrapping the content region, a click selects only that
  row, no drag/shift/ctrl. Right-clicking an unselected row replaces the selection with it; right-clicking a selected
  row keeps a multi-selection; the header/empty area opens nothing.
  **`isRowSelectable?: (row) => boolean`** (default: all rows): a row that returns false keeps its place but cannot be
  selected (Import: files already imported). Its checkbox / radio is disabled; the row gets no mouse-down / mouse-enter
  handlers, so a click, ctrl/cmd click or a press that would start a drag does nothing, and `rangeIds` (shift ranges and drags)
  filters it out, so a range across it selects the selectable rows around it. Select-all, the header checkbox's checked /
  indeterminate state, the footer's "· N selected" and the toolbar slot's `selectedRows` consider only the selectable rows of
  the page (a stale selected id of a row that became unselectable is not drawn as selected and not counted). A right-click on
  it leaves the selection alone and the context menu acts on that row only. `onRowClick` / `onRowDoubleClick` still fire. The
  flag reaches the memoized row as the primitive `canSelect`, so a page's inline predicate re-renders only rows whose result
  changed. Dimming it is the page's job (`rowClassName`).
- **Interactive cells**: a mouse-down / click / double-click on `button, a[href], input, select, textarea, label`,
  the `switch`/`checkbox`/`radio`/`combobox`/`menuitem` roles or anything inside `[data-no-row-select]`
  (`INTERACTIVE_SELECTOR`) is left to that element: it doesn't select the row, start a drag or fire
  `onRowClick`/`onRowDoubleClick`. Put `data-no-row-select` on a custom interactive cell that matches none of those.
  Events that reach the row through a React portal (a popover or dialog rendered from a cell) are ignored too. The
  context-menu handler is unaffected.
- **Per-row editable state** (reference: `ImportPage`): a cell that holds an input must not make the page re-render per keystroke,
  and `columns` must not close over changing state (it would re-render every row). The pattern: the page keeps a **ref map**
  keyed by row id (`useState(() => new Map())`, never changed through a setter) and the input is a small cell component that
  keeps its text in its own `useState`, initialised from the map and writing every change back to it. Typing re-renders that
  input only, the text survives the row unmounting (paging, sorting, hiding) because the next mount reads the map again, and
  the page's action (`importOne`) reads the value from the map. The flags that do change on events (Importing / Imported) and
  the page's handler (wrapped in `useEvent`) reach the cells through a small **context** whose value is memoized on those
  flags, so only the cells that consume it re-render, on import events and never while typing; `columns` is a module-level
  constant. `ImportPage.table.test.tsx` pins it with render counters (the page, a row's cells, each input).
- **Rendering cost**: rows are `React.memo`'d (`DataTableRow`) and take only primitives and stable handlers (the
  page's `onRowClick`, `contextMenu` etc. go through `useEvent`, so inline lambdas are fine), so a click or drag
  re-renders only the rows whose `selected` flag changed; a drag that doesn't change the range skips the update
  entirely. **Pages must `useMemo` their `columns`** (deps = whatever the cells close over) or define them at module
  level: a new array identity re-renders every row and cell on every page render. The context-menu items are built
  lazily, only while the menu is open, so the `contextMenu` builder may do real work. **Stable-handler rule**: a cell must
  not read changing page state through a closure — the memoized `columns` would keep serving the old value. Route what a
  cell calls through a handler with a stable identity and list exactly that handler in the `useMemo` deps
  (`SubscriptionsPage`: `toggleEnabled` is a `useCallback` over the update mutation's `mutate`, which TanStack Query v5
  keeps stable; if a callback can't be made stable, go through a ref / `useEvent`). `SubscriptionsPage.table.test.tsx`
  has a test that the Enabled switch calls the *current* mutation after a re-render.
- **Widths**: every column has a width, `width ?? DEFAULT_WIDTH_BY_TYPE[type ?? "text"]` (text 200, number 110, date 180, status
  130, icon 64, switch 96 px; the selection column stays 32), never below its `minWidth` (default 48). **Every** table is
  `table-layout: fixed` with a `<colgroup>` giving each real column its exact width, `width: 100%` and a `min-width` equal to the
  sum of the columns (+ selection column), so a container narrower than the sum scrolls horizontally inside the single scroll
  container (the sticky header scrolls with it). There is no auto layout and no "last column absorbs the slack" any more.
  **Filler column**: when no column is `flex`, `DataTable` appends an empty, `aria-hidden` column (a `<col>` without width, a
  `<th>` and a `<td>` per row with no padding) that takes all the spare width, so the real columns keep their exact widths while
  row borders, the hover / selected highlight and the header background still span the table; it is 0 wide when the columns
  already fill the container. It is not selectable, sortable, hideable or tooltipped, and a click on it is a click on the row.
  **`flex: true`** is an explicit opt-in: such a column gets no colgroup width, its width is only its minimum in the sum, it
  absorbs the spare width and the table then has no filler. The flex columns have no colgroup width, so several of them split the
  spare width **equally**, not in proportion to their `width`; a flex column's `width` counts toward the table's minimum width
  (when the columns do not fit the container the table scrolls) but is only guaranteed as a floor when it is the table's single
  flex column, so use **one flex column per table**. Tables with `flex` today: Sessions (Device), Backup history (Contents),
  Logs (Title, `width: 280`), History (Title, `width: 280`) and AI Enhancement history (Item, `width: 200`). **Clipping**: header and body cells are
  `overflow-hidden text-ellipsis whitespace-nowrap` (a sortable header truncates its label and keeps the arrow), so width comes
  from the column, never from `max-w-*` / `w-*` hints inside cells (an inner `<p className="truncate">` is fine). `wrap: true`
  lets one column's cells wrap onto several lines instead (the row grows; long words break) and gives it no tooltip.
- **Overflow tooltip** (`useOverflowTooltip`): one tooltip per table, not per cell. A delegated `pointerover` listener on the
  body finds the cell under the pointer (cells carry `data-col`), and only on entering it checks whether the text is cut off
  (`scrollWidth > clientWidth` on the cell **or** any descendant, since many cells truncate in an inner block); then, after the
  app's usual tooltip delay (200 ms), it shows the existing `Tooltip` with the cell's `innerText` (two-line cells stay two
  lines) or `tooltipText(row)`. The anchor is a fixed, pointer-less box over the cell portaled to `document.body` (a dialog's
  transform would otherwise displace it). Never for the selection column, `icon` / `switch` columns, the filler, `wrap`
  columns or `tooltip: false` columns. **Controls in the cell**: a cell that also holds a control (`TOOLTIP_BLOCKING_SELECTOR`:
  button, input, select, textarea, label, the switch / checkbox / radio / combobox / menuitem roles, `[data-no-row-select]`;
  plain links are not controls) still shows the tooltip, but not while the pointer is over a control or inside one: the
  hook remembers whether the pointer is on a control as well as which cell it is in, so moving from the text onto a button
  closes it, moving back measures again, and moving between two controls does nothing. The text is the cell's own text
  **without the text of its controls** (`textOutsideControls`: a tree walk over the text nodes, skipping control subtrees,
  SVGs and `display: none`, one line per block ancestor and per `<br>`, whitespace collapsed; it replaces `innerText`, which
  cannot leave anything out and does not exist in jsdom), so a button label never ends up in the tooltip, and a cell with only
  controls shows none. A long value inside a control (an input) does not make the cell count as cut off. `tooltipText(row)` still
  replaces the computed text. It closes on mouse down (and stays
  off until the button is released, so drag selection is quiet), scroll, context menu, Escape and pointer leave, and never stops
  or alters an event, so selection, drags, shift/ctrl clicks and the context menu are untouched. Keyboard-only use is not covered.
  **Headers** use the same hook: the listener is also on the `thead` and finds `th[data-col]` (the selection column and the filler
  have none), with the same rules (cut off, `tooltip: false`, no icon / switch / `wrap`) and the header's own text. The label inside
  a sortable header's button counts as cut off, and that button (`data-sort-button`) is the one control that is part of the label
  rather than a control (any other control in a header follows the rule above). Hovering the resize handle shows none.
- **Scroll reset**: when the page (`pagination.page` in controlled mode), the effective sort, the search query (the table's own in
  client mode, the value `search.onChange` last reported in controlled mode) or `resetKey` changes, `DataTableView` sets the
  scroll container's `scrollTop` to 0 (found through a ref on the region wrapper, `[data-slot=table-container]`) in a layout
  effect that compares those values on every render (no extra render, never on mount). A refetch, a selection change, a hidden
  column or a resize are not in the key, and `scrollLeft` is never touched.
- **Footer**: always shown when pagination is configured (client mode with `pageSize` + `itemLabel`, or the `pagination`
  prop), including while loading and on error, so the page (and a dialog) never changes height between states. Then it shows
  a placeholder ("—" instead of the count, no "· N selected", Previous/Next and the current page button disabled) and
  `TablePagination` skips its clamp (`loading` prop), otherwise a table on page 3 would snap to page 1 while its total is 0.
  A single page or an empty table shows "0 tags" and one disabled page. In `multi` mode it appends "· N selected" (selected rows on the current page); **`selectedCount?: number`** replaces that number (0 shows nothing) for a page whose selection spans more than the rows shown and has its own count (the Library list view passes the toolbar's). `TablePagination`
  clamps itself: if `page` exceeds the page count (e.g. the last row of the last page was deleted) it calls
  `onPageChange(lastPage)`, so pages need no clamping code. **Dock clearance is automatic**: the footer
  carries the `dock-occupied:` variants of the clearance classes (`lib/dockClearance.ts`: row `flex-wrap-reverse gap-2`,
  label `flex min-h-9 items-center pl-12`, `md:min-h-0` from `md` up), so it indents the count and lets the pager wrap above
  it only while the floating dock holds a button (see "Dock-aware footers" under Floating action dock); no page passes a prop.
- **Columns and layout** (opt-in per column): `hideable` (default false), `defaultVisible` (default true) and `label` (name in
  the menu; falls back to a string `header`, a dev warning otherwise). A table with a hideable column gets an icon-only
  **Columns** menu at the right end of the toolbar (order: filters, search, Columns, Layout; the three form one `ml-auto flex flex-wrap justify-end` cluster, so wrapped lines and the
  cluster itself stay right-aligned at narrow widths; the search keeps a 280px base inside it), and with a `tableId` also the **Layout** popover (see "Saved table layouts" under Auth; it is also shown for
  sortable columns, see Sorting below). Hidden columns leave
  the header, the cells and the colgroup, and the widths (and the min-width sum) are computed from the visible columns; the visible
  list is memoized on the *content* of the hidden set (and is `columns` itself when nothing is hidden), so a toggle re-renders
  the rows once and nothing else does. Non-hideable columns are never hidden, even if a saved layout lists them. A page can
  own the working layout with `layout` + `onLayoutChange`. Tables without a hideable column render exactly as before.
- **Client-side mode**: for pages whose data is fully loaded, pass **all** rows plus `pageSize`, `itemLabel` and/or
  `search.match(row, query)` and the table does what the page used to: it owns the query and page state, filters
  (the query is trimmed and lowercased once; an empty query means no filter), slices the current page, resets to
  page 1 when the query changes, clears the selection on a page or query change (selection is scoped to what's
  visible), and feeds the footer (total = filtered count; the clamp above covers a shrinking list). `empty` may be a
  function of the query (as typed) to tell "nothing yet" from "no match"; the toolbar slots also get `query` and
  `total`. **`match` must have a stable identity** (module-level function or `useCallback`), or the filter memo
  re-runs every render. **`resetKey`** is for a filter the page applies to `rows` itself (Logs' status Select): when its
  value changes (`Object.is`) the table goes back to page 1 and clears the selection, exactly as for its own search. The page
  reset is a state adjustment during render (no extra commit); the selection (the page's, via `selectionState`) is cleared in
  a layout effect, because updating another component while rendering is not allowed. An unchanged key does nothing.
  **`PaginationConfig.hidePages`** renders the footer count-only (no Previous / Next / page buttons, no clamping, no `onPageChange`; dock clearance and the loading placeholder stay). **Context menu**: `ContextMenuItemDef` has a submenu variant (`{ key, label, icon?, disabled?, items }`, rendered with the shadcn `ContextMenuSub*`; nested items receive the same rows, separators / destructive / disabled work as at the top level), and the page's `contextMenu` builder now runs when the menu is requested (the right-click), so returning an **empty list opens no menu at all** (the default is prevented, the browser's own menu does not show either, like the header). **`layoutActions?: ReactNode`** adds controls at the end of the toolbar's button group, after Columns and Layout (the Library list's display settings
  cog); it counts as a toolbar element, so the group shows and right-aligns even when nothing else does. **`defaultHiddenWhenUnset`** (with a `tableId`) makes a stored layout
  without `hidden` hide the `defaultVisible: false` columns. Server-paged pages keep the controlled mode (`rows` = the current page, `pagination` and
  `search.onChange` owned by the page; `search.value` is optional, it only seeds the input). In controlled mode the
  table does **not** reset the page or the selection: the page does both in its handlers/effects (AI Enhancement: `search.onChange`
  sets the query and page 1, each filter `onValueChange` sets page 1, and an effect clears the selection on a page / search /
  filter change). `empty` should be a node there (the function form only receives the seed `search.value`, not the page's query); the two modes are selected by whether `pageSize`/`match` is given.
- **Layout**: the component renders a `flex min-h-0 flex-1 flex-col gap-6` block (toolbar and footer `shrink-0`, only the
  content region scrolls), meant to sit under the page title in the usual page column.
- **Region props** (for tables inside a dialog or card): `regionClassName` is merged onto the content region wrapper
  (`min-h-0 flex-1`) that holds the loading / error / empty state or the table, so one fixed or capped height and
  border covers all of them and the box doesn't resize between states; `loadingContent` replaces the default skeleton
  bars while `loading`.
- **Sorting** (opt-in per column): a column is sortable when it declares `sortValue(row)` (string | number | boolean | Date |
  null | undefined; cells are React nodes, so the value is given explicitly). The comparator (`sorting.ts`) orders strings with a
  case-insensitive, numeric-aware `Intl.Collator`, numbers numerically, Dates and booleans by their numeric value; null, undefined,
  NaN and an invalid Date come **last in both directions**; ties keep the original row order. **Where it runs**: only in
  client-side mode (`pageSize` / `search.match`), on the filtered rows *before* paging, so shift-range and drag selection follow
  the displayed order. In controlled (server) mode the table never sorts rows: the page owns `layout` / `onLayoutChange`, reads
  `layout.sort` (or its own default) and sorts on the server; the header still shows the arrow and reports clicks through
  `onLayoutChange`. **State**: the sort lives in the layout (`layout.sort`, absent = none), so it is a working draft exactly like
  hidden columns: applied instantly, never saved automatically, reset to the baseline on leaving the page, and covered by Save /
  Restore / Clear and the dirty dot. **Default sort**: `defaultSort` is the table's natural order, to be set only where it
  reproduces the order of `rows` exactly (History and Logs: date desc = the API's `created_at DESC`; Artists is *not* set because
  the API orders by name with SQLite's binary collation, which differs from the collator for mixed case; Subscriptions is not set
  because no column shows `created_at`). The effective sort is `working.sort ?? defaultSort ?? none`, and the header shows its
  arrow. **Cycle** (`nextSort`): none or another column → asc; asc → desc; desc → cleared (back to the default / natural order);
  if clearing would change nothing (the column is a desc default) it moves on to asc instead, so a table without a default cycles
  asc → desc → off, a default column toggles between its two directions and any other column cycles asc → desc → default.
  An explicit sort equal to the default is stored as no sort. **Normalization** (`normalizeTableLayout`): a `sort` is dropped
  when equal to `defaultSort` or when its column is not sortable / does not exist, so a saved layout without `sort` means "default
  order" and layouts saved before sorting existed keep working. **`extraSortKeys?: string[]`** lists sort keys that are valid in the layout
  without being columns (a server sort the page offers elsewhere, e.g. the Library's `filename` and `sequenceNumber`): with a `tableId` they are added to
  the known and sortable keys fed to normalization, so a layout sorted by one is kept, is dirty against another sort and is saved; no header shows an arrow
  and nothing is sorted by it (a controlled table never sorts anyway), and the next header click moves on to that column ascending. **Header**: a sortable header is a `button type="button"` inside the
  `th` (with `aria-sort`), drawn like the Library list: an `ArrowUp` / `ArrowDown` (`h-3 w-3`) after the label, before it in
  right-aligned columns so the label stays flush right, and centered columns keep a spacer of the arrow's width on the other
  side so the label stays centered. A sort change, however it came about (click, Restore, Clear, a saved layout arriving), goes
  back to page 1 and clears the selection in client mode, with the same mechanism as `resetKey` (state adjustment during render +
  layout effect), keyed on the effective sort. **Layout button rule**: a table with a `tableId` and at least one hideable, sortable *or* resizable
  column gets the Layout popover; the Columns menu needs a hideable one; the `ButtonGroup` holds whichever apply
  (History: Layout only). Tables with neither render exactly as before. A sorted column that is also hidden keeps sorting.
- **Resizing**: every column of a table **with a `tableId`** is resizable except the selection column, the filler, a `flex`
  column (it absorbs the spare space, so dragging would show nothing), and `icon` / `switch` columns; `ColumnDef.resizable`
  overrides the default either way (`true` on a flex column only moves its floor). Tables without a `tableId` (dialogs, Settings
  tabs) get no handles. The handle is a `role="separator"` zone (`ResizeHandle`, `aria-label` "Resize <column> column", not focusable,
  no keyboard or double-click reset: Restore / Clear are the way back) on the right edge of the `th`, a **sibling** of the sort
  button so pressing it never sorts, drawn as a 1 px line only while the header is hovered. `useColumnResize` is modelled on
  `CollapsiblePanel`: pointer events with pointer capture (the drag ends wherever the button is released), `preventDefault` on the
  press (no text selection), `col-resize` and `user-select: none` on the body until it ends (also on pointercancel, lost capture and
  unmount). **Live vs committed**: while dragging only `DataTableView` holds the width (a `{key, width}` state fed into
  `computeLayout`, so the header, the colgroup and the min-width follow); the memoized rows receive nothing new and do not
  re-render. On release the width goes into the working layout (`layout.widths[key]`, removed when equal to the default) like a hidden
  column or the sort: dirty dot, Save, Restore, Clear. Growing a column uses up the filler first, then the table outgrows the
  container and the single scroll container scrolls sideways (the sticky header with it). Effective width =
  `max(widths[key] ?? width ?? type default, minWidth ?? 48)`, capped at 2000 (`effectiveColumnWidth`).
- **tableIds** (stable, kebab-case): `artists`, `subscriptions`, `history`, `logs`, `tags`, `ai-enhancement`, `frame-matching`,
  `backup-history`, `import`, `library` (the list view; shares its layout with the Library sort). Dialog tables (Eligible items, Known items, Stray files) and Settings tab tables (Sessions, Servers) have none.
- **Windowing (`virtualize`).** Off by default and a page's choice, never a user setting; only the Library list view passes it (the other
  tables page at 50 rows and gain nothing). It takes effect only when `virtualize` is set **and** the table renders more than
  `VIRTUALIZE_THRESHOLD` (200, the grid's constant from `lib/windowing.ts`, or the `virtualizeThreshold` prop) rows, counted after
  the table's own filtering and paging; at or below it, and for every other table, the markup is exactly the plain table's (a
  markup-comparison test pins that). The Library list was the one place that rendered every item (pagination off is the
  default): about 3.8 s at 3,000 items and about 12 s at 10,000 before windowing. How it works (`WindowedTableBody.tsx`,
  `@tanstack/react-virtual` pinned like the grid's):
  - *Spacer rows, not absolute rows.* The `<tbody>` holds only the mounted rows between a **top and a bottom spacer `<tr aria-hidden>`**
    (one `<td colSpan>` spanning the selection column, the columns and the filler, no padding or border, a height standing in for
    the rows that are not mounted), so the one scroll container, the sticky `<thead>`, the `<colgroup>` and the `table-fixed` column
    widths are the plain table's; nothing is positioned absolutely and there is no second scroller. The virtualizer runs over **rows**
    with the container (`[data-slot=table-container]`, still the element `lib/focusReturn` falls back to) as scroll element and
    `scrollMargin` = the sticky header's height (measured, 40px by default), so the window math counts the header that covers the top of
    the viewport. Overscan is 8 rows. The last row drops its bottom border (the plain table's `last-child` rule no longer reaches it
    because a spacer follows).
  - *Heights.* Measured (`measureElement` on each mounted `<tr>`, ResizeObserver border box, **not rounded**: rows are 48.5px, and rounding each to 49 made a 10,000-row scroll height about 1% too tall); a row not yet measured counts as the mean
    of the measured ones, or `estimateRowHeight` (48.5px, a 16:9 thumbnail row with the collapsed border) before there is one, so the scrollbar does not drift
    while the user scrolls into new rows. Rows are keyed by their id, so measurements, the memoized `DataTableRow`s and the selection
    survive a refetch with the same items. When the colgroup changes (a column hidden or shown, a resize, a restored layout) every
    measurement is dropped and the mounted rows are measured again in the same commit (`virtualizer.resizeItem`: `measureElement`
    skips measuring while a scroll is still settling), because wrapped cells can change row heights.
  - *Kept mounted.* `rangeExtractor` is the grid's `withKeptRows`: the row holding `document.activeElement` (a focused checkbox, link or
    button) and the rows of the elements `focusReturnElements()` knows (armed dialog origin, just-selected menu item, last right-click
    target) stay in the DOM wherever the user has scrolled. A kept row far from the window gets a spacer of its own before it, so
    the heights still add up. Context menu, Edit and then Escape therefore return focus to the row even after scrolling away.
  - *Accessibility.* The `<table>` gets `aria-rowcount` (rows + header) and every mounted row, header included, `aria-rowindex`
    (the header is 1, row `i` is `i + 2`); spacers are `aria-hidden`. No `role=grid` (that would need its keyboard model).
  - *Scrolling.* `useScrollTopOnChange` moves the container to the top on a new page, sort, search or `resetKey`; the windowed body
    watches the same key and calls `scrollToOffset(0)` in the same commit, so it never renders the old window first.
  - *Selection.* Unchanged, because it never reads the DOM: ranges, shift-click, select-all, the footer count and the context-menu
    target are computed from the ordered ids of **all** rows. A drag selects by `mouseenter` on the rows that are mounted, and the range is
    the ids between the pressed row and the entered one, so rows the pointer skipped are covered. Scrolling the wheel during a drag
    moves other rows under the pointer; the browser's hover update after a scroll fires their `mouseenter`, and the range follows
    (a unit test drives that; checking it with a real pointer and wheel together was not possible from the automated browser).
  - *Lazy load.* `DataTable` `React.lazy`s `WindowedTableBody` (the only importer of `@tanstack/react-virtual`) and only renders it
    when it windows, so the 24 tables that never do request neither the chunk nor `vendor-virtual`; `check-bundle.mjs` would fail if a
    startup chunk reached it statically. While it loads (the Library route needs it anyway, so usually already) the first 30 rows
    are shown without spacers, never the whole table.
  - *Trade-offs (decided).* Only the mounted rows exist: **browser find-in-page (Ctrl+F) cannot find rows outside the window** (the Library
    search covers it), and Tab reaches only the mounted rows, so Tab past the last one goes to the footer, not to the next, not yet
    mounted, row. jsdom has no layout, so tests install `src/test/layoutMock.ts` (it sizes table containers, rows and `thead` too).
- **Why Collections doesn't use it**: it renders a tree (expand/collapse, nesting, drag to re-parent), which a flat
  row model doesn't fit; its cells could use the same primitives but the table itself stays bespoke.
  Two deliberate exceptions follow from that, so don't "fix" them as drift: its selection is click/checkbox
  only (plain click selects one, Ctrl/Cmd+click and the checkbox toggle; no shift-range, drag-select or
  context menu), and it pages **25 root collections** a page (each with its whole subtree) rather than 50 rows.

## Bulk endpoints

Actions on one or more rows exist **only** as `POST .../bulk-<action>` endpoints taking a JSON list;
the single-item routes were removed (see "Replaced single-item endpoints" in `docs/api.md`). A single-item
UI action sends a list with one element to the same endpoint, so each action has one code path. The
conventions (`api/bulk.go`):

- **Naming and shape.** `POST /api/<area>/bulk-<action>`, body `{"ids": [...]}` (or `sourceIds`,
  `galleryIds`, `items`). At most `maxBulkItems` (1000) entries; empty or oversized is `400`. Duplicates
  are dropped, except where two changes to one id would be ambiguous (`library/bulk-update`: `400`).
- **All-or-nothing** when the operation is a pure database change (deletes, gallery favorite/delete, entry
  seen/unlink): one transaction inside a repository batch method (`DeleteByIDs`, `DeleteForItem`,
  `MarkSeenEntries`, …), chunked with `inChunks` so no `IN` list exceeds SQLite's variable limit.
  Everything is validated first inside that transaction; blocked ids answer `409 {error, blockedIds}` and
  change nothing. Ids that do not exist are ignored, and the response counts rows really affected. The
  batch methods take no repo mutex and call no recorder while the transaction is open (the lock-order
  rule above; there is one DB connection).
- **Files after the commit.** Backup files and gallery images are removed only after the commit, best
  effort and logged, so a failed transaction leaves the disk untouched.
- **Per-item results** when the work includes things a transaction cannot undo — disk renames, remux
  scheduling, enqueueing a download, creating a ghost (`library/bulk-update`, `history/bulk-retry`,
  `subscriptions/:id/entries/bulk-add`). Each item runs the extracted per-item core of the old single
  handler (`libraryUpdater.update`, `historyRetrier.retry`, `addSubscriptionEntry`) returning an `*opError`
  (status + message), sequentially, in request order; the response is `{results, succeeded, failed}` with
  HTTP 200. The loop runs on `context.WithoutCancel` plus a 2-minute timeout so a closed tab cannot leave
  half a batch unreported. Locks stay per item: a busy item (`itemlock.TryLock`) or an item with an
  active download is that item's `409`, not the request's.
- **Frontend.** `lib/api.ts` has one `bulk…` function per endpoint. The per-item endpoints split a list over
  1000 into consecutive requests and join the results; the all-or-nothing ones never split (that would
  break atomicity), so the server's 400 message is shown. A 409 shows the server's message and keeps the
  selection.

## Keeping list endpoints cheap

A request or background job should cost what it returns, not the size of the table or library.
Where an audit found otherwise, the fix is one of these (extend the list when adding another):

- **Bounded reads in SQL.** `DownloadsRepo.ListRecent(limit)` (`ORDER BY created_at DESC, id DESC LIMIT ?`,
  on `idx_downloads_created_at`) backs `GET /api/logs` (200 rows); it used to load every download with
  its ~8 KB tails and keep 200 in Go.
- **Light variant for unbounded lists.** `DownloadsRepo.ListLight` is `List` with `stdout_tail`,
  `stderr_tail` and `ytdlp_command` selected as `NULL` (same column order, so `scanDownload` is
  unchanged). It backs the live queue (`GET /api/downloads`, polled every 10 s), which must stay
  unbounded but never returned those columns. `List` itself now has only test callers.
- **Fetch by id, not scan.** `LibraryRepo.GetByIDs(ids)` (chunked with `inChunks`, same select columns and
  scan as `List`/`Query`, missing ids absent) is for any caller that needs a few items. The AI Enhancement
  history page uses it for its ≤50 rows instead of `LibraryRepo.List`. Callers that legitimately need the
  whole library (backup export) still use `List`/`Query`. `EnhanceItems` uses it too.
- **Candidates in SQL, files only for candidates.** AI enhancement eligibility used to `List` the library and
  open every thumbnail (`Stat` + `Open` + `DecodeConfig`) on every sweep, count and auto-on-download.
  `LibraryRepo.ListThumbnailEnhancementCandidates(minDim)` now returns only file-backed items whose stored
  `thumbnail_width/height` are missing or whose longer side is under `minDim` (newest downloaded first, ties
  by id, like `List`), and the one per-item rule `thumbnailenhance.checkEligible` probes just those. The file
  is still the authority (a candidate is probed and compared with `minDim`); a successful probe of a row with
  no stored dimensions stores them (`UpdateThumbnailDimensions`), so legacy rows stop being candidates after
  one pass. `MaybeAutoEnhanceOnDownload` loads its single item (`Get`) and applies the same rule, `EnhanceItems`
  uses `GetByIDs`. A sidecar replaced outside Packrat after its dimensions were stored is not re-probed until
  it is written again through Packrat.
- **Disk checks only where they matter.** In list responses `ItemResponder.Responses` stats an item's `.nfo`
  sidecar only when its `generateNfo` flag is on, on a pool of 8 workers (results keep request order); the
  single-item `Response` always stats. The flag-off value in a list is "not checked" (`false`), which the
  View Contents menu entry accounts for (see `docs/api.md`, `nfoExists`).
- **Gaps by arithmetic, not by walking the range.** `SequenceGapsByCollection` (`sequenceGaps`) counts a
  collection's missing sequence numbers as `(max - min + 1)` minus the distinct present values in range, and
  builds the 50-number sample from the gaps between consecutive present values, so the cost is O(present
  values + 50) whatever `min` and `max` are (it used to walk every integer: ~15 s for a bound of a billion,
  never-ending at `math.MaxInt`). The range size is computed in `uint64` and `Count` clamps to `math.MaxInt`.
  Inputs are also bounded at the API (`models.MaxSequenceValue` = 1,000,000 for season / sequence numbers and a
  collection's `sequenceMin`/`sequenceMax`, see `docs/api.md`), but the repository is safe for any stored value.
- **One cached transport per proxy.** `imagefetch.ProxyTransport(proxyURL)` returns a shared `*http.Transport`
  (a clone of `http.DefaultTransport` with only `Proxy` set, so the default dial / TLS-handshake / 90 s idle
  timeouts stay) for the configured `ytdlp_proxy`. `imagefetch`'s proxied path and the proxy-status probe both use
  it, so the 30 s status poll, ghost thumbnail fetches, previews and image downloads reuse one keep-alive
  connection to the proxy instead of each building a transport nobody reuses. There is one proxy setting, so
  one entry: asking for a different URL replaces it and closes the old transport's idle connections. The proxy URL
  may carry credentials, so it is never logged and its parse error omits it. The untrusted direct path
  (`Policy.BlockPrivate`, connect-time address guard) keeps its own dedicated transport, untouched.

## Library items keep their download settings

`library.download_type`, `download_quality` and `download_audio_format` (migration 000057, nullable TEXT)
are a snapshot of the download an item came from. They exist because `library.download_id` is
`ON DELETE SET NULL`: deleting a download, "Clear download log" or the retention sweep used to lose the
type/quality/audio format that Redownload and the backup export read from the `downloads` row. The names
mirror the `downloads` columns; the `download_` prefix keeps them apart from `media_type` (what the item
*is*) and `resolution` (what the file *has*): these are what was *requested*. Migration 000057 backfilled
them in one `UPDATE` from rows that still existed; items whose row was already gone stay NULL.

- **Written** (`models.DownloadSettingsFrom(d)`) wherever an item is tied to a download: the ghost
  `ensureGhost` creates and the item `buildLibraryItem` creates (`LibraryRepo.Create`), a ghost filled by
  `CompleteGhostFromDownload` (always replaced by the completing download's), and a redownload
  (`ApplyRedownload`, all three replaced by the new download's; `download_id` itself is not repointed).
  Imports, hand-made ghosts and restore-as-ghost leave them NULL; a restored ghost gets them when its
  queued download fills it.
- **Read** only by `enqueueRedownload` (`LibraryRepo.DownloadSettings`, one row) and `BuildLibraryBundle`
  (`DownloadSettingsByItem`, one query over the items that have one). Both use the same precedence:
  the snapshot, then the linked `downloads` row, then (redownload) inference from the media type and
  extension, or (export) omitted.
- **Not in the list paths**: `librarySelectColumns`, `scanLibraryItem`, Get/List/Query and the DTOs are
  unchanged (see "Keeping list endpoints cheap"); `LibraryItem.DownloadSettings` is write-only and is
  never filled by a read. The values are internal and not part of any API response.

`downloaded_at` is a different thing: the row's creation time (database default, never updated), which
the UI labels **Added**; the column, the `downloadedAt` field and the sort/layout key keep the old name.

## Served files

`/media-files` (from `MEDIA_ROOT`) and `/local-images` (from `IMAGES_ROOT`) serve whatever is on disk, and
what is on disk is not only what Packrat made: imported files, and yt-dlp output for a URL the admin pasted.
Both sit behind `RequireAuth`, but the session cookie is `SameSite=Lax`, which browsers still send on a
top-level `GET`. So an `.svg` or HTML file opened as a page would run script on the Packrat origin with
the admin's session, and a hostile site could lure the admin into opening such a URL and call the admin API.

`ServedFileHeaders` (`internal/api/file_headers.go`, the outermost middleware of both groups so `401`/`404`
get it too) therefore sets, before the file is served:

- `X-Content-Type-Options: nosniff` and a `Content-Security-Policy` on every response:
  `default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'` for allowlisted
  extensions, and the same with a leading `sandbox;` (no `allow-scripts`) for everything else, so a hostile file
  that is somehow rendered still runs without script in an opaque origin. `sandbox` is left off inline media on
  purpose: a video/audio file opened directly in a tab is a browser-made document that loads the file again
  from an opaque origin (no session cookie; blocked by the CSP in Chromium), so the player never loaded
  (found by testing the real image). A CSP on a subresource response does not change how
  `<img>`/`<video>`/`<track>` use it, and the desktop/Android apps (other origins) load media the same way.
- For an extension on the allowlist: an explicit `Content-Type` (`http.ServeContent` keeps a type that is
  already set) and no `Content-Disposition`. For everything else: `application/octet-stream` and
  `Content-Disposition: attachment`. Only the final extension counts, case-insensitively, so
  `x.mp4.svg` is an attachment.
- Those two describe the *file*, so they are kept only on a successful status (`200`, `206`, `304`). An
  error (`404` for a missing file, gin's static 404 or a directory; `401` from `RequireAuth`) drops the preset
  `Content-Type` and the `attachment` disposition the moment its status is known, and goes out as its writer
  sets it (`text/plain`, `application/json`) or, for an empty `404`, with no `Content-Type`; nosniff and the CSP
  stay. The status is only known inside the handler (`http.FileServer`, gin's static 404 and `c.JSON` write
  the header block there), so this is the same status-aware response writer (`statusHookWriter`,
  `status_writer.go`) that `LongCacheImmutableImages` uses to set its `Cache-Control` on success only.

**The allowlist** (`inlineFileTypes`) is built from what the app writes, imports and plays: images
(`jpg jpeg png webp gif bmp avif tif tiff` — `imagefetch`'s accepted types, `imageproc`, `thumbwrite`),
video (`mp4 m4v mkv webm mov avi flv ts 3gp ogv mpg mpeg` — the importer's list plus the containers yt-dlp
merges/remuxes to), audio (`mp3 m4a flac ogg oga opus wav aac weba mka` — yt-dlp `--audio-format` outputs
and the importer's list) and subtitle sidecars (`vtt srt ass`, served as text; nothing in Packrat reads
them today, they are kept inline so a sidecar next to a video stays viewable). Deliberately **not** inline:
`svg`, `html`/`htm`/`xhtml`, `xml`, `nfo`, `json`, `txt`, `heic`, anything unknown.

**Why it does not use `mime.TypeByExtension`.** The runtime image is `python:3.14-alpine` without `mailcap`,
so there is no `/etc/mime.types`: Go falls back to a small built-in table and sniffs the first bytes, so
types would differ between a dev machine and the container. The explicit table makes the response the same
everywhere. (Side effect to verify in a browser: `.mkv` is now `video/x-matroska`; without `mime.types`, Go's sniffer
labels a Matroska file `video/webm`.)

**Baseline headers.** `BaselineHeaders` (first global middleware) adds `X-Content-Type-Options: nosniff`,
`X-Frame-Options: DENY` and `Referrer-Policy: same-origin` to every response. Because of `nosniff`,
`serveSPA` sets the `Content-Type` of what Vite emits (`js`, `mjs`, `css`, `html`, `svg`, `woff2`, ...) from
its own table instead of relying on `/etc/mime.types`; a test serves a real `frontend/dist` and a synthetic copy.
There is deliberately **no app-wide CSP** yet (see `TODO.md` → App-wide Content-Security-Policy).

**Can a hostile site leave a dangerous file in `MEDIA_ROOT` through yt-dlp?** Tested with yt-dlp 2026.11.23, the
exact arguments from `downloader.BuildArgs` (video `bestvideo*+bestaudio/best`, and `-x --audio-format mp3`), against a local
server (SVG with a script / HTML with a script):

| Served as | Result |
|---|---|
| `a.svg` + `image/svg+xml`, `a.html` + `text/html`; extension-less with no / `application/octet-stream` / `text/plain` / `image/png` / `application/javascript` | Fails: `Unsupported URL`, no file |
| Extension-less, `video/mp4` over HTML or SVG | **Leaves a file** named `.mp4` (`.mp3` for `audio/mpeg`) holding the hostile bytes; ffmpeg's post-step fails (exit 1) |
| `x.mp4`, `video/mp4`, HTML or SVG bytes | **Leaves** `x.mp4` with the hostile bytes |
| `x.svg`, `video/mp4`, SVG bytes | **Leaves `x.svg`** with the SVG script; exit 1 |
| `x.html`, `video/mp4`, HTML bytes | Fails: yt-dlp skips the "unusual extension" `html`; no file |

So yes: a hostile server that claims a media `Content-Type` can make yt-dlp leave a file, and with an `.svg`
URL extension that file is an `.svg` with script. Packrat tolerates a non-zero exit when the printed final path
exists (`queue/manager.go`, exit-code leniency), so such a file would be treated as a finished download and
sit in `MEDIA_ROOT`. The `.mp4`/`.mp3` variants are inert (served as media under `nosniff`); the `.svg` one is
exactly what the header fix neutralises (it downloads, and would be sandboxed anyway). The result depends on
yt-dlp's version (its extension safety list is its own), so the headers are the real defence, not this table.

## Desktop title bar

The desktop window is undecorated and the frontend draws the bar (desktop/README.md → *Title bar*).

- **Its own React root** (`lib/mountTitleBar`, called in `main.tsx` before the keychain wait). The window
  has no native frame, so the controls must outlive everything else: a slow token load, the connect
  screen, the route error screen and even an uncaught render error in the app.
- **One CSS variable.** `--titlebar-height` is 0 except under `html[data-titlebar]`. Anything that fills
  the screen uses `h-app` / `min-h-app` (the dynamic viewport less the bar) instead of `h-dvh` /
  `min-h-dvh`; fixed full-screen layers start at `top-(--titlebar-height)`; dialogs centre in, and cap
  their height to, the room below the bar. On the web and Android all of these compute as before.
- **`#root` scrolls, not the document**, under the bar. Pages that scroll the document (Browse) would
  otherwise put the window scrollbar behind the bar and their sticky headers under it. Code that resets
  the page scroll must scroll `#root` too (`BrowseLayout`).
- **Scroll keys are forwarded** (`lib/rootScrollKeys`). With nothing focused, a browser sends Page Down,
  Space, the arrows and Home/End to the document, which can't scroll here. A keydown listener scrolls
  `#root` for just those presses (focus on `<body>` or the title bar) and leaves the rest to the browser.
  `#root` is deliberately not kept focused: code that reads "focus is on `<body>`" as "nothing is focused"
  would stop working. Forwarded presses scroll at once, without the browser's smooth animation.
- **Above modal layers.** The bar keeps `pointer-events` on and stops `pointerdown`/`focusin` from
  reaching the document, so Radix layers don't take a click on it as a click outside. It does not stop
  `mousedown`, which the shell's window dragging needs. Radix popups get a `collisionPadding` for the bar.
- **Back/Forward** count React Router's `history.state.idx` (`lib/historyNav`); the Navigation API's
  `canGoForward` isn't available in every WebKitGTK we run on.
- **Collapsible sidebar.** The toggle lives in the bar's root and the sidebar in the app's, so what they
  share is outside React, in `lib/sidebarState`: the preference (`localStorage`, client-only) and a count
  of mounted sidebars, read with `useSyncExternalStore`. The sidebar registers itself, so the toggle is
  disabled on every screen without one, with no list of routes to keep. `useSidebarCollapsed` is always
  false without a title bar, which is what keeps the web and Android as they were. "A dialog, sheet or
  menu is open" (`lib/openLayer`) is Radix's `pointer-events: none` on the body, or a dialog/menu role in
  it: non-modal menus don't set the former. **Ctrl+B** is installed by the title bar
  (`lib/sidebarShortcut`). The floating action dock reads the same state to offset itself.

- **Browse's Manage library** replaces the toggle on Browse pages the same way (`lib/titleBarManage`): the
  Browse layout registers the action (it has the router; the bar doesn't) instead of rendering its header.
  No list of routes in the bar.

- **Search is rendered by the app into a slot in the bar.** The box needs the router, the query client,
  the reveal state and the Library sort, which the bar's root has none of. Instead of a second copy of
  those (a second reveal state above all could disagree with the page's), the bar exposes an empty slot
  (`lib/titleSlot`) and each signed-in layout renders `TitleSearch` into it with a portal. So it exists
  exactly while a signed-in page does: the connect, login, loading and error screens leave the slot empty
  with no list of routes to keep, and the bar still works if the app crashes. `AppLayout` renders it under
  its shared `RevealAllProvider`; Browse and compare play have only per-page providers, so there results
  are always masked. The result list is portaled to `<body>`, outside the header's drag region, and has no
  dialog or menu role, so `lib/openLayer` doesn't count it. `rootScrollKeys` leaves a text field in the
  bar its own Home, End and arrows.
- **The server switcher uses a second slot** (`titleServerSlot`, `components/desktop/TitleServerSwitcher`):
  "Manage servers" needs the router, and only signed-in layouts fill the slot, so it stays off the connect and
  login screens. Its menu closes itself on a press on the bar, which the bar keeps from Radix.
- **Search data** comes from existing endpoints: the Library query (`q`, page size 3; `lastWatchedAt` for
  **Recently played**, never-played rows dropped in the client) and the cached collections, artists and tags
  lists filtered in the client. Items are shown only for the text currently in the box. The page list is
  shared with the sidebar (`components/sidebar/navItems`).

## Deliberate scope cuts

Still intentionally out of scope, not forgotten:

- **`strayfiles.pruneEmptyParents` can race a thumbnail-tier generation.** In a tiny window it can remove an
  empty directory that a concurrent tier generation for the same item is about to write into. Accepted: it only
  runs during the explicit stray-file Delete and only on the images root, and the worst outcome is one failed
  thumbnail operation, which the safe-write order (`thumbwrite`) leaves with nothing half-changed; retrying fixes
  it. Not worth a lock shared between the two packages.
- **No automatic quality switching** (no "Auto", no HLS/DASH), no upscaling and no automatic generation of lower
  resolutions after a download. They are picked and made by hand.
- **`pathsafe` does not resolve symlinks.** `ResolveUnderRoot` cleans the path lexically and checks it stays
  under the root; it does not `EvalSymlinks`. Real setups symlink media folders (a NAS or another mount point
  under the media root), and following links would break them or force every such target onto an allow-list.
  Exploiting it needs the ability to create a symlink under the media root, which already means host access
  (shell or the volume), so the check would not stop anyone who matters.
- **No artist images in backups.** A library backup carries each artist's name, private flag and birthday
  but not the display picture, `selected_image_path` or the `artist_images` gallery: backups carry
  references, never file bytes (same reason no media files are shipped), so restored artists start
  without pictures.
- **No conditional logic in filename templates.** Templates (`{artist}/{title}`, see
  `internal/nametemplate`) only substitute `{variable}` tokens and split on `/`; there is no "drop
  this segment if `{sequence}` is blank". A blank filename and template uses yt-dlp's native
  `%(title)s`; a literal filename is used as given (sanitized).
- **No delete-by-filter for the system log.** Events are deleted by id (up to 1000 per request), cleared
  entirely, or pruned by count; there is no "delete everything matching these filters".
- **No multi-user support.** One user account, created once via the setup wizard; there is no
  invite/second-account flow, and `POST /api/auth/setup` permanently 409s after the first user
  exists. (`user_preferences` is already user-scoped, so a future multi-user change won't need to
  rework it.)
- **No permanent lockouts or distributed rate limiting.** Failed logins are throttled (see "Login
  throttling" above) but only ever delayed, in memory per process; there is no account lock and no
  shared store. WebSocket has no origin restriction (`CheckOrigin` always returns true) beyond the
  session-cookie gate.
- **No automatic media byte transfer in backups.** By design — see "Backup and restore" above.
  A library bundle is a recipe for re-downloading, not an archive of the files themselves.
- **No image galleries/site scraping.** `downloadType=image` is deliberately scoped to one direct
  link → one file, no `gallery-dl`-style multi-image-per-post extraction. Ghost items and
  subscriptions also don't gain image support — both stay `video`|`audio`-only by design, even
  though `Collection.defaultDownloadType` itself now also accepts `image`.
