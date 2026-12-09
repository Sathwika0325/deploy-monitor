#!/usr/bin/env node
/**
 * check-staleness.js
 *
 * Checks state.json for repos with no successful deploy in STALE_DAYS.
 * Sends a weekly Slack DM summary of stale repos (only on SUMMARY_DAY).
 *
 * Required env vars:
 *   SLACK_BOT_TOKEN - Slack Bot token with chat:write scope
 *   SLACK_USER_ID - Your Slack user ID (default: U05PV4J1C3D)
 *
 * Configuration (top of file):
 *   STALE_DAYS - Number of days without a deploy to be considered stale (default: 30)
 *   SUMMARY_DAY - Day of week to send the summary (0=Sun, 1=Mon, ..., default: 1 = Monday)
 */

const fs = require("fs");
const path = require("path");

// ============================================================
// CONFIGURATION
// ============================================================
const STALE_DAYS = parseInt(process.env.STALE_DAYS || "30", 10);
const SUMMARY_DAY = parseInt(process.env.SUMMARY_DAY || "1", 10); // 1 = Monday

const SLACK_BOT_TOKEN = process.env.SLACK_BOT_TOKEN;
const SLACK_USER_ID = process.env.SLACK_USER_ID || "U05PV4J1C3D";

const REPOS_FILE = path.join(__dirname, "repos.json");
const STATE_FILE = path.join(__dirname, "state.json");

async function slackPost(text) {
  const res = await fetch("https://slack.com/api/chat.postMessage", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${SLACK_BOT_TOKEN}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      channel: SLACK_USER_ID,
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
  // Only send summary on the configured day
  const today = new Date().getDay();
  if (today !== SUMMARY_DAY) {
    console.log(
      `Today is day ${today}, summary day is ${SUMMARY_DAY}. Skipping staleness alert.`
    );
    return;
  }

  if (!SLACK_BOT_TOKEN) {
    console.error("ERROR: SLACK_BOT_TOKEN env var is required");
    process.exit(1);
  }

  // Load state and repos
  const config = JSON.parse(fs.readFileSync(REPOS_FILE, "utf8"));
  let state = {};
  try {
    const raw = fs.readFileSync(STATE_FILE, "utf8").trim();
    if (raw) state = JSON.parse(raw);
  } catch {
    state = {};
  }

  const now = Date.now();
  const thresholdMs = STALE_DAYS * 24 * 60 * 60 * 1000;
  const staleRepos = [];

  // Only repos whose deploys run as a GitHub Actions workflow have a deploy date to go stale.
  for (const repo of config.repos.filter((r) => (r.tracking || "workflow") === "workflow")) {
    const repoState = state[repo.name];
    if (!repoState || !repoState.lastChecked) {
      // Never checked — consider stale
      staleRepos.push({ name: repo.name, daysSince: "never" });
      continue;
    }

    const lastCheckedMs = new Date(repoState.lastChecked).getTime();
    const daysSince = Math.floor((now - lastCheckedMs) / (24 * 60 * 60 * 1000));

    if (daysSince >= STALE_DAYS) {
      staleRepos.push({ name: repo.name, daysSince });
    }
  }

  // Sort by staleness (most stale first, "never" at top)
  staleRepos.sort((a, b) => {
    if (a.daysSince === "never") return -1;
    if (b.daysSince === "never") return 1;
    return b.daysSince - a.daysSince;
  });

  console.log(`Staleness check: ${staleRepos.length} repo(s) stale (threshold: ${STALE_DAYS} days)`);

  if (staleRepos.length === 0) {
    console.log("All repos have deployed within the threshold. No alert needed.");
    return;
  }

  // Build Slack message
  let message = `:warning: *Stale repos (no successful deploy in ${STALE_DAYS}+ days):*\n\n`;
  for (const repo of staleRepos) {
    const days = repo.daysSince === "never" ? "never deployed" : `${repo.daysSince} days`;
    message += `  • \`${repo.name}\` — ${days}\n`;
  }
  message += `\n_${staleRepos.length} of ${config.repos.length} repos are stale._`;

  await slackPost(message);
  console.log("Staleness summary sent to Slack.");
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
