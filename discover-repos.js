#!/usr/bin/env node
/**
 * discover-repos.js
 *
 * Auto-discovers new repos in the collaterate org that have deploy workflows
 * (cdk deploy, sls deploy, serverless deploy, sam deploy).
 *
 * READ-ONLY: Does not create branches or PRs.
 * Outputs findings to the Actions log and sends a Slack DM if new repos are found.
 *
 * Required env vars:
 *   GITHUB_TOKEN    - PAT with Actions:Read, Contents:Read, Metadata:Read
 *   SLACK_BOT_TOKEN - Slack Bot token with chat:write scope
 *   SLACK_USER_ID   - Your Slack user ID (default: U09G309NEQL)
 */

const fs = require("fs");
const path = require("path");

const GITHUB_TOKEN = process.env.GITHUB_TOKEN;
const SLACK_BOT_TOKEN = process.env.SLACK_BOT_TOKEN;
const SLACK_USER_ID = process.env.SLACK_USER_ID || "U09G309NEQL";
const ORG = "collaterate";
const REPOS_FILE = path.join(__dirname, "repos.json");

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
    throw new Error(`GitHub API ${res.status}: ${text.slice(0, 200)}`);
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

/**
 * Paginate through all org repos
 */
async function getAllOrgRepos() {
  const repos = [];
  let page = 1;
  while (true) {
    const batch = await githubGet(
      `https://api.github.com/orgs/${ORG}/repos?per_page=100&page=${page}`
    );
    if (batch.length === 0) break;
    repos.push(...batch);
    if (batch.length < 100) break;
    page++;
  }
  return repos;
}

/**
 * Check if a repo has a deploy workflow
 * Returns { workflow, command } or null
 */
async function findDeployWorkflow(repoName) {
  try {
    const contents = await githubGet(
      `https://api.github.com/repos/${ORG}/${repoName}/contents/.github/workflows`
    );

    for (const file of contents) {
      if (!file.name.endsWith(".yml") && !file.name.endsWith(".yaml")) continue;

      try {
        const fileData = await githubGet(file.url);
        const decoded = Buffer.from(fileData.content, "base64").toString("utf8");

        if (/cdk\s+deploy/i.test(decoded)) {
          return { workflow: file.name, command: "cdk deploy" };
        }
        if (/sls\s+deploy/i.test(decoded)) {
          return { workflow: file.name, command: "sls deploy" };
        }
        if (/serverless\s+deploy/i.test(decoded)) {
          return { workflow: file.name, command: "serverless deploy" };
        }
        if (/sam\s+deploy/i.test(decoded)) {
          return { workflow: file.name, command: "sam deploy" };
        }
      } catch {
        // Individual file fetch failed, skip
      }
    }
  } catch {
    // No workflows directory or access error
  }
  return null;
}

/**
 * Check if existing repos.json entries still have valid repos/workflows
 */
async function findStaleEntries(currentRepos) {
  const stale = [];
  for (const repo of currentRepos) {
    if ((repo.tracking || "workflow") !== "workflow") continue; // pipeline/none repos have no workflow file
    try {
      await githubGet(`https://api.github.com/repos/${ORG}/${repo.name}`);
      await githubGet(
        `https://api.github.com/repos/${ORG}/${repo.name}/contents/.github/workflows/${repo.workflow}`
      );
    } catch (err) {
      stale.push({ name: repo.name, workflow: repo.workflow, error: err.message.slice(0, 100) });
    }
  }
  return stale;
}

async function main() {
  if (!GITHUB_TOKEN) {
    console.error("ERROR: GITHUB_TOKEN env var is required");
    process.exit(1);
  }

  // Load current repos.json
  const config = JSON.parse(fs.readFileSync(REPOS_FILE, "utf8"));
  const existingNames = new Set(config.repos.map((r) => r.name));

  console.log(`Current repos.json: ${config.repos.length} entries`);
  console.log(`Fetching all repos in ${ORG} org...`);

  // Get all org repos
  const allRepos = await getAllOrgRepos();
  console.log(`Found ${allRepos.length} repos total.\n`);

  // Check for new repos with deploy workflows
  const newFinds = [];

  for (const repo of allRepos) {
    if (existingNames.has(repo.name)) continue;
    if (repo.archived) continue;

    process.stdout.write(`  Checking ${repo.name}...`);
    const result = await findDeployWorkflow(repo.name);
    if (result) {
      newFinds.push({ name: repo.name, workflow: result.workflow, command: result.command });
      console.log(` FOUND (${result.command} in ${result.workflow})`);
    } else {
      console.log(" no deploy workflow");
    }
  }

  // Print results: new repos
  console.log("\n");
  if (newFinds.length > 0) {
    console.log("===========================================================");
    console.log("=== NEW REPOS DISCOVERED (add to repos.json manually) ===");
    console.log("===========================================================");
    for (const f of newFinds) {
      console.log(`  { "name": "${f.name}", "workflow": "${f.workflow}" }  // ${f.command}`);
    }
    console.log("===========================================================\n");
  } else {
    console.log("No new repos with deploy workflows found.\n");
  }

  // Check for stale/missing entries
  console.log("Checking existing entries for staleness...");
  const staleEntries = await findStaleEntries(config.repos);

  if (staleEntries.length > 0) {
    console.log("\n===========================================================");
    console.log("=== STALE/MISSING ENTRIES (consider removing from repos.json) ===");
    console.log("===========================================================");
    for (const s of staleEntries) {
      console.log(`  ${s.name} (${s.workflow}): ${s.error}`);
    }
    console.log("===========================================================\n");
  } else {
    console.log("All existing entries are valid.\n");
  }

  // Send Slack DM only if new repos were found
  if (newFinds.length > 0 && SLACK_BOT_TOKEN) {
    const repoList = newFinds.map((f) => `\`${f.name}\` (${f.command})`).join(", ");
    const message =
      `:mag: *${newFinds.length} new repo(s) found with deploy workflows*\n` +
      `${repoList}\n\n` +
      `Check the <https://github.com/Sathwika0325/deploy-monitor/actions|discover-repos Actions log> to review and add them to \`repos.json\` manually.`;
    await slackPost(message);
    console.log("Slack DM sent (new repos found).");
  } else {
    console.log("No Slack DM needed (nothing new).");
  }

  // Summary
  console.log("\n--- Summary ---");
  console.log(`  Org repos scanned: ${allRepos.length}`);
  console.log(`  Already monitored: ${config.repos.length}`);
  console.log(`  New discoveries:   ${newFinds.length}`);
  console.log(`  Stale entries:     ${staleEntries.length}`);
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
