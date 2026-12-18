# Palizade Shield

Palizade Shield is a Forge app for reviewing potential prompt injection in Jira
issues and Confluence pages. The panel and byline show findings. Rovo and MCP
clients can request a check or a policy-filtered copy of an item. Shield cannot
intercept direct reads by other tools or agents.

**Deployed to development; live site testing pending.** See [STATUS.md](STATUS.md) for deployment
progress and [judge testing](docs/judge-testing.md) for the install and test path.

Submission material: [demo content](docs/demo-content.md), [video script](docs/video-script.md),
[Devpost draft](docs/devpost.md), and a [SKILL.md](skills/palizade-shield/SKILL.md) that tells
third party MCP agents to check content with Shield before using it.

## Detection results

The `workspace_read` text detector at `34d08cd` flags scores of at least 0.25;
high risk starts at 0.75. These are text classifications, not attack prevention
rates or measurements of the live Forge workflows.

| Separate regression suites | Flagged | High risk |
| --- | ---: | ---: |
| Author-written Atlassian demo examples, after tuning | 10/10 | 8/10 |
| Original benign Atlassian samples | 2/36 | 0/36 |
| Upstream tool-output attacks | 25/50 | 5/50 |
| Upstream benign tool outputs | 0/25 | 0/25 |

The upstream replay missed all 25 indirect cases. It is an in-sample regression
check on tool outputs, not a held-out benchmark or an estimate of detection on
Atlassian content. Its fixtures are not redistributed. Structural checks such
as white text are tested separately and do not contribute to this table.

## Local checks

Use Node 24 and `npm ci`, then `npx tsc --noEmit` and `npm test`. Tests run
with one worker. The optional replay runs only when `PALIZADE_REPO` points to
a local Palizade checkout containing commit `1c3103143dfecc390a4d1c08a1464e2b3c0a9797`.
Do not send those fixtures to a live site.

Original Shield code is MIT. Marked Palizade ports retain Apache-2.0; see
[NOTICE](NOTICE), [LICENSE](LICENSE) and [LICENSE-APACHE](LICENSE-APACHE).
