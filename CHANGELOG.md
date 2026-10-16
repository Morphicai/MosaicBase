# Changelog

## Unreleased — v0.1.0-alpha target

Mosaic Base is an application platform; CMS is its first built-in application. The copyright holder is Morphix and owned source code is licensed under MIT. Owned packages now use `@mosaic-base/*`, with `mosaic-base` at the root. Existing CLI commands, Optimus SDK exports and runtime protocol identifiers remain tracked in the [technical naming guide](docs/NAMING.md).

Implemented and independently verified: simple Setup, personal account and administrator access, article/category publication and authorized preview, real local media with public/private access, general site branding/SEO/languages, managed translations consumed through public API and SDK in SSR/CSR, authentication administration, and service governance/delegated embedded administration.

The Portal consumes verified platform SDKs. An independent application owns its SQLite database and migrations and demonstrates actual public-page/API publication, controlled administration, permission denial and persistence across a process restart. The application-development Skill has been exercised by generating and registering another application through the real platform.

The reference site includes bilingual developer documentation with typed SDK examples and optional Mosaic editorial sources published through the CMS. Documentation distinguishes current installation and supported features from historical design material, future Zone user workflows, and external application/package delivery. Public npm packages and released container tags are not assumed.

Production Docker clean installation and persistence have also been independently verified. Current release work includes source/dependency security review, public distribution materials, a same-version candidate, and a public read-only demonstration. These entries are not release notes for an already published tag or image.

Deferred: AI translation until Agent infrastructure, full cross-instance backup/recovery, partner/marketing/order businesses, and module microfrontends. See the [current state](docs/public-build/CURRENT_STATE.md) for evidence and limits; no claim is made for untested database/CPU/cloud combinations.
