// SPDX-License-Identifier: MIT
import { createTools } from "./tools.js";
import type { ToolRisk } from "./tools.js";
import { readIssueAsUser } from "./jira.js";
import { readPageAsUser } from "./confluence.js";
import { readPolicy } from "./store.js";

export { resolver } from "./resolver.js";
export { scanJira, scanConfluence } from "./triggers.js";

const tools = createTools({ readIssueAsUser, readPageAsUser, readPolicy });

export const checkIssue = (payload: unknown) => tools.check_issue(payload);
export const checkPage = (payload: unknown) => tools.check_page(payload);
export const getSafeContent = (payload: unknown) => tools.get_safe_content(payload);

const RISK_TITLE: Record<ToolRisk, string> = { none: "None", low: "Low", medium: "Medium", high: "High" };
const UNAVAILABLE = { title: "Shield: Unavailable" };

type Ctx = { extension?: { content?: { id?: unknown } } };

/** contentBylineItem dynamicProperties: fresh user-scoped check of the page in Forge's trusted context. */
export async function bylineProperties(_payload: unknown, context: unknown): Promise<{ title: string }> {
  try {
    // Page ID comes only from the platform-supplied context; the client payload is ignored.
    const id = (context as Ctx | undefined)?.extension?.content?.id;
    const pageId = typeof id === "number" && Number.isSafeInteger(id) ? String(id) : id;
    if (typeof pageId !== "string") return UNAVAILABLE;
    const result = await tools.check_page({ pageId });
    const label = result.error === undefined ? RISK_TITLE[result.risk] : undefined;
    return label ? { title: `Shield: ${label}` } : UNAVAILABLE;
  } catch {
    return UNAVAILABLE;
  }
}
