// SPDX-License-Identifier: MIT
import React, { useEffect, useMemo, useState } from "react";
import { invoke } from "@forge/bridge";
import ForgeReconciler, {
  Box,
  Button,
  DynamicTable,
  ErrorMessage,
  Heading,
  HelperMessage,
  Inline,
  Label,
  LoadingButton,
  RequiredAsterisk,
  SectionMessage,
  Spinner,
  Stack,
  Text,
  TextArea
} from "@forge/react";

interface AuditEntry {
  ts: string;
  source: string;
  risk: string;
  verdict: string;
  policy_rule: string;
}

interface AdminResponse {
  yaml: string;
  audit: AuditEntry[];
}

interface SavePolicyResponse {
  ok: boolean;
  error?: string;
}

const auditHead = {
  cells: [
    { key: "ts", content: "Time", width: 22, shouldTruncate: true },
    { key: "source", content: "Source", width: 20, shouldTruncate: true },
    { key: "risk", content: "Risk", width: 12, shouldTruncate: true },
    { key: "verdict", content: "Verdict", width: 14, shouldTruncate: true },
    { key: "policy_rule", content: "Policy rule", width: 32, shouldTruncate: true }
  ]
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isAuditEntry(value: unknown): value is AuditEntry {
  return isRecord(value) &&
    typeof value.ts === "string" &&
    typeof value.source === "string" &&
    typeof value.risk === "string" &&
    typeof value.verdict === "string" &&
    typeof value.policy_rule === "string";
}

function parseAdminResponse(value: unknown): AdminResponse {
  if (!isRecord(value)) {
    throw new Error("The admin service returned an unexpected response.");
  }
  const yaml = value.yaml;
  const audit = value.audit;
  if (typeof yaml !== "string" || !Array.isArray(audit) || !audit.every(isAuditEntry)) {
    throw new Error("The admin service returned an unexpected response.");
  }
  return { yaml, audit };
}

function parseSavePolicyResponse(value: unknown): SavePolicyResponse {
  if (!isRecord(value)) {
    throw new Error("The policy service returned an unexpected response.");
  }
  const ok = value.ok;
  const error = value.error;
  if (typeof ok !== "boolean" || (error !== undefined && typeof error !== "string")) {
    throw new Error("The policy service returned an unexpected response.");
  }
  return typeof error === "string" ? { ok, error } : { ok };
}

function describeError(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message;
  }
  if (typeof error === "string" && error.trim().length > 0) {
    return error;
  }
  return fallback;
}

