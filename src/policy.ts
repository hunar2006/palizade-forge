// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Palizade contributors
// Pinned source: packages/policy/src/{types,schema,evaluator}.ts @ 1c3103143dfecc390a4d1c08a1464e2b3c0a9797
// Adapted for Palizade Shield: consolidated into one module; trimmed actions to allow|sanitize|block
// and conditions to Shield inputs (detector_score_gte, detector_score_lt, labels_any,
// hidden_unicode_detected, secret_detected, source, author_external); added strict defaults schema,
// strict YAML parsing with alias/warning rejection and line-numbered errors (written without copying
// errors.ts), invalid-score fail-closed handling, DEFAULT_POLICY_YAML, and the blocked_terms_any condition.

import { LineCounter, isMap, isNode, isPair, isScalar, isSeq, parseDocument, visit } from "yaml";
import type { Document } from "yaml";
import { z } from "zod";
import { BALANCED_POLICY_YAML } from "./templates";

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
  blocked_terms_any?: string[] | undefined;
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
  /** Field text for blocked_terms_any. A rule with that condition fails closed when it is missing. */
  text?: string | undefined;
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

export const DEFAULT_POLICY_YAML = BALANCED_POLICY_YAML;

const ACTIONS = new Set<string>(["allow", "sanitize", "block"]);
const SOURCES = new Set<string>(["jira_issue", "jira_comment", "confluence_page", "confluence_comment"]);
const BOOLEAN_CONDITION_KEYS = [
  "author_external",
  "hidden_unicode_detected",
  "secret_detected"
] as const;

type ConditionResult = "match" | "no-match" | "unknown" | "error";

const actionSchema = z.enum(["allow", "sanitize", "block"]);
const sourceSchema = z.enum(["jira_issue", "jira_comment", "confluence_page", "confluence_comment"]);
const scoreSchema = z.number().finite().min(0).max(1);
const MAX_BLOCKED_TERMS = 500;
const MAX_TERM_LENGTH = 200;
const blockedTermSchema = z.string().trim().min(1, "Blocked terms cannot be empty.").max(MAX_TERM_LENGTH);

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
  author_external: z.boolean().optional(),
  blocked_terms_any: z.array(blockedTermSchema).max(MAX_BLOCKED_TERMS).optional()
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
    on_error: z.literal("block").default("block")
  }).strict().default({ action: "allow", on_error: "block" }),
  rules: z.array(policyRuleSchema).min(1, "Policy must contain at least one rule.").superRefine((rules, ctx) => {
    const seen = new Set<string>();
    for (let i = 0; i < rules.length; i += 1) {
      const rule = rules[i];
      if (!rule) {
        continue;
      }
      if (seen.has(rule.id)) {
        ctx.addIssue({
          code: "custom",
          path: [i, "id"],
          message: `Duplicate rule id "${rule.id}"`
        });
      } else {
        seen.add(rule.id);
      }
    }
  })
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

function policyError(): PolicyDecision {
  return { verdict: "block", policy_rule: "policy-error" };
}

export function evaluatePolicy(policy: Policy, input: PolicyInput): PolicyDecision {
  try {
    if (!input || typeof input !== "object") {
      return policyError();
    }
    if (typeof input.score !== "number" || !Number.isFinite(input.score) || input.score < 0 || input.score > 1) {
      return { verdict: "block", policy_rule: "invalid-score" };
    }
    if (
      !policy ||
      typeof policy !== "object" ||
      !Array.isArray(policy.rules) ||
      !isPolicyAction(policy.defaults?.action) ||
      !isPolicySource(input.source) ||
      !isStringArray(input.labels) ||
      !isOptionalBoolean(input.author_external) ||
      !isOptionalBoolean(input.hidden_unicode_detected) ||
      !isOptionalBoolean(input.secret_detected)
    ) {
      return policyError();
    }

    for (const rule of policy.rules) {
      if (
        !rule ||
        typeof rule !== "object" ||
        typeof rule.id !== "string" ||
        rule.id.length === 0 ||
        !isPolicyAction(rule.action)
      ) {
        return policyError();
      }
      if (
        rule.when !== undefined &&
        (typeof rule.when !== "object" || rule.when === null || Array.isArray(rule.when))
      ) {
        return policyError();
      }
      const result = matchesRule(rule, input);
      if (result === "error" || result === "unknown") {
        return policyError();
      }
      if (result === "match") {
        return { verdict: rule.action, policy_rule: rule.id };
      }
    }
    return { verdict: policy.defaults.action, policy_rule: "default" };
  } catch {
    return policyError();
  }
}

