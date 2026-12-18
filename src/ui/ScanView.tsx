// SPDX-License-Identifier: MIT
import React, { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@forge/bridge";
import {
  Button,
  Inline,
  Lozenge,
  SectionMessage,
  Spinner,
  Stack,
  Text,
} from "@forge/react";

import type { ToolResult } from "../tools";

const VERDICT_APPEARANCE = {
  allow: "success",
  sanitize: "warning",
  block: "danger",
} as const;

const RISK_APPEARANCE = {
  none: "success",
  low: "information",
  medium: "warning",
  high: "danger",
} as const;

export function ScanView({ kind }: { kind: "issue" | "page" }) {
  const [result, setResult] = useState<ToolResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isScanning, setIsScanning] = useState(true);
  const scanIdRef = useRef(0);
  const targetName = kind === "issue" ? "issue" : "page";

  const scan = useCallback(async () => {
    const scanId = ++scanIdRef.current;
    setIsScanning(true);
    setError(null);
    setResult(null);

    try {
      const response = await invoke<ToolResult>("scanCurrent", { kind });
      if (!isToolResult(response)) {
        throw new Error("Invalid scan result");
      }
      if (scanIdRef.current === scanId) {
        setResult(response);
      }
    } catch {
      if (scanIdRef.current === scanId) {
        setError(`Unable to scan the current ${targetName}.`);
      }
    } finally {
      if (scanIdRef.current === scanId) {
        setIsScanning(false);
      }
    }
  }, [kind, targetName]);

  useEffect(() => {
    void scan();
  }, [scan]);

  return (
    <Stack space="space.200">
      <Inline spread="space-between" alignBlock="center">
        <Inline space="space.100" alignBlock="center" shouldWrap>
          {result ? (
            <Lozenge appearance={VERDICT_APPEARANCE[result.verdict]}>
              {result.verdict.toUpperCase()}
            </Lozenge>
          ) : null}
          {result && !result.error ? (
            <Lozenge appearance={RISK_APPEARANCE[result.risk]}>
              {`${result.risk.toUpperCase()} RISK`}
            </Lozenge>
          ) : null}
        </Inline>
        <Button
          appearance="default"
          isDisabled={isScanning}
          onClick={() => {
            void scan();
          }}
        >
          Rescan
        </Button>
      </Inline>

      {isScanning ? (
        <Inline space="space.100" alignBlock="center">
          <Spinner size="small" label={`Scanning current ${targetName}`} />
          <Text>{`Scanning current ${targetName}...`}</Text>
        </Inline>
      ) : null}

      {error ? (
        <SectionMessage appearance="error" title="Scan failed">
          <Text>{error}</Text>
        </SectionMessage>
      ) : null}

      {result ? (
        <Stack space="space.100">
          {result.error ? (
            <SectionMessage appearance="error" title="Scan error">
              <Text>{result.error}</Text>
            </SectionMessage>
          ) : null}

          <Text>{`Policy rule: ${result.policy_rule}`}</Text>

          {result.findings.length === 0 ? (
            result.error ? null : <Text>No findings detected.</Text>
          ) : (
            <Stack space="space.100">
              <Text weight="bold">Findings</Text>
              {result.findings.map((finding, index) => (
                <Stack
                  key={`${finding.field}:${finding.start}:${finding.end}:${index}`}
                  space="space.050"
                >
                  <Text weight="bold">{finding.reason}</Text>
                  {finding.excerpt ? <Text>{`\u201C${finding.excerpt}\u201D`}</Text> : null}
                  <Text>{`${describeField(finding.field)} \u00B7 ${finding.label}`}</Text>
                </Stack>
              ))}
            </Stack>
          )}
        </Stack>
      ) : null}
    </Stack>
  );
}

function describeField(field: string): string {
  if (field === "summary") return "Summary";
  if (field === "description") return "Description";
  if (field === "title") return "Title";
  if (field === "body") return "Page body";
  if (field.startsWith("comment:")) return "Comment";
  return field;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isToolFinding(value: unknown): boolean {
  if (!isRecord(value)) return false;
  return (
    typeof value.label === "string" &&
    typeof value.field === "string" &&
    typeof value.start === "number" &&
    Number.isFinite(value.start) &&
    typeof value.end === "number" &&
    Number.isFinite(value.end) &&
    typeof value.reason === "string" &&
    (value.excerpt === undefined || typeof value.excerpt === "string")
  );
}

function isToolResult(value: unknown): value is ToolResult {
  if (!isRecord(value)) return false;

  const validVerdict =
    value.verdict === "allow" || value.verdict === "sanitize" || value.verdict === "block";
  const validRisk =
    value.risk === "none" || value.risk === "low" || value.risk === "medium" || value.risk === "high";

  return (
    validVerdict &&
    validRisk &&
    typeof value.score === "number" &&
    Number.isFinite(value.score) &&
    Array.isArray(value.findings) &&
    value.findings.every(isToolFinding) &&
    typeof value.policy_rule === "string" &&
    (value.error === undefined || typeof value.error === "string")
  );
}
