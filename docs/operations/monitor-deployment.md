# Monitor deployment and Session Reaper rollout

**Status:** procedure ready; every step below is a production mutation and needs
its own explicit owner approval. CI never performs any of it.

CI verifies the code and then prints a notice. A green CI run means "the commit
is verified", never "production was changed".

## 0. Facts this procedure depends on

| Item | Value |
|---|---|
| Monitor host | `bw-tools` (`monitor-host.example`) |
| Service | `devwf-monitor.service` |
| Deploy directory | `/opt/devwf-monitor` (root-owned) |
| Environment file | `/etc/devwf-monitor.env` (root, mode 600) |
| **Entrypoint** | `/usr/bin/env node /opt/devwf-monitor/monitor.cjs` |
| Listen address | `monitor-host.example:3100` (Tailscale only) |
| Database | `db-host.example:5432/devwf_monitor` (PostgreSQL 16, ~11 MB) |
| Runner user | `dhika`, with `sudo` |

The repository ships `monitor-server/dashboard.cjs`; the unit runs
`monitor.cjs`. The deployment copies the file to **both** names. Deploying only
`dashboard.cjs` leaves the running service on the old code.

## 1. Backup (mandatory before any write)

```bash
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
sudo -n sh -c '. /dev/null; set -a; while IFS= read -r line; do
  case "$line" in \#*|"") continue;; esac
  key=${line%%=*}; val=${line#*=}; export "$key=$val"; done < /etc/devwf-monitor.env
  pg_dump "$DATABASE_URL" | gzip -9 > /var/backups/devwf_monitor_$STAMP.sql.gz'
sudo -n sha256sum /var/backups/devwf_monitor_$STAMP.sql.gz
sudo -n gzip -t /var/backups/devwf_monitor_$STAMP.sql.gz && echo "gzip ok"
sudo -n cp -a /opt/devwf-monitor /var/backups/devwf-monitor_$STAMP
```

Record the path, size and sha256 in the task before the first write. Copy the
archive off the host. Never `source /etc/devwf-monitor.env`: it contains values
with spaces (`IDLE_TTL=30 minutes`) and sourcing runs `minutes` as a command.

## 2. Migration 005 (additive)

```bash
sudo -n sh -c 'set -a; while IFS= read -r line; do
  case "$line" in \#*|"") continue;; esac
  key=${line%%=*}; val=${line#*=}; export "$key=$val"; done < /etc/devwf-monitor.env
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f /opt/devwf-monitor/migrations/005-reaper-owner.sql'
```

The migration is `ADD COLUMN IF NOT EXISTS` with defaults, so it is idempotent
and safe to re-run. It adds `owner_started_at`, `owner_executable`,
`lease_owner`, `lease_generation`, `lease_fencing_token`.

## 2b. Migration 006 (attestations)

```bash
sudo -n sh -c 'set -a; while IFS= read -r line; do
  case "$line" in \#*|"") continue;; esac
  key=${line%%=*}; val=${line#*=}; export "$key=$val"; done < /etc/devwf-monitor.env
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f /opt/devwf-monitor/migrations/006-reaper-attestation.sql'
```

Creates `reaper_attestations` with a unique `(machine, nonce)` index. Without it
the scheduler still runs, but it has no verified orphan evidence and archives
nothing.

## 3. Deploy the backend

```bash
cd /path/to/verified/checkout
sudo -n install -m 644 monitor-server/dashboard.cjs        /opt/devwf-monitor/dashboard.cjs
sudo -n install -m 644 monitor-server/dashboard.cjs        /opt/devwf-monitor/monitor.cjs
sudo -n install -m 644 monitor-server/session-upsert.cjs   /opt/devwf-monitor/session-upsert.cjs
sudo -n install -m 644 monitor-server/sessions-query.cjs   /opt/devwf-monitor/sessions-query.cjs
sudo -n install -m 644 monitor-server/reaper-query.cjs     /opt/devwf-monitor/reaper-query.cjs
sudo -n install -m 644 monitor-server/reaper-scheduler.cjs /opt/devwf-monitor/reaper-scheduler.cjs
sudo -n install -m 644 monitor-server/reaper-actions.cjs   /opt/devwf-monitor/reaper-actions.cjs
sudo -n install -m 644 monitor-server/reaper-attestation.cjs /opt/devwf-monitor/reaper-attestation.cjs
sudo -n install -m 644 monitor-server/session-reaper.js    /opt/devwf-monitor/session-reaper.js
sudo -n install -m 644 monitor-server/migrations/005-reaper-owner.sql /opt/devwf-monitor/migrations/005-reaper-owner.sql
sudo -n install -m 644 monitor-server/migrations/006-reaper-attestation.sql /opt/devwf-monitor/migrations/006-reaper-attestation.sql
```

