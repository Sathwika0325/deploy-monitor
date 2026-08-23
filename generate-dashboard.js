#!/usr/bin/env node
/**
 * generate-dashboard.js
 *
 * Reads state.json and repos.json, generates a static HTML dashboard
 * at docs/index.html showing deploy freshness for all monitored repos.
 */

const fs = require("fs");
const path = require("path");

const REPOS_FILE = path.join(__dirname, "repos.json");
const STATE_FILE = path.join(__dirname, "state.json");
const OUTPUT_DIR = path.join(__dirname, "docs");
const OUTPUT_FILE = path.join(OUTPUT_DIR, "index.html");

// CDK repos use these workflow names typically
const SLS_WORKFLOWS = ["main.yml"];

function getType(workflow) {
  if (["main.yml"].includes(workflow)) return "Serverless";
  return "CDK";
}

function getBadge(days) {
  if (days === null) return { color: "#6c757d", label: "Never", bg: "#f8f9fa" };
  if (days < 7) return { color: "#198754", label: "Fresh", bg: "#d1e7dd" };
  if (days < 30) return { color: "#ffc107", label: "Aging", bg: "#fff3cd" };
  return { color: "#dc3545", label: "Stale", bg: "#f8d7da" };
}

function main() {
  const config = JSON.parse(fs.readFileSync(REPOS_FILE, "utf8"));
  let state = {};
  try {
    const raw = fs.readFileSync(STATE_FILE, "utf8").trim();
    if (raw) state = JSON.parse(raw);
  } catch (e) {
    state = {};
  }

  const now = Date.now();
  const rows = config.repos.map((repo) => {
    const s = state[repo.name];
    const lastChecked = s && s.lastChecked ? new Date(s.lastChecked) : null;
    const daysSince = lastChecked
      ? Math.floor((now - lastChecked.getTime()) / (24 * 60 * 60 * 1000))
      : null;
    const badge = getBadge(daysSince);
    return {
      name: repo.name,
      workflow: repo.workflow,
      type: getType(repo.workflow),
      lastDeploy: lastChecked ? lastChecked.toISOString().slice(0, 16).replace("T", " ") : "—",
      daysSince: daysSince !== null ? daysSince : 9999,
      daysSinceLabel: daysSince !== null ? `${daysSince}d` : "Never",
      badge,
    };
  });

  // Sort by staleness descending
  rows.sort((a, b) => b.daysSince - a.daysSince);

  const generated = new Date().toISOString().slice(0, 16).replace("T", " ") + " UTC";
  const freshCount = rows.filter((r) => r.daysSince < 7).length;
  const agingCount = rows.filter((r) => r.daysSince >= 7 && r.daysSince < 30).length;
  const staleCount = rows.filter((r) => r.daysSince >= 30 || r.daysSince === 9999).length;

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Deploy Freshness Dashboard</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #f5f7fa; padding: 24px; color: #333; }
    h1 { font-size: 1.6rem; margin-bottom: 4px; color: #2f5496; }
    .subtitle { color: #666; font-size: 0.85rem; margin-bottom: 20px; }
    .stats { display: flex; gap: 16px; margin-bottom: 20px; flex-wrap: wrap; }
    .stat { padding: 12px 20px; border-radius: 8px; font-weight: 600; font-size: 0.9rem; }
    .stat-fresh { background: #d1e7dd; color: #198754; }
    .stat-aging { background: #fff3cd; color: #856404; }
    .stat-stale { background: #f8d7da; color: #dc3545; }
    table { width: 100%; border-collapse: collapse; background: white; border-radius: 8px; overflow: hidden; box-shadow: 0 1px 3px rgba(0,0,0,0.1); }
    th { background: #2f5496; color: white; padding: 10px 12px; text-align: left; font-size: 0.8rem; text-transform: uppercase; letter-spacing: 0.5px; }
    td { padding: 8px 12px; border-bottom: 1px solid #eee; font-size: 0.85rem; }
    tr:last-child td { border-bottom: none; }
    tr:hover { background: #f8f9fa; }
    .badge { display: inline-block; padding: 2px 8px; border-radius: 4px; font-size: 0.75rem; font-weight: 600; }
    .repo-name { font-family: monospace; font-size: 0.8rem; }
    .type-tag { font-size: 0.7rem; padding: 2px 6px; border-radius: 3px; background: #e9ecef; color: #495057; }
    footer { margin-top: 20px; font-size: 0.75rem; color: #999; }
  </style>
</head>
<body>
  <h1>Deploy Freshness Dashboard</h1>
  <p class="subtitle">Monitoring ${rows.length} repos in collaterate org | Generated: ${generated}</p>
  
  <div class="stats">
    <div class="stat stat-fresh">🟢 Fresh (&lt;7d): ${freshCount}</div>
    <div class="stat stat-aging">🟡 Aging (7-30d): ${agingCount}</div>
    <div class="stat stat-stale">🔴 Stale (30d+): ${staleCount}</div>
  </div>

  <table>
    <thead>
      <tr>
        <th>Repo</th>
        <th>Type</th>
        <th>Last Deploy</th>
        <th>Days Ago</th>
        <th>Status</th>
      </tr>
    </thead>
    <tbody>
${rows
  .map(
    (r) => `      <tr>
        <td class="repo-name">${r.name}</td>
        <td><span class="type-tag">${r.type}</span></td>
        <td>${r.lastDeploy}</td>
        <td>${r.daysSinceLabel}</td>
        <td><span class="badge" style="background:${r.badge.bg};color:${r.badge.color}">${r.badge.label}</span></td>
      </tr>`
  )
  .join("\n")}
    </tbody>
  </table>

  <footer>
    Auto-generated by deploy-monitor. Refreshed daily at 8:00 AM CT.
  </footer>
</body>
</html>`;

  // Write output
  if (!fs.existsSync(OUTPUT_DIR)) {
    fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  }
  fs.writeFileSync(OUTPUT_FILE, html);
  console.log(`Dashboard generated: ${OUTPUT_FILE} (${rows.length} repos)`);
  console.log(`  Fresh: ${freshCount} | Aging: ${agingCount} | Stale: ${staleCount}`);
}

main();
