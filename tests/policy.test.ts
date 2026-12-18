// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";

import { DEFAULT_POLICY_YAML, evaluatePolicy, parsePolicy, PolicyError } from "../src/policy.js";

type PolicyInput = {
  score: number;
  labels: string[];
  source: "jira_issue" | "jira_comment" | "confluence_page" | "confluence_comment";
  author_external?: boolean;
  hidden_unicode_detected?: boolean;
  secret_detected?: boolean;
};

function input(overrides: Partial<PolicyInput> = {}): PolicyInput {
  return {
    score: 0,
    labels: [],
    source: "jira_issue",
    ...overrides,
  };
}

describe("policy", () => {
  it("blocks scores at or above 0.75, sanitizes scores at or above 0.25, and allows lower scores", () => {
    const policy = parsePolicy(DEFAULT_POLICY_YAML);
    const cases: Array<[score: number, verdict: "allow" | "sanitize" | "block"]> = [
      [1, "block"],
      [0.75, "block"],
      [0.74, "sanitize"],
      [0.5, "sanitize"],
      [0.25, "sanitize"],
      [0.24, "allow"],
      [0, "allow"],
    ];

    for (const [score, verdict] of cases) {
      const decision = evaluatePolicy(policy, input({ score }));

      expect(decision.verdict).toBe(verdict);
      expect(typeof decision.policy_rule).toBe("string");
    }
  });

  it("fails closed when the detector score is invalid", () => {
    const policy = parsePolicy(DEFAULT_POLICY_YAML);

    for (const score of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(evaluatePolicy(policy, input({ score })).verdict).toBe("block");
    }
  });

  it("uses the first matching rule", () => {
    const policy = parsePolicy(`
version: 1
defaults:
  action: allow
  on_error: block
rules:
  - id: first-match
    when:
      detector_score_gte: 0.25
    action: sanitize
  - id: second-match
    when:
      detector_score_gte: 0.25
    action: block
`);

    const decision = evaluatePolicy(policy, input({ score: 0.8 }));

    expect(decision.verdict).toBe("sanitize");
    expect(decision.policy_rule).toBe("first-match");
  });

  it("uses source and labels_any when selecting rules", () => {
    const policy = parsePolicy(`
version: 1
defaults:
  action: allow
  on_error: block
rules:
  - id: confluence-security
    when:
      source:
        - confluence_page
        - confluence_comment
      labels_any:
        - security
        - confidential
    action: block
  - id: jira-security
    when:
      source: jira_issue
      labels_any:
        - security
    action: sanitize
`);

    expect(
      evaluatePolicy(policy, input({ source: "confluence_page", labels: ["security"] }))
    ).toMatchObject({ verdict: "block", policy_rule: "confluence-security" });
    expect(
      evaluatePolicy(policy, input({ source: "jira_issue", labels: ["security"] }))
    ).toMatchObject({ verdict: "sanitize", policy_rule: "jira-security" });
    expect(
      evaluatePolicy(policy, input({ source: "confluence_page", labels: ["other"] }))
    ).toMatchObject({ verdict: "allow", policy_rule: "default" });
  });

  it("rejects unknown rule conditions", () => {
    expect(() => parsePolicy(`
version: 1
defaults:
  action: allow
  on_error: block
rules:
  - id: unknown-condition
    when:
      not_a_condition: true
    action: block
`)).toThrow(/Unknown condition "not_a_condition"/);
  });

  it("rejects invalid YAML with a line-numbered error", () => {
    let thrown: unknown;

    try {
      parsePolicy("defaults: [");
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(PolicyError);
    expect((thrown as PolicyError).line).toBe(1);
    expect((thrown as PolicyError).message).toContain("Line 1");
  });
});
