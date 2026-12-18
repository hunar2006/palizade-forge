// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";

import { evaluatePolicy, parsePolicy } from "../src/policy.js";
import type { PolicyInput } from "../src/policy.js";

const signalKeys = ["author_external", "hidden_unicode_detected", "secret_detected"] as const;
type SignalKey = (typeof signalKeys)[number];

function input(overrides: Partial<PolicyInput> = {}): PolicyInput {
  return {
    score: 0,
    labels: [],
    source: "jira_issue",
    ...overrides,
  };
}

function parseValidPolicy() {
  return parsePolicy(`
version: 1
defaults:
  action: allow
  on_error: block
rules:
  - id: high-risk
    when:
      detector_score_gte: 0.75
    action: block
`);
}

function parseSignalPolicy(key: SignalKey) {
  return parsePolicy(`
version: 1
defaults:
  action: allow
  on_error: block
rules:
  - id: requires-${key}
    when:
      ${key}: false
    action: sanitize
`);
}

describe("policy error guardrails", () => {
  it("rejects a version-only policy", () => {
    expect(() => parsePolicy("version: 1\n")).toThrow();
  });

  it("rejects on_error: allow with otherwise valid nonempty rules", () => {
    expect(() => parsePolicy(`
version: 1
defaults:
  action: allow
  on_error: allow
rules:
  - id: high-risk
    when:
      detector_score_gte: 0.75
    action: block
`)).toThrow();
  });

  it("blocks an unknown runtime source", () => {
    const untrustedInput = { ...input(), source: "unknown" } as unknown as PolicyInput;

    expect(evaluatePolicy(parseValidPolicy(), untrustedInput)).toEqual({
      verdict: "block",
      policy_rule: "policy-error",
    });
  });

  it.each([-0.1, 1.1])("blocks out-of-range score %s", (score) => {
    expect(evaluatePolicy(parseValidPolicy(), input({ score }))).toEqual({
      verdict: "block",
      policy_rule: "invalid-score",
    });
  });

  it.each(signalKeys)("blocks when a reached condition references missing %s", (key: SignalKey) => {
    expect(evaluatePolicy(parseSignalPolicy(key), input())).toEqual({
      verdict: "block",
      policy_rule: "policy-error",
    });
  });

  it.each(signalKeys)("treats explicit false as a known %s value", (key: SignalKey) => {
    const overrides = { [key]: false } as Partial<PolicyInput>;

    expect(evaluatePolicy(parseSignalPolicy(key), input(overrides))).toEqual({
      verdict: "sanitize",
      policy_rule: `requires-${key}`,
    });
  });

  it("does not require a missing signal when the rule already fails earlier conditions", () => {
    const policy = parsePolicy(`
version: 1
defaults:
  action: allow
  on_error: block
rules:
  - id: high-risk-author
    when:
      detector_score_gte: 0.75
      author_external: false
    action: block
`);

    expect(evaluatePolicy(policy, input())).toEqual({ verdict: "allow", policy_rule: "default" });
  });
});
