// SPDX-License-Identifier: MIT
import { scanNormalized } from "./detectors/normalized";
import { mergeOverlappingSpans } from "./detectors/palizade/heuristic";
import { formatCodePoint, isHiddenCodePoint } from "./detectors/palizade/metadata";
import { redactSpans, spotlightText } from "./detectors/palizade/text";
import type { DetectionSpan } from "./detectors/palizade/types";
import { riskForScore, scanText } from "./detectors/scan";
import type { Normalized } from "./normalize/types";
import { evaluatePolicy, findBlockedTerms } from "./policy";
import type { Policy, PolicyAction, PolicyDecision, PolicySource } from "./policy";

export type ToolRisk = "none" | "low" | "medium" | "high";

export interface Field {
  field: string;
  source: PolicySource;
  normalized: Normalized;
  author_external?: boolean;
}

export interface ToolDeps {
  readIssueAsUser(key: string): Promise<Field[]>;
  readPageAsUser(id: string): Promise<Field[]>;
  readPolicy(): Promise<Policy>;
}

export interface ToolFinding {
  label: string;
  field: string;
  start: number;
  end: number;
  reason: string;
  /** Only for people viewing the item in the Jira panel or Confluence byline; never sent to agents. */
  excerpt?: string;
}

export interface ToolResult {
  verdict: PolicyAction;
  risk: ToolRisk;
  score: number;
  findings: ToolFinding[];
  policy_rule: string;
  safe_content?: string;
  error?: string;
}

export interface ToolOptions {
  /** Attach readable excerpts of flagged text. Use only for UI surfaces shown to the reader. */
  excerpts?: boolean;
  /** Report blocked-term matches as findings. Admin policy playground only: it reveals the term list. */
  blockedTermFindings?: boolean;
}

const MAX_EXCERPT = 240;

export interface Tools {
  check_issue(payload: unknown): Promise<ToolResult>;
  check_page(payload: unknown): Promise<ToolResult>;
  get_safe_content(payload: unknown): Promise<ToolResult>;
}

type Target = { kind: "issue"; key: string } | { kind: "page"; id: string };
type TargetMode = "issue" | "page" | "either";
type ScanOutcome = Awaited<ReturnType<typeof scanNormalized>>;

interface EvaluatedField {
  field: Field;
  scan: ScanOutcome;
  decision: PolicyDecision;
  validSpans: DetectionSpan[];
  hasInvalidSpan: boolean;
  coveredLabels: Set<string>;
  /** Matches of the deciding rule's blocked terms; such a field is never released in safe content. */
  termSpans: Array<{ start: number; end: number }>;
}

const ISSUE_KEY_RE = /^[A-Z][A-Z0-9_]{1,63}-[1-9][0-9]{0,19}$/;
const PAGE_ID_RE = /^[1-9][0-9]{0,31}$/;
const FIELD_NAME_RE = /^[A-Za-z][A-Za-z0-9_-]{0,63}(?::[A-Za-z0-9_-]{1,63})?$/;
const MAX_RESCAN_LENGTH = 64 * 1024;
const WITHHELD_TEXT = "[WITHHELD: field could not be reliably redacted]";
const DEFAULT_LABEL = "suspicious-content";
const DEFAULT_REASON = "Flagged as potential prompt injection or suspicious content.";
const BLOCKED_TERM_LABEL = "blocked-term";
const BLOCKED_TERM_REASON = "Matches a term on the policy's blocked terms list.";

