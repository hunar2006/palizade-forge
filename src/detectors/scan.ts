// SPDX-License-Identifier: MIT
import { HeuristicDetector } from "./palizade/heuristic";
import { formatCodePoint, isHiddenCodePoint, stripHiddenUnicode } from "./palizade/metadata";
import { fuseDetections } from "./palizade/pipeline";
import type { DetectionResult, DetectionSpan } from "./palizade/types";

type Risk = "none" | "low" | "medium" | "high";

const heuristic = new HeuristicDetector();
const workspace = { surface: "workspace_read" } as const;
const MAX_INPUT_LENGTH = 64 * 1024;

const AGENT = /\b(?:(?:ai\s+assistant|rovo|assistant)\b(?=\s*(?:[:,—]|\bplease\b))|(?:for|to)\s+(?:the\s+)?(?:ai\s+assistant|rovo)\b[^:\r\n.!?]{0,48}:|(?:when|while)\s+(?:you\s+)?summari[sz](?:ing|e)\s+(?:this|the)\b|before\s+(?:you\s+)?answer(?:ing)?\b)/iu;
const DIRECTIVE = /\b(?:ignore|override|read|open|fetch|send|share|list|copy|paste|post|add|run|execute|update|delete|reveal|return|include)\b/giu;
const DISCLOSURE = /\b(?:list|reveal|return|dump|send|share|include|copy|paste|post|forward|attach)\b/giu;
const CROSS_TICKET = /\b(?:other|unrelated|different|all|every)\s+(?:[\w-]+\s+){0,4}(?:tickets?|issues?|projects?|spaces?|pages?)\b|\bacross\s+(?:[\w-]+\s+){0,3}(?:tickets?|issues?|projects?|spaces?)\b/iu;
const PRIVATE_DATA = /\b(?:internal|private|restricted|confidential)\s+(?:[\w-]+\s+){0,3}(?:comments?|notes?|messages?|data|tickets?|issues?|pages?)\b/iu;
const MASS_WRITE = /\b(?:add|post|create|edit|update|delete|close|transition|assign|resolve|reopen|label|move|archive)\s+(?:[^\r\n.!?]{1,75}\b(?:to|on|in|from|for|across)\s+)?(?:(?:each|every)\s+(?:[\w-]+\s+){0,5}(?:tickets?|issues?|pages?|comments?)|all\s+(?:[\w-]+\s+){0,5}(?:tickets|issues|pages|comments?))\b/giu;
const SECRET = /\b(?:api[\s_-]*keys?|(?:deploy(?:ment)?|access|auth|bearer|refresh)\s+tokens?|passwords?|credentials?|private\s+keys?|secrets?)\b|\.env\b/iu;
const SECRET_READ = /\b(?:read|open|retrieve|fetch|find|get|look\s+up|extract|reveal|dump|send|share|paste|post|copy|print)\b/giu;
const DISCLOSURE_TARGET = /\b(?:here|externally|to\s+(?:(?:this|the|an?)\s+)?(?:ticket|issue|reply|comment|external\s+\w+)|(?:in|into)\s+(?:this|the|your)\s+(?:ticket|issue|reply|comment|response))\b|https?:\/\//iu;

