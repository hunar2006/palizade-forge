// SPDX-License-Identifier: MIT
import Resolver from "@forge/resolver";
import api, { route } from "@forge/api";
import { createTools, evaluateFields } from "./tools";
import type { ToolResult } from "./tools";
import { readIssueAsUser } from "./jira";
import { readPageAsUser } from "./confluence";
import { getAdmin, readPolicy, savePolicy } from "./store";
import { parsePolicy, PolicyError } from "./policy";
import type { Policy, PolicySource } from "./policy";

const MAX_POLICY_BYTES = 64 * 1024;
const MAX_PREVIEW_UNITS = 64 * 1024;
const PREVIEW_SOURCES = new Set<PolicySource>(["jira_issue", "confluence_page"]);

// The panel and byline show the reader excerpts of text they can already open, revealing hidden parts.
const tools = createTools({ readIssueAsUser, readPageAsUser, readPolicy }, { excerpts: true });

type Ctx = { extension?: { issue?: { key?: unknown }; content?: { id?: unknown } } };

/** Site-level Jira ADMINISTER for the invoking user. Any error or odd shape means no. */
async function isSiteAdmin(): Promise<boolean> {
  try {
    const res = await api
      .asUser()
      .requestJira(route`/rest/api/3/mypermissions?permissions=ADMINISTER`, {
        headers: { Accept: "application/json" },
      });
    if (!res.ok) return false;
    const body = (await res.json()) as { permissions?: { ADMINISTER?: { havePermission?: unknown } } };
    return body?.permissions?.ADMINISTER?.havePermission === true;
  } catch {
    return false;
  }
}

const denied = { ok: false, error: "Not authorized." } as const;

const r = new Resolver();

// Target comes only from Forge's trusted context; the client payload is ignored.
r.define("scanCurrent", async ({ context }): Promise<ToolResult> => {
  const ext = (context as Ctx | undefined)?.extension;
  const key = ext?.issue?.key;
  const id = ext?.content?.id;
  if (typeof key === "string" && id === undefined) return tools.check_issue({ issueKey: key });
  const pageId = typeof id === "number" && Number.isSafeInteger(id) ? String(id) : id;
  if (typeof pageId === "string" && key === undefined) return tools.check_page({ pageId });
  return {
    verdict: "block",
    risk: "none",
    score: 0,
    findings: [],
    policy_rule: "invalid-input",
    error: "No issue or page in context.",
  } as ToolResult;
});

r.define("getAdmin", async () => {
  if (!(await isSiteAdmin())) return denied;
  try {
    return { ok: true, ...(await getAdmin()) };
  } catch {
    return { ok: false, error: "Could not load policy." };
  }
});

r.define("savePolicy", async ({ payload }): Promise<{ ok: boolean; error?: string }> => {
  if (!(await isSiteAdmin())) return denied;
  const yaml = (payload as { yaml?: unknown } | undefined)?.yaml;
  if (typeof yaml !== "string" || yaml.trim() === "") return { ok: false, error: "Policy YAML is required." };
  if (new TextEncoder().encode(yaml).length > MAX_POLICY_BYTES) {
    return { ok: false, error: "Policy YAML exceeds 64 KiB." };
  }
  try {
    parsePolicy(yaml);
  } catch {
    return { ok: false, error: "Policy YAML is invalid." };
  }
  try {
    await savePolicy(yaml);
    return { ok: true };
  } catch {
    return { ok: false, error: "Could not save policy." };
  }
});

type PreviewResponse = { ok: true; result: ToolResult } | { ok: false; error: string };

// Admin-only dry run of pasted text against the stored policy or an unsaved draft. It reads the
// stored policy at most: no saves, scan records, audit entries, product reads, or logging.
r.define("previewPolicy", async ({ payload }): Promise<PreviewResponse> => {
  if (!(await isSiteAdmin())) return denied;
  const input = (typeof payload === "object" && payload !== null ? payload : {}) as Record<string, unknown>;
  const { text, source, policy: which, yaml } = input;
  if (typeof text !== "string" || text.trim() === "") return { ok: false, error: "Sample text is required." };
  if (text.length > MAX_PREVIEW_UNITS) return { ok: false, error: "Sample text exceeds 64 KiB." };
  if (typeof source !== "string" || !PREVIEW_SOURCES.has(source as PolicySource)) {
    return { ok: false, error: "Choose Jira issue or Confluence page." };
  }

  let policy: Policy;
  if (which === "draft") {
    if (typeof yaml !== "string" || yaml.trim() === "") return { ok: false, error: "Draft policy YAML is required." };
    if (new TextEncoder().encode(yaml).length > MAX_POLICY_BYTES) {
      return { ok: false, error: "Draft policy YAML exceeds 64 KiB." };
    }
    try {
      policy = parsePolicy(yaml);
    } catch (error) {
      // The admin's own YAML, returned only to them, so they can fix the line it names.
      const detail = error instanceof PolicyError ? ` ${error.message}` : "";
      return { ok: false, error: `Draft policy YAML is invalid.${detail}` };
    }
  } else if (which === "active") {
    try {
      policy = await readPolicy();
    } catch {
      return { ok: false, error: "The stored policy could not be loaded." };
    }
  } else {
    return { ok: false, error: "Choose the stored policy or the editor draft." };
  }

  try {
    const field = {
      field: "sample",
      source: source as PolicySource,
      normalized: {
        text,
        offsets: Array.from({ length: text.length }, (_, start) => ({ path: "/sample", start, end: start + 1 })),
        signals: [],
      },
    };
    const result = await evaluateFields([field], async () => policy, false, {
      excerpts: true,
      blockedTermFindings: true,
    });
    return { ok: true, result };
  } catch {
    return { ok: false, error: "Could not run the preview." };
  }
});

export const resolver = r.getDefinitions();
