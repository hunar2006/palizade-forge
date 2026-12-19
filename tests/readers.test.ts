// SPDX-License-Identifier: MIT

import { beforeEach, describe, expect, it, vi } from "vitest";

const forge = vi.hoisted(() => {
  const user = {
    requestJira: vi.fn(),
    requestConfluence: vi.fn(),
  };
  const app = {
    requestJira: vi.fn(),
    requestConfluence: vi.fn(),
  };
  return {
    user,
    app,
    asUser: vi.fn(() => user),
    asApp: vi.fn(() => app),
  };
});

vi.mock("@forge/api", () => ({
  default: {
    asUser: forge.asUser,
    asApp: forge.asApp,
  },
  route: String.raw,
}));

import { readIssueAsUser } from "../src/jira.js";
import { readPageAsUser } from "../src/confluence.js";

function adf(text: string): Record<string, unknown> {
  return {
    type: "doc",
    version: 1,
    content: [
      {
        type: "paragraph",
        content: [{ type: "text", text }],
      },
    ],
  };
}

function jiraJson(body: unknown, status = 200) {
  return {
    status,
    text: () => Promise.resolve(JSON.stringify(body)),
  };
}

function confluenceJson(body: unknown, ok = true, status = 200) {
  return {
    ok,
    status,
    json: () => Promise.resolve(body),
  };
}

function unitOffsets(length: number, path: string, sourceStart = 0) {
  return Array.from({ length }, (_, index) => ({
    path,
    start: sourceStart + index,
    end: sourceStart + index + 1,
  }));
}

beforeEach(() => {
  forge.asUser.mockClear();
  forge.asApp.mockClear();
  forge.user.requestJira.mockReset();
  forge.user.requestConfluence.mockReset();
  forge.app.requestJira.mockReset();
  forge.app.requestConfluence.mockReset();
});

describe("user reader permission denial", () => {
  it("never escalates a denied Jira user read to the app user", async () => {
    forge.user.requestJira.mockResolvedValue(jiraJson({}, 403));

    await expect(readIssueAsUser("ABC-123")).rejects.toThrow(
      "Unable to read complete Jira issue content.",
    );

    expect(forge.asUser).toHaveBeenCalledTimes(1);
    expect(forge.user.requestJira).toHaveBeenCalledTimes(1);
    expect(forge.asApp).not.toHaveBeenCalled();
    expect(forge.app.requestJira).not.toHaveBeenCalled();
  });

  it("never escalates a denied Confluence user read to the app user", async () => {
    forge.user.requestConfluence.mockResolvedValue(confluenceJson({}, false, 403));

    await expect(readPageAsUser("123")).rejects.toThrow("confluence read failed: HTTP 403");

    expect(forge.asUser).toHaveBeenCalledTimes(1);
    expect(forge.user.requestConfluence).toHaveBeenCalledTimes(1);
    expect(forge.asApp).not.toHaveBeenCalled();
    expect(forge.app.requestConfluence).not.toHaveBeenCalled();
  });
});

