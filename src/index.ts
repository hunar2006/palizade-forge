// SPDX-License-Identifier: MIT
import { createTools } from "./tools";
import type { ToolRisk } from "./tools";
import { readIssueAsUser } from "./jira";
import { readPageAsUser } from "./confluence";
import { readPolicy } from "./store";

export { resolver } from "./resolver";
export { scanJira, scanConfluence } from "./triggers";

const tools = createTools({ readIssueAsUser, readPageAsUser, readPolicy });

export const checkIssue = (payload: unknown) => tools.check_issue(payload);
export const checkPage = (payload: unknown) => tools.check_page(payload);
export const getSafeContent = (payload: unknown) => tools.get_safe_content(payload);

const RISK_TITLE: Record<ToolRisk, string> = { none: "None", low: "Low", medium: "Medium", high: "High" };
const UNAVAILABLE = { title: "Shield: Unavailable" };

type BylinePayload = { extension?: { content?: { type?: unknown; id?: unknown } } };

/** Unlike UI resolvers, Forge supplies the byline extension in the first argument. */
export async function bylineProperties(payload: unknown): Promise<{ title: string }> {
  try {
    const content = (payload as BylinePayload | undefined)?.extension?.content;
    if (content?.type !== "page") return UNAVAILABLE;
    const id = content.id;
    const pageId = typeof id === "number" && Number.isSafeInteger(id) ? String(id) : id;
    if (typeof pageId !== "string") return UNAVAILABLE;
    const result = await tools.check_page({ pageId });
    const label = result.error === undefined ? RISK_TITLE[result.risk] : undefined;
    return label ? { title: `Shield: ${label}` } : UNAVAILABLE;
  } catch {
    return UNAVAILABLE;
  }
}
