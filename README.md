# Deploy Monitor

Automated daily check for successful deployments across all collaterate serverless/CDK repos.  
Sends a **private Slack DM** (only to you) when new deploys are detected.

## How it works

```
┌──────────────────────────────────────────────────────────────┐
│  GitHub Actions cron (daily 8AM CT)                          │
│  ┌────────────────────────────────────────────────────────┐  │
│  │ 1. Checkout repo (state.json = last-seen run IDs)      │  │
│  │ 2. Run check-deploys.js:                               │  │
│  │    • For each of 55 repos: query GitHub Actions API    │  │
│  │    • Compare latest successful run ID vs state.json    │  │
│  │    • New runs → Slack DM to U09G309NEQL (you)         │  │
│  │    • Update state.json                                 │  │
│  │ 3. Commit & push state.json (auto-tracks progress)    │  │
│  └────────────────────────────────────────────────────────┘  │
└──────────────────────────────────────────────────────────────┘
```

## Setup (one-time)

### 1. Create the GitHub repo (under YOUR personal account — not collaterate)

```bash
cd deploy-monitor
git init
git add .
git commit -m "feat: deploy monitor initial setup"
gh repo create Sathwika0325/deploy-monitor --private --source=. --push
```

> ⚠️ This lives in your personal GitHub — nobody in the collaterate org can see it.

### 2. Create a Fine-Grained Personal Access Token (PAT)

Go to: https://github.com/settings/personal-access-tokens/new

- **Token name:** `deploy-monitor-reader`
- **Expiration:** 90 days (set a calendar reminder to rotate)
- **Resource owner:** `collaterate`
- **Repository access:** All repositories
- **Permissions:**
  - Actions: Read-only ✓
  - Contents: Read-only ✓
  - Metadata: Read-only ✓ (auto-selected)

Copy the token.

### 3. Create a Slack Bot Token

1. Go to https://api.slack.com/apps → **Create New App** → From scratch
2. Name: `Deploy Monitor`, Workspace: The Bernard Group
3. **OAuth & Permissions** → Bot Token Scopes → Add:
   - `chat:write`
4. **Install to Workspace** → Authorize
5. Copy the **Bot User OAuth Token** (starts with `xoxb-`)

### 4. Add repo secrets

Go to: `https://github.com/Sathwika0325/deploy-monitor/settings/secrets/actions`

Add these secrets:

| Secret Name | Value |
|---|---|
| `DEPLOY_MONITOR_PAT` | The fine-grained PAT from step 2 |
| `SLACK_BOT_TOKEN` | The `xoxb-...` bot token from step 3 |

### 5. Test it

Trigger manually:
```bash
gh workflow run deploy-monitor.yml
```

Or from GitHub UI: Actions → Deploy Monitor → Run workflow

## Live Dashboard

**URL:** https://sathwika0325.github.io/deploy-monitor/

The dashboard shows:
- Real-time deployment freshness for all 55 repos
- Color-coded badges: Fresh (green), Stale (yellow), Old (red), **Failing (red with ⚠️)**
- **🆕 tags** on repos that just failed or just went stale (within last 24h)
- Click "Repos Monitored" to see the full list with **search filter** and GitHub links
- Click Fresh/Stale/Old counts to filter the repo list by category
- Search bar to filter repo cards by name
- Direct links to GitHub Actions runs
- Last failure timestamp shown on failing repos

The dashboard reads `state.json` and `repos.json` directly from the repo on every page load — no server needed.

## How to Trigger a Manual Check

```bash
gh workflow run deploy-monitor.yml --repo Sathwika0325/deploy-monitor --ref master
```

This runs the checker immediately instead of waiting for the daily 8 AM CT cron.

## Files

| File | Purpose |
|---|---|
| `repos.json` | List of 55 repos + their deploy workflow filenames |
| `state.json` | Last-seen successful run ID per repo (auto-updated) |
| `check-deploys.js` | The check + notify logic (Node.js 20, no dependencies) |
| `.github/workflows/deploy-monitor.yml` | Daily cron schedule |
| `docs/index.html` | Live dashboard (GitHub Pages) |

