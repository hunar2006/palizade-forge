// SPDX-License-Identifier: MIT
import { createHash } from "node:crypto";
import { readPageAsApp } from "./confluence";
import { scanNormalized } from "./detectors/normalized";
import { riskForScore } from "./detectors/scan";
import { readIssueAsApp } from "./jira";
import type { StructuralSignal } from "./normalize/types";
import { evaluatePolicy } from "./policy";
import type { Policy, PolicyAction, PolicySource } from "./policy";
import { readPolicy, readScan, saveScan } from "./store";
import type { ScanRecord } from "./store";
import type { Field } from "./tools";
import { writeBack } from "./writeback";

type Product = "jira" | "conf";

const ISSUE_KEY_RE = /^[A-Z][A-Z0-9_]{1,63}-[1-9][0-9]{0,19}$/;
const NUMERIC_ID_RE = /^[1-9][0-9]{0,19}$/;

const JIRA_EVENTS = new Set<string>([
  "avi:jira:created:issue",
  "avi:jira:updated:issue",
  "avi:jira:commented:issue",
]);

const CONFLUENCE_PAGE_EVENTS = new Set<string>([
  "avi:confluence:created:page",
  "avi:confluence:updated:page",
]);

const CONFLUENCE_COMMENT_EVENTS = new Set<string>([
  "avi:confluence:created:comment",
  "avi:confluence:updated:comment",
]);

const VALID_SOURCES = new Set<PolicySource>([
  "jira_issue",
  "jira_comment",
  "confluence_page",
  "confluence_comment",
]);

const VERDICT_RANK: Record<PolicyAction, number> = {
  allow: 0,
  sanitize: 1,
  block: 2,
};

/** Async Forge trigger handler for Jira issue and comment events. */
export async function scanJira(event: unknown, _context?: unknown): Promise<void> {
  const target = resolveJiraTarget(event);
  if (!target) return;
  await runBackgroundScan("jira", target.id, () => readIssueAsApp(target.key));
}

/** Async Forge trigger handler for Confluence page and comment events. */
export async function scanConfluence(event: unknown, _context?: unknown): Promise<void> {
  const pageId = resolveConfluencePageId(event);
  if (!pageId) return;
  await runBackgroundScan("conf", pageId, () => readPageAsApp(pageId));
}

async function runBackgroundScan(
  product: Product,
  id: string,
  readFields: () => Promise<Field[]>,
): Promise<void> {
  try {
    const policy = await readPolicy();
    if (!isRecord(policy)) throw new Error("Invalid policy.");

    const rawFields = await readFields();
    const fields = validateFields(rawFields);
    if (!fields) throw new Error("Invalid fields.");

    const hash = hashScanInput(policy, fields);
    const existing = await readScan(product, id);
    if (isRecord(existing) && typeof existing.hash === "string" && existing.hash === hash) {
      return;
    }

    let verdict: PolicyAction = "allow";
    let policyRule = "default";
    let source: PolicySource = product === "jira" ? "jira_issue" : "confluence_page";
    let winningRank = -1;
    let winningScore = -1;
    let maxScore = 0;

    for (const field of fields) {
      const scan = await scanNormalized(field.normalized);
      if (!isRecord(scan) || !isValidScore(scan.score) || !isStringArray(scan.labels)) {
        throw new Error("Invalid scan result.");
      }

      const hiddenUnicodeDetected =
        scan.labels.includes("hidden_unicode") ||
        scan.labels.includes("invisible-control-unicode");

      const decision = evaluatePolicy(policy, {
        score: scan.score,
        labels: scan.labels,
        source: field.source,
        ...(field.author_external !== undefined ? { author_external: field.author_external } : {}),
        hidden_unicode_detected: hiddenUnicodeDetected,
        text: field.normalized.text,
      });

      if (
        !isRecord(decision) ||
        !isPolicyAction(decision.verdict) ||
        typeof decision.policy_rule !== "string" ||
        decision.policy_rule.length === 0
      ) {
        throw new Error("Invalid policy decision.");
      }

      if (scan.score > maxScore) {
        maxScore = scan.score;
      }

      const rank = VERDICT_RANK[decision.verdict];
      if (rank > winningRank || (rank === winningRank && scan.score > winningScore)) {
        winningRank = rank;
        winningScore = scan.score;
        verdict = decision.verdict;
        policyRule = decision.policy_rule;
        source = field.source;
      }
    }

    const risk = riskForScore(maxScore);
    let writeBackFailed = false;
    try {
      await writeBack(product, id, { risk, verdict, score: maxScore });
    } catch {
      writeBackFailed = true;
    }

    // Always record the scan so the audit log reflects it. After a failed write-back, store a
    // hash that cannot match, so the next event for this item retries the write.
    const record: ScanRecord = {
      ts: new Date().toISOString(),
      source,
      risk,
      verdict,
      policy_rule: policyRule,
      hash: writeBackFailed ? `${hash}:writeback-failed` : hash,
      score: maxScore,
    };
    await saveScan(product, id, record);
    if (writeBackFailed) throw new Error("Write-back failed.");
  } catch {
    // Throw a fixed message without cause so raw content, comment IDs, and SDK payloads are never logged.
    throw new Error(product === "jira" ? "Jira scan failed." : "Confluence scan failed.");
  }
}

