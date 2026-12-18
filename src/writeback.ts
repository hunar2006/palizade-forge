// SPDX-License-Identifier: MIT
import api, { route } from "@forge/api";

const PROPERTY_KEY = "palizade_shield";
const FLAG_LABEL = "palizade_flagged";
const NUMERIC_ID = /^[1-9][0-9]{0,19}$/;
const JSON_HEADERS = { Accept: "application/json", "Content-Type": "application/json" };

type ScanResult = { risk: string; verdict: string; score: number };
type PageProperty = {
  id: string;
  key: string;
  value?: Partial<ScanResult> | null;
  version: { number: number };
};

/** Jira scope: write:jira-work. Confluence scopes: read:page:confluence and write:page:confluence. */
export async function writeBack(product: "jira" | "conf", id: string, result: ScanResult): Promise<void> {
  if (typeof id !== "string" || !NUMERIC_ID.test(id)) throw new Error("Invalid writeback ID.");
  if (product !== "jira" && product !== "conf") throw new Error("Invalid writeback product.");

  const { risk, verdict, score } = result;
  if (typeof risk !== "string" || typeof verdict !== "string" || !Number.isFinite(score)) {
    throw new Error("Invalid writeback result.");
  }
  const value = { risk, verdict, score };
  const client = api.asApp();

  if (product === "jira") {
    const labels = [risk === "none" ? { remove: FLAG_LABEL } : { add: FLAG_LABEL }];
    const response = await client.requestJira(route`/rest/api/3/issue/${id}`, {
      method: "PUT",
      headers: JSON_HEADERS,
      body: JSON.stringify({ properties: [{ key: PROPERTY_KEY, value }], update: { labels } }),
    });
    if (!response.ok) throw new Error(`Jira writeback failed (HTTP ${response.status}).`);
    return;
  }

  const properties = route`/wiki/api/v2/pages/${id}/properties`;
  const lookup = route`/wiki/api/v2/pages/${id}/properties?key=${PROPERTY_KEY}`;
  for (let attempt = 0; ; attempt++) {
    const response = await client.requestConfluence(lookup, { headers: { Accept: "application/json" } });
    if (!response.ok) throw new Error(`Confluence property lookup failed (HTTP ${response.status}).`);
    const { results } = await response.json() as { results: PageProperty[] };
    const existing = results.find((property) => property.key === PROPERTY_KEY);
    const previous = existing?.value;
    if (previous?.risk === risk && previous.verdict === verdict && previous.score === score &&
        Object.keys(previous).length === 3) return;

    let writeUrl = properties;
    const body: { key: string; value: ScanResult; version?: { number: number } } = {
      key: PROPERTY_KEY,
      value,
    };
    if (existing) {
      const version = existing.version?.number;
      if (typeof existing.id !== "string" || !NUMERIC_ID.test(existing.id) ||
          !Number.isSafeInteger(version) || version < 1 || version >= Number.MAX_SAFE_INTEGER) {
        throw new Error("Invalid Confluence property metadata.");
      }
      writeUrl = route`/wiki/api/v2/pages/${id}/properties/${existing.id}`;
      body.version = { number: version + 1 };
    }

    const write = await client.requestConfluence(writeUrl, {
      method: existing ? "PUT" : "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify(body),
    });
    if (write.ok) return;
    // Re-read once if another write may have created the key or advanced its version.
    if (attempt > 0 || (write.status !== 400 && write.status !== 409)) {
      throw new Error(`Confluence writeback failed (HTTP ${write.status}).`);
    }
  }
}
