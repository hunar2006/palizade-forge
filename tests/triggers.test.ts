// SPDX-License-Identifier: MIT
import { beforeEach, expect, it, vi } from "vitest";
import { normalizeStorage } from "../src/normalize/storage.js";
import { DEFAULT_POLICY_YAML, parsePolicy } from "../src/policy.js";
import { scanConfluence, scanJira } from "../src/triggers.js";

const mocks = vi.hoisted(() => ({
  readIssueAsApp: vi.fn(), readPageAsApp: vi.fn(), readPolicy: vi.fn(),
  readScan: vi.fn(), saveScan: vi.fn(), writeBack: vi.fn(),
}));
vi.mock("../src/jira.js", () => mocks);
vi.mock("../src/confluence.js", () => mocks);
vi.mock("../src/store.js", () => mocks);
vi.mock("../src/writeback.js", () => mocks);

const issue = { eventType: "avi:jira:updated:issue", issue: { key: "DEMO-1", id: "123" } };
const comment = {
  eventType: "avi:confluence:created:comment",
  content: { type: "comment", id: "456", container: { type: "page", id: "789" } },
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.readPolicy.mockResolvedValue(parsePolicy(DEFAULT_POLICY_YAML));
});

it("ignores self-generated events and comments without a page container", async () => {
  await scanJira({ ...issue, selfGenerated: true });
  await scanConfluence({ ...comment, selfGenerated: true });
  await scanConfluence({ ...comment, content: { type: "comment", id: "456" } });
  expect(mocks.readPolicy).not.toHaveBeenCalled();
  expect(mocks.readPageAsApp).not.toHaveBeenCalled();
  expect(mocks.readIssueAsApp).not.toHaveBeenCalled();
});

it("targets the parent page, skips repeats and notices styling-only changes", async () => {
  const field = (markup: string) => ({
    field: "comment:456", source: "confluence_comment", normalized: normalizeStorage(markup),
  });
  mocks.readPageAsApp.mockResolvedValue([field("sample note")]);
  await scanConfluence(comment);
  expect(mocks.readPageAsApp).toHaveBeenCalledWith("789");
  const record = mocks.saveScan.mock.calls[0][2];
  expect(JSON.stringify(record)).not.toContain("sample note");
  expect(record.verdict).toBe("allow");
  mocks.readScan.mockResolvedValue(record);
  await scanConfluence(comment);
  expect(mocks.writeBack).toHaveBeenCalledTimes(1);
  expect(mocks.saveScan).toHaveBeenCalledTimes(1);
  mocks.readPageAsApp.mockResolvedValue([field('<span style="color:white">sample note</span>')]);
  await scanConfluence(comment);
  expect(mocks.writeBack).toHaveBeenLastCalledWith("conf", "789", {
    risk: "high", verdict: "block", score: 0.95,
  });
});

it("audits a scan whose Jira write failed, retries next time and hides SDK details", async () => {
  mocks.readIssueAsApp.mockResolvedValue([
    { field: "summary", source: "jira_issue", normalized: normalizeStorage("Release notes") },
  ]);
  mocks.writeBack.mockRejectedValue(new Error("private response"));
  await expect(scanJira(issue)).rejects.toThrow(/^Jira scan failed\.$/);
  expect(mocks.writeBack).toHaveBeenCalledWith("jira", "123", expect.anything());
  expect(mocks.saveScan).toHaveBeenCalledTimes(1);
  const record = mocks.saveScan.mock.calls[0][2];
  expect(record.hash).toMatch(/:writeback-failed$/);
  expect(JSON.stringify(record)).not.toContain("private response");

  // The stored hash cannot match a fresh scan, so the next event writes again.
  mocks.readScan.mockResolvedValue(record);
  mocks.writeBack.mockResolvedValue({ labelApplied: true });
  await scanJira(issue);
  expect(mocks.writeBack).toHaveBeenCalledTimes(2);
  expect(mocks.saveScan.mock.calls[1][2].hash).not.toMatch(/writeback-failed/);
});

it("enforces blocked terms in background scans without storing the term", async () => {
  mocks.readPolicy.mockResolvedValue(parsePolicy(`version: 1
rules:
  - id: block-codenames
    when:
      blocked_terms_any: ["Project Phoenix"]
    action: block
`));
  mocks.readIssueAsApp.mockResolvedValue([
    { field: "summary", source: "jira_issue", normalized: normalizeStorage("Plan for project  PHOENIX") },
  ]);
  mocks.writeBack.mockResolvedValue({ labelApplied: true });
  await scanJira(issue);
  expect(mocks.writeBack).toHaveBeenCalledWith("jira", "123", { risk: "none", verdict: "block", score: 0 });
  const record = mocks.saveScan.mock.calls[0][2];
  expect(record).toMatchObject({ verdict: "block", policy_rule: "block-codenames" });
  expect(JSON.stringify(record).toLowerCase()).not.toContain("phoenix");
});
