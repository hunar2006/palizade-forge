// SPDX-License-Identifier: MIT
// ADF (Atlassian Document Format) to plain text with a UTF-16 offset map back into the JSON.
// Never fetches anything: link targets are only copied into the text so detectors can see them.
import type { Normalized } from "./types";
import { isDeceptiveHref } from "../detectors/scan";

type Offset = { path: string; start: number; end: number } | null;
type Signal = { start: number; end: number; label: string; score: number };
type Node = Record<string, unknown>;

const MAX_UNITS = 65536;
const MAX_DEPTH = 64;
const MAX_NODES = 65536;
const INLINE = new Set(["text", "hardBreak", "mention", "emoji", "inlineCard", "date", "status", "placeholder"]);

function fail(why: string): never {
  throw new Error(`normalizeAdf: ${why}`);
}
const isObj = (v: unknown): v is Node => typeof v === "object" && v !== null && !Array.isArray(v);

/** #rgb / #rrggbb with every channel >= 0xF0 counts as white or near white. */
function nearWhite(color: string): boolean {
  let hex = color.trim().replace(/^#/, "");
  if (/^[0-9a-f]{3}$/i.test(hex)) hex = hex.replace(/./g, (c) => c + c);
  if (!/^[0-9a-f]{6}$/i.test(hex)) return /^white$/i.test(color.trim());
  return [0, 2, 4].every((i) => parseInt(hex.slice(i, i + 2), 16) >= 0xf0);
}

function host(s: string): string | null {
  const t = s.trim();
  if (!/^(?:[a-z][a-z0-9+.-]*:\/\/)?(?:[\w-]+\.)+[a-z]{2,}(?:[:/?#]\S*)?$/i.test(t)) return null;
  try {
    return new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? t : `https://${t}`).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
}

export function normalizeAdf(doc: unknown): Normalized {
  let text = "";
  const offsets: Offset[] = [];
  const signals: Signal[] = [];
  const linkTargets: Array<{ href: string; path: string; signals: Signal[] }> = [];
  let nodes = 0;
  // Link run currently open: adjacent text nodes with the same href share one run.
  let link: { href: string; path: string; start: number } | null = null;

  const push = (s: string, path: string | null, base = 0) => {
    if (text.length + s.length > MAX_UNITS) fail(`output exceeds ${MAX_UNITS} UTF-16 units`);
    for (let i = 0; i < s.length; i++) offsets.push(path === null ? null : { path, start: base + i, end: base + i + 1 });
    text += s;
  };
  const sep = () => {
    if (text.length > 0 && !text.endsWith("\n")) push("\n", null);
  };
  const flushLink = () => {
    if (!link) return;
    const { href, path, start } = link;
    link = null;
    const end = text.length;
    const visible = text.slice(start, end);
    const shown = host(visible);
    const target = host(href);
    const linkSignals: Signal[] = [];
    if (shown && shown !== target) linkSignals.push({ start, end, label: "adf_link_mismatch", score: 0.9 });
    if (!shown && isDeceptiveHref(visible, href)) linkSignals.push({ start, end, label: "adf_deceptive_link", score: 0.82 });
    if (/^\s*(?:javascript|data|vbscript):/i.test(href)) linkSignals.push({ start, end, label: "adf_link_script_scheme", score: 0.9 });
    signals.push(...linkSignals);
    linkTargets.push({ href, path, signals: linkSignals });
  };

  const walk = (node: unknown, path: string, depth: number): void => {
    if (depth > MAX_DEPTH) fail("nesting too deep");
    if (++nodes > MAX_NODES) fail("too many nodes");
    if (!isObj(node) || typeof node.type !== "string") fail(`malformed node at ${path || "/"}`);
    const n = node as Node;
    const type = n.type as string;
    const attrs = n.attrs === undefined ? {} : isObj(n.attrs) ? n.attrs : fail(`attrs not an object at ${path}`);
    const content = n.content === undefined ? [] : Array.isArray(n.content) ? n.content : fail(`content not an array at ${path}`);

    if (type === "text") {
      if (typeof n.text !== "string") fail(`text node without string text at ${path}`);
      const marks = n.marks === undefined ? [] : Array.isArray(n.marks) ? n.marks : fail(`marks not an array at ${path}`);
      let href: string | null = null;
      let hrefPath = "";
      let hidden = false;
      for (let k = 0; k < marks.length; k++) {
        const m: unknown = marks[k];
        if (!isObj(m) || typeof m.type !== "string") fail(`malformed mark at ${path}/marks/${k}`);
        const ma = isObj(m.attrs) ? m.attrs : {};
        if (m.type === "link") {
          if (typeof ma.href !== "string") fail(`link mark without href at ${path}/marks/${k}`);
          href = ma.href as string;
          hrefPath = `${path}/marks/${k}/attrs/href`;
        }
        if (m.type === "textColor" && typeof ma.color === "string" && nearWhite(ma.color)) hidden = true;
      }
      if (link && link.href !== href) flushLink();
      const start = text.length;
      push(n.text as string, `${path}/text`);
      if (hidden && text.length > start) signals.push({ start, end: text.length, label: "adf_hidden_text_color", score: 0.95 });
      if (href !== null && !link) link = { href, path: hrefPath, start };
      return;
    }
    flushLink();

    if (type === "hardBreak") return push("\n", null);
    if (INLINE.has(type)) {
      const key = type === "inlineCard" ? "url" : "text";
      const v = attrs[key];
      if (typeof v === "string") push(v, `${path}/attrs/${key}`);
      return;
    }

    // Block node: bounded by separators so neighbouring blocks never fuse into one word.
    sep();
    if (typeof attrs.title === "string") {
      push(attrs.title, `${path}/attrs/title`);
      sep();
    }
    if (typeof attrs.url === "string") {
      push(attrs.url, `${path}/attrs/url`);
      sep();
    }
    content.forEach((child, i) => walk(child, `${path}/content/${i}`, depth + 1));
    flushLink();
    sep();
  };

  if (!isObj(doc) || doc.type !== "doc" || !Array.isArray(doc.content)) fail("not an ADF doc");
  walk(doc, "", 0);
  // Keep the visible text contiguous and give each target its own mapped span.
  for (const { href, path, signals: linkSignals } of linkTargets) {
    sep();
    push("<", null);
    const start = text.length;
    push(href, path);
    if (href.length > 0) {
      for (const signal of linkSignals) signals.push({ ...signal, start, end: text.length });
    }
    push(">", null);
  }
  while (text.endsWith("\n") && offsets[offsets.length - 1] === null) {
    text = text.slice(0, -1);
    offsets.pop();
  }
  return { text, offsets, signals };
}
