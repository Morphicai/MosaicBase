# Third-party service onboarding

Use this guide when handing an L2 business service to an **external vendor or outsourcing team**. First- and second-party (internal team) integration follows the L2 checklist in [ARCHITECTURE](../ARCHITECTURE.md) instead; its constraints are looser.

The underlying rule: **boundaries come from runtime authorization and data isolation.** Open source code being visible does not grant platform permissions. Integration consumes public contracts only — it never depends on patching Core or sharing a database.

## What to hand over

| Deliverable | Notes |
| --- | --- |
| `@mosaic-base/server-sdk` | Identity introspection plus service-token issue/verify. Zero third-party dependencies; installs standalone |
| `@mosaic-base/admin-embed` | The [admin embed protocol](../packages/admin-embed/README.md): identity, language/theme sync and renewal |
| Service catalog registration spec | The fields they report: `key` / `name` / `baseUrl` / `healthPath` / `metricsPath` / `scope` (assigned by the platform) / `menuTitle` / `permCode` |
| **That service's derived key** | **Delivered once, out of band** — never through the repository and never as plaintext in chat. See below |
| Integration environment account | A redacted dataset — **not production data** |
| Contract documentation | Request/response shape of `/auth/introspect`, plus the list of grants they were given |

## What never to leave your hands

- **The master key `SERVICE_TOKEN_SECRET`** — holding it means being able to issue identity for **any** service. Platform-proprietary, never delivered in any circumstance.
- **Dependence on platform core changes or other services' internals** — L2 consumes L1 over HTTP/API; it requires no Core patch and no reads of other businesses' tables. Public source and runtime permission are different boundaries.
- **A platform database connection** — third-party services access managed content through HTTP. For any data they store directly, they use their own database instance.
- **Unredacted production data** — development and testing always use redacted samples.

## How the keys are delivered

The platform holds the master key; each service's signing key is derived with `HKDF-SHA256(master key, serviceKey)`. What you hand over is the **derived result**, never the master key.

Derivation happens inside a protected platform process that can read the master key, and the result goes straight into a protected Secret Store or a permission-restricted one-time delivery file. It never goes to stdout, an agent log, the repository or chat. The recipient configures it through their own Secret Store or visual environment editor and injects it at runtime with `mx-env run`; the master key never leaves the platform process (see [environment](ENVIRONMENT.md) for the tool).

The recipient sets the value as their own `SERVICE_IDENTITY_SECRET` and pins `MOSAIC_SERVICE_KEY=<platform-assigned key>`. That is enough to self-issue tokens with a no-argument `getServiceToken()`; the call target is only a `getServiceToken(audience)` parameter and can never change `sub`.

**The guarantee:** even if this derived key leaks completely, the attacker can impersonate **exactly one service**. Derivation is one-way — the master key cannot be reverse-engineered, and no other service's key can be derived from it. When the platform verifies a token it re-derives the key from the `sub` the token claims, so tampering with `sub` makes verification use the impersonated service's key and fail.

> The platform stores no derived keys. Nothing in the service catalog table can issue a token, so a leak of that table does not compromise service identities.

## Onboarding checklist

Before marking a service `enabled`, confirm every item:

- [ ] `trustLevel` is set to `third-party` (admin creation and discovery entries use `third-party` explicitly; a direct Core registration still defaults to `first-party` and must be changed)
- [ ] `grants` are minimal and explicit. Third-party defaults to empty — every grant is granted deliberately, with the reason recorded
- [ ] Any database the service connects to directly uses its own instance
- [ ] The service exposes `/health` and `/metrics-lite` (probed through the Internal plane)
- [ ] The admin page handshakes through `@mosaic-base/admin-embed`, validating `baseOrigin` and the parent window source. Second/third-party uses an opaque sandbox; API calls carry the service's limited identity explicitly and never rely on cookies or the parent page's DOM
- [ ] The service exposes `GET /.well-known/mosaic-manifest`, declaring its pages, routes and permission resources. The platform pulls it after registration — the vendor never calls a platform registration API
- [ ] The manifest declares permissions only in its own namespace and does not list full business routes. Platform-ruled fields (`trustLevel`, `grants`, `key`, `baseUrl`) never take effect from a service's own claim
- [ ] Browser pages use approved Page Zones or an approved legacy scope route. Public and admin APIs use their registered Gateway entries. Business ports stay private.
- [ ] The deployment location is settled: image delivery, **platform-side deployment** (recommended), or another arrangement confirmed in writing
- [ ] Integration uses the redacted dataset
- [ ] A closed-loop verification script has been delivered (model: `packages/partner-service/scripts/verify-closed-loop.mjs`)

## Application-owned content

Register the application through its declaration URL and request the grants it needs. On PostgreSQL, Core binds the content scope to the application's declaration registration. The application keeps that registration when disabled.

Send requests from the application backend to `/api/manage/content/self/models` on Core with its own service Bearer token. The following paths are relative to that base.

| Operation | HTTP | Service grant |
| --- | --- | --- |
| Read the model and definition revision | `GET /{modelKey}` | Any one of the three grants below |
| Submit a model candidate | `POST /{modelKey}/declarations` with `version` and `definition` | `content-model:define` |
| List or read records | `GET /{modelKey}/records?state=all` or `GET /{modelKey}/records/{recordKey}` | `content-record:read` |
| Create or update records | `POST /{modelKey}/records` or `PUT /{modelKey}/records/{recordKey}` | `content-record:write` |

An authorized administrator enables the candidate in **Content Models**. Keep the model private for submissions such as activity interest. New multi-record entries are hidden by default, so use `state=hidden` or `state=all` for the operations list. Create with `expectedDefinitionRevision` and a `values` patch containing `shared` and optional `localized` fields. Update with the definition revision and the current record's `expectedRevision`. On a revision conflict, reload the record before applying changes.

The application backend checks who may submit, view or update records and which status transitions are valid. Core checks the application's grants and scope, validates content against the enabled definition, and stores it. The app uses the same API from its storefront submission handler and its admin backend.

## Acceptance criterion

Architecture gives you a clean test: **stop their service.**

Expected result:

- that business's public endpoints return 502
- the admin menu entry loads a failed iframe
- the service status page shows `inactive`
- **everything else keeps working normally**

If the main site degrades too, someone crossed a boundary — most likely a direct platform database connection or an edit to a shared table.

## Common misconceptions

**"Trust level equals business importance"** — no. It expresses how much the **code provider** is trusted. A first-party service can handle core payments and a third-party service can run a campaign page. Do not tune the level by business criticality.

**"A service token lets me call platform APIs"** — no. The token only proves *who* you are; what you may do comes from the `grants` in the service catalog, read fresh on every call. Adjusting authorization takes effect immediately, without waiting for an old token to expire.

**"Forwarding an admin token escalates privileges"** — no. Grants belong to the **service** and are a completely separate system from user permission codes. An admin token sent to a `@RequireGrant` endpoint does not even pass service-token verification.

**"The application layer forbids cross-business JOINs, so the data is safe"** — meaningless against an untrusted code provider: with a connection they can read the whole database. The only reliable boundary is **a connection that cannot reach anyone else's tables**, which is why the separate-database item above is a hard constraint, not a suggestion.
