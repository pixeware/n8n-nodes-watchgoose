# Changelog

All notable changes to `n8n-nodes-watchgoose` are documented in this file.

## [0.1.0] - 2026-12-15

### Added
- `Watchgoose` node (`usableAsTool: true`) supporting `Check` (`Create`, `Create or Update`, `Delete`, `Get`, `Get Flips`, `Get Many`, `Get Pings`, `Pause`, `Resume`, `Update`), `Ping` (`Send` with `Success`, `Start Timer`, `Failure`, `Log Only`, and `Exit Status`), and `Channel` (`Get Many`).
- `Watchgoose Trigger` polling trigger node supporting `Check Status Flipped` and `Check Unhealthy (Down or Late)`.
- `Watchgoose API` credential with built-in `/api/v3/checks/` connection test.
