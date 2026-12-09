# Developer journey

From evaluation to production in five scenes. Each scene points to the detailed guide —
this page is navigation, not a replacement.

## Scene 1 — Evaluate (5 minutes)

Run the CMS locally and see it work.

→ **[Quick start](../README.md#quick-start--run-it)**: build the single image, `docker run`,
open `/setup`, create an administrator, browse the admin console and default site.

**Done when**: you can log in to the admin console and see the content workspace.

## Scene 2 — Integrate with SDKs (30 minutes)

Call platform APIs from your own code.

→ **[SDK guide](SDK.md#from-zero-to-first-call)**: three tiers — public read (no auth),
admin session read/write (Setup account), service identity (standalone apps).

**Done when**: you can create a content model and CRUD records via API.

## Scene 3 — Extend with a standalone app (2 hours)

Build a business application that owns its data and pages, integrated through the Gateway.

→ **[Application integration](APPLICATIONS.md)**: what an application owns, service catalog,
MF capabilities. → **[Developer kit](DEVELOPER_KIT.md)**: build outside the repository.
→ **[Notes example](../examples/mosaic-notes/README.md)**: a working reference app.

**Done when**: your app registers in the service catalog and is reachable through Portal.

## Scene 4 — Deploy (production)

Ship your instance and your app.

→ **[Self-hosting](SELF_HOSTING.md)**: Coolify deployment (single image or multi-container),
environment configuration, persistence, backup. → **[Deployment manifest](DEPLOY_MANIFEST.md)**:
declare your app's deployment contract.

**Done when**: your instance runs on a public domain with HTTPS.

## Scene 5 — Manage content with an Agent

Authorize Pi, Claude Code or a standard MCP client without sharing the administrator password.

→ **[MCP + OAuth guide](SDK.md#mcp--oauth-let-an-agent-manage-content-and-applications)**: configure the public issuer/resource,
complete DCR and browser Consent, call `cms_get_guidance`, and read the versioned Skill through MCP Resources. Discover custom models and built-in providers, then use generic record tools and model-declared actions. → **[mosaic-cms Skill](../.agents/skills/mosaic-cms/SKILL.md)**: custom modeling, built-in blog publishing, site configuration, pagination and error recovery.

**Done when**: the Agent completes browser OAuth, reads current guidance/Skill, and performs real custom model → activation → record → visibility → archive plus built-in category → bilingual article → publish and site configuration workflows through Portal.

## Naming

Product: **Mosaic Base** · Repository: **MosaicBase** · Packages: **@mosaic-base/*** ·
Images: **ghcr.io/morphicai/mosaic-*** · Single image: **ghcr.io/morphicai/mosaic**
Full table: [NAMING](NAMING.md).
