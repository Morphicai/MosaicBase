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
| Administrator | The console handles sessions through a BFF/HttpOnly cookie; Core verifies identity and the specific operation permission — hiding a menu item is not authorization | [unified auth guard](../packages/core/src/shared/guards/unified-auth.guard.ts), [admin README](../packages/mosaic-admin/README.md) |
| Client-side user | The platform verifies the session; resources declare their own project/directory policy, and business code still checks which data the user may act on | [auth architecture](AUTH_ARCHITECTURE.md), [Auth SDK](../packages/auth-sdk/README.md) |
| Standalone service | Each `serviceKey` uses a derived key; the receiver verifies service identity, enabled state and the required grant | [service identity](../packages/core/src/system/auth/service-token.service.ts), [service grant guard](../packages/core/src/shared/guards/service-grant.guard.ts) |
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
- **Onboarding secrets bypass MCP entirely:** access tokens and Target credentials are submitted
  by the administrator directly to a short-lived Core form. The URL contains a 256-bit one-time
  ticket; Core stores only its SHA-256 hash and binds it to the flow, action, actor, strategy,
  instance and expiry. Submission requires the exact enrollment `Origin` and a synchronizer CSRF token.
  The form uses `Referrer-Policy: strict-origin` so browsers can send `Origin` with the POST
  while excluding the ticket path from `Referer`. Callback and redirect responses use `no-referrer`.
  All enrollment responses use `Cache-Control: no-store`. The return URL is restricted to the
  registered origin. The strict setup schema rejects secret-shaped MCP fields.
- **Secret references are setup-only receipts:** Core writes and resolves values through the
  internal `SecretEnrollmentStore` SPI, whose first adapter is `SecretsService`. Only controlled
  Core callers can resolve a receipt for its exact flow and credential kind. Setup receipts may
  contain opaque `secretRef` values and states, never plaintext; ordinary connection/Target
  lifecycle responses and MCP audit records do not expose those references or values. Replacing
  the adapter does not add an MCP read, export or arbitrary secret-write surface.
- **GitHub Manifest credentials remain server-side:** creation and installation use distinct
  high-entropy states. Core exchanges the one-time Manifest code and writes the private key,
  client secret and optional webhook secret through the internal SPI before installation. The
  common flow records `CREDENTIAL_STORED` and then the second `WAITING_EXTERNAL_AUTHORIZATION`;
  installation checks the App, organization, installation identity and required permissions.
  A persistence failure is unconfirmed and is not automatically retried. An identical confirmed
  callback replay only recovers the original safe redirect, while changed parameters conflict.
  Manual mode stores no webhook secret and remains usable without push-to-deploy. These are local
  contract controls, not a claim of fresh acceptance against a real GitHub organization.
- **Rotation is manual:** target-token rotation writes a new stored value without returning it.
  Updating a runtime secret requires a manual redeploy of its consumers. Automatic propagation is
  phase two.
- **Provider egress is policy-controlled:** every repository-provider and Target onboarding call
  goes through the shared `RemoteEndpointPolicy`. It canonicalizes the base URL and rejects
  userinfo, query, fragment, control characters, non-HTTP(S) schemes and redirects. Production
  requires HTTPS with system-trusted certificates; plain HTTP and loopback are only admitted by an
  explicit development exception that refuses to construct under `NODE_ENV=production`. Loopback,
  link-local (including cloud metadata), multicast, unspecified and reserved ranges are always
  blocked. Private ranges are denied unless the deployment allowlists a specific CIDR through
  protected configuration. Non-standard ports are denied unless the deployment grants the exact
  instance `hostname:port` pair; a grant for one host or port never opens another, and it never
  relaxes the scheme, TLS, address or DNS checks. DNS answers are checked on every request and the
  socket re-checks the connected peer address, which closes the rebinding window between validation
  and connection. The policy is injected by the deployment; it is not part of any descriptor options
  schema, so an Agent cannot disable it, and a caller-supplied transport never replaces it. Failures
  return stable codes without the upstream body, credential or resolved address.
- **Setup scopes are independent of deployment scopes:** bootstrap Management actions require
  OAuth `platform:deploy:bootstrap`, current bootstrap permission and current super-admin status.
  Deploy write has one setup exception. Binding requires current deploy write permission, a
  current connection operator assignment and an explicit, currently accessible namespace.
  Missing and invisible resources share `SETUP_RESOURCE_NOT_FOUND`. A bind never grants app,
  environment or Target access. A browser ticket issued through MCP also checks its original
  OAuth grant, client, actor and current identity when used.
- **Setup errors use stable codes and bounded details:** insufficient OAuth scope, current access
  denial, invalid input, stale catalog, command conflict and flow conflict have distinct codes.
  `SETUP_RATE_LIMITED` carries a positive integer `retryAfter` in seconds, capped at 300.
  `SETUP_OUTCOME_UNCONFIRMED` calls for recovery with the original command and, if necessary,
  governed reconciliation. Error details may include a request ID, flow ID, revision, state
  and retryability. Supplier bodies, headers, stack traces, URLs and secrets stay out of replies.
- **Setup budgets are shared by Core replicas:** counters use database-backed, hashed keys and
  one-minute windows. Applicable actor, OAuth client, flow and instance buckets are charged
  atomically. Each new bind charges actor, client and instance together. Current authorization
  and input validation precede command recovery, and only admitted new commands charge the
  command's budget. A replay that requires a fresh provider read, such as revalidating a bind,
  uses the discovery budget. Ticket issuance has a separate budget. Browser requests are also
  limited by their direct socket peer and, for issued tickets, by ticket hash. A confirmed
  callback replay skips the execution budget. A provider's 429 is surfaced without automatic retry.
- **Setup audit records use a field whitelist:** MCP and callback records link via the current
  request ID, with the originating MCP request ID on browser callbacks when available.
  Records include applicable actor, OAuth client/grant, command and flow IDs, resource and
  instance identifiers, action, revision, state transition and stable outcome. Limits, refusals
  and revocations are auditable. Options, operator lists, base URLs, ticket or callback values,
  credential references, secret values and upstream payloads are excluded. Audit storage failure
  emits a fixed warning and leaves the business outcome available for recovery.
- **Webhook scope:** the code has signature validators for Gitea, GitHub and GitLab. GitHub App
  installation security events can disable a revoked connection after signature and installation
  checks. Manual mode is supported, and no onboarding path enables automatic push-to-deploy.
- **Exposure governance:** deployment exposes the service, and domains are declared per
  environment in the manifest. Uniqueness is checked at registration; the first deployment uses
  its registered domains and later additions wait for approval. TLS terminates at the provider. The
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
