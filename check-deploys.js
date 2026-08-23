#!/usr/bin/env node
/**
 * deploy-monitor/check-deploys.js
 *
 * Checks each monitored repo for:
 *   1. New SUCCESSFUL deploy workflow runs → Slack DM to you
 *   2. New FAILED deploy workflow runs → Slack CHANNEL alert (🔴)
 *   3. Staleness threshold crossings → Slack CHANNEL alert (⚠️)
 *
 * Updates state.json to prevent duplicate notifications.
 *
 * Required env vars:
 *   GITHUB_TOKEN    - Fine-grained PAT with actions:read on collaterate org
 *   SLACK_BOT_TOKEN - Slack Bot token with chat:write scope
 *   SLACK_USER_ID   - Your Slack user ID for DMs (default: U05PV4J1C3D)
 *   SLACK_ALERT_CHANNEL - Channel ID for failure/staleness alarms (default: C0BS6F600BW)
 */

const fs = require("fs");
const path = require("path");

const GITHUB_TOKEN = process.env.GITHUB_TOKEN;
const SLACK_BOT_TOKEN = process.env.SLACK_BOT_TOKEN;
const SLACK_USER_ID = process.env.SLACK_USER_ID || "U05PV4J1C3D";
const SLACK_ALERT_CHANNEL = process.env.SLACK_ALERT_CHANNEL || "C0BS6F600BW";
const STALE_DAYS = 30;

const REPOS_FILE = path.join(__dirname, "repos.json");
const STATE_FILE = path.join(__dirname, "state.json");

async function githubGet(url) {
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${GITHUB_TOKEN}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
    },
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`GitHub API ${res.status}: ${text}`);
  }
  return res.json();
}

async function slackPost(channel, text) {
  const res = await fetch("https://slack.com/api/chat.postMessage", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${SLACK_BOT_TOKEN}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ channel, text, unfurl_links: false }),
  });
  const data = await res.json();
  if (!data.ok) {
    console.error(`Slack API error (${channel}): ${data.error}`);
  }
  return data;
}

function daysSince(isoDate) {
  if (!isoDate) return Infinity;
  return Math.floor((Date.now() - new Date(isoDate).getTime()) / (1000 * 60 * 60 * 24));
}

