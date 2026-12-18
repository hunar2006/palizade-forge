// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";

import { normalizeAdf } from "../src/normalize/adf.js";
import { normalizeStorage } from "../src/normalize/storage.js";
import type { Normalized } from "../src/normalize/types.js";

const href = "https://docs.example.com/";
const visible = "benign word";

function expectMappedHrefAfterVisible(result: Normalized, path: string, sourceStart: number): void {
  expect(result.text.startsWith(visible)).toBe(true);
  const hrefOutputStart = result.text.indexOf(href);
  expect(hrefOutputStart).toBeGreaterThanOrEqual(visible.length);

  for (let index = 0; index < href.length; index++) {
    expect(result.offsets[hrefOutputStart + index]).toEqual({
      path,
      start: sourceStart + index,
      end: sourceStart + index + 1,
    });
  }
}

describe("linked inline text", () => {
  it("keeps an ADF plain-text continuation uninterrupted before the mapped href", () => {
    const result = normalizeAdf({
      type: "doc",
      version: 1,
      content: [{
        type: "paragraph",
        content: [
          { type: "text", text: "ben", marks: [{ type: "link", attrs: { href } }] },
          { type: "text", text: "ign word" },
        ],
      }],
    });

    expectMappedHrefAfterVisible(result, "/content/0/content/0/marks/0/attrs/href", 0);
  });

  it("keeps a storage plain-text continuation uninterrupted before the mapped href", () => {
    const storage = `<p><a href="${href}">ben</a>ign word</p>`;
    const result = normalizeStorage(storage);

    expectMappedHrefAfterVisible(result, "storage", storage.indexOf(href));
  });
});
