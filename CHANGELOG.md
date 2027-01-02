# Changelog

<!--
Maintenance notes:
- Newest entries at the top, oldest at the bottom.
- One dated section per day of work, one bullet per shippable feature or bug fix.
- Skip pure styling/spacing tweaks (margin, width, color-only changes) and
  routine dependency bumps — only record things a user or future contributor
  would actually want to know happened.
- A bullet says what changed and briefly why/what it enables, not an
  implementation play-by-play.
- Date format: YYYY-MM-DD.
-->

## 2027-01-02
- **Card size control in the Library** (web and desktop): in the Grid and Folders views, a new floating button opens a slider with five card sizes and a reset; the choice is saved on the device. With the reveal-all button it forms one upright pill.
- **Page titles are smaller and can be hidden** (web, desktop and mobile widths): management pages have a smaller title with less space around it, and **Settings → Appearance → Show page titles** turns them off on this device. Screen readers still hear the title, and info icons, badges and buttons beside it stay. No API change.
- **The desktop app's server switcher is in the title bar**, before the window buttons, instead of the sidebar, so it is there on Browse and the players too. The server's version, which was part of the old button, is now under the current server in the switcher's menu. The web and Android apps are unchanged.
- **Browse has no header of its own in the desktop app**: content starts under the title bar, which shows **Manage library** where the sidebar toggle was. **See all results** in the title bar search now filters Browse when you are on it, and a **Clear** button beside "Results for …" removes the filter. The web and Android apps are unchanged, and there is no API change.
- **The desktop app's name is in its title bar**, next to the logo; the logo and name row is gone from the sidebar, which starts at **Browse Library**. The narrow-window menu header and drawer drop them too. The web and Android apps are unchanged.

## 2027-01-01
- **Filtering in the Library's Folders view looks in subfolders too** (web and desktop): with a search, tag or year filter, the view lists every match in the open folder and everything below it, without folder tiles; at Root that is the whole library. The year filter was ignored there before. Setting or changing a filter there now drops the selection, so bulk actions never reach hidden items. Without a filter nothing changes, and there is no API change.
- **Search from the desktop app's title bar** (**Ctrl+K**): pages, library items, collections, artists and tags in one list, with recently played items before you type. Private names and thumbnails stay masked. The web and Android apps are unchanged, and there is no API change.
- **The desktop app's sidebar can collapse** into a narrow icon rail, from a button in the title bar or with **Ctrl+B**, to give pages more room; the choice is remembered. The web and Android apps are unchanged.
- **The desktop app has its own title bar** (Windows and Linux) in place of the native one: a slim bar in the sidebar's colors with the logo, **Back** and **Forward**, and the window buttons. It is on every screen, including loading, login and error screens. On Windows 11 hovering Maximize shows no Snap Layouts (dragging to a screen edge and Win+arrows still snap). A saved window state from an earlier version does not bring the native bar back. The web and Android apps are unchanged.

## 2026-12-31
- **Showcase no longer repeats the thumbnail** — the gallery image marked **Current thumbnail** is left out of an item's mosaic (the next one takes its place), and an item with no other image says "No other gallery images". Only the marker counts, images are not compared. The `galleryPreview` of `GET /api/library` changes accordingly.

## 2026-12-23
- **No more macOS desktop builds** — releases ship desktop installers for Linux and Windows only, since waiting for macOS runners made some releases much slower and the Mac app wasn't used. Mac apps already installed get no further updates. The app code keeps its macOS support.
- **The Library keeps your place** — the page number is now in the address (`/library?page=3`), and returning from an item (browser Back, the back arrow or "Back to Library") restores the scroll position in Grid, Folders, List and Showcase. Any other way of arriving starts at the top, including the sidebar link while already in the Library. No API change.
- **CI: "Install Linux dependencies" survives a slow mirror** — `apt-install.sh` now downloads first (retried, 300 s per attempt) and then installs from the local cache with no time limit of its own, and a timeout stops `apt-get` itself. Before, only `sudo` was killed, so the orphaned `apt-get` kept the dpkg lock and both retries failed. The step's `timeout-minutes` is now 25 and the `desktop`, `desktop / build` and `e2e` jobs' 40.

## 2026-12-22
- **Quality in the compare player** — each video with lower resolutions has a chip showing what it plays, with a menu to change it, and a **Quality** pill in the global bar sets all of them at once (videos without that resolution use the next lower one, else the original). Everything defaults to the original, a lower resolution is always labelled, and only the global choice is remembered, separately from the player's own setting. No Auto here, and no API change.
- **Auto quality starts faster and stays out of the way** — a connection measurement is reused for 2 minutes, so the next video starts without one (dropped after a step down or a failed probe), and a video without lower resolutions no longer shows a Quality row that did nothing.
- **Auto quality in the video player** — the Quality menu starts with **Auto**, which picks the original or a lower resolution from the connection and the size of the player, steps down when playback stalls and back up once the connection recovers. It is opt-in (the default is still the original), remembered per device, and choosing any other entry turns it off. No API change.
- **Lower resolutions for videos** — generate 720p, 480p and 360p copies of a video on demand (single item or a selection), for watching on a phone or over a slow link, and pick one in the player's new **Quality** menu. The original is never touched; the copies are H.264 + AAC MP4 files in the data folder, so backups leave them out. The dialog shows what each preset would create with an estimated size, a toast follows the run with progress and a Cancel button, and the copies are removed when the item's file changes or goes away. The choice of resolution is remembered per device. API: `POST /api/library/bulk-tiers`, `bulk-delete-tiers`, `tiers/cancel`, `GET /api/library/tiers/status`, `GET`/`DELETE /api/library/:id/tiers`, `tiers` on library items and a `tiers_progress` event. Adds migration 000062.

## 2026-12-19
- **Artist filter and "Include subcollections" in the Library's Filters & Sort** — Artist is a searchable picker (real names with item counts, plus "No artist" and "All artists"); Include subcollections sits under Collection (disabled until a collection is chosen) and matches the collection and everything nested under it. Both apply in Grid, List and Showcase, live in the URL (`?artist=<id>|none`, `?subcollections=1`), count in the filter badge (collection + its box as one, artist as one), reset the page, and are cleared with `?collection=` when you go to or from Folders. A stale `?artist=` or a stray `?subcollections=1` degrades instead of breaking the list. API: `GET /api/library` takes `artistId=none` and `includeSubcollections=true` (a recursive query on the server). The three views and the toolbar now share one parser of the filter params (`parseLibraryUrlFilters`).
- **The Showcase view has the Collection filter** — Filters & Sort now offers Collection in Showcase as in Grid and List (the view always read `?collection=`, the toolbar just hid the control). Switching between Grid, List and Showcase keeps the filter; going to or from Folders, where the same parameter is the folder you are in, still clears it.
- **`GET /api/library?include=galleryPreview` caps `pageSize` at 200** — a larger value is clamped (not rejected), so one request can no longer build the previews of the whole library. Lists without `include` are unchanged. The Showcase view asks for 50.
- **Docs correction** — the enhanced-chip rule now says that applying an enhanced gallery copy and Revert (to an enhanced gallery original) restore the mark; the Showcase "+N" button is announced as "View gallery" (it used to read the favorites count as the gallery size).

## 2026-12-17
- **An open Library tab updates itself when an AI enhancement finishes** — the card, item page, Showcase and gallery dialog now pick up the new thumbnail, its dimensions, the enhanced chip and the cleared "Current thumbnail" marker on their own (a coalesced Library refetch on a successful enhancement, from any trigger), instead of showing the old ones until a reload.
- **Enhanced copies in the thumbnail gallery keep their "enhanced" state** — saving an AI-enhanced thumbnail to the gallery now remembers whether it was upscaled or sharpened: its tile reads `1280×720 · ✦ Sharpened` (just the icon, tappable, on narrow tiles) and the viewer caption says it too. Setting such a copy as the thumbnail, or reverting to it, brings the item's sparkles chip back instead of silently dropping it. Images saved before this show nothing (no backfill), frame saves and image items carry none, and the Showcase mosaic shows no chip. API: `enhancedMode` on gallery images. Adds migration 000061.

## 2026-12-16
- **The gallery marks which image is the item's current thumbnail** — in the thumbnail gallery dialog and its viewer, the image that is the item's thumbnail gets a ring and a "Current thumbnail" chip. It is set by Set as thumbnail and by Save in Thumbnail Gallery (without a picture), cleared by any other thumbnail change or an AI enhancement, and restored by a revert when the original was a gallery image; removing the image drops the mark and keeps the thumbnail. Items whose thumbnail was applied or saved before this have no mark until the next apply or save (no backfill), and the Showcase view shows none. API: `thumbnailGalleryId` on library items. Adds migration 000060.

## 2026-12-15
- **Showcase, a fourth Library view** — pick it in the display settings cog next to Grid, Folders and List. One large card per row: the item's thumbnail, its title and artist, and a mosaic of its thumbnail-gallery images (its favorites if it has any, otherwise all of them; with more than 8, seven pictures and a "+N" that opens the gallery). A tile opens the image viewer. It always pages, 50 per page, whatever the pagination setting says (the cog disables that control while Showcase is chosen), and ignores the Manage/Details mode for now. Private items stay blurred and load no gallery image until revealed. API: `library_view` accepts `showcase`; `GET /api/library?include=galleryPreview` (requires `page`) adds a `galleryPreview` to items that have gallery images.

## 2026-12-12
- **Autoplay switch in the player's settings menu** — the cog now has two rows: Speed, a submenu with the playback speeds, and an Autoplay switch for the same setting as Settings → Library (in the Android app, this device's override). It applies to the next item you open.
- **Private items keep volume, resume position and autoplay after you reveal them** — on the item page these were set up only once, before a locked item had a player, so a revealed private item opened at full volume, from the start, and never autoplayed. Moving from one item to another on the page keeps the volume too.
- **A chip marks AI-enhanced thumbnails** — after an Upscale or Sharpen, the card and item page show a sparkles chip saying which it was. Keep Enhanced keeps it; reverting or replacing the thumbnail removes it. Thumbnails enhanced before this have no chip. Adds migration 000059.
- **The item page shows the same chips** — the info card of a library or Browse item has the card chips (resolution, thumbnail resolution, gallery count, NFO file, waveform) under its date line. The NFO chip there checks the disk, so it also shows a leftover `.nfo` file of an item with Generate NFO off.
- **Library cards show the facts as chips** — in details mode a card ends with one row of chips: resolution ("1080p"), thumbnail resolution, gallery image count, NFO file and waveform, coloured by your quality tiers where they apply, each with a tooltip on hover, focus or tap. They replace the Resolution, Thumbnail resolution and Gallery rows.
- **Delete NFO files in bulk** — Bulk operations has an NFO submenu (Generate NFO moved into it) with "Delete NFO files…", which also clears leftover `.nfo` files of items that have Generate NFO off. It and the item menu's "Delete File" now ask whether to turn Generate NFO off too (ticked by default), so a deleted file does not come back. API: `POST /api/library/bulk-delete-nfo` replaces `DELETE /api/library/:id/nfo`, which is removed.
- **Video players have a minimal control bar** — like common video sites: no panel over the picture, the seek line floating on the video above the controls, each control group in a small dark pill, and a faint fade at the bottom edge. It applies to every video player (item page, touch mode, Compare cells, mini player); audio keeps the panel, and so does the Compare page's global bar. No setting.
- **Video picture no longer bounces when hovering the seek bar** — in Chrome, with an item page scrolled down, moving the pointer onto the seek bar nudged the picture upwards. The control bar's glass blur was the trigger, so the bar over video is now a darker solid backing with no blur (as fullscreen already was). `?playerFx=blur` brings the old look back.
- **Video waveforms are a smooth wave** — video players (item page, touch mode, Compare cells) now draw a waveform as a filled silhouette rising from the normal seek line, instead of bars in its place; the line, buffered ranges, handle and time bubble are as without a waveform, and a press on the wave seeks. The wave is faint, weaker than the line it stands on. Audio players keep the bars. No setting.
- **Waveforms on the player's seek bar** — generate one from an item's menu (Waveform → Generate waveform) or for a selection (Bulk operations → Waveform); the item page and the Compare cells then draw the file's peaks as bars, played part in your accent color. Manual only: nothing generates them on its own, and there is no setting. They are removed when the media changes (trim, redownload, delete file) and are not part of backups. Adds migration 000058.

## 2026-12-09
- **AI Enhancement is now two named operations, Upscale and Sharpen — with a manual Upscale in the Library** — "AI Enhancement" stays the name of the group (page, switch, sidebar, history). New: **Upscale Thumbnail…** (single item) and **Upscale thumbnail(s)…** (bulk) next to Sharpen in the Library, using the configured scaling like the sweep but skipping its minimum-dimension gate and failure cooldown (`POST /api/thumbnail-enhancement/items/bulk-upscale`); in target-size scaling an item already at or above the target is skipped and reported (`skippedAtTarget`), never run, and in factor scaling the confirmation warns that repeating it multiplies the size again. Sharpen has its own model (`thumbnailEnhancementSharpenUpscaler`, `""` follows the Upscale model, so nothing changes until you pick one). Settings → AI Enhancement is regrouped into Connection, Upscaling, Sharpening, Originals and History cards. Renamed: "Enhance Now" → "Upscale Now", "Enhance Selected" → "Upscale Selected", "Enhance new downloads automatically" → "Upscale new downloads automatically", "Items eligible for enhancement" → "Items eligible for upscaling", with their popovers and toasts.
- **The remaining dialogs and pages read shorter too** — the last part of the hint audit. Self-evident descriptions are gone (New Download, Bulk Download, the collection cover picker, Artist, Tag, Backup contents and Import preview, Match found, the Login and Connect cards, the Dashboard's "See the … page" notes, Browse's Autoplay and Blur help lines; the Import and host-action confirmations keep a screen-reader-only line). Explanations moved into ⓘ icons: Advanced in New Download, the filename template builder, Add subscription, Known items, Link to a library item, the Collection dialog (title, Location, Artist, Year, Season #, Sequence range, Filename Template, Private, Show as single item in Browse), Private on Artist and Tag, Compare and Items eligible for enhancement. Edit subscription's Auto-download checkbox now has the same icon as Add. The Backup import confirmations are shorter and say the same thing in both modes. Sharpen's Compare pointer, the Auto-approve line, the Year/Season # inheritance docs and the "tags aren't reapplied" note (they are) were corrected.

## 2026-12-09
- **Jellyfin "Rescan Library Now" follows what is saved; clearer icon names; docs** — the rescan request reads the saved settings, but the button was enabled from the unsaved form, so it could fail ("not enabled") or rescan the old server. It is now disabled while the Enable switch, URL or API key differ from what is saved, or the saved settings are incomplete (the "Uses the saved URL and API key — save changes first." note stays visible). The Edit subscription info icon is named "About enabling this subscription" instead of "About Enabled", and the other bare-word icons got descriptive names too (Advanced, Type, Autoplay, Private on collections/artists/tags). Docs: the AI Enhancement text no longer calls the WebUI call "upscale-only" (it upscales and sharpens through the Extras API). Frontend and docs only.

## 2026-12-08
- **Library dialogs read shorter** — the Library dialog hints were trimmed after the hint audit. Explanations moved into an ⓘ icon: on Edit's Filename label, its File Metadata heading (the metadata-tags note) and, only for an item without a saved URL, its Original URL label; next to the title of bulk Edit, Edit sequence and Choose from video (custom). The self-evident descriptions of Add to compare list and bulk Generate NFO are gone. The frame-matching, Sharpen and Download file(s) confirmations are one or two sentences: Download file(s) now says the file is replaced, and both Sharpen confirmations say Keep Original in Compare reverts it unless Auto-approve is on. Choose a thumbnail, Pick exact frame and Match found state only the range or result; Trim's line keeps "can't be undone". Destructive confirmations are unchanged. Frontend only.
- **Settings reads shorter** — the Settings hints were trimmed after the hint audit. The nine "Runs immediately; not part of Save." notes are gone except on Jellyfin's **Rescan Library Now**, which now says "Uses the saved URL and API key — save changes first."; a dozen self-evident hints were deleted; card descriptions (Appearance, System log, Notifications, Two-factor authentication, and Desktop's Servers and Downloads) moved into an ⓘ icon next to the card title (new optional `info` on `SettingsCard`); Features keeps a one-line visible note plus an icon; long popovers (Desktop notifications was ~1,000 characters) are at most two short sentences. Two notes became visible where they matter: "Originals aren't kept: no Compare or Revert." under Auto-approve enhanced thumbnails, and "Ignored while a cookies file is set." under Cookies browser (only while a file is set). Privacy's "Private Collection Blur Strength" is now **Blur strength** (it applies to every blurred image). Retention fields have clearer screen reader names for their icons ("About backup retention"…). No setting, API or behavior changed (frontend only).
- **Page titles share one `PageHeader`, and subtitles became info icons** — every page title is now the same component (`components/ui/page-header.tsx`: one h1, optional info icon, status badge, actions and a line below). Six page subtitles moved into an ⓘ icon next to the title, each shortened to one or two sentences: Compare list, Frame Matching, History, File Import, Logs (System view only) and AI Enhancement. Backup's subtitle and the Logs Downloads-view subtitle are gone; every other page looks exactly as before. The page-header info icon now has an exact 44x44 touch area (it was 48). The unused `PlaceholderPage` was removed. Frontend only.
- **Info icons say which field they belong to** — every ⓘ info icon (and the popover it opens) was announced as "More info", so a screen reader user tabbing through a Settings tab heard the same name up to nine times. Each one is now named after its field, e.g. "About Download Timeout (minutes)" or "About Enable Jellyfin". `InfoPopover` also has a `size` prop (`sm`, the existing 14 px icon and the default, or `md`, 18 px, for page headers). No popover text or layout changed (frontend only).

