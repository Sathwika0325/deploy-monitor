#!/usr/bin/env node
/**
 * post-dashboard.js
 *
 * Posts the deploy freshness summary to a Slack channel with the full
 * HTML dashboard attached as a file.
 *
 * Required env vars:
 *   SLACK_BOT_TOKEN        - Slack Bot token with chat:write + files:write scopes
 *   SLACK_DASHBOARD_CHANNEL - Channel ID for #deploy-dashboard
 */

const fs = require("fs");
const path = require("path");

const SLACK_BOT_TOKEN = process.env.SLACK_BOT_TOKEN;
const SLACK_CHANNEL = process.env.SLACK_DASHBOARD_CHANNEL;

const REPOS_FILE = path.join(__dirname, "repos.json");
const STATE_FILE = path.join(__dirname, "state.json");
const DASHBOARD_FILE = path.join(__dirname, "docs", "index.html");

async function slackPost(channel, text) {
  const res = await fetch("https://slack.com/api/chat.postMessage", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + SLACK_BOT_TOKEN,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ channel: channel, text: text, unfurl_links: false }),
  });
  var data = await res.json();
  if (!data.ok) console.error("Slack chat.postMessage error: " + data.error);
  return data;
}

async function slackUploadFile(channel, filePath, filename, title) {
  // Step 1: Get upload URL
  var fileSize = fs.statSync(filePath).size;
  var res = await fetch("https://slack.com/api/files.getUploadURLExternal", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + SLACK_BOT_TOKEN,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: "filename=" + encodeURIComponent(filename) + "&length=" + fileSize,
  });
  var data = await res.json();
  if (!data.ok) {
    console.error("Slack files.getUploadURLExternal error: " + data.error);
    return null;
  }

  var uploadUrl = data.upload_url;
  var fileId = data.file_id;

  // Step 2: Upload the file content
  var fileContent = fs.readFileSync(filePath);
  res = await fetch(uploadUrl, {
    method: "POST",
    headers: { "Content-Type": "application/octet-stream" },
    body: fileContent,
  });
  if (!res.ok) {
    console.error("File upload failed: " + res.status);
    return null;
  }

  // Step 3: Complete the upload and share to channel
  res = await fetch("https://slack.com/api/files.completeUploadExternal", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + SLACK_BOT_TOKEN,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      files: [{ id: fileId, title: title }],
      channel_id: channel,
    }),
  });
  data = await res.json();
  if (!data.ok) {
    console.error("Slack files.completeUploadExternal error: " + data.error);
    return null;
  }

  return fileId;
}

async function main() {
  if (!SLACK_BOT_TOKEN) {
    console.error("ERROR: SLACK_BOT_TOKEN env var is required");
    process.exit(1);
  }
  if (!SLACK_CHANNEL) {
    console.error("ERROR: SLACK_DASHBOARD_CHANNEL env var is required");
    process.exit(1);
  }

  // Load data
  var config = JSON.parse(fs.readFileSync(REPOS_FILE, "utf8"));
  var state = {};
  try {
    var raw = fs.readFileSync(STATE_FILE, "utf8").trim();
    if (raw) state = JSON.parse(raw);
  } catch (e) {
    state = {};
  }

  var now = Date.now();
  var freshCount = 0;
  var agingCount = 0;
  var staleCount = 0;
  var staleRepos = [];

  for (var i = 0; i < config.repos.length; i++) {
    var repo = config.repos[i];
    var s = state[repo.name];
    var lastChecked = s && s.lastChecked ? new Date(s.lastChecked).getTime() : 0;
    var daysSince = lastChecked ? Math.floor((now - lastChecked) / (24 * 60 * 60 * 1000)) : 999;

    if (daysSince < 7) {
      freshCount++;
    } else if (daysSince < 30) {
      agingCount++;
    } else {
      staleCount++;
      staleRepos.push({ name: repo.name, days: daysSince === 999 ? "never" : daysSince + "d" });
    }
  }

  // Sort stale repos
  staleRepos.sort(function (a, b) {
    if (a.days === "never") return -1;
    if (b.days === "never") return 1;
    return parseInt(b.days) - parseInt(a.days);
  });

  // Build message
  var today = new Date().toLocaleDateString("en-US", {
    timeZone: "America/Chicago",
    month: "short",
    day: "numeric",
  });

  var message = ":bar_chart: *Deploy Freshness Summary (" + today + ")*\n\n";
  message += ":large_green_circle: Fresh (<7d): *" + freshCount + "* repos\n";
  message += ":large_yellow_circle: Aging (7-30d): *" + agingCount + "* repos\n";
  message += ":red_circle: Stale (30d+): *" + staleCount + "* repos\n";

  if (staleRepos.length > 0) {
    message += "\n*Stale repos:*\n";
    // Show top 10 max to avoid spam
    var showCount = Math.min(staleRepos.length, 10);
    for (var j = 0; j < showCount; j++) {
      message += "  • `" + staleRepos[j].name + "` — " + staleRepos[j].days + "\n";
    }
    if (staleRepos.length > 10) {
      message += "  _...and " + (staleRepos.length - 10) + " more (see attached dashboard)_\n";
    }
  }

  message += "\n_Full dashboard attached below. Download and open in browser for the complete table._";

  // Post the summary message
  await slackPost(SLACK_CHANNEL, message);
  console.log("Summary message posted to channel.");

  // Upload the HTML dashboard file
  if (fs.existsSync(DASHBOARD_FILE)) {
    var fileId = await slackUploadFile(
      SLACK_CHANNEL,
      DASHBOARD_FILE,
      "deploy-freshness-dashboard.html",
      "Deploy Freshness Dashboard - " + today
    );
    if (fileId) {
      console.log("Dashboard file uploaded successfully.");
    } else {
      console.error("Dashboard file upload failed.");
    }
  } else {
    console.log("Dashboard file not found, skipping upload.");
  }
}

main().catch(function (err) {
  console.error("Fatal error:", err);
  process.exit(1);
});
