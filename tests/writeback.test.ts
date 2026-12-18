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

it.each(["add", "remove"])("uses a Jira label %s operation without replacing other labels", async operation => {
  const value = operation === "add" ? result : { risk: "none", verdict: "allow", score: 0 };
  client.requestJira.mockResolvedValue({ ok: true });
  await writeBack("jira", "123", { ...value, extra: "not for storage" } as typeof value);
  const [[path, options]] = client.requestJira.mock.calls;
  expect(path).toBe("/rest/api/3/issue/123");
  expect(JSON.parse(options.body)).toEqual({
    properties: [{ key: "palizade_shield", value }],
    update: { labels: [{ [operation]: "palizade_flagged" }] },
  });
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
