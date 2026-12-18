// SPDX-License-Identifier: MIT
import { createHash } from "node:crypto";
import { kvs, WhereConditions } from "@forge/kvs";
import { DEFAULT_POLICY_YAML, parsePolicy, PolicyError } from "./policy.js";
import type { Policy } from "./policy.js";

export type AuditEntry = {
  ts: string;
  source: string;
  risk: string;
  verdict: string;
  policy_rule: string;
};

export type ScanRecord = AuditEntry & { hash: string; score: number };

const POLICY_KEY = "policy:active";
const AUDIT_PREFIX = "audit:";
const AUDIT_LIMIT = 20;
const MAX_DATE_MS = 8_640_000_000_000_000n;

async function readPolicyYaml(): Promise<string> {
  const yaml = await kvs.get<unknown>(POLICY_KEY);
  if (yaml === undefined) return DEFAULT_POLICY_YAML;
  if (typeof yaml !== "string") throw new PolicyError("Stored policy YAML must be a string.");
  return yaml;
}

export async function readPolicy(): Promise<Policy> {
  return parsePolicy(await readPolicyYaml());
}

export async function savePolicy(yaml: string): Promise<void> {
  parsePolicy(yaml);
  await kvs.set(POLICY_KEY, yaml);
}

export async function getAdmin(): Promise<{ yaml: string; audit: AuditEntry[] }> {
  // Keep the original YAML available to the editor so admins can repair it.
  // With no custom entity declared, a single KVS prefix query returns the newest audit entries.
  const [yaml, { results }] = await Promise.all([
    readPolicyYaml(),
    kvs.query().where("key", WhereConditions.beginsWith(AUDIT_PREFIX)).limit(AUDIT_LIMIT).getMany<AuditEntry>(),
  ]);
  return { yaml, audit: results.map(({ value }) => value) };
}

export async function readScan(product: "jira" | "conf", id: string): Promise<ScanRecord | undefined> {
  return kvs.get<ScanRecord>(`scan:${product}:${id}`);
}

export async function saveScan(product: "jira" | "conf", id: string, record: ScanRecord): Promise<void> {
  const { ts, source, risk, verdict, policy_rule, hash, score } = record;
  const timestamp = Date.parse(ts);
  if (!Number.isFinite(timestamp)) throw new Error("Scan timestamp must be a valid date.");

  const audit: AuditEntry = { ts, source, risk, verdict, policy_rule };
  const scan: ScanRecord = { ...audit, hash, score };
  const scanKey = `scan:${product}:${id}`;
  // Forge queries keys in ascending order. Reverse the timestamp and use a stable suffix for retries.
  const reverseTime = (MAX_DATE_MS - BigInt(timestamp)).toString().padStart(17, "0");
  const suffix = createHash("sha256").update(JSON.stringify([scanKey, scan])).digest("hex");
  const auditKey = `${AUDIT_PREFIX}${reverseTime}:${suffix}`;

  await kvs.transact().set(scanKey, scan).set(auditKey, audit).execute();
}
