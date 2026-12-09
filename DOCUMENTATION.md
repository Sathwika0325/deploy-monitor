# Deploy Monitor — Complete Technical Documentation

## Overview

A **zero-dependency, GitHub-native deployment monitoring system** that watches 17 serverless/CDK
repositories in the `collaterate` GitHub organization and:

1. Sends a **private Slack DM** when new successful deployments are detected
2. Sends **🔴 failure alerts** to `#deploy-dashboard-channel` when deploys fail
3. Sends **⚠️ staleness alerts** when a repo crosses 30 days without a deploy
4. Serves a **live dark-themed dashboard** at https://sathwika0325.github.io/deploy-monitor/

Runs entirely on GitHub Actions (no AWS, no servers, no local machine required).

---

## Architecture

```
┌─────────────────────────────────────────────────────────────────────────┐
│  GitHub Actions cron (daily 8AM CT) or manual trigger                    │
│                                                                          │
│  ┌────────────────────────────────────────────────────────────────────┐  │
│  │ 1. CHECKOUT repo (state.json = last-seen run IDs)                  │  │
│  │                                                                    │  │
│  │ 2. RUN check-deploys.js:                                           │  │
│  │    For each of 17 repos:                                           │  │
│  │      ├─ GET /workflows/{name}/runs?status=success (find new)       │  │
│  │      ├─ GET /workflows/{name}/runs?status=failure (find failures)  │  │
│  │      ├─ Compare against state.json                                 │  │
│  │      ├─ Check staleness threshold (30 days)                        │  │
│  │      └─ Update state.json                                          │  │
│  │                                                                    │  │
│  │ 3. NOTIFY:                                                         │  │
│  │    ├─ New successes → Slack DM to you (U09G309NEQL)               │  │
│  │    ├─ New failures → #deploy-dashboard-channel (C0BS6F600BW)      │  │
│  │    └─ Staleness crossings → #deploy-dashboard-channel             │  │
│  │                                                                    │  │
│  │ 4. COMMIT state.json back to repo                                  │  │
│  └────────────────────────────────────────────────────────────────────┘  │
└─────────────────────────────────────────────────────────────────────────┘

Live Dashboard (GitHub Pages):
  • Reads repos.json + state.json from repo on every page load
  • No server needed — purely client-side JavaScript
  • Shows freshness badges, failure indicators, search, modal repo list
  • URL: https://sathwika0325.github.io/deploy-monitor/
```

---

## Alert Types & Routing

| Alert | Trigger | Destination | Frequency |
|-------|---------|-------------|-----------|
| 🚀 Success | New successful workflow run detected | Slack DM (private, only you) | Every run |
| 🔴 Failure | New failed workflow run detected | #deploy-dashboard-channel | Every run (new only) |
| ⚠️ Staleness | Repo crosses 30-day threshold | #deploy-dashboard-channel | Once per crossing |

### Duplicate Prevention

- **Successes:** Tracked via `lastRunId` — only runs with ID higher than stored are reported
- **Failures:** Tracked via `lastFailedRunId` — same logic
- **Staleness:** Tracked via `wasStaleNotified` flag — set to true on first alert, reset when repo deploys again

---

## Monitored Repositories (17)

| # | Repository | Workflow File | Type |
|---|---|---|---|
| 1 | sls-admin-by-request | aws-deploy.yml | CDK |
| 2 | sls-supplier-service | aws-deploy.yml | CDK |
| 3 | sls-file-manager | aws-deploy.yml | CDK |
| 4 | sls-loyalty-system | aws-deploy.yml | CDK |
| 5 | sls-instant-proof-service | aws-deploy.yml | CDK |
| 6 | instant-proof-ui | aws.yml | CDK |
| 7 | sls-event-handler | aws-deploy.yml | CDK |
| 8 | sls-site-service | aws_deploy.yml | CDK |
| 9 | bit-os | aws-deploy.yml | CDK |
| 10 | ledger-batch-page-custom-element | CI.yml | CDK |
| 11 | ledger-template-ui | CI.yml | Serverless |
| 12 | sls-order-pricing-ui | CI.yml | Serverless |
| 13 | order-detail-shipping-ui | CI.yml | Serverless |
| 14 | sls-api-token-validator | deploy.yml | Serverless |
| 15 | sls-ledger-automation | deploy.yml | Serverless |
| 16 | sls-order-shipments-api | deploy.yml | Serverless |
| 17 | sls-ledger-api | deploy.yml | Serverless |

**Note:** The collaterate org has 55+ repos with deploy workflows, but only 17 are
accessible to the monitoring account (Sathwika0325) due to team-based repository
permissions. Additional repos can be added if access is granted.

---

## State Tracking (`state.json`)

Each repo has the following fields:

