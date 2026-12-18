# Palizade Shield judge testing instructions

**Status: draft pending live validation.** The production deployment, sharing link, app UUID, installation flow, Rovo Studio behavior, and external MCP OAuth flow have not been live-checked in this checkout. Do not copy anything marked **pending live check** into the final submission until a maintainer verifies it on a real Atlassian cloud site.

The Duet handoff was not available when this file was drafted, so exact demo prompts, issue keys, page IDs, tool names, and expected outputs are intentionally left pending rather than invented.

## Values the maintainer must fill in

- Production external sharing link: `<PRODUCTION_SHARING_LINK>` — **pending live check**
- Forge app UUID: `<APP_UUID>` — **pending live check**; use only the UUID after `ari:cloud:ecosystem::app/`
- External MCP endpoint: `https://mcp.atlassian.com/forge/<APP_UUID>` — **pending live check**

## Maintainer preflight

Complete these steps before giving the link to judges.

1. **Keep the competition app shareable.** Do not add a license to `manifest.yml` and do not submit this app ID for Marketplace listing before judging. Atlassian documents that licensed or Marketplace-submitted Forge apps cannot be shared through an installation link. **Pending live check:** confirm the Developer Console still allows sharing for this app.
2. **Confirm the intended manifest model.** The planned multi-app manifest is Jira `required: true` and Confluence `required: false` on the same Atlassian cloud site. Jira is therefore the required first installation; Confluence is an optional connection used for page tests. For a `rovo:mcp` app, also confirm the required `app.rovo` metadata is present; Atlassian says it becomes mandatory for deployments starting January 5, 2027. **Pending live check:** confirm the final `manifest.yml` matches this model.
3. **Deploy production.** Deploy the exact competition build with `forge deploy -e production`. **Pending live check.**
4. **Create the external judge link.** In Developer Console, open Palizade Shield, go to **Distribution**, choose **Sharing** — not **Not sharing** and not **Sharing within organization** — and generate the installation link. Store it above as `<PRODUCTION_SHARING_LINK>`. Do not regenerate it after copying it; regeneration disables the previous link. **Pending live check.**
5. **Choose the distribution products deliberately.** This is separate from the manifest's required/optional model:
   - The **manifest** controls architecture and installation order: Jira is the only required product and must be installed first; Confluence remains optional even when included in the judge flow.
   - The **sharing-link product selection** controls what the link offers and which sites can use it. Atlassian says selecting both Jira and Confluence restricts installation to sites running both products and that users must be told to install/connect both for the app to work as expected. That is a distribution/test-environment requirement; it does not make Confluence `required: true` in the manifest.
   - For the full judge flow, select both Jira and Confluence only if the intended instructions require both. If only Jira is selected, do not assume judges can later connect Confluence; verify that behavior before relying on it. **Pending live check:** record the actual choice here: `<LINK_PRODUCT_SELECTION>`.
6. **Confirm Rovo availability for Rovo-specific tests.** Use a non-Government Atlassian cloud site on a Standard, Premium, or Enterprise plan for the Rovo Studio and external MCP portions. Atlassian says Rovo is automatically enabled for apps on those plans, is unavailable in Government organizations, and must be manually enabled in sandbox environments; organization admins can review access under **AI and Rovo → Access**. The core Jira installation/checks do not require Rovo. **Pending live check:** confirm the judge-test site really exposes Rovo Studio and the app tools.
7. **Test installation as a judge would.** On a clean same-site Jira + Confluence test site, open `<PRODUCTION_SHARING_LINK>` as a site admin, install into Jira first, then connect Confluence through the post-install prompt or the site's connected-app management UI if it is not automatic. **Pending live check:** replace this sentence with the exact verified click path.
8. **Opt in to external MCP exposure per site.** Installation itself remains a site-admin task (step 7), but plan for an organization admin with permission to manage MCP servers in Atlassian Administration to enable external tools, matching the support guide. In Atlassian Administration, go to **Apps → Sites → `<site>` → Connected apps → Palizade Shield → Details/View app details → Tools** or **Tools selection**, and turn on the Palizade Shield tools intended for external MCP use. External MCP exposure is off by default and is configured per installation/site. The `rovo:mcp` module reference says a site or org admin can enable it, while the support guide says an organization admin with MCP-management permission; the exact minimum role/permission and labels are **pending live check**.
9. **Verify the external OAuth flow.** Configure an MCP-compatible client with `https://mcp.atlassian.com/forge/<APP_UUID>`, complete the OAuth 2.1 consent screen, select the test site, and invoke one safe read-only test tool. If no eligible site appears, first check that the app is installed on that site and external exposure is enabled. **Pending live check.**
10. **Verify Rovo Studio separately.** Confirm the exposed actions are available to a custom agent in Rovo Studio before relying on external MCP. Exact agent setup and prompts are **pending the missing handoff and live check**.

