# Repository provider

`@mosaic-base/repository-provider` is a Node.js package for Git hosting operations. The shared contract covers GitHub App installations, Gitea and GitLab; it has no database, framework, or deploy-target dependency.

```ts
import { createRepositoryProvider } from "@mosaic-base/repository-provider";

const provider = createRepositoryProvider("gitea", {
  baseUrl: "https://git.example.com",
  credential: async () => ({ kind: "access-token", token: await resolveSecret() }),
});

const namespace = await provider.getNamespace({ path: "team" });
const page = await provider.listRepositories(namespace.id);

// New hierarchical callers can add kind without changing existing ID/path calls.
const subgroup = await provider.getNamespace({ id: "42", kind: "subgroup" });
await provider.listRepositories(subgroup.id, 1, { id: subgroup.id, kind: "subgroup" });
```

Core publishes the provider-neutral onboarding catalog from `REPOSITORY_ONBOARDING_DESCRIPTORS` and
`RepositoryOnboardingRegistry`. The catalog is support metadata, not a list of configured connections.
Each selection is a closed `{ provider, strategy, options }` union; use
`assertRepositoryOnboardingSelection` at server boundaries so unknown options and secret-bearing fields
are rejected before a provider call. `skippedStages` uses only `REPOSITORY_ONBOARDING_STAGES`, allowing a
future provider to omit credential or namespace stages without inventing a secret reference or namespace.
`ProviderNamespace.kind`, `parentId` and `depth` are optional additive metadata. Deploy Keys remain the
first read-only clone credential implementation behind `ReleaseCredentialProvider`; other credential kinds
are metadata-only extension points and never expose secret material.

GitHub uses the same repository contract with an installation credential. Core obtains the
app ID, installation ID and private key through its Manifest onboarding flow; callers must not
replace them with a personal access token.

```ts
const provider = createRepositoryProvider("github", {
  baseUrl: "https://github.com",
  credential: async () => ({
    kind: "github-app",
    appId,
    installationId,
    privateKey: await resolveSecret(),
  }),
});
```

`convertGitHubAppManifest` exchanges the one-time creation code. The private key, optional
webhook secret and OAuth client secret must be persisted by the caller's secret manager. An
installation access token is derived server-side for GitHub API calls and is never sent to a
deployment supplier.

Use a supplier repository ID for subsequent operations. `createRepository` makes a private, empty repository and reports a name conflict explicitly. `readFileAtCommit` requires a full commit SHA. Deploy key registration accepts a public key and requests read-only access; callers can read it back by its supplier ID or reconcile by exact public key. Never treat an ambiguous not-found response as proof that a key has been revoked.

Mosaic Core supplies credentials, applies operator and namespace rules, and owns persistent grants and operation receipts. The deployment driver verifies the actual build target. Creating a repository does not copy template content or grant a deploy key automatically.

Run `pnpm --filter @mosaic-base/repository-provider test` for the shared supplier contract fixtures. The [acceptance record](../../openspec/changes/archive/2026-11-21-managed-repository-provider/verification.md) documents live Gitea and GitLab.com verification; those records are not GitHub App acceptance.

## Actual onboarding support matrix

| Provider | Strategy | Namespaces | First-version scope |
| --- | --- | --- | --- |
| github | `github-app-manifest` | `organization` only | GitHub.com only. GitHub Enterprise and personal (`user`) accounts are not supported. |
| gitea | `access-token` | `user`, `organization` | Token identity, bounded namespace discovery, version/permission negotiation. |
| gitlab | `access-token` | `user`, `group`, `subgroup` | Full `full_path`/`parent`/`depth` hierarchy, kind-aware dispatch for discover/bind and later branch, commit and manifest reads. |

GitHub onboarding targets one fixed API version (`GITHUB_API_VERSION`). Installation inspection reports the
version the server actually served; a server that reports a different version fails closed instead of being
silently reinterpreted. The integration is validated against GitHub.com only — GitHub Enterprise Server remains
an extension point.

Gitea and GitLab both start from the same `access-token` descriptor, but they are not interchangeable:
Gitea resolves namespaces through `/user` and `/orgs`, GitLab through `/user` and `/groups`, and GitLab
persists `full_path`, `parent` and `depth` so a bound repository is re-checked against its current kind on every
read. A GitLab `user` namespace never resolves through the group API.

Gitea user/organization and GitLab user/group/subgroup setup use a bounded read in each selected
namespace before READY. A readable empty namespace is valid. The directory declares the read-only
Deploy Key mechanism; the connection carries no assertion of write authority. The existing
repository-by-Target grant performs the actual key registration and verifies the read-back result.