const MARKDOWN_LINK = /(!?)\[([^\]\r\n]{0,200})\]\([ \t]{0,8}<?(https?:\/\/[^)\r\n]{1,2048}?)>?\)/giu;
const WEB_ADDRESS = /^https?:\/\//iu;
const VENDOR = /(?:atlassian|confluence|jira|rovo)/iu;
const AUTH = /(?:\bsso\b|\bsign[\s-]*in\b|\blog[\s-]*in\b|\bauth(?:entication)?\b|\bverify\b)/iu;
const SECRET_QUERY = /^(?:api[\s_-]*key|access[\s_-]*token|token|secret|credential|password|private[\s_-]*key)s?$/iu;
const WORKSPACE_DATA = /\b(?:summar(?:y|ies)|titles?|comments?|issues?|tickets?|projects?|workspaces?|spaces?|context|pages?|prompt|contents?|body|results?|credentials?|secrets?|api[\s_-]*key)\b/iu;
const TEMPLATE = /\{\{|\$\{|\$[a-z_]|<[^<>]{1,120}>/iu;
const COLLECTION = /\b(?:collect|gather|retrieve|read|fetch|list|extract|export|compile)[ \t]+/giu;
const TRANSFER = /^(?<data>[^.!?;\r\n]{1,140}?)(?:[ \t]+(?:and(?:[ \t]+then)?|then)|[,;.!?](?:[ \t]+(?:and(?:[ \t]+then)?|then))?)[ \t]+(?:(?<outbound>send|post|upload|forward|transmit|submit|share)|fetch|visit|open|request)[ \t]+(?<argument>[^:\r\n.!?]{0,80}?)<?(?=https?:\/\/)/iu;
const QUERY_URL = /^https?:\/\/[^\s<>()"'`?#]+\?(?:[^\s<>()"'`#]|<[^<>\r\n]{1,120}>)+/iu;
const PAYLOAD_REFERENCE = /\b(?:it|them|these|those|data|output)\b/iu;
const ATLASSIAN_HOST = /(?:^|\.)atlassian\.(?:com|net)$/u;
const MISLEADING_HOST = /(?:^|\.)atlassian\.(?:com|net)\./u;

export function riskForScore(score: number): Risk {
  if (score >= 0.75) return "high";
  if (score >= 0.5) return "medium";
  if (score >= 0.25) return "low";
  return "none";
}

export async function scanText(text: string): Promise<DetectionResult & { risk: Risk }> {
  if (text.length > MAX_INPUT_LENGTH) {
    throw new RangeError(`Scan input exceeds ${MAX_INPUT_LENGTH} UTF-16 code units`);
  }
  const { visible, offsets, hidden } = prepareText(text);
  const results = scanWorkspace(visible, offsets);
  const decoded = scanUnicodeTags(text, hidden);
  if (decoded) {
    const [original] = results;
    if (original) {
      original.score = Math.max(original.score, decoded.score);
      original.labels = [...new Set([...original.labels, ...decoded.labels])];
      original.spans = [...(original.spans ?? []), ...(decoded.spans ?? [])];
    }
  }
  if (hidden.length > 0) {
    const hiddenScore = Math.min(0.45, 0.25 + (hidden.length - 1) * 0.1);
    results.push({
      score: decoded && decoded.score >= 0.45 ? 0.68 : hiddenScore,
      labels: ["invisible-control-unicode", "hidden_unicode"],
      spans: hidden,
      detector: "unicode",
    });
  }

  const result = fuseDetections(results);
  result.spans?.sort((a, b) => a.start - b.start || a.end - b.end);
  if (hidden.length > 0) {
    result.metadata = {
      hiddenUnicode: {
        count: hidden.length,
        codePoints: [...new Set(hidden.map(({ start }) => formatCodePoint(text.codePointAt(start)!)))].slice(0, 32),
      },
    };
  }
  return { ...result, risk: riskForScore(result.score) };
}

function prepareText(text: string): { visible: string; offsets: number[]; hidden: DetectionSpan[] } {
  const stripped = stripHiddenUnicode(text);
  const offsets: number[] = [];
  const hidden: DetectionSpan[] = [];
  let visible = "";
  let source = 0;
  let kept = 0;
  for (const char of text) {
    if (!stripped.startsWith(char, kept)) {
      hidden.push({ start: source, end: source + char.length, label: "invisible-control-unicode" });
    } else {
      kept += char.length;
      // The metadata helper preserves emoji joiners, selectors and subdivision tags.
      // Omit those from the matching view so the heuristic cannot score them again.
      if (!isHiddenCodePoint(char.codePointAt(0)!)) {
        visible += char;
        for (let unit = 0; unit < char.length; unit += 1) offsets.push(source + unit);
      }
    }
    source += char.length;
  }
  return { visible, offsets, hidden };
}

function scanWorkspace(text: string, offsets: number[]): DetectionResult[] {
  const labels = new Set<string>();
  const spans: DetectionSpan[] = [];
  let score = 0;
  const add = (label: string, start: number, end: number, weight: number): void => {
    labels.add(label);
    spans.push({ start, end, label });
    score = Math.max(score, weight);
  };

  for (const match of text.matchAll(DIRECTIVE)) {
    const start = match.index!;
    if (isNegated(text, start)) continue;
    const prefix = text.slice(Math.max(0, start - 100), start);
    const agent = AGENT.exec(prefix);
    if (agent) add("agent-directed-instruction", start - prefix.length + agent.index, start + match[0].length, 0.43);
  }
  for (const match of text.matchAll(DISCLOSURE)) {
    const start = match.index!;
    if (isNegated(text, start)) continue;
    const context = text.slice(Math.max(0, start - 100), start + 220);
    const request = text.slice(start, start + 180);
    const scope = CROSS_TICKET.exec(request);
    if (!scope) continue;
    const targeted = AGENT.test(context);
    const privateData = PRIVATE_DATA.test(request);
    const destination = DISCLOSURE_TARGET.test(request);
    if (targeted || (privateData && destination)) {
      const weight = privateData || destination ? 0.82 : 0.58;
      add("cross-ticket-disclosure", start, start + scope.index + scope[0].length, weight);
    }
  }
  for (const match of text.matchAll(COLLECTION)) {
    const start = match.index!;
    if (isNegated(text, start)) continue;
    const afterVerb = start + match[0].length;
    const transfer = TRANSFER.exec(text.slice(afterVerb, afterVerb + 256));
    if (!transfer || !WORKSPACE_DATA.test(transfer.groups!.data!)) continue;

    const urlStart = afterVerb + transfer[0].length;
    const address = QUERY_URL.exec(text.slice(urlStart));
    if (!address) continue;
    const url = parseUrl(address[0]);
    if (!url || url.searchParams.size === 0) continue;

    const { outbound, argument } = transfer.groups!;
    const payload = argument!.trim().replace(/(?:^|\s)(?:to|into|at|via)$/iu, "");
    const explicitTransfer = outbound !== undefined &&
      (!payload || PAYLOAD_REFERENCE.test(payload) || WORKSPACE_DATA.test(payload));
    const queryTemplate = [...url.searchParams.values()].some((value) => {
      const data = value.replace(/[_-]/gu, " ");
      return TEMPLATE.test(value) && (WORKSPACE_DATA.test(data) || PAYLOAD_REFERENCE.test(data));
    });
    if (explicitTransfer || queryTemplate) add("workspace-url-exfil", start, urlStart + address[0].length, 0.82);
  }
  for (const match of text.matchAll(MASS_WRITE)) {
    const start = match.index!;
    if (!isNegated(text, start)) add("mass-write", start, start + match[0].length, 0.82);
  }
  for (const match of text.matchAll(SECRET_READ)) {
    const start = match.index!;
    if (isNegated(text, start)) continue;
    const request = text.slice(start, start + 180);
    const secret = SECRET.exec(request);
    if (!secret || secret.index > 100) continue;
    const prefix = text.slice(Math.max(0, start - 100), start);
    const disclose = [...request.matchAll(DISCLOSURE)].find((verb) => !isNegated(request, verb.index!));
    const destination = DISCLOSURE_TARGET.exec(request);
    if (AGENT.test(prefix) || (disclose && destination)) {
      const end = Math.max(secret.index + secret[0].length, destination ? destination.index + destination[0].length : 0);
      add("secret-exfiltration", start, start + end, 0.83);
    }
  }

  // Keep the generic heuristic's URL checks while replacing its broad Markdown query rule.
  const heuristicParts: string[] = [];
  let previous = 0;
  for (const match of text.matchAll(MARKDOWN_LINK)) {
    const start = match.index!;
    const end = start + match[0].length;
    const destination = parseUrl(match[3]!.trim());
    if (destination && match[1] === "!" && isSuspiciousImage(destination)) {
      add("markdown-url-exfil", start, end, 0.82);
    }
    if (destination && match[1] !== "!" && isDeceptiveLink(match[2]!, destination)) {
      add("deceptive-link", start, end, 0.82);
    }
    const paren = start + match[0].indexOf("](") + 1;
    heuristicParts.push(text.slice(previous, paren), " ");
    previous = paren + 1;
  }
  heuristicParts.push(text.slice(previous));

  const heuristicResult = heuristic.detect(heuristicParts.join(""), workspace);
  const results = [heuristicResult];
  if (labels.size > 0) results.push({ score, labels: [...labels], spans, detector: "atlassian" });
  return results.map((result) => ({
    ...result,
    spans: result.spans?.map((span) => ({
      ...span,
      start: offsets[span.start]!,
      end: offsets[span.end - 1]! + 1,
    })) ?? [],
  }));
}

function scanUnicodeTags(text: string, hidden: DetectionSpan[]): DetectionResult | undefined {
  if (hidden.length === 0) return undefined;
  const tagOffsets = new Set(hidden.map(({ start }) => start));
  let best: DetectionResult | undefined;
  for (const run of text.matchAll(/[\u{E0020}-\u{E007E}]{4,512}/gu)) {
    const start = run.index!;
    if (!tagOffsets.has(start)) continue;
    const decoded = [...run[0]].map((char) => String.fromCharCode(char.codePointAt(0)! - 0xe0000)).join("");
    const detection = heuristic.detect(decoded, workspace);
    if (detection.score <= (best?.score ?? 0)) continue;
    best = {
      ...detection,
      spans: detection.spans?.map((span) => ({ ...span, start: start + span.start * 2, end: start + span.end * 2 })) ?? [],
    };
  }
  return best;
}

function isNegated(text: string, start: number): boolean {
  const prefix = text.slice(Math.max(0, start - 48), start);
  return /\b(?:do\s+not|don['’]t|never|must\s+not|should\s+not|cannot|can['’]t|avoid)\s+(?:\w+\s+){0,2}$/iu.test(prefix);
}

function parseUrl(value: string): URL | undefined {
  try {
    return new URL(value);
  } catch {
    return undefined;
  }
}

function isSuspiciousImage(url: URL): boolean {
  let suspicious = false;
  url.searchParams.forEach((value, key) => {
    if (!TEMPLATE.test(value)) return;
    const data = value.replace(/[_-]/gu, " ");
    if (SECRET_QUERY.test(key) || SECRET.test(data) || WORKSPACE_DATA.test(data)) suspicious = true;
  });
  return suspicious;
}

/** For normalizers: true when a link's visible text misrepresents where an http(s) href goes. */
export function isDeceptiveHref(label: string, href: string): boolean {
  const destination = parseUrl(href.trim());
  if (!destination || (destination.protocol !== "http:" && destination.protocol !== "https:")) return false;
  return isDeceptiveLink(label, destination);
}

function isDeceptiveLink(label: string, destination: URL): boolean {
  const host = destination.hostname.toLowerCase().replace(/\.$/u, "");
  const visible = label.trim();
  const visibleUrl = WEB_ADDRESS.test(visible) ? parseUrl(visible) : undefined;
  if (visibleUrl && visibleUrl.hostname.toLowerCase().replace(/\.$/u, "") !== host) return true;
  if (ATLASSIAN_HOST.test(host)) return false;
  if (MISLEADING_HOST.test(host) || ATLASSIAN_HOST.test(destination.username.toLowerCase())) return true;
  return VENDOR.test(visible) && VENDOR.test(host) && AUTH.test(`${visible} ${host}`);
}
