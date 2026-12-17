# n8n-nodes-watchgoose

Verified [Watchgoose](https://watchgoose.com) community node package for [n8n](https://n8n.io) (available on **n8n Cloud** and **self-hosted n8n**).

Monitor cron jobs, scheduled n8n workflows, autonomous AI agents, and database backups with dead man's switch heartbeats—create and manage Simple interval, 5-field Cron, or systemd `OnCalendar` checks, send `/start`, `success`, `/fail`, `/log`, or numeric exit-status heartbeats, and trigger n8n incident workflows when a check changes status.

[n8n](https://n8n.io/) is a [fair-code licensed](https://docs.n8n.io/sustainable-use-license/) workflow automation platform.

- [Installation](#installation)
- [Nodes & Operations](#nodes--operations)
- [Credentials](#credentials)
- [Compatibility](#compatibility)
- [Usage Examples](#usage-examples)
- [Resources](#resources)

## Installation

`n8n-nodes-watchgoose` is an **n8n Verified Community Node**:

- **n8n Cloud & Self-Hosted (Canvas Nodes Panel):** Make sure **Verified Community Nodes** are enabled in your n8n Admin Panel, open any workflow canvas, click **`+`**, search for **Watchgoose**, and click **Install**.
- **Self-Hosted n8n (Settings Panel):** Open **Settings → Community Nodes → Install** and enter `n8n-nodes-watchgoose` (see the [community nodes installation guide](https://docs.n8n.io/integrations/community-nodes/installation/)).

## Nodes & Operations

### 1. Watchgoose (`usableAsTool: true` for n8n AI Agents)

- **Check**
  - **Create** — Provision a Simple interval (`timeout` + `grace`) or Cron / systemd `OnCalendar` (`schedule` + `tz` + `grace`) check.
  - **Create or Update** — Idempotently upsert a check matched by `name`, `slug`, `tags`, `timeout`, or `grace`.
  - **Delete** — Permanently delete a check and its history.
  - **Get** — Retrieve a single check's current status, schedule, grace time, and last/next ping timestamps.
  - **Get Flips** — Retrieve retained status-change records (`up: 1` means the check became `up`; `up: 0` means the check left `up` to `down`, `paused`, or `new` after resume).
  - **Get Many** — List checks in the connected project with optional `tag`, `slug`, and `status` (`up`, `down`, `grace`, `paused`, `new`) filters.
  - **Get Ping Body** — Retrieve the plain-text diagnostic log body of a specific ping (`n`) without exposing the check's secret ping UUID.
  - **Get Pings** — Retrieve recent logged pings for a check (up to the account's plan retention limit; Watchgoose caps a single response at the 1,000 most recent pings).
  - **Pause** — Pause monitoring for a check during maintenance windows.
  - **Resume** — Resume monitoring for a paused check.
  - **Update** — Update an existing check's name, schedule, timeout, grace time, tags, channels, or description.
- **Ping**
  - **Send** — Send `Success`, `Start Timer (/start)`, `Failure (/fail)`, `Log Only (/log)`, or `Exit Status (0–255)` heartbeats (with optional 10 KB diagnostic log body and `rid` Run ID correlation), targeting a check directly from the project dropdown or via Project Ping Key + Slug.
- **Channel**
  - **Get Many** — List configured notification channels (Slack, PagerDuty, Discord, Email, Webhook, etc.) in the project.

> **Capability-secret hygiene:** In Watchgoose, a check's 36-character UUID allows unauthenticated pinging at `/ping/<uuid>`. All node outputs, check pickers, and trigger payloads omit check UUIDs and URLs containing them (`ping_url`, `pause_url`, `resume_url`, `update_url`, `body_url`, and `badge_url`), exposing Watchgoose's non-secret 40-character `unique_key` and `/cloaked/<unique_key>/` dashboard URL instead (matching the Watchgoose MCP server).

### 2. Watchgoose Trigger

- **Check Status Changed** — Polls live check status (`1` API request per poll, whether watching a single check or all checks in a project) and triggers when an observed status transitions (`Down or Recovered to Up`, `Down Only`, `Up (Recovered From Down) Only`, or `All Status Changes` across `up`, `down`, `grace`, `paused`, and `new`).
- **Check Unhealthy (Down or Late)** — Polls project checks (`1` API request per poll) and starts the workflow when a check enters `down` (or optionally `grace`) status.

> **Polling vs. instant push:** Because `Watchgoose Trigger` compares check statuses across polling intervals, a transient outage that goes `down` and recovers back to `up` inside the same poll interval will not be observed by polling. For instant push delivery of every `down` and `up` alert without polling, add a **Webhook** integration in Watchgoose pointing to an n8n **Webhook** trigger node.

## Credentials

1. Sign in to [Watchgoose](https://watchgoose.com) (the Free plan includes 10 checks with no credit card required).
2. Open **Project Settings → API Access**.
3. Create an **API Key**:
   - **Read-Write (`hcw_...`)** — Recommended; required for creating, updating, pausing/resuming, and deleting checks, listing channels, fetching logged pings and ping bodies, and sending pings by check selection.
   - **Read-Only (`hcr_...`)** — Supported for read-only check inspection (`Check: Get`, `Check: Get Many`, `Check: Get Flips`, and `Watchgoose Trigger`).
4. In n8n, create a **Watchgoose API** credential, paste your API key, and keep **Base URL** set to `https://watchgoose.com` (click **Save** to run the built-in credential check).

## Compatibility

- Tested against n8n `2.43.6+` (compatible with n8n `1.x` and `2.x` Nodes API v1).
- Zero external runtime dependencies; built with `@n8n/node-cli` (`strict: true`).

## Usage Examples

- **Measure scheduled workflow runtime and catch silent hangs:** Place **Watchgoose → Ping: Send (`Start Timer`)** right after your **Schedule Trigger**, and **Watchgoose → Ping: Send (`Success`)** at the end of the workflow.
- **Centralized failure reporting:** In an **Error Trigger** workflow, add **Watchgoose → Ping: Send (`Failure`)** with the sanitized error summary in **Diagnostic Log Body**.
- **AI Agent reliability tool:** Attach the **Watchgoose** node directly as a tool on an n8n **AI Agent** node so your agent can inspect `down`/`grace` checks, read recent diagnostic ping bodies, review status-change history, or pause checks during maintenance without exposing ping UUID secrets.

## Resources

- [Watchgoose Management & Ping API Documentation](https://watchgoose.com/docs/api/)
- [Watchgoose n8n Schedule Monitoring Guide](https://watchgoose.com/guides/n8n-workflow-not-triggering/)
- [Watchgoose MCP Server Documentation](https://watchgoose.com/docs/mcp/)
- [n8n Community Nodes Documentation](https://docs.n8n.io/integrations/community-nodes/)
