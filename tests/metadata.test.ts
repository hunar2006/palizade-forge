// SPDX-License-Identifier: MIT
// Copyright 2026 Hunar Pasricha

import { describe, expect, it } from "vitest";

import { escapeNonPrinting } from "../src/detectors/palizade/metadata.js";

const controlInput = ["\t", "\n", "\r", "\\", "\u200B"].join("");
const controlOutput = [
  String.raw`\t`,
  String.raw`\n`,
  String.raw`\r`,
  String.raw`\\`,
  String.raw`\u{200B}`,
].join("");

describe("escapeNonPrinting", () => {
  it("renders whitespace controls, backslashes, and hidden controls as visible escaped text", () => {
    const escaped = escapeNonPrinting(controlInput);

    expect(escaped).toBe(controlOutput);
    expect(escaped).not.toMatch(/[\u0000-\u001F\u007F\u200B]/u);
  });

  it("leaves ordinary printable text unchanged", () => {
    const printable = "Ordinary printable text 1234567890 !@#$%^&*()_+-=[]{};:'\",.<>/?";

    expect(escapeNonPrinting(printable)).toBe(printable);
  });
});
