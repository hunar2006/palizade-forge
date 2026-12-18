// SPDX-License-Identifier: MIT
import api, { route } from "@forge/api";
import { normalizeAdf } from "./normalize/adf.js";
import type { Field } from "./tools.js";

type JiraClient = Pick<ReturnType<typeof api.asUser>, "requestJira">;

const ISSUE_KEY_RE = /^[A-Z][A-Z0-9_]{1,63}-[1-9][0-9]{0,19}$/;
const JIRA_ID_RE = /^[1-9][0-9]{0,19}$/;
const PAGE_SIZE = 50;
const MAX_COMMENT_PAGES = 20;
const MAX_COMMENTS = 500;
const MAX_RESPONSE_UNITS = 1024 * 1024;
const MAX_SUMMARY_UNITS = 64 * 1024;
const MAX_READ_UNITS = 256 * 1024;

export async function readIssueAsUser(key: string): Promise<Field[]> {
  return readIssue(key, () => api.asUser());
}

/** App-scoped reader for future background triggers. */
export async function readIssueAsApp(key: string): Promise<Field[]> {
  return readIssue(key, () => api.asApp());
}

async function readIssue(key: string, getClient: () => JiraClient): Promise<Field[]> {
  if (typeof key !== "string" || !ISSUE_KEY_RE.test(key)) {
    throw new Error("Invalid Jira issue key.");
  }

  const fields: Field[] = [];
  let readUnits = 0;
  function addField(field: Field) {
    readUnits += field.normalized.text.length;
    if (readUnits > MAX_READ_UNITS) throw new Error("Jira content exceeds read limit.");
    fields.push(field);
  }

  try {
    const client = getClient();
    const issue = await readJson(client, route`/rest/api/3/issue/${key}?fields=summary,description`);
    if (!isObject(issue) || !isJiraId(issue.id) || !isObject(issue.fields)) {
      throw new Error("Invalid Jira issue response.");
    }
    const { summary, description } = issue.fields;
    if (typeof summary !== "string" || summary.length > MAX_SUMMARY_UNITS || summary.trim() === "") {
      throw new Error("Invalid Jira summary.");
    }
    addField({
      field: "summary",
      source: "jira_issue",
      normalized: {
        text: summary,
        offsets: Array.from({ length: summary.length }, (_, start) => ({
          path: "/fields/summary",
          start,
          end: start + 1,
        })),
        signals: [],
      },
    });
    if (description !== null) addField(adfField("description", "jira_issue", description));

    // Use the stable issue ID from the first response throughout pagination.
    const seenIds = new Set<string>();
    let total: number | undefined;
    let startAt = 0;
    for (let pageIndex = 0; pageIndex < MAX_COMMENT_PAGES; pageIndex++) {
      const query = new URLSearchParams({
        startAt: String(startAt),
        maxResults: String(PAGE_SIZE),
        orderBy: "created",
      });
      const page = await readJson(client, route`/rest/api/3/issue/${issue.id}/comment?${query}`);
      if (!isObject(page) || page.startAt !== startAt || !isCount(page.total) ||
          !isCount(page.maxResults) || !Array.isArray(page.comments)) {
        throw new Error("Invalid Jira comment page.");
      }

      total ??= page.total;
      const nextStart = startAt + page.comments.length;
      if (page.total !== total || total > MAX_COMMENTS || nextStart > total ||
          page.comments.length > Math.min(PAGE_SIZE, page.maxResults) ||
          (nextStart < total && nextStart === startAt)) {
        throw new Error("Invalid or incomplete Jira comment pagination.");
      }

      for (const comment of page.comments) {
        if (!isObject(comment) || !isJiraId(comment.id) || seenIds.has(comment.id)) {
          throw new Error("Invalid or repeated Jira comment.");
        }
        seenIds.add(comment.id);
        addField(adfField(`comment:${comment.id}`, "jira_comment", comment.body));
      }
      if (nextStart === total) return fields;
      startAt = nextStart;
    }
  } catch {
    // SDK and JSON parsing errors can include request or response content.
    throw new Error("Unable to read complete Jira issue content.");
  }
  throw new Error("Jira comment pagination exceeds read limit.");
}

async function readJson(client: JiraClient, path: ReturnType<typeof route>): Promise<unknown> {
  const response = await client.requestJira(path, {
    headers: { Accept: "application/json" },
    redirect: "error",
  });
  if (response.status !== 200) throw new Error("Jira read failed.");
  const body = await response.text();
  if (body.length > MAX_RESPONSE_UNITS) throw new Error("Jira response exceeds read limit.");
  return JSON.parse(body) as unknown;
}

function adfField(field: string, source: Field["source"], doc: unknown): Field {
  if (!isObject(doc) || doc.version !== 1) throw new Error("Invalid Jira ADF version.");
  return { field, source, normalized: normalizeAdf(doc) };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isJiraId(value: unknown): value is string {
  return typeof value === "string" && JIRA_ID_RE.test(value);
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
