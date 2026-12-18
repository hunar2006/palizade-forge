# STATUS — Dec 18 IST

## Now
- Final tuned text-only scan `34d08cd`; Vitest detector module: 5 passed.
- `workspace_read` text only.
- Not live; no interception.
- Unicode correction verified.
- Detector ports done; no live deploy.
- ADF, storage, linked text and combined scoring: 24 module tests passed.
- Policy and fail-closed cases: 18 tests passed.
- Offline full suite: 87/87 passed in 13 files, single worker, pinned replay enabled.
- Strict source type check passed, including UI Kit, readers, handlers and triggers.
- Tool contracts: 22 tests passed. Reader, trigger and write-back tests use mocks.
- Jira panel, Confluence byline and admin UI implemented; not verified on a site.
- Scan and audit metadata use KVS transactions; admin query returns up to 20 entries.
- Env credentials pending.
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
- Node 24.18.0; Forge CLI 14.2.0 verified.
- Local npm approved.
- Forge UI Kit dependencies installed locally. `npm ls --depth=0` passes.
- Install reported 8 high-severity dependency findings and React peer warnings.
  No forced fixes or approval of the pending iframe-resizer script.
- 36 benign inputs reviewed (18/product); counts only.

## Next
- Verify UI Kit, action permissions, event delivery and write-back on a test site
  after registration and deployment are authorized.
- Resolve CLI compatibility before deploy: both CLI 14.2.0 and the local
  `@forge/manifest` 13.11.0 schema reject `app.rovo`. App ID is a placeholder.

## Caveats
- Upstream replay fixtures external/read-only/offline; no redistribution.
- KVS audit prefix is a fallback, not a custom entity or a retention limit.
