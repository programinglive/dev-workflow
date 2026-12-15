# Sentry access for the managed MCP

## Where the credential lives

`opencode.json` passes `DEVWF_SENTRY_CONFIG` pointing at

```
%LOCALAPPDATA%\ProgramingLive\DevWorkflowSecrets\sentry.env
```

The MCP reads `SENTRY_ORG`, `SENTRY_HOST` and `SENTRY_ACCESS_TOKEN` from that
file. The file is owner-only (`icacls /inheritance:r`) and is never committed.

## The token

Created 2026-12-09 through a manual browser login, permanent (no expiry), with
the least scopes the MCP needs:

| Permission | Level | Why |
|---|---|---|
| Project | Read | list projects and their slugs |
| Issue & Event | Read & Write | list issues and resolve/ignore them |
| Organization | Read | read the org and its issue index |

Everything else stays **No Access**: no Release, Team, Member, Alerts or User
Preference rights. The previous token had expired and the API answered 403,
which is why an inventory could fail mid-run.

## Verification

With the new token, `inventory_sentry_issues` reports
`complete: true, projectCount: 8, issueCount: 0` for `programinglive`.

## Rotating it

Create a new token at `https://sentry.io/settings/account/api/auth-tokens/` with
the same three permissions, replace the `SENTRY_ACCESS_TOKEN` line, and restart
the MCP so it re-reads the file. Revoke the old token only after the new one
answers 200 on `GET /api/0/organizations/programinglive/`.

## What not to do

Do not paste the token into a chat, a commit, a CI variable or a repository
file. The MCP registers it as a runtime secret, but a copy outside that file
loses that protection.
