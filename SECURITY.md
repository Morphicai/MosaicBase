# Security

Mosaic Base is preparing its first public alpha. There is no published stable support window or assertion that all dependency findings have been resolved. The current limitations and actual verification scope are tracked in [Public Build](docs/PUBLIC_BUILD_REQUIREMENTS.md), [authentication acceptance](docs/AUTH_ACCEPTANCE.md), and [deployment](docs/SELF_HOSTING.md).

Do not include credentials, tokens, private configuration, personal data or database contents in a public issue or pull request. GitHub Private Vulnerability Reporting is the selected private channel, but a read-only check on 2026-12-08 confirmed that it is **still disabled** for the now-public repository. This document does not claim that the channel is available. Until maintainers enable and verify it, reporters with an existing private maintainer channel may use that channel; sensitive findings must not be posted publicly. Enabling and verifying a usable private reporting path remains an open-source-readiness task.

An initial report can describe the affected version, component, minimal reproduction with synthetic data, expected boundary and observed impact. Provide only redacted logs. Do not test a deployment you do not control or have permission to assess.

Production must use its own persistent secrets and disable testing bypasses. Protect the Core and business-service internal ports; browser requests enter the configured site/admin origins and Gateway. An embedded entry being visible is not a business write grant. Keep application databases isolated, and preserve their migrations and data during upgrades.

Full cross-instance backup/recovery, official read-only demo acceptance, broader cloud-provider verification and a same-version release candidate remain separately tracked. Public source, Git tags and readable GHCR images do not close those items. Keeping a data volume across container recreation is not complete disaster recovery.
