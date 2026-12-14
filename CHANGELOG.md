# Changelog

## v1.2.0 — 2026-12-14

- Deploy applications from managed repositories through Coolify. Admin and MCP cover repository access, application registration, deployment and explicit Portal approval.
- Use the bundled Blog after Setup. The single image includes the public site, Admin and content PostgreSQL. Standalone site packaging and shared native files reduce the image footprint.
- Follow the shorter [quick start](README.md), [self-hosting guide](docs/SELF_HOSTING.md) and [application delivery guide](docs/DEPLOY_APPLICATION_GUIDE.md).

GitHub and Gitea delivery were verified in their recorded environments. GitLab live acceptance and the official read-only demo are tracked separately.

## 2026-12-09 candidate notes

Git tags `v1.0.0` through `v1.1.10` and corresponding GHCR image tags exist, but GitHub Releases
and the same-version A-01–A-12 Public Build acceptance are still incomplete. Main has advanced
beyond `v1.1.10`. This section describes the v1.2.0 release-candidate source baseline; it is not
a reconstruction of per-tag release notes and does not turn a tag, image smoke test or first-phase
verification into full release acceptance.

The built-in content MCP now exposes read-only blog categories, blog article drafting, revision,
archiving and publication, and site configuration reads, updates and language-impact previews
through the existing generic content tools. It adds generic record actions and runtime guidance,
publishes a versioned, read-only `mosaic-cms` Skill through MCP Resources, and extends OAuth with
site read/write scopes without silently expanding older grants. The change is synced to the main
specifications and archived after its recorded acceptance.

The repository provider now supports GitHub App Manifest onboarding and installation-scoped
private repositories. Core securely stores App credentials, derives installation tokens
server-side, verifies webhooks and installation revocation, and issues read-only Deploy Keys for
the existing Coolify orchestration. Admin provides a same-origin, super-admin-only Manifest BFF
and creation/installation UI. A real GitHub organization private repository was registered and
manually deployed to Coolify, with the deployed commit SHA and healthy service verified. This is
GitHub Provider acceptance, not completion of the broader Deployment MCP or push-to-deploy work.

Three defects found during that live run are fixed: the GitHub App migration filename now survives
the production TypeScript build, installation identity is derived through
`/installation/repositories` while retaining the credential's installation ID, and empty
repositories are detected from `default_branch` rather than GitHub's unreliable `size=0` value.

Mosaic Base is an application platform; CMS is its first built-in application. The copyright holder is Morphix and owned source code is licensed under MIT. Owned packages now use `@mosaic-base/*`, with `mosaic-base` at the root. Existing CLI commands, Optimus SDK exports and runtime protocol identifiers remain tracked in the [technical naming guide](docs/NAMING.md).

Implemented and independently verified: simple Setup, personal account and administrator access, article/category publication and authorized preview, real local media with public/private access, general site branding/SEO/languages, managed translations consumed through public API and SDK in SSR/CSR, authentication administration, and service governance/delegated embedded administration.

The Portal consumes verified platform SDKs. An independent application owns its SQLite database and migrations and demonstrates actual public-page/API publication, controlled administration, permission denial and persistence across a process restart. The application-development Skill has been exercised by generating and registering another application through the real platform.

The default site includes bilingual developer documentation with typed SDK examples and optional Mosaic editorial sources published through the CMS. Documentation distinguishes current installation and supported features from historical design material, future Zone user workflows, and external application/package delivery. Public npm packages are not published. GHCR image tags are publicly readable, but their availability does not replace the full release acceptance.

Production Docker clean installation and persistence have also been independently verified on earlier accepted baselines. Current release work includes source/dependency security follow-up, a verified private reporting channel, same-version clean-install acceptance and an official read-only demonstration. Public source, tags, images and the development experience site are separate evidence and are not combined into a completed Public Build claim.

The 2026-12-08 public-status correction records that the source repository and GHCR images are
publicly readable, while GitHub Releases, public npm packages and the accepted official read-only
demo remain absent. Deployment MCP remains incomplete. The GitHub acceptance Coolify
application and isolated project have been deleted and independently read back as absent;
the private repository remains as a fixture. Single-image resource/performance items
9.1–9.6 plus full acceptance items 12.1–12.5 remain open.

Deferred: AI translation until Agent infrastructure, full cross-instance backup/recovery, partner/marketing/order businesses, and module microfrontends. See the [current state](docs/public-build/CURRENT_STATE.md) for evidence and limits; no claim is made for untested database/CPU/cloud combinations.
