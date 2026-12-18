// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Palizade contributors
// Pinned source: packages/policy/src/{types,schema,evaluator}.ts @ 1c3103143dfecc390a4d1c08a1464e2b3c0a9797
// Adapted for Palizade Shield: consolidated into one module; trimmed actions to allow|sanitize|block
// and conditions to Shield inputs (detector_score_gte, detector_score_lt, labels_any,
// hidden_unicode_detected, secret_detected, source, author_external); added strict defaults schema,
// strict YAML parsing with alias/warning rejection and line-numbered errors (written without copying
// errors.ts), invalid-score fail-closed handling, and DEFAULT_POLICY_YAML.

import { LineCounter, isMap, isNode, isPair, isScalar, isSeq, parseDocument, visit } from "yaml";
import type { Document } from "yaml";
import { z } from "zod";

export type PolicyAction = "allow" | "sanitize" | "block";
export type PolicySource = "jira_issue" | "jira_comment" | "confluence_page" | "confluence_comment";

export interface PolicyCondition {
  detector_score_gte?: number | undefined;
  detector_score_lt?: number | undefined;
  labels_any?: string[] | undefined;
  hidden_unicode_detected?: boolean | undefined;
  secret_detected?: boolean | undefined;
  source?: PolicySource | PolicySource[] | undefined;
  author_external?: boolean | undefined;
}

export interface PolicyRule {
  id: string;
  name?: string | undefined;
  when?: PolicyCondition | undefined;
  action: PolicyAction;
  reason?: string | undefined;
}

export interface PolicyDefaults {
  action: PolicyAction;
  on_error: PolicyAction;
}

export interface Policy {
  version: 1;
  defaults: PolicyDefaults;
  rules: PolicyRule[];
}

export interface PolicyInput {
  score: number;
  labels: string[];
  source: PolicySource;
  author_external?: boolean | undefined;
  hidden_unicode_detected?: boolean | undefined;
  secret_detected?: boolean | undefined;
}

export interface PolicyDecision {
  verdict: PolicyAction;
  policy_rule: string;
}

export class PolicyError extends Error {
  readonly line?: number | undefined;
  readonly column?: number | undefined;
  readonly path?: string | undefined;

  constructor(
    message: string,
    location?: { line?: number | undefined; column?: number | undefined; path?: string | undefined }
  ) {
    super(message);
    this.name = "PolicyError";
    this.line = location?.line;
    this.column = location?.column;
    this.path = location?.path;
  }
}

export const DEFAULT_POLICY_YAML = `version: 1
defaults:
  action: allow
  on_error: block
rules:
  - id: block-high-risk
    when:
      detector_score_gte: 0.75
    action: block
  - id: sanitize-flagged
    when:
      detector_score_gte: 0.25
    action: sanitize
`;

const ACTIONS = new Set<string>(["allow", "sanitize", "block"]);

const actionSchema = z.enum(["allow", "sanitize", "block"]);
const sourceSchema = z.enum(["jira_issue", "jira_comment", "confluence_page", "confluence_comment"]);
const scoreSchema = z.number().finite().min(0).max(1);

function singleOrArray<T extends z.ZodTypeAny>(schema: T): z.ZodUnion<[T, z.ZodArray<T>]> {
  return z.union([schema, z.array(schema)]);
}

const policyConditionSchema = z.object({
  detector_score_gte: scoreSchema.optional(),
  detector_score_lt: scoreSchema.optional(),
  labels_any: z.array(z.string()).optional(),
  hidden_unicode_detected: z.boolean().optional(),
  secret_detected: z.boolean().optional(),
  source: singleOrArray(sourceSchema).optional(),
  author_external: z.boolean().optional()
}).strict();

const policyRuleSchema = z.object({
  id: z.string().min(1),
  name: z.string().optional(),
  when: policyConditionSchema.optional(),
  action: actionSchema,
  reason: z.string().optional()
}).strict();

const policyDocumentSchema = z.object({
  version: z.literal(1),
  defaults: z.object({
    action: actionSchema.default("allow"),
    on_error: actionSchema.default("block")
  }).strict().default({ action: "allow", on_error: "block" }),
  rules: z.array(policyRuleSchema).default([])
}).strict();

