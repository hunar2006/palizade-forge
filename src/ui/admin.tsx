// SPDX-License-Identifier: MIT
import React, { useEffect, useMemo, useState } from "react";
import { invoke } from "@forge/bridge";
import ForgeReconciler, {
  Box,
  Button,
  ButtonGroup,
  DynamicTable,
  ErrorMessage,
  Heading,
  HelperMessage,
  Inline,
  Label,
  LoadingButton,
  Lozenge,
  RadioGroup,
  RequiredAsterisk,
  SectionMessage,
  Spinner,
  Stack,
  Text,
  TextArea
} from "@forge/react";
import { POLICY_TEMPLATES } from "../templates";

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

interface PreviewFinding {
  label: string;
  reason: string;
  excerpt?: string;
}

interface PreviewResult {
  verdict: string;
  risk: string;
  score: number;
  policy_rule: string;
  findings: PreviewFinding[];
  error?: string;
}

type PreviewResponse = { ok: true; result: PreviewResult } | { ok: false; error: string };

const VERDICT_APPEARANCE: Record<string, "success" | "warning" | "danger"> = {
  allow: "success",
  sanitize: "warning",
  block: "danger"
};

const sourceOptions = [
  { name: "previewSource", value: "jira_issue", label: "Jira issue" },
  { name: "previewSource", value: "confluence_page", label: "Confluence page" }
];

const policyOptions = [
  { name: "previewPolicy", value: "active", label: "Current stored policy" },
  { name: "previewPolicy", value: "draft", label: "Unsaved editor draft" }
];

const findingsHead = {
  cells: [
    { key: "label", content: "Finding", width: 22, shouldTruncate: true },
    { key: "reason", content: "Reason", width: 38 },
    { key: "excerpt", content: "Excerpt", width: 40 }
  ]
};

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

