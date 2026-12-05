# Operations

Running and maintaining a Packrat instance: security settings, recovery commands and rolling back an
update. For environment variables see [`configuration.md`](configuration.md).

## Security and admin commands

Login failures are rate-limited (delays only, never a permanent lock) and two-factor auth (TOTP) is
optional in Settings → Account — see [`FEATURES.md`](FEATURES.md). Environment variables:

- `TRUSTED_PROXIES` — comma-separated IPs/CIDRs of reverse proxies whose `X-Forwarded-For` is
  believed. Default: none, so the connection's own address is used. Under Docker Desktop on
  Windows/macOS the container may see every client as one address, so per-IP limits then act like
  global ones.
- `PACKRAT_SECRET_KEY` — key that encrypts 2FA secrets. Default: an auto-generated key file
  `packrat-secret.key` next to the database (in the data volume). If it's lost, 2FA can't verify;
  `--disable-2fa` fixes that.

Two recovery commands run on the host (in Docker via `docker exec`; `-it` is required for the
password prompt). Both also sign out every session, and neither needs the 2FA key:

```bash
docker exec -it <container> /app/packrat --reset-password     # prompts for the new password twice
echo 'new-password' | docker exec -i <container> /app/packrat --reset-password --password-stdin
docker exec <container> /app/packrat --disable-2fa            # clears the secret and recovery codes
```

A new password must be 8 characters to 72 bytes long (bcrypt's limit; a longer one is refused, not
truncated). The password is never accepted as a command-line argument. Natively, run
`packrat --reset-password` (or `go run ./cmd/server --reset-password`) with the same environment as
the server.

## Rolling back an update

Before it applies pending database migrations, Packrat saves a copy of the database to
`<BACKUPS_ROOT>/pre-migration/packrat-pre-migration-v<from>-to-v<to>.db` (default
`data/backups/pre-migration/`), where `<from>` is the schema version before the update. A new
install, or an update with no new migrations, makes none; the newest 5 are kept. These are not
the Backup tab's backups (they are not listed there and do not count toward its retention) and are
whole SQLite databases, so they contain password hashes and encrypted secrets (the folder and files
are owner-only). If the copy cannot be made the server refuses to start *before* changing anything;
fix the cause (disk space, permissions on the backups folder) or set `SKIP_PRE_MIGRATION_BACKUP=true`.

To go back to an older image after an update:

1. Stop the container.
2. Pick the newest `packrat-pre-migration-v<from>-to-v<to>.db` whose `<from>` matches the schema
   version of the older image you want (the file with the lowest `<from>` that is at or above it,
   if you skipped versions: it holds the data as of just before that update).
3. Copy it over `data/db/packrat.db`, and delete `packrat.db-wal` and `packrat.db-shm` next to it.
4. Start the OLDER image.

Anything done after the update (downloads, settings) is lost with the copy. `packrat-secret.key`
is not part of the copy and is unchanged by migrations: leave it where it is.
