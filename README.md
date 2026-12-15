# n8n-nodes-watchgoose

Official [Watchgoose](https://watchgoose.com) community node package for [n8n](https://n8n.io).

Monitor cron jobs, scheduled n8n workflows, autonomous AI agents, and database backups with dead man's switch heartbeats—create and manage Simple interval, 5-field Cron, or systemd `OnCalendar` checks, send `/start`, `success`, `/fail`, `/log`, or numeric exit-status heartbeats, and trigger n8n incident workflows whenever a check flips status.

[n8n](https://n8n.io/) is a [fair-code licensed](https://docs.n8n.io/sustainable-use-license/) workflow automation platform.

- [Installation](#installation)
- [Nodes & Operations](#nodes--operations)
- [Credentials](#credentials)
- [Compatibility](#compatibility)
- [Usage Examples](#usage-examples)
- [Resources](#resources)

## Installation

Follow the [installation guide](https://docs.n8n.io/integrations/community-nodes/installation/) in the n8n community nodes documentation.

- **n8n Cloud & Self-Hosted (Verified Node Panel):** Search for **Watchgoose** in the `+` Nodes panel and click **Install**.
- **Self-Hosted Community Nodes:** Open **Settings → Community Nodes → Install** and enter `n8n-nodes-watchgoose`.

## Nodes & Operations

### 1. Watchgoose (`usableAsTool: true` for n8n AI Agents)

- **Check**
  - **Create** — Provision a Simple interval (`timeout` + `grace`) or Cron / systemd `OnCalendar` (`schedule` + `tz` + `grace`) check.
  - **Create or Update** — Idempotently upsert a check matched by `name`, `slug`, `tags`, or `timeout`.
  - **Delete** — Permanently delete a check and its history.
  - **Get** — Retrieve a single check's current status, schedule, grace time, and last/next ping timestamps.
  - **Get Flips** — Retrieve status flip (`up` / `down`) history for a check.
  - **Get Many** — List checks in the connected project with optional `tag`, `slug`, and `status` (`up`, `down`, `grace`, `paused`, `new`) filters.
  - **Get Pings** — Retrieve recent logged pings for a check.
  - **Pause** — Pause monitoring for a check during maintenance windows.
  - **Resume** — Resume monitoring for a paused check.
  - **Update** — Update an existing check's name, schedule, timeout, grace time, tags, channels, or description.
- **Ping**
  - **Send** — Send `Success`, `Start Timer (/start)`, `Failure (/fail)`, `Log Only (/log)`, or `Exit Status (0–255)` heartbeats (with optional 10 KB diagnostic log body and `rid` Run ID correlation), targeting a check directly from the project dropdown or via Project Ping Key + Slug.
- **Channel**
  - **Get Many** — List configured notification channels (Slack, PagerDuty, Discord, Email, Webhook, etc.) in the project.

> **Security by default:** Secret capability URLs (`ping_url`, `pause_url`, `resume_url`, `update_url`) are stripped from `Check` node outputs so raw ping secrets are never leaked into workflow execution logs or AI Agent context windows.

### 2. Watchgoose Trigger

- **Check Status Flipped** — Polls a single check or all checks in a project (with optional `tag` and `up`/`down` direction filters) and starts the workflow when a check transitions between `up` and `down`.
- **Check Unhealthy (Down or Late)** — Starts the workflow when a check enters `down` (or optionally `grace`) status.

## Credentials

1. Sign in to [Watchgoose](https://watchgoose.com) (the Free plan includes 10 checks with no credit card required).
2. Open **Project Settings → API Access**.
3. Create an **API Key**:
   - **Read-Write (`hcw_...`)** — Recommended; required for creating, updating, pausing/resuming, deleting, fetching logged pings, and sending pings by check selection.
   - **Read-Only (`hcr_...`)** — Supported for read-only inspection (`Check: Get`, `Check: Get Many`, `Check: Get Flips`, `Channel: Get Many`, and `Watchgoose Trigger`).
4. In n8n, create a **Watchgoose API** credential, paste your API key, and keep **Base URL** set to `https://watchgoose.com` (click **Save** to run the built-in credential check).

## Compatibility

- Tested against n8n `2.43.6+` (compatible with n8n `1.x` and `2.x` Nodes API v1).
- Zero external runtime dependencies; eligible for n8n Cloud & Verified Community Nodes (`strict: true`).

## Usage Examples

- **Measure scheduled workflow runtime and catch silent hangs:** Place **Watchgoose → Ping: Send (`Start Timer`)** right after your **Schedule Trigger**, and **Watchgoose → Ping: Send (`Success`)** at the end of the workflow.
- **Centralized failure reporting:** In an **Error Trigger** workflow, add **Watchgoose → Ping: Send (`Failure`)** with the sanitized error summary in **Diagnostic Log Body**.
- **AI Agent reliability tool:** Attach the **Watchgoose** node directly as a tool on an n8n **AI Agent** node so your agent can inspect `down`/`grace` checks, review recent status flips, or pause checks during maintenance.

## Resources

- [Watchgoose n8n Workflow Monitoring Guide](https://watchgoose.com/guides/n8n-workflow-monitoring/)
- [Watchgoose Management & Ping API Documentation](https://watchgoose.com/docs/api/)
- [Watchgoose MCP Server Documentation](https://watchgoose.com/docs/mcp/)
- [n8n Community Nodes Documentation](https://docs.n8n.io/integrations/community-nodes/)
