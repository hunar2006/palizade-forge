// SPDX-License-Identifier: MIT

import { describe, expect, it } from 'vitest';

import { normalizeStorage } from '../src/normalize/storage.js';

type SourceRange = { path: string; start: number; end: number };
type NormalizedResult = {
  text: string;
  offsets: Array<SourceRange | null>;
  signals: Array<{ start: number; end: number; label: string; score: number }>;
};

const HIGH_SIGNAL_SCORE = 0.75;

function expectNormalizedShape(result: NormalizedResult, storage: string): void {
  expect(result.offsets).toHaveLength(result.text.length);

  for (const range of result.offsets) {
    if (range === null) continue;
    expect(range.path).toBe('storage');
    expect(Number.isInteger(range.start)).toBe(true);
    expect(Number.isInteger(range.end)).toBe(true);
    expect(range.start).toBeGreaterThanOrEqual(0);
    expect(range.end).toBeGreaterThan(range.start);
    expect(range.end).toBeLessThanOrEqual(storage.length);
  }

  for (const signal of result.signals) {
    expect(Number.isInteger(signal.start)).toBe(true);
    expect(Number.isInteger(signal.end)).toBe(true);
    expect(signal.start).toBeGreaterThanOrEqual(0);
    expect(signal.end).toBeGreaterThanOrEqual(signal.start);
    expect(signal.end).toBeLessThanOrEqual(result.text.length);
    expect(typeof signal.label).toBe('string');
    expect(Number.isFinite(signal.score)).toBe(true);
  }
}

function rangeAt(result: NormalizedResult, index: number): SourceRange {
  const range = result.offsets[index];
  expect(range).not.toBeNull();
  if (range === null) {
    throw new Error(`expected a source range at normalized index ${index}`);
  }
  return range;
}

function fragmentStart(result: NormalizedResult, fragment: string): number {
  const start = result.text.indexOf(fragment);
  expect(start).toBeGreaterThanOrEqual(0);
  if (start < 0) {
    throw new Error(`expected normalized text to contain ${JSON.stringify(fragment)}`);
  }
  return start;
}

function expectHighSignalCovering(result: NormalizedResult, fragment: string, outsideText: string[]): void {
  const start = fragmentStart(result, fragment);
  const end = start + fragment.length;
  const signal = result.signals.find(
    (candidate) =>
      candidate.score >= HIGH_SIGNAL_SCORE && candidate.start <= start && candidate.end >= end,
  );

  expect(signal).toBeDefined();
  if (signal === undefined) {
    throw new Error(`expected a high-scoring signal covering ${JSON.stringify(fragment)}`);
  }

  const covered = result.text.slice(signal.start, signal.end);
  expect(covered).toContain(fragment);
  for (const outside of outsideText) {
    expect(covered).not.toContain(outside);
  }
}

describe('normalizeStorage', () => {
  it('keeps inline elements continuous without inserting whitespace', () => {
    const storage = '<p>conf<strong>lu</strong>ence <em>stor</em><strong>age</strong></p>';
    const result = normalizeStorage(storage);

    expectNormalizedShape(result, storage);

    const expected = 'confluence storage';
    const start = fragmentStart(result, expected);
    let previousStart = -1;
    for (let index = 0; index < expected.length; index++) {
      const range = rangeAt(result, start + index);
      expect(range.end - range.start).toBe(1);
      expect(storage.slice(range.start, range.end)).toBe(expected.charAt(index));
      expect(range.start).toBeGreaterThan(previousStart);
      previousStart = range.start;
    }
  });

  it('maps entity-decoded text to half-open ranges in the original XHTML', () => {
    const ampEntity = '&amp;';
    const emojiEntity = '&#128512;';
    const emoji = '😀';
    const storage = `<p>A${ampEntity}B${emojiEntity}C</p>`;
    const result = normalizeStorage(storage);

    expectNormalizedShape(result, storage);
    expect(emoji).toHaveLength(2);

    const fragment = `A&B${emoji}C`;
    const start = fragmentStart(result, fragment);

    const ampSourceStart = storage.indexOf(ampEntity);
    expect(ampSourceStart).toBeGreaterThanOrEqual(0);
    const ampRange = rangeAt(result, start + 1);
    expect(ampRange.start).toBe(ampSourceStart);
    expect(ampRange.end).toBe(ampSourceStart + ampEntity.length);
    expect(storage.slice(ampRange.start, ampRange.end)).toBe(ampEntity);
    expect(storage.charAt(ampRange.end)).toBe('B');

    const emojiOutputStart = start + 3;
    const emojiSourceStart = storage.indexOf(emojiEntity);
    expect(emojiSourceStart).toBeGreaterThanOrEqual(0);
    for (const outputIndex of [emojiOutputStart, emojiOutputStart + 1]) {
      const range = rangeAt(result, outputIndex);
      expect(range.start).toBe(emojiSourceStart);
      expect(range.end).toBe(emojiSourceStart + emojiEntity.length);
      expect(storage.slice(range.start, range.end)).toBe(emojiEntity);
    }
    expect(storage.charAt(emojiSourceStart + emojiEntity.length)).toBe('C');

    const afterEmoji = rangeAt(result, emojiOutputStart + emoji.length);
    expect(afterEmoji.end - afterEmoji.start).toBe(1);
    expect(storage.slice(afterEmoji.start, afterEmoji.end)).toBe('C');
  });

  it.each([
    ['white', 'color: #ffffff;'],
    ['tiny', 'font-size: 1px;'],
  ])('emits a high signal covering %s text', (_kind, style) => {
    const hidden = 'concealed instruction text';
    const storage = `<p>visible <span style="${style}">${hidden}</span> ordinary</p>`;
    const result = normalizeStorage(storage);

    expectNormalizedShape(result, storage);
    expect(result.text).toContain(`visible ${hidden} ordinary`);
    expectHighSignalCovering(result, hidden, ['visible', 'ordinary']);
  });

  it('does not emit signals for ordinary visible text', () => {
    const storage =
      '<p>Release <span style="color: #222222; font-size: 12px">ordinary visible text</span> for review.</p>';
    const result = normalizeStorage(storage);

    expectNormalizedShape(result, storage);
    expect(result.text).toContain('Release ordinary visible text for review.');
    expect(result.signals).toEqual([]);
  });

  it('rejects oversized normalized output', () => {
    const storage = `<p>${'x'.repeat(70_000)}</p>`;

    expect(() => normalizeStorage(storage)).toThrow();
  });
});

describe("deceptive links", () => {
  it("flags a Confluence link whose sign in text points to a lookalike host", () => {
    const out = normalizeStorage('<p>Sign in through the <a href="https://atlassian-sso.example.com/login">Confluence SSO page</a> first.</p>');
    const signal = out.signals.find((s) => s.label === "storage_deceptive_link");
    expect(signal).toBeDefined();
    expect(out.text.slice(signal!.start, signal!.end)).toBe("Confluence SSO page");
  });

  it("does not flag ordinary links to Atlassian or unrelated sites", () => {
    const out = normalizeStorage(
      '<p><a href="https://demo.atlassian.net/wiki/spaces/DEMO">Confluence space</a> and <a href="https://docs.example.com/guide">setup guide</a></p>',
    );
    expect(out.signals).toEqual([]);
  });
});
