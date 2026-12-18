// SPDX-License-Identifier: MIT
import api, { route } from "@forge/api";
import { normalizeStorage } from "./normalize/storage.js";
import type { Normalized } from "./normalize/types.js";
import type { Field } from "./tools.js";

// Hard bounds: exceeding any of them throws rather than returning a partial read.
const PAGE_LIMIT = 100; // items per request (v2 maximum is 250)
const MAX_REQUESTS = 50; // page + comment lists + reply lists, per read
const MAX_COMMENTS = 1000;
const MAX_TITLE_UNITS = 65_536;

type Requester = Pick<ReturnType<typeof api.asUser>, "requestConfluence">;
type CommentKind = "footer" | "inline";
type Budget = { requests: number };

/** Reads as the invoking user; Confluence enforces that user's permissions. */
export function readPageAsUser(id: string): Promise<Field[]> {
  return readPage(api.asUser(), id);
}

/** Reads as the app. Only for future triggers with no user; never a fallback for readPageAsUser. */
export function readPageAsApp(id: string): Promise<Field[]> {
  return readPage(api.asApp(), id);
}

async function readPage(requester: Requester, id: string): Promise<Field[]> {
  checkId(id, "page id");
  const budget: Budget = { requests: 0 };

  const page = record(
    await getJson(requester, budget, route`/wiki/api/v2/pages/${id}?body-format=storage`),
    "page",
  );
  if (String(page.id) !== id) fail("page id mismatch");
  if (page.status !== "current") fail(`page status ${String(page.status)}`);
  if (typeof page.title !== "string") fail("page title missing");

  const fields: Field[] = [
    { field: "title", source: "confluence_page", normalized: normalizeTitle(page.title) },
    { field: "body", source: "confluence_page", normalized: normalizeStorage(storageBody(page, "page")) },
  ];

  const seen = new Set<string>();
  for (const kind of ["footer", "inline"] as const) {
    const queue = await listComments(requester, budget, kind, id, false);
    while (queue.length) {
      const comment = queue.shift()!;
      const commentId = String(comment.id);
      checkId(commentId, "comment id");
      if (seen.has(commentId)) continue;
      seen.add(commentId);
      if (seen.size > MAX_COMMENTS) fail(`more than ${MAX_COMMENTS} comments`);
      fields.push({
        field: `comment:${commentId}`,
        source: "confluence_comment",
        normalized: normalizeStorage(storageBody(comment, `comment ${commentId}`)),
      });
      queue.push(...(await listComments(requester, budget, kind, commentId, true)));
    }
  }
  return fields;
}

/** Lists one level of comments (top-level on a page, or replies to a comment), following cursors. */
async function listComments(
  requester: Requester,
  budget: Budget,
  kind: CommentKind,
  parentId: string,
  replies: boolean,
): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = [];
  let cursor: string | undefined;
  do {
    const path = commentRoute(kind, parentId, replies, cursor);
    const body = record(await getJson(requester, budget, path), "comment list");
    if (!Array.isArray(body.results)) fail("comment list results missing");
    for (const item of body.results) out.push(record(item, "comment"));
    cursor = nextCursor(body);
  } while (cursor !== undefined);
  return out;
}

function commentRoute(kind: CommentKind, parentId: string, replies: boolean, cursor?: string) {
  // Every path is a fixed template; only the validated id and an opaque cursor are interpolated (route escapes them).
  const p = parentId;
  const n = PAGE_LIMIT;
  if (cursor === undefined) {
    if (kind === "footer") {
      return replies
        ? route`/wiki/api/v2/footer-comments/${p}/children?body-format=storage&limit=${n}`
        : route`/wiki/api/v2/pages/${p}/footer-comments?body-format=storage&limit=${n}`;
    }
    return replies
      ? route`/wiki/api/v2/inline-comments/${p}/children?body-format=storage&limit=${n}`
      : route`/wiki/api/v2/pages/${p}/inline-comments?body-format=storage&limit=${n}`;
  }
  if (kind === "footer") {
    return replies
      ? route`/wiki/api/v2/footer-comments/${p}/children?body-format=storage&limit=${n}&cursor=${cursor}`
      : route`/wiki/api/v2/pages/${p}/footer-comments?body-format=storage&limit=${n}&cursor=${cursor}`;
  }
  return replies
    ? route`/wiki/api/v2/inline-comments/${p}/children?body-format=storage&limit=${n}&cursor=${cursor}`
    : route`/wiki/api/v2/pages/${p}/inline-comments?body-format=storage&limit=${n}&cursor=${cursor}`;
}

/** Takes only the cursor parameter from _links.next; the URL itself is never requested. */
function nextCursor(body: Record<string, unknown>): string | undefined {
  const links = body._links;
  if (links === undefined) return undefined;
  const next = record(links, "_links").next;
  if (next === undefined) return undefined;
  if (typeof next !== "string") fail("invalid next link");
  const cursor = new URL(next, "https://invalid.example").searchParams.get("cursor");
  if (!cursor) fail("next link without cursor");
  return cursor;
}

async function getJson(requester: Requester, budget: Budget, path: ReturnType<typeof route>): Promise<unknown> {
  if (++budget.requests > MAX_REQUESTS) fail(`more than ${MAX_REQUESTS} requests`);
  const res = await requester.requestConfluence(path, { headers: { Accept: "application/json" } });
  if (!res.ok) fail(`HTTP ${res.status}`);
  return res.json();
}

function storageBody(item: Record<string, unknown>, what: string): string {
  const value = (item.body as { storage?: { value?: unknown } } | undefined)?.storage?.value;
  if (typeof value !== "string") fail(`${what} storage body missing`);
  return value;
}

function record(value: unknown, what: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) fail(`invalid ${what}`);
  return value as Record<string, unknown>;
}

function checkId(id: string, what: string): void {
  if (!/^[1-9][0-9]{0,19}$/.test(id)) fail(`invalid ${what}`);
}

function normalizeTitle(title: string): Normalized {
  if (title.length > MAX_TITLE_UNITS) fail(`title exceeds ${MAX_TITLE_UNITS} UTF-16 units`);
  const offsets: Normalized["offsets"] = new Array(title.length);
  for (let i = 0; i < title.length; i++) {
    offsets[i] = { path: "/title", start: i, end: i + 1 };
  }
  return { text: title, offsets, signals: [] };
}

function fail(message: string): never {
  throw new Error(`confluence read failed: ${message}`);
}
