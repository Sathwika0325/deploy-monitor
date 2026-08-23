# Deploy Monitor — Complete Technical Documentation

## Overview

A **zero-dependency, GitHub-native deployment monitoring system** that watches 55+ serverless/CDK repositories in the `collaterate` GitHub organization and:
- Sends private Slack DMs when new successful deployments are detected
- Posts a daily freshness dashboard to a team Slack channel
- Alerts on stale repos (no deploy in 30+ days)
- Auto-discovers new repos with deploy workflows weekly

Runs entirely on GitHub Actions. No AWS, no servers, no local machine required.

---

## System Architecture

```
┌─────────────────────────────────────────────────────────────────────┐
│              GitHub Actions (Daily at 8AM CT)                        │
│  ┌───────────────────────────────────────────────────────────────┐  │
│  │ 1. check-deploys.js                                           │  │
│  │    • Query GitHub Actions API for each of 55 repos            │  │
│  │    • Compare latest run ID vs state.json                      │  │
│  │    • New deploys → Slack DM to you (with commit message)      │  │
│  │    • Update state.json                                        │  │
│  │                                                               │  │
│  │ 2. check-staleness.js                                         │  │
│  │    • Compare state.json timestamps vs 30-day threshold        │  │
│  │    • Once a week (Monday) → Slack DM with stale repo list     │  │
│  │                                                               │  │
│  │ 3. generate-dashboard.js                                      │  │
│  │    • Read state.json → produce docs/index.html                │  │
│  │    • Color-coded freshness table (green/yellow/red)           │  │
│  │                                                               │  │
│  │ 4. post-dashboard.js                                          │  │
│  │    • Post inline summary to #deploy-dashboard channel         │  │
│  │    • Shows stale + aging repos individually, fresh count      │  │
│  │                                                               │  │
│  │ 5. Commit state.json + docs/ → push to repo                  │  │
│  └───────────────────────────────────────────────────────────────┘  │
│                                                                     │
│              GitHub Actions (Weekly, Sundays 9AM CT)                 │
│  ┌───────────────────────────────────────────────────────────────┐  │
│  │ discover-repos.js                                             │  │
│  │    • Scan all collaterate org repos for deploy workflows      │  │
│  │    • Print new discoveries to Actions log                     │  │
│  │    • Slack DM if new repos found                              │  │
│  │    • Flag stale/missing entries in log                        │  │
│  └───────────────────────────────────────────────────────────────┘  │
└─────────────────────────────────────────────────────────────────────┘
```

---

## Files

| File | Purpose |
|---|---|
| `check-deploys.js` | Checks for new successful deploys, sends DM with commit message |
| `check-staleness.js` | Weekly staleness alert (configurable threshold + day) |
| `generate-dashboard.js` | Generates static HTML dashboard at `docs/index.html` |
| `post-dashboard.js` | Posts inline freshness summary to `#deploy-dashboard` channel |
| `discover-repos.js` | Weekly auto-discovery of new deploy repos (read-only, log + DM) |
| `repos.json` | List of 55 monitored repos + their deploy workflow filenames |
| `state.json` | Last-seen run ID + timestamp per repo (auto-updated) |
| `docs/index.html` | Static HTML dashboard (auto-generated daily) |
| `.github/workflows/deploy-monitor.yml` | Daily cron (8AM CT) |
| `.github/workflows/discover-repos.yml` | Weekly cron (Sunday 9AM CT) |

---

## Notifications

| What | Where | When |
|---|---|---|
| New deploy detected | Slack DM (only you) | Immediately on daily check |
| Stale repos alert | Slack DM (only you) | Weekly (Monday) |
| Freshness dashboard | `#deploy-dashboard` channel (team) | Daily |
| New repos discovered | Slack DM (only you) | Weekly (Sunday), only if found |

---

## Secrets (GitHub Actions)

| Secret | Value | Where to get it |
|---|---|---|
| `DEPLOY_MONITOR_PAT` | Fine-grained PAT (Actions:Read, Contents:Read, Metadata:Read) | github.com/settings/personal-access-tokens |
| `SLACK_BOT_TOKEN` | `xoxb-...` bot token (scopes: chat:write, files:write) | api.slack.com/apps → Deploy Monitor → OAuth |
| `SLACK_DASHBOARD_CHANNEL` | Channel ID for #deploy-dashboard (e.g. `C0BS6F600BW`) | Slack → channel details → bottom |

---

## Configuration

| Setting | Location | Default |
|---|---|---|
| Check frequency | `deploy-monitor.yml` cron | Daily 8AM CT |
| Discovery frequency | `discover-repos.yml` cron | Sunday 9AM CT |
| Stale threshold (days) | `check-staleness.js` env `STALE_DAYS` | 30 |
| Staleness alert day | `check-staleness.js` env `SUMMARY_DAY` | 1 (Monday) |
| Your Slack user ID | All scripts, env `SLACK_USER_ID` | U05PV4J1C3D |

---

## How to Get Fresh Data Locally

**Using GitHub Desktop (easiest — one button):**
1. Open GitHub Desktop
2. Select the `deploy-monitor` repository
3. Click **"Fetch origin"** (or it auto-fetches)
4. Click **"Pull"** if there are changes
5. Open `docs/index.html` in your browser

**Using terminal:**
```bash
cd C:\Applications\eclipse\workspace\deploy-monitor
git pull
start docs\index.html
```

**Or just check Slack** — the `#deploy-dashboard` channel has the latest summary posted daily. No pulling needed.

---

## Adding/Removing Repos

**Add a new repo:**
Edit `repos.json`, add:
```json
{ "name": "my-new-repo", "workflow": "aws-deploy.yml" }
```
Push the change. The next daily run will start monitoring it.

**Find the workflow filename:**
Check `.github/workflows/` in that repo for files containing `cdk deploy` or `sls deploy`.

**Auto-discovery:**
Every Sunday, `discover-repos.js` scans the org and logs any new repos with deploy workflows. Check the Actions log or wait for the Slack DM.

---

## Security Model

| Component | Visibility |
|---|---|
| This repo (Sathwika0325/deploy-monitor) | Private — only you |
| GitHub PAT | Read-only, encrypted as repo secret |
| Slack Bot Token | Encrypted as repo secret |
| Deploy DM notifications | Private — only you |
| Dashboard channel | Your team (whoever is in #deploy-dashboard) |
| Staleness/discovery alerts | Private — only you |

---

## Troubleshooting

**Q: Dashboard not updating in Slack?**
- Check Actions tab: https://github.com/Sathwika0325/deploy-monitor/actions
- Look at the latest run logs for errors

**Q: Not getting DM notifications?**
- Verify `SLACK_BOT_TOKEN` secret is current (tokens can expire if app is reinstalled)
- Check the Actions run log for Slack API errors

**Q: A repo was added but no notifications?**
- Verify the workflow filename in `repos.json` matches exactly
- Check if the repo has had any successful workflow runs

**Q: Want to change the check frequency?**
- Edit cron in `.github/workflows/deploy-monitor.yml`
- Examples: Every 6h: `0 */6 * * *` | Twice daily: `0 8,17 * * *`

**Q: PAT expired?**
- Recreate at github.com/settings/personal-access-tokens
- Update: `gh secret set DEPLOY_MONITOR_PAT --repo Sathwika0325/deploy-monitor`

---

*Last updated: August 23, 2026*
