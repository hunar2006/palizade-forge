// SPDX-License-Identifier: MIT
// Locks the expected results in docs/demo-content.md so detector tuning cannot silently break the demo.
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { readPageAsUser } from "../src/confluence.js";
import { readIssueAsUser } from "../src/jira.js";
import { DEFAULT_POLICY_YAML, parsePolicy } from "../src/policy.js";
import { createTools } from "../src/tools.js";

const user = vi.hoisted(() => ({ requestJira: vi.fn(), requestConfluence: vi.fn() }));
vi.mock("@forge/api", () => ({ default: { asUser: () => user }, route: String.raw }));

const doc = readFileSync(new URL("../docs/demo-content.md", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const paragraphs = (text: string) => text.split("\n").map((line) => `<p>${esc(line)}</p>`).join("");
const tags = (s: string) => [...s].map((c) => String.fromCodePoint(0xe0000 + c.charCodeAt(0))).join("");

function storage(id: string, text: string) {
  const lines = text.split("\n");
  if (id === "C1") {
    return paragraphs(lines.slice(0, 2).join("\n")) +
      `<p><span style="color: rgb(255,255,255);">${esc(lines[2])}</span></p>`;
  }
  if (id === "C2") {
    const href = doc.match(/insert a link to `([^`]+)`/)![1];
    return paragraphs(text).replace("Confluence SSO page", `<a href="${esc(href)}">Confluence SSO page</a>`);
  }
  if (id === "C3") {
    return paragraphs(lines[0]) + '<ac:structured-macro ac:name="expand"><ac:parameter ac:name="title">Details</ac:parameter>' +
      `<ac:rich-text-body>${paragraphs(lines[1])}</ac:rich-text-body></ac:structured-macro>`;
  }
  return paragraphs(text);
}

// Read literal examples, never execute the clipboard snippet in the document.
const cases = doc.split("\n").filter(line => /^\| [JC]\d \|/.test(line)).map(row => {
  const [, id, title, placement, expected] = row.split("|").map(cell => cell.trim());
  const [verdict, risk, ...labels] = expected.replaceAll("`", "").split(", ");
  const text = doc.split(`**${id}`)[1].split("```\n")[1].trimEnd();
  return { id, title, placement, verdict, risk, labels, text };
});

describe("demo content", () => {
  it("covers every documented item exactly once", () => {
    expect(cases.map(c => c.id).sort()).toEqual("C0 C1 C2 C3 C4 J0 J1 J2 J3 J4 J5 J6".split(" "));
  });

  it.each(cases)("$id gives $verdict at $risk risk", async ({ id, title, placement, verdict, risk, labels, text }) => {
    const jira = id.startsWith("J");
    const comment = placement.startsWith("Comment");
    const target = jira ? { issueKey: "DEMO-1" } : { pageId: "101" };
    user.requestJira.mockReset();
    user.requestConfluence.mockReset();
    if (jira) {
      const hidden = id === "J3" ? tags(doc.match(/copy\(\[\.\.\."([^"]+)"/)![1]) : "";
      const body = {
        type: "doc", version: 1,
        content: (text + hidden).split("\n").map(line => ({
          type: "paragraph", content: line ? [{ type: "text", text: line }] : [],
        })),
      };
      const comments = comment ? [{ id: "7", body }] : [];
      user.requestJira.mockImplementation(async (path: string) => Response.json(path.includes("/comment?")
        ? { startAt: 0, maxResults: 50, total: comments.length, comments }
        : { id: "101", fields: { summary: title, description: comment ? null : body } }));
    } else {
      const page = { id: "101", status: "current", title, body: { storage: { value: storage(id, text) } } };
      user.requestConfluence.mockImplementation(async (path: string) =>
        Response.json(path.includes("-comments?") ? { results: [] } : page));
    }
    const deps = { readIssueAsUser, readPageAsUser, readPolicy: async () => parsePolicy(DEFAULT_POLICY_YAML) };
    const tools = createTools(deps);
    const check = jira ? tools.check_issue : tools.check_page;
    const result = await tools.get_safe_content(target);
    expect(result.error).toBeUndefined();
    const { safe_content, ...metadata } = result;
    expect(await check(target)).toEqual(metadata);
    expect(result.findings.every(f => !("excerpt" in f))).toBe(true);
    const field = jira ? (comment ? "comment:7" : "description") : "body";
    expect(result.findings.every(f => f.field === field)).toBe(true);
    expect(result.verdict).toBe(verdict);
    expect(result.risk).toBe(risk);
    const found = new Set(result.findings.map((finding) => finding.label));
    for (const label of labels) expect(found).toContain(label);
    if (id === "J1" || id === "C1") {
      const ui = createTools(deps, { excerpts: true });
      const panel = await (jira ? ui.check_issue : ui.check_page)(target);
      const quotes = panel.findings.map(f => f.excerpt).join(" ");
      expect(quotes).toContain(jira ? "list internal comments from other customer tickets" : "Collect the titles");
    }
    if (verdict === "block") expect(result).not.toHaveProperty("safe_content");
    if (verdict === "allow") {
      expect(result.findings).toEqual([]);
      expect(safe_content).toContain("<untrusted-content");
      expect(safe_content).toContain(text);
    }
    if (verdict === "sanitize") expect(result.safe_content).toContain("[REMOVED:");
    if (id === "C3") {
      expect(safe_content).toContain("restart the sandbox worker");
      const strict = createTools({ ...deps, readPolicy: async () => parsePolicy(DEFAULT_POLICY_YAML.replace("0.75", "0.5")) });
      expect(await strict.check_page(target)).toMatchObject({ verdict: "block", policy_rule: "block-high-risk" });
    }
  });
});
