# Development

Running Packrat from source, the Docker dev container and dependency updates. For setup of a normal
instance see the [README](../README.md) quick start and [`configuration.md`](configuration.md). The
desktop app has its own guide: [`desktop/README.md`](../desktop/README.md).

## Native development

Requirements: Go 1.26+ (see `backend/go.mod`), Node 22+, `yt-dlp` and `ffmpeg` on `PATH`.

```bash
cp .env.example .env

# backend (from backend/)
go run ./cmd/server

# frontend (from frontend/)
npm install
npm run dev
```

Or run everything in Docker:

```bash
docker compose -f docker/docker-compose.yml up --build
```

The app listens on `http://localhost:50505`.

## Docker dev container

`docker/docker-compose.dev.yml` is a Compose override for iterating without a native Go/Node
toolchain (or when one is blocked locally — e.g. Windows Application Control rejecting freshly
built, unsigned binaries): same image, but named `packrat-dev`, mapped to host port `51200`
instead of `50505`, and backed by its own `docker/data-dev/*` volumes so it never touches your
regular `docker/data/*` library. Rebuild-and-run:

```bash
cd docker
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d --build
```

Anything machine-specific (e.g. joining an external Docker network) goes in a gitignored
`docker/docker-compose.local.yml`, layered on with an extra `-f docker-compose.local.yml`.

Point the frontend dev server at it by setting `BACKEND_PORT=51200` in `frontend/.env.local` (see
`frontend/vite.config.ts`) instead of running the backend natively, then `npm run dev` as usual.
Since the image bakes in a full `npm run build` of the frontend too, this container is also a
quick way to sanity-check a production build without going through the full release flow.

To try the **desktop client mode** (the frontend talking cross-origin to a server with a bearer
token — see [`FEATURES.md`](FEATURES.md#desktop-app-client-mode)) in a plain browser, run
`VITE_DESKTOP=true npm run dev` and start the backend with
`CORS_ALLOWED_ORIGINS=http://localhost:5173`. Building and testing the real desktop app is covered in
[`desktop/README.md`](../desktop/README.md).

## Dependabot

`.github/dependabot.yml` opens dependency PRs every Monday for Go (`/backend`), npm (`/frontend`,
`/desktop`), Cargo (`/desktop/src-tauri`), GitHub Actions and the Dockerfile (`/docker`), labelled
`dependencies` with a `Deps:` subject. Minor and patch bumps come as **one grouped PR per ecosystem**;
major bumps are separate PRs. Handling them:

- Wait for CI (it runs for Dependabot PRs like any other; the Docker job just skips the Docker Hub
  login, since Dependabot can't read Actions secrets, and pulls anonymously).
- Skim the release notes of major bumps, and keep the `tauri*` crates (Cargo) and `@tauri-apps/*`
  packages (npm) on matching versions, so merge or close those PRs together.
- Dependabot compares versions semver-style, so a `0.x` "minor" bump can still be breaking.
- A PR that needs more work can be pushed to directly; `@dependabot rebase` refreshes it, `@dependabot
  ignore this major version` silences a bump you don't want.
- Major bumps of `node` (Docker image) and `@types/node` are ignored in the config: the Node version
  moves by hand, to an LTS line, and the types follow it. Add another `ignore` entry there to silence
  a dependency for good.
- Merge, don't auto-merge: nothing here enables it.