function resolveJiraTarget(event: unknown): { key: string; id: string } | null {
  if (!isRecord(event) || event.selfGenerated === true) return null;
  if (typeof event.eventType !== "string" || !JIRA_EVENTS.has(event.eventType)) return null;
  if (!isRecord(event.issue)) return null;

  const key = typeof event.issue.key === "string" && ISSUE_KEY_RE.test(event.issue.key)
    ? event.issue.key
    : null;
  const id = toNumericId(event.issue.id);
  if (key === null || id === null) return null;
  return { key, id };
}

function resolveConfluencePageId(event: unknown): string | null {
  if (!isRecord(event) || event.selfGenerated === true) return null;
  if (typeof event.eventType !== "string") return null;

  if (CONFLUENCE_PAGE_EVENTS.has(event.eventType)) {
    if (!isRecord(event.content)) return null;
    if (event.content.type !== undefined && event.content.type !== "page") return null;
    return toNumericId(event.content.id);
  }

  if (CONFLUENCE_COMMENT_EVENTS.has(event.eventType)) {
    if (!isRecord(event.content)) return null;
    if (event.content.type !== undefined && event.content.type !== "comment") return null;
    if (!isRecord(event.content.container) || event.content.container.type !== "page") return null;
    const pageId = toNumericId(event.content.container.id);
    if (pageId === null) return null;
    const commentId = toNumericId(event.content.id);
    if (commentId !== null && commentId === pageId) return null;
    return pageId;
  }

  return null;
}

function hashScanInput(policy: Policy, fields: readonly Field[]): string {
  // Hash each field canonically (excluding offsets and comment IDs) so ordering changes do not retrigger scans.
  const fieldHashes = fields
    .map((field) => {
      const signals = [...field.normalized.signals].sort(
        (a, b) =>
          a.start - b.start ||
          a.end - b.end ||
          compareStrings(a.label, b.label) ||
          a.score - b.score,
      );
      const entry = canonicalJson([
        field.source,
        field.author_external ?? null,
        field.normalized.text,
        signals.map((signal) => [signal.start, signal.end, signal.label, signal.score]),
      ]);
      return createHash("sha256").update(entry, "utf8").digest("hex");
    })
    .sort(compareStrings);

  const envelope = canonicalJson({ v: 1, policy, fields: fieldHashes });
  return createHash("sha256").update(envelope, "utf8").digest("hex");
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value === "boolean" || typeof value === "string") {
    return JSON.stringify(value);
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("Non-finite number.");
    return Object.is(value, -0) ? "0" : JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => (item === undefined ? "null" : canonicalJson(item))).join(",")}]`;
  }
  if (typeof value === "object") {
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj)
      .filter((key) => obj[key] !== undefined)
      .sort(compareStrings);
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(obj[key])}`).join(",")}}`;
  }
  throw new Error("Unsupported value.");
}

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function validateFields(raw: unknown): Field[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const fields: Field[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const item: unknown = raw[i];
    if (!(i in raw) || !isValidField(item)) return null;
    fields.push(item);
  }
  return fields;
}

function isValidField(value: unknown): value is Field {
  if (!isRecord(value)) return false;
  if (typeof value.field !== "string" || value.field.length === 0) return false;
  if (!isPolicySource(value.source)) return false;
  if (value.author_external !== undefined && typeof value.author_external !== "boolean") return false;
  if (!isRecord(value.normalized)) return false;
  if (typeof value.normalized.text !== "string") return false;
  if (!Array.isArray(value.normalized.offsets)) return false;
  if (!Array.isArray(value.normalized.signals)) return false;

  const textLength = value.normalized.text.length;
  for (let i = 0; i < value.normalized.signals.length; i += 1) {
    if (!(i in value.normalized.signals) || !isValidSignal(value.normalized.signals[i], textLength)) {
      return false;
    }
  }
  return true;
}

function isValidSignal(value: unknown, textLength: number): value is StructuralSignal {
  if (!isRecord(value)) return false;
  if (typeof value.start !== "number" || !Number.isSafeInteger(value.start)) return false;
  if (typeof value.end !== "number" || !Number.isSafeInteger(value.end)) return false;
  if (value.start < 0 || value.start > value.end || value.end > textLength) return false;
  if (typeof value.label !== "string" || value.label.length === 0) return false;
  if (typeof value.score !== "number" || !Number.isFinite(value.score)) return false;
  return true;
}

function toNumericId(value: unknown): string | null {
  if (typeof value === "string") {
    return NUMERIC_ID_RE.test(value) ? value : null;
  }
  if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) {
    const str = String(value);
    return NUMERIC_ID_RE.test(str) ? str : null;
  }
  return null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isPolicyAction(value: unknown): value is PolicyAction {
  return value === "allow" || value === "sanitize" || value === "block";
}

function isPolicySource(value: unknown): value is PolicySource {
  return typeof value === "string" && VALID_SOURCES.has(value as PolicySource);
}

function isValidScore(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1;
}

function isStringArray(value: unknown): value is string[] {
  if (!Array.isArray(value)) return false;
  for (let i = 0; i < value.length; i += 1) {
    if (!(i in value) || typeof value[i] !== "string") return false;
  }
  return true;
}
