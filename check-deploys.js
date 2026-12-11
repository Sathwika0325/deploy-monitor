#!/usr/bin/env node
/**
 * deploy-monitor/check-deploys.js
 *
 * Tells the support team when a fix reaches prod. For each monitored repo it checks:
 *   1. "workflow" repos: a new SUCCESSFUL deploy run on the prod branch  -> Slack post (🚀)
 *   2. "pipeline" repos: a new commit on the prod branch, deployed later by an AWS pipeline that waits for
 *      approval                                                          -> Slack post (⏳, deploy not confirmed)
 *
 * Each post says what went to prod: the PR, a short description, every Jira key found, the Jira summary and
 * status, and the helpdesk (Freshservice) ticket the Jira came from. Failures and staleness are NOT posted to
 * Slack; they stay in state.json for the dashboard badges.
 *
 * The dashboard's deployment log (state.json "_recent") keeps only keys and numbers, never Jira summaries or
 * descriptions, because the repo is public.
 *
 * The prod branch is "main" unless repos.json sets "prodBranch" for that repo.
 *
 * Required env vars:
 *   GITHUB_TOKEN    - Token that can read Actions, Contents and Pull requests of the collaterate repos
 *   SLACK_BOT_TOKEN - Slack Bot token with chat:write scope
 * Optional:
 *   SLACK_ALERT_CHANNEL - Channel for the posts (default: C0BS6F600BW)
 *   JIRA_EMAIL, JIRA_API_TOKEN - Atlassian login that can read Jira. Without them the posts show the Jira keys
 *                         only, with no summary and no helpdesk ticket number.
 *   DRY_RUN=1       - Print the Slack posts instead of sending them; state.json is not written
 */

const fs = require("fs");
const path = require("path");
const {
  jiraUrl, ticketUrl, extractJiraKeys, adfToText, extractHelpdeskTickets, shortDescription, slackEscape,
} = require("./change-details");

const GITHUB_TOKEN = process.env.GITHUB_TOKEN;
const SLACK_BOT_TOKEN = process.env.SLACK_BOT_TOKEN;
const SLACK_ALERT_CHANNEL = process.env.SLACK_ALERT_CHANNEL || "C0BS6F600BW";
const JIRA_EMAIL = process.env.JIRA_EMAIL;
const JIRA_API_TOKEN = process.env.JIRA_API_TOKEN;
const JIRA_API_URL = "https://collaterate.atlassian.net/rest/api/3/issue/";
const DRY_RUN = process.env.DRY_RUN === "1";
const STALE_DAYS = 30;
const RECENT_LIMIT = 200; // events kept for the dashboard's deployment log
const MAX_JIRA_KEYS = 8; // per post, so a big release stays readable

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
  if (DRY_RUN) {
    console.log(`--- DRY RUN: would post to ${channel} ---\n${text}\n`);
    return { ok: true };
  }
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

