# Current security boundaries

What the current implementation actually guarantees for identity, authorization and deployment —
not a claim that every deployment combination or dependency risk is solved. Report vulnerabilities
through the root [security policy](../SECURITY.md); pre-publication checks are in
[RELEASING](RELEASING.md).

## Entry points and identity

The default CMS deployment exposes only Portal and mosaic-admin to browsers; Core, optional Redis
and standalone business services sit on the internal network. That boundary depends on the real
[Compose file](../docker-compose.cms.yml) and the deployment network — application code cannot
stop an operator from exposing extra internal ports.

| Caller | Current boundary | Implementation or protocol |
| --- | --- | --- |
| Administrator | The console handles sessions through a BFF/HttpOnly cookie; Core verifies identity and the specific operation permission — hiding a menu item is not authorization | [unified auth guard](../packages/optimus-api/src/shared/guards/unified-auth.guard.ts), [admin README](../packages/mosaic-admin/README.md) |
| Client-side user | The platform verifies the session; resources declare their own project/directory policy, and business code still checks which data the user may act on | [auth architecture](AUTH_ARCHITECTURE.md), [Auth SDK](../packages/auth-sdk/README.md) |
| Standalone service | Each `serviceKey` uses a derived key; the receiver verifies service identity, enabled state and the required grant | [service identity](../packages/optimus-api/src/system/auth/service-token.service.ts), [service grant guard](../packages/optimus-api/src/shared/guards/service-grant.guard.ts) |
| Embedded admin page | A service-scoped short-lived admin identity with real-time introspection plus origin/window/handshake checks; business read/write permissions are still checked separately | [embed protocol](../packages/admin-embed/README.md), [Server SDK](../packages/server-sdk/README.md) |
| Anonymous visitor | Public configuration, published content and public media; draft previews and private media use a separate authorization path | [media](MEDIA.md), [content publication spec](../openspec/specs/content-publication/spec.md) |

Admin interfaces with no declared permission semantics deny by default; service capability
interfaces require an explicit grant. Gateway path reachability and the target application's
identity/business authorization are two separate checks — one never substitutes for the other.
Expiry also depends on each session and SDK cache contract: one verified instant read-back is not
a claim of zero-delay revocation for every consumer.

## Code and data isolation

Business applications own their databases and migrations and consume platform capabilities
through the SDK/HTTP. That convention needs separate database credentials, file permissions and
network isolation — the platform does not stop an operator from sharing a database or the master
key with another application.

The public Zone is same-origin with the main site and is not a security sandbox for untrusted
JavaScript. The opaque origin, CSP, handshake and short-lived identity constraints for third-party
admin iframes are specified by the embed protocol. iframe isolation does not mean arbitrary
third-party service code can run safely, nor that a complete module micro-frontend exists.

Only each sub-application's own derived identity secret is distributed — never the platform master
key. The service catalog holds no master key for issuing such identities, but the platform database
still contains users, sessions and encrypted credentials: "a full database leak would be harmless"
is not a claim we make.

## Key management

The unified key management store (group × key × per-environment value versions) is encrypted
server-side with AES-256-GCM (key from the `AUTH_SECRET_ENCRYPTION_KEY` environment variable) —
the same cipher family as identity credentials. Known differences, stated explicitly:

- **Server-side encryption, not end-to-end encryption (E2EE):** ciphertext and decryption capability
  both live on the server; operators with the master key can read plaintext. Database theft is
  mitigated by encrypted storage plus a protected key environment; browser-side E2EE (the server
  never sees plaintext) is out of scope.
- **Values are write-only:** no admin API, UI or audit record reads plaintext back — lists expose
  only names, per-environment value status, rotation time and similar metadata.
- **MVP rotation semantics:** changing a value appends a new version (history is kept), but values
  already injected into running environments do **not** expire automatically — they take effect
  when the consumer redeploys (manually triggered during the control-plane MVP). In a leak, every
  referencing consumer must be redeployed by hand; automatic propagation is phase two.
- **Reference resolution is an internal server-side SPI:** resolving `group/key` + environment
  happens only between services in the site, never over an HTTP route; every resolution (including
  failures) is audited without the value.

## Deployment control plane

- **Code-source credentials never pass through the provider:** the provider pulls private code
  exclusively through platform-generated deploy keys (the private key is injected via the
  provider's key vault, the public key registered on the code host). GitHub App private keys,
  GitLab tokens and other code-source credentials live only in write-only secret management and
  are absent from provider-side configuration.
- **GitHub permission detail:** automatic deploy-key issuance requires the GitHub App to hold
  **Administration:write** (repository management keys); webhook registration needs the matching
  admin permission. The App private key and webhook secret are handed back into secret management
  at App creation and never echoed in the UI or logs.
- **gitlab.com free-tier limits:** project/group access tokens require Premium; the free-tier main
  path is an OAuth application, with a PAT as fallback. A PAT is bound to a personal account
  (leave the person, lose the access), so organizations should use OAuth — see the
  [deployment manifest contract](DEPLOY_MANIFEST.md).
- **MVP secret rotation semantics (as in key management):** rotating a target token, deploy key or
  code-source credential means appending a version in secret management plus a manual redeploy of
  referencing consumers; automatic propagation is phase two. Target-token rotation is write-only —
  no API ever returns it.
- **Webhook signature verification is mandatory:** Gitea (HMAC-SHA256), GitHub
  (X-Hub-Signature-256) and GitLab (X-Gitlab-Token) are all compared in constant time; a missing or
  invalid signature is always rejected, never downgraded to "allow".
- **Exposure governance:** deployment exposes the service, and domains are declared per
  environment in the manifest; uniqueness is pre-checked per instance at registration, unapproved
  domain changes are never sent to the provider, and TLS terminates at the provider. The
  integration gate guards platform capability (introspection, authorization, routing) — it does not
  pretend to guard the exposure surface.

## Boundaries the operator maintains

1. Generate independent persistent secrets for the current configuration; never use documentation
   examples as production credentials. Configuration rules: [ENVIRONMENT](ENVIRONMENT.md).
2. Disable test authentication bypasses in production, set real origins and HTTPS, and restrict
   network access to Core, optional Redis and business ports.
3. Keep access control over the database, media, auth configuration and secrets; verify upgrades
   and container rebuilds against the real candidate.
4. Re-check dependency risk against the final install package and image, distinguishing default
   reachable paths, optional configuration and deferred modules — an advisory count is neither
   zeroed nor automatically equal to an exploitable vulnerability.
5. Verify anonymous, over-authorization, disabled and failure paths with test identities and
   separate temporary data; never run destructive acceptance against existing operational data.

## Capabilities not yet promised

Full cross-instance backup/restore, platform master-key rotation, multi-instance provider setting
sync, an arbitrary third-party code sandbox, all cloud auth/delivery paths and all database/CPU
combinations are not part of the currently verified default. The full client-side Zone user flow
and out-of-repository application delivery are tracked as T16/T17.

Current scope and acceptance basis: the
[overall status table](PUBLIC_BUILD_REQUIREMENTS.md) (Chinese) and
[AUTH_ACCEPTANCE](AUTH_ACCEPTANCE.md) (Chinese). The
[early security model](history/auth/designs/SECURITY_MODEL_2026-09-05.md) preserves that point in
time's attack tree and design trade-offs; it is not a current guarantee.
