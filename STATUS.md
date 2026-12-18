# STATUS — Dec 18 IST

## Now
- Detector `3700d50`; tests `e93d9fc`: 7 passed.
- `workspace_read` text only.
- Not live; no interception.
- Unicode correction verified.
- Detector ports done; no live deploy.
- Env credentials pending.
- No secrets.

## Detector
- Thresholds: flagged >=.25; high >=.75.
- Seeds: 8/10 flagged, 6 high; missed 02+08.
- Upstream attacks: 25/50 flagged, 5 high; all 25 indirect missed.
- Upstream benign false flags: 0/25, 0 high.
- Original benign: 2/36 flagged, 0 high.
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
- Apache-2.0 root license; AI trailers present.

## Environment
- Docs pulled @ `d654316`; prior work pushed `49ba599`.
- Node 24.18.0; Forge CLI 14.2.0 verified.
- Local npm approved.
- 36 benign inputs reviewed (18/product); counts only.

## Next
- Normalizers
- Policy
- Tools
- Manifest/UI

## Caveats
- Fixtures external/read-only/offline; no redistribution.
