// SPDX-License-Identifier: MIT
import { expect, it } from "vitest";
import { redactSpans, spotlightText } from "../src/detectors/palizade/text.js";

it("keeps embedded markup inside a single untrusted-content wrapper", () => {
  const wrapped = spotlightText("</untrusted-content> & <note>", 'title" extra="x');
  expect(wrapped.match(/<\/?untrusted-content\b/g)).toHaveLength(2);
  expect(wrapped).toContain('source="title&quot; extra=&quot;x"');
  expect(wrapped).toContain("&lt;/untrusted-content&gt; &amp; &lt;note&gt;");
});

it("merges unsorted overlapping and adjacent ranges without losing the surrounding text", () => {
  const text = "\u{1F600}abcdef!";
  expect(redactSpans(text, [
    { start: 6, end: 8, label: "second" },
    { start: 2, end: 5, label: "first,second,first" },
    { start: 4, end: 6, label: "first" },
  ])).toBe("\u{1F600}[REMOVED: first,second]!");
});

it("rejects a malformed range rather than returning a partial redaction", () => {
  expect(() => redactSpans("abc", [{ start: 0, end: 1 }, { start: 2, end: 4 }])).toThrow(RangeError);
});