describe("reader field mapping", () => {
  it("maps Jira summary, description, and comments with source offsets", async () => {
    const issuePath = "/rest/api/3/issue/ABC-123?fields=summary,description";
    const commentsPath = "/rest/api/3/issue/10001/comment?startAt=0&maxResults=50&orderBy=created";
    const summaryText = "Quarterly plan";
    const descriptionText = "Description text";
    const commentText = "First comment";

    forge.user.requestJira.mockImplementation(async (path: string) => {
      if (path === issuePath) {
        return jiraJson({
          id: "10001",
          fields: {
            summary: summaryText,
            description: adf(descriptionText),
          },
        });
      }
      if (path === commentsPath) {
        return jiraJson({
          startAt: 0,
          maxResults: 50,
          total: 1,
          comments: [{ id: "20001", body: adf(commentText) }],
        });
      }
      throw new Error(`unexpected Jira path: ${path}`);
    });

    const fields = await readIssueAsUser("ABC-123");

    expect(fields.map(({ field, source }) => ({ field, source }))).toEqual([
      { field: "summary", source: "jira_issue" },
      { field: "description", source: "jira_issue" },
      { field: "comment:20001", source: "jira_comment" },
    ]);

    const [summary, description, comment] = fields;
    expect(summary.normalized.text).toBe(summaryText);
    expect(summary.normalized.offsets).toEqual(unitOffsets(summaryText.length, "/fields/summary"));
    expect(summary.normalized.signals).toEqual([]);

    expect(description.normalized.text).toBe(descriptionText);
    expect(description.normalized.offsets).toEqual(
      unitOffsets(descriptionText.length, "/content/0/content/0/text"),
    );
    expect(description.normalized.signals).toEqual([]);

    expect(comment.normalized.text).toBe(commentText);
    expect(comment.normalized.offsets).toEqual(
      unitOffsets(commentText.length, "/content/0/content/0/text"),
    );
    expect(comment.normalized.signals).toEqual([]);
  });

  it("maps Confluence title, body, comments, and replies with source offsets", async () => {
    const pagePath = "/wiki/api/v2/pages/123?body-format=storage";
    const footerPath = "/wiki/api/v2/pages/123/footer-comments?body-format=storage&limit=100";
    const footerRepliesPath = "/wiki/api/v2/footer-comments/456/children?body-format=storage&limit=100";
    const nestedFooterRepliesPath = "/wiki/api/v2/footer-comments/789/children?body-format=storage&limit=100";
    const inlinePath = "/wiki/api/v2/pages/123/inline-comments?body-format=storage&limit=100";
    const inlineChildrenPath = "/wiki/api/v2/inline-comments/321/children?body-format=storage&limit=100";
    const titleText = "Page title";
    const bodyMarkup = "<p>Page body</p>";
    const footerMarkup = "<p>Footer comment</p>";
    const replyMarkup = "<p>Reply comment</p>";
    const inlineMarkup = "<p>Inline comment</p>";

    forge.user.requestConfluence.mockImplementation(async (path: string) => {
      if (path === pagePath) {
        return confluenceJson({
          id: "123",
          status: "current",
          title: titleText,
          body: { storage: { value: bodyMarkup } },
        });
      }
      if (path === footerPath) {
        return confluenceJson({
          results: [{ id: "456", body: { storage: { value: footerMarkup } } }],
        });
      }
      if (path === footerRepliesPath) {
        return confluenceJson({
          results: [{ id: "789", body: { storage: { value: replyMarkup } } }],
        });
      }
      if (path === inlinePath) {
        return confluenceJson({
          results: [{ id: "321", body: { storage: { value: inlineMarkup } } }],
        });
      }
      if (path === nestedFooterRepliesPath || path === inlineChildrenPath) {
        return confluenceJson({ results: [] });
      }
      throw new Error(`unexpected Confluence path: ${path}`);
    });

    const fields = await readPageAsUser("123");

    expect(fields.map(({ field, source }) => ({ field, source }))).toEqual([
      { field: "title", source: "confluence_page" },
      { field: "body", source: "confluence_page" },
      { field: "comment:456", source: "confluence_comment" },
      { field: "comment:789", source: "confluence_comment" },
      { field: "comment:321", source: "confluence_comment" },
    ]);
    expect(forge.user.requestConfluence.mock.calls.map(([path]) => path)).toEqual([
      pagePath,
      footerPath,
      footerRepliesPath,
      nestedFooterRepliesPath,
      inlinePath,
      inlineChildrenPath,
    ]);

    const [title, body, footer, reply, inline] = fields;
    expect(title.normalized.text).toBe(titleText);
    expect(title.normalized.offsets).toEqual(unitOffsets(titleText.length, "/title"));
    expect(title.normalized.signals).toEqual([]);

    expect(body.normalized.text).toBe("Page body");
    expect(body.normalized.offsets).toEqual(unitOffsets("Page body".length, "storage", 3));
    expect(body.normalized.signals).toEqual([]);

    expect(footer.normalized.text).toBe("Footer comment");
    expect(footer.normalized.offsets).toEqual(unitOffsets("Footer comment".length, "storage", 3));
    expect(footer.normalized.signals).toEqual([]);

    expect(reply.normalized.text).toBe("Reply comment");
    expect(reply.normalized.offsets).toEqual(unitOffsets("Reply comment".length, "storage", 3));
    expect(reply.normalized.signals).toEqual([]);

    expect(inline.normalized.text).toBe("Inline comment");
    expect(inline.normalized.offsets).toEqual(unitOffsets("Inline comment".length, "storage", 3));
    expect(inline.normalized.signals).toEqual([]);
  });
});

