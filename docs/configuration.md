# Configuration

Environment variables, request limits and the Docker image. Set variables in `.env` when running
natively, or under `environment:` in [`docker/docker-compose.yml`](../docker/docker-compose.yml).
Everything has a default, so none are required.

| Variable | Default | What it does |
|---|---|---|
| `PORT` | `50505` | HTTP port. |
| `DB_PATH` | `./data/db/packrat.db` | SQLite database file. |
| `MEDIA_ROOT` | `./data/media` | Where downloaded media lives (the library's root). |
| `IMAGES_ROOT` | `./data/images` | Generated thumbnails, artist images and collection covers. |
| `BACKUPS_ROOT` | `./data/backups` | Automatic and manual backup files, plus the `pre-migration/` safety copies (see [Rolling back an update](operations.md#rolling-back-an-update)). |
| `SKIP_PRE_MIGRATION_BACKUP` | `false` | `true` applies pending migrations without first copying the database to `BACKUPS_ROOT/pre-migration/`. Only needed if the copy cannot be made (full disk, read-only backups folder). |
| `CACHE_ROOT` | `./data/cache` | Disposable cache of resized images (rebuilt on demand, swept after 7 days unused). |
| `MAX_CONCURRENT_DOWNLOADS` | `2` | Parallel downloads, 1 to 16 (a larger value is capped at 16). Only seeds a fresh database; Settings → General wins afterwards. |
| `MAX_CONCURRENT_FFMPEG_TRANSCODES` | `2` | Parallel Trim previews. Same: seeds a fresh database. |
| `YTDLP_PATH`, `FFMPEG_PATH`, `FFPROBE_PATH`, `PIP_PATH` | `yt-dlp`, `ffmpeg`, `ffprobe`, `pip` | Tool locations. The Docker image keeps yt-dlp in a venv under the data volume so "Update yt-dlp" survives restarts. |
| `YTDLP_CURL_CFFI_SPEC` | unset (the Docker image sets `curl_cffi>=0.10,<0.18`) | pip requirement for curl_cffi (yt-dlp's browser impersonation). The image's first install and "Update yt-dlp" both apply it; unset (native installs) Update leaves curl_cffi alone. Rarely worth overriding. |
| `STATIC_DIR` | empty | Built frontend to serve (the Docker image sets it; empty in dev, where Vite serves the UI). |
| `MIGRATIONS_DIR` | `../database/migrations` | Database migrations (the Docker image sets it). |
| `CORS_ALLOWED_ORIGINS` | the Tauri app origins | Origins allowed to call the API cross-origin (the desktop app). See [`api.md`](api.md#auth-and-csrf). |
| `TRUSTED_PROXIES`, `PACKRAT_SECRET_KEY` | empty | Login rate limiting and 2FA: see [Security and admin commands](operations.md#security-and-admin-commands). |
| `PACKRAT_ACTION_<N>_*` | none | Optional sidebar "Actions" (see [`FEATURES.md`](FEATURES.md) → Host actions). |

## Request size limits

API requests are limited to 50 MB; uploading a backup file (Backup page imports and previews) may be
up to 128 MB, about 130,000 library items. A reverse proxy in front of Packrat needs its own body
limit raised to match (nginx `client_max_body_size 128m`).

## Docker image and the yt-dlp venv

The image is based on `python:3.14-alpine`. yt-dlp lives in a venv on the data volume
(`/app/data/ytdlp-venv`); when an image upgrade changes the Python version, the entrypoint rebuilds that venv
on the next start (needs network once, installs the latest yt-dlp) and logs an `entrypoint:` line saying why.
An up-to-date venv is never touched.
