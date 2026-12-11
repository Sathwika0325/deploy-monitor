#!/usr/bin/env node
/** Run with: node test-change-details.js. Fixtures come from real PR and Jira text. */
const assert = require("assert");
const {
  extractJiraKeys, adfToText, extractHelpdeskTickets, shortDescription, slackEscape, ticketUrl, jiraUrl,
} = require("./change-details");

let passed = 0;
function test(name, fn) { fn(); passed++; console.log(`ok - ${name}`); }

const PROJECTS = ["TTI", "TEM", "COLLATERATE"];

test("jira keys: only known projects, unique, in order of appearance", () => {
  const keys = extractJiraKeys(
    ["Release develop to prod: TTI-26231 reorder fix", "see TTI-26231 and TEM-5, UTF-8, SHA-256, ISO-9660, COLLATERATE-88"],
    PROJECTS);
  assert.deepStrictEqual(keys, ["TTI-26231", "TEM-5", "COLLATERATE-88"]);
});

test("jira keys: none when no projects configured or no text", () => {
  assert.deepStrictEqual(extractJiraKeys(["TTI-1"], []), []);
  assert.deepStrictEqual(extractJiraKeys([null, undefined, ""], PROJECTS), []);
});

// Shape of the TTI-26231 description made by the Freshservice-Jira integration.
const ADF_DESCRIPTION = {
  type: "doc", version: 1,
  content: [{
    type: "paragraph",
    content: [
      { type: "text", text: "Freshservice Ticket #INC-89875 (" },
      { type: "text", text: "https://thebernardgroup.freshservice.com/a/tickets/89875", marks: [{ type: "link", attrs: { href: "https://thebernardgroup.freshservice.com/a/tickets/89875" } }] },
      { type: "text", text: ") - Instant Proof Reordering Issue." },
    ],
  }],
};

test("adf: text and link targets are read", () => {
  const text = adfToText(ADF_DESCRIPTION);
  assert.ok(text.includes("Freshservice Ticket #INC-89875"));
  assert.ok(text.includes("freshservice.com/a/tickets/89875"));
});

test("helpdesk ticket: found once from the integration text", () => {
  assert.deepStrictEqual(extractHelpdeskTickets(adfToText(ADF_DESCRIPTION)), ["89875"]);
});

test("helpdesk ticket: helpdesk-domain link in a comment", () => {
  assert.deepStrictEqual(
    extractHelpdeskTickets("Ticket: https://helpdesk.thebernardgroup.com/helpdesk/tickets/89875"), ["89875"]);
  assert.deepStrictEqual(
    extractHelpdeskTickets("https://helpdesk.thebernardgroup.com/a/tickets/89456?current_tab=details"), ["89456"]);
});

test("helpdesk ticket: several tickets, deduplicated; none gives an empty list", () => {
  assert.deepStrictEqual(extractHelpdeskTickets("INC-100001 and INC-100002, again INC-100001"), ["100001", "100002"]);
  assert.deepStrictEqual(extractHelpdeskTickets("no ticket here, order 2133194"), []);
  assert.deepStrictEqual(extractHelpdeskTickets(null), []);
});

const RELEASE_BODY = [
  "This releases `develop` to prod. Merging deploys prod (main -> prod via aws-deploy.yml). Main was last released 2026-11-09 (#271), so this ships **10 PRs**.",
  "",
  "## What changes",
  "**TTI-26231 fix (#283, #284).** On a reorder, a customer who uploaded new artwork could get the old proof and old artwork printed (prod order 2133194).",
  "- Uploading artwork invalidates the approved proof carried from the original order.",
  "- New artwork replaces carried artwork.",
  "",
  "## Rollout",
  "Nothing manual.",
].join("\n");

test("description: uses the What section, drops markdown and the next section", () => {
  const text = shortDescription(RELEASE_BODY);
  assert.ok(text.startsWith("TTI-26231 fix (#283, #284). On a reorder"));
  assert.ok(text.includes("• Uploading artwork invalidates"));
  assert.ok(!text.includes("Nothing manual"));
  assert.ok(!text.includes("**") && !text.includes("`"));
});

test("description: no What heading falls back to the start of the body", () => {
  assert.strictEqual(shortDescription("Fixes the thing.\n\nMore detail."), "Fixes the thing. More detail.");
});

test("description: long text is cut at a word with an ellipsis; empty is empty", () => {
  const long = "word ".repeat(300);
  const text = shortDescription(long, 100);
  assert.ok(text.length <= 101 && text.endsWith("…"));
  assert.strictEqual(shortDescription(""), "");
  assert.strictEqual(shortDescription(null), "");
});

test("slack escape and urls", () => {
  assert.strictEqual(slackEscape("a < b & c > d"), "a &lt; b &amp; c &gt; d");
  assert.strictEqual(ticketUrl("89875"), "https://helpdesk.thebernardgroup.com/a/tickets/89875");
  assert.strictEqual(jiraUrl("TTI-1"), "https://collaterate.atlassian.net/browse/TTI-1");
});

console.log(`\n${passed} tests passed`);
