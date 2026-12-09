#!/usr/bin/env node
/**
 * deploy-monitor/check-deploys.js
 *
 * Checks each monitored repo for:
 *   1. New SUCCESSFUL deploy workflow runs on the PROD branch → Slack CHANNEL (🚀)
 *   2. New FAILED deploy workflow runs → Slack CHANNEL alert (🔴)
 *   3. Staleness threshold crossings → Slack CHANNEL alert (⚠️)
 *
 * Every deploy message carries the PR and the Jira key behind the commit, so
 * support can tell what changed without opening GitHub.
 *
 * The prod branch is "main" unless repos.json sets "prodBranch" for that repo.
 * Updates state.json to prevent duplicate notifications.
 *
 * Required env vars:
 *   GITHUB_TOKEN    - Fine-grained PAT with actions:read on collaterate org
 *                     (add Pull requests: read so the PR title can be looked up)
 *   SLACK_BOT_TOKEN - Slack Bot token with chat:write scope
 *   SLACK_ALERT_CHANNEL - Channel ID for deploy/failure/staleness posts (default: C0BS6F600BW)
 * Optional:
 *   DRY_RUN=1       - Print the Slack messages instead of posting; state.json is not written
 */

const fs = require("fs");
const path = require("path");

const GITHUB_TOKEN = process.env.GITHUB_TOKEN;
const SLACK_BOT_TOKEN = process.env.SLACK_BOT_TOKEN;
const SLACK_ALERT_CHANNEL = process.env.SLACK_ALERT_CHANNEL || "C0BS6F600BW";
const DRY_RUN = process.env.DRY_RUN === "1";
const STALE_DAYS = 30;
const JIRA_BASE_URL = "https://collaterate.atlassian.net/browse/";
const JIRA_KEY_PATTERN = /\b[A-Z][A-Z0-9]+-\d+\b/;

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

/**
 * Finds the PR and Jira key behind a workflow run. Never throws: a failed
 * lookup just leaves those fields empty so the deploy is still reported.
 */
