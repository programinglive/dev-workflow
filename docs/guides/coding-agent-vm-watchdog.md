# Coding-Agent VM Watchdog and Local Monitor

> **Retired / Paused since 2026-12-10.** The GCE pilot VM `zettly-coding-agent-1` and all its supporting GCP resources in `phrasal-ground-377312` (`zettly-agent-vpc`, `zettly-agent-subnet`, `zettly-agent-nat`, `zettly-agent-router`, `zettly-agent-allow-iap-ssh`, WIF pool `zettly-agent-github`, custom role `zettlyAgentReleaseDeployer`, service accounts, and `zettly-agent-*` secrets) were **permanently deleted** on 2026-12-10 while the owner redesigns the automated-development concept. Do not run `npm run agent-monitor` or SSH to `zettly-coding-agent-1`. This guide and `scripts/zettly-agent-monitor.mjs` remain for historical reference until a new worker host is provisioned.

Fail-fast detection for the former Zettly outbound coding-agent worker on
`zettly-coding-agent-1` (GCP project `phrasal-ground-377312`).

## Why

The worker polls `POST /api/v1/coding-agent/claim` every 15 seconds. A bad
worker token, an expired model subscription, or an API timeout used to crash
the worker silently: systemd restarted it, but no alert was raised and the job
stayed in the queue. This guide documents the read-only detection layer added
without changing the Zettly application repository.

## VM-side watchdog

- Script: `/usr/local/bin/zettly-agent-watchdog.sh`
- Service unit: `/etc/systemd/system/zettly-agent-watchdog.service`
- Timer: `/etc/systemd/system/zettly-agent-watchdog.timer` (every 30 seconds)

The watchdog writes structured JSON to `/var/log/zettly-agent-watchdog.json`:

```json
{
  "checked_at": "2026-11-29T11:04:19Z",
  "unit": "zettly-agent",
  "active": "active",
  "main_pid": "113734",
  "worker_uptime_seconds": "2",
  "recent_error_count": "0",
  "recent_restart_count": "0",
  "last_error": "",
  "healthy": true,
  "reasons": "none"
}
```

It checks the service state, recent restart count, and recent journal lines
containing `TimeoutError`, `HTTPError`, `Traceback`, `Main process exited`, or
`Failed with result`.

Verify manually:

```bash
gcloud compute ssh zettly-coding-agent-1 \
  --project=phrasal-ground-377312 --zone=asia-southeast2-a \
  --tunnel-through-iap --command='sudo -n cat /var/log/zettly-agent-watchdog.json'
```

## Local monitor CLI

Run from this repository:

```bash
node scripts/zettly-agent-monitor.mjs --text
# or
npm run agent-monitor -- --text
```

Exit code `0` means HEALTHY; non-zero means do not send more work to the VM.
JSON output is available without `--text`.

The monitor combines:
- VM watchdog health (read over `gcloud compute ssh`);
- coding-agent job counts from `prod_zettly` on `bw-server-clean` (read-only SQL).

A queue above two jobs is treated as unhealthy because a single worker
process handles one job at a time and shares one repository checkout.

## Alert delegation

The recurring check must be delegated to an isolated child, not to the main AI
session. The automation action uses `to: { subagent: "general" }`; each child
runs the monitor silently and creates a Zettly note only on transition to
UNHEALTHY:

```text
title: [HANDOVER] coding-agent VM unhealthy
tags: status:needs-handover, priority:q1
```

Never use a prompt automation without `to.subagent` for a high-frequency
monitor: it would consume the main session context every tick.

## Handover steps emitted on failure

1. Stop submitting new jobs to `zettly-coding-agent-1`.
2. Create a Zettly note tagged `status:needs-handover` with the job id and reason.
3. Remove `assigned:vm` from the Todo, add `assigned:local`, and let
   another fleet workstation pick it up.
4. Release the job lease by clearing its token hash and expiry timestamp before
   local work starts.

## Reversibility

VM files: the watchdog script and two systemd units were added; nothing was
removed. The timer can be stopped with
`sudo systemctl disable --now zettly-agent-watchdog.timer`.
The local CLI changes are additive and documentation-only apart from the new
script and tests.
