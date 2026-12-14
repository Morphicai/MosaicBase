# Application delivery reference

The client provides a Mosaic Base instance and a Coolify target. The developer pushes the application to the client's Git host. The client operates deployment permissions and approvals in Mosaic.

## Set up the delivery workspace

1. Connect a code host under **Delivery → Repositories** and bind the repository. GitHub uses a GitHub App. Gitea and GitLab use access tokens in the protected setup page.
2. Commit [`mosaic.app.yaml`](DEPLOY_MANIFEST.md) at the repository root. In **Applications → Register application**, pick the branch and confirm the preview. Use the Git address or image path for an application delivered outside managed repositories.
3. Connect Coolify with its API URL, token, project UUID and server UUID. Grant the managed repository read-only pull access for this target. Populate environment values and secrets in Mosaic.
4. Submit the deployment from Admin or MCP. Check the actual build revision and health, then approve integration and Portal routes if the app uses them. An external Git push updates the branch. Deploy it explicitly, syncing a changed manifest first.

For the Chinese operator steps, see [application deployment](DEPLOY_APPLICATION_GUIDE.md). A self-hosted repository or target on a non-standard port needs an exact `host:port` grant in `REMOTE_ENDPOINT_ALLOWED_PORTS` and a Core restart. See [endpoint policy](SECURITY_MODEL.md#deployment-control-plane).

HTTP paths below are relative to Core's `/api`. Preview via `POST /system/deploy/apps/from-repository/preview`
with `repositoryId` (the Mosaic binding ID) and `branch`. Confirm at
`POST /system/deploy/apps/from-repository` with those fields and `expectedCommitSha`
from the preview. If the branch moves, preview again before confirming. Use
`GET /system/deploy/apps/{appId}/pull-access?targetId={targetId}` to inspect the
recorded grant state for that target; Core verifies the key when publishing.

The same governed workflow is available through the unified `/mcp` deployment tools after OAuth
discovery, DCR, PKCE and explicit deployment Consent. Prepare the repository connection/operator
namespace, active Target, required secrets and `deploy:{env}:{app}` role first. A submission
requires a lowercase UUID `commandId` plus the current `manifestDigest`; Core persists the attempt
before supplier submission and returns without waiting for the build. If the supplier response or
MCP connection is interrupted, call `deploy_get_deployment` with the original `commandId` (or the
returned deployment id). Do **not** blindly retry with a new command: `queued`, `submitting` and
`unknown` do not prove that the supplier rejected the action. Reusing the same command with the
same fingerprint rereads the original attempt; changed parameters return
`DEPLOYMENT_COMMAND_REUSED`, while a different command cannot bypass an active release.

Application status separates target-scoped latest attempts and last healthy deployments from the
environment-scoped integration summary. Runtime controls never approve integration or create a
release. See the [MCP guide](SDK.md#mcp--oauth-let-an-agent-manage-content-and-applications) for tool details and approvals.

## Repository Provider onboarding acceptance

Private GitHub delivery was verified in Morphix dev. Private Gitea delivery through Coolify and Portal was verified in an isolated local environment. GitLab live acceptance is tracked separately. See the [supplier verification record](../openspec/changes/archive/2026-12-14-add-repository-provider-onboarding-mcp/verification.md) and [remaining acceptance](../openspec/changes/archive/2026-12-14-add-repository-provider-onboarding-mcp/remaining-acceptance.md).

For maintainer checks, run the [onboarding verifier](../scripts/verify-repository-provider-onboarding-mcp.mjs) against an isolated environment or use the [lifecycle verifier](../scripts/verify-application-lifecycle-mcp.mjs) for deployment. Use a separate repository, target and domain, and keep test credentials in the protected test environment. Inspect each script for input variables and fixture modes.

## What the contractor delivers

1. The repository and its commit history, pushed to the client's code host.
2. A `mosaic.app.yaml` declaration at the repository root — contract in
   [mosaic.app.yaml deployment manifest](DEPLOY_MANIFEST.md). The declaration never stores a
   plaintext secret; `secret`-kind values are filled in per environment by a client administrator
   in the platform's secret management. Open **Secrets → Manage environments** to add the
   environment ID used in the deployment declaration. A new instance starts with `default`.
   In the secret group, expand the key and set or update the value for that environment.
3. The application's own persistence plan (its own database, or SQLite plus declared volumes) —
   it must not depend on platform business tables.

## Deploying and debugging (failure summary)

When a build fails, the deployment record provides the **tail of the failing stage** (not the full
log). Typical debugging paths:

| Summary signature | Common cause | Action |
| --- | --- | --- |
| `npm ERR! code ELIFECYCLE` or a dependency-install error | Broken dependency declaration or lockfile | Fix dependencies and re-trigger the deploy |
| Build command exits non-zero | The build pack does not match the project shape | Check the declared `build.pack` (dockerfile / nixpacks / static …) |
| Health check fails after startup | Wrong `healthCheck` path or `port` declaration | Verify service reachability, then redeploy |
| Source checkout fails | The deploy key is not registered on the code host, or the repository URL/branch is wrong | A client administrator adds the public key on the code host; check the `source` declaration |
| `deploy_grant_repository_target` returns `REMOTE_REJECTED` on GitHub.com | The organization disables Deploy keys, so GitHub rejects the registration with 422 | An organization owner enables Deploy keys under Organization settings, then repeat the grant |

Each deployment has its own record. Its failed build summary remains available after reload
when the provider returns build logs. Use the provider console link in the record for full build
logs or rollback. The [real Coolify replay](../openspec/changes/deployment-control-plane/verification.md#2026-11-18-真实供应商复验先-api后后台)
confirmed that a build failure leaves the previous version reachable and that reopening the
deployment record keeps the summary and the link to the exact failed build.

## Governance boundary (contractor's view)

- Client administrators approve integration. See the
  [manifest's approval rules](DEPLOY_MANIFEST.md#deployment-and-application-approval)
  for the changes the current gate evaluates.
- An operator needs deployment read access and `deploy:{env}:{app}` in the console. Integration
  decisions require `platform:deploy:approve`. The contractor can receive a failure summary from
  the client without holding platform credentials.
- Secret values are delivered through platform secret management (injected at deploy time). The
  contractor never passes production credentials through repositories, chats or tickets.
