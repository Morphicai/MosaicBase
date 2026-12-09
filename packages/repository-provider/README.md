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
```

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
