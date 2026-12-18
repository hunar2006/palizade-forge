// SPDX-License-Identifier: MIT

/**
 * A half-open UTF-16 code-unit range `[start, end)` in a source representation.
 *
 * For Atlassian Document Format (ADF), `path` is an RFC 6901 JSON Pointer into
 * the source ADF document. For Confluence storage-format XHTML, `path` is the
 * literal string `"storage"`. The `start` and `end` offsets address the string
 * value or storage representation identified by that path before normalization.
 */
export interface SourceRange {
  path: string;
  start: number;
  end: number;
}

/**
 * A structural observation in normalized output text.
 *
 * The `start` and `end` offsets are normalized offsets: they form a half-open
 * UTF-16 code-unit range `[start, end)` within `Normalized.text`, never within
 * the original source representation.
 */
export interface StructuralSignal {
  start: number;
  end: number;
  label: string;
  score: number;
}

/**
 * Normalized text together with its source mapping and structural observations.
 *
 * `offsets` contains exactly one entry per UTF-16 code unit of `text`. The
 * entry at output index `i` maps that output unit to the half-open source range
 * that produced it. A `null` entry marks a synthetic output unit introduced by
 * normalization, such as inserted whitespace or another structural character,
 * with no direct source counterpart.
 */
export interface Normalized {
  text: string;
  offsets: Array<SourceRange | null>;
  signals: StructuralSignal[];
}
