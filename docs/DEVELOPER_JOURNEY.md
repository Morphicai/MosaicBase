# Developer journey

Start with a running instance. Choose an area to explore once you can sign in.

| Step | What to do | Check it worked |
| --- | --- | --- |
| 1. Run Mosaic Base | Follow the [quick start](../README.md#quick-start--run-it) and complete Setup. | Sign in to Admin, then open the public site. |
| 2. Use a capability | Try the public read in [SDK from zero to first call](SDK.md#from-zero-to-first-call). | Your app receives published site or article data. |
| 3. Connect an app | Use the [Developer Kit](DEVELOPER_KIT.md) or [Notes example](../examples/mosaic-notes/README.md). | Open the app through Portal. |
| 4. Ship | [Self-host Mosaic Base](SELF_HOSTING.md), then [deploy your app](DEPLOY_DELIVERY.md) if needed. | Check the running revision and your live HTTPS route. |

## Manage Mosaic Base through MCP

Set the public issuer and MCP URL as described in the [MCP guide](SDK.md#mcp--oauth-let-an-agent-manage-content-and-applications). Connect a standard client, complete browser consent, and call `cms_get_guidance` before using a content tool. Manage and revoke access through OAuth. See the [Mosaic CMS skill](../.agents/skills/mosaic-cms/SKILL.md) for publishing and site operations.

Technical identifiers are listed in [Naming](NAMING.md).