| Field | Type | Purpose |
|-------|------|---------|
| `lastRunId` | number | Last successful run ID seen (prevents duplicate success alerts) |
| `lastChecked` | ISO string | Timestamp of last successful deploy (used for freshness) |
| `lastFailedRunId` | number | Last failed run ID seen (prevents duplicate failure alerts) |
| `lastFailedAt` | ISO string | Timestamp of last failure (shown on dashboard) |
| `wasStaleNotified` | boolean | Prevents repeat staleness alerts (resets on new deploy) |

---

## Live Dashboard Features

**URL:** https://sathwika0325.github.io/deploy-monitor/

- **Dark modern UI** with gradient accents
- **KPI stats bar** — clickable (Fresh / Stale / Old counts)
- **Click "Repos Monitored"** → modal popup with full repo list + search filter
- **Search bar** to filter cards by repo name
- **Color-coded badges:**
  - 🟢 Fresh (deployed < 7 days ago)
  - 🟡 Stale (7-30 days)
  - 🔴 Old (> 30 days)
  - ⚠️ Failing (latest failure newer than latest success)
- **🆕 tags** on repos that just failed or just went stale (within 24h)
- **Last failure timestamp** shown on failing repo cards
- **Direct links** to GitHub Actions runs
- **Auto-updates** — reads state.json live from repo on every page load

The dashboard is a static HTML file served via GitHub Pages. It is NOT
overwritten by the workflow — only state.json is updated.

---

## File Structure

```
deploy-monitor/
├── .github/workflows/
│   └── deploy-monitor.yml     ← Daily cron + manual trigger
├── docs/
│   └── index.html             ← Live dashboard (GitHub Pages, NOT auto-generated)
├── check-deploys.js           ← Main script: success/failure/staleness detection + Slack
├── repos.json                 ← Config: 17 repos + workflow filenames
├── state.json                 ← State: auto-updated by workflow runs
├── README.md                  ← Quick-start guide
└── DOCUMENTATION.md           ← This file
```

---

## Setup & Secrets

### GitHub Secrets (in Sathwika0325/deploy-monitor repo)

| Secret | Purpose |
|--------|---------|
| `DEPLOY_MONITOR_PAT` | Classic PAT with `repo` scope (from Sathwika0325 account) |
| `SLACK_BOT_TOKEN` | Slack Bot OAuth Token (`xoxb-...`) with `chat:write` scope |

### Slack Configuration

- **Bot name:** Deploy Monitor
- **DM recipient:** U09G309NEQL (Sathwika)
- **Alert channel:** C0BS6F600BW (#deploy-dashboard-channel)
- **Required:** Bot must be invited to the channel (`/invite @Deploy Monitor`)

### GitHub Pages

- **Source:** `/docs` folder on `master` branch
- **URL:** https://sathwika0325.github.io/deploy-monitor/
- **Important:** The workflow does NOT modify `docs/index.html` — only `state.json`

---

## Manual Operations

### Trigger a check immediately
```bash
gh workflow run deploy-monitor.yml --repo Sathwika0325/deploy-monitor --ref master
```

### Reset state (force re-detection of all deploys)
```bash
cd deploy-monitor
echo '{}' > state.json
git add state.json
git commit -m "reset state"
git push
# Then trigger a run
```

### Add a new repo to monitor
Edit `repos.json`:
```json
{ "name": "my-new-repo", "workflow": "aws-deploy.yml" }
```
Find the workflow filename by checking `.github/workflows/` in that repo.

### Change check frequency
Edit the cron in `.github/workflows/deploy-monitor.yml`:
- Daily 8AM CT: `0 13 * * *` (current)
- Every 6 hours: `0 */6 * * *`
- Twice daily: `0 13,22 * * *`

---

## Troubleshooting

| Problem | Cause | Fix |
|---------|-------|-----|
| All repos show 404 | PAT expired or wrong account | Create new classic token from org member account |
| Some repos 404, others work | No access to those repos | Request team access or remove from repos.json |
| Slack DM not received | Bot token expired/revoked | Regenerate in api.slack.com/apps, update secret |
| Channel alert fails "channel_not_found" | Bot not invited to channel | Type `/invite @Deploy Monitor` in channel |
| Dashboard shows old data | Waiting for next run | Trigger manually or wait for daily cron |
| Dashboard overwritten to basic HTML | generate-dashboard.js running | Remove that step from workflow (already done) |
| "Infinity days" in staleness alert | Repo has no successful deploy recorded | Normal for first run or repos with no access |

---

## Security & Privacy

| Component | Visibility |
|-----------|-----------|
| This repo (Sathwika0325/deploy-monitor) | Public |
| GitHub PAT | Stored as encrypted repo secret |
| Slack Bot Token | Stored as encrypted repo secret |
| Success DM notifications | Only you can see |
| Channel alerts | Anyone in #deploy-dashboard-channel |
| Dashboard | Public (anyone with URL) |
| Source code | Public (anyone can see) |

**Do not** put tokens, passwords, or sensitive data in the code — the repo is public.

---

*Last updated: August 23, 2026*
*Created by: Naga Sathwika*