interface FormattedIssue {
  message: string;
  line?: number | undefined;
  column?: number | undefined;
  path?: string | undefined;
}

export function parsePolicy(yamlText: string): Policy {
  if (typeof yamlText !== "string") {
    throw new PolicyError("Policy YAML must be a string.");
  }

  const lineCounter = new LineCounter();
  const doc = parseDocument(yamlText, {
    lineCounter,
    strict: true,
    uniqueKeys: true,
    merge: false,
    prettyErrors: true
  });

  const syntaxIssues = [...doc.errors, ...doc.warnings].map((err): FormattedIssue => {
    const pos = err.linePos?.[0];
    const detail = err.message.split(/\r?\n/, 1)[0]?.replace(/\s+at line \d+, column \d+:?$/, "") ?? err.message;
    return formatIssue(detail, pos?.line, pos?.col);
  });
  if (syntaxIssues.length > 0) {
    throwPolicyError(syntaxIssues);
  }

  const aliasIssues: FormattedIssue[] = [];
  visit(doc, {
    Alias(_key, node) {
      const pos = node.range ? lineCounter.linePos(node.range[0]) : undefined;
      aliasIssues.push(formatIssue(`YAML aliases are not allowed (*${node.source})`, pos?.line, pos?.col));
    }
  });
  if (aliasIssues.length > 0) {
    throwPolicyError(aliasIssues);
  }

  let raw: unknown;
  try {
    raw = doc.toJS({ maxAliasCount: 0 });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new PolicyError(`Invalid policy YAML: ${detail}`);
  }

  const parsed = policyDocumentSchema.safeParse(raw);
  if (!parsed.success) {
    const issues: FormattedIssue[] = [];
    for (const issue of parsed.error.issues) {
      if (issue.code === "unrecognized_keys" && "keys" in issue && Array.isArray(issue.keys)) {
        const label = issue.path[issue.path.length - 1] === "when" ? "condition" : "key";
        const parentPath = formatPath(issue.path);
        const suffix = parentPath ? ` at ${parentPath}` : "";
        for (const key of issue.keys) {
          const pos = locateKey(doc, issue.path, String(key), lineCounter);
          issues.push(formatIssue(`Unknown ${label} "${String(key)}"${suffix}`, pos?.line, pos?.col, parentPath));
        }
      } else {
        const pathStr = formatPath(issue.path);
        const pos = locatePath(doc, issue.path, lineCounter);
        const prefix = pathStr ? `${pathStr}: ` : "";
        issues.push(formatIssue(`${prefix}${issue.message}`, pos?.line, pos?.col, pathStr));
      }
    }
    throwPolicyError(issues);
  }

  return parsed.data;
}

export function evaluatePolicy(policy: Policy, input: PolicyInput): PolicyDecision {
  let onError: PolicyAction = "block";
  try {
    if (isPolicyAction(policy?.defaults?.on_error)) {
      onError = policy.defaults.on_error;
    }
    if (!input || typeof input !== "object") {
      return { verdict: onError, policy_rule: "policy-error" };
    }
    if (typeof input.score !== "number" || !Number.isFinite(input.score) || input.score < 0 || input.score > 1) {
      return { verdict: "block", policy_rule: "invalid-score" };
    }
    if (!policy || !Array.isArray(policy.rules) || !isPolicyAction(policy.defaults?.action) || !Array.isArray(input.labels)) {
      return { verdict: onError, policy_rule: "policy-error" };
    }

    for (const rule of policy.rules) {
      if (!rule || typeof rule.id !== "string" || !isPolicyAction(rule.action)) {
        return { verdict: onError, policy_rule: "policy-error" };
      }
      if (
        rule.when !== undefined &&
        (typeof rule.when !== "object" || rule.when === null || Array.isArray(rule.when))
      ) {
        return { verdict: onError, policy_rule: "policy-error" };
      }
      if (matchesRule(rule, input)) {
        return { verdict: rule.action, policy_rule: rule.id };
      }
    }
    return { verdict: policy.defaults.action, policy_rule: "default" };
  } catch {
    return { verdict: onError, policy_rule: "policy-error" };
  }
}

