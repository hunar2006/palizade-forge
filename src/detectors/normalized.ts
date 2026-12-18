// SPDX-License-Identifier: MIT
import type { Normalized } from "../normalize/types.js";
import { riskForScore, scanText } from "./scan.js";

/** Scans normalized text, then raises the result to its strongest structural signal without re-fusing. */
export async function scanNormalized(input: Normalized) {
  const { text, signals } = input;
  for (const { start, end, label, score } of signals) {
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start > end || end > text.length) {
      throw new RangeError(`Invalid structural signal range [${start}, ${end}) for ${label}`);
    }
    if (typeof label !== "string" || label.length === 0) throw new TypeError("Structural signal label must be a non-empty string");
    if (!Number.isFinite(score)) throw new RangeError(`Non-finite structural signal score for ${label}`);
  }

  const result = await scanText(text);
  let score = result.score;
  const labels = new Set(result.labels);
  const spans = new Map<string, { start: number; end: number; label?: string }>();
  const keep = (span: { start: number; end: number; label?: string }) => {
    const key = `${span.label ?? ""}\u0000${span.start}\u0000${span.end}`;
    if (!spans.has(key)) spans.set(key, span);
  };
  for (const span of result.spans ?? []) keep(span);
  for (const { start, end, label, score: signalScore } of signals) {
    score = Math.max(score, signalScore);
    labels.add(label);
    keep({ start, end, label });
  }
  score = Math.min(1, Math.max(0, score));

  const sorted = Array.from(spans.values()).sort((a, b) =>
    a.start - b.start || a.end - b.end || (a.label ?? "").localeCompare(b.label ?? "", "en"));
  return { ...result, score, labels: Array.from(labels), spans: sorted, risk: riskForScore(score) };
}
