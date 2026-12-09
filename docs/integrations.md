# Integrations

Optional connections to other services. Both run outside Packrat's container, so the networking
notes below matter when Packrat runs in Docker.

## Jellyfin

The Jellyfin URL (Settings → Jellyfin) must be reachable **from inside the container's network**,
not just from your browser. A bare LAN hostname (e.g. `http://jellyfin:8096`) that resolves fine on your
host machine often won't resolve inside the container — Docker's default bridge network doesn't
forward Windows/mDNS name resolution the way your host's own resolver does. If a rescan fails with
a `dial tcp: lookup ... no such host` error, either point the URL at your Jellyfin server's LAN IP
or a real FQDN instead of a bare hostname, or add it via `extra_hosts` in
[`docker/docker-compose.yml`](../docker/docker-compose.yml) (see the commented example there).

## AI Thumbnail Enhancement

Optional, off by default (Settings → AI Enhancement). Upscales and sharpens low-resolution library
thumbnails by calling a self-hosted Stable Diffusion WebUI (AUTOMATIC1111-compatible) instance's
Extras (upscaler) API — nothing is generated, nothing is sent to any third-party service, and Packrat never bundles or runs Stable
Diffusion itself.

The same container-networking caveat as Jellyfin applies: if Packrat is running in Docker and the
Stable Diffusion instance is running directly on the host (not itself containerized), point
Settings → AI Enhancement → URL at `http://host.docker.internal:<port>` rather than
`http://127.0.0.1:<port>` or `http://localhost:<port>`, which resolve to the *container* from
inside it. `host.docker.internal` works out of the box on Docker Desktop (Windows/Mac); on Linux
hosts, add an `extra_hosts` entry to [`docker/docker-compose.yml`](../docker/docker-compose.yml)
(same pattern as the commented Jellyfin example there).

### Starting Stable Diffusion from Packrat

Packrat can't run the WebUI's `.bat` from inside its container, but
[`tools/sd-launcher`](../tools/sd-launcher/README.md) — a tiny standard-library Python service you run
on the Stable Diffusion machine — can. Its `setup.ps1` generates a token, makes it start at log on,
and prints the `PACKRAT_ACTION_*` lines that add **Start/Stop Stable Diffusion** to the sidebar's
**Actions** menu. See "Host actions" in [`FEATURES.md`](FEATURES.md) for the variables.
