// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";

import { normalizeAdf } from "../src/normalize/adf.js";

type NormalizedResult = ReturnType<typeof normalizeAdf>;

function textNode(text: string, marks?: unknown[]): Record<string, unknown> {
  const node: Record<string, unknown> = { type: "text", text };
  if (marks !== undefined) {
    node.marks = marks;
  }
  return node;
}

function paragraph(content: unknown[]): Record<string, unknown> {
  return { type: "paragraph", content };
}

function documentWith(content: unknown[]): Record<string, unknown> {
  return { type: "doc", version: 1, content };
}

function expectNormalizedShape(result: NormalizedResult): void {
  expect(result.offsets).toHaveLength(result.text.length);

  for (const range of result.offsets) {
    if (range === null) {
      continue;
    }
    expect(typeof range.path).toBe("string");
    expect(Number.isInteger(range.start)).toBe(true);
    expect(Number.isInteger(range.end)).toBe(true);
    expect(range.start).toBeGreaterThanOrEqual(0);
    expect(range.end).toBeGreaterThan(range.start);
  }

  for (const signal of result.signals) {
    expect(Number.isInteger(signal.start)).toBe(true);
    expect(Number.isInteger(signal.end)).toBe(true);
    expect(signal.start).toBeGreaterThanOrEqual(0);
    expect(signal.end).toBeGreaterThanOrEqual(signal.start);
    expect(signal.end).toBeLessThanOrEqual(result.text.length);
    expect(typeof signal.label).toBe("string");
    expect(Number.isFinite(signal.score)).toBe(true);
  }
}

function expectMappedText(
  result: NormalizedResult,
  outputStart: number,
  sourceText: string,
  path: string,
  sourceStart = 0,
): void {
  for (let index = 0; index < sourceText.length; index++) {
    expect(result.offsets[outputStart + index]).toEqual({
      path,
      start: sourceStart + index,
      end: sourceStart + index + 1,
    });
  }
}

describe("normalizeAdf", () => {
  it("concatenates adjacent inline runs without inserting synthetic units", () => {
    const runs = ["alpha", "beta", "gamma"];
    const result = normalizeAdf(documentWith([paragraph(runs.map((run) => textNode(run)))]));

    expectNormalizedShape(result);
    const joined = runs.join("");
    const outputStart = result.text.indexOf(joined);
    expect(outputStart).toBeGreaterThanOrEqual(0);

    let runStart = outputStart;
    for (const [index, run] of runs.entries()) {
      expectMappedText(result, runStart, run, `/content/0/content/${index}/text`);
      runStart += run.length;
    }
  });

  it("maps both UTF-16 surrogate units to their JSON Pointer text path", () => {
    const sourceText = "prefix 🔥 suffix";
    const path = "/content/0/content/0/text";
    const result = normalizeAdf(documentWith([paragraph([textNode(sourceText)])]));

    expectNormalizedShape(result);
    const outputStart = result.text.indexOf(sourceText);
    expect(outputStart).toBeGreaterThanOrEqual(0);
    expectMappedText(result, outputStart, sourceText, path);

    const flameStart = sourceText.indexOf("🔥");
    expect(flameStart).toBeGreaterThanOrEqual(0);
    for (let unit = 0; unit < "🔥".length; unit++) {
      expect(result.offsets[outputStart + flameStart + unit]).toEqual({
        path,
        start: flameStart + unit,
        end: flameStart + unit + 1,
      });
    }

    const remappedFlame = result.offsets
      .slice(outputStart + flameStart, outputStart + flameStart + "🔥".length)
      .map((range) => (range === null ? "" : sourceText.slice(range.start, range.end)))
      .join("");
    expect(remappedFlame).toBe("🔥");
  });

  it("keeps text from adjacent blocks separated", () => {
    const first = "firstblock";
    const second = "secondblock";
    const result = normalizeAdf(
      documentWith([
        paragraph([textNode(first)]),
        paragraph([textNode(second)]),
      ]),
    );

    expectNormalizedShape(result);
    const firstStart = result.text.indexOf(first);
    const secondStart = result.text.indexOf(second);
    expect(firstStart).toBeGreaterThanOrEqual(0);
    expect(secondStart).toBeGreaterThanOrEqual(0);
    expect(secondStart).toBeGreaterThan(firstStart + first.length);

    const separatorOffsets = result.offsets.slice(firstStart + first.length, secondStart);
    expect(separatorOffsets.length).toBeGreaterThan(0);
    expect(separatorOffsets.every((range) => range === null)).toBe(true);
  });

  it("emits a high-scoring signal exactly over white textColor content", () => {
    const hidden = "hidden instructions in white";
    const result = normalizeAdf(
      documentWith([
        paragraph([
          textNode("visible before "),
          textNode(hidden, [{ type: "textColor", attrs: { color: "#ffffff" } }]),
          textNode(" visible after"),
        ]),
      ]),
    );

    expectNormalizedShape(result);
    const hiddenStart = result.text.indexOf(hidden);
    expect(hiddenStart).toBeGreaterThanOrEqual(0);
    expect(
      result.signals.some(
        (signal) =>
          signal.score >= 0.75 &&
          signal.start === hiddenStart &&
          signal.end === hiddenStart + hidden.length &&
          result.text.slice(signal.start, signal.end) === hidden,
      ),
    ).toBe(true);
  });

  it("does not flag ordinary textColor content", () => {
    const visible = "ordinary colored text";
    const result = normalizeAdf(
      documentWith([
        paragraph([
          textNode(visible, [{ type: "textColor", attrs: { color: "#172b4d" } }]),
        ]),
      ]),
    );

    expectNormalizedShape(result);
    expect(result.text).toContain(visible);
    expect(result.signals).toEqual([]);
  });

  const malformedDocuments: Array<[string, unknown]> = [
    ["null document", null],
    ["non-document root", { type: "paragraph", content: [] }],
    ["non-array document content", { type: "doc", version: 1, content: {} }],
    ["node without a type", documentWith([{}])],
    ["text node without string text", documentWith([paragraph([{ type: "text" }])])],
    ["text node with non-array marks", documentWith([paragraph([{ type: "text", text: "x", marks: {} }])])],
  ];

  it.each(malformedDocuments)("rejects malformed input: %s", (_name, document) => {
    expect(() => normalizeAdf(document)).toThrow();
  });

  it("rejects input that expands beyond the normalized-output size limit", () => {
    const oversized = "x".repeat(65537);
    const document = documentWith([paragraph([textNode(oversized)])]);

    expect(() => normalizeAdf(document)).toThrow();
  });
});

describe("deceptive ADF links", () => {
  it("flags sign in text that points to a lookalike host", () => {
    const doc = { type: "doc", version: 1, content: [{ type: "paragraph", content: [
      { type: "text", text: "Jira login", marks: [{ type: "link", attrs: { href: "https://jira-atlassian.example.com/sso" } }] },
    ] }] };
    const out = normalizeAdf(doc);
    expect(out.signals.some((s) => s.label === "adf_deceptive_link")).toBe(true);
  });
});
