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
│  │    • New runs → Slack DM to U05PV4J1C3D (you)         │  │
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
- Color-coded badges (Fresh = green, Stale = yellow, Old = red)
- Click "Repos Monitored" to see the full list with GitHub links
- Search/filter to find specific repos
- Direct links to GitHub Actions runs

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

You'll get a Slack DM like:

> 🚀 **3 new deployment(s) detected**
>
> **collaterate/sls-loyalty-system**
>   • `main` by dstephens — Aug 21, 3:45 PM
>     [View run](https://github.com/...)
>
> **collaterate/sls-event-handler**
>   • `develop` by jsmith — Aug 21, 4:12 PM
>     [View run](https://github.com/...)

## FAQ

**Q: Can anyone in collaterate see this?**  
No. The repo is private under your personal account (`Sathwika0325`). The PAT reads data you already have access to as an org member — no different from clicking through GitHub's Actions tab manually.

**Q: Do I need AWS access?**  
No. This uses only GitHub's API (workflow run status) and Slack's API (send DM). Zero AWS involvement.

**Q: Why no `package.json`?**  
The script uses only Node.js built-in `fetch` (Node 18+) and `fs`. Zero external dependencies.

**Q: Will this notify anyone else?**  
No. It posts to `channel: "U05PV4J1C3D"` which opens a DM with only you. Nobody else can see it.

**Q: What if a repo's workflow file is renamed?**  
Update the `workflow` field in `repos.json`. The script will get a 404 for that repo and log an error (won't crash).

**Q: How do I change the check frequency?**  
Edit the cron in `.github/workflows/deploy-monitor.yml`. Examples:
- Every 6 hours: `0 */6 * * *`
- Twice daily: `0 8,17 * * *` (8AM and 5PM UTC)
- Every hour: `0 * * * *`