`session-reaper.js` lives inside `monitor-server/` and is imported as
`./session-reaper.js`, so it is installed next to the entrypoint. It used to sit
at the repository root and be imported as `../session-reaper.js`, which resolved
to `/opt/session-reaper.js` — outside the deploy directory. That is why the first
deployment classified every session `UNKNOWN` until the file was copied by hand.

`scripts/verify-monitor-deployment.mjs` derives the full dependency closure from
`monitor.cjs`, following both `require('./x')` and `import('./x')`, so a missing
module is reported before the service restarts.

## 4. Credentials (per machine)

Do not use one shared secret. Write a JSON map, one entry per machine:

```bash
sudo -n sh -c 'umask 077; cat > /etc/devwf-monitor.env.d/reaper <<EOF
DEVWF_REAPER_SECRETS={"MMCH":"<32+ random>","HELLOWORLD":"<32+ random>","Mac":"<32+ random>"}
EOF'
```

Then add `EnvironmentFile=/etc/devwf-monitor.env.d/reaper` to the unit, or append
the single line to `/etc/devwf-monitor.env` (mode 600). Rotating one machine means
replacing one value and restarting; revoking one machine means deleting one key.
`DEVWF_REAPER_SECRET` remains supported as a single-machine fallback.

Leave `DEVWF_REAPER_DRY_RUN` unset for the canary.

## 5. Restart and verify

```bash
sudo -n systemctl restart devwf-monitor
sudo -n systemctl is-active devwf-monitor
node scripts/verify-monitor-deployment.mjs \
  --base-url http://monitor-host.example:3100 \
  --dir /opt/devwf-monitor \
  --env-file /etc/devwf-monitor.env \
  --machine MMCH \
  --db "$DATABASE_URL"
```

The verifier is read-only. It checks `/health`, the dependency closure, the
environment file, the privileged endpoint (unsigned 401, signed 200), the public
payload (no owner or lease field), and the migration columns.

## 6. Machine controllers

Install on each machine with that machine's own secret:

| Machine | OS | Secret key |
|---|---|---|
| MMCH | Windows | `MMCH` |
| HELLOWORLD | Windows | `HELLOWORLD` |
| Mac | macOS | `Mac` |

The controller is `scripts/reaper-controller.mjs`. It fetches the privileged
session list, re-verifies each session's process identity locally, and sends a
signed attestation for every session whose process is confirmed absent:

```bash
node scripts/reaper-controller.mjs --config ~/devwf-controller/config.json --dry-run
node scripts/reaper-controller.mjs --config ~/devwf-controller/config.json
```

The config file is JSON with `machine`, `secret` and `monitor`, mode 600.

The controller verifies PID + creation time + executable locally, refuses a
session from another machine (`REMOTE_SESSION_REFUSED`), and refuses a PID shared
by more than one session (`SHARED_PROCESS_REFUSED`). It never escalates to a
force kill and never releases a lease.

### Attestation contract

`POST /api/reaper/attest` accepts a signed attestation and stores it in
`reaper_attestations`. The monitor revalidates every bound field against its own
row before the scheduler may act:

- machine, project binding, PID, process creation time, executable;
- lease owner, generation and fencing token;
- `verifiedAt` inside a 15-minute window, and a single-use `nonce`.

A mismatch is a distinct rejection (`PID_CHANGED`, `LEASE_GENERATION_CHANGED`,
`MACHINE_MISMATCH`, `ATTESTATION_REPLAYED`, …) and the session is held as
`RECOVERY_REQUIRED`. The endpoint never accepts a client-supplied state label.

### Cross-project sessions

One AI client process can host several project bindings. Each binding is a
separate session row and gets its own attestation. Retiring a binding never
touches the process, and a live process produces no attestation at all.

## 7. Canary (read-only)

1. Keep `DEVWF_REAPER_DRY_RUN` unset.
2. Wait one scheduler interval (default 5 minutes) or run one cycle manually.
3. Confirm the dashboard shows `reaper:` states and that the 12 legacy rows
   without `owner_pid` are `RECOVERY_REQUIRED`.
4. Confirm active sessions are `ACTIVE` and no card was archived.
5. Confirm the Xiaomi Pad shows the same states.

## 8. Enable verified-orphan archival

Only after the canary passes and with explicit approval:

