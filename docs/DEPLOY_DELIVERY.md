# Deployment control plane: delivering a client repository

For outsourcing teams handing over to a client: business applications are delivered as
repositories, while deployment capability is driven by the Mosaic Base control plane on the
client's infrastructure. Repository collaboration (PRs, issues, review) happens in the code
host's native UI — it is not implemented inside the platform.

## Prerequisites on the client's side (what makes this delivery possible)

1. **Development and deployment use the client's infrastructure from day one.** Instance-level
   export is out of scope; developing on the contractor's own server and migrating afterwards is
   not a supported path.
2. The client provides: a host running Mosaic Base (CMS Compose, optionally with the `forge`
   profile), a code repository (the client's GitHub/GitLab organization, or the built-in Gitea
   repository), DNS pointing the application domain's A record at that host, and one deployment
   environment (for example `prod`).
3. A client contact with deployment rights triggers the deploy (there is no push-to-deploy yet —
   it is planned for the second phase). **The contractor needs no Mosaic account at any point.**
4. Platform self-backup is enabled (scheduled snapshots of the Mosaic database and the forge data
   directory), so delivery assets do not disappear with a single machine failure — see
   `scripts/platform-backup.sh`.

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

Full build logs, container logs and rollback are **deep links into the provider console**
(deployment exposes the service; TLS belongs to the provider). Final troubleshooting happens on
the provider side — the failure summary only answers "one look and I know where it broke".

## Governance boundary (contractor's view)

- Integration approval is performed by client administrators: only changes to declared platform
  capabilities (grants) and domains re-trigger approval; day-to-day iteration never waits for one.
- Authorization on the client's side is scoped per `environment × application`
  (`deploy:{env}:{app}`); the contractor receives failure summaries and holds no platform
  credentials.
- Secret values are delivered through platform secret management (injected at deploy time). The
  contractor never passes production credentials through repositories, chats or tickets.
