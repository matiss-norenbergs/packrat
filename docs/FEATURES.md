# Features

A guide to every page in Packrat and how it works. For the underlying architecture (backend
package layout, data flow, deliberate scope cuts), see [`architecture.md`](architecture.md); for
the raw REST surface, see [`api.md`](api.md).

Packrat requires signing in — the first time you open it, a one-time setup wizard creates the
single admin account (there's no multi-user support). See "Auth and CSRF" in
[`architecture.md`](architecture.md) for the session/CSRF mechanics.

## Desktop app (client mode)

Platform support and testing: Windows is the primary target (tested by hand against a checklist), Linux
has end-to-end tests in CI, macOS is untested and no longer built or shipped with releases (Mac apps
installed from an earlier release get no further updates) — see [`desktop/TESTING.md`](../desktop/TESTING.md).
**Android** is experimental (a debug APK from CI) and **Browse-only**: after the same connect and
sign-in screens as the desktop app it shows only the Browse pages, with a small header menu for
changing server and signing out — no Dashboard, Library, Settings or other management pages, and no
tray, startup, downloads or app updates (the login screens have no update link). It keeps logins in
the app's private storage. See **Android app (Browse-only)** under [Browse](#browse) and
[`desktop/README.md`](../desktop/README.md#android-experimental).

The same frontend also runs inside a desktop shell (Tauri) as a thin client for a Packrat server you
already host — there's no bundled backend. On first launch it shows **Connect to a server**: enter
an address (`192.168.1.20:50505`, or a full `https://…` URL; a bare host defaults to `http://`).
The app checks `GET /api/health` before saving it, then shows the usual setup/login screen. If the
server can't be reached at startup, a "Can't reach the server" screen offers **Retry** and **Change
server**. If the server revokes the session while the app is open, it drops back to the login screen.
The web UI does the same: a session that was revoked from another device, expired, or ended by a
password change returns to the login screen on the next failed request (or, on an idle page, within
about 30 s of the live connection dropping), and no library data stays on screen.

**Title bar.** The desktop window has no native title bar; the app draws one across the top, in the
sidebar's colors (so it follows the theme and accent). On the left are the Packrat logo and name, the
sidebar toggle and **Back** / **Forward**; on the right the server switcher (signed-in screens only, see below), a little space, then
**Minimize**, **Maximize** (**Restore** while maximized, however the window got there) and **Close**, which turns red on hover. The empty space, the logo and the name drag the window,
and a double click on them maximizes or restores; the name is not a link and cannot be selected. The bar
is the only place for the brand: the sidebar starts at **Browse Library**, and the menu header and drawer
of a narrow window have no logo or name either. Close does what the native button did, so with **Close to tray** on it hides
the window. Back and Forward move through the pages visited in the app and are disabled when there is
nowhere to go, on the connect screen, and while a dialog, panel or menu is open. The window buttons and
dragging keep working with a dialog or viewer open, without closing it. The bar is on every screen
(including while the app is loading and the error screens) and hidden while a video or image is
fullscreen. It is 38 px tall, 44 px on a touch screen. The window title (taskbar, Alt+Tab) is set as
before. Windows 11 **Snap Layouts** do not appear when hovering Maximize; snapping by dragging to a
screen edge or with Win+arrows works. The web UI and the Android app have no such bar.

**Browse pages** (home, show, artist and item pages) have no header of their own in the desktop app: the
content starts directly under the title bar. There the sidebar toggle's place holds **Manage library** (the
Browse header's icon, with a tooltip), which goes to the Dashboard like the web header's **Manage**. It is
disabled while a dialog, panel or menu is open, and **Back** / **Forward** don't move. The title bar's search
is the only search; Browse home is reached with **Back** or from the search (**Browse Library**).

**Server switcher.** Every signed-in screen, including Browse, the item player and compare play, has the
switcher in the title bar just before **Minimize**: a server icon, the current server's name and up/down
chevrons from 1024 px of window width, the icon alone below that. A long name is cut off with "…" and never
reaches the search box or the window buttons. Its tooltip and accessible name are **Switch server (name)**,
and renaming the server updates it at once. The menu opens downwards, aligned to the button's right edge: the
saved servers (the current one ticked), **Add server…** and **Manage servers** (Settings → Desktop, from Browse
too). Under the current server's address a third line reads **Server vX.Y.Z**; it is missing while the version is
loading or if it can't be fetched, other saved servers are not asked, and the login, "Can't reach the server" and
Android menus don't have it. Escape, or a press on the page or elsewhere on the bar, closes it, and focus returns to the button. It is
disabled while a dialog, panel or menu is open. It is not on the connect, login (which has its own **Change
server**), loading or error screens. The sidebar and the narrow window's drawer have no switcher.

**Collapsible sidebar.** In the desktop app a button in the title bar, between the name and **Back**
(**Collapse sidebar** / **Expand sidebar**), or **Ctrl+B**, turns the sidebar into a narrow icon rail
(52 px) and back; the choice is remembered on this device. The rail has **Browse Library**, one icon per
page (the same feature switches and settings hide pages), and at the bottom **Actions** (only when host
actions are configured) and **Log out**, which open the same menus and do the same
things. Every icon has a tooltip to its right and an accessible name. The status dots on **Downloads** and
**AI Enhancement** stay on their icons, and the tooltip says what they mean. The version lines (with their update dot) show only when expanded. The rail scrolls if the window is too short.
The button is disabled on screens without a sidebar (compare play, login,
connect, error screens, and a window zoomed in so far that the menu drawer replaces the sidebar) and
while a dialog, panel or menu is open; **Ctrl+B** does nothing then, nor while typing in a text field. On
Browse pages **Manage library** takes its place and **Ctrl+B** does nothing.
The drawer of a narrow window is always full width with labels. The web UI and the Android app have no
collapsing.

**Search.** The title bar has a **Search Packrat** box in the middle, on every signed-in screen including
Browse and the players; click it or press **Ctrl+K** (also while typing in another field, but not while a
dialog, panel or menu is open, or in fullscreen). A list opens under it over a dimmed page; the title bar
stays usable. **Up** / **Down** move (wrapping), **Enter** opens, **Esc** closes and returns focus to where
it was; a click outside, **Tab**, another page, **Back** / **Forward** or a dialog close it too, and the
typed text is dropped. It is not on the connect, login, loading or error screens.

- With nothing typed: **Recently played** (up to 5 items, most recent first, only ones actually played),
  then **Go to** (Downloads, Library, Collections, Browse Library, Settings).
- With text: **Pages** (names that match; the same pages the sidebar shows), **Library** (the top 3 of the
  Library's own search, in the Library's sort order), **Collections**, **Artists** and **Tags** (up to 3 each,
  names that contain the text, with their item counts), then **See all results** (in the Library, `/library?q=…`; on a Browse page it says **in Browse** and
  filters Browse instead, `/browse?q=…`). Empty
  groups are hidden. While the search runs the Library group says **Searching…**; a failed request offers
  **Try again**.
- An item opens its page (the Browse player when you are on Browse). A collection opens in the Library
  (its Browse page when on Browse), an artist as the Library's artist filter (the artist's Browse page when
  on Browse or when the Library is in the Folders view, which has no artist filter), a tag as the Library's
  tag filter.
- **Privacy:** private items have blurred thumbnails and hashed titles, and private collections, artists and
  tags hashed names, until the page's **Reveal all** is on. Hovering never reveals. Browse pages have no
  such switch, so there they are always masked, whatever Browse's own blur preference says. Nothing typed or
  found is saved on the device.

**Several servers.** The app keeps a list of saved servers ("profiles": a name, an address and when it
was last used) and talks to one at a time; each profile has its own login, so switching back to a
server you were signed in to needs no password. The title bar's server switcher (above) shows the current
server's name; its menu lists the saved servers (the current one ticked), **Add server…** and **Manage
servers**. Picking another server reloads the app on it. In the sidebar footer a **Desktop** line shows the app's
own version (no update dot; it links to Settings → Desktop). It replaces the web UI's "Packrat" line, which shows
the server version with an update dot and releases link. **Add server…** opens the connect screen
(address, an optional name — the host if left empty — and a **Cancel** back to the current server;
connecting to an address that is already saved just switches to it). The login screen's and the
"Can't reach the server" screen's **Change server** open the same list. Settings → Desktop → **Servers**
is the table of profiles: name, address, last used (name and address share the spare width); **Edit** renames a server or changes its address
(the new address is checked against `/api/health` first, and changing it signs you out of that server
on this device — a login is never sent to a different address) and **Remove** forgets a server and
deletes its saved login (asks first; removing the current server goes to the connect screen). An app
that had one server and login before this existed keeps both: they become the first profile.
Removing a server or changing its address first asks the old server to end that login (a quick,
best-effort request with a ~3 s limit — an unreachable server never blocks it), so the session also
disappears from Settings → Account → Sessions there instead of lingering until it expires.

Unlike the browser, the desktop client authenticates with a bearer token instead of cookies (the
server's `CORS_ALLOWED_ORIGINS` must include the app's origin — the Tauri defaults are built in).
The token — one per saved server — is kept in the OS keychain (Windows Credential Manager, macOS
Keychain, Linux Secret Service) rather than a plain file; where there is no keychain it falls back to the app's local
storage, and Settings → Desktop → Servers says which is in use ("Token storage: OS keychain" / "Local file
(keychain unavailable)"). A login from before this change is migrated automatically. This keeps the
token out of readable app data (disk images, backups), not out of reach of malware running as you.
None of this applies to the web UI, which behaves as before. See "Auth and CSRF" in
[`api.md`](api.md#auth-and-csrf). The shell lives in [`desktop/`](../desktop/README.md). Inside it,
http(s) links open in the system browser, desktop notifications go through the OS (Settings toggle
unchanged), downloads such as backups are saved to your Downloads folder (never overwriting a file, and without a
needless " (1)" added to the name; see **Downloads** below), and the window remembers its size and position. Starting the app a second time just
brings the existing window forward (single instance). A **tray icon** (left click, or "Show
Packrat" in its menu, restores the window; "Quit" exits; with saved servers its menu also has a **Servers**
submenu — the current one checked, and the tooltip names it — where picking one switches to that server and
shows the window) goes with **Close to tray** — Settings →
Desktop, on by default — which makes the window's close button hide the app to the tray instead of
quitting, so it keeps running. The window and tray icons wear the Packrat logo in your primary color
(Settings → Appearance), following accent and theme changes live and each server's own accent after a
switch, so the active server is recognizable by its icon (macOS changes only the tray; the installed
icon and a pinned taskbar shortcut stay the brand purple). The window title and tray tooltip read
"Packrat — <server name>". Settings → Desktop is laid out as cards — Servers, Window and startup, Downloads, Updates — with each
setting's explanation in an info popover next to its label (Servers and Downloads explain the card itself from an icon
next to the card title). The **Startup** select (Settings → Desktop; "Don't start at login" by default) offers
"Start at login" and "Start at login, hidden in the tray". Whether it starts at login is the operating
system's own startup entry (read from the system each time, not a copy of our own), so the select stays
right if you change that elsewhere. The hidden option makes those automatic launches keep
the window hidden with just the tray icon; opening the app yourself always shows the window, and if
the system tray isn't available (for example GNOME without an indicator extension) the window is
shown anyway so the app never disappears. If the server becomes unreachable while the app is open (found out
by a failed request or a dropped live-update connection, then confirmed against `/api/health`), a
"Can't reach the server — retrying…" pill appears at the top with a **Retry now** button; it checks
again every few seconds, disappears on its own when the server answers, and refreshes the data on
screen.

**Downloads** show a toast: "Downloading <file>…" turns into "Saved to <path>" with a **Show in
folder** button (or "Download failed"). The OS "Download complete" notification is only sent when
the window isn't focused (hidden to the tray, minimized or behind another app), so you don't get
both. The browser keeps its own download UI. Settings → Desktop → **Downloads** has two settings:
**Save to** shows the folder downloads go to (your system's Downloads folder until you pick one
with **Change…**, a native folder picker; **Use default** goes back; a chosen folder that no longer
exists falls back to the default; "Your system's Downloads folder." shows under it while it's the default,
and its ⓘ icon says that existing files are never overwritten), and **Ask where to save each download** (off by default — then
nothing changes from the above). With it on, every download opens the system's Save dialog with
the server's file name filled in, starting in the folder you last saved to (the **Save to** folder
the first time). The file is fetched first and the dialog appears once it's complete; cancelling
the dialog discards the file and shows no message, and a failed fetch shows "Download failed" with
nothing left behind. Both settings are per computer, kept by the shell.

**Version mismatch notices**: after login, if the server's version (`GET /api/version`) differs from
the app's, a dismissible notice with an **Open settings** button appears. Server newer: "Your server
(vX) is newer than this app (vY). Update the app in Settings → Desktop". App newer: "Your app (vX) is
newer than your server (vY). Some features may not work until you update the server — or install the
matching app version in Settings → Desktop." "dev" or other non-semver versions and equal versions
never show one. A dismissal is remembered per direction and (server version, app version) pair, so it
doesn't nag but returns after the next change to either.

**Updates** are manual: Settings → Desktop shows the installed version, the server's version
(**Server version: X**) and a **Check for updates**
button. If a newer release exists it offers **Install and restart**, which downloads it, verifies its
signature against the key built into the app, installs and restarts. Nothing is checked or downloaded
automatically. On Linux this works for the AppImage only (`.deb`/`.rpm` installs are updated by
reinstalling). While an update downloads (either kind) the section shows "Downloading update…" with the
percent on the right, a progress bar, and "Packrat will restart when it's done." underneath; if the
download size isn't known the bar sweeps and there's no percent. See
[`desktop/README.md`](../desktop/README.md#releasing-updates-one-time-setup).

**Match server version** (same section): when the server runs a release version (plain `X.Y.Z`) that
differs from the app's, **Match server version** installs the app release equal to the server's —
an upgrade or a downgrade. It first checks that a build is published, then asks for confirmation
(a downgrade warns that older versions may lack features), then downloads with progress and restarts.
If the versions already agree it says "Matches your server". A server with no published desktop build
shows "No desktop build is published for server version X"; the download is signature-verified like
any update, and the release manifest must offer exactly the requested version (otherwise the
install is refused with an error). Never automatic; **Check for updates** still looks for the latest release.

**Updating from the login screen**: so an app/server mismatch that blocks sign-in can still be fixed, the
signed-out screens in the desktop shell (password step, first-run setup, "Connect to a server" and "Can't
reach the server") show a quiet line under the card: "Desktop vX.Y.Z · **Check for updates**" (the version is
hidden until it resolves; not shown on the two-factor step or in the web UI). It opens an "App updates" dialog
with the same panel as Settings → Desktop (check, install and restart, progress, errors). The entry doesn't
depend on any server. On the login screen the dialog also offers **Match <server name> (vX.Y.Z)** for the
selected server, but only when that server's version could be read and is a plain release version; otherwise
the option is simply absent. Connect and "Can't reach the server" offer Check for updates only. While an update is downloading or installing the dialog can't be closed (Escape, clicking outside and the X are ignored); it closes normally again if the install fails.

For development, `VITE_DESKTOP=true npm run dev` runs the client mode in a plain browser (add
`http://localhost:5173` to `CORS_ALLOWED_ORIGINS` on the server).

## Browse

A Netflix-style homepage for your library, distinct from the Library page's flat grid/folder
browsing below — a hero banner plus horizontally-scrolling rows: **Continue Watching** (videos
with saved playback progress — see the Library player below), **Recently Added**, and rows grouped
by show/collection and by artist. Meant for casual "what do I watch next" browsing rather than
searching/filtering, which is what the Library page is for.

Browse has a minimal header of its own (logo, search, **Manage**) on the web and in the Android app; the
desktop app has [no Browse header](#desktop-app-client-mode). A search (`/browse?q=…`) replaces the rows
with **Results for "…"**; in the desktop app a **Clear** button beside that heading returns to the
unfiltered page.

The hero banner loads the item's thumbnail as a resized WebP from `GET /api/image` rather than the
full-size file: the `<img>` carries a `srcset` of 720/1080/1280/1920 px candidates with
`sizes="100vw"`, so the browser picks the smallest one covering its width × device pixel ratio.
`src` stays the original file URL, and if the resized request fails the hero falls back to it so the
banner never goes blank. The next slide is fetched ahead in a hidden `<img>` with identical
attributes, so rotation does not wait on the network or a cold resize. The Library grid/list/strip
keep the pre-generated small/medium tiers.

The other Browse pages: a **show page** (`/browse/collection/:id` — a cover banner, the artist, the
episodes per season, similar content), an **artist page** (`/browse/artist/:id` — the artist's picture
and everything assigned to them, a row per collection) and the **item page** (`/browse/:id` — the
player with a short description under it: title, artist, collection and tags, date/size/year, the
[info chips](#item-page-info-card), the description and source link, the item's [Favorite thumbnails](#thumbnail-gallery) when it has any,
and "More from this collection"). A **mini player** keeps a minimized
item playing in the bottom-right corner while you browse (not in the Android app, see below).

**Phones and tablets.** The same pages adapt to the screen; there is no separate mobile UI:

- Rows scroll by swiping and settle on a tile edge. With a touch screen the rows have no arrow
  buttons over the edge tiles, and the page dots under a row are only an indicator (with a mouse,
  the hover arrows and clickable dots work as before).
- The hero pauses its rotation while the mouse is over it, while keyboard focus is anywhere inside it, and after
  you press Pause; with the OS "reduce motion" setting it starts paused (Play, Previous and Next still work) and
  the rows scroll without animation. Its buttons also appear when they have keyboard focus.
- The hero's previous/pause/next buttons and the Continue Watching tiles' remove (×) button appear on
  hover with a mouse and are always shown with touch input; buttons in the header, the player's back
  and minimize buttons, the hero's buttons and the mini player's buttons have a 44 px tap area on touch.
- On short landscape screens (a phone turned sideways) the hero and show banners are lower, with a
  smaller title, so a row is visible under them.
- Search results are two tiles per row on phones.
- The artist page's picture is smaller on phones (6rem, 8rem from 640 px, the full 12rem from 768 px)
  so the name fits next to it.
- **Item page:** in portrait (a phone held upright, a portrait tablet) the player is 16:9 at the top
  and the description scrolls below it; in landscape (desktop windows, a phone turned sideways) the
  player fills the screen as before, with the description below it. The touch player (tap for the
  controls, double-tap to skip, settings cog, fullscreen) is described under [Media player](#media-player).
- The **mini player** is narrower on phones (16rem instead of 20rem) and, while it is open, the page
  gets extra room at the bottom so the last row can be scrolled out from under it.
- Page heights use the dynamic viewport (`dvh`), so a phone browser's collapsing address bar doesn't
  hide the bottom of the page or the player.
- **Errors:** a request that fails shows a short message with a **Retry** button (44 px high on touch)
  instead of skeletons forever or an empty-state text: the whole page when the collections can't be
  loaded, and separately Recently Added, Continue Watching, a collection's row and the search results.
  "Nothing downloaded yet." and "No matches." only appear after a request that succeeded.

### Android app (Browse-only)

The Android app is the same frontend with only Browse in it. After connecting and signing in it opens
Browse home; every other page — `/` (the Dashboard on the web), Library, Downloads, Settings and the
rest, or any unknown address — redirects to Browse home instead (a replace, so Back doesn't return to
it). The sign-in and connect screens work as in the desktop app.

- **Header:** the logo and search as usual; instead of the **Manage** link there is a menu button
  (☰) with the current server's name, **Change server** (the menu then lists the saved servers in
  place, with a **Back** row — picking one reloads the app on it, signed in with that server's own
  login — and **Add server…**; no "Manage servers", since Settings isn't in the app), **Settings**
  (below) and **Sign out**.
- **Item page:** the actions menu (⋮) next to the title — editing details, deleting and the other
  management actions — isn't shown, and neither is **Minimize**: there is no mini player in the app.
  Leaving an item (Back, or opening another page) stops its playback. A ghost item's page only says
  that it has no downloaded file.
- **Settings** (from the header menu) opens a fullscreen dialog with this device's
  preferences:
  - **Autoplay** — start a video as soon as its page opens (no help line under the switch).
  - **Blur private items** — blur private items' thumbnails and covers until tapped (the same blur as
    on the web).
  - **App version** — the app's version and the server's (or "Unavailable" when one can't be read).

  The two switches start out **following the server**: Autoplay mirrors Settings → Library →
  Autoplay, and Blur private items is on unless Settings → Privacy → "Show private items unblurred in Browse" is on.
  Under each switch a hint says "Following the server setting" or "Set on this device". Flipping a
  switch (or the Autoplay switch in the player's [settings menu](#player-settings-menu)) stores a choice
  **on this device only** (the server's settings are never changed, and other
  devices and the web UI are unaffected); "Use server setting" drops that choice and follows the
  server again. The change applies at once (tiles re-blur or un-blur without a reload). Back (or the
  ✕) closes the dialog and stays on the page.
- **Fullscreen video** hides the status and navigation bars (a swipe from the edge shows them for a
  moment); they come back when fullscreen ends, when the app goes to the background and when you
  leave the item page. Back while fullscreen leaves fullscreen.
- **Back gesture:** goes back through the pages you opened in the app, and leaves the app only when
  there's nothing to go back to (normally Browse home).

## Touch and small screens

Help (ⓘ) and warning icons show their text on **hover with a mouse** and on **tap with touch** (tap again, tap elsewhere or Escape closes it; Enter/Space work from the keyboard). With touch input the controls listed in "Responsive Browse" (hero Play, home link, search clear, the item page's ⋮, help icons) are at least 44 px to hit; the pages fill the visible height of a mobile browser, so bottom bars stay in view.

## Dashboard

The landing page. Two cards summarize current state at a glance, followed by charts:

- **Downloads** — active, queued, and completed-today counts, with a link to the Downloads page.
- **Library** — video count, audio count, image count, and total storage used across the whole
  library.
- **Charts** — Library Growth, Media Types, Items by Resolution, Storage, Top Artists, Top Tags. With privacy on (or not yet known:
  the settings are still loading or failed), Top Artists and Top Tags leave out private artists / tags entirely (the next ones fill the top 8); when every candidate is private the chart
  shows "No data yet".

Read-only — it's a summary view, not a control panel. The cog button in the header opens a popover
with a switch per card (the two summary cards and all six charts); **Save** hides the switched-off
ones. The choice is stored server-side (`dashboardHiddenWidgets`), so it's the same on every
device, and hidden cards aren't rendered, so they don't fetch their data — the page waits for the settings
before showing any card (placeholders in the same layout, cog disabled; no wait when they're already cached from
another page), and if that request fails it shows every card. Cards added in future
versions show up by default. Hiding everything shows a hint pointing at the cog.

## Downloads

The live download queue.

- **New Download** — paste any URL `yt-dlp` supports. While it runs, its library item shows in the
  Library as a [ghost](#ghost-items) and is filled in when the file lands.
  - Pick a collection (optional). Selecting one inherits its default type/quality, and — if set —
    its Season #, Year and Artist (only the Artist is inherited — the nearest ancestor's, when the collection has none; Year and Season # come from the chosen collection itself) and
    filename template (only if that field is empty) defaults (see Collections below). It never
    clears a field, but a value the collection defines replaces what is in that field.
  - Video, audio, or **Image**, quality/format, and an optional filename override (defaults to the
    source's title; see **Filename Template** below). Image is for a direct link to a single image file — no `yt-dlp` involved, no
    gallery/multi-image support (a real gallery-site integration is a possible future addition, not
    this). The image is re-encoded per Settings → Downloads → "Image conversion format" (default
    JPEG) and doubles as its own thumbnail.
  - **Video quality** — Best, a height cap (2160p, 1440p, 1080p, 720p, 480p, 360p) or Worst. A cap picks the
    highest version of known height at or below it. When the source does not say how tall its video is (a
    bare link to a video file, for example), a cap can't be checked, so the file is downloaded as it is
    instead of failing; a source whose versions are all known and all taller than the cap still fails with
    "Requested format is not available".
  - A live preview card (thumbnail/title/uploader/duration for video/audio; the image itself for
    Image) fetches before you submit, unless "I trust this source" is enabled in Settings →
    Downloads. If the URL matches something already in the library, a duplicate warning is shown
    but doesn't block submission; if the matching item is private (private collection, artist or tag,
    with privacy on) its title is shown hashed. Every preview image request — the Image type's own preview and
    the yt-dlp-reported video/audio thumbnail alike — is proxied through the backend rather than
    fetched directly by the browser, so it honors a configured proxy (see Settings → yt-dlp below)
    the same way the real download does. The yt-dlp-reported thumbnail (chosen by the page) is not
    fetched from private, loopback or link-local addresses — the preview just falls back to the
    placeholder — while the Image type's typed URL may point at a LAN host. Images over 25 MB (200 MB for an Image-type download) are
    refused with "image larger than the N MB limit".
  - **Playlists**: pasting a playlist URL offers a mode — download just the one video ("current"),
    the entire playlist, a numbered range, or the first N entries. The server re-resolves the
    playlist itself at submit time rather than trusting a client-built entry list. A link that is
    only a playlist (`playlist?list=…`, not `watch?v=…&list=…`) has no single video, so "Only this
    video" is disabled there (tooltip: "This link is a playlist, not a single video.") and the API
    refuses it; the dialog falls back to the entire playlist.
  - **Advanced** section (an ⓘ next to its heading, "About Advanced": "Optional. Replaces what yt-dlp reports and is
    written into the file's metadata tags."; the dialog itself has no description): Title/Artist/Year/Season #/Sequence # overrides (applied once the
    download completes, taking priority over whatever yt-dlp reports), Tags, and a "Generate NFO"
    checkbox (writes a Kodi/Jellyfin-style `.nfo` sidecar alongside the file). Once the link
    preview has a title, the Title field shows a small button at its right edge ("Use the fetched
    title") that copies that title into the field as editable text and puts the cursor at the end;
    it hides while the field already equals the title. The field is never pre-filled, so an empty
    Title still means no override. Bulk Download rows have the same button, using that row's own preview.
  - **Filename Template** — names the file (and optionally its subfolders) from the download's own
    details, e.g. `{artist}/{title}` or `{title} S{season:02}E{sequence:02}`. Tokens: `{title}`,
    `{uploader}` (also `{channel}`), `{date}` (upload date, `YYYYMMDD`), `{artist}`, `{year}`,
    `{season}`, `{sequence}`, `{collection}`; click one under the field to insert it, or open the
    builder next to the field for a live preview using what's already filled in (title, artist,
    year, season, sequence, collection, plus the video's uploader and date when the preview fetched
    them). A token with no value is simply left empty (there is no "skip this part if empty"). After a colon a
    token takes a modifier: digits zero-pad a number (`{season:02}` → `01`), and anything else joins
    the words of the value (`{artist:.}` → `Rick.Astley`). A `/` makes subfolders inside the
    collection's folder; each part is cleaned of characters the file system doesn't allow (and a Windows reserved
    device name such as `CON`, `NUL`, `COM1` or `LPT1`, with or without an extension, gets a `_` added
    to its name: `con.mp4` → `con_.mp4`, on every platform; names that already exist are never renamed
    for this, and submitting a file, folder or collection name unchanged is not a rename), and parts
    that end up empty are dropped. A `%` in a name (a title like `100%` or `%(title)s`) is kept as a
    literal character; it is never expanded by `yt-dlp`'s own template syntax. Characters that can't be used are flagged under the field. A
    collection can supply a default template (see Collections), which a template or filename typed
    here overrides; a plain **Filename** beats both. The Bulk Download rows have the same field.
    A download never overwrites another file: if the name is already taken in the folder (a ghost
    filled in by **Download now**, a redownload that changes container, an image converted to another
    format), the new file gets a ` (2)` suffix (` (3)`, …) before the extension.
    The same goes for a *different* video that would get the same file name as an existing library
    item (e.g. two uploads with the same title, or a reused literal **Filename**): it is downloaded
    again under its own name, `Name [video id]` for the default title-based name, `Name (2)`,
    `Name (3)`, … for a name you chose, and the existing item keeps its file. A *chosen* name is a
    collection's filename template, a literal **Filename** or a filename prefix: any of them makes
    a clash get ` (2)`, ` (3)`, …. Only fully default naming (no template, prefix or literal name)
    gets ` [video id]`. A file in the folder
    that no library item owns is still picked up as before.
- **Bulk Download** — queue several URLs at once from a set of rows (each with its own
  collection/type/quality/format/tags/advanced fields, and its own optional per-row preview), or
  paste a list of URLs (one per line) into a textarea and add them all as rows in one go. Up to 50
  rows per batch. Rows alternate background shading so it's easy to tell where one ends and the
  next begins when scanning a long list. "Skip duplicates" avoids re-queuing a URL already in the
  library, and queues a URL (or a video id, for playlists) that appears more than once in the same batch only
  once; the result toast counts those separately ("N duplicate in this batch") and History records them as
  duplicates ("Duplicate within this request").
- **No queue limit** — any number of downloads can wait for a free slot; queueing is instant. A bulk
  request of hundreds of URLs (Bulk Download, a playlist, **Retry** on many history entries, **Queue
  download** on many known subscription items) answers at once with every item queued, however busy the
  workers are, and the **Queued** count is always exactly the number of downloads waiting. They run
  strictly in the order they were queued, `Max concurrent downloads` at a time. Cancelling a download that is
  still queued takes it out of the line immediately and it never starts — even if you cancel at the very
  moment a free slot picks it up, it ends **Cancelled** and nothing is downloaded.
- **Queue list** — each row shows a thumbnail, title, status badge, and live progress (percent,
  speed, ETA) while downloading, streamed over WebSocket rather than polled. A failed or
  interrupted row shows its error message inline.
  - While a download is still in flight (queued/fetching metadata/downloading/processing), the
    row's action button **cancels** it.
  - Once it reaches a terminal state (completed/failed/cancelled/interrupted), the button instead
    **removes it from the queue list** (with a confirmation) — this only deletes the queue-history
    row, never the downloaded file itself. Deleting several at once is one all-or-nothing request: if any
    of them has become active meanwhile, nothing is deleted and the toast shows the server's message
    ("cancel these downloads before deleting them"), with the selection kept.
  - Rows of private collections (or with private tags) are blurred with a hashed title while
    **Enable privacy** is on. Clicking a row's title or thumbnail reveals just that row; the
    [reveal-all floating button](#reveal-all-floating-button) reveals all of them. Revealed rows stay
    revealed across pages of the list, but re-blur when you leave the page. The button
    follows the same rule as everywhere else, so one edge case: a download queued into a brand-new,
    still *empty* private collection is blurred, but the button stays hidden until that collection has
    an item (clicking the row still works).

If the backend process restarts mid-download, anything left `queued`/`downloading`/etc. is marked
`interrupted` on the next startup — nothing is silently auto-resumed; retry it manually (from
Downloads or History). While the server is shutting down it refuses new downloads (`503`, "server is
shutting down") instead of queuing something that could never run; in a bulk request each item that hit
this reports it, and a subscription check that hits it stops and picks the upload up again after the
restart.

## Library

Your completed downloads (and anything imported — see Import below).

**View modes**, toggled in the toolbar and remembered across reloads/browsers (stored server-side,
not per-browser):
- **Grid** — a flat, filterable grid of every item, with server-side pagination available
  (Settings → toggle it on and pick a page size) for large libraries. With pagination on, the grid and the Folders view end in
  the same footer as the tables: "N items" on the left (even for a single page) and the numbered pager with Previous / Next on
  the right, indented to clear the [floating buttons](#floating-buttons) when any is shown. With pagination off they have no footer. While a
  page loads the footer stays, with a "—" instead of the count and a disabled pager (only the current page button), so the cards
  area keeps its height (and in the Folders view the breadcrumb row is shown while loading too: Root, plus a skeleton
  for the folder names inside a folder, so the cards do not jump when the data arrives); the footer is not shown on an error, before the settings are known, or when the result is empty.
  **Scrolling**: the grid and the Folders view fill the window like the list: the title, the toolbar row (with its divider), the
  Folders breadcrumb and the pagination footer stay in view and only the cards scroll (the page itself never scrolls). On a
  narrow window the toolbar wraps and the cards area simply gets shorter. The cards return to the top on a new page, filter,
  search, sort or folder (not on a refetch, a selection change or a resize).
  **Large libraries**: with more than 200 items on the page (pagination off, the default, or a page size over 200) the grid and the
  Folders view keep only the cards near the window in the page (a few dozen, however many items there are), so they open and
  select quickly at thousands of items. The scrollbar still covers the whole list. The cost: the browser's find-in-page (Ctrl+F)
  only finds cards currently shown; use the Library search to find an item. Keyboard focus on a card, and the card a menu or dialog
  was opened from, stay in place while you scroll. Up to 200 items nothing is different.
- **Folders** — browse by collection, one level at a time, with a breadcrumb trail and
  browser-back support for navigating up. With privacy on, a private folder tile shows a lock next to its name
  (primary color, tooltip "Private"); a folder that only inherits privacy from an ancestor shows a muted lock
  with the tooltip "Inherited from <ancestor>".
  - **Filtering in Folders:** while a search, tag or year filter is set, the folder tiles are hidden and the view lists
    every matching item in the open folder **and all folders below it** as one flat list; at Root that is the whole
    library, items in no collection included. The breadcrumb stays and shows where the filter is looking (clicking a
    crumb keeps the filter and changes that scope), and the footer counts the matches. Nothing matching says "No library
    items match these filters." Clearing the filters brings back the folder's own tiles and items. **Hide ghost items**
    alone does not flatten the view.
  - **Selection in Folders:** setting, changing or clearing a filter there (Hide ghost items included, while filtering)
    drops the selection, so Bulk operations never reach a hidden folder tile or an item the list no longer shows. Paging
    and sorting keep it, and so does moving between folders without a filter.
- **List** — a table of the current page (see [List view](#list-view) below). It always ends in the table footer: with
  pagination off it is count-only ("N items", no page buttons).
- **Showcase** — one large card per row (never side by side), centered and at most about 1100 px wide, each showing the item's
  thumbnail and a mosaic of its thumbnail-gallery images. Search, filters (the Collection filter included), sort, selection and Bulk operations work as in the
  grid, and so do the card's checkbox, "⋮" menu and play button. It **always pages**, 50 items per page, whatever the
  pagination setting says (the footer is always shown, even for one page); in the display settings cog the Pagination control is
  disabled with "Showcase always shows 50 per page." while Showcase is chosen, and your saved pagination applies to the other
  views as before. It ignores the display **Mode** for now (no details rows, chips or tags). Why it pages: see
  [architecture](architecture.md#library-showcase-view).
  - *The card.* Wide (the card is at least 900 px wide): the thumbnail on the left (16:9, 480×270, with the selection checkbox top
    left and the "⋮" menu top right) and, right of it, the title (semibold) and the artist (muted; the uploader or "Uncategorized"
    without one), with the mosaic under them. The card is a fixed 304 px tall. Narrower than 900 px the card stacks: thumbnail on
    top at full width, then the text, then the mosaic; every stacked card has the same height (a card without a mosaic reserves
    the space of one), and the layout follows the card's own width, not the window's. Clicking the thumbnail behaves as in the
    grid (a private item's thumbnail reveals; the play button opens the item).
  - *The mosaic* is a 4×2 grid of 4:3 tiles with a 6 px gap. The image that is the item's current thumbnail (the gallery's
    [marked](#current-thumbnail-marker) one) is left out, since the card already shows it beside the mosaic; only that marker
    counts, images are never compared, so an unmarked copy of the thumbnail stays. If any of the remaining images is a
    **favorite**, only the favorites are used, otherwise all of them, in the gallery's default order (earliest frame first, then date saved; images without
    a frame time last). With up to 8 images in that set they all show. With more than 8 the card shows the first 7 and a "+N" cell,
    N = the set's size − 7 (12 images: 7 pictures and "+5"). A tile opens the fullscreen image viewer at that image, over the
    pictures the card shows (not the whole set); "+N" opens the item's thumbnail gallery dialog (as the menu's "View Gallery…").
    Tiles use the resized image URLs and are real buttons named "View thumbnail 3 of 12". While a tile click would otherwise
    select (a selection is under way) it selects instead.
  - *No gallery images* — the mosaic area is a dashed box saying "No gallery images" (an image item has no gallery, so it always
    shows this), or "No other gallery images" when the current thumbnail is the item's only one. A **ghost** item shows the placeholder thumbnail and no mosaic.
  - *Private items.* While locked (private and not revealed) the thumbnail is blurred and the title and artist are masked exactly
    as on the grid card (click to reveal or hide); the mosaic shows blurred neutral placeholders and requests no image (the "+N"
    count still shows), and nothing in it is clickable. Revealed, the real tiles appear. Accessible names never carry the real
    name.
  - *Windowed.* Only the cards near the window are in the page, so a page of 50 opens and scrolls smoothly. A gallery change
    (favorite, save, remove) shows in the card without a reload.

**Keeping your place** (all four views):
- The page number is in the address (`/library?page=3`; page 1 has none), so it survives opening an item, a reload or a
  bookmark. Changing the page replaces the history entry, so browser Back leaves the Library rather than stepping back
  through pages. A new filter, search, sort or folder goes to page 1 (going back up a folder too). If the page no longer
  exists (items were deleted), the last page is shown.
- Coming back from an item page puts the scroll position back: with browser Back, the item page's back arrow or a "Back to
  Library" button, also after moving to other items through the strip there, with pagination on or off. The item that was at
  the top stays at the top, even if items were added or the window was resized meanwhile. As soon as you scroll, click or
  type, the page is left where you put it.
- Every other way of arriving (the sidebar link, also while already in the Library; Back from another page; a reload) starts
  at the top. The positions are only held in memory.

**Toolbar**: full-text search (title/uploader/artist/description, backed by SQLite FTS5), a sort
key (date added, title, filename, year, duration, sequence #, season & episode) + ascending/descending toggle, and the
**Filters & Sort** dialog's filters (below). **Date added** is when the item's library entry was created
(downloaded, imported, restored or added as a ghost; filling a ghost or redownloading doesn't change it); the card's
details row, the item page ("Added <date>"), the Edit dialog and the list's **Added** column show the same date. The sort is a **working choice**, not a remembered setting: it applies instantly, is shared by the
grid, the folders, the list (its header clicks change the same sort) and the "More from this collection" strip on the item page, survives
opening an item and coming back, and goes back to the **baseline** on a reload. The baseline is the sort in your saved `library` table
layout, else date added descending. **Save as default** in the Filters & Sort dialog (enabled when the chosen sort differs from the
baseline) applies the dialog and stores just the sort; other saved parts of the layout are kept, and saving the built-in default clears it.
The Browse item page uses the saved sort (or the default) and cannot change it.

**Filters & Sort dialog** (Grid, List and Showcase; the badge on its button counts the active filters). Top to bottom:
**Sort by** (+ direction); **Collection** ("All collections" or one) with **Include subcollections** directly under it, which is
disabled and unticked while "All collections" is chosen and, when ticked, matches the chosen collection *and every collection
nested under it* (resolved on the server; without it a collection means just its own items); **Artist**; **Year**; **Tags**
(an item needs every ticked tag); **Hide ghost items**. All filters are ANDed. **Artist** is a searchable picker (artist lists
get long): type to narrow it, arrows move, Enter picks, Escape closes just the picker. It offers **All artists**, **No
artist** (items without an artist) and then every artist with its item count. It shows the artists' **real names** like the
other pickers (see [Artists](#artists)); the cards still mask them. The badge counts Collection and its Include
box as **one** (the box alone never counts) and Artist as one. The dialog edits a draft: **Apply** commits it to the URL
(`?collection=`, `?subcollections=1`, `?artist=<id>` or `?artist=none`, next to `?year=`, `?tags=`, `?hideGhosts=true` and `?q=`),
closing it any other way discards it, reopening shows what is applied, and **Save as default** stores only the sort. The page
goes back to 1 whenever a filter changes, and the empty-state text ("No library items match these filters.") counts the new
filters. A stale link degrades: `?subcollections=1` without a collection is ignored, a malformed `?artist=` is ignored, and an
artist that no longer exists matches nothing (the dialog shows "All artists" and Apply drops it). **Folders** shows neither
control (there `?collection=` is the folder you are in); crossing to or from Folders clears `collection`, `subcollections` and
`artist`, while Grid, List and Showcase keep them. Bulk operations act on the selection, never on "everything matching" the
filters, so they need no filter of their own.

### Card size

In the **Grid** and **Folders** views, a grid-icon button at the bottom-left of the content area (one of the
[floating buttons](#floating-buttons)) opens a small panel to its right: a slider from small cards (left) to large cards
(right) and a reset button, greyed out at the default. There are five steps, each changing how many columns fit; the
default is the middle one. The grid follows the slider while it is dragged, and the item at the top stays in view.
The button is not shown in the List or Showcase views, or on other pages.

Columns by window width, from smallest to largest cards (the default in bold):

| Window width | Columns |
|---|---|
| under 360px | 2, 2, **2**, 1, 1 |
| 360–639px | 3, 3, **2**, 1, 1 |
| 640–1023px | 4, 4, **3**, 2, 1 |
| 1024–1279px | 5, 5, **4**, 3, 2 |
| 1280–1535px | 6, 5, **4**, 3, 2 |
| 1536–1919px | 7, 6, **4**, 3, 2 |
| 1920–2559px | 8, 6, **4**, 3, 2 |
| 2560px and up | 10, 7, **4**, 3, 2 |

Where two steps give the same columns at the current width, the slider offers them as one stop, so every stop changes
something. The choice is saved on this device (localStorage, not per account and, in the desktop app, not per server);
a missing or unreadable value means the default. The panel closes on Escape, an outside click or a page change, and
focus returns to its button (unless the click went to another control). The slider works with the arrow keys, Home and
End.

On narrow cards the folder tiles put their text under the icon, detail rows wrap onto two lines, and long tags and
titles are cut off or broken rather than spilling out.

### Cards

The display settings cog has **Mode**, **View** (Grid, Folders, List, Showcase) and **Pagination** (disabled while Showcase is chosen; it
always pages by 50). **Mode** picks what the grid and Folders cards show (Showcase ignores it). **Manage** (the default): thumbnail, title,
artist or uploader, duration and tags. **Details**: the same, then a list (Collection, Artist, Year, Season/Episode, File size,
Added, Source URL) that ends in one row of small chips. An item without a given thing has no chip for it:

| Chip | Shown for | Says | Tooltip |
|---|---|---|---|
| Resolution (frame corners) | video and image items with a resolution, never audio | the shorter side, e.g. "1080p" | "Video resolution 1920x1080" / "Image resolution …" |
| Thumbnail resolution (image file) | video and audio items with a known thumbnail size, never image items (the file is its own thumbnail) | the shorter side | "Thumbnail resolution 1280x720" |
| Thumbnail enhanced (sparkles) | video and audio items whose current thumbnail is an [AI enhancement](#ai-enhancement) result, never image items | icon only | "Thumbnail enhanced (upscaled)" / "Thumbnail enhanced (sharpened)" |
| Gallery (images) | every item, 0 included | the number of saved gallery images | "3 gallery images", "1 gallery image", "No gallery images" |
| NFO | items with a `.nfo` file on disk | "NFO" | "NFO file present" |
| Waveform | items with a generated waveform | icon only | "Waveform present" |

The two resolution chips are coloured by the quality tiers of Settings → Library (video thresholds for the first, thumbnail
thresholds for the second); the other chips are neutral. The tier is judged by the height, as everywhere else, so a portrait
item can be coloured as a higher tier than its "NNNp" label. An image item without a stored resolution uses its thumbnail size.
The NFO chip follows what the Library list knows: it only looks on disk for items with **Generate NFO** on, so an item with
the setting off and a leftover `.nfo` file has no chip.

**When an item counts as enhanced.** A successful **Upscale** or **Sharpen** (manual, bulk or automatic) marks the item;
the latest run decides which of the two the tooltip says. **Keep Enhanced** keeps the mark. Applying a gallery copy that was
itself enhanced gives the mark back, and **Keep Original** (revert) restores the mark of the original's gallery copy when
the original was one, and removes it otherwise. Replacing or removing the thumbnail any other way removes it too: Set
thumbnail, Quick Grab, a plain gallery image or frame, a frame match, Redownload from URL, a redownload that overwrites the thumbnail, filling a ghost item, or deleting the
thumbnail. A failed run changes nothing, and renaming or moving the item, or deleting only its media file while keeping
the thumbnail, keeps the mark. Items enhanced before this was recorded have no chip (nothing is backfilled); enhancing
them again marks them. Revert goes back to what the thumbnail was before the enhancement that made the backup, so after
Keep Enhanced, a second run and Keep Original, the thumbnail is the first run's result but is no longer marked.

A chip shows its tooltip on mouse hover, keyboard focus or tap, and using a chip never selects the card. On touch each chip
has a 44 px tap area, so the row is spaced wider there and wraps sooner.

### Item page info card

The info card under the player (`/library/:id` and the Browse item page) reads, top to bottom: season and episode (if any),
"Added <date> · size · year", a row of chips, the description and the source link. The chips are those of the
[cards](#cards), with the same meaning, colours and tooltips, and do not depend on the card display Mode. One difference:
the item page checks the disk for the `.nfo` file, so the NFO chip also shows for an item with **Generate NFO** off that
has a leftover file. A locked private item keeps its chips; the description and source link stay hidden.

### List view

The list is the shared table (see [Table layouts](#table-layouts) below) with the Library's own data and selection:

- **One toolbar**: the list has no separate Library toolbar. DataTable's own toolbar row carries everything: **Add item**, **Bulk
  operations**, **Clear** and "N selected" (only with a selection) on the left; **Filters & Sort**, the search box and one
  joined group of three icon buttons on the right: **Columns**, **Layout** and the **display settings cog** (Mode / View /
  Pagination, same Apply behaviour as in the grid). The search is the Library's shared one (the URL `q`), so switching views keeps
  the query, and the Collection filter (`?collection=`, with `?subcollections=` and `?artist=`) too between Grid, List and Showcase, where they mean the same; going to or from Folders, where `collection` is the folder you are in, clears them. On a narrow window the right-hand controls (Filters & Sort, the search and the button group) wrap onto their own
  line(s) and stay right-aligned. The grid and the Folders view use a separate Library toolbar (the same controls) in a fixed
  row under the title.
- **Columns**: Thumb, Title, Season/Episode, Year, Duration, Added, Artist, Collection, Size and Tags (there is no "⋮" column). Year,
  Duration, Added and Size are hidden until you show them. The **Columns** menu and the **Layout** button (Save / Restore /
  Clear) are in the toolbar's button group (see above); the Library toolbar has no Columns menu any more. **Hidden columns, column widths and the sort are saved with the `library` layout** (hidden columns used to last only
  until a reload). A layout saved only for its sort (**Save as default**) still hides those four columns; a saved layout that lists
  hidden columns (even none) wins. Drag a header's right edge to resize a column; Title takes the spare width.
- **Sorting** happens on the server: click Title, Season/Episode, Year, Duration or Added to sort ascending, again for
  descending, a third time to go back to the default order (date added, newest first). The header and the Filters & Sort dialog
  show and change the same sort, which the grid and the Folders view use too. A sort the dialog offers that has no column
  (Filename, Sequence #) is kept in the layout and can be saved, but no header shows an arrow for it.
- **Selection** works like the other tables: a click selects only that row, **ctrl / cmd** click adds or removes a row,
  **shift** click selects the range, dragging over rows selects them, the row checkboxes add or remove one, and the header checkbox
  selects the page (unchecking it clears everything). The selection lives in the Library and survives paging, searching (except in the Folders view, see [View modes](#library)), sorting and
  filters: the checkboxes and ctrl / cmd click **accumulate across pages**, while a plain click, a drag, a shift range and the
  header checkbox **replace the whole selection, including any selected collections**. The toolbar and the footer ("N items · M
  selected") show the same number, which also counts selected collections' items.
- **Row actions are the right-click menu.** Right-click a row for the same actions as a card's "⋮" menu (Edit, Move, Trim,
  compare list, Copy URL, Metadata, Redownload, NFO, Thumbnail, Delete file, Delete, with their submenus and confirmations).
  Right-clicking a row that is not selected selects just that row (replacing any selection, collections included) and opens its
  menu. With several rows selected, right-clicking one of them opens **no menu** (these actions are per row; use **Bulk operations**
  for the selection). The grid and the Folders view keep their "⋮" buttons.
- **Links stay live with a selection**: the title link, a blurred thumbnail's click-to-reveal and the tags popover (the
  first three tags and "+N"; click for the full list) work whether or not something is selected, and clicking
  them never selects the row. The title and a row's checkbox name stay hashed while a private item is blurred.
- **Footer**: the table's own (see above), with the selected count of the Library toolbar. With pagination off it is count-only:
  "N items" (and "· M selected"), no Previous / page / Next buttons.
- **Height**: the list fills the window: the title and toolbar stay put, only the table scrolls, and the footer sits at the bottom
  of the page. On a narrow window the toolbar wraps and the table simply gets shorter.
- **Large libraries**: with more than 200 rows on the page (pagination off, the default, or a page size over 200) the table keeps
  only the rows near the window in the page (a few dozen, however many items there are), so it opens, selects and sorts quickly at
  thousands of items. The scrollbar still covers the whole list, the header stays in view, and select-all, shift ranges and the
  selected count cover every item. The cost: the browser's find-in-page (Ctrl+F) only finds rows currently shown (use the Library
  search), and Tab stops at the last row shown. Screen readers are told the real row count and each row's position. Up to 200
  rows nothing is different.

**Multi-select** (Grid, Folder or List view): check items, then use the **Bulk operations** menu to apply
an action to the whole selection at once — Edit fields, Assign tags, Set artist, Set year,
Edit sequence, add to the [compare list](#compare-list), Download file(s) (re-queues each
selected item's own source URL — items with none are silently skipped), an NFO submenu (Generate NFO…
and Delete NFO files…, see [Deleting NFO files](#deleting-nfo-files)), a Thumbnail submenu
(Download thumbnail(s), [frame-matching](#frame-matching), upscaling and sharpening — see AI Enhancement),
a Waveform submenu, Delete file (removes just the media file for every selected item, keeping the entries as
placeholders — see Ghost items below), or Delete selected (remove the items entirely, optionally
deleting their files).

**Edit fields** gives every selected file its own editable row, so it is limited to **100 files**: with more
(a selection of whole folders counts the files inside them) the dialog builds no rows, says "You selected N
files. Narrow the selection to 100 or fewer to edit them individually." and Save stays disabled. Use Set
artist, Set year, Assign tags or Generate NFO for larger batches.

How a bulk action reports a partial failure depends on what it does. The edit actions (Edit fields, Set
artist, Set year, Generate NFO, Edit sequence) send **one request**, but every file is still saved on its
own (renames and metadata remuxes cannot be rolled back): the result toast counts "Updated N" and "N
failed to update", a file that is busy or has a download is reported as failed without stopping the others,
and a request that fails as a whole counts every file as failed. Deletes are **all-or-nothing** — see
[Bulk deletes](#bulk-deletes) below. A single-item action (one card's Edit, one row's Delete) uses the very
same endpoint with a list of one.

**Dialog hints.** A Library dialog's visible description is kept only for a consequence or a requirement
(what gets overwritten or deleted, what is left out, that a Trim can't be undone); explanations sit behind an
ⓘ icon next to the dialog title or field label, named "About <title or field>". Edit has icons on **Filename**
("Renames the media file and thumbnail on disk; the extension is kept."), on the **File Metadata** heading
("Title, Artist, Year, Season # and Sequence # are also written into the file's metadata tags.") and, only for
an item with no saved URL, on **Original URL** ("Setting a URL enables Refresh Metadata and Redownload.").
Bulk **Edit N selected files** ("Only the fields you change are saved."), **Edit sequence** ("Gaps stay as they
are unless you fill or resize them; only changed numbers are saved.") and **Choose from video (custom)**
("Applies to this run only.") have one next to the title. Add to compare list and bulk Generate NFO have no
description at all. The bulk confirmations say in one or two sentences what is left out ("Items without a
source URL are left out."); Choose a thumbnail, Pick exact frame and Match found state only the range or the
result ("6 frames from 10%–50% of the video (0:10–0:50).", "Frames from 0:01.000 to 0:02.500.", "Found at 1:23.").

**Per-item actions** (the "⋮" menu on each card), in order:
- **Edit** — title, filename (renames the file on disk), uploader, duration, resolution, artist,
  year, season #, sequence #, description, tags, and the original source URL are all editable.
  Editing title/artist/year/season #/sequence # also re-embeds those tags into the actual media
  file's container metadata in the background (an `ffmpeg -c copy` remux) — the Save action itself
  returns immediately rather than waiting for that to finish. Saves of the same item in quick
  succession are merged (the latest values win), and while that remux is running, actions that change
  the file itself (renaming the file, Move, accepting a Trim, deleting the file or the item with its
  files) are refused with "This item is being updated. Try again in a moment." — retry once it
  finishes (a bulk delete is refused as a whole if any selected item is busy). A **Rescan** button next to
  Resolution/Duration re-probes the actual file on disk with ffprobe and, if it differs from the
  saved values, offers to pull the probed values into the form — useful after the file was replaced
  outside the app, or to double-check after a Trim.
  Saving checks everything that can fail first — a file that is missing, an empty or invalid file name, a
  name already taken by the media file, thumbnail or `.nfo`, an artist that no longer exists — and when
  something is wrong the file reports the error and **nothing** in that edit is saved (the title, tags and
  other fields stay as they were), so you can fix the name and save again. Otherwise the file is renamed
  first and the other fields follow.
- **Move** — relocate the file to a different collection and/or folder. Its thumbnail and `.nfo` sidecar
  move with it (so Jellyfin keeps the metadata), all or none: if the media file, thumbnail or sidecar
  name is already taken in the target folder the move is refused with "destination already exists" and
  nothing moves. Renaming the file in Edit moves the sidecar the same way, whether or not Generate NFO is
  on for the item, and the old `.nfo` no longer stays behind.
- **Copy URL** — copies the item's original source URL to the clipboard (disabled if it has none,
  e.g. items imported without a source URL).
- **Trim…** — cut a precise portion off the start and/or end of the file. Set Start/End by number
  entry, ±1s/±0.1s/±1-frame nudge buttons, "Use current" (grabs the player's current playback
  time), or "Pick exact frame…" (a grid of every decoded frame in a short window, shown as small
  previews, for frame-accurate seeking the browser's own scrubber can't guarantee; up to 1000 frames
  per window, and a quiet "Showing the first N of M frames" note says when a window had more). "Generate preview" produces a
  trimmed copy without touching the original — toggle Original/Preview to A-B compare, then
  "Accept" (with a confirmation; overwriting the original isn't reversible) or discard the preview.
  The dialog says so up front: "Trimming overwrites the original and can't be undone — generate a preview
  to check first." Not offered for ghost items.
- **Add to compare list** / **Remove from compare list** — toggles this one item in/out of the
  [compare list](#compare-list); label and icon reflect its current membership.
- **Compare Metadata** — side-by-side diff of what's currently saved versus what a fresh fetch of
  the source URL would return right now (title, uploader, duration, description, thumbnail,
  resolution) — read-only, changes nothing. Useful for spotting an upstream title/description edit
  before deciding whether to Refresh Metadata.
- **Refresh Metadata** — re-fetches title/uploader/duration/resolution/description from the
  original source URL, overwriting any manual edits (with a confirmation, since it's destructive
  to those edits). Never touches the file or thumbnail.
- **Redownload** — re-queues a fresh download using the item's original URL and the type/quality/audio
  format it was downloaded with. The item keeps those settings itself (from the download that created or
  filled it, or its last redownload), so they survive deleting the download, "Clear download log" and the
  retention sweep. An item that has none (imported, a ghost created by hand, or one whose download record
  was already deleted before the item could keep them) uses its download record if it still exists, and
  otherwise the item's own type decides — an audio item is refetched as audio
  in the format of its file (`.m4a` stays m4a, `.flac` flac; never silently mp3), an image item as an
  image, a video item as video — and only an item whose type can't be told falls back to the app's
  default download type. The new file replaces the old one in the folder it already sits in (so it
  survives a collection folder rename); a ghost item is filled into the collection's current folder. For a ghost item this is relabeled **"Download now"** — the fill-in action that turns
  a placeholder into a real item.
- **Redownload → From Different URL…** — replaces the file with one fetched from a different link
  entirely (the original source went down, or a re-upload exists elsewhere), rather than the
  item's saved URL. Paste a URL and Fetch to preview it side-by-side against what's currently saved
  (thumbnail, title, uploader, duration, resolution, description), with a duplicate warning if that
  URL already matches another library item. Check which fields to overwrite — Resolution and
  Duration are checked by default, the rest are opt-in. The item's saved source URL always switches
  to the new one regardless of which fields you check.
- **Thumbnail** submenu:
  - **Safe by design** — every action that replaces the thumbnail (Redownload from URL, Quick Grab,
    Choose from Video, Set from the gallery, Frame Matching's "Use this frame") builds the new
    thumbnail beside the old one and only swaps it in once the image, its small/medium versions and the
    database have all succeeded. A failed action leaves the current thumbnail, its small/medium
    versions, the item and the AI-enhancement backup (Compare/Revert) exactly as they were; the backup
    is only discarded when the new thumbnail is actually in place. If the item is being renamed, moved
    or otherwise updated at that moment, the action answers "This item is being updated. Try again in a
    moment." and changes nothing. Picking something that isn't a readable image shows "the data is not a
    decodable image". Redownload fetches into a temporary folder, so nothing yt-dlp leaves behind ends
    up next to the video.
  - **The sidecar is always a real JPEG** — whatever the source (an uploaded or gallery PNG, WebP, GIF or
    BMP; a frame; an AI-enhanced result), the `.jpg` file written next to the video is converted to a
    full-resolution JPEG first (transparency is flattened onto black); a JPEG is written byte for byte.
    The gallery copy keeps its original format. Images the server can't read are still refused, and if
    the conversion itself fails the original bytes are stored as before. Image items are never converted.
    Thumbnails stored earlier are not migrated: a PNG under a `.jpg` name stays until the thumbnail is
    replaced again.
  - **Redownload from URL** — re-fetches the thumbnail image from the source. Also works on ghost items
    (no file): it stores only the resized thumbnails, like adding a ghost does, with nothing written next
    to the media; any stale AI-enhancement backup is cleared.
  - For **image items** the thumbnail is the image file itself, so **Redownload from URL** and **Delete**
    are not offered (the server answers `400`); a thumbnail picked from the gallery only changes the
    resized thumbnails and never touches the image file.
  - **Quick Grab** — grabs one random frame from the video file itself.
  - **Choose from Video…** — extracts several candidate frames spread across the video (2/4/6/8/12/24,
    configurable in Settings, along with which portion of the video — by percentage of duration —
    frames are pulled from) and lets you pick one. At higher frame counts the grid scrolls
    independently of the rest of the dialog so each frame stays a real, viewable size. Frames are
    extracted one at a time, with a progress bar ("n / total (%)") beside the toolbar and each
    tile appearing as soon as its frame is ready; "Get N new frames" and revisiting an earlier
    frame set show the same progress.
  - **Choose from Video (custom)…** — same picker, but first asks for the frame count (1–100, number
    input) and pick range (same from/to slider as Settings) for this run only. Both start from the
    Settings values every time; nothing is remembered. "Get N new frames" in that session reuses the
    custom count and range. The slider here moves in 0.1% steps
    (Settings stays whole percents), its ends read `0:00` … the video's duration, and the readout
    below shows the range as both percent and times (the frame picker's header repeats both).
  - **Match from URL/Current Thumbnail…** — see [Frame Matching](#frame-matching).
  - **Save in Thumbnail Gallery** / **View Gallery…** — see Thumbnail gallery below.
  - Quick Grab, both Choose from Video… entries, and both Match actions need an actual video stream to pull
    frames from, so they're hidden (not just disabled) on an audio item — its thumbnail is just
    album art. Everything else in this submenu still works on one.
- **NFO** submenu — **Generate Now** (generate/regenerate; greyed out unless Generate NFO is on for
  the item), **View Contents** (the raw XML) and **Delete File** (just the sidecar file, after a
  confirmation — see [Deleting NFO files](#deleting-nfo-files); not offered for a ghost).
  **View Contents** is greyed out only for an item whose Generate NFO is on
  and whose file is missing. The library list checks the disk only for items with Generate NFO on (so
  a big library doesn't cost one file check per item), so for an item with the flag off the entry
  stays enabled — even if a leftover `.nfo` exists — and the dialog says "No NFO file for this item"
  when there is none. The item's own page always checks the disk.
- **Delete file…** — removes just the media file from disk (optionally the thumbnail too, via a
  checkbox) to reclaim space, while keeping the library entry — tags, collection membership, and
  all other metadata are untouched. The item becomes a ghost placeholder (see below) until you
  redownload it. The `.nfo` sidecar always goes with the media file; ticking the thumbnail box also
  removes the generated thumbnail sizes and any AI-enhancement backup. For an image item the thumbnail
  was the image file itself, so its pointer to the file is cleared either way (the generated sizes stay
  unless the box is ticked). Distinct from **Delete**,
  below, which is permanent.
- **Delete** — "Remove from library" deletes only the database entry (file stays on disk);
  "Delete files too" also removes the media file, thumbnail and `.nfo` sidecar from disk. Either way
  the item's generated images (thumbnail sizes, AI-enhancement backup, thumbnail gallery, frame-match
  snapshots) are cleaned up, and files are only removed once the database delete has succeeded.
  Unlike "Delete file…" above, there's no entry left to redownload into afterward.

An item is blurred (thumbnail obscured until clicked/hovered) if its collection — or any tag
assigned to it — is marked private. See Collections and Tags below.

### Deleting NFO files

**Delete File** in an item's NFO submenu and **Delete NFO files…** in Bulk operations → NFO remove the
`.nfo` sidecar and nothing else: no media file, metadata or rename is touched. Both confirm first (the
single one names the item, the bulk one shows the count and the selected files; selected collections count
their items) and both have **Also turn off Generate NFO for this item / these items**, ticked every time the
dialog opens. Ticked, the file stays gone. Unticked, an item that still has Generate NFO on gets it back on
the next relevant edit.

The sidecar is removed whether or not Generate NFO is on, so this also clears **leftover** files: turning
the setting off in Edit or with bulk Generate NFO does not delete an existing `.nfo`. Items with no file
(ghosts) and items being downloaded are skipped. The result toast counts the files deleted, the items that
had none, the skipped ones and the items whose setting was turned off. If any selected item is being
updated, the whole request is refused and nothing changes.

### Ghost items

A **ghost item** is a library entry with metadata saved but no file downloaded yet — shown with a
type-appropriate placeholder icon and a "Ghost item" badge instead of a thumbnail. A ghost's
actions menu hides file-dependent actions (Move, Trim, NFO generate and delete, frame-grab thumbnails,
Delete file) since there's nothing to act on yet. Frame-grab thumbnail actions are likewise hidden on an audio
item, for the same file-doesn't-have-what's-needed reason — see the Thumbnail submenu above.
A thumbnail URL that a downloaded page reports is only fetched from public addresses: one pointing at
a private, loopback or link-local address (or redirecting to one) is skipped, the ghost simply has no
thumbnail, and the download itself is unaffected.

- **Add item** (Library toolbar) creates one directly: paste a source URL to prefill the title from
  a live preview and optionally fetch the thumbnail up front, or just type a title with no URL for
  a pure placeholder. Collection, artist, year, season/sequence #, tags, and Generate NFO can all
  be set immediately, same as a real item. Picking a collection fills the Season #, Year and Artist
  (only the Artist is inherited, from the nearest ancestor that has one) and the media type (unless the collection
  defaults to Image, which ghosts don't support), like New Download does; it never clears a field,
  but a value the collection defines replaces what is in that field.
- A ghost that has a thumbnail (e.g. fetched from its source URL) shows it in grayscale in the
  Library grid, Folders view and list, and it turns to full color on hover. Ghosts without a
  thumbnail keep the placeholder icon. A blurred private ghost behaves as any private item until
  revealed.
- Any real item can become a ghost via **Delete file…** (see above) — frees disk space, keeps the
  catalog entry.
- Settings → Library → **Scan for Missing Files** checks every item's file against disk and
  converts anything gone (deleted, moved, or renamed outside the app) into a ghost automatically.
  Manual only, never runs on a schedule. It is built not to ghost a library because a drive is
  offline: only a file that definitely does not exist counts as missing (a file it could not check —
  permissions, an I/O error, a stale network share — is left alone and reported in the result toast
  as "N could not be checked"); it refuses to run, changing nothing, when the media folder does not
  exist, cannot be read or is completely empty ("The media folder … Is it mounted?"); and if it would
  convert 10 or more items that are at least half of those scanned, it stops and asks first — a
  dialog "This would convert M of N items to ghosts. Is the media folder mounted?" with a destructive
  **Convert M items** button that runs the scan again with the guard lifted.
- Subscriptions (below) also create ghosts for new uploads when auto-download is off.
- **A download shows up as a ghost while it runs.** When a video/audio download has fetched its
  metadata and its destination folder checks out (so an invalid URL, a page with nothing
  downloadable or a bad folder never leaves one), its library item appears at once as a ghost with
  the title, thumbnail, collection, artist/year/season/sequence and tags already on it. When the
  download finishes the *same* item is filled in with the file (it keeps its id, so it doesn't jump
  or duplicate). Image downloads create no ghost. **Cancelling** a download removes the ghost it
  created and deletes the unfinished yt-dlp files (`.part`, `.ytdl`, fragment files) that run left
  next to it; a failure or timeout keeps them so a retry resumes. A **Redownload** works on a scratch
  copy in the media folder's `.packrat-tmp` that no later run can resume, so its unfinished files are
  deleted whenever it does not succeed (cancel, failure or timeout); ones left by an app stop mid-redownload
  are deleted at the next start. A ghost that existed before (Add item, a subscription, or one kept after a failure) is
  never removed by a cancel. **A failure, timeout or app restart keeps the ghost** (the Downloads /
  History row shows the error) — **Retry** in History reuses that ghost rather than creating a
  second item, and **Download now** is the manual alternative. While the download is *downloading*
  (or in its post-download *processing* step, shown as a full bar) the ghost's thumbnail carries a thin
  progress bar along its bottom edge — Library grid, Folders view (4px) and list (2px) — laid over the
  "Ghost item" strip without changing the card or row size, with no text, and shown for private
  (blurred) items too. Nothing shows while the download is only queued or fetching metadata, and the
  bar disappears when it finishes, fails or is cancelled. While an item has a queued or
  running download it is **locked**: its menu (⋮ and right-click) shows only **Copy URL**,
  **Metadata → Compare** and **Delete** (which cancels the download, and the dialog says so) — every
  other entry (Edit, Move, Trim, NFO, Thumbnail, Download now / Redownload, …) is hidden, and the
  full menu returns once the download has finished, failed or been cancelled. The server refuses
  edits too (`409`), and the bulk actions (assign tags, set year / artist / Generate NFO, bulk edit,
  renumber, delete files, download file(s) / thumbnail(s), frame matching) skip such items and say
  so in their result toast ("3 skipped, download in progress"). Selecting them stays possible, and
  bulk **Delete** still works (it cancels their downloads). A ghost a download only *reuses* (a
  History retry, or one that existed before the run) keeps its own title, uploader and
  description: edits made while it sat there are not overwritten when the download finishes.

### Bulk deletes

Deleting several downloads, history entries, subscriptions, backups or gallery images is **all-or-nothing**:
one request, one database transaction. If anything in it is blocked (an active download, an image that
is not the item's) nothing is deleted and the message says why; ids that no longer exist are simply
ignored. Files (backups, gallery images) are removed only after the rows are gone.

### Waveforms

An item can have a **waveform**: the peaks of its audio, drawn on the player's seek bar (as a smooth wave for video,
as bars for audio; see [Media player](#media-player)). It is generated only when you ask for it. Nothing does it after a download, there is no Settings switch and no "generate the missing ones".

- **One item** — the actions menu has a **Waveform** submenu after Thumbnail: **Generate waveform** (when the item
  has none) or **Delete waveform** (when it has one). Ghosts and images have no submenu, and neither does an item
  that is being downloaded.
- **A selection** — **Bulk operations → Waveform → Generate waveforms… / Delete waveforms…**, each confirmed in a
  dialog showing how many items are selected. Generate skips items that already have one, images, items without a
  file and items being downloaded, and the message afterwards says how many it left out.
- Generation runs in the background, one item at a time, and one toast follows the run (`2 of 5`, then how many
  were generated, skipped and failed). A file with no audio stream is skipped with that reason; it is not an error.
- A waveform describes one version of the file, so it is removed when the media changes or goes away: an accepted
  trim, a redownload (from the same or another URL), deleting the file, or a missing-file scan turning the item
  into a ghost. Moving or renaming the item keeps it.
- Waveforms are not part of a backup export; generate them again after an import.

See [Media player](#media-player) for how it looks.

### Lower resolutions

A video can have extra **720p, 480p and 360p copies** ("lower resolutions") for Packrat's own player, so a phone or a
slow connection doesn't have to stream the original. They are made only when you ask. The original file is never
changed, moved or replaced, and nothing is written into the library folder: the copies live in Packrat's data folder,
so Jellyfin and other tools never see them.

The number is the **short side** of the picture, so a 720×1280 portrait clip is "720p". Nothing is upscaled: a video
already at or below a resolution (within 2 %, so 726 lines count as 720) is skipped for it.

- **One item** — the actions menu has a **Lower resolutions** submenu after Waveform: **Generate lower resolutions…**
  and, when it has any, **Delete lower resolutions** (no confirmation). Ghosts, images, audio and items being
  downloaded have no submenu.
- **A selection** (items and/or collections, subcollections included) — **Bulk operations → Lower resolutions →
  Generate lower resolutions… / Delete lower resolutions…**. Delete is confirmed with the number of videos.
- **The Generate dialog** offers four presets: **Phone & data saver** (480p), **Balanced** (720p + 480p, the
  default), **Everything** (720p + 480p + 360p) and **Custom…**, which expands to a toggle for each resolution. Each
  shows how many files it would create and an estimated size (`≈`). A preset with nothing to create is disabled and
  says why.
- **Quality** — Smaller, Balanced (default) or Better; the dialog remembers it on this device.
- **The estimate** is a typical video bitrate per resolution (2.5, 1.1 and 0.65 Mbit/s for 720p, 480p and 360p),
  × 0.65 for Smaller or × 1.5 for Better, plus 128 kbit/s of audio, times the duration, never more than the
  original's size. Real sizes depend on the picture.
- Files are generated in the background, one video at a time, and share the "max concurrent transcodes" limit with
  trim previews. One toast follows the run (`2 of 5 · 720p · 43%`, then generated, skipped and failed counts) and has
  a **Cancel** button, which stops the encode and drops the rest; finished copies stay. The queue is not saved: a
  server restart ends the run.
- A resolution an item already has is not made again; delete it first to redo it. HDR videos (PQ/HLG) and files
  without a video stream are skipped with that reason.
- The copies describe one version of the file, so they are removed when the media changes or goes away: an accepted
  trim, a redownload, deleting the file or the item, or a missing-file scan turning the item into a ghost. Moving or
  renaming the item keeps them.
- They are not part of a backup export; generate them again after an import.

### Thumbnail gallery

Every library item can keep a small gallery of saved candidate thumbnail images — separate from
its one *active* thumbnail — so you can stash a few good options and switch between them later
without re-extracting or re-fetching anything.

- **Save in Thumbnail Gallery** (Thumbnail submenu) saves a copy of the current thumbnail as-is;
  "Choose from Video…"'s frame picker and Frame Matching's review screen each have their own save
  icon to stash a specific frame without making it the active thumbnail. The frame picker (also
  used by "Choose from Video (custom)…") additionally has a **Save all to gallery** button that
  saves every frame in the currently shown frame set after a confirmation (frames already saved are
  not skipped; other frame sets are not included).
- **View Gallery…** opens a grid of everything saved. Hover a tile for "Set as thumbnail" (applies
  it immediately) or "Remove from gallery"; click a tile to open it in the fullscreen
  [image viewer](#image-viewer) at that tile, over the images as the grid currently shows them.
  The viewer shows the original saved file on a black background (in both themes). Its bottom bar
  shows "n / N" (with more than one image), the image's size and its frame time when known, and
  three controls: **Set as thumbnail** (disabled while a thumbnail is being applied), the
  favorite heart (filled for a favorite) and **Remove from gallery**, which asks for confirmation
  first; Cancel or Esc in that confirmation closes only the confirmation and puts focus back on the
  Remove button that opened it (the same for a tile's Remove and the manage-mode Delete). After a confirmed
  remove, focus stays in the viewer (or, for a tile, on the grid), never on the page behind. Removing an image moves
  the viewer on to the next one (the previous one at the end); removing the last image closes it.
  ←/→, the **‹** / **›** buttons or a swipe on a touch screen move between images; Esc, **×** or a
  click beside the picture closes it.
- <a id="current-thumbnail-marker"></a>**Current thumbnail marker.** The gallery image that *is* the item's current thumbnail gets a ring and an
  always-visible **Current thumbnail** chip on its tile (the tile's name reads "View thumbnail N (current
  thumbnail)"), and the viewer shows the same chip in its bottom bar while that image is on screen. It is
  **only** shown here: the item page's favorites row marks nothing and keeps showing the image like any other,
  and the Library's Showcase mosaic leaves the marked image out (it comes back once another image, or none, is marked). The link is set by **Set as thumbnail** (tile or viewer, on video, audio and image items)
  and by **Save in Thumbnail Gallery** without a picture (the saved
  copy *is* the current thumbnail; saving it twice makes two images, and the later one is marked). A frame saved
  from Choose from Video or a Frame Matching result is a different image and is not marked. Any other change of
  the thumbnail (Set thumbnail from a file or URL, Quick Grab, Choose from Video, a frame-match accept,
  Redownload, deleting the thumbnail or the file, an AI enhancement) clears it. **Keep Original** (revert) on an
  enhanced thumbnail marks the original's gallery image again if it was one and still exists; **Keep Enhanced**
  leaves the item unmarked. Removing the marked image from the gallery drops the mark and keeps the thumbnail.
  There is no backfill: an item whose thumbnail was applied or saved before this existed has no mark until the
  next apply or save. Regenerating derivatives (import, the backfill, subscriptions) of the same image keeps it.
- **Enhanced copies keep their marker.** Saving an AI-enhanced thumbnail to the gallery (**Save in Thumbnail Gallery**
  without a picture) stores *which* enhancement it was on the new image, and its tile says so after the size:
  `1280×720 · ✦ Sharpened` / `Upscaled` (the viewer's caption says it too, between the size and the frame time). On a
  tile too narrow for the word plus the frame time (about 200px: 6 columns just past `lg`, 4 just past `sm`, 2 on a
  360px phone) the word shrinks to the sparkles icon alone, which is a button named "Thumbnail enhanced (sharpened)":
  a tap, a hover or Enter opens the same text. **Set as thumbnail** on such a copy gives the item its sparkles chip
  back (applying a plain image clears it), and **Keep Original** (revert) on an item whose original was an enhanced
  gallery copy restores the chip along with the mark; if that copy was removed meanwhile the revert still works and
  leaves no chip. The mode is only recorded when the save provably copied the current, still-enhanced thumbnail: a
  frame saved from Choose from Video or a Frame Matching result, an image item's thumbnail (never enhanced) and a
  save that raced a thumbnail change carry none. No backfill: images saved before this show nothing and apply as plain.
  Showcase's mosaic and the item page's favorites row show no sparkles (the favorites row's viewer caption does).
- **Keyboard:** opening the gallery (from the item's ⋮ menu) moves focus into the dialog, so the first Tab
  goes to its header controls rather than the page behind it; closing it puts focus back on that ⋮ button.
  Tab reaches each tile's image (announced as "View thumbnail N", with a focus ring) and then
  its Set as thumbnail / favorite / Remove buttons, which appear while focused; Enter or Space opens the
  viewer at that image. Closing the viewer (Esc, **×** or a click beside the picture) puts focus back on
  the tile that opened it, or on the grid if that image was removed meanwhile. In manage mode Space / Enter
  select a tile instead, as before.
- Frames saved from "Choose from Video…" or a Frame Matching result remember the video time they
  came from, shown on the tile (precise to the millisecond in the tile tooltip and the viewer).
  Copies of an existing thumbnail, enhancement compare images, and images saved before this
  existed have no time.
- The heart on a tile (or in the viewer) marks a favorite. The dialog header has a filter (All /
  Favorites only / With frame time) and a sort (Frame time then date saved / Date saved / Frame
  time / Favorites) with an ascending/descending toggle (defaults: earliest frame then oldest
  saved first — the gallery's default sort — newest first, earliest frame first, favorites first);
  images without a frame time always sort last under either frame-time sort (by date saved under
  the combined one). Changing the filter, the sort or its direction scrolls the grid back to the top.
  The viewer's next/prev follows the displayed order.
- **Favorite thumbnails on the item page.** The item page (`/library/:id` and the Browse item page
  `/browse/:id`, phones and the Android app included) shows a **Favorite thumbnails** row above "More
  from this collection": the item's favorited gallery images only, in the gallery's default order
  (earliest frame first, images without a frame time after them), with no limit (the row scrolls
  sideways; swipe on touch). There is no heading or placeholder when the item has no favorites, while
  they load or if they fail to load: the section is simply absent. The gallery is only requested for an
  item that has gallery images. A **private item that is locked** ("This item is private") shows no
  row and requests nothing; revealing it shows the row (on Browse with "Blur private items" off,
  private items are not locked, so the row shows at once). Tapping a tile opens the fullscreen
  [image viewer](#image-viewer) over the favorites only, starting at that one, with the same caption
  as the gallery's viewer (size and frame time) and **no** Set as thumbnail / favorite / Remove
  controls: it is for looking only. Favoriting, unfavoriting, adding or removing images in the gallery
  dialog updates the row behind it (the first favorite makes it appear, the last one removed or
  unfavorited makes it disappear and closes the viewer if it is open).
- The **Manage** switch (toolbar, left of the filter/sort) turns the grid into a multi-select: the
  per-tile hover buttons give way to a selection circle on each tile, and clicking a tile selects it
  instead of opening the viewer (shift-click selects a range in the displayed order). While on, the
  toolbar adds **Select all / Deselect all** (everything currently displayed), **Favorite**,
  **Unfavorite**, **Delete** (with a count confirmation) and a selected count. Each is one
  all-or-nothing request: if it fails (for example an image no longer belongs to the item) nothing
  changed and the toast says why. Bulk actions only
  apply to selected images that are currently displayed, and Favorite/Unfavorite skip images
  already in that state (each is disabled when nothing in the selection would change). Switching
  Manage off, or pressing Esc once, leaves manage mode and clears the selection; Esc again closes
  the dialog.
- Grid tiles are lazy-loaded (`loading="lazy"`, `decoding="async"`; the `aspect-video` frame
  reserves each tile's space so the grid doesn't shift) and load a resized WebP from
  `GET /api/image` (320/480/720 px `srcset`, `sizes` matched to the 2/4/6-column layout) instead of
  the full-frame file. If the resized request fails a tile falls back to the original. The
  fullscreen viewer, "Set as thumbnail" and saving always use the full-size file.
- Removing an image from the gallery never affects the item's current thumbnail, and vice versa.

## Collections

Named presets — a folder under your media root plus default download settings (type, quality, artist, year,
season, sequence range, filename template, privacy, Browse grouping, Jellyfin library) — selectable from the
New Download dialog so you don't have to re-pick them every time.

**Dialog hints.** The New/Edit Collection dialog has no description line; an ⓘ next to its title ("About New
Collection" / "About Edit Collection") says "A folder under your media root with default download settings, picked in
New Download." Edit shows "Location: <path>" with an ⓘ ("About Location": "A collection can't be moved in the tree after
creation."). The field icons read: **Artist** "Default Artist for new downloads here and in sub-collections that don't set
their own." (the only default that is inherited: the nearest ancestor with an artist wins); **Year** and **Season #**
"Default … for new downloads added directly to this collection. Sub-collections don't inherit it."; **Sequence range**
"The expected range of items (blank start = 1). Once set, Sequence # becomes a picker and Edit Sequence shows the whole
range."; **Filename Template** "New downloads here default to this template."; and, on their labels instead of a help
line, **Private** "Blurs everything in this collection and its sub-collections." and **Show as single item in Browse**
"Groups this collection and its sub-collections behind one cover tile in Browse." The "Existing files stay where they
are…" line under a changed folder name stays visible (it is a consequence). The cover picker has no description.

- The page shows 25 top-level collections at a time (the one list page that doesn't use 50 rows — each root brings its whole subtree); if the list shrinks under the current page (you
  deleted the only collection on the last page) it moves to the previous page.
- Collections nest (sub-collections), shown as a tree; a collection's position in the tree is
  fixed at creation and can't be moved later. Two collections under the same parent (or two top-level
  ones) can't use the same folder name, compared without regard to case; creating or renaming into
  one is refused with a conflict error.
- **Private** — marking a collection private blurs thumbnails for everything in it (and its
  sub-collections) throughout the app, shown with a lock icon in the tree and on the Library Folders
  view's folder tiles. A collection that only inherits privacy from a private ancestor shows the same
  lock in a muted color, with the tooltip "Inherited from <nearest private ancestor>" (own flag: primary
  color, tooltip "Private"); no locks show with privacy off. In the info panel the cover blurs for private **and** inherited-private collections (a
  child of a private parent), and the **Private** row reads "Yes" for an own flag, an "Inherited" badge
  (tooltip "Inherited from <nearest private ancestor>") when it only comes from an ancestor, or "No".
  Click the cover to reveal or hide just that collection's cover, or use the
  [reveal-all floating button](#reveal-all-floating-button). A cover revealed by click lasts only
  while that collection stays selected and the panel stays open: selecting another collection, clearing or
  multi-selecting, or closing the panel drops it, so every selection starts blurred (with reveal-all on,
  each cover shows revealed as you select). The button only reveals what the open panel shows — with the panel closed there is nothing for it to reveal.
  The edit dialog's own cover always starts blurred and ignores reveal-all.
- **View image** — when the cover is not hidden (privacy off, or the collection is not private, own or inherited), a
  click on the cover (or Enter / Space when it has keyboard focus; the pointer is a magnifier) opens it fullscreen at
  its largest size (the original tier, up to 1920px wide), at actual size (shrunk to fit when larger than the screen). A private cover with privacy on works
  as before: a click reveals/hides it, and once revealed a small **View image** button (a dark circle, bottom-right
  corner) opens the viewer; that button appears only then. Hiding it again (or reveal-all off, or another collection
  selected) also closes the viewer. In the viewer: Esc, the **×** button or a click beside the picture closes it; a
  click on the picture does nothing. There is no zoom. See [Image viewer](#image-viewer).
- **Season # (optional)** — set once on a collection that holds a single TV-style season of files.
  A new download placed *directly* into that collection defaults its own Season # field to this
  value (not inherited by sub-collections — it's a direct match, not a tree search).
- **Artist (optional)** — set once on a collection dedicated to one artist/creator. A new download
  placed into that collection, or into any sub-collection that doesn't set its own Artist, defaults
  its own Artist field to this value — this one *does* walk up the collection tree, so a layout
  like `Shows/SomeArtist/Season 2/` still resolves the artist from a few levels above.
- **Year (optional)** — like Season #: a new download placed directly into this collection defaults
  its own Year to it.
- **Sequence range (optional)** — the expected first and last item of the collection (a blank first
  box means 1; season and sequence numbers, here and on items and downloads, go up to 1,000,000). With a range set, the Sequence # fields of items placed here become a picker, the Edit
  Sequence dialog also shows the slots not filled yet, and the Library's folder tiles warn about numbers
  that are missing inside the range (a warning icon whose popover lists "Missing seq: …", first ten).
  Folder tiles also show how many of a collection's files are ghosts.
- **Filename Template (optional)** — the default [Filename Template](#downloads) for new downloads
  into this collection (empty means `{title}`). Unlike the other defaults it is applied by the server
  when a download is queued through the API (New Download, Bulk Download), unless the request names a
  filename or template of its own; downloads queued by a subscription don't use it.
- **Show as single item in Browse** — groups everything in the collection and its sub-collections
  behind one cover tile on the Browse page (a "show"/"album" tile) instead of listing each item.
- **Renaming the folder name moves nothing on disk.** Changing a collection's "Folder name" only
  changes where *new* files go: no file or folder is moved or renamed, and the old folder stays as it
  is. Existing items keep the file path stored on them, so they stay in the collection and keep
  playing, and their thumbnails, NFO files and metadata embedding keep using that path.
  Downloads that start after the rename (including ones queued earlier that had not started yet,
  subscription downloads and "Download now" on a ghost) go to the new folder; a download already
  running finishes in the old one. Sub-collections follow the parent: their folder is the parents'
  folder names joined, so their new downloads land under the new parent folder while their existing
  items stay put. **Redownload** of an existing item replaces the file where it already is (the
  folder of its stored path, including any subfolder from a filename template), so the file, its
  thumbnail and NFO stay together and a same-name redownload overwrites the file in place; a ghost
  item has no file yet, so "Download now" fills it into the collection's current folder. If the
  item's folder no longer exists on disk, the redownload falls back to the collection's current
  folder. One more thing to know: the cover picker ("choose from the collection's own files") only
  looks in the current folder. Moving the existing files is up to you; the app does not do it, and
  an item's **Move** action puts the file under the chosen collection's current folder.
  Library backups restore into a renamed collection: they match by folder name and then by display
  name, so the renamed collection is found again and not duplicated (see [Backup](#backup)). Import's
  untracked-file scan still matches by folder name only, so an untracked file left in the old folder is
  offered as a new collection.
- **Jellyfin Library ID (optional)** — only shown when Jellyfin integration is enabled in Settings.
  Links this collection to a specific Jellyfin library so "Refresh after download → Specific
  library" (Settings → Jellyfin) knows which one to rescan when something lands here.
- Deleting a collection does not delete the files inside it — downloads/library items just lose
  their collection association. Its own cover images are removed from disk.

**Cover image (optional)** — pick a custom cover image for a collection, shown instead of the
automatic fallback (the most-recently-downloaded item's thumbnail in that collection's subtree) on
Browse/folder tiles. Choose from an image file already sitting in the collection's own folder on
disk, or upload one directly. Packrat generates its own resized copies rather than serving your
original file — removing the cover reverts the tile to the automatic fallback. The picker's candidate
tiles are served as small resized WebPs (`GET /api/image`, `srcset` 320/480/720 px) rather than the
raw files, so a folder of large images no longer loads at full size just to show thumbnails; the
original is the fallback if a resize fails.
- **Resizable side panel.** The right-hand panel's left edge is a drag handle (from the `md` breakpoint up): drag it, or Tab to it and use ←/→ (16px, Shift = 64px), Home (minimum), End (maximum) and Enter to reset. Width is limited to 280px minimum and 50% of the content row; with nothing remembered the panel opens at 500px; double-click the handle or press Enter to reset to that default, which also clears the remembered width. The width is remembered per page in the browser (not on the server); a window too narrow for it clamps the panel narrower for as long as it stays narrow, and growing back restores the remembered width. Below the `md` breakpoint (phones, a narrow window) the open panel is instead an **overlay** on the right (85% of the width, at most 20rem) over a dimmed scrim, with no handle and no room taken from the page: tap the scrim, press Escape or use the notch to close it. The panel starts collapsed on a phone unless you have chosen otherwise; from `md` up it starts open, and a remembered choice wins on every screen size.

## Tags

Freeform labels, independent of collections, assignable to any library item (and set up-front on a
new download via the Advanced section, or bulk-assigned to a selection on the Library page).

- Create/rename/delete from the Tags page; usage count shown per tag; deleting one removes it from
  every item that had it (items themselves are untouched).
- **Private** (the ⓘ on the dialog's checkbox: "Blurs every item with this tag and hides their titles and the tag's name."; the dialog has no description) — marking a tag private blurs every item carrying that tag, everywhere it appears,
  the same way a private collection does. This is a second, independent way to mark content
  private that isn't tied to where the file lives on disk — useful when the items you want hidden
  are scattered across several collections rather than confined to one folder.
- **Privacy screen for names** — with **Enable privacy** on, a private tag's (or private artist's, see the Artists section) *name* is shown as a hash
  (`Hidden-xxxxxxxx`, the same mask as private titles) so passers-by can't read it. On the Tags page it
  is revealed only by the floating reveal-all button (no per-row click); search and sort still use the
  real name, and the Add/Edit dialog shows it. In the Library the private tags of an item (grid card
  and its "+N" tooltip, list Tags column and its popover, item page) are hashed until that item is
  revealed — click or reveal-all, the same state that unblurs its thumbnail; the item's other tags stay
  readable. Dialogs, tag suggestions, the filter popover and other pages are unchanged. Fails closed
  while settings or tags are still loading.
- Select multiple tags to bulk-delete.

## Artists

A simple named list, assignable to library items and downloads (manually, or auto-filled from a
collection's Artist default — see Collections above).

- Create/rename/delete from the Artists page; the Name, Birthday and Usage headers sort the list (the default order is the
  server's, by name); usage count shown per artist; deleting one clears it
  from every item that had it (items themselves are untouched, they just lose the artist link) and
  removes the artist's gallery images from disk.
- Select multiple artists to bulk-delete.
- **Columns and layout** — the icon buttons after the search box hide or show the **Birthday** and **Usage** columns (Name,
  and Private when privacy is on, always stay) and save that choice to your account; see [Table layouts](#table-layouts).
- **Panel images** — the display picture is at most 300px square, left-aligned, and shrinks with the panel when it is
  narrower than that (no overflow); the "Other images" thumbnails sit in an auto-fill grid of square tiles
  (about 72–110px), so the column count grows with the panel width (about 3 at 280px, 6 at 500px, 7 at 584px).
- **View image** — when the artist's images are not hidden (privacy off, or the artist is not private), a click on the
  display picture or any "Other images" thumbnail (or Enter / Space when it has keyboard focus) opens the
  [image viewer](#image-viewer) over all of the artist's images (display picture first, then the others in panel
  order), starting at the one you clicked, with ←/→, the on-screen arrows or a swipe to move between them (it stops at
  the ends). A private artist's images with privacy on work as before: a click reveals/hides them all together, and
  once revealed each image gets a small **View image** button in the bottom-right corner that opens the viewer at that
  image (on the small "Other images" thumbnails it is a little smaller and closer to the corner with a mouse); the
  buttons appear only then. Hiding them again (or reveal-all off, another artist selected, the panel
  closed) also closes the viewer. Deleting an image
  in another tab while the viewer is open just shortens the list.
- **Private flag** — with **Enable privacy** on, the artist dialog has a **Private** checkbox (its ⓘ: "Blurs this artist's images and every item by this
  artist, and hides the name."; the dialog has no description) and the table gets a
  **Private** column (lock icon, private artists only). A private artist's *name* is shown as a hash (`Hidden-xxxxxxxx`) in the table, row
  labels and the panel title (no real name in any attribute) until the
  [reveal-all floating button](#reveal-all-floating-button) is on — there is no per-name click; search and sort still
  use the real name and the Add/Edit dialog shows it. Every library item whose own artist is private is blurred
  wherever items are blurred (Library, Compare list, AI Enhancement history…), and its artist name is hashed on the
  card, the list Artist column and the item page until that item is revealed (click or reveal-all); the item's
  `uploader` is not an artist and is never hashed. Existing items by an artist you mark Private become blurred
  immediately. A private artist's images in the page's right-hand panel
  (the display picture and the "Other images" thumbnails) are blurred; clicking any one of them reveals/hides all
  of that artist's panel images together. The reveal lasts only while that artist stays selected and the panel stays
  open (selecting another artist, clearing or multi-selecting, or closing the panel re-blurs). The
  [reveal-all floating button](#reveal-all-floating-button) reveals them too, and turning it off re-blurs
  everything, including click-revealed images. The artist dialog (and its images), the Edit item / Bulk edit dialogs, the artist
  picker, the Library filter (Artist), Downloads, Browse and the dashboard charts keep showing real names. Library backups carry the flag (see [Backup](#backup)).

**Image gallery (optional)** — build a gallery of images for an artist and pick one as their
display picture (shown wherever the artist is represented, e.g. Browse). Add images from suggested
candidates (thumbnails already used by that artist's own library items) or by uploading directly.
The dialog's Delete button on an image always asks first (Cancel or Escape keeps the image; the question says when it is the display image) because deleting removes the file from disk; "Remove selected image" on the large preview only clears the selection and keeps the file, so it does not ask. Removing the currently-selected image automatically clears the selection (falls back to an
auto-picked image); removing any other gallery image is unaffected. An image can only be removed through
its own artist — asking to delete another artist's image is refused ("image does not belong to this
artist") and changes nothing, and the removal and the selection reset happen together.
- **Resizable side panel.** The right-hand panel's left edge is a drag handle (from the `md` breakpoint up): drag it, or Tab to it and use ←/→ (16px, Shift = 64px), Home (minimum), End (maximum) and Enter to reset. Width is limited to 280px minimum and 50% of the content row; with nothing remembered the panel opens at 500px; double-click the handle or press Enter to reset to that default, which also clears the remembered width. The width is remembered per page in the browser (not on the server); a window too narrow for it clamps the panel narrower for as long as it stays narrow, and growing back restores the remembered width. Below the `md` breakpoint (phones, a narrow window) the open panel is instead an **overlay** on the right (85% of the width, at most 20rem) over a dimmed scrim, with no handle and no room taken from the page: tap the scrim, press Escape or use the notch to close it. The panel starts collapsed on a phone unless you have chosen otherwise; from `md` up it starts open, and a remembered choice wins on every screen size.


## Image viewer

The fullscreen viewer opened from the Collections and Artists side panels (a click on the image, or its **View image**
button for a revealed private image) and by a click on
a [thumbnail gallery](#thumbnail-gallery) tile (where it also has Set as thumbnail / favorite / Remove controls) or a
tile in an item page's Favorite thumbnails row (read-only: over the favorites, no controls). It
shows the largest version of the image Packrat has (no zoom), on a black background in both themes.

- **Size:** it opens at **actual size**: the picture at its own pixel size (as a browser shows an image opened on its
  own), centred; a picture larger than the screen is shrunk to fit, never enlarged. When the picture is smaller than
  the screen, a **Fit to screen** button (top-right, left of **×**) enlarges it to fill the screen; it then reads
  **Actual size** and switches back. The button only appears when it would change something (a picture as large as
  the screen or larger looks the same both ways, so there is none), after the image has loaded, and it follows window
  resizes and rotation. The choice stays while you move between images and resets to actual size the next time the
  viewer opens. Not saved anywhere, no keyboard shortcut.

- **Close:** Esc, the **×** button (top-right), or a click anywhere beside the picture (at either size, including the
  black bars beside a fitted picture). A click on the picture does not close it.
- **Several images** (an artist's images, a gallery): **‹** / **›** buttons at the sides, ←/→, or a horizontal swipe on a touch
  screen move one image. In the thumbnail gallery it wraps around: **›** on the last image shows the first and **‹** on
  the first shows the last (removing the last image still shows the new last one). Everywhere else (the side panels,
  the Favorite thumbnails row) it stops at the first and last image. The bottom bar shows "n / N". A single
  image has no arrows and no counter. Vertical scrolling and pinch zoom are left to the browser.
- While an image loads a spinner shows; an image that fails shows "This image can't be loaded" (moving to another
  image and back tries again).
- Keyboard focus returns to the button that opened it (or to the page when that button has gone, e.g. the image was
  hidden again).
- Controls in the bottom bar and the size button are 44 px on a touch screen. ←/→ keep working after you clicked one
  of them.
- Privacy: the viewer is only offered for an image you can already see unblurred, and never names the private
  collection, artist or item (its screen-reader title is "Collection cover" / "Artist images" / "Thumbnail gallery" /
  "Favorite thumbnails").
## Media player

Opening a file URL (`/media-files/...`, `/local-images/...`) directly in the browser only shows media, images and
subtitle files inline; anything else (an `.svg`, `.html` or `.nfo` sitting in the library folder, an unknown
extension) downloads instead. The app itself never navigates to such URLs, so nothing in the UI changes.

The library item page (`/library/:id`, `/browse/:id`) and the Browse mini player share one custom
control skin instead of the browser's native bar (the [compare player](#compare-list) uses the same skin in
each of its cells; the Trim dialog still uses the browser's own controls). It sits on the page's own `<video>`/`<audio>` element, so resume
position, **Continue Watching** progress, autoplay and the private-item lock work exactly as before.

- **Video** (the "minimal" bar) — no panel over the picture. The seek line floats across the video, just above the
  controls (it thickens on hover, a time bubble follows the pointer, and a lighter buffered track sits behind the
  played part in your accent color). Below it each group of controls has its own small dark pill: play/pause and
  volume (the mute button; the slider slides out on hover/focus), `1:23 / 45:10`, and on the right a settings cog
  (its [settings menu](#player-settings-menu) is described below; the current speed shows beside the cog, e.g.
  `1.5×`, only when it isn't 1×) and fullscreen. A faint dark fade along the bottom edge and a thin shadow on the line keep them readable
  over a bright picture. All of it fades in on pointer movement or focus and hides after about 2.5 s while playing;
  it stays while paused, while the pointer is over it (the line, the pills or the gaps between them) or anywhere
  along the bottom fifth of the video (an invisible hot zone), with a menu open or with keyboard focus inside it; in
  fullscreen a move anywhere wakes it. While hidden, a thin progress line stays at the bottom edge. Click
  plays/pauses (with a brief pulse), double-click toggles fullscreen (the whole player, so the controls stay), and a
  spinner shows while buffering. The style follows the media type, with no setting.
- **Video on a phone or tablet (touch mode)** — the item page's video switches layout with the last input used:
  a touch or pen press switches it to touch mode, a mouse switches it back (a laptop with a touch screen works with
  both; a phone or tablet starts in touch mode). In touch mode:
  - **Tap** the video to show the controls, tap again to hide them. A tap never plays or pauses. While playing
    they hide on their own after about 2.5 s; while paused they stay until tapped away.
  - **Double tap** the left or right third of the video to skip back or forward 10 s ("−10 s" / "+10 s" on
    screen). Keep tapping the same side to add 10 s per tap (+20, +30, …) while the previous skip is still on
    screen. A double tap in the middle does nothing (no pause, no fullscreen).
  - **Controls** — a dimmed picture with a big play/pause button in the middle, the title and the settings cog
    ([settings menu](#player-settings-menu)) at the top, and at the bottom a full-width seek bar (its handle always shown, easy to drag),
    the time on the left and fullscreen on the right. There is no volume slider or mute button (use the phone's
    volume keys); only while the video is muted or at volume 0 an **unmute** button appears next to fullscreen
    (at volume 0 it also turns the volume up to 100 %). Buttons are at least 44 px. As in the minimal bar, the cog,
    the time and the bottom-right buttons sit in dark pills.
  - **Fullscreen** is the button only, never a gesture. On iPhone Safari, which can't put a page element into
    fullscreen, the button opens the video in the phone's own player instead (its native controls replace the
    skin there).
  The mini player, the compare cells and audio keep their mouse-style controls on touch screens.
- **Audio** — cover art (or a placeholder) with title and artist, and below it a rounded panel holding the seek bar
  and the same buttons (with the settings cog). Audio keeps this panel everywhere; only video uses the minimal bar.
- <a id="player-settings-menu"></a>**Settings menu** (the cog, on the item page's video and audio players) — two
  rows:
  - **Speed** — shows the current speed and opens a submenu with 0.5×–2×. Picking one closes the menu.
  - **Autoplay** — a switch for the same setting as Settings → Library → Autoplay. Flipping it saves the setting at
    once and leaves the menu open. It applies to the next item you open, not the one on screen. If saving fails the
    switch goes back and an error is shown; flipping it again while a save is still under way does nothing. In the
    Android app it changes only this device's choice (the Autoplay switch in the app's Settings); the server is not
    changed.

  On touch screens every row is at least 44 px high and a tap opens the submenu.
- **Mini player** — a compact one-row bar: cover (audio), play/pause, seek bar, time and volume; no settings cog or
  fullscreen (a click plays/pauses at once). The compare cells use the same row plus a fullscreen button. For a
  video item the row has no panel: play, time, volume (and fullscreen) each get a pill, with the seek line between
  them. In a narrow player the time and then the volume drop out.
- **Quality** — a video with [lower resolutions](#lower-resolutions) gets a **Quality** row in the settings menu:
  **Auto**, **Original** and each resolution it has. Switching keeps the position, play/pause state and speed, without
  showing the poster again. The choice is remembered on this device: other videos that have that resolution open in it,
  one that doesn't uses the next lower one it has, else the original. A device with no saved choice plays the original.
  Watch progress and resume work as with the original. The [compare player](#compare-quality) has its own control and
  neither reads nor changes this choice; the Browse mini player always plays the original.
- <a id="auto-quality"></a>**Auto quality** — opt in with **Auto** in the Quality menu; the row then shows what is
  playing (`Auto · 720p`, `Auto · Original`). Picking any other entry turns Auto off.
  - **Start** — before the first play the player downloads up to 768 KB of the smallest copy (for at most 3 s) to
    measure the connection, then starts on the highest file the connection can carry with room to spare and the screen
    can use: a phone held upright doesn't get the 1080p original, a fullscreen desktop does. A browser set to save data
    gets the smallest copy. If the measurement fails, it plays the original. Choosing Auto while a video plays measures
    the same way and then switches if needed.
  - **Reuse** — a measurement is remembered for 2 minutes, so the next video you open in that time starts at once,
    without measuring (the screen-size rule still applies to each video). It is forgotten when playback has to step
    down, when a measurement fails or runs out of time, and on a browser set to save data. Reloading the page forgets
    it too.
  - **No lower resolutions** — such a video has no Quality row and plays the original; Auto stays saved for the next
    video that has them. A resolution generated while you watch adds the row without restarting the video, and deleting
    the last one goes back to the original.
  - **While playing** — it steps down one resolution when playback stalls or the buffer is running out, and back up
    one at a time when the buffer is healthy (20 s or more) and the connection has proved fast enough, at most once a
    minute. No switch follows another within 30 s, none happens during a seek or after the video ends, and after two
    steps down it stays down for as long as that item is open.
  - Each switch reloads the video at the same position, so expect a short spinner.
- **Waveform** — when the item has a [waveform](#waveforms), the seek bar draws it: muted ahead, your accent color
  (slightly lightened) behind the playhead. The style follows the media type, with no setting:
  - **Video** (item page, touch mode, compare cells): a smooth filled **wave** standing on the normal seek line,
    translucent so that it stays weaker than the line. The line itself is unchanged (it still thickens on hover and
    shows the buffered ranges and the handle).
  - **Audio** (item page, compare cells): a strip of **bars** that replaces the line, with the buffered ranges as a
    thin line underneath.

  Both are shorter in the compare cells, so the one-row bar keeps its height. A press or drag on the waveform seeks
  like one on the line, the time bubble and the keyboard work the same, and on a touch screen the area you can drag is
  at least 44 px tall. A locked private item loads none. The Browse mini player and the compare page's global bar keep
  the plain line. It appears or disappears as soon as the waveform is generated or removed, without a reload.
- **Can't be played** — when the browser can't decode a file (unsupported codec/container, damaged
  or unreachable file) the player shows "This file can't be played in the browser" with the reason
  when known, instead of a black box.
- **Keyboard** (while the player is focused or hovered, never while typing; a hovered player leaves the keys to a button, link, slider or menu that has focus elsewhere on the page):

  | Key | Action |
  |---|---|
  | `Space` / `K` | Play / pause |
  | `←` / `→` | Seek 5 s (`Shift`, or `J` / `L`: 10 s) |
  | `↑` / `↓` | Volume |
  | `M` | Mute |
  | `F` | Fullscreen (item page video, compare cells) |
  | `<` / `>` | Slower / faster |
  | `0`–`9` | Jump to 0–90 % |

  The seek bar is also a slider for screen readers (arrow keys, Home/End, spoken position).
- **Remembered** — volume and mute are remembered per browser (shared with the compare player) and
  work without storage; playback speed resets to 1× for every item. Reduced-motion preference
  turns the fades and the pulse off.
- **Diagnostics** — URL-only tools for when the bar misbehaves on one machine or video; they do nothing
  without their parameter. No bar has a glass blur, because a blurred bar over a video made Chrome flicker it in
  fullscreen on some clips, and made the picture bounce when the pointer moved onto the seek bar with the item page
  scrolled down. `?playerDebug=1` shows an on-screen
  box (state values and the last transitions of the bar's visibility); it is itself an element over the video
  and can hide compositing problems, so `?playerDebug=log` writes the same to the browser console (`[player]`
  lines) with no element at all. `?playerFx=` takes comma-separated switches: `blur` puts the old glass blur back
  (to reproduce either problem) and `layer` (own compositor layer) made the flicker worse; `noanim` (in fullscreen:
  no fade, `visibility` instead) and `videolayer` (plain compositing for the video) are mitigations to try if the
  default still misbehaves.

## Compare list

> Optional — can be turned off in [Settings → Features](#settings); see the note there for what "off" means.

A scratch list for lining files up to play back side by side. Add files from the Library page
(select one or more items, or whole collections) via "Add to compare list" — the list persists
server-side across sessions until you remove items or clear it. From the Compare list page, check
up to 6 files and hit **Play selected** to open a side-by-side playback grid (1×1, 2×1, 2×2 or 3×2 for 1–6 files).
An info icon next to the page title says: "Play up to 6 files side by side."

A blurred, unrevealed item's tile in the Compare list hashes its title **and its artist name** like every other
tile; revealing the item shows both.

**Each cell** is a player with the [media player skin](#media-player) in its one-row form (play/pause, seek bar, time,
volume) over the video (the minimal bar, see the player), with the file's title in a top-left gradient that shows
and hides with the bar; audio files
get a cover, title and artist with the panel bar. A cell's controls are independent (no settings cog; the speed is the
global bar's). Clicking a cell focuses it and shows a thin highlight ring around it, which is the cell the keyboard
shortcuts then act on. A file with a waveform shows it on the cell's seek bar: the smooth wave for video, bars for
audio.

- <a id="compare-quality"></a>**Quality** — the page compares files, so every video starts on its **original**.
  - **Per video** — a video with [lower resolutions](#lower-resolutions) has a chip at the top right of its title
    showing what it plays (`Original`, `720p`). Its menu, **This video**, lists the original and each resolution with
    its file size. On the original the chip shows and hides with the bar; on a lower resolution it is filled in the
    accent color and **stays visible**, so a degraded picture is never unlabelled. Audio cells, videos without lower
    resolutions and locked private items have no chip. After a mouse choice the cell has the focus, so its keys act
    on it.
  - **All videos** — the **Quality** pill in the global bar (`Quality · Original`, `Quality · 720p`) lists every
    resolution any compared video has, with how many have it (`2 of 4`). Choosing one sets **every** video now and
    drops the choices made per cell; a video without that resolution uses the next lower one it has, else the
    original. A cell changed afterwards keeps its own choice until the pill is used again, and the pill then reads
    **Quality · Mixed**. A private item revealed later takes the pill's value. There is no pill when no video in the
    set has a lower resolution.
  - **Switching** keeps the position, play/pause state and speed. A switching cell counts as not ready until it can
    play again (**Wait for ready**); the global seek bar keeps its range meanwhile.
  - **Remembered** — only the pill's value, per browser; per-cell choices are not. There is **no Auto** here (several
    players measuring and switching would compete for the same connection), and the item page's Quality choice has no
    effect on this page.
- **Fullscreen for one cell** — a video cell has its own fullscreen button at the right end of its bar; a
  **double-click** on the cell or **`F`** while the cell has focus does the same, and the cell keeps focus, so its
  keys keep acting on it alone. Only that cell fills the screen (the bar and
  the title overlay stay); the **other cells keep playing, sound included** — nothing is muted or paused for you.
  `F`, the button or a double-click again leaves it. Not offered where the browser has no fullscreen (on iPhone the
  button opens the video in the phone's own player, as on the item page), nor for audio cells.
- **Click delay** — because a double-click means fullscreen, a single click on a cell plays/pauses after a short
  delay (about 0.2 s, the same as the item page player) instead of at once; it still focuses the cell immediately.
- **Narrow cells** — the time and then the volume drop out of the bar rather than overflow; the fullscreen button
  stays (the last control left besides play and the seek bar).

**The global bar** below the grid controls all cells at once, left to right:

- **Play all / Pause all** — follows what the cells are really doing: "Pause all" while any cell is playing (also
  after you paused one by hand), otherwise "Play all".
- **Global seek bar** with `current / longest` time — the range is the longest clip. Scrubbing puts every cell at
  the same time, except that a shorter clip stops at its own end; cells whose length isn't known yet are skipped. The
  position shown follows the first playing cell (otherwise the first cell).
- **Sync: Time | Percent** — a two-state toggle next to the seek bar that picks what the seek bar maps onto the cells
  (remembered per browser, **Time** by default; a missing or invalid stored value also means Time). In **Time** mode
  (as above) the bar is in seconds over the longest clip and the readout is `current / longest`. In **Percent** mode
  the bar is 0–100 %: its position is the reference cell's own fraction (current time ÷ its own length; 0 while that
  cell's length isn't known), scrubbing to *p* % puts every cell at *p* % of **its own** length (so 50 % is 30 s in a
  60 s clip and 60 s in a 120 s one; nothing needs clamping), cells whose length isn't known are skipped, and the
  readout is just the percentage (e.g. `42%`). Switching modes while playing only changes the mapping — nothing
  seeks or pauses. The keyboard shortcuts below are unaffected (arrows always move each cell from its own time);
  with the seek bar itself focused, its arrow keys step 5 (`Shift`: 10) seconds in Time mode and 5 (`Shift`: 10)
  percentage points in Percent mode.
- **Master volume** — a "set all" control: moving it sets every cell's volume (and unmutes it); it shows the last
  value you set. A private cell revealed later keeps its own remembered volume unless you moved the master slider.
- **Speed** — the speed pill sets every cell (1× when the page opens); a cell revealed later adopts it.
- **Preload** and **Wait for ready** (remembered per browser, both on by default) — **Preload** buffers every file
  aggressively as soon as the page opens rather than waiting for Play; **Wait for ready** disables "Play all" (and
  the Space/K shortcut) until every file has buffered enough to play without stalling, showing "Buffering… (n/m
  ready)". Pausing is never blocked.
- **Full screen** — the whole page goes fullscreen; the cells and their bars behave there as on the normal page
  (and hide the pointer with the bar). The global bar itself is unchanged.
  A cell can go fullscreen on top of a fullscreen page: its button or `F` then steps back to the
  page's fullscreen (the page's button reads "Exit full screen" again), while `Esc` (the browser's own exit) leaves
  fullscreen altogether. A cell's fullscreen started from the normal page returns to the normal page.

Private (blurred) cells have no player until revealed and are skipped by every global control; they count as ready.
They offer no fullscreen either: no button, and a double-click on "Click to reveal and play" only reveals the cell
(its second click neither plays nor goes fullscreen). The reveal button is not a player, so keys pressed while it
has focus act in the global scope (`F` there is page fullscreen, never the private cell's).

**Keyboard** (never while typing, never with Ctrl/Alt/Meta). Which cell or control has focus decides the scope:

| | A cell has focus (click it, or Tab) | Nothing/the page or global bar has focus |
|---|---|---|
| `Space` / `K` | play/pause that cell | play/pause all (respects Wait for ready) |
| `←` / `→` | seek that cell 5 s (`Shift`, `J`/`L`: 10 s) | seek every cell 5 s (`Shift`: 10 s) from **its own** time, so offsets between cells are kept |
| `↑` / `↓` | that cell's volume | master volume |
| `M` | mute that cell | mute / unmute all |
| `<` / `>` | that cell's speed | global speed |
| `0`–`9` | that cell to 0–90 % | — |
| `F` | that cell fullscreen (video cells) | page fullscreen |

A focused button, switch, slider or menu item keeps handling its own Space/Enter/arrow keys. Clicking the empty
page or the global bar takes focus out of any cell, so the global scope applies after a click anywhere that isn't a
cell. The global shortcuts show a brief on-screen indicator above the global bar.

The toolbar (Play selected → Clear list) stays visible even with an
empty list — its buttons disable instead of disappearing. **Clear list** asks for confirmation
before removing every item (your library files are unaffected either way).

Private items are blurred here too; the [reveal-all floating button](#reveal-all-floating-button) toggles them.

## Revealing a private item from the keyboard

Besides clicking, a blurred item's thumbnail and its hashed title are keyboard-operable on every page that blurs them
(Library grid, list and folder views, Compare list, Downloads, Browse tiles, the strip tiles, the side panels): Tab to
the thumbnail (or title), then **Enter** or **Space** reveals it, and again hides it. A screen reader announces a toggle
button, "Reveal image" / "Hide image" (or "Reveal title" / "Hide title"), pressed once revealed; the labels never carry the
item's real name. The focus ring is drawn around the thumbnail's frame (only for keyboard focus, never after a mouse
click); the thumbnail itself looks and blurs exactly as before. A thumbnail that is not blurred, or whose card is in a
selection (a click selects instead), is not a button. The [reveal-all floating button](#reveal-all-floating-button) is the
keyboard path to every item at once.

## Floating buttons

Buttons float at the bottom-left of the content area. One button on its own is round. Two or more stack into one
upright pill, no wider than a single button, with a thin divider between them: reveal-all at the bottom, card size
above it. Page footers leave room for it.

## Reveal-all floating button

A round eye button floats at the bottom-left of the content area (clear of the sidebar on desktop) on
the **Library**, **Compare list**, **Downloads**, **Collections**, **Artists**, **Tags** and **AI Enhancement** pages (on Collections it reveals the
selected collection's cover in the info panel, the only blurred imagery there; on Artists, the selected artist's panel images; on Artists also the hashed names of private artists; on Tags, the hashed names of private tags). It appears only when **Enable privacy** is
on *and* something is actually private (a private collection with items, a private tag in use, or a private artist) —
otherwise it is hidden, not disabled. Click it to reveal every blurred item on the page (the icon
becomes a crossed-out eye, the button is filled, and the tooltip reads "Hide all private items"); click
again to blur them all back, which also re-blurs anything you had revealed one by one. The state is
shared across those pages, so it stays on while you move Library → Compare list → Downloads, but it is
in-memory only: a reload, a new tab or switching desktop servers resets everything to blurred. It is not
shown on other pages (Dashboard, Settings, Browse, the compare player, library item pages).

The **library item page** (`/library/:id`, opened from a card's Play button or a strip tile) is independent of
the button: a private item always opens locked ("This item is private"), even with reveal-all on; clicking the
panel reveals the item and its "More from this collection" strip (and shows its Favorite thumbnails row, which a
locked item neither shows nor requests), and the reveal carries across the strip's
siblings, but leaving the page re-locks it (there is no re-hide control on the page, like Browse). Opening a
library item page also **switches reveal-all off**, so going back to the Library finds everything blurred again
and the button inactive.

## Import

> Optional — can be turned off in [Settings → Features](#settings); see the note there for what "off" means.

For files placed directly under your media root from outside the app (e.g. copied in manually,
or downloaded by some other tool) — brings them into the Library without re-downloading anything.
The page title (File Import) has an info icon saying so ("Files under your media root that aren't in the library yet.").

- **Rescan** re-scans the media root for files not already in the Library, showing size, duration,
  resolution, and which collection folder (existing or new) each one would land in. Results are
  paginated (50 per page) and searchable by filename or path (the search waits a moment after you stop typing and has a clear
  button), same as the History/Logs tables; the footer shows how many files match and how many are selected. The **Name**,
  **Size**, **Duration** and **Resolution** headers sort the list (click again for descending, a third time for the scan order;
  files without a duration or resolution always come last, resolution sorts by pixel count) and **Table layout** can save the
  sort and the column widths; see [Table layouts](#table-layouts). Size, Duration and Resolution can be resized; a file or
  folder name that does not fit is cut off and shows in full in a tooltip when you hover the text (not the ignore button).
- Select individual files (click/shift-click for a range, ctrl/cmd-click to toggle, or click-and-
  drag across rows) and hit **Import Selected**, or **Import All** to import every pending file —
  either asks for confirmation first and shows how many files will be added. Each import probes
  the file with `ffprobe` and creates a Library entry for it. You can optionally attach an original
  source URL per file (so Redownload/Refresh Metadata/Compare Metadata work on it later) — imports
  without one just skip those actions; what you typed stays in its box while you page, sort or search and goes with whichever
  import you start (single, selected or all); a per-file **Import** button imports just that one row
  without a confirmation prompt. Imported rows are greyed out and can't be re-imported or selected (a drag, a shift range or
  Select all skips them); Import Selected/All run four imports at a time (a failed file shows its own error toast, the others
  carry on, and the closing toast says how many failed); a file in a folder with no collection creates one named after the
  folder (`Name (2)`, `(3)`… when a sibling collection already uses that display name, e.g. a renamed collection that kept the
  old folder name); the scan list itself doesn't auto-refresh after every import, only on page load or manual Rescan,
  which keeps showing the current list while it scans.
- **Ignored Folders** (a button in the toolbar, next to Rescan) — mark specific folders (and their sub-folders) to be skipped in future
  scans entirely, e.g. a raw-footage or behind-the-scenes folder you never want surfaced here. The dialog says "Paths are
  relative to your media root; sub-folders are ignored too." The "Import N files?" confirmation has no visible description (it
  stays as a screen-reader-only line).

## History

A permanent record of every download attempt — completed, failed, or cancelled — that is never
removed when the corresponding entry is deleted from the Downloads queue. An info icon next to the page title says so
("Every download, kept even after it's removed from the Downloads queue (until the History retention setting removes it).").

- Shows title/URL, status, timestamp, and the error message for failures. The Title, Status and Date headers sort the list
  (newest first by default) and **Table layout** can save that choice; see [Table layouts](#table-layouts).
- **Retry** re-queues a fresh download for any non-completed entry (failed/cancelled/interrupted),
  reusing the original type/quality/format/collection/filename where the source download record
  still exists.
- **Delete** removes the selected entries (one request, all-or-nothing: either all of them are removed
  or none); **Clear all** wipes every entry immediately regardless of the retention setting below.
  **Retry** on several entries queues each one on its own: the toast reads "N retries queued" and, if some
  could not be queued, "N retries failed: <reason>".
- Entries older than the "Keep history for" window (Settings → History; default forever) are
  pruned automatically.
- If "Anonymize History Links" is on (Settings → Privacy), URLs here are shown as a short
  deterministic hash instead of the real link — the same URL always hashes to the same value, but
  the underlying link isn't exposed (the URL and video id inside an error message are hashed the
  same way). Retry still works either way.

## Logs

A debugging view over every download's captured yt-dlp invocation — the exact command that ran,
its exit code, and the last ~8000 characters of its stdout/stderr — for both successful and
failed downloads. Shares the same underlying rows (and the same retention setting, "Keep download
log for" in Settings → Downloads) as the Downloads queue's own history, just presented for
debugging rather than as a live control panel. The page has no subtitle; while the System view (below) is active an info
icon next to the title ("About System logs") says what it holds: "Notable server events (startups, migrations, backups,
security), kept across updates." The Downloads view has no info icon.

- Free-text search matches against title/URL and the captured command; a status filter narrows
  the list to one download status. The Title, Status, Date and Retries headers sort what is left (newest first by
  default) and **Table layout** can save that; see [Table layouts](#table-layouts).
- Select a single row (click, or right-click to select-and-open its context menu) and hit
  **View log** — in the toolbar or the context menu — for its full detail: command, exit code, and
  the stdout/stderr tails in scrollable monospace blocks, each with its own copy-to-clipboard
  button. Disabled (with a tooltip) when nothing's selected, more than one row is selected, or the
  selected row never got far enough to invoke yt-dlp at all (e.g. a still-queued download). Rows
  also support the usual multi-select gestures (shift-click for a range, ctrl/cmd-click to toggle,
  click-and-drag) even though only a single-row selection can actually be viewed.
- Retry count is shown when a download needed more than one attempt.
- Respects the same "Anonymize History Links" setting as History (Settings → Privacy) — URLs are
  hashed the same way when that's enabled, and the command line and output tails are hidden too.
- Proxy credentials, URL credentials and the cookies file path are always masked in the command
  line shown here.

### System view

When the system log is switched on (Settings → History, default on) the Logs page has a second view,
**System**, next to **Downloads** (`?view=system`; the Downloads view is unchanged and is the only one
shown while the log is off). It lists the server's own notable events (see [System log](#system-log)
below), newest first, 50 per page, with a count footer.

- **The query runs on the server.** The table never sorts or filters rows itself: every filter, the
  sort and the page go to `GET /api/system-events`, so it stays fast with a large log. The filters and
  the sort live in the URL (they survive navigation); a change of any of them goes back to page 1 and
  clears the selection.
- Columns: **Time** (sortable, newest first by default), **Level** (a tag: info neutral, warning amber,
  error red; sortable), **Category** (sortable) and **Message**. No saved Table layout here.
- Toolbar: **View details** on the left (enabled when exactly one row is selected; does the same as a
  double-click or the context menu, so the panel needs no pointer gesture), then **Delete** (the selected events;
  disabled with nothing selected; a confirmation shows the count; the list and the filter dropdowns refresh afterwards). On the right: **Level** and **Category**
  multi-selects (their options and counts come from the log itself), a **From** / **To** date range (inclusive,
  in your timezone), **Clear filters** (only while something is filtered) and a search box (debounced,
  case-insensitive match on the message).
- The usual selection gestures work (click, shift-click ranges, ctrl/cmd-click, drag).
- **Event details panel** (right side, like the Artists and Collections panels): with exactly one row selected it shows
  that event's message, level tag, time, category and its details; with none selected it says "Select an event to see its
  details.", with several "Select a single event to see its details." **View details**, a double-click on a row or
  right-click → **View details** selects that row, expands the panel if it is collapsed and moves keyboard focus into it.
  The panel clears with the selection (a filter, sort or page change, a delete). Its open state and width are remembered and
  the width is resizable by dragging or with the arrow keys, exactly as on Artists. The Downloads view has no panel (it keeps
  its own **View log** dialog).
- **Details are a labelled list** generated from the event's JSON, with no per-event table, laid out like the Collections
  panel (rows separated by thin dividers, with a faint highlight under the pointer): a key becomes a label ("schemaFrom" → "Schema from", muted, on the left). A short single-line value (a string of up
  to 40 characters, a number, Yes/No, or a muted "empty") sits on the label's line, right-aligned and wrapping rather than
  cut off. Longer or multi-line text goes on its own line below the label (line breaks kept, long paths and errors wrap),
  and nested objects and arrays go below it too, indented: arrays of values as bullets, arrays of objects as numbered
  "Item N" groups (anything deeper than four levels shows as compact JSON). A **Raw JSON** toggle swaps the list for the
  pretty-printed JSON in a scrollable block; the copy button always copies that raw JSON. An event without details says
  "This event has no details."
- On a narrow screen (below the `md` breakpoint) the panel starts **collapsed** until you have chosen otherwise, and when
  open it is an **overlay** with a scrim over the page (tap the scrim, press Escape or use the notch to close it; the page
  behind does not scroll), not a column that squeezes the table; from `md` up it starts open and docked. **View details**, a double-click or the
  context menu open it (and focus it) on any screen size, and the notch on the right edge collapses it again. Once you
  open or collapse it, that choice is remembered and wins on every screen size.
- Two empty states: no events at all ("No system events recorded yet…") and none matching the filters
  ("No events match these filters.").

## System log

A small, curated record of what the server does that you might want to look back on after an update
recreates the container: stdout is gone then, the system log is in the database and survives. It is not
a logging framework — console logging is unchanged and only the events below are recorded.

**What is recorded** (category → events; level in brackets):

- `startup` — Packrat started, with the app, schema, yt-dlp and ffmpeg versions (gathered in the
  background so listening is not delayed) [info].
- `migration` — database migrated: from/to schema version, how long it took, and the name and size of the
  pre-migration copy when one was made; also when the `--reset-password` / `--disable-2fa` admin command
  applied the migrations [info]. Only when migrations were actually applied. A migration that *fails* cannot
  be written to the very database it is migrating: it stays in the console output.
- `recovery` — downloads marked interrupted at startup, frame-match items reset (counts, only when above
  zero) [warning].
- `shutdown` — shut down cleanly [info], or how many background jobs had not finished when the wait ran out
  [warning].
- `restore` — Settings import, Library import and the full restore (from Backup history or an uploaded
  file): completed with counts [info], refused (unreadable file, wrong password) [warning], failed [error].
  A settings import or full restore that had to adjust values also records **one** extra warning,
  "Settings restore adjusted N values", whose details give the total and the first 20 as key, action
  (clamped / skipped / dropped) and, for a clamp, the number before and after. It never contains the
  unknown text from the file; nothing adjusted means no extra event.
- `maintenance` — Scan for Missing Files (scanned / ghosted / unreadable; refused because the media folder
  looks unavailable, or stopped by the safety guard) [info/warning], stray files deleted (count) [info],
  image backfill that finished with failures and a failed scheduled thumbnail-enhancement sweep.
- `ytdlp` — yt-dlp updated (version before and after) [info], yt-dlp updated but the follow-up curl_cffi
  check failed [warning], or the update failed [error].
- `security` — password changed, two-factor enabled / disabled / recovery codes regenerated, other sessions
  signed out, a password reset or 2FA removal by an admin command, and a login lockout starting (once per
  lockout, never per failed attempt; individual failed logins are not recorded). These carry the client IP
  (the same address the login throttle uses, so `TRUSTED_PROXIES` is respected).
- `backup` — a scheduled backup failed [error].
- `subscription` — a subscription started failing its checks (recorded once, on the change from OK to
  failing) [warning], and when it is being checked successfully again [info].

**What is never recorded:** links, titles, file names of library items, tokens, cookies, passwords, backup
passwords or file contents. Details hold counts, versions, durations, folder or copy names and error text
with credentials masked; any URL left in a message is replaced by `[url]` and long text is cut.

- **Not part of backups.** Events are not exported, backed up or restored; a full restore leaves the log as it is.
- **Flood guard.** An event identical in level, category and message to one recorded in the last 60 seconds
  is dropped (one line in the console says so), so a failing loop cannot fill the log.
- **Recording never gets in the way:** a failed write is only logged to the console, and it never slows or
  fails the operation it describes.

## Backup

Export/import settings and library data as portable JSON files — for moving to a new install,
or just as a safety net. The page has just its title (no subtitle); each card explains itself. The two import confirmations read "Creates missing
collections, tags and artists; nothing existing is deleted. Items without a saved URL come back as ghosts." plus, in download mode, "Items with a
URL are re-downloaded." or, in ghost mode, "All other items come back as ghosts too."; the Full Backup one starts with "Overwrites
your settings." The Backup contents and Import preview dialogs have no description.

- **Settings** card — exports every setting to one file; importing overwrites your current
  settings with the file's values (never deletes a setting the file doesn't mention).
- **Library Data** card — exports collections, tags, artists, and every library item (items without a
  saved source URL are included and come back as ghosts). **No media files are included** — it's a recipe, not an archive. The ⓘ next to Export
  ("About library export") says "Collections, tags, artists and every library item — not the media files. An import can re-download
  items with a saved URL; the rest come back as ghosts." Each artist
  is exported with its name, private flag and birthday (not its images, which are files), so a
  restore keeps a private artist's items blurred. Importing
  creates any missing collections/tags/artists. Tags and artists are matched by name; a matched tag takes the backup's private flag, while an
  existing artist is only ever made private if the backup says so and gets the backup's birthday if
  it has none (a private artist is never made public and a birthday is never overwritten). **Collections are matched by their folder-name chain** (`Shows/Anime`, the
  "Folder name" of each level, ignoring case) **and then by display name**: each level of a backed-up
  collection is looked up by folder name first; if no collection at that place has that folder name, the
  one collection there whose display name equals the backup's name for that level is used (so a collection
  whose folder was renamed after the backup is found again, along with everything below it); only when
  neither matches is a collection created. **A restore never modifies an existing collection**, matched by
  folder or by name: its name, defaults, privacy, Jellyfin library, season and artist stay as you left
  them (a backup never makes a private collection public again). **Only collections the restore creates
  take the backup's settings** (privacy included; if the backup's display name is already used there, the
  new collection is named after its folder and the rest still applies). Nothing fails silently: the
  result lists the collections matched by name and the ones that could be neither matched nor created
  (their items are still imported, uncategorized), as an info toast and a warning toast, and the
  **Preview** shows the same up front ("will use an existing collection", "can't be restored"; a case
  variant of an existing folder counts as existing, not new). See the [Collections](#collections) note on
  renaming. A **Preview** step shows what's new versus already-in-library before you commit. Choose
  **"Import and download"** to queue a fresh download for every item with a saved URL (items
  without one are always created as [ghosts](#ghost-items)), or **"Import as ghost items"** to
  recreate everything as a placeholder instead of downloading anything. Each item's type/quality/audio
  format in the export are the ones it was downloaded with (kept on the item, so clearing the download
  history doesn't lose them; see Redownload). A redownloaded item gets its
  tags back once the download completes (the queued download carries them); items created as ghosts get them at once.
- **Full Backup** card — imports a combined settings + library file in one action (the ⓘ next to the card title, "About Full Backup":
  "Settings and library data in one file. Get one from Backup History → Download."; a backup is selected in Backup History and downloaded, on this install or another). Same Preview and
  download-vs-ghost-placeholder choice as Library Data, applied to both halves at once. Plain
  Settings-only or Library-only files can also be dropped onto the Settings/Library cards
  respectively — each just extracts its own half.
- A full restore applies the library first, then the settings (together, all or nothing), then queues the
  redownloads, so they use the restored settings. If the library part fails, your current settings are left
  untouched; restored worker and transcode limits take effect immediately.
- **A restore that turns Subscriptions on runs the due checks right away**, exactly like switching it on in
  Settings: subscriptions that came due while the feature was off are checked in the background as soon as
  the restore has finished (which can start downloads for them), instead of waiting for the hourly sweep.
  This applies to the full restore (from Backup history or an uploaded file) and to a Settings import (a
  settings file or a full file). It only happens when Subscriptions was off before and is on after; a failed
  restore, a restore that leaves it off, or one that finds it already on does not trigger it. Library Data
  imports never change settings, so they never do.
- **A restore adjusts values instead of writing bad ones.** Settings imports and full restores use the same
  rules as saving Settings, but never fail halfway: a number above its limit is lowered to the limit
  (e.g. a worker count of 5000 becomes 16), a value that is not in a setting's fixed list (quality,
  library view, blur strength, ...) or a low/high pair that would be inverted is not applied (your current
  value stays), and unknown Dashboard widget names are dropped. Each adjustment is written to the server
  console and, as one warning for the whole restore, to the System log, and the import or restore result also
  lists them: after the "Imported N settings" / "Restored N settings" toast an info toast says "3 values were
  adjusted to their limits" with each one (`max_concurrent_downloads 5000 → 16`; a skipped or dropped value
  says so). Nothing extra is shown when nothing was adjusted. The restored worker and transcode limits on the
  running server are the adjusted ones.
- A backup file can be up to **128 MB** to import (the Settings, Library Data and Full Backup cards and
  their previews; every other request is limited to 50 MB). That is roughly 130,000 library items; a
  larger file is refused with "The backup file is too large (the limit is 128 MB)." (413). Behind a
  reverse proxy, its own body limit (nginx `client_max_body_size`) must allow it too.
- Both plain exports can optionally be **encrypted with a password** — the exported file is
  unreadable without it, and importing an encrypted file prompts for the same password.

**Backup History** — Packrat can back itself up automatically: turn on "Auto Backup" (Settings →
Backup) and pick an interval (6h/12h/24h/3 days/weekly) and it periodically writes a full
settings+library snapshot to disk in the background, no action needed. Every attempt — scheduled or
from **"Run Backup Now"** — is logged in a history table (including failures, so it doubles as a
health check), each row showing when it ran, what triggered it, and counts of what it captured.
A toolbar above the table holds **Run Backup Now** plus **Preview**, **Download**, **Restore** and
**Delete**; it stays visible (buttons disabled) when the list is empty. Rows are selectable like the
other tables — checkbox column, click, drag, shift-click range, ctrl/cmd-click — and right-clicking a
row selects it (a selected row keeps the whole selection) and opens a context menu with the same
actions. Preview (contents without downloading), Download and Restore (straight back into this
install, same download-vs-ghost-placeholder choice as a manual import) work on exactly one selected
row that has a file; they're disabled with a tooltip otherwise (and hidden from the context menu).
**Delete** works on any selection, failed rows included, always after a confirmation showing the
count (it permanently deletes the backup files). It is one all-or-nothing request: the toast reads
"Deleted 3 backups", or, if it fails, "Delete failed for 3 backups: <reason>" with the selection kept;
the files are removed after the database rows are gone.
Old backups are pruned automatically past a configurable retention count (default
14; set to unlimited to keep everything). The count applies to **successful** backups only, so a
run of failing backups never pushes good ones out; the newest 20 failed attempts stay in the
history table and older failed rows are removed (even when retention is unlimited). A failed run
only ever prunes failed rows. Scheduled/automatic backups are always unencrypted —
there's nowhere to type a password unattended — use the plain Export cards above if you need a
password-protected file to store off-site.

**Pre-migration copies** — separate from everything above: when an update has database migrations to
apply, Packrat first saves a full copy of the database to `pre-migration/` inside the backups folder
(`packrat-pre-migration-v<from>-to-v<to>.db`) and keeps the newest 5. They do not appear in Backup
History, are not counted by its retention, and cannot be restored from this page; they exist for rolling
back to an older version ([Rolling back an update](operations.md#rolling-back-an-update)). If a copy cannot be made, the server stops
before changing the database instead of migrating without one.

## Table layouts

Every list table has fixed column widths: columns keep the same width however wide the window is, the table always fills the width
(an empty area after the last column keeps its row lines and highlight), and a window narrower than the columns scrolls the table
sideways under a header that scrolls with it. Text that does not fit is cut off with an ellipsis; hover it (after a short delay)
to see the full text in a tooltip. The tooltip closes when you press a mouse button, scroll, open the context menu or leave the
table, and does not appear on checkboxes, icons or switches. A cell that also holds a button, input or switch (Import's file
name next to its ignore button) shows the tooltip while you point at its text, with the text of the controls left out, and not
while you point at a control. Column headers behave the same: a header whose label is cut off shows it in full.

Changing the page, the sort or the search takes a scrolled table back to its top (a sideways scroll position stays).

Lists built on the shared table component can let you choose which columns to show and how to sort. Up to two icon-only buttons
sit at the right end of the table's toolbar, after the search box (only on tables that offer them; when the toolbar is too narrow
they wrap together with the filters and the search, right-aligned):

- **Columns** — a checkbox list of the columns that can be hidden. Ticking or unticking applies instantly, and the list stays open
  so you can change several.
- **Sorting** — a column whose header is a button is sortable (Artists: Name, Birthday, Usage; Subscriptions: Title, Collection,
  Known items, Last checked; History: Title, Status, Date; Logs: Title, Status, Date, Retries). Click it to sort ascending, again
  for descending, and a third time to go back to the table's default order. An arrow next to the label shows the direction (before
  the label in right-aligned columns). On History and Logs the default order is newest first, so Date toggles between the two
  directions and every other column returns to newest first. Text sorts case-insensitively with numbers in order ("File 2"
  before "File 10"); rows without a value (no birthday, a subscription that was never checked) always come last, whichever
  direction. Rows that tie keep their order. The sort covers all pages (it applies after search and filters, before paging); a
  new sort returns to page 1 and clears the selection. Headers are keyboard accessible (Tab to one, Enter or Space).
- **Resizing columns** — on a table that saves a layout, point at a column header and drag the thin handle on its right edge.
  The column follows the pointer (at least as wide as its minimum and at most 2000 px); growing a column first uses up the empty
  area after the last column, then the table scrolls sideways. Letting go keeps the width as an unsaved change (the dot on
  the layout button); pressing the handle never sorts. Checkbox columns, the column that takes the spare width, icon and switch
  columns cannot be resized, and there is no keyboard or double-click shortcut: use Restore or Clear to get the default widths
  back. Dragging a column back to its default width is no change at all. Hiding a column keeps its width. Available on
  Artists, Subscriptions, History (not its thumbnail), Logs, Tags, AI Enhancement, Frame Matching, the Backup history and Import.
- **Table layout** — a popover with **Save**, **Restore** and **Clear saved layout**; it covers the hidden columns, the sort and
  the column widths alike. A small dot on the button means the table currently differs from what you last saved (or from the defaults if you never
  saved). Save is enabled only then; it stores
  your layout on your account (it follows you to other browsers and the desktop app) and a "Layout saved" toast appears once
  the server has confirmed it. **Restore saved** (**Restore defaults** when nothing is saved) puts the table back to that
  baseline with no toast. **Clear saved layout** (enabled only when one exists) deletes it and shows the default columns, order and widths.
- Nothing is saved on its own: leaving the page and coming back shows your saved layout, or the defaults, again. The Layout
  button appears only on tables that save a layout (Artists, Subscriptions, History, Logs, Tags, AI Enhancement, Frame Matching,
  Backup history, Import); other tables with the Columns button or sortable headers forget the choice when you leave the page, and tables
  in dialogs and Settings have no resize handles. Tags, History and similar tables without a hideable column only get the Table
  layout button.
- While a list is loading, or failed to load, its footer still shows: a "—" instead of the count and a disabled pager, so
  the page (and dialogs such as Known items) keep their height.

## Subscriptions

> Optional — can be turned off in [Settings → Features](#settings); see the note there for what "off" means.

Watches a channel or playlist URL and tells you about new uploads, without you having to check
back manually.

- **Add subscription** — paste a channel/playlist URL; a live preview confirms what it resolves to
  (playlist title/count, or a note if it looks like a single video — still allowed, e.g. a channel
  with one upload so far). Set Type (video/audio), Collection (optional), check frequency
  (1h/6h/12h/24h; the API accepts any whole number of hours from 1 to 8760, a year), Tags (any characters, commas included), **Auto-download new items** (off by default — off means new uploads become
  library placeholders to review; on means straight to the download queue; the ⓘ "About Auto-download new items" says "Off:
  new uploads appear as placeholders in the Library to review. On: they're downloaded automatically." and Edit subscription has
  the same icon), and Generate NFO. The dialog's title carries an ⓘ ("About Add subscription": "Checks this channel or playlist for
  new uploads on a schedule.") instead of a description; Known items ("Every video Packrat has seen from this subscription.")
  and "Link … to a library item" ("Use this when the video was downloaded from another source, so it wasn't matched
  automatically.") have one too.
  Subscribing baselines every upload that already exists at the URL as "known" — it never queues
  the whole back catalog, only uploads from that point forward. The subscription, its known items and its
  first "last checked" time are saved in one step: closing the tab mid-way, or an error, leaves no
  half-created subscription behind. A subscription that somehow was never baselined (created by an
  older version that was interrupted) is baselined by its next check — scheduled or "Check now" —
  instead of turning its whole back catalog into placeholders or downloads.
- **Columns and layout** — Collection, Known items, Last checked and Auto-download can be hidden and the choice saved
  (Title and Enabled always show); see [Table layouts](#table-layouts).
- The Title, Collection, Known items and Last checked headers sort the table (a subscription that was never checked is always last).
- The subscriptions table shows known-item count (with a "+N new" badge when there's anything
  unseen), last-checked time (with the error, if the last check failed), auto-download status, and
  an Enabled toggle — disabling only pauses the scheduled checks, "Check now" still works.
- **One check per subscription at a time.** If a check is already running for a subscription (an earlier click, another tab, or
  the hourly sweep), "Check now" answers "This subscription is already being checked. Try again in a moment." instead of
  starting a second one, and the scheduled sweep skips that subscription. A new upload is turned into a placeholder or a
  download exactly once, even if the same video appears twice in the listing.
- **Known items** (per subscription) is a sortable, paginated table of every upload ever seen,
  most-recently-first-seen first. Select rows (click, shift-click for a range, ctrl/cmd-click to
  toggle, or click-and-drag across rows) and use the toolbar to act on the whole selection at once:
  **Add as ghost** (creates library placeholders for later review), **Queue download** (downloads
  them now), **Mark seen** (dismiss without acting on it — for uploads you don't want), **Link to
  library item…** (single-row only — search-and-pick a library item to manually associate with this
  entry, for when the video was actually downloaded through a different source than this
  subscription tracks, so it was never found automatically), and **Unlink** (clears that
  association). The dialog only lets you link an item that is in the current results: typing a new
  search clears the selection, and a failed search shows an error with Retry instead of "No
  matches.". **Mark seen** and **Unlink** first ask for confirmation showing how many entries they will
  touch ("Unlink 3 items?", "Mark 3 items as seen?"; Cancel/Escape do nothing); both are one all-or-nothing request; Add as ghost / Queue download handle
  each entry on its own, so the toast can read "Added 2 items" plus "1 item failed: <reason>". The Status column shows "New" (unseen), "In library" / "In library (ghost)" (linked
  to a library item, automatically or manually — same badge either way), or nothing for a seen entry
  with no link. Re-adding an entry that's already linked prompts for confirmation first rather than
  silently duplicating it, and doesn't overwrite the existing link. An upload that fails to
  auto-download/auto-ghost during a scheduled or "Check now" pass still shows up here (tagged "New",
  no library placeholder) rather than silently vanishing — retry it manually with the same actions.
- **Check now** re-checks immediately instead of waiting for the next scheduled pass; **Edit**
  changes everything except the source URL/Type (changing those is really delete-and-re-add).

## AI Enhancement

"AI Enhancement" is the group name (page, feature switch, sidebar entry, history) for two operations that
call a self-hosted Stable Diffusion WebUI (AUTOMATIC1111-compatible) instance's Extras (upscaler) API —
nothing is generated and nothing leaves your own network:

- **Upscale** — scales a thumbnail up, by the configured factor or to a target size, with the **Upscale model**.
- **Sharpen** — a denoise/detail pass at the same size, with the **Sharpen model** (which follows the Upscale
  model until you pick another one).

Off by default; configured entirely in Settings → AI Enhancement (see below). The page title has an info icon ("Upscales and sharpens thumbnails with your Stable Diffusion WebUI. Set it up in Settings →
AI Enhancement."), followed by the instance status badge, with the item being enhanced right now on the line below.

- **Manual runs** — "Upscale Now" upscales up to 5 eligible items per click (the "Max per batch run" setting);
  "Preview Eligible Items" lists everything currently under the minimum-dimension threshold (uncapped) in the
  "Items eligible for upscaling" dialog, where "Upscale Selected" upscales the ticked rows. Which thumbnails are looked at is decided
  from the dimensions stored on each library row, so only items stored under the threshold (or
  never measured) have their file opened; a thumbnail file replaced outside Packrat is not noticed
  until Packrat writes that thumbnail again.
- **Scheduled sweeps** — when "Run automatically every hour" is on, the same eligibility check
  runs alongside the other hourly background sweeps, independent of the manual trigger.
- **Auto-run on new downloads** — when "Upscale new downloads automatically" is on, a freshly-downloaded
  item's thumbnail is upscaled immediately after the download completes (if eligible), without waiting for the
  next sweep. Fresh downloads only, not redownloads.
- **Which triggers are gated** — the hourly sweep, "Upscale Now", "Upscale Selected" and upscaling new downloads
  only touch thumbnails whose longest side is below the minimum dimension (and the automatic ones skip an item
  that failed within the last hour). The Library's manual **Upscale** and **Sharpen** are not gated by size or
  by the failure cooldown: they are deliberate actions.
- **History** — every attempted item (success or failure) is logged with before/after dimensions
  and file size, the failure reason if any, which of the three triggers above caused it (scheduled, manual or automatic), and its type: **Upscale** or **Sharpen** (a column and a filter). "Clear
  All History" (Settings → AI Enhancement) wipes the whole log at once. With privacy on, the item
  titles of private items (private or inherited-private collection, or a private tag; judged by the
  item's current state) are hashed in the history table and in the live "Enhancing: …" line (shown for either operation) (which
  stays hashed until the item's privacy is known) and are revealed **only** by the
  [reveal-all floating button](#reveal-all-floating-button) — there is no click-to-reveal here, and a
  hashed title is plain text rather than a link. Rows whose item was deleted are never hashed. The
  Eligible Items and Compare dialogs and the search box are not blurred (yet): search still matches
  real titles.
- **Stored as a real JPEG** — the upscaler returns a PNG; it is converted to a full-resolution JPEG like
  every other thumbnail (see "The sidecar is always a real JPEG" under Thumbnails), so the sidecar is a
  real `.jpg` file and a few times smaller than the PNG. A result that already is a JPEG is stored as is.
  If the conversion itself fails, the upscaler's original image is stored instead and the run still
  succeeds. Thumbnails enhanced earlier keep their old content until they are replaced again; Revert of
  such an old PNG backup restores the same pixels as a JPEG. The stored dimensions and file size describe
  the converted file.
- **A failed run changes nothing** — the enhanced image is written to a temporary copy next to the
  thumbnail and checked (it must be a readable image, its small/medium versions must generate, the
  database must accept them) before it replaces the thumbnail. If any step fails, the history row says
  "failed" and the thumbnail, its small/medium versions and the item are exactly as they were (even with
  auto-approve on), no Revert is offered for a run that changed nothing, and no leftover files remain.
  Revert uses the same safe replacement.
- **Compare / Revert** — a successful enhancement keeps the pre-enhancement thumbnail as a backup
  (unless "Auto-approve enhanced thumbnails" is on, which skips the backup entirely — no
  Compare/Revert for that item afterward; the setting says so under its checkbox: "Originals aren't
  kept, so an enhanced thumbnail can't be compared or reverted."). The Compare dialog's title ⓘ says "The original is kept until you choose Keep Original or Keep Enhanced.", and the
  "Items eligible for upscaling" dialog's says "Items whose thumbnail is below the minimum dimension set in Settings → AI Enhancement."
  From the history table's Compare action: "Keep Original"
  reverts to the backup and discards the enhanced version; "Keep Enhanced" keeps the upscaled
  result and frees the backup. Clicking either image opens a fullscreen before/after slider —
  drag the divider to wipe between the two at full resolution.
- **Upscale from the Library** — per item ("Upscale Thumbnail…" in the Thumbnail submenu of the actions menu)
  or in bulk ("Upscale thumbnail(s)…" in the Library toolbar's Thumbnail submenu), next to Sharpen and under the
  same visibility rules (not for a ghost or image item, only with AI Enhancement on, per-item entry disabled
  without a thumbnail, bulk entry hidden when only image items are selected). It scales **exactly as the sweep
  does** (the configured factor, or the target size) but skips the minimum-dimension gate, so it also works on a
  thumbnail that is already big, and it ignores the failure cooldown. The history row is an Upscale / manual row;
  Compare and Keep Original work like for any other run.
  - *Multiply by a factor* compounds: every run multiplies the current size again. The confirmation says so
    ("Scales the thumbnail by 4× with your Stable Diffusion WebUI, run in the background — progress on the AI
    Enhancement page. Repeating it multiplies the size again. Revert with Keep Original in Compare (AI
    Enhancement page), unless Auto-approve enhanced thumbnails is on.").
  - *Scale to a target size* lands every thumbnail's longest side on the target; one already at or above it
    is **skipped**, never run, and reported as "already at or above the target size" (the confirmation says
    "Scales the thumbnail up to 1920 px on its longest side; thumbnails already that large are skipped. Runs with
    your Stable Diffusion WebUI in the background — progress on the AI Enhancement page. Revert with Keep Original
    in Compare (AI Enhancement page), unless Auto-approve enhanced thumbnails is on.").
  - Titles: "Upscale this item's thumbnail?" / "Upscale N items' thumbnails?"; the bulk one adds "Items without a
    thumbnail and image items are left out."
- **Sharpen** — a separate denoise/detail pass (no resize), distinct from upscaling. Trigger it
  per-item ("Sharpen Thumbnail…" in the actions menu) or in bulk ("Sharpen thumbnail(s)…" from the
  Library toolbar) — shares the same history log and Compare/Revert/Keep-Enhanced/Keep-Original
  mechanics as upscale enhancements. It uses the **Sharpen model**, or the Upscale model while that is unset.
  Both confirmations read "A denoise/detail pass (no upscaling) via your
  Stable Diffusion WebUI, run in the background — progress on the AI Enhancement page. Revert with Keep Original
  in Compare (AI Enhancement page), unless Auto-approve enhanced thumbnails is on." (the bulk one adds "Items without a
  thumbnail and image items are left out.").
- **Image items are never enhanced** — an image item's thumbnail *is* the image file itself, so enhancing
  it would overwrite the user's image. They are left out of everything here: the scheduled sweep, "Upscale
  Now" and its count, the Eligible Items list, auto-run on new downloads, per-item and bulk Upscale and
  Sharpen. The Upscale and Sharpen entries are hidden for an image item (and the bulk entry when only image items are selected;
  the bulk dialog leaves image items out), a bulk request skips them and reports how many, and a request
  for one image item is refused (`400`). A legacy row with no media type counts as an image item when its
  file extension says so. An earlier version could upscale a small image item in place; **Revert, Keep
  Enhanced and Compare still work** for any item that already has such a backup or history row.
- **Settings → AI Enhancement** — the master switch ("Enable AI thumbnail enhancement", its ⓘ: "Upscales and sharpens
  thumbnails with your own Stable Diffusion WebUI (AUTOMATIC1111-compatible); nothing leaves your network. It must
  run with `--api`; if it uses `--api-auth`, enter the username and password below.") on top, then these cards,
  all saved by the tab's one Save button:
  - **Stable Diffusion connection** — URL, username, password and **Load models**, which fills both model
    selects from the instance (the button then reads "Refresh models").
  - **Upscaling** — Upscale model, Scaling (multiply by a factor / scale to a target size), Minimum dimension,
    "Run automatically every hour", "Upscale new downloads automatically", Max per batch run.
  - **Sharpening** — Sharpen model; its first option, "Same as Upscale model", is the default and follows the
    Upscale model.
  - **Originals** — "Auto-approve enhanced thumbnails" (applies to both operations; with it on no original is kept,
    so there is no Compare or Revert).
  - **History** — "Keep history for" (its ⓘ: "Entries older than this are deleted from the AI Enhancement history.
    Your library thumbnails aren't affected, but an item's last entry takes its stored original with it.": the
    retention cleanup frees the original exactly like deleting that last entry by hand) and "Clear All History".
- **Starting Stable Diffusion from Packrat** — with the bundled
  [`tools/sd-launcher`](../tools/sd-launcher/README.md) running on the SD machine, the sidebar's
  **Actions** menu can start and stop the instance (see Host actions below); the sidebar status dot
  turns green once its API is up.

## Host actions

An **Actions** button at the bottom of the sidebar, shown only when at least one action is
configured. Each entry sends one fixed HTTP request defined by the admin in
`PACKRAT_ACTION_<N>_*` environment variables — the intended use is starting/stopping Stable
Diffusion through [`tools/sd-launcher`](../tools/sd-launcher/README.md), but any webhook works
(Home Assistant, n8n, a Wake-on-LAN relay, …).

| Variable | Required | Meaning |
| --- | --- | --- |
| `PACKRAT_ACTION_<N>_LABEL` | yes | Menu text. |
| `PACKRAT_ACTION_<N>_URL` | yes | `http(s)` URL to call. From Docker, reach the host with `host.docker.internal`. |
| `PACKRAT_ACTION_<N>_METHOD` | no | `POST` (default) or `GET`. |
| `PACKRAT_ACTION_<N>_TOKEN` | no | Sent as `Authorization: Bearer <token>`. |
| `PACKRAT_ACTION_<N>_CONFIRM` | no | `true` asks for confirmation before running. |

`<N>` is any positive integer and sets the menu order. A malformed entry (missing label/URL, unknown
field, non-http URL) stops Packrat at startup with an error naming the variable, rather than
silently dropping the button.

- Actions are env-only on purpose: they can't be added or edited from the UI or a settings backup,
  so a web session can press the buttons but never point them somewhere new. URLs and tokens never
  reach the browser.
- Running one shows the target's reply as a toast: its JSON `message` field if it has one,
  otherwise the start of the response body. A non-2xx reply is shown as a failure; an unreachable
  target (or no answer within 15 s) too. Running an action also re-checks the AI Enhancement status
  immediately.

## Frame Matching

> Optional — can be turned off in [Settings → Features](#settings); see the note there for what "off" means.

Finds the exact video frame a thumbnail was likely taken from, so a thumbnail that's a degraded,
cropped, or re-encoded copy can be relocated back to the clean, full-quality frame it came from.
This compares images (perceptual hashing across the whole video, refined around the best matches)
— it does not detect duplicate videos.

- **Per-item** (actions menu → Thumbnail → "Match from URL Thumbnail…" / "Match from Current
  Thumbnail…") runs immediately: a dialog shows a spinner while it scans (can take a minute or two
  for longer videos), then a side-by-side compare of the reference image against the found frame,
  with the found frame's timestamp and a confidence score. "Use this frame" sets it as the
  thumbnail right away; the dialog also lets you save it to the item's thumbnail gallery instead of
  committing immediately.
- **Bulk** (Library toolbar → Thumbnail submenu, on a selection) queues every eligible item onto a
  durable, one-at-a-time background queue instead of holding a request open — items with no source
  URL (for "from URL" mode), no current thumbnail (for "from current" mode), or no downloaded file
  (ghost items) are silently skipped, and an item already in the queue isn't re-queued.
- The **Frame Matching** page (sidebar) is where bulk-queued matches get reviewed — a working
  queue, not a permanent history: select a finished row and **Review** to see the side-by-side
  compare, then **Use this frame** (applies it and removes the row) or **Discard**. Rows still
  running or errored can also be discarded/dismissed directly from the table. Live state changes
  stream in over WebSocket rather than polling. An info icon next to the page title sums it up: "Matches queued from the
  Library's "Match from…" actions. Using or discarding one removes it from this list."
- If the server stops while a match is running (a restart, update or crash), that row comes back as
  an error — "Interrupted by a restart. Queue it again." — instead of staying "running" forever. It
  is not re-queued automatically (a file that crashes the server would crash-loop it): **Discard** the
  row, then queue the item again.
- Confidence scores are shown even when low — a correct match can still score in the 70s–80s, so a
  low score is a hint to look closely, not a sign the match is wrong.

## Settings

Settings is a row of tabs — General, Account, Downloads, Library, Features, Privacy, History,
Backup, Jellyfin, Notifications, AI Enhancement, yt-dlp, Appearance (and Desktop in the desktop
app). Each tab groups its controls into cards, with one Save per tab where it has one (the
Notifications tab is a per-device preference and Appearance applies as you change it; both apply
immediately).
If the settings can't be loaded, a tab shows an error with a **Retry** button instead of its form.
Explanations sit behind ⓘ info icons (one or two short sentences each): next to a field's label, or next
to a card's title for what the whole card is about (Appearance, Features, System log, Notifications,
Two-factor authentication, and Desktop's Servers and Downloads). Each icon is named "About <label>" for
screen readers; the retention fields use a clearer name ("About backup retention", "About history
retention", "About system log retention", "About download log retention", "About AI Enhancement history
retention"). A self-evident field has no icon. Buttons that act at once ("Clear all now", "Update
yt-dlp", "Backfill Images", "Load models"…) carry no "not part of Save" note; confirmations of
destructive actions and the 2FA setup steps stay visible.

- **General** — an **Images** card with **Cache images aggressively** (on by default): thumbnails and
  covers made by Packrat are kept by the browser for a year without asking the server again (pages with
  many images load faster; replacing an image still shows the new one at once, because its address
  changes). Turn it off if a proxy in front of Packrat misbehaves with long-lived images; browsers then
  revalidate every image as before (what they already cached stays until it expires). Max concurrent downloads (1 to 16; applies to the live worker pool immediately, no
  restart needed; the field shows the range and Save stays off above 16; a settings import or
  backup restore that carries a larger value is clamped to 16 rather than refused; other settings with a hard upper limit are clamped the same way, see Backup), max concurrent transcodes (how many Trim previews ffmpeg may generate at once;
  also applies immediately, and both limits survive a restart — the `MAX_CONCURRENT_DOWNLOADS` /
  `MAX_CONCURRENT_FFMPEG_TRANSCODES` environment variables only seed a fresh database) and a
  download timeout in minutes (kills and marks failed any download still
  running past the limit; 0 = no limit). Download directory is shown but not editable here (set
  via the `MEDIA_ROOT` environment variable).
- **Account** — three cards of the same width, top to bottom: **Active sessions**, **Two-factor
  authentication** and **Password**. **Change password** opens a dialog (current, new, confirm; the
  new one needs 8+ characters, at most 72 bytes (a multi-byte character counts as several), a matching confirmation, Enter submits, fields are cleared whenever
  the dialog closes, and a successful change closes it with a "Password changed" toast; the current
  password must be right; changing it signs out your other devices and sessions). 2FA is optional and off by default; accounts without it log in exactly as before. **Enable**
  opens a 3-step dialog: (1) scan a QR code (drawn in the browser, always dark on a white tile) or type
  the key shown in groups of four (Copy button); (2) enter your password and a code from the app to confirm; (3) save
  the 10 recovery codes — shown once, with Copy and Download, and the dialog can't be closed until
  "I've saved these codes" is ticked. Once on, the card shows how many recovery codes are left (a
  warning at 2 or fewer) and offers **Regenerate recovery codes** (password + code; the old set stops
  working) and **Disable** (password + a code or recovery code). Logging in then takes the password,
  then a 6-digit code on a second form (with "Use a recovery code" and Back). A wrong code reads "That code
  didn't work. Check that your phone's clock is correct and try again." (a wrong recovery code: "That recovery
  code isn't valid or was already used."), here and in the enable/disable/regenerate dialogs. Every 6-digit code
  field (login, enable step 2, disable, regenerate) is six separated digit boxes: digits only, the
  whole code can be pasted, browsers offer one-time-code autofill, and on the login form the sixth
  digit submits automatically (Verify stays). Recovery codes are a plain text field. The desktop app works
  the same way. Too many wrong attempts show "Too many attempts — try again in N minutes"; blocks are
  temporary delays, never a permanent lockout.
  If the key can't be read or the authenticator is lost with no recovery codes left, run
  `docker exec -it <container> /app/packrat --disable-2fa` (see [Security and admin commands](operations.md#security-and-admin-commands)).
  After you sign in, a dismissible notice reports "N failed login attempts since your last login
  (latest: …)" when there were any; dismissing acknowledges them.
  Below it, an **Active sessions** card lists every signed-in device: device (the desktop app, or
  browser and OS read loosely from the User-Agent), IP address, signed-in date, last active
  (relative; "Now" for this device) and a "This device" badge. The row button signs that device out
  at once, no confirmation (signing out *this* device is a normal logout). **Sign out all other
  devices** asks first, with the count, and keeps this one; it is disabled when nobody else is
  signed in. Sessions from before this existed show as "Unknown device". Session tokens are stored
  hashed, and a session now expires 30 days after you last used it, not 30 days after you signed
  in (the expiry moves forward when you use it; browsers keep their cookie fresh too). Expired
  sessions are deleted in the background once a day.
  **After upgrading to the version that introduced this you are signed out once** (every
  browser, the desktop app and any API client) and sign in again. Last-active is recorded at
  most once a minute per session.
- **Features** — the card says "Turning a feature off hides it and stops its background work; its data is
  kept." (its ⓘ icon adds that AI Enhancement and the system log have their own switches, in the AI
  Enhancement and History tabs). Switches for the optional parts of the app: **Subscriptions**, **File Import**,
  **Compare list** (including its side-by-side player) and **Frame Matching**. All default to on. Off
  means: the sidebar entry and any Library menu entries for it disappear, opening its URL shows a
  "turned off" notice, its API routes answer `403`, and its background work stops — the scheduled
  subscription checks (and the yt-dlp calls they make) and the Frame Matching queue worker. Nothing
  is deleted: subscriptions, queued matches and the compare list are kept, and turning a feature back
  on restores them (subscriptions that came due while it was off are checked right away; queued
  matches resume within a couple of seconds). A match or check that is already running when you turn
  its feature off is allowed to finish. AI Enhancement keeps its own switch in its own tab, since it
  also needs a connection set up.
- **yt-dlp** — shows the installed version and whether a newer one is available on PyPI; one-click
  update. If the server can't read the installed version right now (it answers `503`), the card says
  "Couldn't read the yt-dlp version right now." with a **Retry** button instead of loading forever; **Update
  yt-dlp** stays available there (it does not need the current version, and it is also the fix for a broken install). The server re-reads the installed version every 10 minutes and right after an update, and checks
  PyPI every 6 hours (the sidebar's version line uses the same values). The update keeps running if you close the tab or reload (the result lands in the system log and
  the new version shows when you come back); a second click, or a second tab, while it runs answers
  "yt-dlp is already being updated. Try again in a moment." In the Docker image the update also makes sure
  curl_cffi (browser impersonation) is in the version range yt-dlp accepts; if only that step fails you get a
  warning toast ("yt-dlp updated to X, but: ...") and the new yt-dlp is kept. If an update fails and leaves yt-dlp unusable,
  Packrat reinstalls it once and the error says so ("the update failed and yt-dlp was reinstalled"), or
  that it could not be repaired; if yt-dlp still works after a failed update nothing else is touched.
  Also where the cookies, proxy, rate limit and retry count are set. **Cookies file** takes the
  content of a `cookies.txt` (Netscape format), which Packrat writes next to the database and passes to
  yt-dlp with `--cookies`; it is also rewritten after a settings import / restore and checked at every server start, so it always matches what Settings shows; this is the option that works in Docker. **Cookies browser/profile** reads a
  browser profile on the machine running the server — a Docker container can't reach one on the host — and is
  ignored while a cookies file is set (the field is disabled then and says "Ignored while a cookies file is
  set."). Retries `0` leaves yt-dlp's
  defaults; otherwise it is passed as `--retries` and `--fragment-retries`. The proxy
  (`socks5://`/`http://`/`https://`) is used by `yt-dlp` itself and by every image download/preview
  fetch (see Downloads above) — a sidebar dot next to **Downloads** shows its live state at a
  glance: grey (not set), green (reachable), red (configured but not reachable).
- **Appearance** — a **Show page titles** switch (see below), light / dark / system theme, plus a primary color
  (Default/Blue/Red/Green/Yellow/Monochrome — Monochrome is black in light mode, white in dark)
  applied to buttons, badges, switches, the sidebar/login logo, and the Dashboard's charts (the
  primary series tracks the chosen accent; the other series get their own hand-picked, colorblind-
  validated palette per accent). Default matches the app's own logo purple. Theme and color are saved to
  the signed-in **account** (not the browser) and apply instantly — there is no Save button; if the
  background save fails a toast says so and the choice stays applied on this device. They follow the
  account across browsers and devices: after signing in, the server's values are applied once per
  page load. An account that never chose gets System / Default. On desktop each saved server has
  its own account, so each has its own appearance (switching servers can change the look). Status indicators
  (Completed/Success/Done tags, "update available" dots, resolution/quality-tier colors) are
  deliberately **not** themed by the accent — they always use a fixed green/amber/red so they read
  the same regardless of which accent is active.
  **Show page titles** (on by default) turns the title at the top of the management pages (Dashboard, Library, History,
  Settings and so on) on or off. Unlike theme and color it **applies to this device only**: it is kept in the browser or
  app, applies at once, and survives reloads, signing out and switching accounts; in the desktop app it is one choice for
  the whole app, whichever server is connected. With titles off, info icons, status badges, the Dashboard's settings
  button and AI Enhancement's active item stay, in a small row aligned right; other pages start with their toolbar or
  content. Screen readers still hear the title. Browse, sign-in and connect pages are not affected.
- **Downloads** — default download type and quality for new downloads; "I trust this source" (skip
  the New Download preview fetch and queue immediately); how long to keep the download log
  (Downloads/Logs pages) before automatic pruning, plus a "Clear all now" button. An **Images** card
  (between New downloads and Download log) sets the **Image conversion format** — Original/JPEG/PNG/WebP,
  what every new `downloadType=image` download gets re-encoded to (default JPEG).
- **Privacy** — **Enable privacy** is the master switch: while it's off, every privacy feature
  (blurring, lock icons, the reveal-all floating button, the Private checkboxes on collections and tags) is
  hidden app-wide, yet each collection's/tag's own Private flag is kept, so turning it back on
  restores the blurring exactly (the same goes for artists' Private checkbox). Below it: **Blur strength**
  (weak / default / strong), how strongly every blurred
  thumbnail and image in the app is blurred until clicked to reveal, whether it's private through a
  collection, a tag or an artist; and **Show private items unblurred in Browse** (Browse only; Library and
  Collections keep blurring).
- **History** — "Anonymize History Links" toggle (see History above); how long to keep history
  entries before automatic pruning, plus a "Clear all now" button. A second card, **System log**, holds
  the [system log](#system-log)'s settings: **Record system events** (default on; off means nothing new is
  recorded, the Logs page's System view is hidden and its API answers `403`, while the stored events are
  kept and come back when you turn it on again; console logging is unaffected), **Keep the last**
  (500 / 1,000 / 5,000 / 10,000 / Unlimited, default Unlimited — the oldest events beyond the count are
  deleted right after you save a lower value, at startup and in the hourly sweep; Unlimited never deletes
  anything) and **Clear all now** (a confirmation shows how many events will go; it runs immediately and is
  not part of Save; "N stored." is shown next to it; unavailable while the log is off, when the line reads
  "Turn the log on and save to manage stored events."). Both settings save with the tab's Save button.
- **Library** — resolution and thumbnail quality tiers (the color-coded low/medium/high thresholds
  shown on library cards); how many candidate frames "Choose from Video" offers (2/4/6/8/12/24) and
  which portion of the video (by percentage of duration) they're pulled from; whether the medium
  derivative tier is used; autoplay on opening a library item (including a
  private one, right after you reveal it — also switchable from the player's
  [settings menu](#player-settings-menu); playback volume is remembered automatically between
  plays); **Backfill Images** — a one-click background job that generates missing thumbnail/artist
  image/collection-cover derivatives for anything that predates them, and backfills stored
  thumbnail width/height for older items so the "Thumbnail resolution" field and card chip are accurate without a
  live image fetch (safe to re-run, a progress readout updates while it's running); **Scan for Missing Files** — checks every item's file against disk
  and converts anything gone into a [ghost placeholder](#ghost-items) (manual only, never
  scheduled); **Find Stray Files** — the inverse: lists files on disk that no database record
  references and lets you delete them (see below).
- **Stray files** — Settings → Library maintenance → **Find Stray Files** scans and, if anything
  is found, opens a dialog (root, path, reason, size, modified; checkbox/drag/shift selection,
  50 rows/page). **Delete selected** asks for confirmation with the count. A one-line summary
  ("12 stray files · 48 MB") stays next to the button. Rules:
  - *Images folder* (fully app-owned): any file not referenced by a library thumbnail tier, AI
    original, thumbnail-gallery image, frame-match snapshot, collection cover or artist image is
    stray. A whole `<kind>/<id>/` folder whose owner no longer exists is shown as one
    "owner deleted" entry. Unknown top-level folders and the resize cache are ignored.
  - *Media folder* (shared with you and Jellyfin, so conservative): only `.nfo` sidecars whose
    media file is gone and that no library row references, and a thumbnail `.jpg` only when such an
    orphan `.nfo` with the same name is flagged too (a lone `.jpg` is an unimported image, never
    flagged), plus abandoned
    `.trim-preview-` and yt-dlp `.part` / `.part-Frag*` / `.ytdl` files. Media files without a row are never flagged (that's
    the importer's job), neither are folders, nor Jellyfin artwork names like `folder.jpg`/`poster.jpg`.
  - Anything modified in the last 10 minutes is skipped, so running jobs are safe. Temp files
    (`.part`, yt-dlp `.part-Frag*`/`.ytdl` leftovers, trim previews) are never reported at all
    while any download is active, since a stalled download's `.part` is still open.
  - Delete re-checks every path against the current database and disk, so something that became
    referenced since the scan is skipped, not deleted.
  - Matching a file to a database path ignores letter case, so on a case-insensitive mount (a Windows or macOS
    host behind a bind mount) a file that differs from its record only in case is never reported. The
    trade-off: on a case-sensitive filesystem a file that differs from a referenced one only in case is not
    reported either.
- **Backup** — turn on **Auto Backup** and pick an interval (6h/12h/24h/3 days/weekly) for
  automatic full backups (see Backup above), and how many to keep before old ones are pruned
  (default 14, or unlimited).
- **Jellyfin** — enable/disable the integration, server URL + API key, and what happens after a
  download completes: nothing, rescan the entire library, or rescan only the specific Jellyfin
  library linked to the download's collection (set per-collection in Collections → Edit). A burst
  of downloads within a short window is coalesced into a single rescan rather than one per file.
  "Rescan Library Now" triggers one manually at any time. It uses the *saved* URL and API key, so it is
  disabled while the Enable switch, the URL or the API key has unsaved changes (or the saved settings
  are disabled or lack a URL or key); the line next to it says "Uses the saved URL and API key — save
  changes first." Save, and it becomes available.
- **Notifications** — one toggle for desktop/OS notifications, covering: a download
  completing/failing/being cancelled, a thumbnail finishing AI Enhancement, a Frame Match being
  found, a scheduled subscription check finding new items, or a scheduled backup failing. Fires
  only while you're away from the tab (backgrounded, minimized, or unfocused) — the in-app toast
  already covers the case where you're looking at it, and downloads always get that toast
  regardless of this setting; the other four skip the toast entirely (they either already show
  live status elsewhere, or a manual trigger of the same action — "Check now", a manual backup —
  already gets synchronous feedback of its own) and rely on the desktop notification alone. A
  private library item's title never appears in the notification body. Turning this on prompts
  for browser notification permission if you haven't granted or denied it yet. Stored in this
  browser/device only (not synced across devices or saved to your account; the card's ⓘ icon says so).

Every server-settings tab (General, Downloads, Library, Features, Privacy, History, Backup,
Jellyfin, AI Enhancement, yt-dlp) buffers its edits behind one **Save** button at the bottom of the
tab. Only Notifications (this device), Appearance (your account; page titles this device), Account (its own actions) and
Desktop (this device, desktop app) apply immediately, with no Save step.
