# Deployment control plane: delivering a client repository

For outsourcing teams handing over to a client: business applications are delivered as
repositories, while deployment capability is driven by the Mosaic Base control plane on the
client's infrastructure. Repository collaboration (PRs, issues, review) happens in the code
host's native UI — it is not implemented inside the platform.

## Prerequisites on the client's side (what makes this delivery possible)

1. **Development and deployment use the client's infrastructure from day one.** Instance-level
   export is out of scope; developing on the contractor's own server and migrating afterwards is
   not a supported path.
2. The client provides Mosaic Base, a Coolify target, a code repository and a deployment
   environment (for example `prod`). Point the application domain at the provider's ingress.
   The verified private-repository path uses Gitea (the optional `forge` profile); a generic URL
   or manually registered Deploy Key can be configured. Native GitHub App and GitLab onboarding
   are pending. See the [app deployment walkthrough](../deploy/README.md#app-deployment-optional).
3. A client contact with deployment rights triggers the deploy (there is no push-to-deploy yet —
   it is planned for the second phase). **The contractor needs no Mosaic account at any point.**
4. Schedule and retain off-host snapshots if the platform owns the data. The
   [snapshot script](../scripts/platform-backup.sh) can capture the Mosaic SQLite database and
   forge data directory when configured. It does not schedule itself or verify restoration.

## What the contractor delivers

1. The repository and its commit history, pushed to the client's code host.
2. A `mosaic.app.yaml` declaration at the repository root — contract in
   [mosaic.app.yaml deployment manifest](DEPLOY_MANIFEST.md). The declaration never stores a
   plaintext secret; `secret`-kind values are filled in per environment by a client administrator
   in the platform's secret management.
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
  [manifest's approval rules](DEPLOY_MANIFEST.md#declaration-diff-and-integration-re-approval)
  for the changes the current gate evaluates.
- An operator needs deployment read access and `deploy:{env}:{app}` in the console. Integration
  decisions require `platform:deploy:approve`. The contractor can receive a failure summary from
  the client without holding platform credentials.
- Secret values are delivered through platform secret management (injected at deploy time). The
  contractor never passes production credentials through repositories, chats or tickets.