## 2026-12-06
- **The right-side panels work on phones** — below the `md` breakpoint the Artists, Collections and System log panels are an overlay with a scrim (tap it, press Escape or use the notch to close; the page behind doesn't scroll) instead of a fixed column that squeezed the page, start collapsed on a phone unless you chose otherwise, and the notch has a 44 px touch target. Desktop is unchanged.
- **Shared `DetailList` for label/value lists** — the Collections details panel and the System log event details panel now use one shared component (`components/ui/detail-list.tsx`) instead of hand-rolled lists, so their rows have thin dividers and a faint highlight under the pointer. Text, order and behavior are unchanged; the 40-character inline rule moved into the component. Frontend only.
- **System log event details open in a right-side panel as a readable list** — the System view of Logs showed an event's details as raw JSON in a dialog. They now appear in a resizable, collapsible panel (like Artists) for the selected row, as a labelled list generated from the event's JSON (nested objects and arrays included), with a **Raw JSON** toggle and a copy button that always copies the raw JSON. Rows read like the Collections panel (short values on the label's line, long text and nested lists below it). View details, double-click and the context menu select the row and open the panel; the dialog is gone. On a phone the panel starts collapsed (a remembered choice wins) so it does not squeeze the table. The copy-to-clipboard helper is now shared (`lib/clipboard.ts`). Frontend only; the Downloads view is unchanged.

## 2026-12-05
- **The image viewer opens images at their actual size** — the fullscreen viewer (Collections and Artists panels, the thumbnail gallery, an item's Favorite thumbnails row) stretched every picture to fill the screen, so a 400 px artist image or a 64 px icon was blown up and blurry. It now opens at actual size: the picture at its own pixel size, centred, and only a picture larger than the screen is shrunk to fit (never enlarged). For a picture smaller than the screen a **Fit to screen** button left of × enlarges it as before (then **Actual size** switches back); the button appears only when it would change something and follows window resizes. The choice lasts while you move between images and resets each time the viewer opens; nothing is saved. Click beside the picture still closes in both sizes (frontend only).
- **Tidier "View image" button on an artist's small images** — on a revealed private artist in the Artists panel, the corner "View image" button sat near the middle of the small "Other images" thumbnails (a 24 px button 10 px from the corner of a ~72 px tile). There it is now 20 px and 4 px from the corner with a mouse; on a touch screen it keeps its size, position and 44 px tap area. The main artist image and the Collections panel are unchanged (frontend only).
- **The Downloads page shows a download started from the Library at once** — after a Redownload, Download now, Redownload from a different URL or a bulk Download file(s) on the Library page (and a subscription's Queue download or a History retry), opening Downloads first showed the old list and added the new row a moment later (about 0.1 to 0.5 s), when the page's own refresh came back. The cached Downloads list is now refreshed in the background as soon as the download is queued, so the page's first frame already has it; the page still asks the server when it opens. Nothing is requested when the Downloads list was never opened, and a failing background refresh changes nothing about the action or its message (frontend only).
- **A missing image or video no longer answers with a media type** — a `404` for a file under `/local-images` or `/media-files` (and the `401` without a session) was sent as `image/webp`, `video/mp4` or a forced `application/octet-stream` download, chosen from the requested extension before the server knew the file was missing, with an empty or JSON body. Error responses now carry no media type (an empty `404` has none, a `401` is JSON) and no `attachment` disposition; `nosniff` and the CSP stay on every response, and successful responses (`200`, `206`, `304`, `HEAD`) keep exactly the headers they had. Cosmetic: browsers and players already treated these as errors.
- **Focus no longer falls to the page behind the thumbnail gallery** — three keyboard gaps: after Cancel or Esc on the "Remove this image from the gallery?" confirmation opened from the gallery viewer (or from a tile), focus landed on the page body, so the next Tab started from the top of the page behind the viewer; it now returns to the Remove button that opened the confirmation, and after a confirmed remove it stays in the viewer (or on the grid). Opening the gallery dialog left focus on the item's ⋮ button behind it, so the first Tab presses walked the Library page under the modal; focus now moves into the dialog (without popping a tooltip), and closing it still returns to the ⋮ button. Settings → yt-dlp showed its loading placeholder forever when the server could not read the yt-dlp version (it answers a retryable `503` since the version cache); it now says "Couldn't read the yt-dlp version right now." with a Retry button, and Update yt-dlp stays available (frontend only).
- **Thumbnail gallery tiles work from the keyboard** — in the gallery dialog a tile's image could only be opened with a mouse click: it wasn't reachable with Tab, Enter/Space did nothing, and after the fullscreen viewer closed, focus fell back to the dialog instead of the tile. Each tile image is now a button ("View thumbnail N" for screen readers, a focus ring drawn inside the picture): Tab reaches it before its Set as thumbnail / favorite / Remove buttons, Enter or Space opens the viewer at that image, and closing the viewer (Esc, ×, a click beside the picture, also after a tap on a touch screen) returns focus to that tile, or to the grid when the image was removed. Also fixes focus jumping to the item's ⋮ menu button behind the gallery when a tile was opened within about a second of choosing View Gallery…. Manage mode is unchanged (frontend only).
- **A quality cap no longer fails on a direct link to a video file** — with a quality like 480p, a bare link to an `.mp4` (or any source that does not report its video height) failed with "Requested format is not available" and left a ghost item, because the cap excluded every format whose height was unknown. A capped quality now still prefers the best version of known height within the cap, and only when there is none takes a version of unknown height. A source whose versions are all known and all taller than the cap still fails, as before.
- **The yt-dlp version in the sidebar no longer slows every page or fails under load** — each page asked the server for the installed yt-dlp version, and the server ran `yt-dlp --version` (several seconds on a Windows bind mount, about 3 s on the dev container) and asked PyPI for the latest release on every request; while downloads ran the call could pass its 10 s limit and fail with a `500`. Both are now cached on the server: the installed version for 10 minutes (refreshed right after **Update yt-dlp**, and read only once however many pages ask at the same moment), the latest PyPI release for 6 hours (an expired value is shown while it refreshes in the background, and a slow PyPI never holds the page for more than about 2 s). If yt-dlp can't be read the last known version is shown; with none known the API answers a retryable `503` instead of `500`. The cache is filled at startup, so the first page load is instant too. Measured on the dev container with downloads running: 20 calls went from about 3 s each to about 6 ms, with no errors.
- **Flaky queue tests after a successful redownload (contributors)** — the four queue tests that finish a redownload (`TestSameExtensionRedownloadReplacesOwnFileInPlace`, `TestRedownloadAfterCollectionRenameReplacesFileInOldFolder`, `TestRedownloadGhostIsFilledIntoCurrentCollectionFolder`, `TestRedownloadKeepsTemplateSubfolderAfterCollectionRename`) now and then failed with `TempDir RemoveAll cleanup: … directory not empty`: the metadata embed a finished (re)download starts runs in a background goroutine that could still be using the test's database and media folder while the test cleaned them up. The queue test environment, and every other test that builds a download manager, now waits for those embeds before its cleanups run. Tests only; no app behavior changed.
- **A failed download no longer deletes a file that was already in the folder** — when the file a download would create already sat in the destination folder without a library item (say, left behind after deleting an item with "keep files"), yt-dlp skips the download and Packrat adopts that file; if writing the library item then failed (a database error), Packrat deleted the file, and its thumbnail, as if the failed run had made them. Packrat now notes which files were in the folder before the download starts and, after such a failure, deletes only the files the download created itself; files that were already there stay. (It had meant to do this all along, but relied on a yt-dlp message that is never printed with the options Packrat uses.)

## 2026-12-04
- **Cancelled and failed redownloads no longer leave `.part` files behind** — every cancelled, failed or timed-out Redownload, and every app restart during one, left its unfinished `redownload-<id>-….part` file in the media folder's `.packrat-tmp`, forever (each run uses a new name, so nothing ever resumed or reused them). These files are now deleted when a redownload ends without success, and any left from a stop mid-redownload are deleted at the next start (only files with exactly that name shape; trim previews and everything else in the folder stay). Also fixes cancelling an ordinary download: it was meant to delete its `.part`/`.ytdl` files but never did, because yt-dlp didn't report the file names in the way Packrat looked for them. A failed or timed-out ordinary download still keeps its `.part` file so a retry resumes.
- **The Library no longer shows a stale list after watching a video** — while a video plays, its position is saved every few seconds and written into the cached Library lists. Each of those writes made the cached lists look freshly loaded, so a change that arrived meanwhile (an item deleted or renamed in another tab, a finished download) was forgotten, and going back to the Library right after a save showed the old list until the next change or a reload. The saves still update the cached position (Continue Watching shows it), but no longer reset the lists' age or clear a pending refresh, so the Library asks the server when it opens if anything changed (frontend only).
- **Downloads started from the Library show up on the Downloads page right away** — after a Library action (Redownload, From Different URL…, a ghost's Download now, bulk Download file(s)…) the Downloads page could open without the new download, or with a finished one still at a stale "Downloading 98.7%", until the next queue change or a reload: the live progress updates made the cached list look freshly loaded, so the page didn't ask the server. The Downloads page now always loads the list when it opens, and the AI Enhancement "Preview eligible items" dialog always reloads its list when opened (frontend only).
- **Library items keep their download settings** — each item now stores the type, quality and audio format it was downloaded with (database migration 000057), so **Redownload** and the backup export reuse them even after the item's download record is deleted, the download log is cleared or the retention sweep runs (before, they fell back to guessing from the file). Existing items are filled in from their download records during the update; items whose download record was already deleted before this update can't be recovered and keep the old fallback (type from the file, default quality).
- **"Added" instead of "Imported"/"Downloaded"** — an item's date reads **Added** on the card, the item page ("Added <date>"), the Edit dialog and the New Download duplicate note; the sort option is **Date added** and the list column **Added**. The date is when the item entered the library, whichever way it got there. Saved sorts and column layouts keep working (frontend only).
- **The thumbnail gallery's viewer wraps around** — in the fullscreen viewer opened from a gallery tile, Next on the last image shows the first and Previous on the first shows the last (the buttons, ←/→ and a swipe), so both arrows are always there. Removing the last image still shows the new last one. The Collections and Artists panels and the Favorite thumbnails row keep stopping at the ends (frontend only).
- **Click a panel image to enlarge it** — on the Collections and Artists side panels a cover or artist image that is not hidden (privacy off, or not private) now opens the fullscreen viewer on a click, or Enter / Space with keyboard focus (magnifier cursor, focus ring), and the small **View image** corner button is gone there. A private image with privacy on is unchanged: a click reveals/hides it, and the **View image** button appears once it is revealed. Also fixes a keyboard focus ring that stayed drawn around the panel image after selecting another collection or artist (frontend only).

## 2026-12-03
- **Favorite thumbnails on the item page** — the library and Browse item pages (phones and the Android app too) show a **Favorite thumbnails** row above "More from this collection" with the item's favorited gallery images, in the gallery's default order, as many as there are (the row scrolls sideways). Tapping one opens the fullscreen image viewer over the favorites only, starting there, with the size and frame time caption and no gallery controls (look only). The row is absent when the item has no favorites, and a locked private item neither shows it nor requests its gallery; it appears once the item is revealed. Changes made in the gallery dialog (favorite, unfavorite, add, remove) update it right away (frontend only).
- **The thumbnail gallery's fullscreen viewer is now the shared image viewer** — opening a gallery tile shows the same viewer as the Collections and Artists panels, with Set as thumbnail, the favorite heart and Remove from gallery in its bottom bar. Same as before: the original saved file, the size and frame time, ←/→ and the on-screen arrows (still working after you clicked a button), the remove confirmation (Cancel or Esc there closes only the confirmation), moving on to the next image after a remove and closing after the last one. New: a black background in both themes, a click beside the picture closes it, swipe between images on a touch screen, neighbouring images preload, a spinner / "can't be loaded" state per image, and 44 px controls on touch. Its screen-reader title is now "Thumbnail gallery" instead of including the item's title, which can be private (frontend only).
- **View a collection cover or an artist's images fullscreen** — the Collections and Artists side panels get a small **View image** button in the image's corner that opens a new fullscreen image viewer at the largest size Packrat has (a cover's original tier). On the Artists panel it goes over all of the artist's images starting at the one you pressed (←/→, arrows or a swipe). The button only shows for an image you can already see (not private, or revealed); a click on the image itself still reveals/hides it as before, and hiding it again closes the viewer. Esc, × or a click beside the picture closes it; no zoom. The viewer is a reusable component the thumbnail gallery will move onto later (frontend only).

## 2026-12-02
- **A compare cell can go fullscreen on its own** — each video cell on the Compare player now has a fullscreen button at the right end of its bar (the last control a narrow cell keeps), and a double-click on the cell or `F` while it has focus does the same; with nothing focused `F` still makes the whole page fullscreen. The cell keeps focus, so Space, arrows and `M` act on it alone, and the other cells keep playing with their sound (nothing is muted or paused). Inside a fullscreen page a cell goes fullscreen on top of it: its button or `F` steps back to the page's fullscreen, `Esc` leaves both. A single click on a cell now plays/pauses after the same short delay as the item page player (about 0.2 s), because a double-click means fullscreen. Private cells offer no fullscreen until revealed, and a double-click on "Click to reveal" only reveals. The Browse mini player is unchanged (frontend only).

## 2026-11-29
- **A page load no longer downloads the Library list twice, and big lists are not kept for 5 minutes** — the WebSocket's first open refetched the Library and collections queries that had been fetched a moment earlier, so every page load transferred the same list again (about 7 MB decoded for 10,000 items and 16 MB for 20,000, parsed twice, with a transient memory peak). The first open of a page now refetches only what is older than 10 s, missing or failed; every reconnect, restart and wake still refetches everything as before. Library list queries (folders, searches, grid pages) are also collected 60 s after you leave them instead of 5 minutes, so a search burst or a big folder no longer sits in memory while you are elsewhere. Measured on 10,000 items: Library requests per load 2 to 1 (6.9 MB each decoded), median peak JS heap during load about 26 MB to about 21 MB.
- **"Update yt-dlp" keeps curl_cffi in the range yt-dlp accepts (Docker)** — browser impersonation needs curl_cffi inside a version window, and outside it yt-dlp silently reports every impersonation target as unavailable. curl_cffi was installed only when the yt-dlp venv was built, so an old data volume kept its version forever and a later yt-dlp that moved the window could not be fixed from the UI. After a successful upgrade, Update now also runs `pip install "<requirement>"` (no `--upgrade`: a version already in range is left alone). The requirement is one setting, `YTDLP_CURL_CFFI_SPEC` in the Dockerfile, read by both the entrypoint and the server (unset on native installs: nothing changes). If the curl_cffi step fails the yt-dlp update still counts: you get a warning toast, a warning in the system log and `warning` in the API response.
- **Docker healthcheck no longer reports "unhealthy" during a slow first start** — the first start after an image upgrade (new Python) rebuilds the yt-dlp venv before Packrat listens, which needs the network and takes minutes on a Windows bind mount, and tooling that restarts unhealthy containers could interrupt it. The healthcheck start period goes from 10 s to 10 minutes in the image and in `docker/docker-compose.yml`; failed probes are only not counted during that window, a healthy answer still marks the container healthy at once, so a normal start is unchanged and a real failure is flagged at most 10 minutes later. If you use your own compose file, set `start_period` there too (compose overrides the image).
- **Thumbnail gallery images and AI-enhancement backups are cached for a year too** — the gallery dialog revalidated every image on each open. Gallery files (`thumbnail-gallery/<id>/<uuid>.<ext>`) and enhancement backups (`library/<id>/original/<uuid>.jpg`) are written once under a fresh uuid name and never rewritten, so they now get the same `private, max-age=31536000, immutable` header as the generated tiers (on `/local-images` and on `/api/image` resizes), only on `200`/`206`/`304` and only while **Cache images aggressively** is on. A new gallery image or backup has a new URL, so it shows at once.
- **Docker image moves to Python 3.14, and the yt-dlp venv rebuilds itself when Python changes** — the runtime image is now `python:3.14-alpine` (was 3.12). The yt-dlp venv on your data volume belongs to the Python that built it, so **the first start after upgrading rebuilds it: it needs network access once, takes a minute or two, and resets yt-dlp to the latest version (a manually pinned yt-dlp version is lost)**. The entrypoint now checks the venv on every start (Python version matches and `yt-dlp --version` works) and leaves a healthy one alone; if the rebuild fails (offline) the old venv is kept and Packrat still starts, with a logged warning. curl_cffi is now allowed up to 0.17 (was below 0.16), matching what yt-dlp supports.
- **Secondary (muted) text is a little darker in light mode** — `text-muted-foreground` (captions, hints, placeholders, table sub-lines) was 4.34:1 on the muted, secondary and accent fills (chips, hovered/selected rows, menu focus), short of the 4.5:1 text target; the light-mode value goes from 0.556 to 0.545 (still neutral gray), now 4.5:1 or better on every surface. Dark mode was already at 5.8:1 or better and is unchanged. `contrast.test.ts` asserts the token on every surface it is used on, for every accent. Also corrects the note in `docs/architecture.md` that said dark mode had the same 4.34:1.
- **oxlint is no longer pinned (contributors)** — oxlint 1.95 is back on a caret range and Dependabot may update it again. The 21 warnings the newer version reported on top of the old ones are fixed in the code, not suppressed: dialogs and pages that reset state in an effect now derive it during render or seed it only when they open (`useSeedOnOpen`), the Compare list's media registry is state instead of a ref read during render, and the lint ratchet drops from 76 to 65. No app behavior changed; new tests pin the reset-on-open, refetch-while-open and reopen behavior of the touched dialogs and pages.

## 2026-11-28
- **Browsers cache Packrat's generated images for a year** — thumbnails, collection covers and artist images (the uuid-named WebP tiers under `/local-images`, and `/api/image` resizes of them) are sent `private, max-age=31536000, immutable`, so a page with hundreds of images no longer sends a conditional request per image on every load. Replacing an image changes its URL, so the new one shows at once; images that are overwritten in place (the sidecar thumbnail, frame-match snapshots) and every error response still revalidate. New setting Settings → General → **Cache images aggressively** (on by default; off restores `no-cache` everywhere, though browsers keep what they already cached until it expires). The value is held in memory (no database read per image).
- **CI compiles and tests the desktop shell on Windows (contributors)** — the `desktop` job only runs on Ubuntu, so the `#[cfg(windows)]` code (taskbar icon, autostart, AppUserModelID) was never built before a release. A new `desktop-windows` job in `ci.yml` runs `cargo clippy --all-targets -D warnings` and `cargo test` on `windows-latest` for every PR. No app behavior changed.
- **Desktop taskbar button follows the primary color in the installed app (Windows)** — the installer's Start-menu shortcut shares the app identifier as AppUserModelID, so Windows drew the taskbar button from the shortcut's static icon even though the window's big icon was already the colored one; the main window now has its own AppUserModelID (`<identifier>.window`). Needs a new release to reach installed apps.
- **Desktop taskbar button follows the primary color (Windows)** — the window and tray icons already did, but the Windows taskbar button kept the bundled icon because Tauri only sets the small window icon. The shell now also sets the big icon (`WM_SETICON`/`ICON_BIG`) on every color change and at startup, so the taskbar button is colored from the first frame; a taskbar shortcut pinned to the app may still show its static icon. Other platforms are unchanged.
- **Desktop window and tray icons follow the primary color** — in the desktop app the window icon (title bar, taskbar, Alt-Tab) and the tray icon now show the Packrat logo in the account's primary color and update live with the accent and theme, so the active server can be recognised by its icon (the last color is saved, so a restart doesn't flash the default). The window title also reads "Packrat — <server name>". The web and Android apps are unchanged; macOS only recolors the tray; the installed icon stays static.
- **Deleting an artist image asks first** — the Delete button on an artist image tile (now always visible with a 44 px tap area on touch) removed the file from disk on a single tap; it now opens a confirmation (every input type), and Cancel / Escape keep the image.
- **Hover-revealed tile buttons work on touch** — the gallery tiles' Set as thumbnail / favorite / Remove, the Save-to-gallery buttons (Frame matching, AI Enhancement comparison, frame picker), the artist and collection image Remove buttons and the select checkboxes on Library cards and folder tiles were invisible without a hover, so a phone could not reach them. With touch input they are now always shown and have a 44 px tap area (the buttons keep their size; a mouse sees no change). Shared helper `touchRevealedHitArea` in `lib/touchTarget.ts`.
- **The thumbnail gallery uses the shared grid (contributors)** — the gallery dialog renders `ResponsiveGrid` (the `gallery` preset) with a memoized tile, so selecting images re-renders only the tiles that changed, and changing the filter, sort or direction scrolls the grid back to the top. Windowing stays off: measured at 50 to 1,000 images, a 500-image gallery opens in under a second and scrolls better as plain DOM (numbers in `docs/TODO.md`). Added the dialog's first tests.
- **Frontend dependency bumps, oxlint pinned (contributors)** — 19 minor/patch bumps (react-query, react-virtual, react-router-dom, recharts, lucide-react, react-resizable-panels, the Tauri api/plugins, vite, vitest, …) from the Dependabot group, except `oxlint`, which is pinned to exactly 1.91.0: 1.95 reports 97 warnings against the 76 ratchet (new `react/refs` rule, more `set-state-in-effect` hits), which fails CI. Dependabot ignores newer oxlint until the warnings are fixed (see `docs/TODO.md`). No app behavior changed.
- **Test suite hygiene (contributors)** — a global `afterEach` in `src/test/setup.ts` unmounts, restores real timers, unstubs globals/envs and clears `localStorage`/`sessionStorage` (the per-file copies are gone); real-timer sleeps in tests are replaced by `src/test/settle.ts` (`flushTasks`, `settleQueries`) or fake timers advanced by the documented delay, and the 5 s waits in the New Download tests no longer exist; "nothing happened" assertions now wait for a positive sentinel first (one, the Update dialog's "cannot close while installing", had been passing vacuously). New tests cover the bulk delete / delete-files / redownload dialogs, the Backup page import flow, the auth, sessions and two-factor hooks, `serverSwitch`, `queryClient` and `ws`. The suite runs on `pool: "vmThreads"` (about 120 s to about 55 s; workers recycle at 400 MB). No app behavior changed.
- **Frontend tooling gates (contributors)** — the build-only packages (shadcn, tailwindcss, `@tailwindcss/vite`, tw-animate-css) moved to `devDependencies` (production tree 401 → 149 packages; CI now runs `npm audit --omit=dev --audit-level=high`); `npm run lint` is a warning ratchet (`--max-warnings`, only goes down) and every lint-disable needs a `-- reason` (`npm run check:disables`); `src/lib` is type-checked with `noUncheckedIndexedAccess` (`npm run typecheck:lib`), which also fixed `moveToPosition` mutating the caller's state when an unsequenced item lands in an interior gap; `vite.config.ts` uses `import.meta.dirname`.
- **The Library list scrolls and selects instantly at thousands of items** — with pagination off (the default) the list view put every item in the page, which took seconds (about 12 s at 10,000 items). With more than 200 rows it now keeps only the rows near the visible area in the page (the sticky header, column resizing, sorting, selection, the right-click menu and the footer count work as before); `DataTable` gets an opt-in `virtualize`, loaded on demand, and only the Library list uses it. Browser find-in-page only finds the rows shown (use the Library search).

## 2026-11-27
- **Large libraries scroll and select instantly** — with pagination off (the default) the Library grid and the Folders view put every item in the page, which took about 10 s to show 10,000 items. With more than 200 items they now keep only the cards near the visible area in the page, so showing, selecting and clearing a selection stay fast at any size; smaller libraries and paginated pages under 200 are unchanged. Browser find-in-page (Ctrl+F) only finds the cards currently shown (use the Library search); keyboard focus and the card a dialog was opened from stay put while you scroll.
- **Convention and doc cleanups** — Downloads, Frame Matching and the AI Enhancement history now show 50 rows a page (was 25; Collections keeps 25 roots a page); bulk Unlink and Mark seen in Known items ask for confirmation with the count; Collections' Expand/Collapse and Import's Ignored Folders moved to the left-hand toolbar group and the selection Clear buttons got an X icon; the Notifications text and docs no longer call the per-browser notification preference "like Theme" and the Settings docs say which tabs save immediately.
- **Colors meet WCAG contrast** — status text (badges, Saved message, destructive buttons) is darker in light mode, the Green and Yellow accents are slightly darker so their button labels reach 4.5:1, primary buttons get a solid darker hover instead of a fade, the keyboard focus ring follows the accent and is clearly visible, and form-control borders (inputs, selects, checkboxes, switches) reach 3:1. Duplicate/filename warnings now use the orange warning color instead of amber. A regression test guards the tokens.
- **Importing files into a folder whose name is already taken no longer fails** — a folder whose name equals the display name of a collection with a different folder (renamed, or made by hand) answered `500 collection name already in use` for every file in it; the import now creates the collection as `Name (2)` (its folder is unchanged) and the files import. The Import page also runs at most 4 imports at a time instead of all at once.

## 2026-11-26
- **Touch and mobile fixes** — the help (ⓘ) and warning icons in Settings, Subscriptions, Frame matching, Thumbnail enhancement, Backup and the Collections tree open on tap and stay open (they used to open on the compatibility mouse-hover and the tap's click could close them again); the icon keeps its size, its tap area is 44 px on touch. On a phone the Browse hero Play button, the header home link, the search clear button and the item page's ⋮ are 44 px tall. Screen-filling pages use `dvh`, so the bottom of the page (Save rows, pagination, the dock) is no longer hidden behind a mobile browser's URL bar. A dialog opened from a toolbar button no longer returns focus to the origin of an earlier dialog that vanished without closing. Mouse and desktop look and behave exactly as before.
- **Keyboard and focus fixes** — hovering the player no longer steals Space/Enter/arrows from a button, link or slider focused elsewhere (Minimize, a link); the Browse hero's Previous/Pause/Next, the Library card's Select and Play and the other hover-only buttons (thumbnail overlays, collection checkbox, scroller arrows…) are visible when they have keyboard focus; the hero carousel pauses while focus is inside it and starts paused with "reduce motion" (Play/Next/Previous still work, rows scroll without animation); a dialog opened from a ⋮ or right-click menu returns focus to that ⋮ button or row when it closes (not `<body>`); the mobile web navigation drawer is a real modal dialog (focus trap, Escape, focus returns to the menu button, `aria-expanded`). The Compare list tile now hashes the artist name of a blurred item until revealed. Mouse and touch look and behave as before.
- **Screen readers and TalkBack name every icon-only button** — about 40 icon buttons and links (Search, Back, Remove, Close, Cancel, Play, the card's ⋮ menu, the collection tree's actions, the Downloads rows…) only had a tooltip, which is never read on touch, so they were announced as just "button". They now carry an `aria-label` through the new `TooltipIconButton`; the toolbar/tree/cards also name checkboxes after their item (masked like the visible title for private items), toggles report `aria-pressed` / `aria-expanded`, dialogs and popovers have descriptions and names, progress bars, file inputs, search boxes and the Logs status filter are labelled. Nothing looks different. A private download's "Select" checkbox no longer carries its real title.
- **Private thumbnails and titles can be revealed from the keyboard** — Tab to a blurred thumbnail or hashed title, Enter/Space reveals or hides it ("Reveal image" / "Hide image", pressed state announced; focus ring only for keyboard focus). Look and blur are unchanged.
- **System log: a "View details" button** — the toolbar opens the same details dialog as a double-click or the context menu for the one selected row.
- **Add item applies the collection's defaults like New Download** — picking a collection in the Library's Add item dialog now also fills Season #, Year and the Artist (inherited from the nearest ancestor that has one), not just the media type, so a ghost created in a collection no longer ends up without them. Both dialogs share one `collectionDefaults` helper.
- **Smaller first load: charts, page-only libraries and the player skin no longer ship at startup** — `/login` and every page downloaded the recharts/d3 chunk (Dashboard only) because rolldown's recursive group capture made it absorb React core; the startup JS drops from ~415 KB to ~240 KB gzip. Drag-and-drop, resizable panels, the date picker, the 2FA QR code and the `@tauri-apps/*` plugins now load only with the screen that uses them (the plugins were never really lazy on the web), the entry chunk is about half its size (the mini player's player skin loads on demand), and CI (`npm run check:bundle`) fails if one of them lands back on the startup path.
- **A dead web session returns to the login screen** — after a revoke from another device, "Sign out other sessions", a password change or expiry, the web UI used to keep showing the library (including revealed private items) with every action failing. Any 401 from a protected route now logs out like the desktop app did, and an idle page notices within ~30 s of the live connection dropping. A 401 for an old desktop profile can no longer delete the login of the server you just switched to. Saving a frame to the gallery now fails with a clear message instead of encoding an error page as an image.
- **Remote thumbnails always go through the backend** — Downloads, History, bulk/subscription/ghost dialogs and the redownload/compare previews no longer point `<img>` at the URL a site's metadata supplied (it could leak your IP past the configured proxy or hit a LAN address); they use the preview proxy with its private-address block, and its responses are now browser-cacheable for an hour.
- **Edit dialogs no longer lose what you typed when the list refreshes** — the library item, subscription, collection, tag and artist (and Move) dialogs re-seeded their fields whenever a background refetch gave the row a new object, e.g. a download finishing while you edited a description. They now fill in only when they open or when another item is opened in them.
- **Browse shows errors instead of skeletons or "empty" texts** — a failed collections, Recently Added, Continue Watching, collection-row or search request shows a message with a Retry button (44 px on touch, as in the Android app), not endless skeletons, "Nothing downloaded yet." or "No matches.".
- **Subscription "Link to library item" only links what you see** — a new search clears the selection, and a failed search shows an error with Retry.
- **Blocked or full browser storage no longer breaks the app** — with "Block sites from saving data" the SPA used to render blank (the accent color read storage at load), and a full storage threw from the Collections panel toggle, Compare and notifications. All of these go through a never-throwing helper now.
- **A failing socket event handler is logged instead of vanishing** — `lib/ws` only ignores malformed JSON; an error in a handler is reported in the console (event type only) and the next events still process.
- **The Collections page moves to the previous page when the last page empties** (delete the only collection on page 2 of 25-per-page).

## 2026-11-25
- **The Library grid opens and selects in a fraction of the time on big libraries** — every card used to mount its own copy of the whole item-actions host (about 100 hook calls and ~25 closed dialogs each), so 3,000 cards took ~38 s to show, and starting or clearing a selection unmounted or remounted every ⋮ menu. The grid and Folders view now mount one actions host (like the list view), the ⋮ menu is hidden instead of unmounted during a selection, and the selection and "reveal" state are per-item subscriptions: ticking a card or revealing an item re-renders just that card, and a filter or sort change re-renders no unchanged card or list cell. Behavior is unchanged except for the next entry.
- **Bulk Edit is limited to 100 files** — its per-file rows (a field grid each) froze the tab on a selection of thousands. Over the limit the dialog says to narrow the selection and Save is disabled; at or below it nothing changes.
- **Fewer requests from live updates** — download events no longer re-run yt-dlp for open previews (New download, bulk, add item/subscription, compare metadata), bursts of socket events (a playlist finishing, a scan) refresh the Library, Browse and Downloads once instead of once per event, nothing refetches while the tab is hidden (it catches up when you return), cancelled requests are aborted instead of piling up on the server, the downloads list is polled only while the live connection is down, and Library cards read download progress from the live connection instead of the whole download history. Collection counts and Browse rows now update when items are added, removed or moved, and each Browse collection row loads at most its 100 newest items. A tab that was hidden for 30 s or more, or a browser coming back online, refetches the data and replaces the live connection, since one that died while the device slept is otherwise never noticed. See `architecture.md` → Frontend data layer.
- **Served files and the app get security headers** — `/media-files` and `/local-images` now send `X-Content-Type-Options: nosniff` and a restrictive CSP on every response (sandboxed for non-media files; `sandbox` is not sent with media, as it stops a video opened directly in a tab from loading), and only files with a known media/image/subtitle extension are shown inline (with an explicit `Content-Type`, independent of `/etc/mime.types`); anything else (`.svg`, `.html`, `.nfo`, unknown or no extension) is sent as an `attachment`, so opening its URL downloads it instead of running it with the admin's session. Every response also gets `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY` and `Referrer-Policy: same-origin`, and the SPA sets its asset types explicitly. Range, ETag/304 and `no-cache` are unchanged. Documented, including what yt-dlp can leave behind, in `architecture.md` → Served files.

## 2026-11-24
- **Android app: Settings, no Minimize, and a proper launcher icon** — the app's header menu has a **Settings** dialog (fullscreen; Back closes it) with Autoplay and Blur private items, which follow the server's settings until changed on the device (stored locally, never sent to the server; "Use server setting" resets them), and the app and server versions. The item page no longer offers Minimize in the app (no mini player there; leaving an item stops it). The launcher icon is now an adaptive icon — gradient background, the white glyph inside the safe zone, a monochrome layer for themed icons — instead of the whole rounded square as the foreground, which launchers magnified and cropped. Web and desktop are unchanged.
- **Browse works on phones, and the Android app is Browse-only** — the Browse pages adapt to phone and tablet screens (rows swipe and snap with no arrows over the tiles on touch, hover-only buttons show on touch with 44 px tap areas, the item page puts a 16:9 player above its description in portrait and fills the screen in landscape, a smaller artist picture, two-up search results, a narrower mini player the page can scroll clear of, `dvh` heights); desktop keeps its layout. The Android app now shows only Browse: admin routes and `/` redirect to Browse home, the header's Manage link becomes a menu with Change server and Sign out, and the item page has no actions/edit menu. Fullscreen video in the app hides the status and navigation bars through a one-method native bridge (`window.PackratAndroid.setImmersive`) and restores them on exit, Back, backgrounding or leaving the page; web and desktop are unchanged.

## 2026-11-23
- **Experimental Android build of the app (spike)** — the desktop shell now also builds for Android: the same frontend in a Tauri Android shell that connects to a server (over Tailscale; https recommended, plain http allowed for now), signs in and plays videos. There is no mobile layout yet. CI (`android.yml`, not a required check, not released) builds a debug-signed arm64 APK as a workflow artifact to sideload. The Rust shell became a library with a mobile entry point and everything desktop-only (tray, autostart, updater, window state, downloads, keychain) is compiled out of Android, where the frontend also hides those features (`isTauriDesktop()`); login tokens are kept in an unencrypted file in the app's private storage there. The desktop app is unchanged. See `desktop/README.md` → *Android (experimental)* and the checklist in `desktop/TESTING.md`.
- **The video player works on phones and tablets, and its speed menu moved behind a settings cog** — on the item page a touch switches the video player to a touch layout (like mobile video apps): a tap shows or hides the controls instead of pausing, a double tap on the left/right third skips 10 s (repeated taps add up: +20, +30), a big play/pause button sits in the middle, the title and cog at the top, a full-width seek bar with time and fullscreen at the bottom, and an unmute button appears only while muted. A mouse switches it back, so touch-screen laptops work with both. On iPhone Safari the fullscreen button opens the phone's native player. On desktop the speed pill is replaced by a cog with the same speeds, showing the speed beside it only when it isn't 1×.

## 2026-11-21
- **Switching the side panel's subject no longer flashes a private image sharp** — on Collections and Artists, selecting another private collection/artist after revealing one kept the same `<img>`, so its blur transition ran from "none" to blur over 150 ms (the new picture showed sharp, or the old one faded out). `BlurredThumbnail` now remounts its image when `src` changes, so a new picture starts blurred; click-to-reveal/hide still animate.
- **A probed duration is rounded to the nearest second, not truncated** — `importer.Probe` cut the length with `int()`, so a trimmed 9.52 s file showed 9 s (a 20.0 s one 20). It now rounds (9.52 → 10, 9.49 → 9) and never returns 0 for a non-empty file. Every caller shares it: trim accept and preview, library import/scan, finished downloads (the ffprobe result), the metadata probe and the thumbnail frame spread. Stored durations are not migrated; old rows keep their value until their file is next probed.
- **A settings import or restore says which values it adjusted** — clamped, skipped or dropped values used to show up only in the System log while the toast read "Imported 3 settings" even when all 3 were adjusted. The settings import, full import and restore responses now carry `adjusted: [{key, action, from, to}]` (the System log's shape; `[]` when none; older clients ignore it), and the UI follows the success toast with an info toast such as "3 values were adjusted to their limits" listing `max_concurrent_downloads 5000 → 16`.
- **The library import preview returns `[]` instead of `null` for empty lists, and its docs match the response** — `tags` and `artists` came back as `null` for a bundle without any; every list is now an array. `docs/api.md` described per-item `isNew`/`isGhost`; the items have `alreadyInLibrary` (always) and `isGhost` (only when true), now documented field by field.
- **A library restore finds a collection whose folder was renamed, and never modifies an existing one** — a bundle names a collection by its folder chain, and renaming a folder moves nothing on disk, so a restore after a rename used to create a duplicate (display name differing from the old folder), silently drop the placement (display name equal to the old folder: items came back uncategorized with a success message), or overwrite a matched collection's name, defaults, privacy, Jellyfin library, season and artist with the backup's values (a collection made private after the backup became public again; a name clash made the whole entry, privacy included, fail silently). Restore and its preview now resolve each level of a chain by folder name (as before, case variants included), then by the one sibling whose display name equals the bundle's name for that level (renamed parents, renamed leaves and mixed cases, with everything below a matched parent resolved under it), and only then create a collection. **An existing collection is never changed**; only a collection the restore creates takes the backup's settings (all in one insert, so privacy survives a name clash; the new collection keeps its folder name when the display name is taken). Nothing fails silently any more: the result (`collectionsMatchedByName`, `matchedByName`, `collectionsNameKept`, `unresolvedCollections`, `collectionsCreated`) and the preview report collections matched by name and chains that could be neither matched nor created (their items still import, uncategorized), the Backup page shows an info line / toast and a warning, and the preview no longer counts a case variant as a new collection. The bundle format is unchanged. The untracked-file scan/import still matches by folder only (see `docs/TODO.md`).
- **Two sibling collections can no longer share a folder name** — only `name` was unique per parent, so editing a collection's folder name to its sibling's was accepted and scans, imports and restores then attributed that folder to whichever of the two came first. Create and edit now answer `409` ("another collection in this folder already uses that folder name") when a sibling already uses the folder name, compared without regard to case (`Concerts` and `concerts` are one directory on Windows/macOS). An edit that leaves the folder name unchanged is never checked, so a pair that already exists keeps working (and is not repaired). The folder-chain lookup used by restore and import now falls back to a case-variant match, so they reuse that collection instead of failing. No migration.
- **Redownload replaces the file where it already is** — a redownload used to write into the collection's current folder, so after a collection's folder name was renamed (which moves nothing on disk) a same-name redownload left the old video and `.nfo` behind in the old folder, listed as untracked by a scan. It now writes into the folder of the item's existing file (also fixing files in a filename-template subfolder), so file, thumbnail and NFO stay together. A ghost item is still filled into the current folder, and an item whose folder is gone falls back to it.
- **"Only this video" is refused on a pure playlist link** — for a `playlist?list=…` URL there is no single video for `--no-playlist` to fall back to, so yt-dlp downloaded every entry inside one job and only the last became a library item, leaving the rest as stray files in the media folder. The preview now reports `singleVideoAvailable` (from an extra `--no-playlist` metadata fetch, made only when the URL came back as a playlist), the New Download dialog disables the option with a tooltip and moves off it, and `POST /api/downloads/playlist` answers `400` for mode `current` on such a link. A `watch?v=X&list=Y` link still offers it. If the extra check itself fails, nothing is blocked.
- **Renaming a collection's folder name is documented, and the edit dialog says so** — nothing is moved on disk; existing items keep their files and stay in the collection, and only new downloads use the new folder. The dialog shows a short hint under "Folder name" once the value was changed. No behavior change.
- **A restore that turns Subscriptions on now runs the due checks right away** — switching Subscriptions on in Settings already checked the subscriptions that came due while it was off; a Settings import, an uploaded full backup or a restore from Backup history that flipped it from off to on only did so at the next hourly sweep. They now run the same catch-up in the background once the restore has fully finished (never after a failed restore, and not when the feature was already on or stays off).
- **Subscription tags may contain commas** — a subscription's tags were stored comma-joined, so a tag like `rock, live` came back as two tags. They are now stored as a JSON array; the reader still accepts the old comma-joined rows (and falls back to splitting on a malformed value), and a row switches to the new form the next time the subscription is saved. No migration; the API shape is unchanged.
- **`PATCH /api/collections/:id` is now a real merge** — only `name` and `rootPath` are required; any other field left out of the body keeps its stored value instead of being cleared (`isPrivate`, `browseAsShow` and `artistId` used to reset). An explicit `null` still clears `jellyfinLibraryId`, `seasonNumber`, `year`, `sequenceMin`, `sequenceMax` and `artistId`, and the sequence range is checked on the merged values (`sequenceMin` above `sequenceMax` is refused with `400`, which a partial body could otherwise cause). The collection dialog sends the full object and behaves as before. New `api.Optional[T]` type tells omitted / `null` / value apart.

## 2026-11-20
- **A "Sync: Time | Percent" toggle on the compare player's global seek bar** — Time (the default, unchanged) scrubs every cell to the same timestamp; Percent scrubs each cell to the same fraction of its own length (50 % = 30 s of a 60 s clip and 60 s of a 120 s one), with the bar showing the reference cell's fraction and the readout as a percentage. Remembered per browser (`packrat:compare-sync-mode`); switching mid-playback seeks and pauses nothing, and the arrow-key seeking is unchanged. Frontend only.
- **The compare player uses the new player skin, with a matching global bar and two keyboard scopes** — every cell gets the compact skin (title overlay, focus highlight) instead of native controls, and the bar below is rebuilt from the same pieces: Play/Pause-all that follows the cells' real state, a global seek bar (same time in every cell, shorter clips stop at their end), master volume, global speed, Preload / Wait for ready and page fullscreen. A focused cell takes its keys alone; with nothing focused the same keys act on all cells (arrows seek each cell from its own time). Page fullscreen now counts as fullscreen for the skin's blur-free bar and cursor hiding (`inFullscreen`, plus a `shortcuts="focus"` option). Frontend only.
- **A custom player skin on the library item page and the Browse mini player** — replaces the browser's native bar with a floating glass control bar (seek bar with time bubble and buffered track, volume, time, speed menu, fullscreen), keyboard shortcuts with on-screen indicators, a buffering spinner and a clear "can't be played in the browser" message; audio items get cover art with the same bar below. Resume position, Continue Watching, autoplay and the privacy lock are untouched, and the compare player and Trim dialog keep native controls. The bar also wakes on any pointer move in fullscreen and along the bottom fifth of the video, has no blur in fullscreen (it flickered on some videos), and `?playerDebug=1|log` / `?playerFx=…` URL parameters offer diagnostic tools. Frontend only.
- **Every thumbnail written as a sidecar is now a real JPEG** — `thumbwrite.Replace` converts PNG/WebP-style input to a full-resolution JPEG (near-lossless, transparency flattened onto black) before writing the `.jpg` sidecar, so an uploaded PNG or a gallery image no longer ends up as a PNG under a `.jpg` name (a JPEG is written untouched; image items are never converted; a failed conversion keeps the original bytes; what is accepted or refused is unchanged). The enhancement-only conversion moved into `Replace`. Earlier PNG-under-`.jpg` sidecars keep their content until the thumbnail is replaced again (no migration).
- **AI enhancement never touches an image item** — an image item's thumbnail is the image file itself, and with AI enhancement on, a small image item could be picked up by the sweep, "Enhance Now", enhance-on-download or Sharpen and upscaled in place, replacing the user's image file (with a backup for Revert). Image items (including legacy rows with no media type whose file extension says image) are now excluded everywhere: never scanned or counted as eligible, a single enhance/sharpen request answers `400`, bulk requests skip them and report `skipped`, `enhanceOne` refuses them (and any sidecar equal to the media file) before backing up or writing, and the Sharpen entries are hidden for them. Revert, Keep Enhanced and Compare keep working for any item the old behavior already affected.
- **AI-enhanced thumbnails are stored as real JPEGs** — the upscaler's PNG used to be saved under the `.jpg` sidecar name (several MB at 4x); it is now converted to a full-resolution JPEG first, so the file matches its name and is much smaller on disk (about a third of the PNG for photo-like images). If the conversion fails, the original image is stored as before. Thumbnails enhanced earlier keep their old content until enhanced again (no migration).
- **Playback-position heartbeats no longer rewrite the search index** — the full-text index trigger on `library` fired on every update of an item, so the video player's position heartbeat (and any thumbnail, size or status write) deleted and re-inserted the item's search row. It now fires only when title, file name, uploader, description, folder or original URL is written (migration 000056, applied atomically at startup; nothing to do, and the automatic pre-migration copy covers it). Search results are unchanged.
- **Find Stray Files ignores letter case when matching a file to its record** — on a case-insensitive mount (a Windows or macOS host behind a bind mount) a file whose name differed from its database path only in case was reported as stray (and Delete would have removed it). A file now counts as referenced when any database path equals it case-insensitively, in the Images and Media scans alike; Delete re-runs the same scan, so it can't remove one either. Trade-off: on a case-sensitive filesystem a file that differs from a referenced one only in case is not reported.
- **Windows reserved file names are made safe** — a new or changed file, folder, collection or template segment named `CON`, `PRN`, `AUX`, `NUL`, `COM1`-`COM9` or `LPT1`-`LPT9` (any case, with or without an extension) gets a `_` appended to its name (`CON` → `CON_`, `con.mp4` → `con_.mp4`) on every platform, so a library on a Windows bind mount works whatever the host. Existing names are never renamed: a redownload keeps the item's file name, re-sending a collection root path, folder or file name unchanged is not a rename, and a backup restore keeps matching stored collections and folders.
- **A `%` in a file name or folder is no longer expanded by yt-dlp** — the `-o` output template is now built by one helper (`downloader.OutputTemplate`) that doubles `%` in the destination folder and the file name (a title like `%(title)s`, `100%` or `50%%`), leaving only the real `%(ext)s` (and the empty-name `%(title)s` default) as placeholders. Used for downloads and for the thumbnail fetches. Image downloads never touched yt-dlp.
- **A Jellyfin item id is escaped in the refresh URL** — an id containing `/`, `?`, `#`, a space or `%` is now sent as one path segment (and the fixed query parameters are built with `url.Values`) instead of changing the request path. Ordinary ids are unchanged.
- **WebSocket connections cap inbound messages and no longer hang at shutdown** — a client sending a message over 4 KiB (the UI never sends any) is now disconnected instead of having it buffered, and when the hub stops each connection's reader returns instead of blocking on the unregister channel.
- **Logout now needs the CSRF token for a cookie session** — `POST /api/auth/logout` is a public route, so it skipped the double-submit check and a cross-site request could sign the user out. A request signed in through the session cookie now gets `403` (session kept) unless `X-CSRF-Token` matches the CSRF cookie; bearer/desktop requests are exempt, and a request with no valid session (a stale cookie) still succeeds with `204` and clears both cookies. The web UI already sent the header on logout.
- **Settings are validated by one shared set of rules** — `PATCH /api/settings` now also refuses (`400`, nothing saved) a value above a limit for the numbers where a huge value does real harm: `maxConcurrentTranscodes` (16), `thumbnailFrameCount` (100), `thumbnailEnhancementFactor` (16), `thumbnailEnhancementTargetDim` (16384), `ytdlpRetries` (100), `downloadTimeoutMinutes` (10 years, a larger one overflowed the timeout and cancelled every download), the three retention-day settings (100 years) and `autoBackupIntervalHours` (10 years), all far above anything the Settings UI offers. The unknown-value check for the eight fixed-list settings (quality, download type, library view and mode, image format, blur strength, Jellyfin refresh mode, enhancement target mode) now comes from the same rules and answers with the allowed values; `libraryMode` also accepts the legacy `view` the getter already honoured. The rules live in `models/settings_rules.go`, and the settings import and full restore now apply them as well without ever failing: a number over its limit (or the thumbnail frame range outside 0-100) is clamped, an unknown fixed-list value or an inverted low/high pair is not applied (the stored value stays), unknown Dashboard widgets are dropped. Retired keys, the response, the toast and the all-or-nothing write are unchanged; the restored worker/transcode limits applied to the running server are the clamped ones. Every adjustment goes to the console, and one `restore` System log warning ("Settings restore adjusted N values", the first 20 as key/action/from/to, never text from the file) records them.
- **Library backups and imports clean collection paths from an uploaded file** — a bundle with `..`, `a/b` or an empty segment in a collection path could create collections a normal create would refuse (downloads stayed contained by `pathsafe`, but the collection and its `rootPath` were created verbatim). Import and its preview now clean every segment with `fsutil.SanitizeFilename` (the cleaning collection create applies to `rootPath`), drop segments that end up empty, and apply the identical cleaning to collection entries, to items' `collectionPath` references and (as for a download) to `folder`, so everything still lines up; an item whose path cleans to nothing is uncategorized. A segment that is already a single safe folder name is left alone, so existing collections match as before. A restore never fails over this.
- **A trim preview can only be accepted or discarded by the item it was made for** — Accept took any valid `.trim-preview-*` file in the trim scratch folder, so a preview of one item could replace another item's media. Preview files are now named `<base>.trim-preview-<itemId>-<uid>.<ext>`, and Accept and Discard answer `400` for a preview whose id is not the item in the URL (no server-side state needed). Previews made before the upgrade (no id in the name) are refused the same way; they are scratch files, and the Stray files scan still lists and deletes them.
- **Thumbnail Gallery copies are labeled with the image's real format** — "Save in Thumbnail Gallery" named the copy of the current thumbnail `.jpg` whatever it was, so a PNG sidecar was saved as `x.jpg`. The extension is now taken from the bytes (`.jpg`/`.png`/`.webp`), for the current-thumbnail copy and for supplied `imageBase64` data alike.
- **Accepting a trim no longer stores a duration of 0 when ffprobe fails** — if ffprobe could not read the trimmed file, the item's duration was saved as `0` (shown as 0:00 and treated as "finished" by the resume logic). It is now saved as `NULL`, which the UI shows as unknown, like any other item with no probed duration. (File size still falls back to `0` on a failed probe; unchanged.)
- **Two quick redownloads of one item no longer both queue** — the "is a download already active?" check and the enqueue were separate steps, so two simultaneous `redownload` / `redownload/from-url` requests (or a bulk redownload overlapping one, or two history retries of the same ghost) could each pass the check and queue a download. They now run under a per-item guard (`itemEnqueueGuard`), so exactly one is queued and the others get the usual `409` (or count as skipped in the bulk path).
- **A failed tag assignment no longer leaves a ghost item behind** — `POST /api/library/ghost` created the row first and attached its tags afterwards, so a tagging failure answered `500` but kept the ghost, and a retry made a second one. The row and its tag links are now written in one transaction (`LibraryRepo.CreateWithTags`; the tags themselves are resolved first, outside it, to respect the repo-mutex lock order), so a failure leaves nothing.
- **Go minimum raised to 1.26.11 and `quic-go` bumped to v0.59.1 to clear the `govulncheck` findings** — the `go` directive in `backend/go.mod` (no `toolchain` line) is now 1.26.11, the release that carries the fixes for the 18 standard-library vulnerabilities (`net/http`, `crypto/tls`, `crypto/x509`, `net/textproto`, `net/url`, `encoding/asn1`) that CI's Go 1.26.4 was reported for; CI follows the directive. `github.com/quic-go/quic-go` (an indirect dependency, required by Gin) moves from v0.59.0 to v0.59.1, which fixes the remaining one. The desktop e2e image's `GO_VERSION` follows. **Docker builds with a cached older `golang` image need a fresh one** (`docker compose build --pull` once), since `GOTOOLCHAIN=local` makes the build otherwise fail with "go.mod requires go >= 1.26.11". The `govulncheck` job is no longer report-only: it now fails CI when the scan finds vulnerabilities that affect the code (a scan that can't complete, e.g. the vulnerability database being unreachable, only warns).
- **CI hardening: job and step timeouts, an `apt` retry, a report-only `govulncheck` job and a de-flaked queue test** — the `desktop` and `e2e` jobs have hung for hours on "Install Linux dependencies" (an `apt` stall). Linux dependencies now install through `.github/scripts/apt-install.sh`: up to 3 attempts, each hard-limited to 150 s with `Acquire::Retries=3`, failing the step if all fail. That step has `timeout-minutes: 10` (healthy runs take 25-55 s), and the `desktop` (ci.yml), `desktop / build` (desktop.yml, so release installer builds too) and `e2e` jobs have `timeout-minutes: 30` (healthy runs: 1-6 min). A new `govulncheck` job in ci.yml runs `govulncheck ./...` from `backend/`; it is report-only (never fails the PR check), so findings are written to the job summary and an annotation. `TestEnqueueWithBusyWorkerStaysFIFO` and `TestEnqueueDoesNotBlockWithoutWorkers` no longer assert a wall-clock bound on the enqueues (it failed once on a loaded runner); they still fail if `Enqueue` blocks, and still check the rows, the Queued count and the FIFO order. The first `govulncheck` run on this PR's CI reported 19 vulnerabilities affecting the code (18 in the Go standard library on Go 1.26.4, 1 in `github.com/quic-go/quic-go` v0.59.0); they are tracked in `docs/TODO.md`.
- **"Pick exact frame" loads far faster and no longer silently drops the end of the window** — the frame grid drew 110x70 tiles but the server sent every frame at full video resolution (a 15 s, 1080p, 60 fps window was ~50 MB of JSON for just the first 300 frames). Frames are now downscaled in ffmpeg to fit 240x150 at a lower JPEG quality: the same 900-frame window is ~4 MB (24 fps: ~1.6 MB) and loads in a few seconds. The cap is raised from 300 to 1000 frames, and when a window still holds more, the response carries `truncated`/`totalFrames` and the dialog shows "Showing the first N of M frames". The frame matcher keeps its full-resolution frames.

## 2026-11-19
- **A "Use the fetched title" button in the Title field of New Download and Bulk Download rows** — the Advanced Title field only showed the fetched title as a placeholder, so editing it meant retyping or copying it from elsewhere. Once the preview has a title, a small button at the field's right edge copies it in as editable text and focuses the field with the cursor at the end; it hides while the field already equals the title. The field is still never pre-filled, so an empty Title remains "no override".

## 2026-11-14
- **The arm64 release image is built on a native arm64 runner** — the release workflow used to build it under QEMU emulation, which made releases very slow; it now runs on GitHub's `ubuntu-24.04-arm` runner (free for public repos) alongside the amd64 leg, so releases finish much faster. The image itself is unchanged (same Dockerfile).
- **Library backups now carry each artist's private flag and birthday** — a restore used to create every artist as public with no birthday, silently un-blurring the items of a private artist. The bundle's `artists` list is now objects (`name`, `isPrivate`, `birthday`; the last two omitted when empty) instead of bare names. Restore rules for artists that already exist: the private flag only upgrades (a backup's `false` never makes a private artist public) and a birthday only fills a blank (never overwrites); artists the restore creates get both as backed up, and an invalid birthday is skipped and logged rather than failing the restore. Artist images stay out of backups on purpose (backups carry references, not files). **A backup made after this change will not import on an older server**; old backups (bare-string artists) still import fine.
- **The browser console is clean in dev** — every page logged three things: a React error about a `<script>` tag (next-themes' no-flash script; React never runs a script it renders on the client, so it was inert here and is now typed as a data block via `scriptProps`; no `next-themes` release fixes it, and an inline script in `index.html` is blocked by the desktop CSP), a React Router `HydrateFallback` warning (the top-level routes now declare an empty `hydrateFallbackElement`, same as what rendered before), and a WebSocket "closed before the connection is established" warning (the downloads socket is now closed once it opens when the hook unmounts while it is still connecting, and a socket we closed no longer reconnects, refetches or dispatches).
- **The desktop app can be updated from the login screen** — an update that left the app and server unable to sign in used to need a manual reinstall, since updating lived in Settings → Desktop. A quiet "Desktop vX · Check for updates" line under the login card (also on first-run setup, Connect and "Can't reach the server"; not on the two-factor step) opens a dialog with the same update panel as Settings, now one shared component. It needs no server; **Match <server> (vX)** appears on the login screen only when the selected server's release version is readable. While an update is installing the dialog can't be closed, so the progress can't vanish while the install and restart carry on.

## 2026-11-11
- **You will be signed out once after this upgrade, and session tokens are now stored hashed** — the `sessions` table kept each token in plaintext, so a leaked database or backup copy held working logins. It now stores `hex(SHA-256(token))`; the repository does the hashing on create, lookup, touch and every delete, and the raw token exists only in the client's cookie / bearer header / `?token=` and in request memory. SQLite cannot hash existing rows, so migration 000055 deletes all sessions: every browser, the desktop app and any API client signs in again once (the automatic pre-migration database copy covers it). A stored hash or a plaintext row never authenticates. See `docs/architecture.md`, "Token hashing rule".
- **Sessions now expire 30 days after you last used them, not 30 days after login** — an active session no longer logs you out on day 30. When activity is recorded (at most once a minute) and less than 29 days remain, the same `UPDATE` extends `expires_at` to now + 30 days (at most once a day, never reviving an expired session); a cookie-authenticated response then re-sets the session and CSRF cookies with a fresh 30-day max-age (same attributes; the CSRF value is kept). Bearer and `?token=` clients (desktop app) are extended server-side only.
- **Expired sessions are now deleted** — they were rejected on lookup but their rows stayed in the `sessions` table forever. A background job removes them at server start and then every 24 hours (logged only when it removed any; a busy database just waits for the next run) and stops on shutdown.
- **The route lists in the docs now include `GET /api/version` and `/local-images/*`** — `architecture.md` left both out of the unprefixed-route and auth lists (`/api/version` is public, `/local-images/*` needs a session like `/media-files/*`), and `api.md` had no section for `/local-images`.
- **A big library's backup can now be imported** — every request body was capped at 50 MB, and a backup travels as base64 inside JSON; the backup import and preview routes (settings, library, full) now accept up to 128 MB (a measured 20,000-item full backup is 18.7 MiB, so that is ~137,000 items), and a body over it is a 413 "The backup file is too large (the limit is 128 MB)." instead of a generic 400. Every other route keeps the 50 MB cap; the limit stays below what decoding a larger file would cost in memory (the decode peaks at ~7x the body).
- **Deleting a collection that just got a child answers "has sub-collections" instead of a 500** — `CollectionsRepo.Delete` counts the children and then deletes; a child created between the two made the `parent_id` foreign key refuse the delete and the raw error came back as a server error. That failure now maps to the same `ErrHasChildren` / `409` as the count path.
- **"Max concurrent downloads" now has an upper limit of 16** — any integer was accepted and the manager started that many workers (a restored file carrying 10,000,000 would have started ten million goroutines). `PATCH /api/settings` answers 400 above 16, a settings import or full-backup restore clamps to 16 and logs it (a restore must not fail halfway), `SetWorkerCount` never grows the pool past 16 (also for a saved or `MAX_CONCURRENT_DOWNLOADS` value from before), and the Settings → General field shows the range and won't save above it.
- **A password over 72 bytes is refused with a clear message instead of a 500** — bcrypt cannot hash more than 72 bytes (multi-byte characters count as several), so first-run setup and change-password answered 500 with bcrypt's error text and `--reset-password` printed it. All three now say "Password must be at most 72 bytes." (400 / a clear error) and never truncate; the Setup and Change-password forms mention the limit. Logging in with an over-long password stays the normal 401.
- **A backup file with broken base64 now answers 400 instead of 500** — an uploaded envelope whose `data` or `salt` could not be decoded surfaced the decoder's error as a server error; every import and preview endpoint (settings, library, full) now says "The backup file is not valid." with a 400. A wrong password and a corrupted ciphertext keep their existing 400.

## 2026-11-09
- **Overlapping requests can no longer create duplicates or clobber each other** — found while auditing every read-then-write path for the connection pool: two bulk frame-match requests could queue the same item twice, two imports of one file (double click, Import Selected racing Import All) could create two library rows, deleting an item's last AI-enhancement history row while that item was being enhanced could delete the backup the new enhancement relies on, "Scan for missing files" could turn an item that had just been redownloaded into a ghost, selecting an artist image while it was deleted could leave a dangling selection, two backup prunes could both delete the same files, and a password change that failed between the two steps could leave other sessions signed in. Each now uses a single statement, a transaction or a lock.
- **Reads no longer wait behind writes** — the database was opened with a single connection, so every page load, list and poll queued behind any write in progress (clearing the download log, a restore, a big delete froze the whole app for the duration). It is now a pool of 8 connections in WAL mode: reads run alongside a write, writes still take turns. Measured with a 20,000-row delete, backup restores and settings saves running at the same time, the slowest `GET /api/settings` went from 1.3–1.9 s to 13–150 ms, with about ten times as many requests served in the same minute. Every transaction now takes the write lock when it begins (`_txlock=immediate`), so two read-then-write transactions queue instead of failing with "database is locked", and the busy timeout is 15 s. A write that still cannot get the lock in that time answers `503` with `Retry-After` and "The database is busy. Try again in a moment." instead of a `500` with SQLite's own text, and the writes that record a finished download (library row, completed status, history, frame-match result) keep retrying until their own bound instead of discarding the file. See `docs/architecture.md`, "Database connections".
- **A configured proxy no longer costs a new HTTP transport per request** — with a proxy set, every ghost thumbnail fetch, image download, preview and the sidebar's 30-second proxy-status poll built its own transport, so each left a parked keep-alive connection and goroutines behind until the far end dropped them, and the custom transport also lost Go's default dial and TLS timeouts. They now share one transport per proxy URL (a clone of the default one, so the default timeouts apply) and reuse its connection; changing the proxy setting closes the old one's idle connections. Fetches of untrusted thumbnail URLs without a proxy keep their separate address-checking transport unchanged.
- **The collections list no longer walks every number between a collection's lowest and highest sequence number** — a mistyped Sequence max of 1,000,000,000 cost about 15 seconds on every `GET /api/collections`, and `math.MaxInt` never finished and pinned a CPU per request. Missing numbers are now counted by arithmetic from the numbers actually present (cost follows the item count, not the range) and the count is clamped instead of overflowing. Season numbers, sequence numbers and a collection's Sequence min / max are now limited to 0–1,000,000: above that (or negative) answers `400` on create/edit of downloads, ghost items, collections, library edits (that item's own error in a bulk edit) and library imports. Values already stored beyond the limit still work and are not changed.
- **AI enhancement no longer opens every library thumbnail to find one item** — after each completed download (and in every sweep, "Enhance Now" count, eligible-items preview and bulk enhance) it listed the library and read each thumbnail file's header, about a million file opens for a 100-entry playlist on a 10,000-item library on NAS storage. The query now returns only items whose stored thumbnail dimensions are missing or under the minimum, and only those files are opened; the auto-on-download check loads just the new item and bulk enhance loads just the selected ones, all through one shared eligibility rule. Same rules, order and failure cooldown. Items stored without dimensions get them saved the first time they are read. A thumbnail replaced outside Packrat after its dimensions were stored is not re-read until Packrat writes it again.
- **Library list responses no longer check one `.nfo` file per item** — every `GET /api/library` (pagination is off by default, and it is refetched after each edit) did an `os.Stat` for each item's sidecar, 10–50 s on a 10,000-item network share. The list now checks only items with Generate NFO on, a few at a time; single-item responses still always check. In a list `nfoExists` is therefore only reliable for items with Generate NFO on (it is `false` unchecked for the rest), so the NFO › View Contents entry is greyed out only when the flag is on and the file is missing, and the dialog says "No NFO file for this item" instead of showing the server's error text when there is none.
- **The AI Enhancement history page no longer loads the whole library for every page** — each page, search keystroke and filter change read every library item (with joins) just to look up the at most 25 items its rows point at. It now fetches only those items (`LibraryRepo.GetByIDs`); the response, including blur flags and the enhanced thumbnail path, is unchanged.
- **The Logs page and the Downloads queue no longer read the whole downloads table** — `GET /api/logs` loaded every download with its output tails and kept the newest 200 in Go, and the queue list (polled every 10 s) loaded every row's tails and yt-dlp command although it never returned them; with the default keep-forever retention that was hundreds of MB per request after tens of thousands of downloads. Logs now asks SQL for the newest 200 (`ListRecent`) and the queue uses a query that skips the three large columns (`ListLight`, still unbounded). Responses are unchanged.
- **Every thumbnail action now replaces the thumbnail safely** — Set thumbnail, Quick Grab, Choose from Video, gallery apply, Frame Matching's "Use this frame" and Redownload from URL still wrote the sidecar in place (and Redownload had yt-dlp write straight onto it), cleared the AI-enhancement backup first, and deleted the old small/medium versions before the database stopped pointing at them, so a failure partway left a half-changed item, dangling derivatives or a lost Revert. They now share the temp-file → probe → tiers → one database statement → atomic rename → delete-old-versions path the AI enhancement uses (new package `internal/thumbwrite`, new `LibraryRepo.UpdateThumbnailAndTiers`); a failure changes nothing and the AI backup is only removed after the new thumbnail is in place. The swap runs under the item lock, so an item being renamed or moved answers `409` "This item is being updated" instead of racing the move. Set thumbnail answers `400` "the data is not a decodable image" for non-image data. Redownload fetches into a unique scratch folder under `.packrat-tmp` that is always removed, so nothing from yt-dlp lands next to the media file.
- **A failed AI enhancement (or Revert) no longer damages the thumbnail** — the upscaled image was written over the sidecar first and only then checked, tiered and saved, so a failed tier encode, probe or database update left the sidecar replaced (with auto-approve there was nothing to revert to), the old derivatives were deleted before the database stopped pointing at them, and a crash mid-write truncated the sidecar. It now writes to a `.packrat-thumb-*` temp file beside the sidecar, probes it, builds the tiers from it, updates the database, renames it over the sidecar and only then deletes the old derivatives; any failure leaves the sidecar, derivatives and database as they were and cleans up its own files. A backup made for a run that then fails is removed again, so a failed run offers no "Revert". Abandoned temp files are ignored by the import and stray-file scans and removed at startup after 5 minutes.
- **Updating yt-dlp can no longer leave the container without yt-dlp** — the update ran pip on the request's context with a 2-minute timeout and SIGKILLed it on cancel or timeout, so closing the tab (or a slow link) between pip's uninstall and install left no yt-dlp and every download failing until someone repaired it by hand; two clicks also ran two pip upgrades on the same virtualenv. Now only one update runs at a time (a second `POST /api/ytdlp/update` answers `409` "yt-dlp is already being updated"), pip runs detached from the request with its own 5-minute timeout (closing the tab doesn't stop it, and the result is still logged), a stop sends SIGINT first and kills only after a 20-second grace (Windows keeps the plain kill), and after a failed update that left yt-dlp unusable one `pip install --force-reinstall yt-dlp` runs and the error says whether yt-dlp was reinstalled or could not be repaired.
- **Deleting an artist image now checks that it belongs to that artist** — `DELETE /api/artists/1/images/99` deleted the row and file of image 99 even when it belonged to artist 2, then compared artist 1's selection against it and left artist 2's `selected_image_path` pointing at a file that no longer existed. It now answers `400` "image does not belong to this artist" (like `select`) before anything is deleted, and for an image of the right artist the row delete and the clearing of that artist's selection (only when it was this image) are one transaction, with the file removed after the commit. Unknown artist / image stay `404`; success stays `204`.
- **A multi-field edit that can't be applied no longer saves half of it** — the Edit dialog (`POST /api/library/bulk-update`) wrote the title first and then tried the rename, so a rename collision (or an empty name, or a file-less item) reported the error while the title was already saved and the artist, year, tags and metadata silently skipped. Everything that can fail without side effects is now checked before the first write (a media file exists, the name is valid, the media / thumbnail / `.nfo` target names are free, the tags resolve, the artist exists — an unknown `artistId` is now `400` "artist not found" instead of a late `500`); a rejected edit changes nothing. The rename then runs first and its new path is recorded at once (undone if recording fails), followed by the other fields in their usual order. The writes after the rename are still separate statements, not one transaction.
- **Rename and Move now take the `.nfo` sidecar with the file** — both moved only the media file and its thumbnail, so after a rename or move Jellyfin lost the item's metadata (`foo.nfo` stayed next to the old name, and was never cleaned up). The media file, thumbnail and `.nfo` now move together through the new `fsutil.RenameAll`: every destination is checked before anything is renamed (a taken name, including a taken `.nfo` name, is `409` and nothing moves), a file that doesn't exist (no sidecar, lost thumbnail) is skipped, and if a later rename fails the earlier ones are undone in reverse order, so the files are never split between the old and new place. The sidecar moves whenever it exists, even with Generate NFO off; an opted-in item's sidecar is then rewritten at the new path as before.
- **Redownloading an audio or image item no longer turns it into a video download once its download record is gone** — after "Clear download log" or the retention sweep the original downloads row no longer exists, and Redownload, bulk **Download file(s)** and Redownload from a different URL fell back to the app's default type (video): an `.mp3` item was replaced by a video file and an image item went through yt-dlp. Without that row the item's own media type now decides (inferred from the file extension for old rows), and an audio item keeps the audio format of its file (`.m4a`, `.flac`, `.aac`, `.wav`, `.mp3`) instead of defaulting to mp3. With the row present nothing changes. The extension helper moved from `backup` to `fsutil` so both use one implementation.

## 2026-11-08
- **Cancelling a queued download can no longer lose a race with a worker starting it** — if the cancel landed in the instant between a worker loading a queued download and marking it started, the start overwrote the cancel: the row showed "cancelled" and then downloaded anyway. A worker now registers its cancel handle first and starts the download only if the row is still `queued` (a single conditional update), and `POST /api/downloads/:id/cancel` cancels a not-yet-running download only while it is still queued or fetching metadata (otherwise `409`). Either way the download ends cancelled and never starts; redownloads and retries go through the same path.
- **Queuing downloads never blocks any more** — the queue held at most 100 waiting downloads, and the 101st `Enqueue` waited until a running download finished (hours, possibly), ignoring the request that asked for it: a bulk retry, "Queue download" on known subscription items or Bulk Download of 200 URLs created about 100 downloads and then hung until the request timed out, with no way to tell what was queued, and a call in flight at shutdown never returned. Waiting downloads now sit in an unbounded in-memory FIFO (`queue.jobQueue`) over the persisted rows, so every enqueue returns at once and downloads still start strictly in the order they were queued. The **Queued** count is now exactly that FIFO's length, and cancelling a still-queued download removes it from the line immediately. While the server is shutting down, queuing answers `503` ("server is shutting down") without creating a row — per item in the bulk endpoints — and a subscription check that meets it releases the entry and stops, so the upload is picked up after the restart. Queued downloads still do not survive a restart (they are marked interrupted, as before).
- **Breaking API change:** the single-item endpoints are replaced by bulk endpoints that take a list. Removed → replacement: `DELETE /api/downloads/:id` → `POST /api/downloads/bulk-delete`; `PATCH /api/library/:id` → `POST /api/library/bulk-update`; `DELETE /api/history/:id` → `POST /api/history/bulk-delete`; `POST /api/history/:id/retry` → `POST /api/history/bulk-retry`; `DELETE /api/subscriptions/:id` → `POST /api/subscriptions/bulk-delete`; `POST /api/subscriptions/:id/entries/:sourceId/{add,seen,unlink}` → `POST /api/subscriptions/:id/entries/bulk-{add,seen,unlink}`; `DELETE /api/backup/history/:id` → `POST /api/backup/history/bulk-delete`; `PATCH` / `DELETE /api/library/:id/thumbnail/gallery/:galleryId` → `POST .../thumbnail/gallery/bulk-favorite` / `bulk-delete`. At most 1000 ids per request. Deletes and gallery/entry updates are all-or-nothing (one transaction; a blocked id answers `409` with `blockedIds` and changes nothing; the backup and gallery files are removed after the commit); library edits, history retries and entry adds report a result per item (`results`, `succeeded`, `failed`) and one failing item no longer affects the others. Single-item actions in the UI now use the same endpoints with one id, so bulk dialogs send one request instead of one per file. Scripts against the old endpoints will break (see "Replaced single-item endpoints" in `docs/api.md`), and a desktop app and a server on different versions will not work for these actions until the app is brought to the server's version with **Match server version**.

## 2026-11-07
- **A system log that survives updates** — an update recreates the container and the record of the upgrade goes with its console output. Packrat now keeps a small database-backed log of curated server events (startup with the app, schema, yt-dlp and ffmpeg versions; migrations with duration and the pre-migration copy; crash recovery; shutdown; restores and imports; missing-file scans and other maintenance; yt-dlp updates; password / 2FA / session changes and login lockouts; failed scheduled backups; subscriptions that start or stop failing). The Logs page has a new **System** view (server-side filters by level, category, date range and message, sorting, paging, details dialog and **Delete**), and Settings → History has a **System log** card: **Record system events** (default on), **Keep the last** (500 / 1,000 / 5,000 / 10,000 / Unlimited) and **Clear all now**. It never records links, titles, file names or secrets, drops an identical event repeated within 60 s, and is not part of backups. New `GET /api/system-events`, `GET /api/system-events/facets` and `DELETE /api/system-events`; `db.MigrateWithSnapshot` now returns a `MigrationResult`.
- **Restoring settings now restores the yt-dlp cookies too** — a settings import or full restore filled the Cookies file setting but never wrote `ytdlp-cookies.txt`, so Settings showed the restored cookies while downloads that need a login used stale ones or none. The file is now written (or removed, when the restored value is empty) after an import or restore, and the server reconciles it with the saved setting at every start, which also repairs an install that restored cookies earlier.
- **A settings change or full restore can no longer fail after saving part of it** — saving Settings validated and wrote field by field, so a request rejected late (for example a resolution low/high pair that is inverted) had already saved its earlier fields and resized the download worker pool; a full restore replaced all settings (credentials included) before the library step and left them replaced if that step failed. Settings saves and imports now validate everything first and write in a single transaction, applying the worker/transcode limits only afterwards; a full restore applies the library first, then the settings, then queues the redownloads with the restored settings, and now also applies the restored worker and transcode limits to the running server.
- **"Skip duplicates" now also catches duplicates inside the same batch** — it only compared against the library, so the same URL pasted twice in Bulk Download, or a playlist listing a video twice, queued two downloads (two items or a filename collision). Later copies with the same URL or video id are now skipped, shown in the result as "N duplicate in this batch" and recorded in History; each skipped entry in the API response carries a `reason` (`in_library` | `duplicate_in_batch`) and the latter has no `libraryItemId`.
- **A subscription's check interval is now bounds-checked** — saving `0`, a negative number or a huge one made the subscription due on every hourly tick (or overflow the timer). Create and update now accept 1–8760 hours (create still defaults a missing value to 6) and answer `400` otherwise, the scheduler clamps whatever is already stored, and the Enabled switch no longer re-sends an out-of-range stored value.
- **An interrupted "Add subscription" can no longer flood the library with its back catalog** — the subscription was saved first and its existing uploads recorded one by one afterwards, so closing the tab partway left a subscription whose unrecorded uploads were all turned into placeholders or downloads (possibly thousands) on the next check. Creating now writes the subscription, all its known items and its first check time in one transaction that closing the tab cannot abort, and any failure leaves nothing behind. A subscription already stuck in that state (never checked) is baselined by its next check instead of being acted on, and a failed fetch (network error) does not mark it checked, so it stays queued for that baseline.
- **A subscription is checked by one caller at a time, and each new upload is acted on once** — "Check now" clicked twice (or in two tabs, or during the hourly sweep) used to read the same unseen set in both runs and create every ghost placeholder or download twice, and a playlist listing a video twice did the same. A check now holds a per-subscription lock ("Check now" answers `409` "This subscription is already being checked", the sweep skips it), and each entry is claimed in the database before anything is created, so the action happens exactly once. If Packrat crashes right between the claim and the action, that one upload is marked seen but not added (it shows in Known items) instead of being duplicated. If "Check now" is cancelled (tab closed) mid-check, the entry being processed is released and the check stops, so the next check handles it and the rest instead of losing them.
- **Packrat now copies the database before applying new migrations** — when an update has pending migrations, the server first writes a consistent snapshot (SQLite `VACUUM INTO`, so rows still in the WAL are included) to `<BACKUPS_ROOT>/pre-migration/packrat-pre-migration-v<from>-to-v<to>.db` (owner-only), then migrates; the newest 5 copies are kept. A fresh install or an update with nothing pending makes none. If the copy cannot be made (disk space, permissions) the server stops with a plain error before touching the database, so the previous image still runs; `SKIP_PRE_MIGRATION_BACKUP=true` skips the copy. The copies are separate from the Backup tab (not listed, not counted in its retention); the README's new "Rolling back an update" explains how to use one. The admin commands (`--reset-password`, `--disable-2fa`) do the same before migrating.
- **Table-rebuild migrations are now atomic, and a dirty database gets a useful message** — a future migration whose first line is `-- packrat:rebuild` runs in one transaction with foreign keys off around it, checks `foreign_key_check`, and on any failure rolls back completely and clears the dirty flag, so a retry after a full disk or a killed process just works (it used to leave a half-rebuilt schema and "Dirty database version N" that needed manual SQL). A database that is dirty at any other migration now stops startup with a plain explanation (which version, restore from a backup in `data/db` / `data/backups`) instead of a bare error. Existing migrations (000004, 000005, 000044) are unchanged; developer-facing, see `database/migrations/README.md`.
- **The Dashboard no longer flashes cards you hid, or fetches their data** — every card mounted before the settings had loaded, so hidden ones showed as skeletons (or briefly with data) and then vanished, and their requests (Library Growth, Items by Resolution, `/api/stats`) were thrown away. The page now waits for the settings with placeholders in the same layout (cog disabled), then mounts only the visible cards. Settings already cached from another page: no wait at all. If the settings request fails, all cards show as before.
- **The desktop app's sidebar "Desktop" version line opens Settings → Desktop** — it was plain text; it is now a link (same hover as the yt-dlp row). Web UI unchanged.
- **The sidebar's yt-dlp version line opens Settings → yt-dlp** — it used to land on the General tab; it now goes straight to the yt-dlp tab, where the update button is.
- **"Scan for Missing Files" can no longer turn the whole library into ghosts** — any `stat` error (permissions, an I/O error, a stale NFS/SMB handle) used to count as a missing file and irreversibly blank its path, so one click with the media drive offline ghosted every item. Now only a file that definitely does not exist is converted; files that could not be checked are left alone and reported ("N could not be checked"). The scan also refuses (`409`, nothing changed) when the media folder is missing, unreadable or empty, and stops to ask when it would convert 10 or more items that are at least half of those scanned: Settings → Library shows "This would convert M of N items to ghosts. Is the media folder mounted?" with a destructive **Convert** button that re-runs it with `{"confirm": true}`. `POST /api/library/scan-missing` takes that optional body and returns a new `unreadable` count; an empty body works as before.
- **Frame-match items no longer stay "running" forever after a restart** — a stop or crash in the middle of a match left its Frame Matching row `running` for good (the queue skips it and the item could not be queued again until the row was deleted by hand). On startup such rows now become errors reading "Interrupted by a restart. Queue it again.", and a shutdown during a match records the same message. They are not re-queued automatically, so a file that crashes the server cannot crash-loop it: discard the row and queue the item again.
- **Stopping or updating the container no longer cuts running work off mid-write** — on SIGTERM the server used to exit as soon as the HTTP server stopped (at most 10 s), while downloads, the frame-match queue, the hourly sweeps, the image backfill and "Enhance now" jobs were still writing, and the final "completed/failed" writes failed on the already-cancelled context. It now drains HTTP (10 s), cancels all background work, waits up to 15 s for it (and for running metadata embeds), and only then closes the database; the log says whether it finished cleanly or how many jobs it gave up on. Final status writes use a detached context so they land during shutdown. A download interrupted by the shutdown is left for startup recovery (marked interrupted, partial files kept) instead of being logged as cancelled by you. `docker/docker-compose.yml` and `docker-compose.dev.yml` set `stop_grace_period: 30s` (Docker's default 10 s would kill the container during the wait) — if you copied the compose file, add it to yours.
- **A hostile page can no longer make Packrat fetch internal addresses via its thumbnail** — the thumbnail URL yt-dlp reports for a page being downloaded (used for the ghost item's thumbnail) was fetched server-side with no address check, so a page naming `http://169.254.169.254/…`, `http://127.0.0.1:<port>/…` or a LAN admin UI made Packrat send that request (following redirects). Such fetches now refuse loopback, link-local, private, CGNAT, multicast and other non-public addresses at connect time (so DNS rebinding and redirects are covered), cap redirects at 10 and allow only http/https; a refused thumbnail is skipped and the download carries on. Image fetches also have a size cap now: 25 MB for thumbnails and the New Download preview, 200 MB for image-type downloads (`422` "image larger than the N MB limit" on the preview). The New Download dialog's thumbnail preview applies the same block (`GET /api/downloads/preview-image` takes a new optional `kind=image|thumbnail`; invalid values are `400`), while URLs you type yourself (image downloads, the preview of a typed image URL) can still point at a LAN host.
- **Restoring a library backup can no longer freeze the app** — the restore held the database's only connection while waiting on a tag/artist/collection lock that a concurrent import, subscription check or ghost action held while waiting for that same connection, hanging every request until restart. The locks are now taken before the connection, so a restore waits briefly for in-flight writes instead.
- **Metadata saves can no longer corrupt a media file or undo a trim, move, redownload or delete** — the background re-tag of a file's own metadata (after editing title/artist/year/season/sequence) is now serialized per library item: saves of one item in quick succession merge into one follow-up run with the latest values, it writes to a uniquely named temp file instead of a fixed one, and it re-checks that the item still exists at the same path before replacing the file (it used to put the old content back, or recreate the file at its old location). Renaming the file, Move, accepting a Trim, deleting the file, and deleting an item with its files now answer `409` "This item is being updated. Try again in a moment." while a re-tag of that item runs (a bulk delete is refused as a whole if any selected item is busy); redownloads wait for it. Leftover `.packrat-embed-*` / `*.packrat-tmp.<ext>` temp files are ignored by the import scan and cleaned up at startup once older than 5 minutes.
- **Shell scripts and Dockerfiles stay LF on Windows clones** — a root `.gitattributes` pins `*.sh`, Dockerfiles, `docker/*.yml` and migrations to LF, so `core.autocrlf=true` no longer checks out a CRLF `entrypoint.sh` that crash-loops the container in a local Windows build. Release images (built on Linux CI) were never affected.
- **Cancelling a download cleans up its partial files** — a user cancel (or deleting a downloading ghost) now removes the `.part`, `.ytdl` and fragment files yt-dlp left for that run, found from the `[download] Destination:` lines it printed and limited to that file name in the download's folder. Failed, timed-out and shutdown-interrupted downloads keep them so a retry resumes. Backend only.
- **Unknown paths no longer answer with the web app** — an unknown or removed `/api/*` route now returns `404` `{"error": "not found"}` (it used to return the app's HTML with `200`, which a JSON client reported as a parse error), and a missing `/media-files/*`, `/local-images/*` or `/ws/*` path returns a plain `404`. Client-side routes and assets are unchanged.
- **Anonymize more of the error text in History and Logs** — with "Anonymize History Links" on, the error text is also scrubbed of identifiers derived from the URL and of the `[extractor] <id>:` prefix, not only the URL and stored video id. Backend only.

## 2026-11-06
- **Hardening** — credentials stay out of URLs and logs, tighter login/2FA throttling, enabling 2FA asks for your password, sessions close live connections when revoked, duplicate warnings respect privacy, and a cached version check.
- **Frame matching is more accurate on fast-moving video and examines whole search windows** — the coarse sweep now samples 4 frames per second (was 1) and shortlists the 10 best *distinct* regions (it used to refine 6 adjacent seconds of the same scene), and the fine pass decodes and hashes every frame of its 15 s window (it stopped after 300 frames, so only 10-12 s at 24-30 fps), streamed and downscaled so memory stays bounded; only the winning frame is extracted at full quality. Frames with an identical hash are now ordered by a luma comparison. The per-match time limit now scales with the video's length (5 minutes, or a quarter of the duration plus 2 minutes for long videos, up to 60 minutes) so a 2-hour film no longer hits a fixed 5-minute limit. Backend only; no API or UI change.
- **Frame matching no longer runs the server out of memory on long videos** — the 1fps coarse sweep now downscales frames to 256px wide inside ffmpeg and hashes each one as it streams off the pipe (it used to buffer every native-resolution frame, gigabytes for a 2-hour 1080p video, and an OOM kill took downloads down with it). Each frame-match queue item now has its own 5-minute limit, so a wedged ffmpeg fails that item instead of stalling the queue, and a single-item match no longer spends its time limit waiting for a running queue match. Finished single-item jobs are dropped from memory 30 minutes after they finish (polling one afterwards returns 404 like an unknown id). Backend only; no API or UI change.
- **Faster deletes and large libraries** — deleting downloads, library items, tags, artists or collections no longer scans every related table once per deleted row (migration 53 indexes all foreign-key child columns; the audit's 5,000-download delete took 2m17s and blocked every request meanwhile). Libraries over ~16k items no longer fail with "too many SQL variables" on the Library page, compare list, select-all bulk actions and backup export, and a big playlist enqueue now reports a dedup lookup failure instead of silently skipping dedup. The default Library sort (newest first) now uses its index. Backend only; no API or UI change.
- **A different video with the same file name no longer shares the first one's file** — yt-dlp skips a download whose output file already exists, so a second video with the same title (common in subscriptions) or a reused **Filename** became a library row pointing at the first video's file (never downloaded, and deleting either row deleted the shared file). The download now checks whether another item owns the file yt-dlp reported and, if so, downloads again as `Name [video id]` (or `Name (2)`, `(3)`, … for a chosen name; up to 5 tries, then it fails). A failed library write also no longer deletes a file the run didn't create (one yt-dlp skipped as already downloaded). Backend only; no API or UI change.
- **Hardening** — stricter URL handling for downloads, imports and subscriptions, owner-only permissions on backup files, no directory listings on the media routes, other sessions are signed out when the password changes, and a few smaller fixes. Backend only.
- **Thumbnail actions can no longer delete or overwrite an image item's file** — for a downloaded image the "thumbnail" is the image file itself, so Thumbnail → Delete removed the image and setting a thumbnail (Choose from Video aside, e.g. gallery Apply or Frame Matching accept) overwrote it or dropped a stray `<name>.jpg` next to it. For image items Delete and Redownload from URL are now hidden in the menu and answer `400` (as do Quick Grab and frame-match start; bulk frame matching skips them), while setting a thumbnail from the gallery / `POST .../thumbnail` / frame-match accept only regenerates the resized thumbnails and never touches the file or `thumbnail`. **Delete file…** on an image item now also clears its `thumbnail` pointer (the resized thumbnails stay unless "delete thumbnail" is ticked). No thumbnail write/delete may target the item's media file (`pathIsMedia`).
- **Downloads no longer overwrite other files or record phantom successes** — completing a ghost fill/redownload or converting an image onto an occupied name now saves as `Name (2).ext` instead of overwriting another item's file (`fsutil.UniquePath`); the leftover-thumbnail cleanup after a non-zero yt-dlp exit removes only known `base.webp/.avif/…` files (it used to glob and could delete sibling media, `.nfo`, subtitles); the library row is written before the download is marked completed (a failed write fails the download and removes its file instead of leaving a "completed" download with no item; a failed redownload update keeps the old file and row); and a run with no output file fails instead of creating an item with an empty path. Backend only; no API or UI change.
- **Failed backups no longer count toward retention** — a run of failing (scheduled) backups used to push every good backup past the retention window and delete it and its file. `backupRetentionCount` now applies to successful backups only (`0` still means unlimited), the newest 20 failed history rows are kept and older ones removed (always, new `backup.MaxFailedBackupRows`), and a failed run only prunes failed rows. Backend only; no API or UI change.
- **Thumbnail → Redownload from URL works on ghost items** — it used to fail with "item has no media file"; for a ghost it now fetches the image from the source URL and stores the small/medium thumbnails (no file is written next to the media) and clears any stale AI-enhancement backup. `502` if the fetch fails. Items with a file are unchanged. Backend only.

## 2026-11-04
- **A ghost's thumbnail shows download progress** — while a download runs, its Library item shows a thin progress bar along the bottom edge of the thumbnail (grid, Folders view and list; nothing while the download is only queued or fetching metadata, a full bar while it post-processes), and it disappears when the download ends. Frontend only; new `DownloadProgressBar` and `useDownloadProgress` (mounted only for items with `activeDownloadId`).
- **A downloading item is locked, and a retried ghost keeps its own text** — while an item has a queued or running download, its menu shows only Copy URL, Metadata → Compare and Delete (the other entries are now *hidden* instead of the redownload ones being disabled), every single-item route that changes it or its files answers `409`, and the bulk actions (assign tags, delete files, download file(s)/thumbnail(s), frame matching, and the multi-item set year / artist / NFO / bulk edit / renumber dialogs) skip such items and report it ("3 skipped, download in progress"; new `skippedDownloading` on the bulk responses, and `bulk-tags` now returns `200 {updated, skipped, skippedDownloading}` instead of `204`). A ghost a download only reuses (History retry, or one that existed before) now keeps its own title, uploader and description when the download finishes, so edits made on a kept ghost are no longer overwritten.
- **A download shows up in the Library as a ghost while it runs** — once a download has its metadata and destination checked, its library item appears right away as a ghost (title, thumbnail, collection, artist, tags… already on it) and the same row is filled in when the file lands (no second row, same id). Cancelling removes a ghost the download created (and its thumbnail files); a failure, timeout or restart keeps it, and **Retry** in History reuses it instead of creating a duplicate (retry now also carries the original title/artist/year/season/sequence/tags/name template/NFO overrides). "Download now" and the other redownload actions are blocked (`409`, disabled in the UI) while an item has an active download, and deleting an item cancels its download. New `activeDownloadId` on library items (for a later progress bar), `library_changed` WebSocket event, `downloads.ghost_library_item_id` (migration 52) and a shared `ghostthumb` package. Image downloads and redownloads are unchanged.
- **Ghost thumbnails are grayscale** — a ghost item's thumbnail now shows in grayscale in the Library grid, Folders view and list, and turns to full color on hover (ghosts without a thumbnail and non-ghost items are unchanged; a blurred private ghost keeps its usual blur behavior). Frontend only; new `muted` prop on `BlurredThumbnail`.

## 2026-11-03
- **Desktop sidebar shows the app's own version** — in the desktop app the footer's second line now reads "Desktop vX.Y.Z" (the installed app, same as Settings → Desktop) instead of repeating the server version, which the server switcher above already shows; it has no update dot or link. The web UI is unchanged. Frontend only; shared `useDesktopAppVersion`.

## 2026-11-01
- **Private artists behave like private tags** — with privacy on, every library item whose own artist is private is now blurred (Library, Compare list, AI Enhancement history, item page; the shared `ItemPrivacy` rule gains the artist, loaded via `ArtistsRepo.PrivateArtistIDs`), and a private artist's *name* is hashed on the Artists page (revealed by reveal-all only) and in the Library grid, list and item page until the item is revealed. Shared `useArtistNameMask`. **Existing items by an artist already marked Private become blurred**; the Downloads queue still ignores the artist.
- **Private tag names are hashed** — with privacy on, a private tag's name shows as `Hidden-xxxxxxxx` on the Tags page (revealed by the new reveal-all button there; search still matches the real name) and in the Library grid, list and item page until the item is revealed. Frontend only; shared `useTagNameMask`.
- **Lock icon on inherited-private collections** — with privacy on, a collection that only inherits privacy from a private ancestor now shows the lock too (muted, tooltip "Inherited from <ancestor>"), in the Collections tree and on the Library Folders view's folder tiles; an own Private flag keeps the primary-colored lock. New shared `PrivateLock`.
- **Top Artists honours private artists** — with privacy on, the dashboard's Top Artists chart leaves private artists out entirely (before the top-8 cut, so the next artists fill the bars), like Top Tags; if every candidate is private it shows "No data yet".
- **Settings → Servers: Name and Address take the spare width** — both columns grow with the card instead of the table ending in an empty column, so long addresses wrap less.
- **Top Artists / Top Tags fail closed** — while the settings are still loading (or failed to load) privacy counts as on, so private artists and tags are never listed for a moment before privacy is known; they appear only once privacy is explicitly off.
- **Folders view: no jump when loading finishes** — the breadcrumb row is shown while loading (Root, plus a skeleton for the folder names inside a folder), so the cards area starts at the same place before and after the data arrives.
- **Library grid and Folders: no footer flicker while loading** — with pagination on, the footer stays during a load (a "—" count and a disabled pager) instead of disappearing and reappearing, so the cards area keeps its height.
- **Library cards return to the top** — in the grid and the Folders view the cards area now scrolls back to the top on a new page, filter, search, sort or folder, as the list does (the footer is always in view now, so you could otherwise land mid-scroll). A refetch or a selection does not move it.
- **Library grid and Folders: only the cards scroll** — like the list, the grid and the Folders view now fill the window: the title, the toolbar row, the Folders breadcrumb and the pagination footer stay in view while the cards scroll (the toolbar is no longer a sticky overlay and the footer no longer scrolls away). New `LibraryScrollView` shell.
- **Table toolbars wrap right-aligned** — on a narrow window the filters, search and the Columns / Layout group of every table wrap onto their own line and stay on the right instead of dropping to the left.
- **Library list dialogs follow fresh data** — a dialog opened from a list row's right-click menu (thumbnail gallery or picker, NFO contents, Edit after a failed save) now shows the item as it is after a refetch instead of the snapshot from the click; if the item leaves the page the dialog keeps its last data.

## 2026-10-31
- **Library list: row actions in the right-click menu, count-only footer, fills the window** — the "⋮" column is gone: right-click a row for the same actions (submenus included; an unselected row is selected first, and with several rows selected no menu opens — use Bulk operations). With pagination off the footer shows only "N items" (no page buttons). The list now fills the window (only the table scrolls, the footer sits at the bottom, also when the toolbar wraps). `DataTable` gains submenus in `contextMenu`, a count-only footer (`hidePages`) and no empty menu; the item actions are defined once for the dropdown and the context menu.
- **One toolbar in the Library list** — the list's toolbar now holds everything in a single row: Add item, Bulk operations, Clear and the selected count on the left; Filters & Sort, the search and a joined Columns / Layout / display-settings group on the right (the old sticky Library toolbar stays in the grid and Folders views). The "Select files or collections to bulk edit" hint is gone everywhere, and a layout saved only for its sort keeps Year, Duration, Downloaded and Size hidden. `DataTable` gains `layoutActions` and `defaultHiddenWhenUnset`.
- **The Library list is the shared table** — the list view now has the table's selection (click selects one row, ctrl / cmd adds, shift selects a range, dragging selects, the header checkbox selects the page; checkboxes and ctrl / cmd accumulate across pages while the other gestures replace everything, including selected collections), its **Columns** menu and **Layout** button, and its footer (with pagination off it shows "N items"; the selected count matches the toolbar's). Hidden columns, column widths and the sort are saved with the `library` layout (the toolbar's Columns menu is gone and hidden columns no longer reset on reload), and column headers sort on the server (asc, desc, back to date downloaded). The title link, the thumbnail reveal, the tags popover and the "⋮" menu keep working with a selection and never select the row. `DataTable` gains `selectedCount` and `extraSortKeys`.
- **One request when a Library filter changes on a later page** — changing a filter, the search or the sort while on page 2 or later no longer sends a request for the old page first; the Library views go back to page 1 in the same render (`usePageState`).
- **The Library footer matches the tables'** — with pagination on, the grid, Folders view and list now end in the shared table footer ("N items" on the left, numbered pager on the right, clear of the reveal button) instead of a centered "Prev / Page X of Y / Next", and it also shows for a single page.
- **The Library sort is a working choice** — the sort picked in Filters & Sort (or by clicking a list header) now applies at once to the grid, folders, list and the item page's "More from this collection" strip, and survives opening an item, but it is no longer remembered across reloads: a reload starts from the sort saved in your `library` table layout (else date downloaded, newest first). The dialog has a new **Save as default** button to store it. The `librarySortKey`/`librarySortDir` settings are gone (migration 000051), and restoring an old backup no longer brings them back.
- **File Import uses the shared table** — the Import page now has sortable Name, Size, Duration and Resolution headers (files
  without a duration or resolution come last; resolution sorts by pixel count), the Table layout button (saves the sort and the
  widths), a search with a short delay and a clear button, fixed column widths with the full text in a tooltip, and a "0 files"
  footer for no matches. Already imported files stay visible but cannot be selected, and drags, shift ranges and Select all skip
  them. What you type in an Original URL box now survives paging, sorting and searching. `DataTable` gains `isRowSelectable`, and a
  cut-off cell that holds a button or input now shows its tooltip (without the control's text) while you point at its text; the
  History thumbnail column is no longer resizable.
- **Resizable table columns, saved with the layout** — drag the right edge of a column header to change its width, on every
  table that can save a layout (Artists, Subscriptions, History, Logs, and now Tags, AI Enhancement, Frame Matching and the
  Backup history); selection, flexible, icon and switch columns keep their width. The width changes live and joins the table
  layout when you let go: the dirty dot shows it, Save / Restore / Clear cover it, and Clear returns to the default widths. A
  header whose label is cut off now shows the full text in a tooltip, like the cells. `ColumnDef` gains `resizable`; the
  saved `widths` hold only overrides of the default widths. Those four pages get the Table layout button.
- **Fixed table column widths, with full text on hover** — every `DataTable` now gives each column a width (by default from its
  type, or explicit) instead of letting the browser share the space: columns keep their size, the table still spans the full width
  through an invisible filler column (a narrower window scrolls sideways), and text that does not fit is cut off with an ellipsis
  and shows in full in a tooltip on hover. `DataTable` gains `ColumnDef.wrap`, `tooltip` and `tooltipText`; the old auto layout and
  "last column takes the slack" rules are gone. Resizing columns follows.
- **Sortable table headers, saved with the layout** — Artists (Name, Birthday, Usage), Subscriptions (Title, Collection, Known
  items, Last checked), History (Title, Status, Date) and Logs (Title, Status, Date, Retries) sort when you click a header
  (ascending, descending, back to the default order; History and Logs default to newest first). Rows without a value sort last
  in both directions, text sorts case-insensitively with numbers in order, and the sort covers all pages. The sort is part of the
  table layout: it applies instantly, Save / Restore / Clear cover it, and the dirty dot shows it. History and Logs get the Table
  layout button. `DataTable` gains `ColumnDef.sortValue` and `defaultSort`.
- **Show/hide table columns, with saved layouts** — Artists (Birthday, Usage) and Subscriptions (Collection, Known items,
  Last checked, Auto-download) get a Columns menu and a Table layout popover (Save / Restore / Clear) after the search box.
  The layout is stored per account on the server (`GET/PUT/DELETE /api/auth/table-layouts`, not part of backups) and the
  schema already covers sorting and column widths for the next changes. `DataTable` gains `hideable` / `defaultVisible` /
  `label` column props and `tableId` / `layout` / `onLayoutChange`.
- **Table footers stay put while loading** — the footer of every paged table is now rendered (with a "—" and a disabled pager)
  while the rows load or fail, so dialogs no longer change height when the data arrives, and a table on page 3 is no longer
  snapped back to page 1 while it reloads.
- **Stray files dialog scrolls again** — the table inside the dialog was taller than its box, so rows beyond roughly the
  first dozen were clipped and could not be reached; the list now scrolls inside the dialog with a sticky header.

## 2026-10-30
- **Side panel sizing is configurable, opens at 500px, and reset forgets the width** — `CollapsiblePanel` takes
  `minWidth` / `maxRatio` / `defaultWidth` (280px / 50% / 500px). Double-click or Enter now clears the remembered width
  instead of saving the default. In the Artists panel the display picture is at most 300px (shrinking with the panel)
  and the other images wrap in an auto-fill grid, so wider panels show more columns.
- **Artists and Collections side panels are resizable** — drag the panel's left edge (or focus it and use the keyboard;
  double-click or Enter resets to the default). Limits are 280px and 50% of the content row; the width is remembered per page
  in the browser. Phones keep the fixed width.

## 2026-10-29
- **Artists can be marked Private** — new `isPrivate` flag (migration 000049; the artist dialog checkbox and a lock
  column appear with privacy on). A private artist's images in the Artists page's right-hand panel are blurred,
  revealed per artist by click or by the floating reveal-all button (which the Artists page now has; private artists
  also count towards showing it). Backups don't carry the flag yet.
- **AI Enhancement page hashes private item titles** — the history table and the "Enhancing: …" line show a hashed
  title for items of private collections or with private tags, revealed only by the floating reveal-all button (no
  click-to-reveal; the page now has the button). The history list API gained a per-entry `blurred` flag.

## 2026-10-28
- **Collections info panel: a revealed cover lasts only while that collection stays selected** — a cover revealed
  by click is blurred again when you select another collection, clear the selection or close the panel, instead of
  being remembered per collection until you leave the page. Reveal-all is unchanged.
- **Reveal-all button on the Collections page; child collections' covers now blur** — the info panel's cover
  follows the floating reveal-all button (click still reveals just that collection's cover) and now blurs for
  collections that inherit privacy from a private parent, not only ones flagged private themselves. The panel's
  Private row shows an "Inherited" label (tooltip: "Inherited from <nearest private ancestor>") for those.
- **Library item page no longer has the reveal-all button** — a private item always opens locked (click to reveal it and
  its strip, like Browse), and opening the page turns reveal-all off, so the Library is blurred again when you go back.
- **Reveal-all button on the Downloads page** — queue rows now follow the floating reveal-all button like the
  Library does; clicking a row's title or thumbnail still reveals just that row, and revealed rows now stay
  revealed across pages of the list until you leave the page.
- **Leaving a page re-blurs items revealed one by one** — since reveal-all moved into the shared provider,
  items (and the strip below them) revealed individually stayed unblurred after navigating away, e.g. back to
  the Library from an item page. They now reset when you move to a different page (not when clicking through
  items of the same page, so the strip stays revealed); the reveal-all button still persists.
- **Library item responses apply the privacy rule consistently** — the thumbnail, file import and ghost
  endpoints used to compute `blurred` on their own: the thumbnail and import responses ignored the privacy
  master switch (an item in a private collection answered `blurred: true` with privacy off; import also ignored
  tags), and ghost creation always answered `false`. Every endpoint that returns a library item now goes through
  one resolver (master switch AND private collection/ancestor OR private tag). No JSON or route changes; the UI
  already refetched after these calls, so nothing visible changes.

## 2026-10-27
- **Reveal-all is now one floating button** — the eye toggle moved out of the Library and Compare list
  toolbars into a floating button at the bottom-left (Library, library item and Compare list pages). It only
  appears when privacy is on and something is private, and stays on while navigating between those pages
  (still reset by a reload). The Compare list no longer shows a disabled one when privacy is off.
- **Theme and accent color are saved to your account** — Settings → Appearance now saves to the server per
  user account (`GET/PATCH /api/auth/preferences`, new `user_preferences` table) and applies instantly, with no
  Save button, so the look follows you across browsers and devices (on desktop each saved server has its own).
  localStorage stays as a pre-paint cache. Not part of backups. Existing browser-only choices are **not**
  migrated: on first login after this update everyone gets System / Default and that overwrites the device
  cache once — re-pick your theme and color after updating.
- **Settings tabs show an error when settings can't be loaded** — a tab whose settings request fails now shows
  a short message with a Retry button instead of a skeleton forever. Tab forms also no longer copy server data
  into state, so a background refresh can't overwrite what you're typing.
- **Images card moved to Settings → Downloads** — the image conversion format setting only affects image
  downloads, so it now sits in its own card in the Downloads tab (after New downloads) instead of Library.

## 2026-10-26
- **Switch servers from the tray (desktop)** — the tray menu gets a Servers submenu (current server checked, name
  in the tooltip); picking one shows the window and switches like the sidebar switcher. Also fixes the profile
  change notification firing before the active server was stored, and not firing when it was deactivated.

## 2026-10-25
- **Backup History toolbar and selection** — the per-row action icons are replaced by a toolbar (Run Backup Now,
  Preview, Download, Restore, Delete) and selectable rows with a right-click menu, like the other tables. Preview,
  Download and Restore act on one selected backup; Delete takes any selection (with a count confirmation and one
  summary toast).

## 2026-10-24
- **Settings → Desktop redesigned (desktop app)** — the tab now uses the same width and cards as the Account tab
  (Servers, Window and startup, Downloads, Updates), with each setting's explanation in an info popover
  next to its label. A single **Startup** select ("Don't start at login" / "Start at login" / "Start at login,
  hidden in the tray") replaces the "Launch at login" and "Start minimized to tray" switches.
- **Security: the CSRF cookie no longer carries the session token** — `packrat_csrf` (readable by script)
  used to hold the same value as the `HttpOnly` `packrat_session`, so any XSS could read a working 30-day
  credential from `document.cookie` and replay it as a bearer token. It is now its own random value.
  Existing browser sessions are healed in place on their next page load (no re-login); see `api.md` → Auth and CSRF.
- **Docs audit** — checked the docs against the code and filled the gaps: `GET /api/version` (public) and
  the ~30 Settings fields missing from `api.md`; the **filename template** feature (`{artist}/{title}`
  tokens, modifiers, subfolders, the collection default) which was implemented but undocumented and listed as
  a non-feature in `architecture.md`; the collection fields year, sequence range, filename template,
  "show as single item in Browse" and the ghost/sequence-gap counts; the Privacy master switch, Max
  Concurrent Transcodes and yt-dlp retries/cookies-file settings; a README configuration table (all
  environment variables, updated Go/Node versions) and `.env.example`; the packages missing from the
  backend layout in `architecture.md`. Removed the stale "Current state" section from `CLAUDE.md`.
- **Friendlier wrong-2FA-code message; Close to tray is a switch** — a wrong authenticator code no longer
  shows the raw "invalid code" (login step and the enable/disable/regenerate dialogs): it says to check the
  phone's clock, or that the recovery code isn't valid or was already used. Settings → Desktop → "Close to
  tray" is now a switch like the other options.
- **Removing a server signs out on it (desktop)** — Remove, and Edit → new address, now first send
  `POST /api/auth/logout` with that profile's own token to the OLD address (3 s limit, failure ignored)
  before dropping the local login, so the session no longer lingers in Settings → Account → Sessions.
- **Desktop Windows fixes** — (1) downloads no longer get a bogus " (N)" in the name: WebView2 numbers the
  proposed name against the system Downloads folder, and the shell now strips that suffix when the plain
  name exists there, so a backup saved to another folder keeps its own name; (2) Windows "Launch at login"
  writes the `Run` value quoted (`"<exe>" --minimized`, so a path with a space starts at login) and
  rewrites an unquoted value from an earlier version at startup; the switch now goes through the
  shell's own `autostart_*` commands.
- **Desktop end-to-end tests** — `desktop/e2e/` runs the real Tauri shell (debug build) against a real
  server under Xvfb via `tauri-driver` + WebKitWebDriver: launch, connect/sign-up/log in and out, several
  servers (switch/rename/remove), Settings → Desktop with every shell command invoked (catches missing
  capability permissions), Launch at login (autostart entry), and `--minimized` with no tray (window still
  shown). New `desktop-e2e.yml` workflow (PRs touching desktop/frontend/backend, non-required) uploads
  screenshots and logs on failure. `desktop/TESTING.md` lists what CI covers, a manual Windows checklist
  and the known gaps; platform-support notes added to the READMEs.
- **Flaky backup test** — `TestBuildApplyLibraryBundle_RoundTrip` assumed the exported item with a URL
  came first, but two items created in the same second have no guaranteed export order; the test now
  finds them by title.
- **Dependabot** — weekly (Monday) dependency PRs for Go, npm (frontend, desktop), Cargo, GitHub Actions
  and the Dockerfile, minor/patch grouped per ecosystem and majors separate; CI skips the Docker Hub
  login for them (no secrets). See README, "Dependabot".
- **Match server version refuses a mismatched manifest (desktop)** — the version the release manifest
  offers must now equal the requested server version exactly, for upgrades and downgrades alike;
  otherwise the install is refused with an error instead of installing another (still signed) release.
- **Panic logs redact credentials** — the server runs Gin in debug mode, where a recovered panic logs
  the request (raw `?token=` query, `Cookie` and CSRF header; only `Authorization` was masked). Recovery now
  goes through the same redaction as the access log. The client still gets an empty 500.
- **Save-as dialog for downloads (desktop)** — Settings → Desktop → Downloads: "Ask where to save each
  download" (off by default) opens the native Save dialog for every download (file name filled in,
  starting in the last folder used; cancelling discards the file), and "Save to" picks the folder
  downloads go to instead of the OS Downloads folder.
- **Multiple servers (desktop)** — the app can save several Packrat servers and switch between them
  from the sidebar footer (current server's name and version, with Add server… / Manage servers),
  staying signed in per server: each profile has its own keychain token (`session-token:<id>`).
  Settings → Desktop → Servers renames, re-addresses (re-checked first) and removes servers. An
  existing single server and login are migrated into the first profile.
- **Update progress text (desktop)** — the installing state in Settings → Desktop now shows
  "Downloading update…" with the percent, a progress bar and the restart notice on separate lines
  (indeterminate bar when the size is unknown) instead of one run-on sentence.

## 2026-10-23
- **Launch at login (desktop)** — Settings → Desktop gets a "Launch at login" switch (off by default;
  reflects the OS startup entry) and, while it is on, "Start minimized to tray". Autostart launches
  pass `--minimized`; a manual launch always shows the window, and so does one with no usable tray.
- **Active sessions** — Settings → Account lists every signed-in device (browser/OS or desktop app,
  IP, signed in, last active) and can sign out one device or all the others. New
  `GET /auth/sessions`, `DELETE /auth/sessions/:id`, `POST /auth/sessions/revoke-others`; sessions
  now record client, IP, User-Agent and a throttled last-seen time (migration 47) and are identified
  in the API by a separate non-secret id, never the token.
- **Separated-digit code input** — 6-digit authenticator codes (login, enabling, disabling and
  regenerating recovery codes) use one box per digit (shadcn `InputOTP`): paste, autofill, and the
  login step submits on the sixth digit.
- **Two-factor auth (TOTP)** — optional, off by default: Settings → Account → Two-factor
  authentication (QR code drawn in the browser, 10 one-time recovery codes shown once). Login becomes
  password → 6-digit code (or recovery code) only for accounts that enable it, in the web UI and the
  desktop app. Secrets are encrypted at rest (key file next to the DB, or `PACKRAT_SECRET_KEY`); codes
  can't be replayed.
- **Login errors visible** — the login page now renders the toaster, so wrong password/code and "too many attempts" messages show.
- **Login rate limiting** — failed passwords/codes are throttled per IP (10 / 15 min) and globally
  (cool-down that doubles up to 4 h); delays only, never a lockout. `429` + `Retry-After`. Reverses
  the old "no rate limiting" scope cut.
- **Client IP is no longer spoofable** — Gin now trusts no forwarded-IP headers by default;
  `TRUSTED_PROXIES` opts proxies in.
- **Admin commands** — `packrat --reset-password` (prompt or `--password-stdin`) and
  `packrat --disable-2fa`, run via `docker exec`; both sign out every session.
- **Failed-login notice** — after signing in, a dismissible "N failed login attempts since your last
  login" notice (web and desktop); attempts are kept 30 days.
- **Desktop: "Match server version"** — Settings → Desktop → Updates can install the app release equal
  to the server's version, upgrading or downgrading (with a confirmation), so the app and server agree.
  Manual only; the release URL is built solely from a strictly validated `X.Y.Z` version and downloads
  stay signature-verified.
- **Desktop: "app is newer than the server" notice** — the version notice now also fires when the app
  is a newer release than the server, pointing to Settings → Desktop (or a server update).

## 2026-10-22
- **Desktop: login token in the OS keychain** — the session token moves from the webview's plain
  `localStorage` to Windows Credential Manager / macOS Keychain / Linux Secret Service. Existing
  logins are migrated on first launch. Without a keychain (e.g. Linux with no Secret Service) it falls
  back to local storage and Settings → Desktop says so. Linux builds now need `libdbus-1-dev`.
- **Desktop: "server is newer" notice** — when the server runs a newer release than the desktop app,
  a dismissible notice points to Settings → Desktop to update the app (dismissal remembered per
  version pair; "dev" servers are ignored). Settings → Desktop → Updates now also shows the server
  version.
- **Desktop: download toasts** — downloads in the desktop app (e.g. backups) now show "Downloading…"
  then "Saved to <path>" with a **Show in folder** button, or an error toast. The OS notification is
  only sent when the window isn't focused, so there's no double signal. The browser is unchanged.
- **Desktop: in-app updates** — Settings → Desktop gets a **Check for updates** button (manual, nothing
  automatic). A newer release is downloaded, its signature verified against the key built into the
  app, then installed and the app restarts. Release builds now sign the update files with the Tauri
  updater key (new repo secrets `TAURI_SIGNING_PRIVATE_KEY` / `…_PASSWORD`) and attach a `latest.json`
  manifest to the GitHub Release. Linux needs the AppImage for this; the first updater-capable
  release has to be installed by hand.
- **Desktop: tray icon, close-to-tray, single instance, reconnect banner** — the desktop app now has
  a tray icon (Show/Quit) and a "Close to tray" preference (Settings → Desktop, on by default) that
  hides the window instead of quitting; launching it a second time focuses the running window; and
  when the server becomes unreachable mid-session a "Can't reach the server — retrying…" banner
  appears (with Retry now) and clears itself, refreshing the data, once the server is back.

## 2026-10-21
- **Desktop CI and release builds** — pull requests now check the Tauri shell (rustfmt, clippy,
  tests). Releases build the desktop installers for Linux, Windows and macOS (Apple silicon + Intel)
  and attach them to the GitHub Release alongside the Docker image; `desktop.yml` can also be run by
  hand for a dry run. Installers are unsigned.
- **Desktop app shell (Tauri)** — new `desktop/` project wrapping the shared frontend as a desktop
  client for a remote server (no bundled backend). Adds OS notifications via Tauri's notification
  plugin, http(s) links opening in the system browser, backup downloads saved to the OS Downloads
  folder (never overwriting) with a completion notification, and window size/position memory.
  Builds with `npm run build` in `desktop/`; unsigned, no auto-update yet.
- **Desktop client mode in the frontend** — the UI can now run against a remote server: a "Connect to
  a server" screen (address validated via `/api/health`), bearer-token login, server-prefixed API,
  image, video and WebSocket URLs (token as `?token=` where headers aren't possible), a "Change
  server" link on the login screen, a "Can't reach the server" screen with Retry, and automatic
  return to login when the server revokes the session. Only active inside the Tauri shell (or with
  `VITE_DESKTOP=true`); the web UI is unchanged.
- **Backend ready for a desktop client** — the API can now be used cross-origin by the upcoming
  desktop app without touching the web UI's cookie + CSRF flow. Logging in with `X-Client: desktop`
  returns the session token in the body (no cookies); `RequireAuth` accepts it as an `Authorization:
  Bearer` header, or as `?token=` on GET/HEAD for image/video/WebSocket URLs, and CSRF is only
  enforced for cookie-authenticated requests. New allowlist-only CORS (`CORS_ALLOWED_ORIGINS`, default
  the Tauri origins), and the access log redacts `?token=`.

## 2026-10-18
- **Optional features** — new Settings → Features tab with switches for Subscriptions, File Import,
  Compare list (incl. the side-by-side player) and Frame Matching, all on by default. Turning one off
  hides its sidebar entry and Library menu items, shows a "turned off" notice on its URL, rejects its
  API routes with `403`, and stops its background work (scheduled subscription checks, the Frame
  Matching queue worker) so it costs nothing while unused. Data is never touched; turning it back on
  restores everything, and subscriptions that came due meanwhile are checked straight away.
- **Sidebar reordered** — grouped as intake (Downloads, Subscriptions, File Import), browse (Library,
  Collections, Artists, Tags), tools (Compare list, AI Enhancement, Frame Matching) and admin
  (History, Logs, Backup, Settings).

## 2026-10-13
- **Stray files maintenance tool** — Settings → Library maintenance → "Find Stray Files" lists files
  on disk that no DB record references (unreferenced/owner-deleted images, orphaned `.nfo` and
  thumbnail sidecars, abandoned trim-preview and `.part` files) and deletes the ones you pick. Scan
  is report-only; delete re-validates every path server-side. Media files without a row are never
  flagged, and anything modified in the last 10 minutes is skipped. A thumbnail `.jpg` is only
  flagged next to an orphan `.nfo` of the same name (a lone `.jpg` is an unimported image), temp
  files are held back while any download is active, and yt-dlp `.part-Frag*`/`.ytdl` leftovers
  count as abandoned partial downloads.
- **Delete routes no longer leak files** — deleting a library item (single or bulk) now also removes
  its generated images (`images/library/<id>/` incl. the AI-enhancement backup,
  `thumbnail-gallery/<id>/`, `frame-match/<queueId>/`), and with "delete files" the `.nfo` sidecar;
  files are removed only after the DB delete/commit succeeds. "Delete file…" always removes the
  `.nfo` and, with the thumbnail option, the WebP tiers + AI original (and now clears the stored
  thumbnail dimensions). Deleting a thumbnail also drops the AI backup, re-fetching a thumbnail
  (ghost creation, bulk "Download thumbnails") removes the replaced tiers, and deleting a
  collection or artist removes its cover/gallery images.

## 2026-10-12
- **SD launcher starts at log on via the Startup folder, not Task Scheduler** — Stable Diffusion
  launched from the scheduled task failed with "Torch is not able to use GPU" while the same
  launcher started normally worked. `setup.ps1` now adds a Startup-folder shortcut (and removes the
  old task on re-run). A launch that never brings the API up within `startup_timeout` (default
  10 min, e.g. crashed and waiting on "Press any key") is now reported as failed, and Start kills
  and relaunches it instead of claiming it's already running.
- **Sidebar "Actions" menu + Stable Diffusion launcher** — admins can define fixed HTTP actions in
  `PACKRAT_ACTION_<N>_{LABEL,URL,METHOD,TOKEN,CONFIRM}` env vars; they appear under an Actions
  button in the sidebar (hidden when none are set), with the target's reply shown as a toast.
  Env-only by design, so the web UI can trigger but never redefine them, and URLs/tokens never
  reach the browser. New `tools/sd-launcher` (stdlib Python + `setup.ps1`) runs on the Stable
  Diffusion PC and starts/stops `webui-user.bat` on token-authenticated requests, so AI Enhancement
  no longer needs someone at that machine to launch SD.

## 2026-10-10
- **Item pages no longer download the whole library** — `/library/:id`, `/browse/:id` and the
  compare player fetched `GET /api/library` (every item, ~1.2 KB each) just to find one item, and
  re-fetched all of it on every download completion. They now fetch `GET /api/library/:id` plus
  the item's own collection for the sibling strip (nothing extra for an uncategorized item); the
  compare player fetches its <= 6 items individually. Item page open at ~5,000 items (dev
  container, production build): API bytes 3.41 MB -> 37 KB, time to content ~510 ms -> ~160 ms,
  and a download completion refetches ~14 KB instead of ~3.4 MB. An item inside a collection that
  itself holds most of the library sees no saving (the strip still needs those siblings).
  Clicking a sibling tile renders the next item at once from the already-fetched collection list
  (no loading skeleton) and revalidates it in the background.
- **Frontend code-split by route** — the SPA shipped as one 1.63 MB (446 KB gzip) JS file with
  recharts and every page loaded up front. Pages are now router-level `lazy` chunks, vendor code is
  grouped into `vendor-react` / `vendor` / `vendor-charts` / `app-shared` (45 JS files total), and
  hovering or focusing an in-app link preloads its chunk. Cold-load JS on the wire (gzip, dev
  container): `/library` 532 -> 470 KB, `/browse` -> 430 KB, `/` -> 424 KB. Content-ready on cold
  `/browse` and `/` is ~20-30% faster, `/library` unchanged; a click on an unprefetched page costs
  ~+70 ms at 40 ms RTT (~+12 ms on localhost), ~0 when hovered first. Server CPU for JS per cold
  load rises (1 request -> 7-18) from ~6 ms to ~25-45 ms.
  A tab left open across a deploy now recovers from a missing page chunk by reloading once (guarded by a
  30 s sessionStorage window) and otherwise shows an error page with a Reload button.
- **Image tiers generated in one ffmpeg pass** — `GenerateTiersFromPath` ran ffmpeg once per tier,
  decoding the same source 2-3 times on every download, thumbnail change, subscription check, AI
  enhance revert and backfill. All tiers now come from a single invocation (`split` filter, one scaled
  branch and output per tier); output files are byte-identical. A failed generation now also removes
  the tiers it had already written. Backfill of 100 test items: ~57 s -> ~39 s in the dev container.
- **Gzip-compressed HTTP responses** — the backend sent everything uncompressed (1.6 MB main JS,
  multi-MB `GET /api/library` on big libraries). A new `Compress()` middleware gzips SPA assets and
  JSON for clients that accept it (~67% smaller JS, ~81% smaller library JSON), skipping media,
  `/api/image`, `/ws`, `Range` requests, already-encoded and tiny responses. Hashed `/assets/*`
  now carry `Cache-Control: immutable` and `index.html` is `no-cache`.
- **Collection cover picker loads resized tiles** — the "Pick cover art" dialog showed every image
  in the collection's folder at full size (a 60-image test folder was 120 MB). Tiles now come from
  `GET /api/image` at 320/480/720 px (`srcset`/`sizes` matched to the dialog grid), with the original
  as fallback; a new shared `ResizedImage` component carries the fallback behaviour.

- **Browse hero preloads the next slide** — while a slide is showing, the following slide's resized
  image is fetched into the browser cache (hidden `<img>`, same `srcset`/`sizes`), so rotation
  and "Next" no longer wait on the network or a cold resize.
- **Thumbnail gallery grid loads lazily and as resized WebP** — tiles use `loading="lazy"` and are
  served from `GET /api/image` at 320/480/720 px (`srcset`/`sizes` matched to the grid columns)
  instead of full-frame files, with the original as fallback; the fullscreen viewer still loads the
  full-size image.
- **Live image resizing endpoint; Browse hero now loads resized WebP** — new authenticated
  `GET /api/image?root=media|images&path=…&w=…[&h=…]` resizes a stored image to a whitelisted width
  (and optional height cap) as WebP, cached under the new `CACHE_ROOT` (default `./data/cache`),
  with request coalescing, a 2-resize concurrency cap, ETag/`Last-Modified` revalidation and an
  hourly age-based sweep (7 days unused). The Browse hero banner uses it via `srcset`/`sizes`
  instead of always loading the full-size JPEG, falling back to the original on error.
- **Frame picker header shows the picked time range** — after "Choose from Video (custom)…", the
  "Choose a thumbnail" dialog lists the range as times next to the percentages (e.g.
  `21.5%–59.6% of the video (0:35–1:38)`).
- **Choose from Video (custom): finer range, shown as time too** — the pick-range slider moves in
  0.1% steps, its ends read as the video's timeline and the readout shows percent and times
  together. The per-call `low`/`high` on `/thumbnail/timestamps` now accept decimals to match.
- **Thumbnail gallery: "Frame time, then date saved" sort, now the default** — ascending frame time,
  ties and untimed images by date saved.
- **Dashboard: choose which cards are shown** — a settings cog in the Dashboard header opens a
  popover with a switch per card (Downloads, Library and the six charts); Save hides the unchecked
  ones. Stored globally as the `dashboardHiddenWidgets` setting, so new cards appear by default.
- **Thumbnail gallery: manage mode with bulk favorite & delete** — a "Manage" switch in the gallery
  dialog's toolbar turns the grid into a multi-select (click to select, shift-click for a range,
  Select all / Deselect all) with bulk Favorite, Unfavorite and Delete (count confirmation), instead
  of acting on tiles one at a time. Filter and sort moved from the dialog header into the same
  toolbar row.

## 2026-10-09

- **New: "Save all to gallery" in the frame picker** — "Choose from Video…" and "Choose from Video
  (custom)…" can now save every frame of the currently shown frame set to the thumbnail gallery in
  one go (with a count confirmation), instead of bookmarking tiles one by one. Saving to or
  removing from the gallery now also refreshes the library card's gallery image count immediately.
- **Fix: tag suggestion list couldn't be scrolled** — in dialogs, the tag input's suggestion
  dropdown ignored the mouse wheel, and grabbing its scrollbar blurred the input and closed the list.
  Both now work, so long tag lists are usable.
- **Thumbnail gallery: frame time, favorites, sort & filter** — gallery images saved from "Choose
  from Video…" or Frame Matching now store the video time (ms precision) they came from and show it
  on the tile/viewer. New heart toggle to favorite images, plus a filter (all / favorites / with
  frame time) and sort (date saved, frame time, favorites, with an ascending/descending toggle) in the gallery dialog.
  Migration `000045`; new `PATCH /library/:id/thumbnail/gallery/:galleryId`.
- **New: "Choose from Video (custom)…"** — Thumbnail submenu entry that first asks for a frame
  count (1–50) and pick range for just this run (prefilled from Settings, not remembered), then
  opens the usual frame picker. Backed by a new `GET /library/:id/thumbnail/timestamps` endpoint.
- **Progress bar for "Choose from Video"** — frames are now extracted one at a time, so the picker
  shows "n / total (%)" and each tile appears as soon as its frame is ready (also for "Get N new
  frames" and revisiting a frame set), instead of waiting on one long request.

## 2026-08-28

- **New: Desktop notifications** — Settings → Notifications → one toggle for browser/OS
  notifications covering a download completing/failing/being cancelled, a thumbnail finishing AI
  Enhancement, a Frame Match being found, a scheduled subscription check finding new items, or a
  scheduled backup failing. Only fires while you're away from the tab (backgrounded, minimized, or
  the window isn't focused) — the existing in-app toast already covers the case where you're
  looking at it, and still always shows for downloads regardless of this setting; the other four
  skip the toast and rely on the desktop notification alone (they either already show live status
  elsewhere, or a manual trigger of the same action already gets its own synchronous feedback). A
  private library item's title is never shown in the notification body — checked via a new
  `GET /api/library/:id` endpoint before the notification fires.
- **Fix: every per-entry "Known items" action (Add/Mark seen/Link/Unlink) silently failed for an
  entry whose source has no native video ID** — such entries key by their full URL instead, and
  that URL (percent-encoded by the frontend) was being routed incorrectly: the backend router
  matched against the already-decoded request path by default, so an encoded slash became a
  literal path separator and split what should have been one path segment into several — the
  request silently fell through to the app shell instead of reaching the API. Fixed by matching
  routes against the still-encoded path instead.
- **Settings remembers which tab you were on** — the active tab now lives in the URL (`?tab=…`), so
  a reload (or a shared/bookmarked link) lands back on the same tab instead of always resetting to
  General.
- **Rebranded favicon and in-app logo, and reworked the color theme app-wide.** The favicon and
  every in-app logo (sidebar, login, mobile nav, browse header) now use the app's actual icon
  instead of the old default; the in-app logo's gradient tracks whichever primary accent color is
  active. The default primary color changed from a neutral grey to match that logo's purple — the
  existing Blue/Red/Green/Violet accent overrides in Settings → Appearance are unchanged. Dashboard
  and other charts now use the current accent for their primary series instead of a fixed blue, and
  each accent has its own hand-picked, colorblind-validated palette for the remaining series.
  Separately, status indicators — the Completed/Success/Done tags on Downloads/History/Backup/Frame
  Matching, the sidebar's status dots, and the resolution/quality-tier sliders and values — now use
  fixed green/amber/red colors instead of the primary accent, so they read the same regardless of
  which accent is picked.
- **Dashboard: image count now shown** in the Library card and the media-type breakdown chart.
- **Logs page reworked to match the rest of the app** — row selection (checkbox column,
  click-and-drag, shift/ctrl-click) replaces the old per-row "View log" button; **View log** now
  lives in the toolbar and in a right-click context menu, enabled only when exactly one row with a
  captured log is selected. The status filter moved to the right of the toolbar, directly before
  the search bar.
- **Compare list toolbar reorganized**: Play selected → Clear list → reveal/hide private items, now
  a proper toolbar row under the header instead of buttons floated top-right. The buttons stay
  visible (disabled, not hidden) with an empty list, **Clear list** now asks for confirmation and
  has an icon, and only the file grid scrolls — the header and toolbar stay put.
- **File Import page rebuilt as a table**, matching History/Logs/Tags: paginated, searchable by
  filename, real multi-select (checkbox column, click-and-drag, shift/ctrl-click), and every button
  has an icon. **Import Selected**/**Import All** now confirm before running and show how many
  files will be added; the per-file Import button stays a single click, no prompt.
- **Normalized column alignment across every table in the app** — date, status/tag, switch, and
  icon columns are now centered, numeric columns (sizes, durations, dimensions, counts) are
  right-aligned, and everything else stays left-aligned, instead of every column defaulting left
  regardless of its content.

## 2026-08-23

- **New: manually link a subscription's "Known items" entry to a library item** — for when a video
  was actually downloaded through a different source/URL than the one a subscription tracks, so the
  automatic match could never find it on its own. "Known items" → select a row → "Link to library
  item…" opens a search-and-pick dialog over the whole library; "Unlink" clears the association.
  Linking also marks the entry seen. Multiple entries — even across different subscriptions — can
  link to the same library item, and re-adding an already-linked entry as a ghost/download no longer
  overwrites the existing link.
- **"Known items" dialog reworked into a real table** — checkbox row selection (click, shift-click
  for a range, ctrl/cmd-click to toggle, or click-and-drag across rows), pagination, and a sticky
  header so only the row content scrolls. Toolbar actions (Add as ghost, Queue download, Mark seen,
  Link/Unlink) now apply to the whole selection at once instead of one row at a time, and re-adding
  an entry already in the library asks for confirmation instead of silently duplicating it.
- **Fix: "Known items" sort order was non-deterministic** — every entry baselined when a subscription
  is first created shares the exact same `first_seen_at` timestamp, so sorting on that column alone
  left ties in an unstable order that could reshuffle between loads. Added `id DESC` as a tiebreak.
- **"Add to compare list" moved into the item detail page's "⋮" actions menu** (right under Trim),
  alongside the rest of the per-item actions, instead of its own separate button.
- **Compare list playback: merged the separate Play/Pause icon buttons into a single toggle.**
- **New: configurable pick range for "Choose from Video"** — Settings → Library → a slider under
  the frame-count setting controls which portion of the video (by percentage of duration) candidate
  frames are pulled from, for both "Choose from Video" and Quick Grab. Defaults to 5%-100% (skips a
  likely-blank intro, allows right up to the end), matching prior fixed behavior exactly. Also added
  a 24-frame option to the frame-count setting itself, alongside 2/4/6/8/12.
- **Fix: "Choose from Video" was unusable at higher frame counts (e.g. the new 24 option)** —
  every row used to shrink to squeeze the whole grid into the dialog at once, so a large frame count
  crammed every frame into a sliver too small to make out. The frame grid now scrolls independently
  once it has more rows than comfortably fit (header/toolbar/footer stay in place), and each frame
  keeps a real, viewable size.
- **Thumbnail actions hidden for audio items where they don't apply** — Quick Grab, Choose from
  Video, and both "Match from Thumbnail" actions need an actual video stream to pull frames from, so
  they're no longer offered on an audio file's item (its thumbnail is just album art). Redownload
  from URL, Sharpen, gallery save/view, and Delete are unaffected — those all still work on it.
- **Dev: CI now runs `gofmt -l` (fails the build on unformatted Go code) and `go test -race`**
  (previously no race detector); the dev Docker Compose stack now also joins
  `media-stack_default` so `packrat-dev` can resolve/reach `gluetun` by hostname the same way the
  release container does — needed for testing a proxy setting copied over from release Settings.

## 2026-08-22

- **New: "Image" download type** — the New Download dialog (and Bulk Download, batch, and playlist
  submissions) now accepts a third type alongside Video/Audio: a direct link to a single image
  file. No `yt-dlp` involved (its extractors are built for video-hosting pages, not a bare image
  URL) and deliberately no gallery/multi-image support — one URL, one file, same as any other
  download. The image doubles as its own thumbnail and is re-encoded per a new Settings → Library
  → "Image conversion format" setting (Original/JPEG/PNG/WebP, default JPEG, matching the existing
  video-thumbnail-normalizes-to-JPEG convention). Ghost items and subscriptions intentionally stay
  Video/Audio-only.
- **Image downloads and previews now honor the configured proxy** — the `ytdlp_proxy` setting
  (Settings → yt-dlp → Proxy) already routed `yt-dlp` itself; it now also routes the new Image
  download type's fetch, and — for every download type — the New Download dialog's live preview
  thumbnail, which used to be a raw client-side `<img>` request straight to the external URL with
  no way to respect a backend-configured proxy. A new sidebar status dot next to **Downloads**
  shows the proxy's live state at a glance (grey = not configured, green = reachable, red =
  configured but not reachable).
- **Fix: subscription-triggered audio downloads failing with "invalid audio format"** — downloads
  queued from a subscription (automatic checks, or the "Known items" dialog's "Queue download"
  action) never set an audio format, unlike every other download path, which defaults to `mp3` when
  one isn't specified. `yt-dlp` was getting handed `--audio-format ""` and rejecting it outright.
  Subscriptions now apply the same `mp3` default; the yt-dlp arg-building step also got a defensive
  fallback so no future caller can reproduce this by forgetting to set one.
- **New: Settings → Appearance → "Primary color"** — pick an accent color for buttons, badges,
  switches, and other primary-colored UI from five presets (Default, Blue, Red, Green, Violet);
  Default leaves the look exactly as it's always been. Applies instantly app-wide and persists like
  the existing Theme setting (a browser-local preference, no backend round-trip).

## 2026-08-20

- **Library Details mode: Gallery field + Thumbnail resolution fix** — the
  Details-mode field list on library cards now shows a "Gallery" row with the
  item's saved gallery image count (computed server-side via a single batched
  query per page, no extra per-item requests). When an item has no saved
  gallery images, video items show "0" and everything else (audio, unknown
  media type) shows "-". Also fixed "Thumbnail resolution" on the same card:
  it now reports the *original* sidecar thumbnail's true pixel dimensions
  (previously it read whatever derivative the `<img>` happened to point at —
  first the full-size original via an extra client-side image load, then
  briefly the downscaled medium tier). Dimensions are now probed once
  server-side (header-only, no full decode) whenever a thumbnail is written —
  set, redownloaded, imported, enhanced, etc. — and persisted on the library
  row, so the card just reads two numbers off the API response with zero
  extra image fetches. Existing items get backfilled via the Settings →
  Library → "Backfill Images" tool. The stored dimensions are intentionally
  left out of library backups/exports, since they're a disposable derived
  value that gets regenerated the next time the thumbnail changes.

## 2026-08-18

- **Thumbnail Gallery: save from Frame Matching and AI Enhancement compare views** —
  both images in the Frame Matching result (Reference / Frame at timestamp) and both
  images in the AI Enhancement compare dialog (Original / Enhanced) now have a
  floating "Save to gallery" icon, matching the one already on "Choose from Video"
  frames. Fixed a side effect: these dialogs' first focusable element used to grab
  the initial focus, which silently popped its tooltip open on load — the dialogs
  now start with no auto-focused element, like other list/grid dialogs in the app.

## 2026-08-17

- **New: Thumbnail Gallery** — save frames/images for a library item without
  making them the active thumbnail. Library item → Thumbnail → "Save in
  Thumbnail Gallery" saves a copy of the item's current active thumbnail
  straight to the gallery (works for ghost items too, as long as they have
  a fetched thumbnail); "View Gallery…" opens a
  dialog listing everything saved, each tile with floating "set as
  thumbnail" and delete icons on hover. Clicking a tile opens a fullscreen
  carousel viewer for a closer look, with arrow-key/on-screen navigation
  between saved images and the same set/delete actions available from
  there. The "Choose from Video" picker also changed: clicking a frame now
  just selects it (highlighted ring) instead of applying it immediately —
  a footer "Select" button, disabled until you've picked one, is what
  actually confirms — and each frame now has a floating save icon that
  sends it to the gallery independently of selecting it. Saved images and
  their DB rows cascade-delete with their library item.
- **New: separate resolution tiers for thumbnails** — the Library page's
  "Thumbnail resolution" field (Details mode) is now colored by its own
  low/medium/high tier, independent from the existing video Resolution
  tier. Configurable in Settings → Library → Thumbnails, with its own
  medium-tier toggle and quality-tier slider, defaulting to a lower
  480p/1080p split (vs. the video tier's 720p/2160p) since a thumbnail is a
  small preview image that rarely exceeds 1080p. The same tier now also
  colors the resolution text shown in the Frame Matching compare view and
  the AI Enhancement/Sharpen Compare dialog, so it's easy to spot at a
  glance whether a candidate frame or enhanced thumbnail is actually higher
  resolution than what it's replacing.
- **Library: brighter, duotone selection checkboxes** — the hover/select
  checkbox on Library grid cards, folder-view collection tiles, and Compare
  List tiles now renders with a white ring plus a dark outer shadow instead
  of the default single-color border, so it stays visible regardless of
  what's underneath it (thumbnails vary too widely in brightness for a flat
  border to reliably show up).
- **Library: Details mode no longer blocks selection/bulk operations** —
  the Library toolbar's "Add item"/"Bulk operations" controls and every
  view's (Grid, List, Folders) selection checkboxes and per-item action
  menus now render regardless of Manage vs. Details mode. Details mode is
  now purely additive (extra info panel/row on cards), matching how the
  rest of the app already expected it to behave.
- **Library toolbar: single-row layout** — "Add item"/"Bulk operations"
  moved onto the same row as Search/Filters & Sort/the privacy eye/Settings
  icons (previously two rows), with Filters & Sort placed directly before
  Search and a vertical divider separating the search/filter controls from
  the display-setting icons. The bulk-operations menu also gained a
  "Thumbnail" submenu grouping "Download thumbnail(s)…", "Match from
  URL/current thumbnail…", and "Sharpen thumbnail(s)…" instead of listing
  them flat.

## 2026-08-16

- **New: "Sharpen Thumbnail" AI Enhancement mode** — a manual-only
  denoise/detail pass for the Stable Diffusion WebUI integration that
  improves a thumbnail's quality without resizing it (unlike the existing
  "Upscale" mode). Reachable from the Library toolbar's bulk operations
  menu ("Sharpen thumbnail(s)…") and from an item's Thumbnail submenu
  ("Sharpen Thumbnail…"); both only appear when AI Enhancement is enabled
  in Settings. Ignores the usual minimum-dimension eligibility gate (the
  point is to sharpen thumbnails that are already a decent size) and is
  never run by the scheduled sweep or auto-on-download. The AI Enhancement
  page's history table gains a "Type" column and filter (Upscale/Sharpen)
  to distinguish the two.
- **New: Bulk frame matching + "Frame Matching" page** — the Library
  toolbar's bulk operations menu gains "Match from URL Thumbnail…" and
  "Match from Current Thumbnail…", queuing frame matching for every eligible
  selected item (skipping ghosts and items missing what the mode needs) and
  processing them one at a time in the background. A new "Frame Matching"
  nav page shows the queue as a table — item, mode, and live state (queued,
  running, done with a confidence score, or error with a hover-for-details
  badge) — with checkbox multi-select, pagination, and a toolbar (Review,
  Discard). Review opens the same side-by-side compare view as the
  single-item dialog, backed by both images persisted to disk at match time
  rather than re-fetched later. Progress streams over WebSocket, so the page
  updates live with no polling. It's a working queue, not a history:
  accepting, discarding, or dismissing an item removes it from the list.
- **Frame Matching: skip items already in the queue** — both the bulk
  "Match from URL/Current Thumbnail…" action and the single-item dialog
  (from a library item's Thumbnail menu) now check for an existing queue row
  (any state) for that item before starting a new scan, since matching is
  CPU-heavy and re-running it on something already pending or awaiting
  review is wasted work. The bulk dialog excludes already-queued items from
  its preview count up front; the toast after queuing breaks out how many
  were skipped for being ineligible vs. already queued. The single-item
  dialog surfaces a clear inline error (and a toast) instead of silently
  kicking off a redundant scan.

## 2026-08-15

- **New: Frame matching for thumbnails** — under a library item's Thumbnail
  menu, two new actions ("Match from URL Thumbnail…" and "Match from
  Current Thumbnail…") scan the video itself to find the frame the
  thumbnail was likely taken from. A coarse 1fps sweep of the whole video
  narrows down candidates by perceptual hash, then a fine pass re-extracts
  frames around the best matches to pinpoint the closest one. The result
  dialog shows both images side by side with a confidence score, and
  clicking either opens the same fullscreen compare slider used in AI
  Enhancement to eyeball the match before committing. "Match from URL"
  re-fetches the source thumbnail fresh (bypassing yt-dlp's thumbnail
  conversion step) rather than relying on the possibly-broken stored copy —
  useful for recovering from AVIF thumbnail download failures. "Match from
  Current" compares against whatever thumbnail is currently set, including
  an AI-enhanced one.
- **New: AI Enhancement page bulk actions** — a "more actions" menu next to
  Delete adds three bulk operations for the selected history rows: Keep
  Enhanced (permanently commits to the enhanced thumbnail and discards the
  stored original, for every selected item that hasn't been reviewed yet),
  Keep Original (same eligibility, but discards the enhancement instead),
  and Redownload Original (re-fetches each selected item's thumbnail from
  its saved source URL, silently skipping any item with none saved).
  Selections are deduped by library item first, since one item can have
  multiple history rows.
- **Collections page reworked to match Tags/Artists** — replaced the old
  plain tree with a toolbar (New/Edit/Delete/Expand-Collapse/Search),
  tree-aware pagination (top-level collections are paged 25 at a time, each
  page showing full sub-trees rather than splitting a parent from its
  children), and a sticky header/toolbar/footer layout so controls stay on
  screen while the list scrolls. The expand/collapse-all state is now
  remembered across reloads, and the pagination footer shows both the
  top-level and total collection counts.
- **New: Collection details side panel** — selecting a collection shows its
  cover art and full metadata (path, folder, type, quality, privacy,
  sequence range, gaps, item counts, etc.) in a collapsible right-side
  panel, mirroring the Artists page's image panel. Every field renders even
  when empty (dash fallback), and Private/"Show as single item in Browse"
  are shown as colored Yes/No badges. The panel's open/collapsed state is
  remembered across reloads independently of the expand/collapse toggle.
- **Collection row selection** — clicking a row selects it (ctrl/cmd-click
  toggles it in or out of the selection), matching the click-to-select
  convention used elsewhere in the app; the per-row details popover now
  opens on hover instead of requiring a click.
- **Fixed: per-row "Add sub-collection"/Edit dialogs not registering
  clicks** — selecting a row could swallow mousedown events from inside
  those dialogs' portaled content, breaking focus and typing in their
  fields. Row selection now only intercepts clicks that land on the row's
  own DOM, not on dialogs it renders as children.
- **History, Logs, and Subscriptions pages reworked to match Tags** — all
  three switched to the shared multi-select Table pattern (drag-select,
  shift/ctrl-click, header select-all, right-click context menu), debounced
  search, and paginated sticky-header layout. History gained working bulk
  Retry and bulk Delete; Subscriptions gained bulk Delete and bulk Check
  now (each fires the existing single-item endpoint once per selected
  subscription and reports one aggregate "Found N new item(s)" toast, since
  no bulk backend route exists for either page). Logs intentionally has no
  selection column — there's no delete capability for logs at all.
- **Downloads page gained multi-select, bulk Delete, search, and
  pagination** — kept its existing card layout (not converted to a table)
  but added the same drag-select, shift/ctrl-click, right-click context
  menu, debounced search, and sticky header/toolbar/pagination-footer
  conventions as Tags/Collections, plus a checkbox per item. The per-item
  Delete button was removed in favor of a single toolbar/context-menu
  Delete that acts on the whole selection; still-active (in-progress)
  downloads in a selection are skipped since the backend refuses to delete
  those until cancelled. The per-item Cancel button for in-progress
  downloads is unchanged. New Download and Bulk Download are now a single
  grouped control on the toolbar's left side (Bulk Download collapsed to
  an icon with a tooltip) instead of two separate buttons in the page
  header.

## 2026-08-14

- **Artists page reworked to match Tags** — replaced the old plain list with
  the same table experience the Tags page already had: instant client-side
  search, numbered pagination, full row selection (click, ctrl/cmd-click,
  shift-click range, and click-drag), and a right-click context menu for
  New/Edit/Delete. Also added a Birthday column (with computed age).
- **New: Artist Images side panel** — selecting a single artist on the
  Artists page now shows its current image plus every other uploaded or
  downloaded image in a collapsible right-side panel, instead of only being
  visible from inside the Edit dialog. The panel's collapsed/expanded state
  is remembered across reloads, and its images aren't fetched in the
  background while it's collapsed.

## 2026-08-13

- **Fixed: Backup import's "download" mode ignored ghost items that had a
  saved URL** — a ghost placeholder with a source URL is just as
  downloadable as any other item, but download mode previously left it as a
  ghost regardless of the mode picked; it's now correctly resolved into a
  real queued download, matching what the mode's own description already
  promised. The import confirmation dialogs' copy was corrected to describe
  this accurately too.

## 2026-08-12

- **Backup: every library item is now included, not just ones with a saved
  URL** — a locally-imported file with no source URL (e.g. via File Import)
  used to be silently dropped from both ad-hoc library exports and full
  (Run Backup Now / scheduled) backups. It's now always exported, and round-
  trips as a ghost placeholder on import since there's nothing to
  redownload it from.
- **Backup import: choose "download" vs "ghost placeholders only"** — both
  the Library Data import card and the new full-backup Restore action now
  have a mode selector. "Ghost placeholders only" recreates every item as a
  metadata-only placeholder instead of queuing any redownloads — useful for
  restoring onto a fresh install before you're ready to redownload
  everything, or intentionally deferring it.
- **New: Restore action for full (Run Backup Now / scheduled) backups** —
  previously, a full backup listed in Backup History could only be
  previewed (read-only) or downloaded; there was no way to actually apply
  it back, since the existing Import Settings/Import Library flows only
  ever accepted their own single-purpose file kind. A new Restore button on
  each history row applies both the settings and library halves in one
  action.
- **New: Full Backup card for importing an ad-hoc full backup file** — a
  full backup previously could only be restored via a Backup History row on
  the same install that created it. A new Full Backup card on the Backup
  page accepts any full backup file (downloaded from this or another
  install) and applies both halves in one action, with a Preview step
  first. The existing Settings and Library cards now also accept a full
  backup file for their import, extracting and applying only their own
  section — so a single full backup file works with whichever card matches
  what you want to restore. The download-vs-ghost-only mode picker moved
  out of the page body and into the confirmation dialogs (the direct-import
  prompt and the preview dialog's "Import Now" step) across all three
  cards, so it reads as part of committing to the import rather than a
  standing setting. Also fixes two bugs in the import preview surfaced
  while building this: a crash when a library had zero tags/collections/
  artists (the backend sends `null`, not `[]`, for an empty list), and a
  "will be queued" count that could go negative when an item was both a
  ghost and already a duplicate.

## 2026-08-09

- **AI Enhancement history: bulk delete + numbered pagination** — the
  per-row delete button is gone; each row now has a checkbox (plus a
  header "select all"), and a "Delete Selected" button in the toolbar
  removes every checked row in one request. The pagination footer now
  shows numbered page buttons (with an ellipsis for long histories)
  instead of just "Page X of Y", so jumping to a specific page no longer
  requires clicking Next repeatedly.
- **Fix: AI Enhancement history's Compare icon appeared on every row for an
  item enhanced more than once** — an item re-enhanced without an
  in-between revert got a Compare/Revert action on *every* success row,
  even though they all shared the same original-thumbnail backup and only
  the most recent row's output was actually still live. Now only the
  single latest successful row per item shows it. Also, a reverted row's
  status column now shows just "Reverted" instead of "Success" and
  "Reverted" side by side.
- **Fix: redownloading/quick-grabbing/hand-picking a thumbnail no longer
  leaves a stale AI-enhancement backup behind** — previously, replacing an
  enhanced item's thumbnail via "Redownload thumbnail," "Quick Grab," or
  "Choose from Video" (and a full item redownload that swaps the
  thumbnail) left the old pre-enhancement backup and its Compare/Revert
  entry pointing at an image with no relation to the new thumbnail;
  clicking "Revert to Original" afterward would silently overwrite the new
  thumbnail with that stale backup. All four paths now clear the backup
  as part of the thumbnail swap.
- **AI thumbnail enhancement: live progress, failure cooldown, bulk-select,
  and searchable/paginated history** — "Enhance Now" and the eligible-items
  dialog's bulk action now return immediately and stream per-item status
  live over WebSocket, so the AI Enhancement page shows "Enhancing:
  `<title>`" in real time instead of the page blocking until a whole batch
  finishes (closing the tab mid-run no longer cancels it either, since the
  run is detached from the request). An item that just failed is skipped by
  the scheduled sweep and "Enhance Now" for an hour, but still shows up
  (with a "Recently failed" badge) in the eligible-items dialog for a
  deliberate manual retry. That dialog is now a wider table — Item / Artist
  / Collection / Dimensions / Status — with checkboxes and a single toolbar
  "Enhance Selected" button, replacing the old one-button-per-row list. The
  history table gained a search box plus Status/Trigger filters and
  Previous/Next pagination, now that it's fetched a page at a time from the
  backend instead of all at once.
- **AI thumbnail enhancement: configurable batch size, per-item loading
  state** — the "max items per batch run" cap (previously a fixed 5) is now
  a Settings → AI Enhancement field, applying to both the hourly scheduled
  sweep and manual "Enhance Now" clicks. The "Preview Eligible Items"
  dialog's per-row Enhance button no longer disables every other row while
  one item is enhancing — each row now tracks its own loading state
  independently, so unrelated items stay clickable.

## 2026-08-08

- **AI thumbnail enhancement: fullscreen before/after compare slider** —
  clicking either image in the Compare dialog now opens a fullscreen,
  backdrop-less overlay with the original and enhanced thumbnails stacked
  exactly on top of each other; drag the center divider left/right to wipe
  between them.
- **AI thumbnail enhancement: clear-all history, auto-approve, and
  auto-run-on-download** — a "Clear All History" button on the Settings tab
  wipes the entire AI Enhancement log (and frees every stored original
  backup along with it, same as a manual per-item delete but at full
  scope). Two new opt-in settings: "Auto-approve enhanced thumbnails"
  skips saving the pre-enhancement backup entirely (no Compare/Revert
  afterward, applies to every trigger); "Enhance new downloads
  automatically" enhances a fresh download's thumbnail right after it
  completes, without waiting for the hourly sweep, if it's still under the
  configured minimum dimension. The history table gained a "Trigger"
  column (Manual/Scheduled/Auto). Every enhancement attempt, regardless of
  what triggered it, is now serialized behind a lock with a re-check right
  before upscaling, closing a race where two triggers landing on the same
  item back-to-back could double-upscale it.
- **New: AI thumbnail enhancement** — opt-in (off by default) upscaling of
  low-resolution library thumbnails via a self-hosted Stable Diffusion
  WebUI (AUTOMATIC1111-compatible) instance's upscale-only API. Configure
  the instance URL/credentials and a minimum-dimension threshold in
  Settings → AI Enhancement; a new dedicated AI Enhancement page runs
  enhancements on demand (also swept hourly alongside the other background
  checks) and shows a history of every attempted item — before/after
  dimensions and file size, and the failure reason for anything that
  didn't go through.
- **AI thumbnail enhancement: model picker, preset dimensions, status
  badge, and nav gating** — the Settings tab's upscaler field can now
  query the configured instance's actual available models ("Load models")
  instead of requiring the exact name typed by hand, with a "Custom…"
  fallback for anything not in the list; minimum dimension gets the same
  treatment (a handful of common presets plus a free-entry custom option).
  The AI Enhancement page now shows a live status badge (Active / Not
  reachable / Not configured) next to its title, and both the page and its
  sidebar link are hidden while the feature is disabled instead of just
  showing an inert "Enhance now" button.
- **AI thumbnail enhancement: scale to a target size, not just a fixed
  factor** — Settings → AI Enhancement now has a "Scaling" choice: "Multiply
  by a factor" (the original behavior, still 4x by default) or "Scale to a
  target size" (e.g. 1920 for 1080p on a 16:9 thumbnail), which computes a
  per-image multiplier so every enhanced thumbnail lands at the same
  longest-side pixel count regardless of how small the original was.
- **AI thumbnail enhancement: schedule toggle + preview eligible items** —
  the hourly automatic sweep can now be turned off independently of the
  feature itself ("Run automatically every hour" in Settings), so it can be
  used purely on-demand via manual "Enhance Now" clicks. The AI Enhancement
  page also gained a "Preview Eligible Items" button showing every item
  currently below the configured minimum dimension, since only the first 5
  are processed per run and a larger backlog previously had no way to be
  inspected ahead of time.
- **AI thumbnail enhancement: per-item trigger + before/after compare with
  revert** — the "Preview Eligible Items" dialog now has an "Enhance"
  button on each row to upscale just that one item, bypassing the 5-item
  batch cap. Every successful enhancement also backs up the pre-enhancement
  thumbnail (the first time an item is enhanced only, so re-enhancing never
  overwrites the true original); history rows for an item with a backup get
  a "Compare" action showing both images side by side, with the option to
  revert to the original (discarding the enhanced result) or delete the
  stored original outright (keeping the enhancement, freeing the backup).
- **AI thumbnail enhancement: delete history entries** — the history table
  now has a delete action per row. If the row being deleted is the last one
  left for its item and that item still has a stored original, deleting it
  also frees that original (equivalent to "Delete Original") — since
  Compare is only reachable from a history row, clearing the last one would
  otherwise leave an orphaned, unreachable backup on disk. Deleting any
  other row leaves the item's backup untouched.
- **AI thumbnail enhancement: history retention setting** — Settings → AI
  Enhancement gained a "Keep history for" option (7/30/90/365 days or
  forever, default forever), mirroring the existing History/Backup
  retention settings. The hourly sweep now also prunes old AI Enhancement
  history rows, cascading into the same last-row backup cleanup a manual
  delete does.
- **AI thumbnail enhancement: bigger Compare dialog + clearer action
  names** — the before/after Compare dialog now uses most of the viewport
  instead of a fixed max-width, so both thumbnails render larger. Its two
  actions are renamed for clarity: "Keep Enhanced" (was "Delete Original")
  keeps the AI-upscaled result permanently and frees the stored backup;
  "Keep Original" (was "Revert to Original") discards the enhancement and
  restores the pre-enhancement thumbnail.
- **AI thumbnail enhancement: "Reverted" badge on history rows** —
  choosing "Keep Original" no longer leaves history rows silently
  describing a thumbnail that isn't live anymore. Rows undone by that
  revert now show a "Reverted" badge (hover for when), while their
  before/after numbers stay exactly as recorded — an accurate log of what
  that run produced, not a claim about the item's current thumbnail. A
  later re-enhancement starts a fresh, unmarked row.

## 2026-08-07

- **Fixed: a successful download could still end up missing from the
  library** — `--write-thumbnail`/`--convert-thumbnails jpg` runs as a
  postprocessing step inside the same yt-dlp invocation as the video
  download; if that conversion fails (e.g. an AVIF thumbnail on a minimal
  ffmpeg build with no AVIF decoder — the Docker image's Alpine `ffmpeg`
  package is exactly this case), yt-dlp exits non-zero even though the
  video itself downloaded and moved into place fine. The queue treated any
  non-zero exit as a hard failure, discarding the already-successful
  download and never creating the library item — recoverable only by
  manually re-adding the file via File Import. Now a non-zero exit is only
  fatal if the video file genuinely isn't on disk; if it is, the item is
  still created (falling back to no thumbnail rather than pointing at a
  `.jpg` that was never produced), and the leftover unconverted thumbnail
  file yt-dlp left behind is cleaned up instead of sitting in the media
  folder unused forever.
- **New: subscription check-failure warning + "New"/mark-as-seen for Known
  items** — a subscription whose URL starts failing (dead/private video,
  network error) now shows an amber warning icon next to "Last checked,"
  with the actual error on hover, instead of failing silently in the
  server log. Separately, every entry in the Known Items dialog now tracks
  whether it's been seen: unseen entries get a "New" badge (and a "+N new"
  count on the Subscriptions table) plus a "Mark seen" button to dismiss
  them; adding an entry as a ghost or download also marks it seen
  automatically, since acting on it is proof enough you've noticed it.
  Existing entries were backfilled as seen so this doesn't flood
  already-known videos with "New" badges on first load.
- **New: subscriptions "Known items" dialog** — browse every video a
  subscription has ever seen (not just the ones that became ghosts or
  downloads) and manually add any of them to the library as a ghost item
  or a queued download, per-row. Mainly useful for a video that was
  recorded during a subscription's baseline fetch — which deliberately
  doesn't create anything — but that you've since decided you do want
  after all.
- **New: channel/playlist subscriptions** — save a channel or playlist URL
  once and Packrat periodically re-checks it for new uploads (default every
  6h, configurable per subscription), diffing against what it's already
  seen. New uploads either become ghost placeholders to review and
  download manually, or — with "Auto-download" turned on for that
  subscription — go straight into the download queue. Subscribing baselines
  against the channel's current catalog immediately (no ghosts/downloads
  created for existing videos) so only genuinely new uploads trigger
  afterward. New "Subscriptions" page (sidebar, under Backup) lists every
  subscription with its known-item count, last-checked time, a manual
  "Check now," and edit/delete/enable controls.

- **Fixed: downloaded library items stored the wrong resolution/duration**
  — both were taken from yt-dlp's pre-download metadata probe (its
  default/"best" format info), not from the file that was actually
  downloaded, so a lower-quality download could still show up in the
  library tagged with a higher resolution than what's really on disk.
  Fixed by re-probing the actual downloaded file with ffprobe right after
  the download completes, same as `FileSizeBytes` already did.
- **Release pipeline: multi-arch build split into parallel per-platform
  jobs** — the previous single-job `linux/amd64,linux/arm64` build ran the
  emulated arm64 leg sequentially after amd64, slow enough that the
  `v0.1.0` release build got cancelled before ever pushing an image or
  creating the GitHub Release. Each platform now builds on its own runner
  in parallel and pushes by digest; a final job merges the digests into
  one multi-arch manifest and creates the release — same total work, much
  less wall-clock time, and one slow architecture can no longer starve the
  other.
- **New: "Scan for Missing Files" library maintenance action** — checks
  every library item's on-record file against disk and converts any that
  are missing (deleted, moved, or renamed outside Packrat) into ghost
  placeholders, keeping the DB row, tags, and metadata intact so
  "Download now" can fill it back in later. Available from Settings →
  Library; runs on demand only, not on a schedule.
- **New: "Ghost item" banner on library cards** — a small status strip
  ("Ghost item" + icon) floats over the bottom of the thumbnail on every
  card-style surface (Library grid, Compare list, sibling strips), making
  a file-less placeholder item obvious at a glance instead of only being
  distinguishable by its type-icon thumbnail.
- **Fixed: ghost items could still be opened in the player, added to
  Browse rows, or selected onto the compare list** — none of those make
  sense for an item with no file. Ghost items are now excluded from
  Browse's queries and from what a compare-list dialog will add; their
  card's Play button and detail-page links are hidden so navigating to a
  ghost's player page isn't possible from the UI (a direct URL still lands
  on a plain "no file" message instead of a broken player); and a
  compare-list tile whose item later gets ghosted becomes permanently
  unselectable rather than just quietly failing to play.
- **New: "Delete" option for an item's thumbnail** — under the Thumbnail
  submenu, removes just the thumbnail image (raw file and both derivative
  sizes) from disk and falls back to the type-placeholder icon, leaving
  the media file and everything else about the item untouched. Disabled
  when there's no thumbnail to delete.

## 2026-08-06

- **"Choose from Video" thumbnail picker: 12-frame option + batch history**
  — the frame-count setting now goes up to 12 (was capped at 8), and the
  dialog remembers every batch of frames generated this session. A "Frame
  set N" dropdown appears once you've clicked "Get new frames" more than
  once, letting you re-extract and preview any earlier batch without losing
  it — picking from the dropdown never auto-commits, only clicking an
  actual frame does. New batches also never re-pick a timestamp already
  seen this session (within ~1s), and the pick range now spans 5%–100% of
  the video instead of 10%–90%.
- **Configurable max concurrent ffmpeg transcodes** — trim preview generation
  (the only ffmpeg call site that actually re-encodes video, as opposed to
  the cheap stream-copy/single-frame operations) is now gated by its own
  concurrency limit, separate from the download worker count, so mass-firing
  trim previews can't spike CPU unbounded. New "Max Concurrent Transcodes"
  field in Settings → General, next to Max Concurrent Downloads; applies live
  and survives a restart the same way.
- **Self-update checker for Packrat itself** — the sidebar now shows an
  "Update available" indicator (same amber-dot treatment as the existing
  yt-dlp checker) when a newer Packrat release exists on GitHub, linking out
  to the release page. The running version is now embedded at build time
  from the git tag instead of hand-edited, so it stays accurate automatically
  once releases are tagged.
- **Release pipeline**: a new `release.yml` CI workflow builds a multi-arch
  (amd64 + arm64) Docker image and publishes it to GHCR plus a GitHub
  Release whenever a `vX.Y.Z` tag is pushed.
- **CI now builds the Docker image and runs `oxlint`** on every push/PR,
  catching Dockerfile and lint regressions that `go build`/`tsc` alone
  wouldn't.
- **First-run setup screen**: added the legal disclaimer ("Only download
  content you have the right to download.") and a password length hint
  ("Must be at least 8 characters") so the 8-character minimum isn't a
  surprise only discovered after submitting.

## 2026-08-05

- **Ghost items now survive a Backup export/import round trip** — previously
  a placeholder item with no source URL was silently dropped from every
  export (nothing to redownload it from), and one that did have a URL came
  back from an import as a real downloaded item instead of the placeholder
  it actually was. Both are now preserved as ghosts: the export carries a
  status/media-type marker, and importing recreates the ghost row directly
  (tags included) instead of queuing a download for it. Existing backup
  files from before this change still import exactly as they always did —
  the new fields are additive, so their absence just means "not a ghost,"
  the only behavior those files ever had.
- **Library toolbar: "Hide ghost items" filter** — a checkbox in Filters &
  Sort excludes placeholder items from the grid/list/folder views, for
  browsing a library the same way it'll look in Jellyfin (which never sees
  ghosts). Off by default — ghosts still show inline like today unless
  explicitly hidden. Folder/collection ghost counts are unaffected by this
  filter, since they come from a separate endpoint.

## 2026-08-03

- **Bulk "Download file(s)…" and "Download thumbnail(s)…"** — two more
  Library toolbar bulk operations, alongside the existing bulk delete-file:
  the first queues a redownload (same mechanism as the single-item "Download
  now"/"Redownload") from each selected item's saved source URL; the second
  fetches and overwrites each selected item's thumbnail from that same URL,
  independent of whether the item has a file. Both work identically for
  ghost and real items. Items without a source URL never disable the menu
  option itself — they're just excluded from the confirm dialog's affected
  list and left untouched, so a mixed selection doesn't need to be split by
  hand first.
- **Ghost item counts surfaced in the folder view and dashboard chart** — a
  collection tile now reads "7 files (3 ghost)" when it has any placeholder
  items directly in it (Library's folder view and the Collections page's
  tree both show this); the Dashboard's Video vs Audio chart splits each
  bar into a lighter-shade sub-segment for the ghost portion of that media
  type instead of a separate chart, with a matching legend entry and a
  "N ghost items" note under the Library stat card.
- **Ghost (placeholder) library items + delete-file-only** — a new "Add
  item" button on the Library page creates a placeholder entry with no
  downloaded file yet, optionally seeded from a URL (fetches title/metadata
  and, if checked, a thumbnail — never the actual video/audio). Ghost items
  show a type-appropriate icon (film for video, note for audio) everywhere
  a thumbnail would normally appear, and their actions menu hides
  file-dependent actions (Move, Trim, NFO generation, frame-grab
  thumbnails) while relabeling Redownload to "Download now" — the same
  mechanism that fills in the real file once a URL is available, and that
  also grabs a thumbnail automatically if the item didn't already have one
  (a ghost created without "Fetch thumbnail" checked, for example) — yt-dlp
  fetches one on every download regardless, so there's nothing to preserve
  by discarding it. The reverse direction also shipped: an existing item's
  actions menu gained
  "Delete file…", which removes just the media file (optionally the
  thumbnail too) to reclaim disk space while keeping the library entry,
  tags, collection membership, and all other metadata — putting the item
  into the same placeholder state a ghost item starts in. The Library
  toolbar's bulk operations menu also gained a matching "Delete file…" for
  applying this to a whole selection (or an entire selected
  collection/folder) at once — one batched request server-side, same as
  every other bulk action here, not one request per item; items already
  without a file are silently skipped rather than failing the batch.
- **Dashboard: resolution breakdown and storage charts** — a new bar chart
  shows how many library items fall into each standard resolution step
  (480p/720p/1080p/1440p/4K/8K, each item bucketed to its nearest step), and
  a new donut chart shows disk usage for the volume backing the media
  library — Packrat's own usage, other usage on the same disk, and free
  space.

## 2026-08-02

- **yt-dlp venv now installs `curl_cffi` (pinned to `<0.16,>=0.10`)** —
  needed for sites (Dailymotion confirmed; others use the same mechanism)
  whose extractor requires "impersonation" (mimicking a real browser's TLS
  fingerprint) to get past anti-bot checks; downloads from those sites
  previously failed with `The extractor is attempting impersonation, but
  none of these impersonate targets are available`. Pinned below 0.16
  deliberately — yt-dlp's own impersonation module only supports curl_cffi
  0.5.10 or 0.10.x–0.15.x, and silently reports every target as
  "unavailable" (no error) if a newer/unsupported version is installed
  instead, e.g. curl_cffi 0.16.0 itself. Negligible footprint: ~2MB
  prebuilt wheel, inert until an extractor actually needs it.

- **Fixed: trim still producing wildly wrong durations for some MP4 sources**
  (e.g. a 10-minute clip reporting itself as over an hour) even after the two
  fixes below. Root cause: when a trim point isn't already a keyframe, the
  small re-encoded boundary sliver gets muxed at whatever video timescale
  ffmpeg's mp4 muxer defaults to for a fresh encode — which usually differs
  from the original source's own video timescale. Concatenating that sliver
  with the stream-copied remainder (which keeps the source's original
  timescale) forces ffmpeg to rescale between the two, and for B-frame-
  reordered packets specifically, that rescale can silently skip converting
  a timestamp — leaving one packet several times too large and inflating the
  whole file's declared duration by that same multiple, even though the
  actual video content is untouched. Fixed by forcing the re-encoded sliver
  onto the same timescale as the source whenever the output is MP4/MOV.
- **Fixed: trim still producing wrong durations after the 08-01 fix** — the
  previous day's fix (moving `-ss` to an output option) only covered the
  simple case where the trim point already sits on a keyframe. The common
  case — trimming at an arbitrary point, which needs a tiny re-encoded
  sliver joined to the stream-copied remainder — still broke, because
  `ffmpeg`'s `-ss`/`-c copy` combination turned out to be unreliable well
  beyond wrong duration metadata: confirmed by direct reproduction that it
  can silently drop several seconds of content from either end of the kept
  range, or seek to a different timestamp than requested entirely,
  corrupting the join between the re-encoded and copied portions. Fixed by
  no longer pre-cutting the copied portion into its own file at all —
  instead it's referenced directly from the original, untouched source file
  via ffmpeg's concat-demuxer `inpoint`/`outpoint` directives, which was
  confirmed by direct reproduction to always produce exact frame counts and
  correctly continuous timestamps.

## 2026-08-01

- **Redesigned Settings page** — replaced the two-column wall of always-open
  cards with a tabbed layout (General, Account, Downloads, Library, Privacy,
  History, Backup, Jellyfin, yt-dlp, Appearance). Every tab now buffers its
  edits locally and applies them with one Save button, instead of some
  fields saving instantly on change and others requiring a click —
  destructive actions (Clear log, Clear history) and one-off actions
  (Update yt-dlp, Rescan library, Backfill images) stay as their own
  separate buttons, unaffected by Save.
- **Fixed: trim producing wildly wrong durations** — trimming a video (e.g.
  cutting a few seconds off the start) could produce a preview whose reported
  length was several times too long, with laggy/broken playback, even though
  the underlying video content was fine. Root cause: the "smart cut" engine's
  stream-copied middle segment used `-ss` as an ffmpeg *input* option, which
  in combination with `-c copy` writes wrong duration metadata into the
  resulting Matroska/WebM file (confirmed by direct reproduction — the same
  bug independent of Packrat's own segment-selection logic). Fixed by moving
  that `-ss` to an *output* option instead, which seeks just as fast (no
  frame decoding either way) but writes correct duration.
- **Precise trim (remove intro/outro)** — a Trim… action on library items cuts
  a portion off the start and/or end of a video or audio file. Uses a "smart
  cut" (stream-copy most of the file, re-encode only right at the cut
  boundary) for speed and no quality loss away from the cut, with
  frame-stepping nudge controls and a "Pick exact frame" browser (every
  decoded frame in a short window, click the one to use) for exact
  placement. Generates a preview first — original and trimmed can be played
  side by side — and only overwrites the original file on explicit Accept;
  trimming is not reversible once accepted. Trim previews are written to a
  shared `.packrat-tmp` folder under the media root rather than next to the
  original file, and the dialog now takes up most of the viewport.
- **Fixed Redownload** — "Redownload" previously created a duplicate library
  item pointing at the same file, and usually didn't even re-fetch the video
  (yt-dlp's default skips an existing file). It now genuinely re-fetches the
  file and updates the existing item in place — only resolution and duration
  change; title, tags, season/sequence, year, artist, NFO preference, and
  thumbnail are left exactly as they were. The file is staged in the shared
  `.packrat-tmp` scratch folder and only swapped into place once the download
  fully succeeds, so a failed redownload never touches the original.
- **New: Redownload from different URL** — replaces the file (and the saved
  source URL) from a different link, for when the original source died or
  moved. Shows the new link's fetched metadata side by side with what's
  currently saved, with a checkbox per field to choose what else to
  overwrite (resolution/duration checked by default) — anything left
  unchecked stays as-is. Warns if the new URL already matches another
  library item.
- **Resolution quality tiers** — a new Library card in Settings sets
  low/medium/high resolution thresholds (snapped to standard steps —
  480p/720p/1080p/1440p/4K/8K — via a colored slider), with an option to
  disable the medium tier for a simple low/high split. Resolution values in
  the Library's Details view, Compare Metadata, and the New Download
  preview are now colored red/amber/green to match.

## 2026-07-31

- **Collections: Year and Sequence range** — collections can set a default
  Year (mirrors the existing default Season #) and a Sequence Min/Max range.
  Once a range is set, Sequence # fields for items in that collection become
  a picker instead of a free number, and the Edit Sequence dialog shows the
  full expected range — including a trailing "missing" gap past the last
  downloaded item — not just gaps between items that already exist.
- **Library toolbar and dialog polish** — bulk-edit dialogs gained a
  resizable two-column layout on wide screens and wider dialogs overall; a
  bug where blurred thumbnails couldn't be revealed inside bulk-edit rows was
  fixed.
- **Library/Collections UI consolidation** — the Library toolbar's Mode,
  View, and Pagination controls are now one cog-icon popover that saves with
  a single Apply (previously separate controls, each saving immediately);
  several popovers (sequence-gap warnings, collection field info, Backup
  export info) now open on hover instead of requiring a click; the New
  Download dialog shows Advanced as a permanent side column on wide screens;
  every dialog in the app now only closes via Escape or its close button,
  not by clicking the backdrop; and every collection picker now lists
  options alphabetically by path.
- **Fixed: stale data in the Edit/Move library item dialogs** — editing a
  field, closing without saving, then reopening the same item kept the
  unsaved edit instead of resetting to the saved value.
- **Collection cover art respects Private** — a collection's cover image now
  blurs automatically when the collection is marked Private, with a
  hover-to-reveal eye toggle next to the "Cover art" label.
- **Master privacy switch** — a new "Enable privacy" toggle in Settings (off
  by default) that turns every privacy feature on or off app-wide —
  blurring, lock icons, the reveal-all button, and the Private checkboxes on
  collections/tags all disappear when it's off. Each collection/tag's own
  Private value is preserved underneath, so switching it back on restores
  exactly what was blurred before.
- **Rescan resolution/duration** — the Library item Edit dialog can re-probe
  a file's actual resolution and duration (via ffprobe) and prompts to
  accept or discard the detected values before they're saved, for items
  whose stored metadata has drifted from the file on disk.
- **Settings help text moved into hover popovers** — Settings, Backup, and
  the item Edit dialog now show field help via a hover-triggered info icon
  next to each label instead of an always-visible paragraph underneath.
- **Configurable backup retention** — how many backups are kept before older
  ones are pruned is now a Settings option (including an Unlimited choice),
  instead of being fixed at 14.
- **Dashboard charts** — added library growth over time, a video/audio
  composition breakdown, and top-artists/top-tags-by-usage charts (tags
  respect the privacy setting, excluding private ones from the ranking).

## 2026-07-27

- **Compare list** — a persistent shortlist of library items you're
  comparing (distinct from the existing "Compare Metadata" dialog), with a
  management page and an immersive multi-player view that plays up to 6
  items at once with synced/overridable play, pause, and volume.
- **Bulk sequence editing** — a drag-and-drop dialog for renumbering a batch
  of files at once, with reserved-gap markers, arrow-key reordering, and
  jump-to-position pickers.
- **Missing sequence number detection** — collections and the single-item
  edit dialog surface gaps in a collection's numbering (e.g. "missing: 4, 9,
  12") so incomplete series are easy to spot.

## 2026-07-26

- **Automatic backups** — scheduled settings/library backups with a
  configurable retention policy, a history table with per-run status, and
  the ability to preview or download any past backup from Settings.