describe("reader pagination failures", () => {
  it.each(["HTTP 500", "missing comments"])("rejects a partial Jira read on %s", async (failure) => {
    const issuePath = "/rest/api/3/issue/ABC-123?fields=summary,description";
    const firstPagePath = "/rest/api/3/issue/10001/comment?startAt=0&maxResults=50&orderBy=created";
    const secondPagePath = "/rest/api/3/issue/10001/comment?startAt=1&maxResults=50&orderBy=created";

    forge.user.requestJira.mockImplementation(async (path: string) => {
      if (path === issuePath) {
        return jiraJson({
          id: "10001",
          fields: { summary: "Quarterly plan", description: null },
        });
      }
      if (path === firstPagePath) {
        return jiraJson({
          startAt: 0,
          maxResults: 50,
          total: 2,
          comments: [{ id: "20001", body: adf("First comment") }],
        });
      }
      if (path === secondPagePath) {
        return failure === "HTTP 500" ? jiraJson({}, 500) : jiraJson({ startAt: 1, maxResults: 50, total: 2 });
      }
      throw new Error(`unexpected Jira path: ${path}`);
    });

    await expect(readIssueAsUser("ABC-123")).rejects.toThrow(
      "Unable to read complete Jira issue content.",
    );
    expect(forge.user.requestJira.mock.calls.map(([path]) => path)).toEqual([
      issuePath,
      firstPagePath,
      secondPagePath,
    ]);
  });

  it.each(["HTTP 500", "comment list results missing"])("rejects a partial Confluence read on %s", async (failure) => {
    const pagePath = "/wiki/api/v2/pages/123?body-format=storage";
    const firstFooterPath = "/wiki/api/v2/pages/123/footer-comments?body-format=storage&limit=100";
    const secondFooterPath =
      "/wiki/api/v2/pages/123/footer-comments?body-format=storage&limit=100&cursor=next-1";

    forge.user.requestConfluence.mockImplementation(async (path: string) => {
      if (path === pagePath) {
        return confluenceJson({
          id: "123",
          status: "current",
          title: "Page title",
          body: { storage: { value: "<p>Page body</p>" } },
        });
      }
      if (path === firstFooterPath) {
        return confluenceJson({
          results: [{ id: "456", body: { storage: { value: "<p>Footer comment</p>" } } }],
          _links: { next: "/wiki/api/v2/pages/123/footer-comments?cursor=next-1" },
        });
      }
      if (path === secondFooterPath) {
        return failure === "HTTP 500" ? confluenceJson({}, false, 500) : confluenceJson({});
      }
      throw new Error(`unexpected Confluence path: ${path}`);
    });

    await expect(readPageAsUser("123")).rejects.toThrow(
      `confluence read failed: ${failure}`,
    );
    expect(forge.user.requestConfluence.mock.calls.map(([path]) => path)).toEqual([
      pagePath,
      firstFooterPath,
      secondFooterPath,
    ]);
  });
});
