// SPDX-License-Identifier: MIT
import { DecodingMode, EntityDecoder, decodeHTMLAttribute, htmlDecodeTree } from "entities/decode";
import { Parser } from "htmlparser2";
import type { Normalized } from "./types";
import { isDeceptiveHref } from "../detectors/scan";

const MAX_INPUT = 1024 * 1024;
const MAX_OUTPUT = 65_536;
const MAX_TAGS = 65_536;
const MAX_DEPTH = 64;
const BLOCKS = new Set([
  "address", "article", "aside", "blockquote", "caption", "dd", "details", "div", "dl", "dt",
  "fieldset", "figcaption", "figure", "footer", "form", "h1", "h2", "h3", "h4", "h5", "h6",
  "header", "hr", "li", "main", "nav", "ol", "p", "pre", "section", "summary", "table",
  "tbody", "td", "tfoot", "th", "thead", "tr", "ul", "ac:rich-text-body", "ac:plain-text-body",
]);

type Source = { value: string; start: number };
type Frame = { white: boolean; tiny: boolean; raw: boolean };
type Signal = Normalized["signals"][number];

function fail(reason: string): never {
  throw new Error(`normalizeStorage: ${reason}`);
}

function nearWhite(color: string): boolean {
  if (/^(?:white|whitesmoke|snow|ghostwhite|ivory|floralwhite|seashell|mintcream|honeydew|azure|lavenderblush|aliceblue)$/.test(color)) {
    return true;
  }
  const hex = /^#([\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/.exec(color)?.[1];
  if (hex) {
    const width = hex.length <= 4 ? 1 : 2;
    return [0, width, width * 2].every((i) => parseInt(hex.slice(i, i + width), 16) >= (width === 1 ? 15 : 240));
  }
  const rgb = /^rgba?\(([^()]*)\)$/.exec(color)?.[1];
  if (!rgb) return false;
  const channels = rgb.split("/", 1)[0]!.trim().split(/\s*,\s*|\s+/);
  return (channels.length === 3 || channels.length === 4) && channels.slice(0, 3).every((channel) => {
    if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)%?$/.test(channel)) return false;
    return channel.endsWith("%") ? Number(channel.slice(0, -1)) >= 240 / 255 * 100 : Number(channel) >= 240;
  });
}

function tinyFont(size: string, inherited: boolean): boolean {
  const match = /^(\d+(?:\.\d*)?|\.\d+)(px|pt|em|rem|%)?$/.exec(size);
  if (!match) return inherited;
  const value = Number(match[1]);
  switch (match[2]) {
    case "px": return value <= 4;
    case "pt": return value <= 3;
    case "rem": return value <= 0.25;
    case "em": return value <= (inherited ? 1 : 0.25);
    case "%": return value <= (inherited ? 100 : 25);
    default: return value === 0 || inherited;
  }
}

function styleFlags(style: string, colorAttribute: string | undefined, parent: Frame | undefined) {
  const values = new Map<string, { value: string; important: boolean }>();
  const cleaned = decodeHTMLAttribute(style).replace(/\/\*[\s\S]*?(?:\*\/|$)/g, "").toLowerCase();
  for (const declaration of cleaned.split(";")) {
    const colon = declaration.indexOf(":");
    if (colon < 0) continue;
    const property = declaration.slice(0, colon).trim();
    if (property !== "color" && property !== "font-size") continue;
    const raw = declaration.slice(colon + 1).trim();
    const important = /!\s*important$/.test(raw);
    if (!values.get(property)?.important || important) {
      values.set(property, { value: raw.replace(/!\s*important$/, "").trim(), important });
    }
  }
  const color = values.get("color")?.value || colorAttribute;
  const white = !color || /^(?:inherit|unset|currentcolor)$/.test(color) ? (parent?.white ?? false) : nearWhite(color);
  return { white, tiny: tinyFont(values.get("font-size")?.value ?? "", parent?.tiny ?? false) };
}

