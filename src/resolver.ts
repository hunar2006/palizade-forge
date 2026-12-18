// SPDX-License-Identifier: MIT
import Resolver from "@forge/resolver";
import api, { route } from "@forge/api";
import { createTools } from "./tools";
import type { ToolResult } from "./tools";
import { readIssueAsUser } from "./jira";
import { readPageAsUser } from "./confluence";
import { getAdmin, readPolicy, savePolicy } from "./store";
import { parsePolicy } from "./policy";

const MAX_POLICY_BYTES = 64 * 1024;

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

export const resolver = r.getDefinitions();
