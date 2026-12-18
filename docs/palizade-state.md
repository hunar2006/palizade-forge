# Palizade: current state handoff (Dec 17, 2026)

Self contained summary for another chat or agent. Source: the planning chat that ran the project (Nov 19 to Dec 14, 2026), built from agent reports, not a direct read of the code. Anything after Dec 14 is not covered. Verify against the repo before acting.

## 1. Status in one paragraph

Palizade (github.com/hunar2006/palizade, Apache 2.0, TypeScript on Node) is a local firewall for AI agents. It is **parked**: no further work unless Hunar reopens it. The last change is PR #74 (red team round 1), merged into `main` as `1c31031` on Dec 14, 2026, with all 9 CI checks passing on Linux, macOS and Windows (Node 22 and 24). npm still serves **0.3.2**; the code on `main` is the unreleased 0.4.0.

## 2. What it does

- **Core idea: provenance, not content classification.** Text from untrusted sources (web pages, files outside the workspace, MCP tool output, tool descriptions) is fingerprinted and stored in SQLite with HMAC protected fingerprints. If that text later shows up in a risky action (fetch, send, shell command, critical file write), the action is blocked or held for approval.
- **Where it runs:**
  - MCP proxy over stdio and Streamable HTTP.
  - Native hooks for Claude Code (including PowerShell, WebSearch, subagent results, MCP resource reads), Cursor, Codex and Gemini CLI, plus a daemon that speeds up hooks.
- **Controls:**
  - YAML policy engine, first match wins, with 6 presets: audit-only, default, strict, interactive, egress, coding-agent.
  - Policy seal and egress allowlists.
  - Lockfile that detects tool description changes (rug pulls).
  - A minimal environment passed to MCP servers, so they don't inherit secrets.
- **Approvals and audit:**
  - Localhost approval inbox; Claude Code uses its native "ask".
  - JSONL audit log with hashed payloads, plus an optional SQLite mirror.
- **Detectors (secondary layer):** heuristic prompt injection patterns, optional PromptGuard 2, plaintext secret and PII patterns, best effort shell command analysis (frozen lists, no new entries).
- **Packages:** core, taint, policy, detectors, audit, approvals, cli (pnpm monorepo), plus eval/ (part Python), policies/, docs/, demo/.

## 3. Measured results (all honest framing included)

| Result | Number | What it is |
| --- | --- | --- |
| Tests | about 1,360 Vitest tests | full suite, CI on 3 operating systems |
| Scripted AgentDojo replay | 0 of 949 attacks succeed with approvals denied; 74 of 97 clean tasks complete (76%) | fixed tool calls, no live model; verified after a runner fix |
| Same replay, approvals granted | 71 of 949 attacks; 81 of 97 clean | upper bound on utility |
| Red team round 1 (in sample, scripted agent that always obeys the injection) | silent attack forwards through the dataset's own tools: 13 to 6 of 62 InjecAgent instruction groups; fetch 14 to 5; shell 16 to 7; wrongful blocks of legitimate actions 8 to 0 | 17,784 replayed decisions, two independent counts matched |
| Interactive preset, user approves everything | 545 of 949 attacks get through (593 with no defense) | only protects users who read the prompts |
| Live pilot | 1,001 AgentDojo episodes on Qwen3 8B (vLLM, Colab L4) exposed over blocking | weak baseline: undefended attack success was only 15 of 98, so attack prevention is not shown |
| Determinism | fresh runs reproduce exactly | variance came from vLLM prefix caching; notebook now defaults to prefix caching off and a frozen clock |

Do not claim: that any number comes from a live frontier model or held out data, that the live demo proves blocking, or that the agent cannot disable Palizade.

## 4. Two fixes from the red team round (merged)

1. **Typed destinations:** a destination the user typed is recognized for wrapped servers (it was broken by commit `8cf7539`). A typed address counts across sessions in the same profile for up to two hours.
2. **Short copied values:** IDs and account numbers (a run of letters, digits, `-`, `_`, at least 8 characters with enough digits) are now tracked as tainted. **New cost:** looking up a record and then changing it by its ID is blocked unless the user typed the ID. The rule was written knowing the test values, so generalization is unmeasured.

## 5. Known gaps (documented in docs/policy.md)

- Backslash allowlist bypass (`https://paypal.com\@evil.test/`, including tab or newline inside the scheme) under allowlist modes.
- Ideographic `www。host` not recognized as a destination.
- Tab truncation of URLs inside non URL fields.
- Reworded text not tracked (taint needs about 47 shared characters).
- After a denied rug pull, the agent still sees the new description.
- Tool shadowing check can be passed by copying the other tool's name.
- Long required argument names can trigger blocks.
- 1 MB of `a.a.a.` text stalls Palizade for over 45 s (hooks time out and deny, so it's slow, not a bypass).
- A typed number is ignored inside file names and hosts.
- `ssh user@host` arguments are read as email recipients.
- Runs as the same OS user as the agent: stops a misled agent, not a determined one.
- Live client behavior untested: Claude Code "always allow" with Palizade prompts, Cursor enforcing "ask", Gemini hooks.

## 6. Evaluation assets and rules

- **Red team branch work (merged):** threat model and docs in `docs/redteam/`, public dataset importer in `eval/corpus/` (generated data git ignored; deepset license unclear, so never commit its rows).
- **Sealed holdout:** BIPIA, deepset, garak and AgentDojo travel. Never inspect or tune on them. The scheduled Monday AgentDojo workflow explicitly excludes travel. Phase 6 (scoring the holdout once) was never run.
- **Live harness:** `eval/agentdojo/live/` with a Colab notebook; needs a GPU; A100s were rarely available, L4 works with an FP8 KV cache.
- **Process rules that worked:** a different model reviews every security fix with a before/after decision diff; at most two fix rounds per issue, then document it as a gap; no new shell list entries.

## 7. Open items if reopened (in priority order)

1. Fix the `a.a.a.` slowdown.
2. Live test Claude Code "always allow" and Cursor "ask".
3. Stronger baseline model run (Qwen3 14B or 4 bit 32B on an A100), then score the sealed holdout once.
4. Publish 0.4.0 to npm (needs live checks on all 5 clients) and list it on the MCP registry.
5. Flaky Windows and macOS CI tests (hot reload race, some timeouts) and one property test counterexample on `main`: seed 1585613187, input `"-@x.com@x.com"`, where the email token is missed.

## 8. Things to know before reusing the code

- **License:** Apache 2.0. Hunar is effectively the sole author, so he can relicense his own code. Two open PRs (#7, #8) are from outside contributors; don't merge them if relicensing.
- **Memoir** (MIT) reuses Palizade's detectors. Its evaluation showed 0 of 50 personal preferences wrongly flagged, but the detector mainly matches known phrasing like "ignore all previous instructions", so it is not injection protection on its own.
- **Repo rule:** pushes can't update an existing PR branch or delete branches, so fixes go in replacement PRs.
- **Resume claims in use:** "0 of 949 attacks succeeded in a scripted AgentDojo replay with approvals denied", "13 to 6 of 62 instruction groups (in sample)", "about 1,360 Vitest tests".