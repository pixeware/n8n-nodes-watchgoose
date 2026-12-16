# Changelog

All notable changes to `n8n-nodes-watchgoose` are documented in this file.

## [0.1.0] - 2026-12-15

### Added
- `Watchgoose` node (`usableAsTool: true`) supporting `Check` (`Create`, `Create or Update`, `Delete`, `Get`, `Get Flips`, `Get Many`, `Get Ping Body`, `Get Pings`, `Pause`, `Resume`, `Update`), `Ping` (`Send` with `Success`, `Start Timer`, `Failure`, `Log Only`, and `Exit Status`), and `Channel` (`Get Many`), emitting non-secret 40-character `unique_key` identifiers instead of capability UUIDs.
- `Watchgoose Trigger` polling trigger node (`1` API request per poll) supporting `Check Status Changed` and `Check Unhealthy (Down or Late)`.
- `Watchgoose API` credential with built-in `/api/v3/checks/` connection test.
