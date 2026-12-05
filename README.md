<p align="center"><img src="frontend/public/favicon.svg" alt="Packrat logo" width="96" height="96"></p>
<h1 align="center">Packrat</h1>

Packrat is a self-hosted web app that turns `yt-dlp` and `ffmpeg` into a searchable media library:
paste a link, and the download lands in a library you can browse, organize and keep.

## Features

- Downloads from any site `yt-dlp` supports, including playlists and batches
- A library organized with collections, tags and artists
- Full-text search across your library
- Private-content blurring for items you would rather not show on screen
- NFO sidecar files next to your media
- Encrypted backup and restore
- Optional integrations, such as Jellyfin library refresh and AI thumbnail upscaling
- A desktop app that connects to a server you run ([`desktop/`](desktop/README.md))

Single admin account, with session sign-in, CSRF protection and optional two-factor auth.
[`docs/FEATURES.md`](docs/FEATURES.md) covers every page in detail.

## Quick start

With Docker:

```bash
docker compose -f docker/docker-compose.yml up --build
```

Then open <http://localhost:50505> and follow the one-time setup wizard to create your account.

Your data (database, media, images, backups and the yt-dlp environment) is kept under
`docker/data/` next to the compose file. To run without Docker, see
[`docs/development.md`](docs/development.md).

## Documentation

- [`docs/FEATURES.md`](docs/FEATURES.md): page-by-page guide to how everything behaves
- [`docs/configuration.md`](docs/configuration.md): environment variables, request limits, the Docker image
- [`docs/operations.md`](docs/operations.md): security settings, password and 2FA recovery, rolling back an update
- [`docs/integrations.md`](docs/integrations.md): Jellyfin, AI thumbnail enhancement, starting Stable Diffusion from Packrat
- [`docs/development.md`](docs/development.md): running from source, the Docker dev container, dependency updates
- [`docs/api.md`](docs/api.md): the REST and WebSocket API
- [`docs/architecture.md`](docs/architecture.md): how it is built and what is deliberately out of scope
- [`desktop/README.md`](desktop/README.md): the desktop app (platform support, building, releasing)

## Stack

- Backend: Go + Gin, SQLite (WAL mode), `golang-migrate`
- Frontend: React + TypeScript + Vite + TanStack Query + React Router + Tailwind CSS + shadcn/ui
- Downloader: `yt-dlp` + `ffmpeg`, invoked as subprocesses (never reimplemented)
- Container: Docker Compose, single image serving API + built frontend

## Legal

Packrat is a tool for downloading media you have the right to download: your own uploads, content
under a permissive license, or anything else you are legally entitled to keep a copy of. It does not
circumvent DRM and is not meant for downloading copyrighted material without permission. You are
responsible for how you use it and for following the terms of service of any site you point it at.
Packrat is released under the [MIT license](LICENSE).
