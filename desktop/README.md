# Packrat desktop

A [Tauri v2](https://tauri.app) shell around the existing `frontend/` — a thin **client** for a
Packrat server you already run (Docker or native). It bundles no backend, `yt-dlp` or `ffmpeg`: on
first launch the app asks for the server address, then you sign in as usual (with the server's
optional two-factor auth the password step is followed by a code step; the token is only stored
after it succeeds). The frontend code is
shared with the web UI; everything desktop-specific is gated on running inside Tauri
(`frontend/src/lib/server.ts`), so the Docker-served web app is unchanged.

**Platform support:** **Windows** is the primary target and is tested manually — the checklist is in
[`TESTING.md`](TESTING.md). **Linux** has automated end-to-end tests in CI ([below](#end-to-end-tests))
and is occasionally tried by hand. **macOS** is not built in CI or shipped with releases, and is
untested; the app code still supports it. Mac apps installed from an earlier release get no further
updates. **Android** is an experimental, Browse-only app: a debug APK built by CI, see
[Android (experimental)](#android-experimental).

## Prerequisites

- Node 22+ and a Rust toolchain (`rustup`, stable).
- Linux: `libwebkit2gtk-4.1-dev build-essential libxdo-dev libssl-dev libayatana-appindicator3-dev
  librsvg2-dev libdbus-1-dev` (Debian/Ubuntu names). macOS: Xcode command line tools. Windows: WebView2 (preinstalled
  on Windows 11) and the MSVC build tools. See Tauri's
  [prerequisites](https://tauri.app/start/prerequisites/).
- A reachable Packrat server that includes the desktop auth support (bearer tokens + CORS).

## Develop

```
cd desktop
npm install
npm run dev
```

`tauri dev` starts the frontend's Vite dev server (`frontend/`, port 5173) and opens the app on it.
The page's origin is then `http://localhost:5173`, so the **server** must allow it:

```
CORS_ALLOWED_ORIGINS=http://localhost:5173
```

(That variable *replaces* the built-in defaults — the production app origins `tauri://localhost`,
`http://tauri.localhost`, `https://tauri.localhost` — so list those too if you use both.)

## Build

```
cd desktop
npm run build
```

Runs `frontend`'s production build, embeds it, and produces the installers/bundles for the current
OS under `src-tauri/target/release/bundle/`. Builds are per-OS (no cross-compiling), so the other
platforms come from CI:

- **Every PR** (`ci.yml`, `desktop` job, Linux): `cargo fmt --check`, `cargo clippy -D warnings` and
  `cargo test`, so the Rust side can't silently break.
- **Every PR** (`ci.yml`, `desktop-windows` job, Windows): `cargo clippy --all-targets -D warnings` and
  `cargo test` on `windows-latest`, so the `#[cfg(windows)]` code is compiled and tested too.
- **PRs touching `desktop/`, `frontend/` or `backend/`** (`desktop-e2e.yml`, Linux): the end-to-end
  suite below, which runs the real app. Kept out of `ci.yml` and **not a required check** for now.
- **Releases** (`release.yml` → `desktop.yml`): after the Docker image is published, the installers
  are built on Linux (`.deb`, `.rpm`, `.AppImage`) and Windows (`.msi`, `.exe`) and attached to the same GitHub Release. The release version is stamped into
  the installers. A failed desktop leg leaves the Docker release intact — re-run the failed job.
- **Dry run**: once `desktop.yml` is on `main`, *Actions → Desktop → Run workflow* builds the
  installers as downloadable workflow artifacts without releasing anything.
- **PRs touching `desktop/`** (`android.yml`, experimental, **not a required check**): a debug Android
  APK, see [below](#android-experimental).

The installers are **unsigned**: Windows SmartScreen will warn on first launch. Code signing needs a
certificate and isn't set up yet (update files are signed, see
[Releasing updates](#releasing-updates-one-time-setup)).

## End-to-end tests

`e2e/` holds a self-contained suite (its own `package.json`; nothing in `frontend/` or the release
build depends on it) that launches the real shell — a debug build — against a real Packrat server and
drives it through the official Tauri WebDriver route: `tauri-driver` + WebKitWebDriver under Xvfb,
with [selenium-webdriver](https://www.npmjs.com/package/selenium-webdriver) and Node's test runner.
Each scenario gets a fresh server (temp database/data dirs, free port, `CORS_ALLOWED_ORIGINS` listing
the Tauri origins) and a fresh app profile (a throwaway `HOME`, so the autostart entry, webview storage
and `desktop.json` never touch the machine). What it covers, and what it can't, is in
[`TESTING.md`](TESTING.md); in short: launch, connect/sign-up/log in/out, several servers, Settings →
Desktop with every shell command (the capability check), the Startup select (launch at login), and "Start minimized" without a
tray. The keychain falls back to `localStorage` there (no Secret Service in CI) — that fallback is what
gets exercised.

**Run it locally (Linux):**

```
sudo apt-get install -y libwebkit2gtk-4.1-dev build-essential libxdo-dev libssl-dev   libayatana-appindicator3-dev librsvg2-dev libdbus-1-dev xvfb x11-utils webkit2gtk-driver
cargo install tauri-driver --locked
(cd ../frontend && npm ci) && npm ci && (cd e2e && npm ci)
cd e2e && xvfb-run -a --server-args="-screen 0 1920x1080x24" npm test
```

`npm test` builds the Go server and the debug app first (needs Go and Rust), then runs the six
scenarios one after another; `E2E_SKIP_BUILD=1` reuses the previous build and
`npm test -- --test-name-pattern=autostart` runs one. On a failure, `e2e/artifacts/<scenario>/` has
`failure-*.png`, the page's HTML and recorded errors/commands, the app log and each server's log (CI
uploads that folder as the `desktop-e2e-artifacts` artifact). On a non-Linux machine, `e2e/Dockerfile` is
a ready-made Linux environment (`docker build -t packrat-desktop-e2e e2e`, then run
`xvfb-run -a npm test` inside it with the repo mounted at `/repo` and `docker run --init`, which reaps the
leftover browser processes; keep `node_modules` and `target/` off
the bind mount, e.g. on named volumes, or it is very slow).

The platform-specific bits (driver binary, autostart location, window check) are isolated in
`e2e/lib/platform.mjs`, so the same scenarios could run on Windows (WebView2 via `msedgedriver`) — that
isn't wired up yet.

## How it fits together

- **Title bar** — the window is created with `decorations: false` (`tauri.conf.json`) and the frontend
  draws the bar (`components/desktop/TitleBar.tsx`, mounted by `lib/mountTitleBar.tsx` in a React root
  of its own, before the app loads anything, so no screen is without window controls). It carries the logo
  and name, so the desktop app's sidebar, narrow-window menu header and drawer leave them out. Dragging and
  double-click-to-maximize come from `data-tauri-drag-region`; the buttons need
  `core:window:allow-start-dragging` / `allow-minimize` / `allow-toggle-maximize` / `allow-close`.
  Close calls `close()`, so `CloseRequested` fires as for the native button and close-to-tray applies.
  Resizing from the edges and corners is Tauri's own handling of undecorated windows (a hit-test child
  window on Windows, a 5 px inset on Linux). The window-state plugin is configured **without**
  `DECORATIONS`: state saved by an earlier version says "decorated" and would bring the native bar back.
  **Windows 11 Snap Layouts** do not appear on hover of a custom Maximize button; we accept that rather
  than add a plugin. macOS gets the same bar (no traffic lights); untested, like the rest of macOS.
- **Collapsible sidebar** — the bar's toggle and **Ctrl+B** switch the sidebar between full and an icon
  rail (behaviour in [`docs/FEATURES.md`](../docs/FEATURES.md#desktop-app-client-mode)). It is frontend only:
  no shell command, capability or Rust change, and the state is a `localStorage` value in the webview.
- **Browse pages** — they drop their own header in the desktop app, and the bar shows **Manage library**
  where the sidebar toggle is. The Browse layout hands the bar that action (`lib/titleBarManage`). Frontend
  only.
- **Search** — the bar's box (**Ctrl+K**) is rendered into it by the signed-in app
  (`components/desktop/search`, see [`docs/architecture.md`](../docs/architecture.md#desktop-title-bar)).
  Frontend only: no shell command, capability or Rust change. The search request is sent `no-store`, so
  typed text does not reach the webview's disk cache.
- **Server switcher** — before the window buttons, rendered into the bar by the signed-in app the same way as
  the search box (`components/desktop/TitleServerSwitcher`, slot in `lib/titleSlot`). Its menu shows the current server's version. Frontend only.
- **Window** — built in `src-tauri/src/lib.rs` (not just declared in `tauri.conf.json`) so it can
  carry a download handler: downloads land in the download folder (the OS Downloads folder unless one
  was chosen in Settings → Desktop → Downloads; never overwriting an existing file, and keeping the name the server sent: WebView2 numbers a name that
  exists in the system Downloads folder before we see it — `backup (1).json` — so a trailing ` (N)` is
  stripped when the un-numbered name exists in the folder it was numbered against, see
  `downloads::original_name`), emit `download-started` / `download-finished` events (the frontend turns them into toasts with a
  **Show in folder** action — `hooks/useDownloadToasts.ts`, `opener:allow-reveal-item-in-dir`) and
  raise a "Download complete" OS notification only while the window isn't focused.
- **Save dialog** — with "Ask where to save each download" on (`askWhereToSave` in `desktop.json`,
  like `downloadDir` / `lastSaveDir` read by the Rust side at download time), the download callback
  can't wait for a dialog: the webview calls it on its own thread, which the dialog needs, and the
  destination has to be named before it returns. So the file is fetched into a per-download folder
  under the app cache directory (`…/downloads/<n>/<name>`; works for `blob:` downloads too, which
  can't be re-requested), and when it finishes `tauri-plugin-dialog`'s non-blocking `save_file`
  opens the native Save dialog (file name filled in, starting in `lastSaveDir`, else the download
  folder). Its answer moves the file (copy-and-delete across drives, replacing a file the dialog
  already confirmed) and emits `download-finished` with the final `path` and the `id` of the toast
  that started it; a dismissed dialog deletes the staged file and emits `cancelled: true`, which
  the frontend turns into just dismissing the toast. The staging folder is emptied at startup, so a
  quit or crash mid-download or mid-dialog leaves nothing behind. The webview is not granted any
  `dialog:*` permission (the folder picker for **Change…** is also opened from Rust): the plugin is
  only for the shell's own use.
- **Plugins** — `notification` (OS notifications; the webview's own `Notification` API is unreliable
  across the three webviews), `opener` (http(s) links open in the system browser —
  `frontend/src/lib/desktop.ts`), `window-state` (remembers size/position), `single-instance` (a
  second launch focuses the running window instead of opening another).
- **Sidebar versions** — the footer's "Desktop" line shows the app's own version (Tauri `getVersion()`, same as Settings → Desktop → "App x.y.z"),
  with no update dot or link.
- **Tray and close-to-tray** — `src/tray.rs` builds the tray icon (left click or "Show Packrat"
  restores the window, "Quit" exits). With saved servers the menu starts with a **Servers** submenu
  (the active one checked, the tooltip reads "Packrat — <name>"); picking one shows the window and
  emits `tray-switch-server` with the profile id, and `frontend/src/hooks/useTrayServers.ts`
  switches through the same `openProfile` as the title bar's switcher. Profiles stay in the webview's
  localStorage, so the frontend pushes `{servers: [{id, name}], activeId}` to the `tray_set_servers`
  command on start and on every profile change; Rust rebuilds the whole menu (`tray.set_menu`, since
  in-place updates are unreliable on Linux) and ignores ids outside `[A-Za-z0-9_-]{1,64}`. Listening
  needs only `core:default`. The webview keeps running while the window is hidden, which is why this
  works in close-to-tray. The "Close to tray" preference (Settings → Desktop, default on) is kept by
  the Rust side in `desktop.json` in the app config directory (`src/prefs.rs`), because it must be
  known the moment the close button is pressed; the frontend reads and writes it through the
  `get_close_to_tray`/`set_close_to_tray` commands. On Linux the tray needs a desktop that shows
  app-indicator icons (GNOME needs an extension).
- **Accent-colored window and tray icon** — so the active server can be told apart by its icon, the
  window icon (title bar, taskbar, Alt-Tab) and the tray icon show the Packrat logo in the account's
  primary color (Settings → Appearance), the same picture as the in-app logo. The webview draws it
  (`frontend/src/lib/appIcon.ts`: the shapes shared with `PackratLogo` via `lib/logoShape.ts`, the
  `--primary`/`--primary-foreground` colors resolved to hex through a canvas, SVG → 256×256 PNG) and
  `frontend/src/hooks/useDesktopIcon.ts` sends the bytes to the `set_app_icon` command
  (`src/icon.rs`; it needs no capability permission, like `tray_set_servers`). Rust accepts only a PNG
  of at most 1 MiB, sets it on the `main` window and on the tray (no tray is not an error) and keeps the
  last one as `app-icon.png` next to `desktop.json`, so the next start builds the window and tray with it
  and never flashes the bundled icon. The hook waits until the account's accent is known (the login
  screen leaves the bundled icon), re-sends on an accent or theme change (Monochrome flips with the
  theme; a burst is debounced, an unchanged color is not re-sent) and does nothing on the web or Android.
  A server switch reloads the app, so the new server's accent applies once its preferences load. The
  window title follows the tray tooltip — "Packrat — <active server>", "Packrat" without one — and is set
  by `tray_set_servers`. Limits: the installed icon (exe, Start menu, a pinned taskbar shortcut) stays
  the static brand icon; macOS has no per-window icon, so only the tray changes there; on Linux the
  window icon works and the tray follows wherever the tray works.
  **Windows taskbar button:** Tauri's `set_icon` (and the builder's `.icon`) only set the *small* window
  icon (title bar, Alt-Tab), while the taskbar button shows the *big* one, which tao sets through a
  `set_taskbar_icon` that Tauri 2.12 does not expose. So `icon.rs` builds an `HICON` from the same PNG
  (`CreateIcon`, 32-bit straight-alpha BGRA) and sends `WM_SETICON`/`ICON_BIG` itself, on the main
  thread, in one small `unsafe` block (Windows-only code and the `windows-sys` dependency). It runs on
  every icon change and once at startup right after the window is built. The previous handle is freed only
  after the new one is installed, and only if we created it (never the exe's resource icon); every Win32
  failure is logged and ignored, so the small icon and the tray still update. In the *installed* app that
  alone is not enough: the NSIS Start-menu shortcut carries the app identifier as its AppUserModelID, and
  a window with that ID gets its taskbar button drawn from the shortcut's icon (the exe resource), not
  from `ICON_BIG` (checked with `WM_GETICON`: the window held the colored icon while the button stayed
  purple). So the first `apply` also gives the window its own ID, `<identifier>.window`, through its
  property store (`SHGetPropertyStoreForWindow`, the `windows` crate), which no shortcut has. Side effect (not yet
  checked on Windows, see W-38): the running window may no longer group under a pinned Packrat shortcut. A taskbar button that is
  pinned keeps the shortcut's static icon (checked on Windows 11: the running window of a pinned app
  shows the bundled icon, and stays that way after unpinning until the app restarts).
- **Launch at login** — Settings → Desktop → Startup ("Don't start at login" by default); the page calls the
  shell's `autostart_is_enabled` / `autostart_set` commands (`src-tauri/src/autostart.rs`). Linux and macOS
  use `tauri-plugin-autostart`; Windows writes the `Run` value itself, because the plugin leaves the
  exe path unquoted, which breaks for a path with a space (`C:\Users\John Smith\…`): the value is
  `"<exe>" --minimized`, and an unquoted value from an earlier version is rewritten quoted at startup
  (only if it exists — it never turns the entry on). The select reads the OS and never keeps a copy of its own for the login entry: an XDG autostart
  `.desktop` file in `~/.config/autostart` on Linux (for an AppImage it points at the AppImage), a
  `Run` registry value under `HKCU` on Windows, a LaunchAgent on macOS. The entry starts the app with
  `--minimized`. That argument only matters together with the **"Start at login, hidden in the tray"**
  option, which also sets the `startMinimized` pref in `desktop.json` ("Start at login" clears it,
  "Don't start at login" leaves it alone; the select shows hidden only when both are on): then the main
  window is created hidden and the tray icon is the only trace. A launch without the argument (the
  normal way) always shows the window, and so does one where the tray can't be used — building it
  failed, or on Linux nothing on the session bus hosts StatusNotifier indicators
  (`tray::is_available`) — so the app is never invisible. An autostart launch that finds the app
  already running (single instance) does not raise its window. **Not exercised on Windows or macOS**
  (see Known limitations).
- **Reconnect banner** — frontend only (`lib/connection.ts`, `ConnectionBanner`): see
  [`docs/FEATURES.md`](../docs/FEATURES.md#desktop-app-client-mode).
- **CSP** (`tauri.conf.json`) — scripts and styles are local-only, but `connect-src`/`img-src`/
  `media-src` allow any `http(s)`/`ws(s)` host because the server address is entered by the user.
  The window only ever loads the bundled frontend, never the server's pages, and the capability file
  (`capabilities/default.json`) grants no remote origins anything.
- **Auth/storage** — the saved servers ("profiles": `{id, name, url, lastUsedAt}`, plus which one is
  active) live in the webview's `localStorage` (`packrat.profiles`, `packrat.activeProfile`; not secret
  — see `lib/serverProfiles.ts`). Switching a profile sets the active one and reloads, so every query
  starts fresh against that server. Each profile's login **token** lives in the OS secret store —
  Windows Credential Manager, macOS Keychain, or the Linux Secret Service (GNOME Keyring / KWallet) —
  under service `io.github.matiss-norenbergs.packrat`, account `session-token:<profile id>`, via the
  `keyring` crate and the `token_get`/`token_set`/`token_clear`/`token_store_kind` commands in
  `src/token.rs` (all but the last take the profile id, which is restricted to `[A-Za-z0-9_-]{1,64}`).
  Tokens are never part of the profile list. The frontend loads the active profile's token into memory
  before the first render (`initTokenStore` in `lib/server.ts`, called from `main.tsx`), so `getToken()`
  stays synchronous and never serves another profile's token. **Upgrading** from the single-server
  version: the old `packrat.serverUrl` becomes the first profile (named after its host, active), a
  `localStorage` token moves to `packrat.token.<id>`, and the old keychain entry (`session-token`)
  is moved to that profile's account by `token_adopt_legacy` at startup (idempotent; it keeps its own
  token if both exist, and a failed move is retried on the next start, still for the first profile).
  Changing a profile's address or removing it deletes its token. **On Android** (experimental) there is
  no keychain the `keyring` crate can use, so the same commands are backed by a file instead, see
  [Android (experimental)](#android-experimental). If the keychain is unavailable
  (typically Linux without a running Secret Service) tokens stay in `localStorage`
  (`packrat.token.<id>`) instead of the login being dropped, and Settings → Desktop shows "Token
  storage: Local file (keychain unavailable)". **What this protects:** the token is no longer a readable
  file in the app data directory, so it isn't exposed by disk images, backups or syncs of AppData/the
  home folder. **What it doesn't:** malware already running as your user can ask the keychain for it
  (as can any app on a session that has the keychain unlocked) — it's the same credential a browser
  session would hold. Log out (or remove the server) to discard it. The server stores only a SHA-256
  hash of this token. **Upgrading a server to the version that introduced that signs everyone out
  once**: the desktop app's saved token stops working, the app falls back to the login screen, and
  you sign in again (no data is lost).
- **Updates** — manual, from Settings → Desktop → **Check for updates** (also from the login screen, so a
  version mismatch that blocks sign-in can be fixed signed out). Nothing contacts GitHub until
  the button is pressed and nothing installs until **Install and restart** is. The app reads
  `latest.json` from the newest GitHub Release, downloads the update for its platform, verifies its
  signature against the public key in `tauri.conf.json` (`plugins.updater.pubkey`) and only then
  installs and restarts. On **Linux only the AppImage** can update itself; `.deb`/`.rpm` installs
  have to be reinstalled by hand. The first release that contains the updater has to be installed
  manually; every release after it can be updated from inside the app.
- **Match server version** — Settings → Desktop → Updates also offers to install the release equal to
  the server's version (upgrade or downgrade; `src-tauri/src/match_update.rs`). The JS updater can't
  change its endpoint, so the Rust side builds a one-off updater for
  `…/releases/download/v<version>/latest.json`. The version comes from the server, so it is accepted
  only as a plain `X.Y.Z` before any request is made, and the same signature check applies. Debug
  builds (only) honor `PACKRAT_UPDATE_BASE_URL` to point it at a local mock release server.

## Releasing updates (one-time setup)

Updates are signed with a Tauri updater key pair — separate from OS code signing, and not tied to any
machine or user. Generate it **once**:

```
npx @tauri-apps/cli signer generate -w ~/.tauri/packrat-updater.key
```

- Put the **public** key (printed, and in `…key.pub`) in `src-tauri/tauri.conf.json` →
  `plugins.updater.pubkey` (already done).
- Add the private key file's contents and its password as the repository secrets
  `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. `desktop.yml` signs each
  platform's update file with them and fails fast if the key is missing.
- **Keep a backup of the private key and never regenerate it**: every installed app trusts this one
  public key, so a new key would leave existing installs unable to update (they would have to be
  reinstalled by hand).

`desktop.yml` also builds `latest.json` (`scripts/update-manifest.mjs`, tested with `npm test`) from
every platform's files and attaches it to the release. A dry run (Actions → Desktop → Run workflow)
builds and checks the manifest without publishing. Local `npm run build` does not need the key — the
update files are only requested by CI (`bundle.createUpdaterArtifacts`).

## Known limitations

- Launch at login was verified on Linux only (the `.desktop` entry under Xvfb); the Windows registry
  `Run` value (our own code since the quoting fix, compile-checked for Windows but not run there) and the
  macOS LaunchAgent (from the plugin) are untested.
- The multiple-server keychain handling (per-profile entries, moving the old single entry) and the
  Save dialog / folder picker were exercised on Linux only (Secret Service and the GTK dialogs under
  Xvfb). Windows Credential Manager entries, the Windows Save dialog and WebView2's download events
  (including whether it reports the same path it was given, which the staging step relies on — a
  canonical-path fallback covers spelling differences) and macOS are untested.
- Developed and exercised on Linux (WebKitGTK) only; macOS (WKWebView) and Windows (WebView2) are
  untested — in particular download handling, notifications and window-state.
- No code signing yet (updates are verified by the updater key, but the installers themselves are
  unsigned). Updates are manual — there is no automatic background update.

## Android (experimental)

The **same frontend** in the same Tauri shell, built for Android as a debug APK, as a **Browse-only**
app: it shows the server connection screen, signs in (with two-factor auth if the server has it on),
and then only the Browse pages — Browse home, show pages, artist pages and the item page with the touch
player (MP4/H.264, which Android's WebView plays natively). The management area (Dashboard, Library,
Downloads, Settings, …) is not part of the app: those routes redirect to Browse home, the Browse
header's **Manage** link is replaced by a menu with **Change server**, **Settings** and **Sign out**,
and the item page has no actions/edit menu and no Minimize (no mini player in the app). **Settings** is a
fullscreen dialog with Autoplay and Blur private items — per-device overrides of the server's settings,
stored in the app's localStorage and never sent to the server, following the server until changed — and
the app and server versions; Back closes it (docs/FEATURES.md → *Android app (Browse-only)*). The Browse pages are the
web's own, made responsive for phones — no separate mobile UI. Not part of releases.

**How it is put together**

- `src-tauri` is a library crate (`src/lib.rs`, `pub fn run()` with Tauri's mobile entry point) plus
  the desktop binary (`src/main.rs`, which only calls `run()`). Everything desktop-only — tray, single
  instance, autostart, updater (and "Match server version"), window state, downloads and the
  Settings → Desktop shell preferences, the OS keychain — is compiled only under `cfg(desktop)` and
  its plugins sit in desktop-only `[target]` tables in `Cargo.toml`. Android keeps the notification,
  opener, dialog and process plugins and the `token_*` commands. Capabilities are split by platform
  (`capabilities/default.json` for desktop, `capabilities/mobile.json` for Android), and
  `tauri.android.conf.json` drops `plugins.updater` and the window size for the Android build.
- The Android Studio project is committed under `src-tauri/gen/android` (generated by
  `tauri android init`, then edited: the launcher icon, a network security config, and
  `MainActivity.kt`). Re-running `init` would overwrite those edits. The **launcher icon** is a
  hand-made adaptive icon (purple gradient background, white vector glyph inside the safe zone, a
  monochrome layer for themed icons; legacy PNGs below API 26) — **don't run `npx tauri icon`**, which
  rewrites it with a whole-square PNG foreground that launchers magnify and crop (it also overwrites the
  desktop icons). `tauri android build` and CI leave `res/` alone. See docs/architecture.md →
  *Launcher icon (Android)*.
- **`MainActivity.kt`** insets the content view natively by the status bar, navigation bar, cutout and
  keyboard (the frontend has no `env(safe-area-inset-*)` handling), and holds the **fullscreen bridge**:
  `window.PackratAndroid.setImmersive(enabled)`, a single `@JavascriptInterface` method added in
  `onWebViewCreate`. The player calls it when it enters/leaves fullscreen (Android's WebView never hides
  the system bars by itself); it hides the status and navigation bars (a swipe shows them briefly),
  drops the insets padding so the video fills the screen, and makes Back leave fullscreen. The bars are
  also restored when the app goes to the background. The bridge only changes the system bars, and it
  ignores calls unless the WebView is on the app's own origin (`tauri.localhost`) — the WebView only
  loads the bundled frontend anyway (no `url` on the window, CSP `frame-src 'none'`, external links go to
  the system browser). See docs/architecture.md → *Fullscreen bridge (Android)*.
- **Back gesture**: Tauri's `AppPlugin` handles it (wry's own handler is off in `TauriActivity`): it
  goes back in the WebView history — the app's page history — while there is any, and only then leaves
  the app; the app's redirects all replace the history entry, so that is normally at Browse home.
- The frontend takes the desktop client path (server profiles, bearer token) and hides what the
  Android build doesn't have: `isTauriMobile()` / `isTauriDesktop()` in `frontend/src/lib/server.ts`
  gate the tray sync, download toasts, the app update entry and version-mismatch notice, and the shell
  settings of Settings → Desktop; `isBrowseOnlyApp()` (`frontend/src/lib/appMode.ts`) is the
  Browse-only gate.
- **Session tokens** are kept by the shell in `session-tokens.json` in the app's private data
  directory (`FileStore` in `src/token.rs`, written atomically, 0600). Android sandboxes that directory
  per app, but the file is **not encrypted**; an Android Keystore-backed store is a later step.

**Reaching the server.** The phone needs the **Tailscale app running** (the Packrat app can't start
or manage it). Use the server's tailnet address: HTTPS (`https://<machine>.<tailnet>.ts.net`, e.g.
with `tailscale serve`) is recommended; plain `http://<tailnet IP or name>:50505` also works, because
the spike's network security config (`gen/android/app/src/main/res/xml/network_security_config.xml`)
**allows cleartext traffic to any host** — to be tightened before anything is released. The page's
origin is `http://tauri.localhost` (Tauri's default on Android; `useHttpsScheme` is deliberately not
set, so both http and https servers are allowed — an https origin would block http servers as mixed
content). That origin is in the server's default `CORS_ALLOWED_ORIGINS`; if you set the variable, keep
`http://tauri.localhost` in it.

**Get the APK from CI.** `.github/workflows/android.yml` runs on PRs touching `desktop/` (or the
workflow itself) and on demand. A frontend-only change doesn't trigger it — the build takes 10-20
minutes — so to try one on the phone, start it by hand for your branch: *Actions → Android → Run
workflow*, pick the branch, or `gh workflow run android.yml --ref <branch>`. Download the
`packrat-android-debug-apk` artifact (kept 7 days) from the run's **Artifacts** section; it is a zip
(~40 MB) holding `app-universal-debug.apk` (~150 MB: a debug build keeps the Rust debug symbols). The
run's summary lists the APK's path and size; the job checks it carries only the arm64-v8a library.
A failed run uploads `android-build-logs` (Gradle reports, Cargo build-script output).

**Install it.** Either `adb install -r app-universal-debug.apk` with USB debugging on, or copy the
`.apk` to the phone and open it (allow "Install unknown apps" for the file manager or browser). The
APK is signed with a debug key: Android may warn, and an APK from a different machine's debug key
can't update an installed one (uninstall first; that also deletes the saved servers and logins).

**Build it locally.** Prerequisites: Android Studio (or the command-line SDK) with the Android SDK
Platform 37 and the NDK (`ndk;29.0.13846066`, the version CI uses), Java 17, `ANDROID_HOME` and
`NDK_HOME` set, and the Rust target (`rustup target add aarch64-linux-android`; add the others for
other ABIs). Then:

```
cd desktop
npm ci && (cd ../frontend && npm ci)
npx tauri android build --debug --apk --target aarch64
```

The APK is `src-tauri/gen/android/app/build/outputs/apk/universal/debug/app-universal-debug.apk`. `npx tauri android dev` runs it
on a connected phone or emulator against the Vite dev server (the dev page's origin differs, so the
server's `CORS_ALLOWED_ORIGINS` must list it).

**Known limitations**

- Browse only: no Library, Downloads or Settings. Saved servers can be switched and added (header
  menu → Change server) but not renamed or removed in the app; uninstalling clears them.
- The content is inset by the status bar, navigation bar, cutout and keyboard natively
  (`MainActivity.kt`) rather than drawn edge-to-edge (the status bar area shows the window background).
- Token stored unencrypted in the app's private storage (see above).
- Debug-signed only; no release signing, no Play Store, no updater (the app is updated by installing
  a newer APK).
- No downloads (backups etc.): the desktop download handler and Save dialog are desktop-only.
- arm64 (`aarch64`) only in CI; cleartext allowed to any host.
- Built only in CI; the Browse-only mode, the fullscreen bridge and the back gesture are **not yet
  tried on a device**; see the Android checklist in
  [`TESTING.md`](TESTING.md#4-android-checklist-experimental).
