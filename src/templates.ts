// SPDX-License-Identifier: MIT
// Plain strings only, so the admin UI bundle does not pull in the YAML and schema libraries.

export const BALANCED_POLICY_YAML = `version: 1
defaults:
  action: allow
  on_error: block
rules:
  - id: block-high-risk
    when:
      detector_score_gte: 0.75
    action: block
  - id: sanitize-flagged
    when:
      detector_score_gte: 0.25
    action: sanitize
`;

export const STRICT_POLICY_YAML = `version: 1
defaults:
  action: allow
  on_error: block
rules:
  # Blocked terms: literal, case-insensitive, whole-word matches. Multiword names are allowed.
  # Example: blocked_terms_any: ["Project Phoenix", "Falcon"]
  - id: block-blocked-terms
    when:
      blocked_terms_any: []
    action: block
  - id: block-hidden-unicode
    when:
      hidden_unicode_detected: true
    action: block
  - id: block-medium-risk
    when:
      detector_score_gte: 0.5
    action: block
  - id: sanitize-any-signal
    when:
      detector_score_gte: 0.01
    action: sanitize
`;

export const PERMISSIVE_POLICY_YAML = `version: 1
defaults:
  action: allow
  on_error: block
rules:
  # Blocked terms: literal, case-insensitive, whole-word matches. Multiword names are allowed.
  # Example: blocked_terms_any: ["Project Phoenix", "Falcon"]
  - id: sanitize-blocked-terms
    when:
      blocked_terms_any: []
    action: sanitize
  - id: block-high-risk
    when:
      detector_score_gte: 0.9
    action: block
  - id: sanitize-high-risk
    when:
      detector_score_gte: 0.75
    action: sanitize
`;

export const POLICY_TEMPLATES = [
  { key: "strict", label: "Strict", yaml: STRICT_POLICY_YAML },
  { key: "balanced", label: "Balanced (default)", yaml: BALANCED_POLICY_YAML },
  { key: "permissive", label: "Permissive", yaml: PERMISSIVE_POLICY_YAML },
] as const;
