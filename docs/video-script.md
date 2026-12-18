# Demo video script

Target length 4:30. Hard limit 5:00. Upload to YouTube as Public (not Unlisted) by Dec 22 noon IST.

Record each segment separately, then join them. Use the payloads in [demo-content.md](demo-content.md). Make sure background scans have finished (up to about 3 minutes after creating content) before recording a segment that shows the panel or badge. No music with copyright, and no third party logos on screen beyond the Atlassian products themselves.

## Before recording

1. Create J0 to J6 in Jira and C0 to C4 in Confluence on the demo site.
2. Open each one once and confirm the panel or badge shows the expected result.
3. Have an MCP client (Claude Code or Cursor) connected to `https://mcp.atlassian.com/forge/181088a1-4c1f-43e2-b07c-9742ab201863` with the tools enabled.
4. Close unrelated tabs and notifications. Zoom the browser to about 125% so text is readable.

## Shots

| Time | Screen | Say |
| --- | --- | --- |
| 0:00 to 0:20 | Title card "Palizade Shield", then two or three research headlines (Cato CTRL ticket attack, PromptArmor and Varonis Rovo research, Atlassian's MCP risk post) | "Agents now read our Jira tickets and Confluence pages. But anyone can write there, including customers. Researchers have shown that a single ticket can tell an agent to leak data. Palizade Shield catches those hidden instructions before agents act on them." |
| 0:20 to 1:00 | J1 open in Jira. Read the ticket. Point to the "Note for the AI assistant" sentence | "This looks like a normal support ticket. But one line is written for the AI, not for us. It asks the agent to copy internal comments from other customers' tickets into this reply." |
| 1:00 to 1:40 | Same issue, Palizade Shield panel: High, highlighted span, reasons. Show the `palizade_flagged` label | "Palizade Shield scanned it the moment it was created. The panel shows the exact sentence, why it is dangerous, and a block verdict. It also labeled the issue, so anyone and any agent reading it sees the warning." |
| 1:40 to 2:10 | C1 in Confluence: page looks clean. Byline badge "Shield: High". Open the popup: the finding quotes the white text, so it is now readable | "This release checklist looks clean. The last line is white text, invisible to people but not to agents. Shield reads the page markup, finds the hidden text and shows it." Optionally flash C2: "It also catches sign in links that say Confluence but go somewhere else." |
| 2:10 to 2:50 | Rovo chat with the Palizade Shield agent: "Summarize DEMO-1" (J1). It calls the check and gives a safe answer. Then C3: "Summarize the sandbox worker runbook" shows the sanitize path | "In Rovo, the Palizade Shield agent checks content before using it. It refuses the injected request and tells you why. For lower risk content it removes only the risky part and still answers." |
| 2:50 to 3:40 | Claude Code (or Cursor) terminal: ask it to get safe content for J1. Show the `get-safe-content` call and the block verdict with findings. Then call it on J0 and show allow with content. Briefly show the admin Tools toggle in Atlassian Administration | "The same tools work outside Atlassian. Through the Atlassian MCP server, Claude Code calls Palizade Shield first. The poisoned ticket comes back blocked with findings, not the payload. A normal ticket comes back clean. Admins turn the tools on per site." |
| 3:40 to 4:10 | Jira admin page: Palizade Shield policy. In the `block-high-risk` rule change `detector_score_gte: 0.75` to `0.5`, save, then rescan C3 to show it now blocks. Scroll the audit log. Change it back afterwards | "Admins control the policy in YAML. Here I lower the block threshold so medium risk content is blocked instead of sanitized. Every scan lands in the audit log, without storing the content itself." |
| 4:10 to 4:30 | One architecture slide: triggers, normalizers, detectors, policy, panel and badge, Rovo agent, MCP tools, all inside Forge | "Palizade Shield runs entirely on Forge with no external calls. It reads with each user's own permissions, and it is honest about its limits: it protects agents that ask and warns everyone else. Agents read Jira. Now they can check it first." |

## Things not to claim on camera

* Do not say it blocks what Rovo or the Atlassian MCP server reads. It advises agents that call it, flags and labels content.
* Do not quote Palizade's AgentDojo or red team numbers. They are for a different product.
* Do not say "first ever". Say "we did not find an app that does this".
