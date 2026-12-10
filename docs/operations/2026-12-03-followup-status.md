# 3.4.0 follow-up status (2026-12-03)

- Release notes extractor fixed in PR #152: falls back to CHANGELOG and accepts linked headings.
- Paired devices persist as SHA-256 hashes in `DEVWF_PAIRING_STORE` and survive a restart (PR #153).
- Device list/revoke endpoints added in PR #154; production monitor deployed and smoke-tested.
- macOS self-hosted runner registered (`self-hosted, X64, macOS, devwf-mac`); PR #155 adds the macOS CI leg.
- Open items: POSIX-only tests must be ported before a Windows CI leg; the Android APK builds through `workflow_dispatch`.
