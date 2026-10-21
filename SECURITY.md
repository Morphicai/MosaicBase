# Security

Mosaic Base is preparing its first public alpha. There is no published stable support window or assertion that all dependency findings have been resolved. The current limitations and actual verification scope are tracked in [Public Build](docs/PUBLIC_BUILD_REQUIREMENTS.md), [authentication acceptance](docs/AUTH_ACCEPTANCE.md), and [deployment](docs/SELF_HOSTING.md).

Do not include credentials, tokens, private configuration, personal data or database contents in a public issue or pull request. For a security finding, contact the Morphix maintainer who provided your repository or deployment access through your existing private channel. The repository is currently private; an unauthenticated public vulnerability-reporting endpoint has not been established. GitHub Private Vulnerability Reporting is the selected channel — it is only available for public repositories, so it will be enabled and verified the day the repository becomes public; until then this document does not claim it is available, and the existing private channel remains the only reporting path.

An initial report can describe the affected version, component, minimal reproduction with synthetic data, expected boundary and observed impact. Provide only redacted logs. Do not test a deployment you do not control or have permission to assess.

Production must use its own persistent secrets and disable testing bypasses. Protect the Core and business-service internal ports; browser requests enter the configured site/admin origins and Gateway. An embedded entry being visible is not a business write grant. Keep application databases isolated, and preserve their migrations and data during upgrades.

Full cross-instance backup/recovery, public HTTPS deployment, broader cloud-provider verification and a same-version release candidate remain separately tracked. Keeping a data volume across container recreation is not complete disaster recovery.