function matchesRule(rule: PolicyRule, input: PolicyInput): boolean {
  if (!rule.when) {
    return true;
  }
  return matchesCondition(rule.when, input);
}

function matchesCondition(condition: PolicyCondition, input: PolicyInput): boolean {
  if (!matchesMaybeArray(condition.source, input.source)) return false;
  if (condition.author_external !== undefined && Boolean(input.author_external) !== condition.author_external) return false;
  if (condition.hidden_unicode_detected !== undefined && Boolean(input.hidden_unicode_detected) !== condition.hidden_unicode_detected) return false;
  if (condition.secret_detected !== undefined && Boolean(input.secret_detected) !== condition.secret_detected) return false;
  if (condition.detector_score_gte !== undefined && input.score < condition.detector_score_gte) return false;
  if (condition.detector_score_lt !== undefined && input.score >= condition.detector_score_lt) return false;
  if (condition.labels_any && !condition.labels_any.some((label) => input.labels.includes(label))) return false;
  return true;
}

function matchesMaybeArray<T extends string>(expected: T | T[] | undefined, actual: T | undefined): boolean {
  if (expected === undefined) {
    return true;
  }
  if (actual === undefined) {
    return false;
  }
  return Array.isArray(expected) ? expected.includes(actual) : expected === actual;
}

function isPolicyAction(value: unknown): value is PolicyAction {
  return typeof value === "string" && ACTIONS.has(value);
}

function formatPath(path: readonly PropertyKey[]): string {
  let out = "";
  for (const part of path) {
    if (typeof part === "number") {
      out += `[${part}]`;
    } else {
      const key = String(part);
      out += out ? `.${key}` : key;
    }
  }
  return out;
}

function formatIssue(detail: string, line?: number, column?: number, path?: string): FormattedIssue {
  const loc = line !== undefined ? (column !== undefined ? `Line ${line}, column ${column}: ` : `Line ${line}: `) : "";
  return { message: `${loc}${detail}`, line, column, path: path || undefined };
}

function throwPolicyError(issues: FormattedIssue[]): never {
  const first = issues[0];
  throw new PolicyError(
    issues.map((issue) => issue.message).join("\n"),
    first ? { line: first.line, column: first.column, path: first.path } : undefined
  );
}

function nodeAtPath(doc: Document.Parsed, path: readonly PropertyKey[]): unknown {
  let current: unknown = doc.contents;
  for (const part of path) {
    if (isMap(current)) {
      const pair = current.items.find((item) => isPair(item) && keyText(item.key) === String(part));
      current = pair ? pair.value : undefined;
    } else if (isSeq(current) && typeof part === "number") {
      current = current.items[part];
    } else {
      return undefined;
    }
    if (current === undefined) {
      return undefined;
    }
  }
  return current;
}

function locatePath(
  doc: Document.Parsed,
  path: readonly PropertyKey[],
  lineCounter: LineCounter
): { line: number; col: number } | undefined {
  for (let len = path.length; len >= 0; len -= 1) {
    const node = nodeAtPath(doc, path.slice(0, len));
    if (isNode(node) && node.range) {
      return lineCounter.linePos(node.range[0]);
    }
  }
  return { line: 1, col: 1 };
}

function locateKey(
  doc: Document.Parsed,
  path: readonly PropertyKey[],
  key: string,
  lineCounter: LineCounter
): { line: number; col: number } | undefined {
  const container = nodeAtPath(doc, path);
  if (isMap(container)) {
    const pair = container.items.find((item) => isPair(item) && keyText(item.key) === key);
    if (pair && isNode(pair.key) && pair.key.range) {
      return lineCounter.linePos(pair.key.range[0]);
    }
  }
  return locatePath(doc, path, lineCounter);
}

function keyText(key: unknown): string | undefined {
  return isScalar(key) && key.value !== null && key.value !== undefined ? String(key.value) : undefined;
}
