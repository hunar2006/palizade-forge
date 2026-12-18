// SPDX-License-Identifier: MIT
import { beforeEach, expect, it, vi } from "vitest";
import { writeBack } from "../src/writeback.js";

const client = vi.hoisted(() => ({
  requestJira: vi.fn(),
  requestConfluence: vi.fn(),
}));
vi.mock("@forge/api", () => ({
  default: { asApp: () => client },
  route: String.raw,
}));

const result = { risk: "high", verdict: "block", score: 0.95 };
beforeEach(() => vi.resetAllMocks());

it.each(["add", "remove"])("stores the Jira verdict property, then a label %s without replacing other labels", async operation => {
  const value = operation === "add" ? result : { risk: "none", verdict: "allow", score: 0 };
  client.requestJira.mockResolvedValue({ ok: true });
  const outcome = await writeBack("jira", "123", { ...value, extra: "not for storage" } as typeof value);
  const [[propertyPath, propertyOptions], [issuePath, issueOptions]] = client.requestJira.mock.calls;
  expect(propertyPath).toBe("/rest/api/3/issue/123/properties/palizade_shield");
  expect(propertyOptions.method).toBe("PUT");
  expect(JSON.parse(propertyOptions.body)).toEqual(value);
  expect(issuePath).toBe("/rest/api/3/issue/123");
  expect(JSON.parse(issueOptions.body)).toEqual({
    update: { labels: [{ [operation]: "palizade_flagged" }] },
  });
  expect(outcome).toEqual({ labelApplied: true });
});

it("keeps the Jira verdict when the edit screen rejects labels", async () => {
  client.requestJira.mockResolvedValueOnce({ ok: true }).mockResolvedValueOnce({ ok: false, status: 400 });
  await expect(writeBack("jira", "123", result)).resolves.toEqual({ labelApplied: false });
});

it("fails when the Jira verdict property cannot be stored", async () => {
  client.requestJira.mockResolvedValueOnce({ ok: false, status: 403 });
  await expect(writeBack("jira", "123", result)).rejects.toThrow(/property writeback failed/);
  expect(client.requestJira).toHaveBeenCalledTimes(1);
});

it("refreshes a conflicting Confluence property before updating its version", async () => {
  const request = client.requestConfluence;
  request.mockResolvedValueOnce(Response.json({ results: [] }))
    .mockResolvedValueOnce({ ok: false, status: 409 })
    .mockResolvedValueOnce(Response.json({ results: [
      { id: "42", key: "palizade_shield", version: { number: 3 } },
    ] }))
    .mockResolvedValueOnce({ ok: true });
  await writeBack("conf", "123", result);
  expect(request.mock.calls[1][1].method).toBe("POST");
  const [path, options] = request.mock.calls[3];
  expect(path).toBe("/wiki/api/v2/pages/123/properties/42");
  expect(options.method).toBe("PUT");
  expect(JSON.parse(options.body)).toEqual({
    key: "palizade_shield", value: result, version: { number: 4 },
  });
});

it("does not rewrite an unchanged Confluence verdict", async () => {
  client.requestConfluence.mockResolvedValueOnce(Response.json({
    results: [{ key: "palizade_shield", value: result }],
  }));
  await writeBack("conf", "123", result);
  expect(client.requestConfluence).toHaveBeenCalledTimes(1);
});