function formatTime(isoDate) {
  return new Date(isoDate).toLocaleString("en-US", { timeZone: "America/Chicago", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

/**
 * Several deploy workflows also run when a branch is deleted (to remove its stage). GitHub labels such a run
 * with the default branch, so a feature branch deleted after a merge looked like a failed or successful prod
 * deploy. Only runs that could have deployed count.
 */
function isDeployRun(run) {
  return run.event !== "delete";
}

// ─── Jira ───

const jiraCache = new Map();

/** Summary, status and helpdesk ticket numbers of a Jira issue, or null when Jira cannot be read. */
async function loadJira(key) {
  if (!JIRA_EMAIL || !JIRA_API_TOKEN) return null;
  if (jiraCache.has(key)) return jiraCache.get(key);

  let result = null;
  try {
    const res = await fetch(`${JIRA_API_URL}${key}?fields=summary,status,description,comment`, {
      headers: {
        Authorization: `Basic ${Buffer.from(`${JIRA_EMAIL}:${JIRA_API_TOKEN}`).toString("base64")}`,
        Accept: "application/json",
      },
    });
    if (res.ok) {
      const fields = (await res.json()).fields || {};
      let tickets = extractHelpdeskTickets(adfToText(fields.description));
      if (tickets.length === 0) {
        // Fall back to the comments the Freshservice integration adds to the issue.
        tickets = extractHelpdeskTickets((fields.comment?.comments || []).map((c) => adfToText(c.body)).join("\n"));
      }
      result = { key, summary: fields.summary || "", status: fields.status?.name || "", tickets };
    } else {
      console.warn(`Jira lookup for ${key} failed: HTTP ${res.status}`);
    }
  } catch (err) {
    console.warn(`Jira lookup for ${key} failed: ${err.message}`);
  }
  jiraCache.set(key, result);
  return result;
}

// ─── What a change is ───

/**
 * The PR behind a run, its description, and the Jira issues it mentions. Never throws: a failed lookup leaves
 * those fields empty so the deploy is still reported.
 */
async function describeChange(owner, repoName, run, jiraProjects) {
  const message = run.head_commit?.message || "";
  const subject = message.split("\n")[0];
  let pr = null;

  try {
    const prs = await githubGet(
      `https://api.github.com/repos/${owner}/${repoName}/commits/${run.head_sha}/pulls`
    );
    const found = prs.find((p) => p.merged_at) || prs[0];
    if (found) {
      pr = { number: found.number, title: found.title, url: found.html_url, branch: found.head?.ref || "", body: found.body || "" };
    }
  } catch (err) {
    console.warn(`PR lookup failed for ${repoName}@${run.head_sha?.substring(0, 7)}: ${err.message}`);
  }

  if (!pr) {
    // "Merge pull request #12 from ..." or squash "Title (#12)"
    const match = message.match(/Merge pull request #(\d+)/) || subject.match(/\(#(\d+)\)\s*$/);
    if (match) {
      pr = { number: Number(match[1]), title: subject, url: `https://github.com/${owner}/${repoName}/pull/${match[1]}`, branch: "", body: "" };
    }
  }

  const keys = extractJiraKeys([pr?.title, pr?.branch, subject, run.head_branch, pr?.body, message], jiraProjects).slice(0, MAX_JIRA_KEYS);
  const jira = [];
  for (const key of keys) {
    jira.push((await loadJira(key)) || { key, summary: "", status: "", tickets: [] });
  }

  return {
    pr,
    subject,
    description: shortDescription(pr?.body || ""),
    jira,
    jiraChecked: Boolean(JIRA_EMAIL && JIRA_API_TOKEN),
  };
}

/** What the dashboard log keeps: who, when, the PR, Jira keys and helpdesk numbers. No summaries or text. */
function summarize(base, change) {
  return {
    ...base,
    prNumber: change.pr?.number || null,
    prTitle: change.pr?.title || change.subject || "",
    prUrl: change.pr?.url || null,
    jiraKeys: change.jira.map((j) => j.key),
    tickets: [...new Set(change.jira.flatMap((j) => j.tickets))],
  };
}

function summarizeRun(run, change) {
  return summarize({
    at: run.updated_at,
    actor: run.actor?.login || "unknown",
    sha: run.head_sha?.substring(0, 7) || "",
    runUrl: run.html_url,
  }, change);
}

async function summarizeCommit(owner, repoName, branch, commit, jiraProjects) {
  const change = await describeChange(owner, repoName, {
    head_sha: commit.sha,
    head_branch: branch,
    head_commit: { message: commit.commit?.message || "" },
  }, jiraProjects);
  const summary = summarize({
    at: commit.commit?.committer?.date || commit.commit?.author?.date,
    actor: commit.author?.login || commit.commit?.author?.name || "unknown",
    sha: commit.sha.substring(0, 7),
    commitUrl: commit.html_url,
  }, change);
  return { summary, change };
}

// ─── Slack text ───

function formatJiraLines(change) {
  if (change.jira.length === 0) return "    Jira: none found in the PR title or description\n";
  let text = "    *Jira / helpdesk:*\n";
  for (const j of change.jira) {
    const summary = j.summary ? ` ${slackEscape(j.summary)}` : "";
    const status = j.status ? ` (${slackEscape(j.status)})` : "";
    let helpdesk = "";
    if (j.tickets.length > 0) {
      helpdesk = ` — helpdesk ${j.tickets.map((t) => `<${ticketUrl(t)}|#${t}>`).join(", ")}`;
    } else if (change.jiraChecked && j.summary) {
      helpdesk = " — no helpdesk ticket linked";
    }
    text += `      • <${jiraUrl(j.key)}|${j.key}>${summary}${status}${helpdesk}\n`;
  }
  if (!change.jiraChecked) text += "      _(Jira login not set up, so no summaries or helpdesk numbers)_\n";
  return text;
}

function formatUpdate(headline, owner, repoName, detail, change, link) {
  let text = `${headline} *${owner}/${repoName}*\n`;
  text += `    ${detail}\n`;
  text += change.pr ? `    PR: <${change.pr.url}|#${change.pr.number} ${slackEscape(change.pr.title)}>\n` : "    PR: not found\n";
  if (change.description) text += `    What went out: ${slackEscape(change.description)}\n`;
  text += formatJiraLines(change);
  text += `    ${link}\n`;
  return text;
}

async function main() {
  if (!GITHUB_TOKEN) { console.error("ERROR: GITHUB_TOKEN required"); process.exit(1); }
  if (!SLACK_BOT_TOKEN && !DRY_RUN) { console.error("ERROR: SLACK_BOT_TOKEN required"); process.exit(1); }

  const config = JSON.parse(fs.readFileSync(REPOS_FILE, "utf8"));
  const owner = config.owner;
  const repos = config.repos;
  const jiraProjects = config.jiraProjects || [];

  let state = {};
  try { const raw = fs.readFileSync(STATE_FILE, "utf8").trim(); if (raw) state = JSON.parse(raw); } catch { state = {}; }

  const posts = [];
  const errors = [];
  const recent = Array.isArray(state._recent) ? state._recent : [];
  let failuresSeen = 0;
  let staleSeen = 0;

  console.log(`Checking ${repos.length} repos for prod deploys...`);

  for (const repo of repos) {
    const tracking = repo.tracking || "workflow";
    if (tracking === "none") continue; // no deploy signal known: the dashboard lists these as not tracked

    try {
      // Initialize state for this repo if needed
      if (!state[repo.name]) state[repo.name] = {};

      if (tracking === "pipeline") {
        // Deployed by an AWS pipeline that GitHub cannot see. The only signal is a new commit on the
        // prod branch, which starts the prod pipeline; that pipeline waits for a manual approval,
        // so this reports "merged", never "deployed".
        const prodBranch = repo.prodBranch || "main";
        const commits = await githubGet(
          `https://api.github.com/repos/${owner}/${repo.name}/commits?sha=${encodeURIComponent(prodBranch)}&per_page=10`
        );
        if (commits.length === 0) continue;

        const lastSeenSha = state[repo.name].lastMergedSha;
        if (!lastSeenSha) {
          // First look: record the baseline quietly.
          state[repo.name].lastMergedSha = commits[0].sha;
          state[repo.name].lastMerge = (await summarizeCommit(owner, repo.name, prodBranch, commits[0], jiraProjects)).summary;
        } else if (commits[0].sha !== lastSeenSha) {
          const seenIndex = commits.findIndex((c) => c.sha === lastSeenSha);
          const fresh = (seenIndex === -1 ? commits : commits.slice(0, seenIndex)).reverse();
          const announcedPrs = new Set();
          for (const commit of fresh) {
            const { summary, change } = await summarizeCommit(owner, repo.name, prodBranch, commit, jiraProjects);
            state[repo.name].lastMerge = summary;
            // Several commits of one PR reaching the prod branch are one update, not one post each.
            if (summary.prNumber && announcedPrs.has(summary.prNumber)) continue;
            if (summary.prNumber) announcedPrs.add(summary.prNumber);
            posts.push(formatUpdate(
              ":hourglass_flowing_sand: *Merged to prod branch, prod deploy NOT confirmed:*", owner, repo.name,
              `\`${prodBranch}\` by ${summary.actor} — ${formatTime(summary.at)}. This repo deploys through an AWS pipeline that waits for approval; merged does not mean live.`,
              change, `<${summary.commitUrl}|${summary.sha}>`));
            recent.push({ kind: "merged", repo: repo.name, ...summary });
          }
          state[repo.name].lastMergedSha = commits[0].sha;
        }
        continue;
      }

      // ─── 1. SUCCESSFUL runs on the PROD branch ───
      const prodBranch = repo.prodBranch || "main";
      const successUrl =
        `https://api.github.com/repos/${owner}/${repo.name}/actions/workflows/${repo.workflow}/runs` +
        `?status=success&branch=${encodeURIComponent(prodBranch)}&per_page=10&exclude_pull_requests=true`;
      const successData = await githubGet(successUrl);
      const successRuns = (successData.workflow_runs || []).filter(isDeployRun);

      if (successRuns.length > 0) {
        const lastSeenId = state[repo.name].lastProdRunId;
        const latestRun = successRuns[0];

        if (!lastSeenId) {
          // First look at this repo: record the baseline quietly so an old deploy
          // is not announced as if it just happened.
          state[repo.name].lastProdRunId = latestRun.id;
          state[repo.name].lastRunId = latestRun.id;
          state[repo.name].lastChecked = latestRun.updated_at;
          state[repo.name].lastDeploy = summarizeRun(latestRun, await describeChange(owner, repo.name, latestRun, jiraProjects));
        } else if (latestRun.id > lastSeenId) {
          const newRuns = successRuns.filter((r) => r.id > lastSeenId).reverse();

          for (const run of newRuns) {
            const change = await describeChange(owner, repo.name, run, jiraProjects);
            const summary = summarizeRun(run, change);
            posts.push(formatUpdate(
              ":rocket: *Prod update:*", owner, repo.name,
              `Deployed \`${run.head_branch}\` by ${summary.actor} — ${formatTime(run.updated_at)}`,
              change, `<${run.html_url}|View run>`));
            recent.push({ kind: "deployed", repo: repo.name, ...summary });
            state[repo.name].lastDeploy = summary;
          }

          state[repo.name].lastProdRunId = latestRun.id;
          state[repo.name].lastRunId = latestRun.id;
          state[repo.name].lastChecked = latestRun.updated_at;
          // Reset stale notification since repo just deployed
          state[repo.name].wasStaleNotified = false;
        }
      }

      // ─── 2. FAILED runs: kept in state for the dashboard badge, not posted to Slack ───
      const failUrl =
        `https://api.github.com/repos/${owner}/${repo.name}/actions/workflows/${repo.workflow}/runs` +
        `?status=failure&per_page=10&exclude_pull_requests=true`;
      const failData = await githubGet(failUrl);
      const failRuns = (failData.workflow_runs || []).filter(isDeployRun);

      if (failRuns.length > 0) {
        const lastFailedId = state[repo.name].lastFailedRunId;
        const latestFail = failRuns[0];

        if (!lastFailedId || latestFail.id > lastFailedId) {
          failuresSeen++;
          state[repo.name].lastFailedRunId = latestFail.id;
          state[repo.name].lastFailedAt = latestFail.updated_at;
        }
      }

      // ─── 3. STALENESS: kept in state for the dashboard tag, not posted to Slack ───
      if (daysSince(state[repo.name].lastChecked) >= STALE_DAYS && !state[repo.name].wasStaleNotified) {
        staleSeen++;
        state[repo.name].wasStaleNotified = true;
      }

    } catch (err) {
      errors.push({ repo: repo.name, error: err.message });
      console.error(`Error checking ${repo.name}: ${err.message}`);
    }
  }

  // Save state (the dashboard's deployment log keeps the latest RECENT_LIMIT events)
  state._recent = recent.sort((a, b) => new Date(a.at) - new Date(b.at)).slice(-RECENT_LIMIT);
  if (!DRY_RUN) fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
  console.log(`State saved. Updates to post: ${posts.length}. Failures recorded: ${failuresSeen}. Newly stale recorded: ${staleSeen}.`);

  // One Slack post per prod update, so each reads on its own.
  for (const post of posts) {
    await slackPost(SLACK_ALERT_CHANNEL, post);
  }
  if (posts.length > 0) console.log(`${posts.length} prod update(s) sent to channel.`);

  if (errors.length > 0) {
    console.warn(`\n${errors.length} repo(s) had errors:`);
    for (const e of errors) console.warn(`  - ${e.repo}: ${e.error}`);
  }
}

main().catch((err) => { console.error("Fatal error:", err); process.exit(1); });
