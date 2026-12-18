# Devpost submission draft

Paste from here into the Devpost form. Fields marked **fill in** need a value that only exists after the production deploy. Hunar ticks the eligibility boxes and submits himself.

Before pasting, recheck every number against the README at the commit you submit.

---

## Project name

Palizade Shield

## Elevator pitch

Agents read Jira and Confluence. Attackers write there. Palizade Shield catches hidden instructions before your Rovo agents and MCP clients act on them.

## Thumbnail

A Jira issue with a red highlighted span and the Palizade Shield panel showing "High". Take it from the demo site.

## Built with

forge, rovo, atlassian-mcp, typescript, ui-kit, forge-kvs, jira, confluence

## Category

Apps for Software Teams

**Why it fits:** Software teams now let Rovo agents and coding agents like Claude Code and Cursor read their Jira tickets and Confluence pages through the Atlassian MCP server. Anyone who can write a ticket, including an external customer on a service desk, can plant instructions for those agents. Palizade Shield gives the team a security check that lives where the content lives.

## Story

### Inspiration

In 2025 and 2026 researchers kept showing the same attack. Cato CTRL showed a support ticket that told an agent to leak other customers' data. PromptArmor and Varonis showed Rovo following hidden text and leaking data through image links. Atlassian's own guidance on MCP calls prompt injection the top client risk. The pattern is simple: agents treat whatever they read as instructions, and Jira and Confluence are full of text written by people you do not control.

Secret scanners already look for data going out of Jira. Nobody was looking for instructions coming in. I build AI security tools (Palizade, a local firewall for AI agents), so I took its detectors and rebuilt the idea natively on Forge.

### What it does

* **Scans automatically.** When an issue, comment or page is created or edited, a trigger reads it and scores it for prompt injection.
* **Shows people what agents would see.** A Jira issue panel and a Confluence byline badge show the risk level, the exact flagged span and why it was flagged. White text, invisible Unicode and collapsed macros become visible.
* **Labels risky items.** Flagged issues get a `palizade_flagged` label and every scanned item gets a verdict property, so other agents and people see the warning even if they never call Shield.
* **Guards agents.** Three tools, `check-issue`, `check-page` and `get-safe-content`, return a verdict (allow, sanitize or block) and, when it is safe, a cleaned copy of the content with risky spans removed and the rest wrapped as untrusted data.
* **Works for Rovo and any MCP client.** The tools are Rovo actions used by the Palizade Shield agent, and the same tools are exposed through the Atlassian MCP server so Claude Code, Cursor or any other MCP client can call them.
* **Lets admins set policy.** An admin page has a YAML policy editor with line numbered validation errors and an audit log of recent scans.

What it detects: instructions addressed to the AI reader, requests to disclose data from other tickets, collect and send patterns to external URLs, markdown image exfiltration, mass write requests, secret harvesting, fake chat and role tokens, invisible Unicode tag text, white or tiny text in Confluence and Jira, and sign in links whose text says Atlassian but whose host does not.

### How I built it

Everything runs on Forge with no external egress and no LLM calls, so content never leaves Atlassian.

* **Normalizers** turn Jira ADF and Confluence storage XHTML into plain text with an offset map back to the source, and emit structural signals (hidden color, tiny font, deceptive links) that a text scanner cannot see.
* **Detectors** are ported from Palizade (Apache 2.0, my own code) and tuned for Atlassian content, plus new Atlassian specific rules.
* **A policy engine** evaluates first match YAML rules and fails closed: a broken policy or a failed scan blocks instead of allowing.
* **Tools** read content with the invoking user's permissions only, so nobody can use Shield to see content they could not open themselves. Blocked results never include the raw text.
* **Storage** uses Forge KVS transactions for scan records and the audit log, and never stores raw content.

### Challenges

* Mapping findings back to exact positions in ADF and storage markup, including through links, entities and macros, so the panel can highlight the right words.
* Redacting safely. If a span cannot be removed cleanly, Shield withholds the whole field rather than return something half cleaned, and it rescans what remains before returning it.
* Avoiding scan loops from our own label and property writes, and making a failed label write never lose the verdict.
* Getting `rovo:mcp` tools exposed on a site where the app is installed in both Jira and Confluence. Community reports showed this breaking, so I installed Jira first, enabled the tools, then connected Confluence.

