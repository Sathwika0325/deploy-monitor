#!/usr/bin/env node
/**
 * post-dashboard.js
 *
 * Posts the deploy freshness summary to a Slack channel as a rich
 * inline text message (no file attachment needed — renders directly in Slack).
 *
 * Shows: stale + aging repos listed individually, fresh count summarized.
 *
 * Required env vars:
 *   SLACK_BOT_TOKEN        - Slack Bot token with chat:write scope
 *   SLACK_DASHBOARD_CHANNEL - Channel ID for #deploy-dashboard
 */

var fs = require("fs");
var path = require("path");

var SLACK_BOT_TOKEN = process.env.SLACK_BOT_TOKEN;
var SLACK_CHANNEL = process.env.SLACK_DASHBOARD_CHANNEL;

var REPOS_FILE = path.join(__dirname, "repos.json");
var STATE_FILE = path.join(__dirname, "state.json");

function slackPost(channel, text) {
  return fetch("https://slack.com/api/chat.postMessage", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + SLACK_BOT_TOKEN,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ channel: channel, text: text, unfurl_links: false }),
  })
    .then(function (res) { return res.json(); })
    .then(function (data) {
      if (!data.ok) console.error("Slack error: " + data.error);
      return data;
    });
}

function main() {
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
  var freshRepos = [];
  var agingRepos = [];
  var staleRepos = [];

  for (var i = 0; i < config.repos.length; i++) {
    var repo = config.repos[i];
    var s = state[repo.name];
    var lastChecked = s && s.lastChecked ? new Date(s.lastChecked).getTime() : 0;
    var daysSince = lastChecked ? Math.floor((now - lastChecked) / (24 * 60 * 60 * 1000)) : 999;

    var entry = { name: repo.name, days: daysSince === 999 ? "never" : daysSince };

    if (daysSince < 7) {
      freshRepos.push(entry);
    } else if (daysSince < 30) {
      agingRepos.push(entry);
    } else {
      staleRepos.push(entry);
    }
  }

  // Sort aging and stale by days descending
  staleRepos.sort(function (a, b) {
    if (a.days === "never") return -1;
    if (b.days === "never") return 1;
    return b.days - a.days;
  });
  agingRepos.sort(function (a, b) { return b.days - a.days; });

  // Build message
  var today = new Date().toLocaleDateString("en-US", {
    timeZone: "America/Chicago",
    month: "short",
    day: "numeric",
  });

  var msg = ":bar_chart: *Deploy Freshness Dashboard (" + today + ")*\n\n";
  msg += ":large_green_circle: Fresh (<7d): *" + freshRepos.length + "* repos\n";
  msg += ":large_yellow_circle: Aging (7-30d): *" + agingRepos.length + "* repos\n";
  msg += ":red_circle: Stale (30d+): *" + staleRepos.length + "* repos\n";

  // Stale repos (listed individually)
  if (staleRepos.length > 0) {
    msg += "\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n";
    msg += ":red_circle: *STALE REPOS:*\n";
    var staleShow = Math.min(staleRepos.length, 15);
    for (var j = 0; j < staleShow; j++) {
      var days = staleRepos[j].days === "never" ? "never deployed" : staleRepos[j].days + "d";
      msg += "  • `" + staleRepos[j].name + "` — " + days + "\n";
    }
    if (staleRepos.length > 15) {
      msg += "  _...and " + (staleRepos.length - 15) + " more_\n";
    }
  }

  // Aging repos (listed individually)
  if (agingRepos.length > 0) {
    msg += "\n:large_yellow_circle: *AGING REPOS:*\n";
    var agingShow = Math.min(agingRepos.length, 10);
    for (var k = 0; k < agingShow; k++) {
      msg += "  • `" + agingRepos[k].name + "` — " + agingRepos[k].days + "d\n";
    }
    if (agingRepos.length > 10) {
      msg += "  _...and " + (agingRepos.length - 10) + " more_\n";
    }
  }

  msg += "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n";
  msg += "_" + config.repos.length + " repos monitored | Updated daily 8AM CT_";

  // Post
  return slackPost(SLACK_CHANNEL, msg).then(function () {
    console.log("Dashboard summary posted to #deploy-dashboard.");
  });
}

main().catch(function (err) {
  console.error("Fatal error:", err);
  process.exit(1);
});
