# Security notes for deployers and users

Mosaic Base is still preparing its first public alpha; there is no released support window yet.
This page describes the responsibilities and limits of the current default combination — planned
features are never written as shipped promises.

## What the platform handles

| Area | Current behaviour |
| --- | --- |
| Admin access | The server verifies administrator identity, role and the specific operation permission; a hidden menu is never the only defence |
| Content and media | Anonymous endpoints expose only published content and public files; draft previews and private media require authorization |
| User identity | The platform manages users and sessions, external providers supply login assertions, and business code still checks its own data permissions |
| Service integration | Registered services use scoped identities and capability grants; enable/disable affects Gateway access; embedded admin uses short-lived identities |
| Data ownership | Standalone applications keep their own databases and migrations and use platform capabilities through the API/SDK |

## What the deployer handles

Production needs independent secrets, real HTTPS/origins, internal port isolation, controlled
access to database and media, and upgrades plus risk review for the version you actually run. The
default install combination and steps are in [SELF_HOSTING](SELF_HOSTING.md).

The public Zone is same-origin with the main site: only integrate applications you trust and have
reviewed. iframe isolation never substitutes for reviewing a service's code, network and data
permissions. The platform does not automatically create an isolated database for arbitrary
business code, and it does not guarantee isolation when the deployment is misconfigured.

## Limits to know before using it

- Full cross-instance backup/restore is not delivered; keeping volumes across a rebuild only proves
  that specific persistence scenario.
- Cloud login, SMS/email delivery and extra database/storage combinations are accepted per real
  configuration — do not infer broad availability from an example or the existence of an interface.
- The platform does not promise an arbitrary third-party code sandbox, full end-to-end audit
  coverage, that every dependency vulnerability is fixed, or that permission revocation reaches
  every cached consumer with zero delay.
- The partner, marketing, order and AI-translation businesses are deferred and not currently open
  by default; early designs such as benefit issuance are not product guarantees today.

Implementation detail: [SECURITY_MODEL](SECURITY_MODEL.md). Feature scope:
[overall status table](PUBLIC_BUILD_REQUIREMENTS.md) (Chinese). To report a security issue, follow
the [security policy](../SECURITY.md) with scrubbed information — maintainers still need to
establish and verify a private reporting channel before public distribution.

The [2026-09-05 security notes](history/auth/designs/SECURITY_FOR_CUSTOMERS_2026-09-05.md) are
kept as historical design background and must not be used as a promise for the current version.
