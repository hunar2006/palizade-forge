# STATUS — Dec 18 IST

## Now
- Final tuned text-only scan `34d08cd`; Vitest detector module: 5 passed.
- `workspace_read` text only.
- Development 2.0.0 installed in Jira on the Forge demo site (CLI confirmed).
  This is not a production release. The admin screenshot shows "Expose tools
  to MCP-compatible apps" enabled before Confluence installation. Individual
  tool discovery and invocation have not yet been verified.
- Unicode correction verified.
- Detector ports done; no interception of direct reads.
- ADF, storage, linked text and combined scoring: 24 module tests passed.
- Policy and fail-closed cases: 18 tests passed.
- Offline full suite: 87/87 passed in 13 files, single worker, pinned replay enabled.
- Strict source type check passed, including UI Kit, readers, handlers and triggers.
- Tool contracts: 22 tests passed. Reader, trigger and write-back tests use mocks.
- Jira panel, Confluence byline and admin UI implemented; not verified on a site.
- Scan and audit metadata use KVS transactions; admin query returns up to 20 entries.
- Forge CLI 16.2.0: authenticated `forge lint` passed after registration
  ("No issues found") with `app.rovo` intact. Static schema warning only.
- Demo provisioning reached RUNNING. Jira opened after invite acceptance;
  the CLI watcher lost authentication before confirming completion. This
  was not a pool-capacity error. Rovo and Confluence access remain unverified.
- Palizade Shield registered successfully from the user's PowerShell session.
  Forge assigned the manifest ID and created development, staging and production.
  First development deploy passed lint but failed during TypeScript packaging.
- `5071efa`: reproduced the failure using Forge CLI 16.2.0's webpack loader.
  Enabled emit for packaging and removed `.js` suffixes from local TS imports.
  Local backend and three UI Kit entries compiled (UI minification skipped).
  `tsc --noEmit` and 87/87 tests passed. The authenticated PowerShell retry
  passed lint, packaging, upload, manifest validation and deployment.
  Forge reported Runs on Atlassian eligibility for this development version.
- No secrets.

## Detector
- Thresholds: flagged >=.25; high >=.75.
- Author-written in-sample seeds: 10/10 flagged, 8 high.
- Baseline `3700d50`: 8/10 flagged, 6 high.
- Upstream attacks: 25/50 flagged, 5 high; all 25 indirect missed.
- Original benign: 2/36 flagged, 0 high.
- Replay benign: 0/25 flagged, 0 high.
- No pooled metrics.
- Input smoke passed: 50/25 counts+hashes.
- Perf not measured; no cuts.

## Provenance
- Pin: `1c3103143dfecc390a4d1c08a1464e2b3c0a9797` (remote main).
- Git log+blame: only Hunar aliases for:
  - `detectors/src/{types,heuristic,pipeline,metadata}.ts`
  - `core/src/text.ts`
  - `policy/src/{types,schema,evaluator}.ts`
  - `audit/src/types.ts`
- Excluded upstream `policy/errors.ts`: includes Claude.
- Upstream Apache-2.0; AI trailers present. Shield originals MIT; ports Apache-2.0.

## Environment
- Docs pulled @ `d654316`; prior work pushed `49ba599`.
- Global Forge CLI upgraded to 16.2.0. System Node 24.18.0 is too old.
  Used Node 24.24.0 from `node_modules/node-win-x64/bin` on the process PATH
  (local, unsaved; not part of the deployed app).
- Local npm approved.
- Forge UI Kit dependencies installed locally. `npm ls --depth=0` passes.
- `npm audit fix --package-lock-only --ignore-scripts` left the lockfile unchanged.
  Recheck: 8 high-severity package findings, none dev-only. Direct dependencies:
  `@forge/bridge`, `@forge/react`. Transitive: `@atlaskit/adf-schema`,
  `@atlaskit/adf-schema-generator`, `@atlaskit/adf-utils`,
  `@atlaskit/editor-prosemirror`, `@atlaskit/forge-react-types`, `prosemirror-view`.
  No forced major downgrades or install-script approvals. Not a deployment gate.
- 36 benign inputs reviewed (18/product); counts only.

## Next
- Install Confluence on the same demo site, then recheck MCP exposure and
  verify all three tools.
- Verify UI Kit, action permissions, event delivery and write-back on that site.
- Kept `app.rovo`: tag, description and keyword list match the
  [manifest reference](https://developer.atlassian.com/platform/forge/manifest-reference/#rovo-metadata).
  Static schema 13.11.0 rejects the key; [the Dec 15 report](https://community.developer.atlassian.com/t/104841)
  distinguishes that schema issue from authenticated CLI validation.

## Caveats
- Upstream replay fixtures external/read-only/offline; no redistribution.
- KVS audit prefix is a fallback, not a custom entity or a retention limit.