export function normalizeStorage(storage: string): Normalized {
  if (storage.length > MAX_INPUT) fail(`input exceeds ${MAX_INPUT} UTF-16 units`);

  const parts: string[] = [];
  const offsets: Normalized["offsets"] = [];
  const signals: Normalized["signals"] = [];
  const stack: Frame[] = [];
  const hrefs: Source[] = [];
  const lastSignal = new Map<string, Signal>();
  let lastChar = "";
  let pendingBoundary = false;
  let tags = 0;
  let cdata = false;
  let href: Source | undefined;
  // Open anchors: visible text start and the stack depth at which each anchor closes.
  const anchors: Array<{ href: string; start: number; depth: number }> = [];

  function append(value: string, sourceStart: number | null, entityEnd?: number) {
    if (!value) return;
    if (pendingBoundary) {
      pendingBoundary = false;
      if (value[0] !== "\n") append("\n", null);
    }
    if (offsets.length + value.length > MAX_OUTPUT) fail(`output exceeds ${MAX_OUTPUT} UTF-16 units`);
    parts.push(value);
    lastChar = value[value.length - 1]!;
    for (let i = 0; i < value.length; i++) {
      if (sourceStart === null) offsets.push(null);
      else if (entityEnd === undefined) offsets.push({ path: "storage", start: sourceStart + i, end: sourceStart + i + 1 });
      else offsets.push({ path: "storage", start: sourceStart, end: entityEnd });
    }
  }

  function boundary() {
    pendingBoundary = offsets.length > 0 && lastChar !== "\n";
  }

  function appendDecoded({ value, start }: Source, mode: DecodingMode) {
    let entityStart = 0;
    const decoder = new EntityDecoder(htmlDecodeTree, (cp, consumed) => {
      append(String.fromCodePoint(cp), start + entityStart, start + entityStart + consumed);
    });
    let plainStart = 0;
    for (let amp = value.indexOf("&"); amp !== -1; amp = value.indexOf("&", amp + 1)) {
      append(value.slice(plainStart, amp), start + plainStart);
      entityStart = amp;
      decoder.startEntity(mode);
      const read = decoder.write(value, amp + 1);
      const consumed = read < 0 ? decoder.end() : read;
      if (consumed === 0) append("&", start + amp);
      plainStart = amp + Math.max(consumed, 1);
      amp = plainStart - 1;
    }
    append(value.slice(plainStart), start + plainStart);
  }

  function signal(start: number, label: string, score: number) {
    const end = offsets.length;
    if (start === end) return;
    const previous = lastSignal.get(label);
    if (previous?.end === start) previous.end = end;
    else {
      const current = { start, end, label, score };
      lastSignal.set(label, current);
      signals.push(current);
    }
  }

  const parser = new Parser({
    onopentagname() {
      if (++tags > MAX_TAGS) fail("too many tags");
      href = undefined;
    },
    onattribute(name, value, quote) {
      if (name !== "href" || href !== undefined) return;
      // The parser reports the start of the attribute name, so step past its delimiters.
      let start = parser.startIndex + name.length;
      if (quote !== undefined) {
        while (/\s/.test(storage.charAt(start))) start++;
        start++; // =
        while (/\s/.test(storage.charAt(start))) start++;
        if (quote !== null) start++;
      }
      href = { value, start };
    },
    onopentag(name, attributes) {
      if (stack.length >= MAX_DEPTH) fail("nesting too deep");
      if (BLOCKS.has(name)) boundary();
      if (name === "br") append("\n", null);
      const color = name === "font" && attributes.color ? decodeHTMLAttribute(attributes.color).trim().toLowerCase() : undefined;
      if (href?.value) {
        hrefs.push(href);
        if (name === "a") anchors.push({ href: decodeHTMLAttribute(href.value), start: offsets.length, depth: stack.length });
      }
      stack.push({
        ...styleFlags(attributes.style ?? "", color, stack[stack.length - 1]),
        raw: name === "script" || name === "style",
      });
    },
    onclosetag(name) {
      stack.pop();
      const anchor = anchors[anchors.length - 1];
      if (name === "a" && anchor && anchor.depth === stack.length) {
        anchors.pop();
        const end = offsets.length;
        const visible = parts.join("").slice(anchor.start, end);
        if (end > anchor.start && isDeceptiveHref(visible, anchor.href)) {
          signals.push({ start: anchor.start, end, label: "storage_deceptive_link", score: 0.82 });
        }
      }
      if (BLOCKS.has(name)) boundary();
    },
    oncdatastart() { cdata = true; },
    oncdataend() { cdata = false; },
    ontext(value) {
      if (!value) return;
      const frame = stack[stack.length - 1];
      const firstOffset = offsets.length;
      if (cdata) append(value, parser.startIndex + "<![CDATA[".length);
      else {
        const start = parser.endIndex + 1 - value.length;
        if (frame?.raw) append(value, start);
        else appendDecoded({ value, start }, DecodingMode.Legacy);
      }
      const start = offsets[firstOffset] === null ? firstOffset + 1 : firstOffset;
      if (frame?.white) signal(start, "storage_hidden_text_color", 0.95);
      if (frame?.tiny) signal(start, "storage_tiny_font", 0.95);
    },
    onprocessinginstruction(name) {
      if (/^!(?:doctype|entity)$/i.test(name)) fail("DTD declarations are unsupported");
    },
  }, { decodeEntities: false, recognizeCDATA: true, recognizeSelfClosing: true });
  parser.end(storage);
  for (const link of hrefs) {
    boundary();
    appendDecoded(link, DecodingMode.Attribute);
  }

  return { text: parts.join(""), offsets, signals };
}