## Adding/removing repos

Edit `repos.json`. Add a new entry:
```json
{ "name": "my-new-repo", "workflow": "aws-deploy.yml" }
```

To find the workflow filename for a repo, check `.github/workflows/` in that repo.

## Notification format

### ✅ Successful deploys (Slack DM to you)

> 🚀 **3 new deployment(s) detected**
>
> **collaterate/sls-loyalty-system**
>   • `main` by dstephens — Aug 21, 3:45 PM
>     [View run](https://github.com/...)

### 🔴 Failed deploys (Slack #deploy-dashboard-channel)

> 🔴 **1 deploy FAILURE(s) detected**
>
> **collaterate/sls-event-handler**
>   • Branch: `develop` | By: jsmith | Aug 23, 2:12 PM
>   • Commit: fix: broken import in handler
>   • [View failed run](https://github.com/...)

### ⚠️ Staleness crossing (Slack #deploy-dashboard-channel)

> ⚠️ **2 repo(s) just crossed 30-day staleness threshold**
>
>   • **collaterate/sls-old-service** — 31 days without a deploy
>   • **collaterate/legacy-tool** — 30 days without a deploy

## Alert routing

| Event | Destination | Frequency |
|---|---|---|
| ✅ New successful deploy | DM to you only | Every daily run |
| 🔴 Deploy failure detected | #deploy-dashboard-channel | Every daily run (new failures only) |
| ⚠️ Repo crosses 30-day stale threshold | #deploy-dashboard-channel | Once per crossing (resets on deploy) |

## State tracking (`state.json` fields per repo)

| Field | Purpose |
|---|---|
| `lastRunId` | Last successful run ID (prevents duplicate success notifications) |
| `lastChecked` | Timestamp of last successful deploy (used for freshness/staleness) |
| `lastFailedRunId` | Last failed run ID (prevents duplicate failure alerts) |
| `lastFailedAt` | Timestamp of last failure (dashboard shows this) |
| `wasStaleNotified` | Boolean — prevents repeat staleness alerts (resets on new deploy) |

## FAQ

**Q: Can anyone in collaterate see this?**  
No. The repo is private under your personal account (`Sathwika0325`). The PAT reads data you already have access to as an org member — no different from clicking through GitHub's Actions tab manually.

**Q: Do I need AWS access?**  
No. This uses only GitHub's API (workflow run status) and Slack's API (send DM). Zero AWS involvement.

**Q: Why no `package.json`?**  
The script uses only Node.js built-in `fetch` (Node 18+) and `fs`. Zero external dependencies.

**Q: Will this notify anyone else?**  
No. It posts to `channel: "U09G309NEQL"` which opens a DM with only you. Nobody else can see it.

**Q: What if a repo's workflow file is renamed?**  
Update the `workflow` field in `repos.json`. The script will get a 404 for that repo and log an error (won't crash).

**Q: How do I change the check frequency?**  
Edit the cron in `.github/workflows/deploy-monitor.yml`. Examples:
- Every 6 hours: `0 */6 * * *`
- Twice daily: `0 8,17 * * *` (8AM and 5PM UTC)
- Every hour: `0 * * * *`

## Tracking modes (`tracking` in repos.json)

| Mode | Meaning | What is reported |
|---|---|---|
| `workflow` (default) | A GitHub Actions workflow deploys prod when the prod branch (`main`, or `prodBranch`) changes | A succeeded run = confirmed prod deploy, with PR and Jira key |
| `pipeline` | Deployed by an AWS CodePipeline that waits for approval; GitHub cannot see the deploy | A new commit on the prod branch = "merged, prod deploy NOT confirmed", with PR and Jira key |
| `none` | No deploy workflow or pipeline found | Listed on the dashboard as not tracked |

How each sls- repo was classified is in `deploy-mapping.md`. Both deploy and merge messages post to
`#deploy-dashboard-channel` (`SLACK_ALERT_CHANNEL`) and the check runs hourly. The dashboard also shows a
recent-activity feed kept in `state.json` under `_recent`.