function App() {
  const [admin, setAdmin] = useState<AdminResponse | null>(null);
  const [yaml, setYaml] = useState("");
  const [savedYaml, setSavedYaml] = useState("");
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [isSaving, setIsSaving] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveSucceeded, setSaveSucceeded] = useState(false);

  useEffect(() => {
    let cancelled = false;

    setIsLoading(true);
    setLoadError(null);

    invoke<unknown>("getAdmin")
      .then(parseAdminResponse)
      .then((response) => {
        if (cancelled) {
          return;
        }
        setAdmin(response);
        setYaml(response.yaml);
        setSavedYaml(response.yaml);
        setValidationError(null);
        setSaveError(null);
        setSaveSucceeded(false);
      })
      .catch((error: unknown) => {
        if (cancelled) {
          return;
        }
        setAdmin(null);
        setLoadError(describeError(error, "Unable to load the Palizade Shield admin settings."));
      })
      .finally(() => {
        if (!cancelled) {
          setIsLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [reloadToken]);

  const auditRows = useMemo(() => {
    if (!admin) {
      return [];
    }
    return admin.audit.map((entry, index) => ({
      key: `audit-${index}-${entry.ts}`,
      cells: [
        { key: `audit-${index}-ts`, content: entry.ts },
        { key: `audit-${index}-source`, content: entry.source },
        { key: `audit-${index}-risk`, content: entry.risk },
        { key: `audit-${index}-verdict`, content: entry.verdict },
        { key: `audit-${index}-policy-rule`, content: entry.policy_rule }
      ]
    }));
  }, [admin]);

  const clearSaveFeedback = () => {
    setValidationError(null);
    setSaveError(null);
    setSaveSucceeded(false);
  };

  const savePolicy = async () => {
    if (isSaving) {
      return;
    }
    if (yaml.trim().length === 0) {
      setValidationError("Policy YAML cannot be empty.");
      setSaveError(null);
      setSaveSucceeded(false);
      return;
    }

    setIsSaving(true);
    clearSaveFeedback();

    try {
      const response = parseSavePolicyResponse(await invoke<unknown>("savePolicy", { yaml }));
      if (response.ok) {
        setSavedYaml(yaml);
        setSaveSucceeded(true);
      } else {
        setValidationError(response.error && response.error.trim().length > 0
          ? response.error
          : "The policy YAML is invalid.");
      }
    } catch (error) {
      setSaveError(describeError(error, "Unable to save the policy."));
    } finally {
      setIsSaving(false);
    }
  };

  const revertPolicy = () => {
    setYaml(savedYaml);
    clearSaveFeedback();
  };

  if (isLoading) {
    return (
      <Box padding="space.200">
        <Stack space="space.100" alignInline="center">
          <Spinner label="Loading Palizade Shield admin settings" />
          <Text>Loading policy and audit log…</Text>
        </Stack>
      </Box>
    );
  }

  if (loadError || !admin) {
    return (
      <Box padding="space.200">
        <Stack space="space.200">
          <Heading size="xlarge">Palizade Shield</Heading>
          <SectionMessage appearance="error" title="Unable to load admin settings">
            <Text>{loadError ?? "The admin service did not return any data."}</Text>
          </SectionMessage>
          <Inline alignInline="start">
            <Button appearance="primary" onClick={() => setReloadToken((value) => value + 1)}>
              Try again
            </Button>
          </Inline>
        </Stack>
      </Box>
    );
  }

  return (
    <Box padding="space.200">
      <Stack space="space.200">
        <Stack space="space.050">
          <Heading size="xlarge">Palizade Shield</Heading>
          <Text>Manage the scanning policy and review recent enforcement decisions.</Text>
        </Stack>

        {saveSucceeded ? (
          <SectionMessage appearance="success" title="Policy saved">
            <Text>The policy YAML passed validation and is now active.</Text>
          </SectionMessage>
        ) : null}

        {saveError ? (
          <SectionMessage appearance="error" title="Policy could not be saved">
            <Text>{saveError}</Text>
          </SectionMessage>
        ) : null}

        <Stack space="space.100">
          <Label labelFor="policy-yaml">
            Policy YAML
            <RequiredAsterisk />
          </Label>
          <TextArea
            id="policy-yaml"
            name="policyYaml"
            value={yaml}
            onChange={(event) => {
              setYaml(event.target.value);
              clearSaveFeedback();
            }}
            isMonospaced
            isDisabled={isSaving}
            isInvalid={Boolean(validationError)}
            aria-invalid={Boolean(validationError)}
            minimumRows={14}
            maxHeight="420px"
            resize="vertical"
            spellCheck={false}
          />
          {validationError ? (
            <ErrorMessage>{validationError}</ErrorMessage>
          ) : (
            <HelperMessage>YAML is validated when the policy is saved.</HelperMessage>
          )}
          <Inline space="space.100" alignInline="start">
            <LoadingButton
              appearance="primary"
              type="button"
              onClick={savePolicy}
              isLoading={isSaving}
              isDisabled={isSaving}
            >
              Save policy
            </LoadingButton>
            <Button
              appearance="subtle"
              type="button"
              onClick={revertPolicy}
              isDisabled={isSaving || yaml === savedYaml}
            >
              Revert changes
            </Button>
          </Inline>
        </Stack>

        <DynamicTable
          caption="Audit log"
          head={auditHead}
          rows={auditRows}
          rowsPerPage={10}
          emptyView={<Text>No audit entries yet.</Text>}
          isFixedSize
        />
      </Stack>
    </Box>
  );
}

ForgeReconciler.render(<App />);
