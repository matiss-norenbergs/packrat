# syntax=docker/dockerfile:1

# ---- Stage 1: frontend build ----
FROM node:22-alpine AS frontend-builder
WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

# ---- Stage 2: backend build ----
FROM golang:1-alpine AS backend-builder
ARG VERSION=dev
WORKDIR /app/backend
COPY backend/go.mod backend/go.sum ./
RUN go mod download
COPY backend/ ./
# CGO_ENABLED=0 works because modernc.org/sqlite is pure Go — no C toolchain
# needed in this stage, and the resulting binary is statically linked.
# VERSION is passed from the release workflow's git tag; local `docker build`
# without --build-arg VERSION leaves the binary reporting "dev".
RUN CGO_ENABLED=0 GOOS=linux go build -ldflags "-X packrat/backend/internal/version.Version=${VERSION}" -o /packrat ./cmd/server

# ---- Stage 3: runtime ----
FROM python:3.14-alpine AS runtime
RUN apk add --no-cache ffmpeg ca-certificates tzdata wget

RUN addgroup -S packrat && adduser -S packrat -G packrat

WORKDIR /app
COPY --from=backend-builder /packrat /app/packrat
COPY --from=frontend-builder /app/frontend/dist /app/frontend/dist
COPY database/migrations /app/database/migrations
COPY docker/entrypoint.sh /app/entrypoint.sh

# yt-dlp itself is deliberately not installed here — entrypoint.sh installs
# it into a venv under the volume-mounted /app/data on first run, so it
# survives container recreation instead of reverting to whatever this image
# was built with (see entrypoint.sh for the full reasoning).
RUN mkdir -p /app/data/db /app/data/media /app/data/ytdlp-venv \
    && chmod +x /app/entrypoint.sh \
    && chown -R packrat:packrat /app

USER packrat

ENV PORT=50505 \
    DB_PATH=/app/data/db/packrat.db \
    MEDIA_ROOT=/app/data/media \
    MAX_CONCURRENT_DOWNLOADS=2 \
    YTDLP_PATH=/app/data/ytdlp-venv/bin/yt-dlp \
    PIP_PATH=/app/data/ytdlp-venv/bin/pip \
    FFMPEG_PATH=ffmpeg \
    MIGRATIONS_DIR=/app/database/migrations \
    STATIC_DIR=/app/frontend/dist

EXPOSE 50505

# start-period only stops failed probes from COUNTING while the container starts; the first healthy answer
# still marks it healthy at once, so a long value costs nothing on a normal start. It is long because the
# first start after an image upgrade (new Python) rebuilds the yt-dlp venv in entrypoint.sh before Packrat
# listens: that needs the network and takes minutes on a Windows bind mount, and tooling that restarts
# "unhealthy" containers must not interrupt it. docker-compose.yml overrides this value; keep them in sync.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10m --retries=3 \
    CMD wget -qO- http://localhost:$PORT/api/health || exit 1

ENTRYPOINT ["/app/entrypoint.sh"]
