# Deployment control plane: delivering a client repository

For outsourcing teams handing over to a client: business applications are delivered as
repositories, while deployment capability is driven by the Mosaic Base control plane on the
client's infrastructure. Repository collaboration (PRs, issues, review) happens in the code
host's native UI — it is not implemented inside the platform.

For the four release source types and click-by-click instructions, see the
[application deployment guide and flowchart](DEPLOY_APPLICATION_GUIDE.md).

## Prerequisites on the client's side (what makes this delivery possible)

1. **Development and deployment use the client's infrastructure from day one.** Instance-level
   export is out of scope; developing on the contractor's own server and migrating afterwards is
   not a supported path.
2. The client provides Mosaic Base, a Coolify target, a code repository and a deployment
   environment (for example `prod`). Point the application domain at the provider's ingress.
   Private repositories on Gitea (the optional `forge` profile), GitLab.com and GitHub are verified.
   GitHub App Manifest onboarding, installation-scoped repository discovery and read-only Deploy
   Keys passed real organization acceptance on 2026-12-09, including a manual Coolify deployment
   to `healthy`. Public Git URLs and private repositories with manually registered Deploy Keys are
   also supported. See the [app deployment walkthrough](../deploy/README.md#app-deployment-optional)
   and [GitHub acceptance record](../openspec/changes/deployment-control-plane/verification.md#2026-12-09-github-私有仓真实部署).
3. A client contact with deployment rights triggers the deploy (there is no push-to-deploy yet —
   it is planned for the second phase). **The contractor needs no Mosaic account at any point.**
4. Schedule and retain off-host snapshots if the platform owns the data. The
   [snapshot script](../scripts/platform-backup.sh) can capture the Mosaic SQLite database and
   forge data directory when configured. It does not schedule itself or verify restoration.

The 2026-12-09 GitHub acceptance cleanup remains partial: the Coolify token lacked delete
permission, so application deletion returned `403`; the test application was stopped, but its
record and isolated project remain. The private GitHub repository remains as a fixture. The GitHub
App was uninstalled and deleted, its Deploy Key was revoked, and the organization policy was
restored to `Disabled`.

## Set up the delivery workspace

1. In **Delivery → Repositories**, connect GitHub, Gitea or GitLab and bind a repository.
   GitHub uses **Create GitHub App** followed by installation into the selected organization.
   Creation and installation are GitHub-to-browser redirects; non-production loopback callbacks
   are supported. Only enabled webhooks require a Core public API URL reachable by GitHub. Disable
   public webhooks on private networks to use explicit manual publishing instead.
   In **Application deployment → Configure application**, select the repository
   and branch, preview `mosaic.app.yaml`, then confirm. Mosaic creates or reuses
   the release source automatically. No deployment target is needed to register.
2. For a direct Git address or container image, use **Release sources** instead.
   For a private Git address, register the public Deploy Key on the repository
   before saving the source. In the registration form, choose **Saved release
   source** and import or paste `mosaic.app.yaml`.
3. Connect a deployment target. For Coolify, enter the API address, project UUID,
   server UUID, and token. Select an environment and target in the deployment
   dialog. An authorized operator can grant a managed repository read-only pull
   access to that target. An operator with deployment-only permissions can publish
   apps and environments for which they have an explicit deployment grant.

Open an application to see its most recent release attempt, the last verified healthy
version and corresponding runtime observation, and the Mosaic integration status
(if you can view applications). The latest attempt can fail while the previous
deployment remains available. Release history can be filtered by app, environment,
target, and result. Redeploying suggests the last target if it is still usable;
selecting a new target does not move the old target's resources or data.

Removing a deployment configuration also clears its directory entries that have never
been integrated. An active deployment or an approved or referenced service registration
blocks removal. Deployment history and the provider's running resources are retained;
teardown of those resources is a separate action.

For a managed Git source, start at **Delivery → Repositories**. A super administrator
registers the Gitea or GitLab connection, allowed organizations or groups, and assigned
operators. An operator creates a private empty repository or binds an existing one; initial
code is pushed with normal Git. In `mosaic.app.yaml`, declare
`source: { type: git-deploykey }` to use the selected branch and the bound repository's SSH address.
An explicit branch must match the selection. Updating the declaration keeps the registered branch;
deployments pull the branch and record the commit reported by the deployment target, which can differ
from the declaration preview commit. A registered key becomes verified
only when the intended target reports a successful build with a source revision. The
[managed repository verification log](../openspec/changes/archive/2026-11-21-managed-repository-provider/verification.md)
tracks which supplier and deployment combinations have been verified.

For automation, preview via `POST /system/deploy/apps/from-repository/preview`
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
release. The later official-SDK entry point is
`node scripts/verify-application-lifecycle-mcp.mjs`; use an isolated application/environment/domain
and protected `MOSAIC_TEST_*` inputs. Local fake/transport tests are not real GitHub or Coolify
acceptance. A promotional-page fixture must not replace the home page, and dev blog management and
anonymous public browsing are separate acceptance activities.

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