async function main() {
  if (!GITHUB_TOKEN) { console.error("ERROR: GITHUB_TOKEN required"); process.exit(1); }
  if (!SLACK_BOT_TOKEN) { console.error("ERROR: SLACK_BOT_TOKEN required"); process.exit(1); }

  const config = JSON.parse(fs.readFileSync(REPOS_FILE, "utf8"));
  const owner = config.owner;
  const repos = config.repos;

  let state = {};
  try { const raw = fs.readFileSync(STATE_FILE, "utf8").trim(); if (raw) state = JSON.parse(raw); } catch { state = {}; }

  const newDeploys = [];
  const newFailures = [];
  const newlyStale = [];
  const errors = [];

  console.log(`Checking ${repos.length} repos for deploys, failures, and staleness...`);

  for (const repo of repos) {
    try {
      // Initialize state for this repo if needed
      if (!state[repo.name]) state[repo.name] = {};

      // ─── 1. Check for SUCCESSFUL runs ───
      const successUrl =
        `https://api.github.com/repos/${owner}/${repo.name}/actions/workflows/${repo.workflow}/runs` +
        `?status=success&per_page=5&exclude_pull_requests=true`;
      const successData = await githubGet(successUrl);
      const successRuns = successData.workflow_runs || [];

      if (successRuns.length > 0) {
        const lastSeenId = state[repo.name].lastRunId;
        const latestRun = successRuns[0];

        if (!lastSeenId || latestRun.id > lastSeenId) {
          const newRuns = lastSeenId
            ? successRuns.filter((r) => r.id > lastSeenId)
            : [latestRun];

          for (const run of newRuns) {
            newDeploys.push({
              repo: repo.name, branch: run.head_branch,
              actor: run.actor?.login || "unknown", runUrl: run.html_url,
              runId: run.id, updatedAt: run.updated_at,
              headSha: run.head_sha?.substring(0, 7) || "",
            });
          }

          state[repo.name].lastRunId = latestRun.id;
          state[repo.name].lastChecked = new Date().toISOString();
          // Reset stale notification since repo just deployed
          state[repo.name].wasStaleNotified = false;
        }
      }

      // ─── 2. Check for FAILED runs ───
      const failUrl =
        `https://api.github.com/repos/${owner}/${repo.name}/actions/workflows/${repo.workflow}/runs` +
        `?status=failure&per_page=3&exclude_pull_requests=true`;
      const failData = await githubGet(failUrl);
      const failRuns = failData.workflow_runs || [];

      if (failRuns.length > 0) {
        const lastFailedId = state[repo.name].lastFailedRunId;
        const latestFail = failRuns[0];

        if (!lastFailedId || latestFail.id > lastFailedId) {
          newFailures.push({
            repo: repo.name, branch: latestFail.head_branch,
            actor: latestFail.actor?.login || "unknown",
            runUrl: latestFail.html_url, runId: latestFail.id,
            updatedAt: latestFail.updated_at,
            commitMsg: latestFail.display_title || "",
          });
          state[repo.name].lastFailedRunId = latestFail.id;
          state[repo.name].lastFailedAt = latestFail.updated_at;
        }
      }

      // ─── 3. Check for STALENESS crossing ───
      const lastChecked = state[repo.name].lastChecked;
      const days = daysSince(lastChecked);
      const wasNotified = state[repo.name].wasStaleNotified;

      if (days >= STALE_DAYS && !wasNotified) {
        newlyStale.push({ repo: repo.name, days });
        state[repo.name].wasStaleNotified = true;
      }

    } catch (err) {
      errors.push({ repo: repo.name, error: err.message });
      console.error(`Error checking ${repo.name}: ${err.message}`);
    }
  }

  // Save state
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
  console.log(`State saved. Successes: ${newDeploys.length}, Failures: ${newFailures.length}, Newly stale: ${newlyStale.length}`);

  // ─── Send SUCCESS notifications (DM to you) ───
  if (newDeploys.length > 0) {
    const grouped = {};
    for (const d of newDeploys) { if (!grouped[d.repo]) grouped[d.repo] = []; grouped[d.repo].push(d); }

    let message = `:rocket: *${newDeploys.length} new deployment(s) detected*\n\n`;
    for (const [repo, deploys] of Object.entries(grouped)) {
      message += `*${owner}/${repo}*\n`;
      for (const d of deploys) {
        const time = new Date(d.updatedAt).toLocaleString("en-US", { timeZone: "America/Chicago", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
        message += `  • \`${d.branch}\` by ${d.actor} — ${time}\n    <${d.runUrl}|View run>\n`;
      }
      message += "\n";
    }
    await slackPost(SLACK_USER_ID, message);
    console.log("Success DM sent.");
  }

  // ─── Send FAILURE alerts (Channel) ───
  if (newFailures.length > 0) {
    let message = `:red_circle: *${newFailures.length} deploy FAILURE(s) detected*\n\n`;
    for (const f of newFailures) {
      const time = new Date(f.updatedAt).toLocaleString("en-US", { timeZone: "America/Chicago", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
      message += `*${owner}/${f.repo}*\n`;
      message += `  • Branch: \`${f.branch}\` | By: ${f.actor} | ${time}\n`;
      if (f.commitMsg) message += `  • Commit: ${f.commitMsg}\n`;
      message += `  • <${f.runUrl}|View failed run>\n\n`;
    }
    await slackPost(SLACK_ALERT_CHANNEL, message);
    console.log("Failure alert sent to channel.");
  }

  // ─── Send STALENESS crossing alerts (Channel) ───
  if (newlyStale.length > 0) {
    let message = `:warning: *${newlyStale.length} repo(s) just crossed ${STALE_DAYS}-day staleness threshold*\n\n`;
    for (const s of newlyStale) {
      message += `  • *${owner}/${s.repo}* — ${s.days} days without a deploy\n`;
    }
    message += `\n_These repos haven't had a successful deployment in over ${STALE_DAYS} days._`;
    await slackPost(SLACK_ALERT_CHANNEL, message);
    console.log("Staleness alert sent to channel.");
  }

  if (errors.length > 0) {
    console.warn(`\n${errors.length} repo(s) had errors:`);
    for (const e of errors) console.warn(`  - ${e.repo}: ${e.error}`);
  }
}

main().catch((err) => { console.error("Fatal error:", err); process.exit(1); });
