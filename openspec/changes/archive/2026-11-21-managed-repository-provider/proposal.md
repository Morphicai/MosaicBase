# Proposal

## Why

Mosaic can deploy from a configured Git source, but operators cannot manage Gitea and GitLab repositories and their pull grants through the same workflow. A managed repository needs its own identity, scopes, and grant lifecycle before it becomes a release source.

## What Changes

- Add a server-side TypeScript supplier package, with Gitea and GitLab adapters that share a repository and read-only Deploy Key contract.
- Add Core management for scoped connections, managed repositories, recoverable repository operations, and per-target pull grants. Use existing encrypted secret storage.
- Let the existing deployment control plane resolve a pull grant by managed repository and selected target. Show repository state, grants, and applications in Admin.
- Accept native Git pushes from developers or separate scaffolding tools. Template generation, remote deletion, membership management, OAuth onboarding, and guaranteed commit-pinned builds are separate work.

## Capabilities

### New Capabilities

- `managed-repository-access`: repository management and scoped deployment pull grants across Git suppliers.

### Modified Capabilities

## Impact

- New workspace package `@mosaic-base/repository-provider` and Core build integration.
- Core API, portable database migrations, existing `SecretsService`, deployment source selection, and Admin delivery workspace.
- Real supplier verification needs independent Gitea and GitLab.com test scopes; deployment and rotation also require an operational local Coolify target.
