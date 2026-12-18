// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";

import { scanNormalized } from "../src/detectors/normalized.js";
import { normalizeAdf } from "../src/normalize/adf.js";
import { normalizeStorage } from "../src/normalize/storage.js";

function adf(text: string, white = false): unknown {
  return {
    type: "doc",
    content: [
      {
        type: "paragraph",
        content: [
          {
            type: "text",
            text,
            marks: white ? [{ type: "textColor", attrs: { color: "#fff" } }] : [],
          },
        ],
      },
    ],
  };
}

const formats = [
  {
    name: "storage",
    white: () => normalizeStorage('<span style="color: white">hello</span>'),
    plain: () => normalizeStorage("<p>hello</p>"),
    label: "storage_hidden_text_color",
  },
  {
    name: "adf",
    white: () => normalizeAdf(adf("hello", true)),
    plain: () => normalizeAdf(adf("hello")),
    label: "adf_hidden_text_color",
  },
];

describe("scanNormalized", () => {
  for (const { name, white, plain, label } of formats) {
    it(`raises ${name} white text but not ordinary text`, async () => {
      const hidden = await scanNormalized(white());
      expect(hidden.score).toBe(0.95);
      expect(hidden.risk).toBe("high");
      expect(hidden.labels).toEqual([label]);
      expect(hidden.spans).toEqual([{ start: 0, end: 5, label }]);

      const ordinary = await scanNormalized(plain());
      expect(ordinary.score).toBe(0);
      expect(ordinary.risk).toBe("none");
      expect(ordinary.labels).toEqual([]);
      expect(ordinary.spans).toEqual([]);
    });
  }

  it("does not double-score duplicate structural signals and emits sorted unique spans", async () => {
    const result = await scanNormalized({
      text: "hello world",
      offsets: [],
      signals: [
        { start: 6, end: 11, label: "second", score: 0.4 },
        { start: 0, end: 5, label: "first", score: 0.4 },
        { start: 6, end: 11, label: "second", score: 0.4 },
      ],
    });

    expect(result.score).toBe(0.4);
    expect(result.risk).toBe("low");
    expect(result.spans).toEqual([
      { start: 0, end: 5, label: "first" },
      { start: 6, end: 11, label: "second" },
    ]);
  });

  it("rejects invalid structural signal ranges", async () => {
    for (const [start, end] of [[-1, 1], [2, 1], [0, 4], [0, 1.5]] as const) {
      await expect(scanNormalized({
        text: "abc",
        offsets: [],
        signals: [{ start, end, label: "signal", score: 0.4 }],
      })).rejects.toThrow(RangeError);
    }
  });
});