### Accomplishments

* Ten realistic attack payloads built from public research, all flagged, eight at high risk, with zero high risk flags on 36 benign Jira and Confluence samples (two low risk flags).
* About 90 automated tests covering the normalizers, detectors, policy, tools, triggers and write back.
* One security check that works the same in the Jira UI, in Rovo and in any external MCP client.

### What I learned

Detection alone is not enough. What makes it useful is putting the verdict where every reader will see it, and being honest about the limits. Shield cannot intercept what Rovo or the Atlassian MCP server reads on its own, so it protects agents that ask, warns people, and labels content for everyone else.

### What's next

* Catch instructions inside HTML comments and more macro types.
* A Teamwork Graph view showing which issues and pages link to a flagged item.
* Optional model based scoring for reworded attacks.
* Marketplace listing.

## Text description (Codegeist question)

Palizade Shield finds prompt injection hidden in Jira issues, comments and Confluence pages before AI agents act on it. It scans content automatically on create and edit, shows people the exact hidden or risky text in an issue panel and page byline, labels risky items, and gives Rovo agents and external MCP clients three tools that return an allow, sanitize or block verdict with safe content. Admins control behavior with a YAML policy and review an audit log.

## Technology explanation (Codegeist question)

Palizade Shield is a single Forge app on the Node.js runtime, installed in Jira and connected to Confluence on the same site.

* `trigger` modules on Jira issue and comment events and Confluence page and comment events run background scans.
* `jira:issuePanel`, `confluence:contentBylineItem` with dynamic properties, and `jira:adminPage` are built with UI Kit.
* Three `action` modules (`check-issue`, `check-page`, `get-safe-content`) back both a `rovo:agent` and a `rovo:mcp` server, so the same tools work in Rovo and in external MCP clients.
* Content is read through `requestJira` (REST v3, ADF) and `requestConfluence` (REST v2, storage format) as the invoking user for tools, and as the app only for background scans.
* Forge KVS stores the policy, scan records and audit log with transactions.
* No external egress and no Forge LLM calls.

## Installation link

**fill in:** production sharing link from Developer Console, Distribution, Sharing.

## Testing instructions

See [judge-testing.md](judge-testing.md). Paste the "Judge steps" section.

## App ID

`181088a1-4c1f-43e2-b07c-9742ab201863`

## Project start date

December 17, 2026

## Existing code disclosure

Palizade Shield was built from scratch on Forge during the submission period, starting December 17, 2026. The prompt injection detectors, Unicode helpers and the core of the policy evaluator are ported from my earlier open source project Palizade (github.com/hunar2006/palizade, Apache 2.0), which I wrote. Those files keep their Apache 2.0 headers and are listed in NOTICE. Everything else is new: the Forge app, Jira and Confluence readers, ADF and storage normalizers, structural and Atlassian specific detection, tools, triggers, write back, UI, policy storage and audit log. Palizade's main feature, provenance tracking across agent tool calls, is not part of this app.

## Bonus prizes

**Best app with Atlassian MCP**

Palizade Shield exposes `check-issue`, `check-page` and `get-safe-content` through the Atlassian MCP server with `rovo:mcp`. Any MCP client, such as Claude Code or Cursor, can check a Jira issue or Confluence page for hidden instructions and get sanitized content or a block before its agent acts. The repo ships a SKILL.md that tells third party agents to always call the check first.

**Best Agents**

Palizade Shield ships a Rovo agent built on three `action` modules. Ask it to summarize an issue or page and it checks the content first, refuses injected instructions, and answers only from sanitized content. The same actions can be added to other Rovo agents as tools.

## AI tools used

Claude (Anthropic) for research, planning, code review and writing. Duet for research on Codegeist rules and the Forge platform. Astra as the build orchestrator, using Devin SWE 2.1, Claude Opus 5.5 and Gemini 4 Neon subagents for implementation and review. All architecture decisions, security rules and the final review were mine.

## Forge feedback

Community threads report `rovo:mcp` tools being blocked when an app is installed on both Jira and Confluence, so I had to plan the install order (Jira first, enable tools, then Confluence) around it. A documented install order would save time. The static manifest schema also rejected `app.rovo` while the authenticated CLI accepted it.

## Survey questions

Answer on the form.