async function describeChange(owner, repoName, run) {
  const message = run.head_commit?.message || "";
  const subject = message.split("\n")[0];
  let pr = null;

  try {
    const prs = await githubGet(
      `https://api.github.com/repos/${owner}/${repoName}/commits/${run.head_sha}/pulls`
    );
    const found = prs.find((p) => p.merged_at) || prs[0];
    if (found) pr = { number: found.number, title: found.title, url: found.html_url, branch: found.head?.ref || "" };
  } catch (err) {
    console.warn(`PR lookup failed for ${repoName}@${run.head_sha?.substring(0, 7)}: ${err.message}`);
  }

  if (!pr) {
    // "Merge pull request #12 from ..." or squash "Title (#12)"
    const match = message.match(/Merge pull request #(\d+)/) || subject.match(/\(#(\d+)\)\s*$/);
    if (match) {
      pr = { number: Number(match[1]), title: subject, url: `https://github.com/${owner}/${repoName}/pull/${match[1]}`, branch: "" };
    }
  }

  const jiraMatch = [pr?.title, pr?.branch, subject, run.head_branch]
    .map((text) => (text || "").match(JIRA_KEY_PATTERN))
    .find(Boolean);

  return { pr, subject, jiraKey: jiraMatch ? jiraMatch[0] : null };
}

function formatChange(change) {
  const prText = change.pr ? `<${change.pr.url}|#${change.pr.number} ${change.pr.title}>` : "no PR found";
  const jiraText = change.jiraKey ? `<${JIRA_BASE_URL}${change.jiraKey}|${change.jiraKey}>` : "no Jira key";
  return `PR: ${prText} | Jira: ${jiraText}`;
}

/**
 * Several deploy workflows also run when a branch is deleted (to remove its stage). GitHub labels such a run
 * with the default branch, so a feature branch deleted after a merge looked like a failed or successful prod
 * deploy. Only runs that could have deployed count.
 */
function isDeployRun(run) {
  return run.event !== "delete";
}

function formatTime(isoDate) {
  return new Date(isoDate).toLocaleString("en-US", { timeZone: "America/Chicago", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

/** What the dashboard keeps about a deploy: who, when, and the PR and Jira key behind it. */
function summarizeChange(run, change) {
  return {
    at: run.updated_at,
    actor: run.actor?.login || "unknown",
    sha: run.head_sha?.substring(0, 7) || "",
    runUrl: run.html_url,
    prNumber: change.pr?.number || null,
    prTitle: change.pr?.title || change.subject || "",
    prUrl: change.pr?.url || null,
    jiraKey: change.jiraKey,
  };
}

/** Same summary for a commit on the prod branch (repos deployed by a pipeline GitHub cannot see). */
async function summarizeCommit(owner, repoName, branch, commit) {
  const change = await describeChange(owner, repoName, {
    head_sha: commit.sha,
    head_branch: branch,
    head_commit: { message: commit.commit?.message || "" },
  });
  return {
    at: commit.commit?.committer?.date || commit.commit?.author?.date,
    actor: commit.author?.login || commit.commit?.author?.name || "unknown",
    sha: commit.sha.substring(0, 7),
    commitUrl: commit.html_url,
    prNumber: change.pr?.number || null,
    prTitle: change.pr?.title || change.subject || "",
    prUrl: change.pr?.url || null,
    jiraKey: change.jiraKey,
  };
}

/** Rebuilds the shape formatChange() reads from a stored summary. */
function changeOf(summary) {
  return {
    pr: summary.prNumber ? { number: summary.prNumber, title: summary.prTitle, url: summary.prUrl } : null,
    jiraKey: summary.jiraKey,
  };
}

async function main() {
  if (!GITHUB_TOKEN) { console.error("ERROR: GITHUB_TOKEN required"); process.exit(1); }
  if (!SLACK_BOT_TOKEN && !DRY_RUN) { console.error("ERROR: SLACK_BOT_TOKEN required"); process.exit(1); }

  const config = JSON.parse(fs.readFileSync(REPOS_FILE, "utf8"));
  const owner = config.owner;
  const repos = config.repos;

  let state = {};
  try { const raw = fs.readFileSync(STATE_FILE, "utf8").trim(); if (raw) state = JSON.parse(raw); } catch { state = {}; }

  const newDeploys = [];
  const newMerges = [];
  const newFailures = [];
  const newlyStale = [];
  const errors = [];
  const recent = Array.isArray(state._recent) ? state._recent : [];

  console.log(`Checking ${repos.length} repos for deploys, failures, and staleness...`);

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
          state[repo.name].lastMerge = await summarizeCommit(owner, repo.name, prodBranch, commits[0]);
        } else if (commits[0].sha !== lastSeenSha) {
          const seenIndex = commits.findIndex((c) => c.sha === lastSeenSha);
          const fresh = (seenIndex === -1 ? commits : commits.slice(0, seenIndex)).reverse();
          for (const commit of fresh) {
            const summary = await summarizeCommit(owner, repo.name, prodBranch, commit);
            newMerges.push({ repo: repo.name, branch: prodBranch, commitUrl: commit.html_url, ...summary });
            recent.push({ kind: "merged", repo: repo.name, ...summary });
            state[repo.name].lastMerge = summary;
          }
          state[repo.name].lastMergedSha = commits[0].sha;
        }
        continue;
      }

      // ─── 1. Check for SUCCESSFUL runs on the PROD branch ───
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
          state[repo.name].lastDeploy = summarizeChange(latestRun, await describeChange(owner, repo.name, latestRun));
        } else if (latestRun.id > lastSeenId) {
          const newRuns = successRuns.filter((r) => r.id > lastSeenId).reverse();

          for (const run of newRuns) {
            const change = await describeChange(owner, repo.name, run);
            newDeploys.push({
              repo: repo.name, branch: run.head_branch,
              actor: run.actor?.login || "unknown", runUrl: run.html_url,
              runId: run.id, updatedAt: run.updated_at,
              headSha: run.head_sha?.substring(0, 7) || "",
              change,
            });
            const summary = summarizeChange(run, change);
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

      // ─── 2. Check for FAILED runs ───
      const failUrl =
        `https://api.github.com/repos/${owner}/${repo.name}/actions/workflows/${repo.workflow}/runs` +
        `?status=failure&per_page=10&exclude_pull_requests=true`;
      const failData = await githubGet(failUrl);
      const failRuns = (failData.workflow_runs || []).filter(isDeployRun);

      if (failRuns.length > 0) {
        const lastFailedId = state[repo.name].lastFailedRunId;
        const latestFail = failRuns[0];

        if (!lastFailedId || latestFail.id > lastFailedId) {
          const change = await describeChange(owner, repo.name, latestFail);
          newFailures.push({
            repo: repo.name, branch: latestFail.head_branch,
            actor: latestFail.actor?.login || "unknown",
            runUrl: latestFail.html_url, runId: latestFail.id,
            updatedAt: latestFail.updated_at,
            commitMsg: change.subject || latestFail.display_title || "",
            change,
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

  // Save state (the dashboard's recent-activity feed keeps the latest 40 events)
  state._recent = recent.sort((a, b) => new Date(a.at) - new Date(b.at)).slice(-40);
  if (!DRY_RUN) fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
  console.log(`State saved. Successes: ${newDeploys.length}, Merges: ${newMerges.length}, Failures: ${newFailures.length}, Newly stale: ${newlyStale.length}`);

  // ─── Send MERGED-TO-PROD-BRANCH notifications for pipeline-deployed repos (Channel) ───
  if (newMerges.length > 0) {
    let message = `:hourglass_flowing_sand: *${newMerges.length} merge(s) to the prod branch, prod deploy NOT confirmed*\n`;
    message += `_These repos deploy through an AWS pipeline that waits for approval. Merged does not mean live._\n\n`;
    const grouped = {};
    for (const m of newMerges) { if (!grouped[m.repo]) grouped[m.repo] = []; grouped[m.repo].push(m); }
    for (const [repo, merges] of Object.entries(grouped)) {
      message += `*${owner}/${repo}*\n`;
      for (const m of merges) {
        message += `  • \`${m.branch}\` by ${m.actor} — ${formatTime(m.at)}\n`;
        message += `    ${formatChange(changeOf(m))}\n`;
        message += `    <${m.commitUrl}|${m.sha}>\n`;
      }
      message += "\n";
    }
    await slackPost(SLACK_ALERT_CHANNEL, message);
    console.log("Merge message sent to channel.");
  }

  // ─── Send SUCCESS notifications (Channel) ───
  if (newDeploys.length > 0) {
    const grouped = {};
    for (const d of newDeploys) { if (!grouped[d.repo]) grouped[d.repo] = []; grouped[d.repo].push(d); }

    let message = `:rocket: *${newDeploys.length} new prod deployment(s)*\n\n`;
    for (const [repo, deploys] of Object.entries(grouped)) {
      message += `*${owner}/${repo}*\n`;
      for (const d of deploys) {
        message += `  • \`${d.branch}\` by ${d.actor} — ${formatTime(d.updatedAt)}\n`;
        message += `    ${formatChange(d.change)}\n`;
        message += `    <${d.runUrl}|View run>\n`;
      }
      message += "\n";
    }
    await slackPost(SLACK_ALERT_CHANNEL, message);
    console.log("Prod deploy message sent to channel.");
  }

  // ─── Send FAILURE alerts (Channel) ───
  if (newFailures.length > 0) {
    let message = `:red_circle: *${newFailures.length} deploy FAILURE(s) detected*\n\n`;
    for (const f of newFailures) {
      message += `*${owner}/${f.repo}*\n`;
      message += `  • Branch: \`${f.branch}\` | By: ${f.actor} | ${formatTime(f.updatedAt)}\n`;
      if (f.commitMsg) message += `  • Commit: ${f.commitMsg}\n`;
      message += `  • ${formatChange(f.change)}\n`;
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