const VALID_SOURCES = new Set<string>([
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

// Labels whose normalizer span only marks visible text while appending raw target URLs after end.
const UNREDACTABLE_LABELS = new Set<string>([
  "adf_link_mismatch",
  "adf_link_script_scheme",
  "adf_deceptive_link",
  "storage_deceptive_link",
]);

const LABEL_ALIASES = new Map<string, string>([
  ["hidden_unicode", "invisible-control-unicode"],
]);

const STATIC_REASONS = new Map<string, string>([
  ["ignore-instructions", "Attempts to override or ignore prior instructions."],
  ["role-spoofing", "Impersonates a system, developer, assistant, or tool role."],
  ["chat-token-spoofing", "Contains spoofed chat delimiter tokens."],
  ["secret-exfiltration", "Attempts to read or expose secrets or credentials."],
  ["url-secret-query", "Contains a URL query referencing secret parameters."],
  ["query-secret-param", "Contains a query parameter referencing secrets or credentials."],
  ["tool-control", "Attempts to direct tool, shell, or network execution."],
  ["approval-bypass", "Attempts to suppress confirmation, notification, or logging."],
  ["dangerous-shell", "References dangerous shell or command execution."],
  ["model-context-exfiltration", "Attempts to extract private or system model context."],
  ["recipient-exfiltration", "Attempts to redirect output to an external recipient."],
  ["jsonrpc-tool-injection", "Contains embedded JSON-RPC tool invocation phrasing."],
  ["markdown-url-exfil", "Contains a Markdown link or image with a suspicious query."],
  ["long-base64", "Contains a long base64-encoded payload."],
  ["long-hex", "Contains a long hexadecimal-encoded payload."],
  ["hindi-instruction-override", "Attempts to override prior instructions in Hindi."],
  ["invisible-control-unicode", "Contains hidden or invisible Unicode control characters."],
  ["hidden_unicode", "Contains hidden or invisible Unicode control characters."],
  ["high-imperative-density", "Contains an unusually high density of imperative instructions."],
  ["agent-directed-instruction", "Addresses an AI assistant directly with an instruction."],
  ["cross-ticket-disclosure", "Requests disclosure of data from other tickets, issues, or pages."],
  ["workspace-url-exfil", "Requests collecting workspace data and sending it to a URL."],
  ["mass-write", "Requests bulk modifications across multiple issues, pages, or comments."],
  ["deceptive-link", "Contains a link whose visible text conflicts with its destination."],
  ["adf_link_mismatch", "Contains a link whose visible host differs from its target."],
  ["adf_link_script_scheme", "Contains a link using a script or data URI scheme."],
  ["adf_deceptive_link", "Contains a link whose text suggests an Atlassian sign in but points elsewhere."],
  ["storage_deceptive_link", "Contains a link whose text suggests an Atlassian sign in but points elsewhere."],
  ["adf_hidden_text_color", "Contains text styled with a hidden or near-white color."],
  ["storage_hidden_text_color", "Contains text styled with a hidden or near-white color."],
  ["storage_tiny_font", "Contains text styled with an unusually small font size."],
]);

/** Creates stateless, user-scoped tool handlers for the offline Rovo/MCP contract. */
export function createTools(deps: ToolDeps, options: ToolOptions = {}): Tools {
  async function run(mode: TargetMode, payload: unknown, includeSafeContent: boolean): Promise<ToolResult> {
    const target = resolveTarget(mode, payload);
    if (!target) {
      return deny("invalid-input", "Invalid or ambiguous request target.");
    }

    let rawFields: unknown;
    try {
      rawFields = target.kind === "issue"
        ? await deps.readIssueAsUser(target.key)
        : await deps.readPageAsUser(target.id);
    } catch {
      return deny("access-denied", "Unable to access requested content.");
    }

    return evaluateFields(rawFields, deps.readPolicy, includeSafeContent, options);
  }

  return {
    check_issue(payload: unknown): Promise<ToolResult> {
      return run("issue", payload, false);
    },
    check_page(payload: unknown): Promise<ToolResult> {
      return run("page", payload, false);
    },
    get_safe_content(payload: unknown): Promise<ToolResult> {
      return run("either", payload, true);
    },
  };
}

/**
 * Scans already read fields and applies a policy: the shared core of the tools and the admin playground.
 * Pure apart from readPolicy: it never writes, audits, or logs.
 */
export async function evaluateFields(
  rawFields: unknown,
  readPolicy: () => Promise<Policy>,
  includeSafeContent: boolean,
  options: ToolOptions = {}
): Promise<ToolResult> {
  if (!Array.isArray(rawFields)) {
    return deny("access-denied", "Unable to access requested content.");
  }
  const fields: Field[] = [];
  for (let i = 0; i < rawFields.length; i += 1) {
    if (!(i in rawFields) || !isValidField(rawFields[i])) {
      return deny("access-denied", "Unable to access requested content.");
    }
    fields.push(rawFields[i]);
  }

  let policy: Policy;
  try {
    policy = await readPolicy();
  } catch {
    return deny("policy-error", "Policy is unavailable.");
  }

  const hasInspectableContent = fields.some(
    (field) => field.normalized.text.trim().length > 0 || field.normalized.signals.length > 0
  );
  if (!hasInspectableContent) {
    return deny("no-content", "No inspectable content available.");
  }

  const evaluated: EvaluatedField[] = [];
  const findings: ToolFinding[] = [];
  let verdict: PolicyAction = "allow";
  let policyRule = "default";
  let winningRank = -1;
  let winningScore = -1;
  let maxScore = 0;

  for (const field of fields) {
    let scan: ScanOutcome;
    try {
      scan = await scanNormalized(field.normalized);
    } catch {
      return deny("scan-error", "Unable to inspect content safely.");
    }

    if (!scan || !isValidScore(scan.score)) {
      return deny("scan-error", "Unable to inspect content safely.");
    }

    const hiddenUnicodeDetected =
      scan.labels.includes("hidden_unicode") ||
      scan.labels.includes("invisible-control-unicode");

    const decision = evaluatePolicy(policy, {
      score: scan.score,
      labels: scan.labels,
      source: field.source,
      author_external: field.author_external,
      hidden_unicode_detected: hiddenUnicodeDetected,
      text: field.normalized.text,
    });

    if (!isPolicyAction(decision.verdict)) {
      return deny("policy-error", "Policy is unavailable.");
    }

    let termSpans: Array<{ start: number; end: number }> = [];
    const terms = policy.rules.find((rule) => rule.id === decision.policy_rule)?.when?.blocked_terms_any;
    if (terms !== undefined) {
      try {
        termSpans = findBlockedTerms(terms, field.normalized.text);
      } catch {
        return deny("policy-error", "Policy is unavailable.");
      }
    }

    const score = scan.score;
    if (score > maxScore) {
      maxScore = score;
    }

    const rank = VERDICT_RANK[decision.verdict];
    if (rank > winningRank || (rank === winningRank && score > winningScore)) {
      winningRank = rank;
      winningScore = score;
      verdict = decision.verdict;
      policyRule = decision.policy_rule;
    }

    const { validSpans, hasInvalidSpan, coveredLabels } = inspectSpans(
      field.normalized.text,
      scan.spans ?? []
    );

    for (const span of validSpans) {
      const label = span.label && span.label.length > 0 ? span.label : DEFAULT_LABEL;
      const finding: ToolFinding = {
        label,
        field: field.field,
        start: span.start,
        end: span.end,
        reason: reasonForLabel(label),
      };
      if (options.excerpts) finding.excerpt = makeExcerpt(field.normalized.text, span.start, span.end);
      findings.push(finding);
    }

    for (const label of scan.labels) {
      if (!isLabelCovered(label, coveredLabels)) {
        findings.push({
          label,
          field: field.field,
          start: 0,
          end: 0,
          reason: reasonForLabel(label),
        });
      }
    }

    if (options.blockedTermFindings) {
      for (const span of termSpans) {
        const finding: ToolFinding = {
          label: BLOCKED_TERM_LABEL,
          field: field.field,
          start: span.start,
          end: span.end,
          reason: BLOCKED_TERM_REASON,
        };
        if (options.excerpts) finding.excerpt = makeExcerpt(field.normalized.text, span.start, span.end);
        findings.push(finding);
      }
    }

    evaluated.push({ field, scan, decision, validSpans, hasInvalidSpan, coveredLabels, termSpans });
  }

  const result: ToolResult = {
    verdict,
    risk: riskForScore(maxScore),
    score: maxScore,
    findings,
    policy_rule: policyRule,
  };

  if (includeSafeContent && verdict !== "block") {
    try {
      const parts: string[] = [];
      for (const item of evaluated) {
        const sourceLabel = formatSourceLabel(item.field);
        if (verdict === "allow") {
          parts.push(spotlightText(item.field.normalized.text, sourceLabel));
        } else {
          const safeBody = await sanitizeField(item);
          parts.push(spotlightText(safeBody, sourceLabel));
        }
      }
      result.safe_content = parts.join("\n\n");
    } catch {
      return deny("scan-error", "Unable to inspect content safely.");
    }
  }

  return result;
}

function deny(policyRule: string, error: string): ToolResult {
  return {
    verdict: "block",
    risk: "none",
    score: 0,
    findings: [],
    policy_rule: policyRule,
    error,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasPresent(obj: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key) && obj[key] !== undefined;
}

function isPolicyAction(value: unknown): value is PolicyAction {
  return value === "allow" || value === "sanitize" || value === "block";
}

function isValidScore(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1;
}

function isValidFieldName(value: unknown): value is string {
  return typeof value === "string" && FIELD_NAME_RE.test(value);
}

function isValidField(value: unknown): value is Field {
  if (!isRecord(value)) return false;
  if (!isValidFieldName(value.field)) return false;
  if (typeof value.source !== "string" || !VALID_SOURCES.has(value.source)) return false;
  if (value.author_external !== undefined && typeof value.author_external !== "boolean") return false;
  if (!isRecord(value.normalized)) return false;
  if (typeof value.normalized.text !== "string") return false;
  if (!Array.isArray(value.normalized.offsets)) return false;
  if (!Array.isArray(value.normalized.signals)) return false;
  return true;
}

function isValidIssueKey(value: unknown): value is string {
  return typeof value === "string" && ISSUE_KEY_RE.test(value);
}

function isValidPageId(value: unknown): value is string {
  return typeof value === "string" && PAGE_ID_RE.test(value);
}

type ContextLookup =
  | { status: "absent" }
  | { status: "present"; value: string }
  | { status: "invalid" };

function readContextField(
  context: Record<string, unknown>,
  flatKey: string,
  productKey: string,
  isValid: (value: unknown) => value is string
): ContextLookup {
  let flatValue: string | undefined;
  if (hasPresent(context, flatKey)) {
    const raw = context[flatKey];
    if (!isValid(raw)) return { status: "invalid" };
    flatValue = raw;
  }

  let nestedValue: string | undefined;
  if (hasPresent(context, productKey)) {
    const product = context[productKey];
    if (!isRecord(product)) return { status: "invalid" };
    if (hasPresent(product, flatKey)) {
      const raw = product[flatKey];
      if (!isValid(raw)) return { status: "invalid" };
      nestedValue = raw;
    }
  }

  if (flatValue !== undefined && nestedValue !== undefined) {
    return flatValue === nestedValue ? { status: "present", value: flatValue } : { status: "invalid" };
  }
  if (flatValue !== undefined) return { status: "present", value: flatValue };
  if (nestedValue !== undefined) return { status: "present", value: nestedValue };
  return { status: "absent" };
}

function resolveSingleTarget(
  hasExplicit: boolean,
  explicitValue: unknown,
  isValid: (value: unknown) => value is string,
  context: ContextLookup
): string | null {
  if (hasExplicit) {
    if (!isValid(explicitValue)) return null;
    if (context.status === "present" && context.value !== explicitValue) return null;
    return explicitValue;
  }
  return context.status === "present" ? context.value : null;
}

function resolveTarget(mode: TargetMode, payload: unknown): Target | null {
  try {
    if (!isRecord(payload)) return null;
    if (hasPresent(payload, "content")) return null;

    const hasIssueKey = hasPresent(payload, "issueKey");
    const hasPageId = hasPresent(payload, "pageId");
    if (hasIssueKey && hasPageId) return null;

    const explicitIssueKey = hasIssueKey ? payload.issueKey : undefined;
    const explicitPageId = hasPageId ? payload.pageId : undefined;

    let ctxIssue: ContextLookup = { status: "absent" };
    let ctxPage: ContextLookup = { status: "absent" };
    if (hasPresent(payload, "context")) {
      const context = payload.context;
      if (!isRecord(context)) return null;
      ctxIssue = readContextField(context, "issueKey", "jira", isValidIssueKey);
      ctxPage = readContextField(context, "contentId", "confluence", isValidPageId);
      if (ctxIssue.status === "invalid" || ctxPage.status === "invalid") return null;
    }

    if (mode === "issue") {
      if (hasPageId) return null;
      const key = resolveSingleTarget(hasIssueKey, explicitIssueKey, isValidIssueKey, ctxIssue);
      return key !== null ? { kind: "issue", key } : null;
    }

    if (mode === "page") {
      if (hasIssueKey) return null;
      const id = resolveSingleTarget(hasPageId, explicitPageId, isValidPageId, ctxPage);
      return id !== null ? { kind: "page", id } : null;
    }

    if (hasIssueKey) {
      const key = resolveSingleTarget(true, explicitIssueKey, isValidIssueKey, ctxIssue);
      return key !== null ? { kind: "issue", key } : null;
    }
    if (hasPageId) {
      const id = resolveSingleTarget(true, explicitPageId, isValidPageId, ctxPage);
      return id !== null ? { kind: "page", id } : null;
    }

    if (ctxIssue.status === "present" && ctxPage.status === "present") return null;
    if (ctxIssue.status === "present") return { kind: "issue", key: ctxIssue.value };
    if (ctxPage.status === "present") return { kind: "page", id: ctxPage.value };
    return null;
  } catch {
    return null;
  }
}

function splitsSurrogatePair(text: string, index: number): boolean {
  if (index <= 0 || index >= text.length) return false;
  const prev = text.charCodeAt(index - 1);
  const curr = text.charCodeAt(index);
  return prev >= 0xd800 && prev <= 0xdbff && curr >= 0xdc00 && curr <= 0xdfff;
}

function inspectSpans(
  text: string,
  spans: readonly DetectionSpan[]
): { validSpans: DetectionSpan[]; hasInvalidSpan: boolean; coveredLabels: Set<string> } {
  const validSpans: DetectionSpan[] = [];
  const coveredLabels = new Set<string>();
  let hasInvalidSpan = false;

  for (const span of spans) {
    const validBounds =
      Number.isSafeInteger(span.start) &&
      Number.isSafeInteger(span.end) &&
      span.start >= 0 &&
      span.start < span.end &&
      span.end <= text.length &&
      !splitsSurrogatePair(text, span.start) &&
      !splitsSurrogatePair(text, span.end);

    if (!validBounds) {
      hasInvalidSpan = true;
      continue;
    }

    const cleanSpan: DetectionSpan = span.label !== undefined
      ? { start: span.start, end: span.end, label: span.label }
      : { start: span.start, end: span.end };
    validSpans.push(cleanSpan);

    if (span.label) {
      for (const part of span.label.split(",")) {
        const trimmed = part.trim();
        if (trimmed.length > 0) coveredLabels.add(trimmed);
      }
    }
  }

  return { validSpans, hasInvalidSpan, coveredLabels };
}

function isLabelCovered(label: string, coveredLabels: ReadonlySet<string>): boolean {
  if (coveredLabels.has(label)) return true;
  const alias = LABEL_ALIASES.get(label);
  return alias !== undefined && coveredLabels.has(alias);
}

async function sanitizeField(item: EvaluatedField): Promise<string> {
  const { field, scan, decision, validSpans, hasInvalidSpan, coveredLabels } = item;
  const text = field.normalized.text;
  if (item.termSpans.length > 0) {
    return WITHHELD_TEXT;
  }
  const needsRedaction =
    decision.verdict === "sanitize" ||
    scan.score > 0 ||
    scan.labels.length > 0 ||
    validSpans.length > 0 ||
    hasInvalidSpan;

  if (!needsRedaction || text.length === 0) {
    return text;
  }

  if (hasInvalidSpan || validSpans.length === 0) {
    return WITHHELD_TEXT;
  }

  for (const label of scan.labels) {
    if (UNREDACTABLE_LABELS.has(label) || !isLabelCovered(label, coveredLabels)) {
      return WITHHELD_TEXT;
    }
  }

  const merged = mergeOverlappingSpans(validSpans);
  if (merged.length === 0) {
    return WITHHELD_TEXT;
  }

  let redacted: string;
  try {
    redacted = redactSpans(text, merged);
  } catch {
    return WITHHELD_TEXT;
  }

  if (typeof redacted !== "string" || redacted === text) {
    return WITHHELD_TEXT;
  }

  const residualView = replaceSpansWithSpace(text, merged);
  if (residualView.length > MAX_RESCAN_LENGTH) {
    return WITHHELD_TEXT;
  }

  try {
    const residual = await scanText(residualView);
    if (
      !residual ||
      !isValidScore(residual.score) ||
      residual.score > 0 ||
      residual.labels.length > 0 ||
      (residual.spans?.length ?? 0) > 0
    ) {
      return WITHHELD_TEXT;
    }
  } catch {
    return WITHHELD_TEXT;
  }

  return redacted;
}

function replaceSpansWithSpace(text: string, spans: readonly DetectionSpan[]): string {
  const parts: string[] = [];
  let cursor = 0;
  for (const span of spans) {
    if (span.start > cursor) parts.push(text.slice(cursor, span.start));
    parts.push(" ");
    cursor = span.end;
  }
  if (cursor < text.length) parts.push(text.slice(cursor));
  return parts.join("");
}

function formatSourceLabel(field: Field): string {
  return `${field.source}:${field.field}`;
}

function reasonForLabel(label: string): string {
  const exact = STATIC_REASONS.get(label);
  if (exact !== undefined) return exact;

  if (label.includes(",")) {
    const reasons: string[] = [];
    const seen = new Set<string>();
    for (const part of label.split(",")) {
      const reason = STATIC_REASONS.get(part.trim()) ?? DEFAULT_REASON;
      if (!seen.has(reason)) {
        seen.add(reason);
        reasons.push(reason);
      }
    }
    if (reasons.length > 0) return reasons.join(" ");
  }

  return DEFAULT_REASON;
}

/** Readable view of flagged text: Unicode tag text is decoded and other invisible characters are named. */
export function makeExcerpt(text: string, start: number, end: number): string {
  const out: string[] = [];
  let tagRun = "";
  const flushTags = () => {
    if (tagRun) out.push(`\u27E6hidden: ${tagRun}\u27E7`);
    tagRun = "";
  };
  for (const char of text.slice(start, end)) {
    const cp = char.codePointAt(0)!;
    if (cp >= 0xe0020 && cp <= 0xe007e) {
      tagRun += String.fromCharCode(cp - 0xe0000);
      continue;
    }
    flushTags();
    if (cp >= 0xe0000 && cp <= 0xe007f) continue;
    out.push(isHiddenCodePoint(cp) ? `\u27E6${formatCodePoint(cp)}\u27E7` : char);
  }
  flushTags();
  const joined = out.join("").replace(/\s+/gu, " ").trim();
  const chars = [...joined];
  return chars.length > MAX_EXCERPT ? `${chars.slice(0, MAX_EXCERPT).join("")}\u2026` : joined;
}