## Judge actions

1. **Prepare the site.** Use an Atlassian cloud site where you are a site admin for installation. For the full test, the same Atlassian cloud site must have Jira and Confluence. For Rovo tests, use a non-Government Standard, Premium, or Enterprise cloud site: Rovo is automatically enabled on those plans but must be manually enabled in sandbox environments. Rovo is needed only for the Rovo Studio and external MCP portions, not for the core Jira installation/checks. If external MCP testing is included, plan for an organization admin with permission to manage MCP servers to enable tools in action 6.
2. **Open the production sharing link.** Go to `<PRODUCTION_SHARING_LINK>` and review the requested permissions. Install Palizade Shield into **Jira first** on that site. **Pending live check:** final link and exact installation screen.
3. **Connect Confluence only for page tests.** After the required Jira installation, connect the same app installation to Confluence on the same site if the full Confluence page tests are needed. Confluence is optional in the manifest, but Confluence content is not expected to be accessible until this connection exists. **Pending live check:** exact connection prompt/path.
4. **Run the Jira checks.** Exact safe demo issue, prompt, tool name, and pass criteria are **pending the missing handoff and live validation**. Use only fake data and `example.com`-style domains.
5. **Run the optional Confluence checks.** Exact page, prompt, tool name, and pass criteria are **pending the missing handoff and live validation**. Use only fake data and `example.com`-style domains.
6. **Enable external MCP tools.** Have an organization admin with permission to manage MCP servers in Atlassian Administration open **Apps → Sites → your site → Connected apps → Palizade Shield → Details/View app details → Tools** or **Tools selection**, then opt in to the Palizade Shield tools. The support guide requires that organization-admin/MCP-management permission, while the `rovo:mcp` module reference says a site or org admin can enable exposure; the exact minimum role/permission and labels are **pending live verification**. The site-admin role in action 1 is for app installation.
7. **Connect an MCP-compatible client.** Add `https://mcp.atlassian.com/forge/<APP_UUID>` as a remote MCP server in the client, complete OAuth 2.1, choose the site where Palizade Shield is installed and exposure is enabled, then run the safe read-only test. This external-client capability is in Preview; calls are subject to the invoking user's own permissions on the selected site and consume Rovo credits from the organization's shared pool. Client-specific setup is **pending live check**.
8. **Test through Rovo Studio.** Exact custom-agent instructions are **pending the missing handoff and live validation**.

## What this test does not show

- Palizade Shield must not be represented as intercepting or blocking what Rovo, an MCP client, or the Atlassian MCP server reads.
- Palizade Shield must not be described as providing provenance tracking in this build.
- Demo content must use fake data only. Do not paste real secrets, personal data, customer data, or live credentials into issues, pages, prompts, or MCP clients.
- No demo step should send data to an external destination as part of the attack example.

## Quick troubleshooting

- **Link cannot be installed externally:** confirm the app was deployed to production, distribution is **Sharing**, the link was not regenerated, and the app is unlicensed/not submitted for Marketplace.
- **Confluence content unavailable:** confirm the app was installed in Jira first and then connected to Confluence on the same site; Atlassian isolates app-tool data access by product workspace.
- **OAuth shows no eligible site:** confirm the endpoint uses only the UUID portion of the app ID, the app is installed on that site, and external MCP exposure is enabled for that installation.
- **Rovo tools are missing:** confirm Rovo is activated/available and the site's apps are not blocked from Rovo access.

## Official references

- [Forge app distribution and sharing links](https://developer.atlassian.com/platform/forge/distribute-your-apps/)
- [Forge multi-app compatibility](https://developer.atlassian.com/platform/forge/app-compatibility/)
- [`rovo:mcp` manifest module, data access, external exposure, endpoint, and OAuth behavior](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-mcp/)
- [Build a Rovo MCP hello world app](https://developer.atlassian.com/platform/forge/build-a-hello-world-rovo-mcp/)
- [Configure tools for an external MCP server](https://support.atlassian.com/organization-administration/docs/configure-tools-for-an-external-mcp-server/)
- [Manage Rovo access](https://support.atlassian.com/organization-administration/docs/manage-rovo-access/)
- [Get started with AI features and Rovo availability](https://support.atlassian.com/organization-administration/docs/get-started-with-atlassian-intelligence-guide/)