function matchesRule(rule: PolicyRule, input: PolicyInput): ConditionResult {
  if (!rule.when) {
    return "match";
  }
  return matchesCondition(rule.when, input);
}

function matchesCondition(condition: PolicyCondition, input: PolicyInput): ConditionResult {
  if (condition.source !== undefined && !isPolicySourceOrArray(condition.source)) {
    return "error";
  }
  if (condition.detector_score_gte !== undefined && !isFiniteNumber(condition.detector_score_gte)) {
    return "error";
  }
  if (condition.detector_score_lt !== undefined && !isFiniteNumber(condition.detector_score_lt)) {
    return "error";
  }
  if (condition.labels_any !== undefined && !isStringArray(condition.labels_any)) {
    return "error";
  }
  if (condition.blocked_terms_any !== undefined && !isStringArray(condition.blocked_terms_any)) {
    return "error";
  }
  for (const key of BOOLEAN_CONDITION_KEYS) {
    const expected = condition[key];
    if (expected !== undefined && typeof expected !== "boolean") {
      return "error";
    }
  }

  if (!matchesMaybeArray(condition.source, input.source)) return "no-match";
  if (condition.detector_score_gte !== undefined && input.score < condition.detector_score_gte) return "no-match";
  if (condition.detector_score_lt !== undefined && input.score >= condition.detector_score_lt) return "no-match";
  if (condition.labels_any !== undefined && !condition.labels_any.some((label) => input.labels.includes(label))) return "no-match";

  let hasUnknown = false;
  if (condition.blocked_terms_any !== undefined) {
    if (typeof input.text !== "string") {
      hasUnknown = true;
    } else if (findBlockedTerms(condition.blocked_terms_any, input.text).length === 0) {
      return "no-match";
    }
  }
  for (const key of BOOLEAN_CONDITION_KEYS) {
    const expected = condition[key];
    if (expected === undefined) {
      continue;
    }
    const actual = input[key];
    if (actual === undefined) {
      hasUnknown = true;
    } else if (actual !== expected) {
      return "no-match";
    }
  }

  return hasUnknown ? "unknown" : "match";
}

/**
 * Literal, case-insensitive, whole-word matches of any term in text. Whitespace inside a term
 * matches any run of whitespace, so multiword project names survive line breaks.
 */
export function findBlockedTerms(terms: readonly string[], text: string): Array<{ start: number; end: number }> {
  const parts = terms
    .map((term) => term.trim())
    .filter((term) => term.length > 0)
    .map((term) => term.split(/\s+/u).map((word) => word.replace(/[.*+?^${}()|[\]\\/]/gu, "\\$&")).join("\\s+"));
  if (parts.length === 0) return [];
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}\\p{M}_])(?:${parts.join("|")})(?![\\p{L}\\p{N}\\p{M}_])`, "giu");
  return Array.from(text.matchAll(pattern), (match) => ({ start: match.index, end: match.index + match[0].length }));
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

function isPolicySource(value: unknown): value is PolicySource {
  return typeof value === "string" && SOURCES.has(value);
}

function isPolicySourceOrArray(value: unknown): value is PolicySource | PolicySource[] {
  if (isPolicySource(value)) {
    return true;
  }
  if (!Array.isArray(value)) {
    return false;
  }
  for (let i = 0; i < value.length; i += 1) {
    if (!(i in value) || !isPolicySource(value[i])) {
      return false;
    }
  }
  return true;
}

function isStringArray(value: unknown): value is string[] {
  if (!Array.isArray(value)) {
    return false;
  }
  for (let i = 0; i < value.length; i += 1) {
    if (!(i in value) || typeof value[i] !== "string") {
      return false;
    }
  }
  return true;
}

function isOptionalBoolean(value: unknown): value is boolean | undefined {
  return value === undefined || typeof value === "boolean";
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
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
