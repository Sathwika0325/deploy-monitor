/**
 * change-details.js
 *
 * Pure helpers that pull the facts about a change out of text: Jira keys, helpdesk (Freshservice) ticket
 * numbers, and a short description. No network and no file access, so they can be tested with fixtures
 * (see test-change-details.js).
 */

const JIRA_BROWSE_URL = "https://collaterate.atlassian.net/browse/";
const HELPDESK_TICKET_URL = "https://helpdesk.thebernardgroup.com/a/tickets/";

function jiraUrl(key) {
  return `${JIRA_BROWSE_URL}${key}`;
}

function ticketUrl(number) {
  return `${HELPDESK_TICKET_URL}${number}`;
}

/**
 * Jira keys in the order they first appear. Only the given project prefixes count, because a generic
 * pattern also matches things like UTF-8 or SHA-256.
 */
function extractJiraKeys(texts, projects) {
  if (!projects || projects.length === 0) return [];
  const pattern = new RegExp(`\\b(?:${projects.join("|")})-\\d+\\b`, "g");
  const keys = [];
  for (const text of texts) {
    for (const match of (text || "").match(pattern) || []) {
      if (!keys.includes(match)) keys.push(match);
    }
  }
  return keys;
}

/** Plain text of an Atlassian Document Format value (Jira descriptions and comments), links included. */
function adfToText(node) {
  if (!node) return "";
  if (typeof node === "string") return node;
  let text = "";
  if (node.type === "text") {
    text += node.text || "";
    for (const mark of node.marks || []) {
      if (mark.type === "link" && mark.attrs?.href) text += ` ${mark.attrs.href} `;
    }
  }
  if (node.type === "hardBreak") text += "\n";
  for (const child of node.content || []) text += adfToText(child);
  if (["paragraph", "heading", "listItem"].includes(node.type)) text += "\n";
  return text;
}

/**
 * Helpdesk (Freshservice) ticket numbers: "Freshservice Ticket #INC-89875", ticket links on the helpdesk
 * or Freshservice domain, or a bare INC-89875. Same number, same ticket.
 */
function extractHelpdeskTickets(text) {
  const numbers = [];
  const add = (value) => { if (value && !numbers.includes(value)) numbers.push(value); };
  const input = text || "";
  for (const m of input.matchAll(/Freshservice Ticket\s*#?\s*(?:INC-)?(\d{3,})/gi)) add(m[1]);
  for (const m of input.matchAll(/(?:freshservice\.com|helpdesk\.thebernardgroup\.com)\/(?:a\/|helpdesk\/)?tickets\/(\d{3,})/gi)) add(m[1]);
  for (const m of input.matchAll(/\bINC-(\d{3,})\b/g)) add(m[1]);
  return numbers;
}

/**
 * A short plain-text description from a PR body: the "What" section when there is one, otherwise the start
 * of the body. Markdown marks are dropped and the length is capped at a word boundary.
 */
function shortDescription(body, max = 500) {
  if (!body) return "";
  let text = body.replace(/\r/g, "");
  const heading = text.match(/^#{1,4}[ \t]*What[^\n]*$/m);
  if (heading) {
    const rest = text.slice(heading.index + heading[0].length);
    const next = rest.search(/^#{1,4}[ \t]/m);
    const section = (next === -1 ? rest : rest.slice(0, next)).trim();
    if (section) text = section;
  }
  text = text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^#{1,6}\s*/gm, "")
    .replace(/[*_`]/g, "")
    .replace(/^\s*[-*]\s+/gm, "• ")
    .replace(/\s*\n\s*/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), max - 40))}…`;
}

/** Slack mrkdwn needs & < > escaped in text that is not a link. */
function slackEscape(text) {
  return (text || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

module.exports = { jiraUrl, ticketUrl, extractJiraKeys, adfToText, extractHelpdeskTickets, shortDescription, slackEscape };