```bash
sudo -n sh -c 'printf "\nDEVWF_REAPER_DRY_RUN=0\n" >> /etc/devwf-monitor.env'
sudo -n systemctl restart devwf-monitor
```

Only a session with a valid controller attestation is archived, and archiving is
a `phase` update, never a delete. The archive statement repeats every identity
check, so a row that changed since the attestation is not archived.

Lease release is a separate compare-and-swap on owner + generation + fencing
token. When it loses the race the session is still archived but the lease is
reported unresolved (`LEASE_OWNERSHIP_CHANGED`) and the attestation outcome is
`archived_lease_unresolved` — the task is not presented as fully cleaned.

## 9. Rollback

```bash
sudo -n sh -c 'sed -i "/^DEVWF_REAPER_DRY_RUN=/d" /etc/devwf-monitor.env'
sudo -n cp -a /var/backups/devwf-monitor_<STAMP>/. /opt/devwf-monitor/
sudo -n systemctl restart devwf-monitor
```

The scheduler returns to observation. Migration 005 is additive and may stay; a
database restore is only needed if a write is proven wrong, and then it is
`gunzip -c /var/backups/devwf_monitor_<STAMP>.sql.gz | psql "$DATABASE_URL"`.

## 10. What this procedure never does

- It never terminates a process automatically.
- It never releases a lease without a matching owner, generation and fencing token.
- It never archives an ambiguous or active session.
- It never exposes a credential to a browser.
- It never runs from CI.

## 3.4.0 monitor authentication rollout (operator runbook)

This release changes monitor authentication. Every step is a production
mutation and needs explicit owner approval before it runs.

### Before the deploy

1. Take a full database backup and verify it: dump completes (`Dump completed`),
   gzip integrity passes, record size and sha256, copy the archive off the host.
2. Record the currently deployed version and the previous release directory so a
   rollback has a target.

### New environment variables (`/etc/devwf-monitor.env`, mode 600)

| Variable | Meaning | Safe default |
|---|---|---|
| `DEVWF_MONITOR_TOKEN` | Required for writes, for creating a pairing challenge and for `POST /api/session/close` | long random value; empty rejects every write |
| `HOST` | Bind address | `127.0.0.1` (loopback). Set `0.0.0.0` only when a tablet must reach it |
| `DEVWF_MOBILE_ORIGINS` | CORS allowlist for mobile routes | `http://127.0.0.1:3100,http://localhost:3100` |
| `DEVWF_SHARE_ORIGINS` | Origins allowed to create or revoke share links | `http://127.0.0.1:3100,http://localhost:3100` |

### Deploy and restart

1. Install the release into `/opt/devwf-monitor`.
2. `systemctl restart devwf-monitor`.
3. Confirm the unit is active and the log has no startup error.

### Smoke tests (replace `<host>` and `<token>`)

| Check | Command | Expected |
|---|---|---|
| Mobile route without a token | `curl -s -o /dev/null -w '%{http_code}' http://<host>:3100/api/v1/mobile/snapshot` | `401` |
| Mobile route with a paired token | `curl -s -o /dev/null -w '%{http_code}' -H 'Authorization: Bearer <deviceToken>' http://<host>:3100/api/v1/mobile/snapshot` | `200` |
| Challenge without the operator token | `curl -s -o /dev/null -w '%{http_code}' -X POST .../pair/challenge` | `401` |
| Session close with a spoofed Origin | `curl -s -o /dev/null -w '%{http_code}' -X POST -H 'Origin: http://127.0.0.1:3100' .../api/session/close` | `401` |
| Session close with the write token | same with `-H 'Authorization: Bearer <token>'` | `200` |

### Re-pair every companion

Paired devices live in monitor memory, so the restart invalidates them. Run
`devwf pair --url http://<host>:3100` with `DEVWF_MONITOR_TOKEN` exported, scan
the QR in the companion app, and repeat for each device. Use
`--scope governance:approve` only for a device that must approve governance
actions.

### Rollback

1. Stop the service, restore the previous release directory and its env file,
   start the service, and re-run the smoke tests.
2. If the database was migrated, restore the verified backup before starting the
   old version.
3. The previous release expects the old (weaker) auth, so treat rollback as a
   temporary state and re-apply the fix.

### Paired device storage

Device tokens are persisted as SHA-256 hashes with their metadata in
`$DEVWF_PAIRING_STORE` (default `~/.dev-workflow/paired-devices.json` for the
service user, mode 600). A monitor restart keeps every paired device; the raw
token is never written. To force every companion to pair again, delete that file
and restart. Back it up with the service directory if the device list matters.
