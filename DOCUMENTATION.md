# Deploy Monitor — Complete Technical Documentation

## Overview

This is a **zero-dependency, GitHub-native deployment monitoring system** that watches 55 serverless/CDK repositories in the `collaterate` GitHub organization and sends a private Slack DM whenever a new successful deployment is detected.

It runs entirely on GitHub Actions (no AWS, no servers, no local machine required), checks once daily, and tracks state to prevent duplicate notifications.

---

## Table of Contents

1. [Monitored Repositories](#monitored-repositories)
2. [Architecture & Flow](#architecture--flow)
3. [File Structure](#file-structure)
4. [How Each Component Works](#how-each-component-works)
5. [Setup Guide (Step-by-Step)](#setup-guide-step-by-step)
6. [How to Customize](#how-to-customize)
7. [Technical Deep Dive](#technical-deep-dive)
8. [FAQ & Troubleshooting](#faq--troubleshooting)

---

## Monitored Repositories

### CDK Deploy Repos (46 repos)

These use `cdk deploy` (AWS CDK) in their GitHub Actions workflows:

| # | Repository | Workflow File |
|---|---|---|
| 1 | pace-portal | CI.yml |
| 2 | sls-admin-by-request | aws-deploy.yml |
| 3 | sls-api-router | aws-deploy.yml |
| 4 | sls-supplier-service | aws-deploy.yml |
| 5 | sls-file-manager | aws-deploy.yml |
| 6 | sls-ai-chatbot | aws-deploy.yml |
| 7 | sls-pdp-product-configuration | aws-deploy.yml |
| 8 | sls-job-router | aws-deploy.yml |
| 9 | po-dashboard | CI.yml |
| 10 | sls-product-feed | aws-deploy.yml |
| 11 | gutenberg-custom-element | CI.yml |
| 12 | sls-loyalty-system | aws-deploy.yml |
| 13 | smartpress-ai-app | aws.yml |
| 14 | smartpress-brochure-page-custom-element | CI.yml |
| 15 | sls-db-proxy-test | aws-deploy.yml |
| 16 | sls-instant-proof-service | aws-deploy.yml |
| 17 | collaterate-ui-library | aws.yml |
| 18 | instant-proof-ui | aws.yml |
| 19 | sls-event-handler | aws-deploy.yml |
| 20 | kohler-form-data-collector | deploy.yml |
| 21 | sls-smartpress-agent | deploy.yml |
| 22 | sls-site-service | aws_deploy.yml |
| 23 | sls-job-visuals | aws-deploy.yml |
| 24 | jitbit-retry-relay | aws-deploy.yml |
| 25 | sls-product-discovery | aws-deploy.yml |
| 26 | bit-os | aws-deploy.yml |
| 27 | sls-hubspot-integration | aws-deploy.yml |
| 28 | sls-download-tracker | aws-deploy.yml |
| 29 | collaterate-producer-2 | aws-deploy.yml |
| 30 | mac-app-registry | aws-deploy.yml |
| 31 | postflight-telemetry | aws-deploy.yml |
| 32 | collaterate-secure-storage | aws-deploy.yml |
| 33 | ledger-batch-page-custom-element | CI.yml |
| 34 | sls-jwt-authorizer | aws-deploy.yml |
| 35 | sls-ab-testing | aws-deploy.yml |
| 36 | sls-collaterate-api-auth | aws-deploy.yml |
| 37 | sls-fairview-img-analyzer | aws-deploy.yml |
| 38 | dna-data-catalog | deploy.yml |
| 39 | sls-sku-central | aws-deploy.yml |
| 40 | dynamic-event-bus | aws-deploy.yml |
| 41 | smartpress-mcp-server | deploy.yml |
| 42 | sls-intl-shipping-hts-service | aws-deploy.yml |
| 43 | tbg-te-mcp-server | deploy.yml |
| 44 | sls-assets-information | aws-deploy.yml |
| 45 | sls-smartpress-assets-manager | aws-deploy.yml |
| 46 | sls-shopify-integration | aws-deploy.yml |

### Serverless Framework Repos (9 repos)

These use `sls deploy` (Serverless Framework) in their GitHub Actions workflows:

| # | Repository | Workflow File |
|---|---|---|
| 47 | collaterate-ip-blocking | main.yml |
| 48 | ledger-template-ui | CI.yml |
| 49 | sls-order-pricing-ui | CI.yml |
| 50 | order-detail-shipping-ui | CI.yml |
| 51 | collaterate-monitoring-reports | main.yml |
| 52 | sls-api-token-validator | deploy.yml |
| 53 | sls-ledger-automation | deploy.yml |
| 54 | sls-order-shipments-api | deploy.yml |
| 55 | sls-ledger-api | deploy.yml |

---

## Architecture & Flow

```
┌─────────────────────────────────────────────────────────────────────────┐
│                    GitHub Actions (Scheduled Daily)                       │
│                                                                          │
│  ┌────────────────────────────────────────────────────────────────────┐  │
│  │                                                                    │  │
│  │  1. CHECKOUT                                                       │  │
│  │     Pull repo including state.json (last-seen deploy run IDs)      │  │
│  │                                                                    │  │
│  │  2. RUN check-deploys.js                                           │  │
│  │     For each of 55 repos:                                          │  │
│  │       ├─ GET /repos/collaterate/{repo}/actions/workflows/          │  │
│  │       │       {workflow}/runs?status=success                       │  │
│  │       ├─ Compare latest run ID vs state.json                       │  │
│  │       ├─ If new → add to notification list                         │  │
│  │       └─ Update state.json with new run ID                         │  │
│  │                                                                    │  │
│  │  3. NOTIFY                                                         │  │
│  │     If new deploys found:                                          │  │
│  │       └─ POST to Slack API → DM to your user ID only              │  │
│  │                                                                    │  │
│  │  4. COMMIT STATE                                                   │  │
│  │     git add state.json → commit → push                            │  │
│  │     (persists progress for next run)                               │  │
│  │                                                                    │  │
│  └────────────────────────────────────────────────────────────────────┘  │
└─────────────────────────────────────────────────────────────────────────┘

External APIs used:
  • GitHub REST API (actions:read) — fetch workflow run status
  • Slack Web API (chat:write) — send DM
```

### Data Flow Diagram

```
repos.json ─────────┐
(55 repos + workflow │
 file names)         │
                     ▼
              ┌──────────────┐      GitHub API
              │              │◄────────────────── GET /actions/workflows/.../runs
              │ check-deploys│                    (for each repo)
              │    .js       │
              │              │────────────────── POST chat.postMessage
              └──────┬───────┘      Slack API    (DM to U05PV4J1C3D)
                     │
                     ▼
              state.json
              (persisted via git commit)
```

---

## File Structure

```
deploy-monitor/
├── .github/
│   └── workflows/
│       └── deploy-monitor.yml    ← GitHub Actions cron schedule
├── .gitignore
├── check-deploys.js              ← Main script (Node.js 20, zero deps)
├── repos.json                    ← Config: which repos + workflow files to monitor
├── state.json                    ← State: last-seen run ID per repo (auto-updated)
├── README.md                     ← Quick-start guide
└── DOCUMENTATION.md              ← This file
```

---

## How Each Component Works

### 1. `repos.json` — Configuration

A JSON file listing every repo to monitor, with the exact workflow filename that performs the deploy:

```json
{
  "owner": "collaterate",
  "repos": [
    { "name": "sls-pdp-product-configuration", "workflow": "aws-deploy.yml" },
    { "name": "sls-ledger-api", "workflow": "deploy.yml" }
  ]
}
```

**Why the workflow file is specified per-repo:** Different repos use different workflow filenames (`aws-deploy.yml`, `CI.yml`, `deploy.yml`, `main.yml`, `aws.yml`, `aws_deploy.yml`). This was discovered by scanning all workflow files across the org for `cdk deploy` or `sls deploy` commands.

### 2. `state.json` — Duplicate Prevention

After each run, the script saves the highest (most recent) successful run ID it saw per repo:

```json
{
  "sls-pdp-product-configuration": {
    "lastRunId": 32531576507,
    "lastChecked": "2026-08-22T11:01:45.123Z"
  }
}
```

On the next run, it only reports runs with an ID *higher* than `lastRunId`. Since GitHub run IDs are monotonically increasing, this guarantees no duplicates.

**Persistence:** This file is committed back to the repo by the GitHub Actions workflow after each run. This means state survives across workflow executions indefinitely.

### 3. `check-deploys.js` — The Core Logic

A Node.js script (zero external dependencies — uses Node 20 built-in `fetch`):

**What it does:**
1. Reads `repos.json` for the list of repos and their workflow files
2. Reads `state.json` for last-seen run IDs
3. For each repo, calls: `GET https://api.github.com/repos/collaterate/{repo}/actions/workflows/{workflow}/runs?status=success&per_page=5&exclude_pull_requests=true`
4. Compares the latest successful run ID against state
5. Collects all new runs into a list
6. If any new runs found → formats a Slack message and sends a DM
7. Saves updated state to `state.json`

**Error handling:** If a repo errors (e.g., workflow renamed, repo archived), it logs the error and continues checking other repos. One failure doesn't block the rest.

**First run behavior:** When `state.json` is empty, it only reports the *single most recent* deploy per repo (not the entire history).

### 4. `.github/workflows/deploy-monitor.yml` — The Schedule

```yaml
on:
  schedule:
    - cron: "0 13 * * *"  # 8:00 AM Central Time
  workflow_dispatch:       # Manual trigger button in GitHub UI
```

**What the workflow does:**
1. Checks out the repo (including `state.json`)
2. Sets up Node.js 20
3. Runs `check-deploys.js` with secrets injected as env vars
4. Commits and pushes `state.json` if it changed

**Why `contents: write` permission:** The workflow needs to push the updated `state.json` back to the repo. This is a write to its own repo only — not to any collaterate repos.

---

## Setup Guide (Step-by-Step)

### Prerequisites
- A GitHub account that is a member of the `collaterate` org
- A Slack workspace account (The Bernard Group)

### Step 1: Create a GitHub Fine-Grained PAT

1. Go to: https://github.com/settings/personal-access-tokens/new
2. Token name: `deploy-monitor`
3. Expiration: 90 days (set a reminder to rotate)
4. Resource owner: `collaterate`
5. Repository access: All repositories
6. Permissions (Repository):
   - Actions: Read-only
   - Contents: Read-only
   - Metadata: Read-only (auto-selected)
7. Generate → Copy token

**Alternative (if org requires approval):** Use a Classic Token at https://github.com/settings/tokens/new with `repo` scope — no org approval needed.

### Step 2: Create a Slack App

1. Go to: https://api.slack.com/apps → Create New App → Blank App
2. App name: `Deploy Monitor`, Workspace: The Bernard Group
3. Left sidebar → OAuth & Permissions
4. Bot Token Scopes → Add: `chat:write`
5. Left sidebar → Install App → Install to Workspace → Allow
6. Copy the Bot User OAuth Token (`xoxb-...`)

### Step 3: Add Secrets to the Repo

Go to: https://github.com/Sathwika0325/deploy-monitor/settings/secrets/actions

| Secret Name | Value |
|---|---|
| `DEPLOY_MONITOR_PAT` | Your `github_pat_...` token |
| `SLACK_BOT_TOKEN` | Your `xoxb-...` token |

Or via CLI:
```bash
gh secret set DEPLOY_MONITOR_PAT --repo Sathwika0325/deploy-monitor
gh secret set SLACK_BOT_TOKEN --repo Sathwika0325/deploy-monitor
```

### Step 4: Test

```bash
gh workflow run deploy-monitor.yml --repo Sathwika0325/deploy-monitor --ref master
gh run list --repo Sathwika0325/deploy-monitor
```

---

## How to Customize

### Add a new repo

Edit `repos.json`, add:
```json
{ "name": "my-new-repo", "workflow": "deploy.yml" }
```

To find the workflow filename: check `.github/workflows/` in that repo for files containing `cdk deploy` or `sls deploy`.

### Change check frequency

Edit `.github/workflows/deploy-monitor.yml` cron:
- Every 6 hours: `"0 */6 * * *"`
- Twice daily (8AM & 5PM CT): `"0 13,22 * * *"`
- Every hour: `"0 * * * *"`

### Change notification recipient

Edit `SLACK_USER_ID` in the workflow file. Find a user's Slack ID by clicking their profile in Slack → three dots → Copy member ID.

### Monitor only production deploys

Modify `check-deploys.js` line where the GitHub API is called — add `&branch=main`:
```javascript
const url = `...&branch=main`;
```

---

## Technical Deep Dive

### Why This Approach Works (No AWS Required)

Every deployment in the collaterate org goes through GitHub Actions. The deploy workflows (whether `cdk deploy` or `sls deploy`) run as GitHub Actions jobs. GitHub's REST API exposes the run status of every workflow — this is public data to any org member.

This monitor simply asks: "Has this workflow completed successfully since I last checked?" That's a GitHub API read — no AWS credentials, no CloudTrail, no EventBridge needed.

### API Endpoints Used

**GitHub Actions API:**
```
GET /repos/{owner}/{repo}/actions/workflows/{workflow_id}/runs
  ?status=success
  &per_page=5
  &exclude_pull_requests=true
```
Returns the 5 most recent successful runs for a specific workflow file. We compare `workflow_runs[0].id` against our stored state.

**Slack Web API:**
```
POST https://slack.com/api/chat.postMessage
Body: { channel: "U05PV4J1C3D", text: "..." }
```
When you pass a user ID as the `channel`, Slack opens a DM conversation. Only that user can see the message. No channel is needed, no other members are involved.

### State Management Strategy

- **Storage:** `state.json` committed to the repo itself
- **Concurrency:** Not an issue — only one cron job runs at a time
- **Durability:** Git history preserves all state changes
- **Recovery:** If `state.json` is corrupted, delete it and push — next run will re-initialize with latest run IDs (you'll get one notification per repo showing the most recent deploy, then steady-state)

### Rate Limits

- GitHub API: 5000 requests/hour for authenticated users. We make 55 requests per run (one per repo). Well within limits even at hourly frequency.
- Slack API: Tier 1 (1 request per second). We make 0-1 Slack calls per run.

### Security Model

| Component | Who can see it? |
|---|---|
| This repo (Sathwika0325/deploy-monitor) | Only you |
| GitHub PAT | Stored as encrypted repo secret |
| Slack Bot Token | Stored as encrypted repo secret |
| Slack DM notifications | Only you |
| GitHub Actions logs | Only you (private repo) |

The PAT reads data you already have access to as a collaterate org member. It doesn't grant elevated access or leave audit trails beyond normal API usage.

### Error Resilience

- If a repo's workflow file is renamed → 404 error logged, other repos still checked
- If GitHub API is down → script exits non-zero, workflow shows as failed, retries next day
- If Slack API fails → error logged, state still saved (so you won't get duplicate notifications on retry)
- If the PAT expires → workflow fails, you get a GitHub email about the failed run

---

## FAQ & Troubleshooting

**Q: I'm not getting Slack DMs. Why?**
- Check Actions tab: https://github.com/Sathwika0325/deploy-monitor/actions
- Look at the latest run logs for errors
- Common issues: expired PAT, revoked Slack token

**Q: I got a notification for a deploy I already knew about. How?**
- Only happens if `state.json` was reset. This is self-correcting — next run will update state.

**Q: A new repo was created with a deploy workflow. Will it auto-detect?**
- No. You need to manually add it to `repos.json`. The list was discovered once (Aug 2026) and is static.

**Q: How do I stop monitoring a repo?**
- Remove its entry from `repos.json` and push.

**Q: How do I pause notifications temporarily?**
- Disable the workflow: Actions tab → Deploy Monitor → "..." menu → Disable workflow

**Q: Will this show WHO deployed?**
- Yes! The notification includes the GitHub username of the person who triggered/pushed the deploy.

**Q: What if I want to share this with a teammate?**
- Give them this document
- They create their own PAT + Slack bot
- Fork/copy the repo to their personal account
- Change `SLACK_USER_ID` to their Slack ID

---

*Last updated: August 22, 2026*
*Created by: Naga Sathwika*