function parsePreviewResponse(value: unknown): PreviewResponse {
  if (isRecord(value) && value.ok === false && typeof value.error === "string") {
    return { ok: false, error: value.error };
  }
  const result = isRecord(value) && value.ok === true ? value.result : undefined;
  if (
    isRecord(result) &&
    typeof result.verdict === "string" &&
    typeof result.risk === "string" &&
    typeof result.score === "number" &&
    typeof result.policy_rule === "string" &&
    Array.isArray(result.findings) &&
    result.findings.every((finding) => isRecord(finding) &&
      typeof finding.label === "string" &&
      typeof finding.reason === "string" &&
      (finding.excerpt === undefined || typeof finding.excerpt === "string")) &&
    (result.error === undefined || typeof result.error === "string")
  ) {
    return { ok: true, result: result as unknown as PreviewResult };
  }
  throw new Error("The preview service returned an unexpected response.");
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
  const [loadedTemplate, setLoadedTemplate] = useState<string | null>(null);
  const [sample, setSample] = useState("");
  const [previewSource, setPreviewSource] = useState("jira_issue");
  const [previewPolicy, setPreviewPolicy] = useState("active");
  const [isPreviewing, setIsPreviewing] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [preview, setPreview] = useState<PreviewResult | null>(null);

  // A verdict belongs only to the sample and policy that produced it.
  useEffect(() => {
    setPreview(null);
    setPreviewError(null);
  }, [sample, previewSource, previewPolicy, yaml, savedYaml]);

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
    setLoadedTemplate(null);
  };

  const findingRows = useMemo(() => (preview?.findings ?? []).map((finding, index) => ({
    key: `finding-${index}`,
    cells: [
      { key: `finding-${index}-label`, content: finding.label },
      { key: `finding-${index}-reason`, content: finding.reason },
      { key: `finding-${index}-excerpt`, content: finding.excerpt ?? "" }
    ]
  })), [preview]);

  // Fills the editor only. Saving stays a separate, explicit step.
  const loadTemplate = (label: string, templateYaml: string) => {
    setYaml(templateYaml);
    clearSaveFeedback();
    setLoadedTemplate(label);
  };

  const runPreview = async () => {
    if (isPreviewing) {
      return;
    }
    setPreview(null);
    setPreviewError(null);
    if (sample.trim().length === 0) {
      setPreviewError("Paste some sample text to preview.");
      return;
    }
    setIsPreviewing(true);
    try {
      const response = parsePreviewResponse(await invoke<unknown>("previewPolicy", {
        text: sample,
        source: previewSource,
        policy: previewPolicy,
        ...(previewPolicy === "draft" ? { yaml } : {})
      }));
      if (response.ok) {
        setPreview(response.result);
      } else {
        setPreviewError(response.error);
      }
    } catch (error) {
      setPreviewError(describeError(error, "Unable to run the preview."));
    } finally {
      setIsPreviewing(false);
    }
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

        {loadedTemplate ? (
          <SectionMessage appearance="information" title={`${loadedTemplate} template loaded`}>
            <Text>The editor now holds the template. Nothing is saved until you select Save policy.</Text>
          </SectionMessage>
        ) : null}

        {saveError ? (
          <SectionMessage appearance="error" title="Policy could not be saved">
            <Text>{saveError}</Text>
          </SectionMessage>
        ) : null}

        <Stack space="space.100">
          <ButtonGroup label="Policy templates">
            {POLICY_TEMPLATES.map((template) => (
              <Button
                key={template.key}
                appearance="default"
                type="button"
                onClick={() => loadTemplate(template.label, template.yaml)}
                isDisabled={isSaving || isPreviewing}
              >
                {`Load ${template.label}`}
              </Button>
            ))}
          </ButtonGroup>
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
            isDisabled={isSaving || isPreviewing}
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
            <HelperMessage>
              YAML is validated when the policy is saved. To block project names or other words, add a rule with
              blocked_terms_any, a list of literal, case-insensitive, whole-word terms.
            </HelperMessage>
          )}
          <Inline space="space.100" alignInline="start">
            <LoadingButton
              appearance="primary"
              type="button"
              onClick={savePolicy}
              isLoading={isSaving}
              isDisabled={isSaving || isPreviewing}
            >
              Save policy
            </LoadingButton>
            <Button
              appearance="subtle"
              type="button"
              onClick={revertPolicy}
              isDisabled={isSaving || isPreviewing || yaml === savedYaml}
            >
              Revert changes
            </Button>
          </Inline>
        </Stack>

        <Stack space="space.100">
          <Heading size="medium">Policy playground</Heading>
          <Text>
            Preview how a policy treats sample text. Nothing is saved, audited, or read from Jira or Confluence.
          </Text>
          <Label labelFor="preview-sample">
            Sample text
            <RequiredAsterisk />
          </Label>
          <TextArea
            id="preview-sample"
            name="previewSample"
            value={sample}
            onChange={(event) => setSample(event.target.value)}
            isDisabled={isPreviewing}
            minimumRows={5}
            maxHeight="240px"
            resize="vertical"
          />
          <Text>Treat the text as</Text>
          <RadioGroup
            name="previewSource"
            options={sourceOptions}
            value={previewSource}
            onChange={(event) => setPreviewSource(event.target.value)}
            isDisabled={isPreviewing}
          />
          <Text>Evaluate with</Text>
          <RadioGroup
            name="previewPolicy"
            options={policyOptions}
            value={previewPolicy}
            onChange={(event) => setPreviewPolicy(event.target.value)}
            isDisabled={isPreviewing}
          />
          <Inline alignInline="start">
            <LoadingButton
              appearance="primary"
              type="button"
              onClick={runPreview}
              isLoading={isPreviewing}
              isDisabled={isPreviewing || isSaving}
            >
              Run preview
            </LoadingButton>
          </Inline>
          {previewError ? (
            <SectionMessage appearance="error" title="Preview failed">
              <Text>{previewError}</Text>
            </SectionMessage>
          ) : null}
          {preview ? (
            <Stack space="space.100">
              <Inline space="space.100" alignBlock="center">
                <Text>Verdict</Text>
                <Lozenge appearance={VERDICT_APPEARANCE[preview.verdict] ?? "default"} isBold>
                  {preview.verdict}
                </Lozenge>
                <Text>{`Risk: ${preview.risk}`}</Text>
                <Text>{`Score: ${preview.score.toFixed(2)}`}</Text>
                <Text>{`Rule: ${preview.policy_rule}`}</Text>
              </Inline>
              {preview.error ? <Text>{preview.error}</Text> : null}
              <DynamicTable
                caption="Findings"
                head={findingsHead}
                rows={findingRows}
                emptyView={<Text>No findings.</Text>}
                isFixedSize
              />
            </Stack>
          ) : null}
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
