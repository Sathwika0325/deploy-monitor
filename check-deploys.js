#!/usr/bin/env node
/**
 * deploy-monitor/check-deploys.js
 *
 * Checks each monitored repo for new successful deploy workflow runs.
 * Sends a Slack DM (private, only to YOU) for any new deploys found.
 * Updates state.json to prevent duplicate notifications.
 *
 * Required env vars:
 *   GITHUB_TOKEN  - Fine-grained PAT with actions:read on collaterate org
 *   SLACK_BOT_TOKEN - Slack Bot token with chat:write scope
 *   SLACK_USER_ID - Your Slack user ID (default: U05PV4J1C3D)
 */

const fs = require("fs");
const path = require("path");

const GITHUB_TOKEN = process.env.GITHUB_TOKEN;
const SLACK_BOT_TOKEN = process.env.SLACK_BOT_TOKEN;
const SLACK_USER_ID = process.env.SLACK_USER_ID || "U05PV4J1C3D";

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

async function slackPost(text) {
  const res = await fetch("https://slack.com/api/chat.postMessage", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${SLACK_BOT_TOKEN}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      channel: SLACK_USER_ID, // DM to you only
      text,
      unfurl_links: false,
    }),
  });
  const data = await res.json();
  if (!data.ok) {
    console.error(`Slack API error: ${data.error}`);
  }
  return data;
}

async function main() {
  if (!GITHUB_TOKEN) {
    console.error("ERROR: GITHUB_TOKEN env var is required");
    process.exit(1);
  }
  if (!SLACK_BOT_TOKEN) {
    console.error("ERROR: SLACK_BOT_TOKEN env var is required");
    process.exit(1);
  }

  // Load config
  const config = JSON.parse(fs.readFileSync(REPOS_FILE, "utf8"));
  const owner = config.owner;
  const repos = config.repos;

  // Load state (last seen run IDs per repo)
  let state = {};
  try {
    const raw = fs.readFileSync(STATE_FILE, "utf8").trim();
    if (raw) state = JSON.parse(raw);
  } catch {
    state = {};
  }

  const newDeploys = [];
  const errors = [];

  console.log(`Checking ${repos.length} repos for new deploys...`);

  for (const repo of repos) {
    try {
      // Get latest successful runs for this workflow
      const url =
        `https://api.github.com/repos/${owner}/${repo.name}/actions/workflows/${repo.workflow}/runs` +
        `?status=success&per_page=5&exclude_pull_requests=true`;

      const data = await githubGet(url);
      const runs = data.workflow_runs || [];

      if (runs.length === 0) continue;

      const lastSeenId = state[repo.name]?.lastRunId;
      const latestRun = runs[0];

      // Skip if we've already seen this run
      if (lastSeenId && latestRun.id <= lastSeenId) continue;

      // Collect all new runs since last seen
      const newRuns = lastSeenId
        ? runs.filter((r) => r.id > lastSeenId)
        : [latestRun]; // First time: only report the most recent

      for (const run of newRuns) {
        // Fetch the head commit message for context on what changed
        let commitMsg = "";
        try {
          const commitUrl = `https://api.github.com/repos/${owner}/${repo.name}/commits/${run.head_sha}`;
          const commitData = await githubGet(commitUrl);
          commitMsg = (commitData.commit?.message || "").split("\n")[0].substring(0, 120);
        } catch {
          commitMsg = "(commit details unavailable)";
        }

        newDeploys.push({
          repo: repo.name,
          branch: run.head_branch,
          conclusion: run.conclusion,
          actor: run.actor?.login || "unknown",
          runUrl: run.html_url,
          runId: run.id,
          createdAt: run.created_at,
          updatedAt: run.updated_at,
          commitMsg,
          headSha: run.head_sha?.substring(0, 7) || "",
        });
      }

      // Update state to latest
      state[repo.name] = {
        lastRunId: latestRun.id,
        lastChecked: new Date().toISOString(),
      };
    } catch (err) {
      errors.push({ repo: repo.name, error: err.message });
      console.error(`Error checking ${repo.name}: ${err.message}`);
    }
  }

  // Save updated state
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
  console.log(`State saved. ${newDeploys.length} new deploy(s) found.`);

  // Send Slack DM if there are new deploys
  if (newDeploys.length > 0) {
    // Group by repo for a cleaner message
    const grouped = {};
    for (const d of newDeploys) {
      if (!grouped[d.repo]) grouped[d.repo] = [];
      grouped[d.repo].push(d);
    }

    let message = `:rocket: *${newDeploys.length} new deployment(s) detected*\n\n`;

    for (const [repo, deploys] of Object.entries(grouped)) {
      message += `*${owner}/${repo}*\n`;
      for (const d of deploys) {
        const time = new Date(d.updatedAt).toLocaleString("en-US", {
          timeZone: "America/Chicago",
          month: "short",
          day: "numeric",
          hour: "2-digit",
          minute: "2-digit",
        });
        message += `  • \`${d.branch}\` by ${d.actor} — ${time}\n    :memo: \`${d.headSha}\` ${d.commitMsg}\n    <${d.runUrl}|View run>\n`;
      }
      message += "\n";
    }

    await slackPost(message);
    console.log("Slack DM sent.");
  } else {
    console.log("No new deploys — no notification sent.");
  }

  // Log errors summary
  if (errors.length > 0) {
    console.warn(`\n${errors.length} repo(s) had errors:`);
    for (const e of errors) {
      console.warn(`  - ${e.repo}: ${e.error}`);
    }
  }
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
