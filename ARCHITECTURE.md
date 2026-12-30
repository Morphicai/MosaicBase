# Mosaic Base Architecture

> Last updated: 2026-11-07. This document is the written entry point to the architecture as it is
> implemented today; the visual topology lives in [`docs/history/ARCHITECTURE.html`](docs/history/ARCHITECTURE.html)
> and the hand-drawn overview in the [README](README.md). For the current implementation state run
> `openspec list`. If you are new, start with the [README](README.md) and the
> [glossary](docs/GLOSSARY.md).

Mosaic Shell is a standalone micro-frontend provider and assembler; HTTP and storage are optional
capabilities, and applications obtain the domain SDK they need by capability name. The reference
site lives in `packages/default-site`; the Portal lives in `packages/portal` and is
server-side entry only; the admin console owns MF modules and each application's browser/Node
mapping. Design boundaries are recorded in the
[headless capability foundation change](openspec/changes/archive/2026-10-17-headless-capability-foundation/design.md);
current integration is described in the [application guide](docs/APPLICATIONS.md).

Competitor and external architecture references are kept in
`docs/history/research/COMPETITOR_REFERENCE_RESEARCH.md`. External products are only layering
references or Provider candidates; they never change the Gateway, Manifest, Permission and data
boundaries defined here.

## 1. Overall topology

```text
                        ┌────────────── Browser ──────────────┐
                        │                                    │
                 C-site pages / API                    Admin console
                        │                                    │
                        ▼                                    ▼
             ┌────────────────────┐                ┌────────────────────┐
             │ Portal + site  L0  │                │ mosaic-admin  L0   │
             │ server entry + SSR │                │ console pages/BFF  │
             └─────────┬──────────┘                └─────────┬──────────┘
                       │ /api/*, /scope/*                    │ BFF → /admin/*, /api/*
                       └───────────────┬─────────────────────┘
                                       ▼
                        ┌───────────────────────────────────┐
                        │ mosaic-core  L1                    │
                        │ Gateway + platform capabilities    │
                        │ scope/target, C-site auth, perms,  │
                        │ access logs                        │
                        └───────┬───────────────┬────────────┘
                                │               │
                  Public/Admin/Internal     platform
                                │           capabilities
                                ▼               ▼
             ┌──────────────────────┐   ┌──────────────────────┐
             │ L2 business services │   │ platform DB/storage/ │
             │ Notes, standalone    │   │ logs — L1 source of  │
             │ apps, registered     │   │ truth                │
             │ services             │   └──────────────────────┘
             └──────────┬───────────┘
                        │ only through the Internal Plane + Service Client
                        ▼
             ┌──────────────────────┐
             │ other L2 services or │
             │ platform capabilities│
             └──────────────────────┘

  Business service ports are reachable only on the internal network. Browsers, Next and
  service-to-service calls never treat a business host/port as an entry point.
```

The default CMS composition is Core + Portal + Default Site + mosaic-admin, with database, auth state and media on
persistent volumes; Redis is optional; business services are separate processes started on demand.
Order/marketing/partner call examples in this document describe
the integration contract; they do not mean those deferred businesses are open by default. Public
documentation and package entry points: the [SDK guide](docs/SDK.md).

## 2. What each layer does and what it depends on

The developer invocation entry point [`@mosaic-base/cli`](packages/cli/README.md) lives in
`packages/cli` and ships as one Node ESM package with generic Gateway API commands and
convenient Auth modules. The flow is: development agent → CLI → the current dev Gateway →
platform/business services. The CLI imports no business entities, bypasses no guards and never
talks to business ports directly. Short-lived Cookie/Bearer sessions for each actor under the same
target/origin are stored in a private local file; reports print the real HTTP status, business
code, requestId and redacted data. Choosing calls and judging business results is the agent's job —
the CLI creates no environments, orchestrates no fixed acceptance scenarios and is not wired into
CI. Design boundaries:
[`docs/history/cli/OPTIMUS_CLI_DESIGN.md`](docs/history/cli/OPTIMUS_CLI_DESIGN.md).

The CLI's JSON request templates resolve environment variable references in-process; credentials
never go into a template. Google Plan/Apply runs through the existing control-plane API. After a
real OAuth authorization completes in the browser, `session import-browser` reads the platform
cookie for the current Gateway from a normal local Chrome profile, verifies it against the platform
session endpoint and stores it for the actor. Browser cookies are never the CLI's identity
decision; a failed import never overwrites an existing actor, and the CLI never accepts cookies for
Google sites. The path from configuration to a usable setup:
[`packages/cli/GOOGLE_SETUP.md`](packages/cli/GOOGLE_SETUP.md).

### L0 — access and rendering

Members: `default-site` (the platform default site), `shell` (headless MF host),
`mosaic-portal` (server-side Portal only), `mosaic-admin`, Zone apps and controlled admin iframes;
Module/wujie/native runtime
shapes are delivered by their own changes — the existence of a protocol never means it is
implemented.

Responsibilities: applications own pages, SSR and interaction; Shell loads capabilities from the registry projection pinned for the request or document and injects request/storage context; Portal proxies same-origin APIs and Zones; the admin
BFF constrains console calls. Menu and button visibility in the UI layer is not authorization.

L0 stores no business facts, decides no business permissions and selects no business service
host/port.

Dependencies on L1:

- `mosaic-portal` (Portal) provides API/Zone/Cookie and renderer integration only; `default-site` owns
  pages, SSR/SEO and language rules and consumes the selected MF through Shell. The production Compose stack runs a separate renderer service. Portal can embed the renderer in development or with explicit opt-in. The Zone catalog returns
  `key/pathPattern` only — never internal addresses.
- `mosaic-admin` builds console entry points from the service catalog; menu and button visibility
  is experience optimization only.
- Login state travels through the existing HttpOnly cookie/admin identity; the Auth MF adapts to
  protocol and identity changes and receives the selected instance explicitly. Zone is a separate
  document/runtime; Portal renews at the writable boundary of GET/HEAD documents, and the Gateway
  never hands refresh/admin cookies to business services.
- The default deployment serves Node MF artifacts from Core's private network and only browser
  artifacts from the public site; initial deployment mappings never overwrite an administrator's
  saved choices, and secrets are distributed per service and never stored in MF forms.

Request-level responsibilities (single owner each):

| Concern | Owner | Note |
| --- | --- | --- |
| Route decision (who serves this request) | Portal, then Core Gateway re-check | one shared pattern engine in `@mosaic-base/common` |
| Route data (which routes exist) | service catalog (admin-managed `pathPattern` rows) | enable/disable is a data change |
| Page rendering | `default-site` + registered zone apps | unclaimed traffic falls to the default site |
| Session renewal | Portal (apps only verify the cookie) | GET/HEAD document boundary |
| Capabilities | Core + MF contracts (capability names) | rendering app is interchangeable per name |

Platform-reserved routes dispatch to their platform handlers. API paths go to Core or a Gateway
plane, the default renderer provides the primary home, sign-in, profile and localized 404, and Mosaic
Admin hosts its own embedded application surface. Core maintains the versioned MF registry and
immutable artifacts. Portal serves public Browser assets from `/mf/<digest>/`; Core serves Node
assets via its private asset route. Shell (`@mosaic-base/shell`) assembles capabilities inside
each consumer. `packages/default-site` is the default page renderer.

L0 has no compile-time dependency on L2. The approved directory defines a new L2 application's
page patterns and API scopes. The application handles its own local business routes.

### L1 — platform capabilities

Core members: `mosaic-core` (platform controllers + Gateway), the service catalog, the MF capability registry, users/roles/permissions, authentication introspection, logging/errors, storage and the
generic SDK.

L1 keeps the service catalog as the source of truth. It resolves pages from the public host and
path, and API requests from the plane and scope. It recognizes the five identity claims (§4),
issues and verifies identity, injects Gateway context, and emits requestId/traceparent, access
logs, security audit records and Gateway errors.

L1 routes requests to business services. Each business service owns its controllers, authorization
rules and data access.

### L2 — business domain services

L2 includes the Notes reference, Commerce's order service and other applications registered
under the integration contract. Each application owns its data and business capabilities.

Responsibilities: declare local routes with Nest controllers; declare console permissions with
`@Perm`/`@PermResource`; declare C-site user authentication with `@ClientUserAuth`; declare
service-to-service calls with `@ServiceAuth` + `@RequireGrant`; and decide data scope, idempotency,
business rules and accounting facts inside its own database and domain model.

L2 depends on L1's SDK/protocols. It does not connect to other business databases, does not access
other services' ports and never calls `/auth/introspect` raw.

## 3. Gateway routing contract

Sub-applications own their local routes. The platform approves page entries, API scopes and
upstream targets in the service catalog.

| External entry | Target resolution | Example | Path the target service receives |
|---|---|---|---|
| Public Page | Approved page pattern and published host mapping | `/marketing/invite` on the primary site or `https://campaign.example.com/invite` with a root mount | `basePath + /invite` |
| Public API | `publicApi + scope` | `/api/order/list` | `/list` |
| Admin | `admin + scope` | `/admin/order/products` | `/admin/products` |
| Internal | `internal + scope` | `/internal/order/health` | `/health` |

Page Zones use `pathPattern` for directory routing and can have independent public mounts on mapped
domains. A stable entry name resolves through the catalog. `mosaic://` addresses the primary home,
`mosaic://shop/orders` resolves the named Shop entry, and `/orders` resolves within the active
mount. The resolver verifies that each returned URL routes back to the intended entry. Menu
bindings carry the entry's record ID. Portal and Gateway deny direct public access to
`/_apps/{appKey}/{entryKey}`, a logical root that can be allocated to a mapped-only entry.

V2 page declarations describe routing independently of signing scope. The signed page context uses a scope configured in the directory, a valid
single-segment logical root, or the fallback value `zone`. Legacy pages without a Zone can still
use an approved `/{scope}/*` where supported. Gateway injects the page-mount context after stripping
caller-supplied routing headers. Mapped site identity and transaction return validation are separate
from the page routing decision. A mapped login origin has its own HTTPS registration, application,
realm and method/path-scoped API grant. Its session cookie is host-only.

Each API plane and scope resolves to at most one target. The target service answers for its own
local routes, including 404 for unknown routes.

Service catalog fields relevant to the Gateway

- `pathPattern`, page entry name and visibility describe a Page Zone. Published domain mappings define its additional public mounts.
- `scope` identifies scope-based targets. It is independent of a Page Zone's public path.
- `gateway_targets` maps `page/publicApi/admin/internal` to `{serviceKey, basePath}`.
- `gateway_config_version` — incremented on every scope/target change.
- `gateway_config_revision` — fingerprint of the current configuration.
- `gateway_config_previous` — the most recent platform configuration; rollback must call the
  protected rollback API.

The legacy `api_path_prefixes` column survives only as a migration artifact and is never read at
runtime. The applications' controllers define their business routes. See the
[application entries guide](docs/public-build/MOSAIC_APPLICATION_ENTRIES.md) for declaration,
approval and navigation examples.

## 4. Authentication and authorization boundaries

### C-site authentication (current implementation)

The platform's C-site Auth Core currently runs inside `mosaic-core` and owns realms/domains,
integrations, connections, the identity directory and revocable sessions. Providers only supply
proof for the current authentication; business foreign keys reference the stable user UUID. Better
Auth is an independent provider microservice, Auth0 and Supabase use their own adapters, and
Google-style providers come from the provider catalog — the console offers no direct source
configuration for them.

`public-config` returns the paths a project has published and can execute, uniformly using
form/redirect/custom-ui. Adapters own fields, steps, directory and authentication; the platform
owns security admission, account ownership and publishing. Probing never performs a login and a
test login is never a precondition for publishing. The core Auth SDK has no browser dependency;
the React UI puts the input tab on top and the redirect icons below, SSR uses a per-request cookie
with `no-store`, and the business client-sdk carries no authentication.

Current boundaries: [authentication architecture](docs/AUTH_ARCHITECTURE.md); unique keys and
verification states: [account identifier model](docs/AUTH_ACCOUNT_IDENTIFIER_MODEL.md),
[two-provider login flows](docs/AUTH_TWO_PROVIDER_LOGIN_FLOWS.md); ownership is abstracted as
[RCAM](docs/AUTH_RCAM_MODEL.md). Cloud authorizations, deliveries and cross-provider proof
comparisons that were never executed are recorded separately in the
[acceptance guide](docs/AUTH_ACCEPTANCE.md).

### Gateway and resource authorization

| Entry declaration | Identity | What the Gateway does | What the target service must still do |
|---|---|---|---|
| `@AllowAnonymous("external")` | external anonymous | allows Public Page/Public API only | rate limiting, input validation, response allowlist |
| `@AllowAnonymous("internal")` | internal anonymous | allows Internal Plane/internal calls only | verify the signed context; health/metrics/manifest/discovery only |
| `@ClientUserAuth()` | C-site user | allows Public Plane only | verify the user token and the user's own data scope |
| `@Perm`/`@PermResource` | console user | allows Admin Plane only | enforce the concrete three-part permission code and business data scope |
| `@ServiceAuth()` + `@RequireGrant` | service identity | allows Internal Plane only | verify the service token audience and the target grant |

The Gateway performs entry identity typing and scope routing only; it never replaces L2's
fine-grained authorization. Hiding a menu or button is not a backend guard — directly requesting a
hidden URL must still return 403.

The Gateway generates and signs a `plane/scope/audience/requestId/traceparent` context. Target
services trust only a valid signature and never a client-forged header of the same name. Service
tokens bind `iss/sub/aud/iat/exp/jti`: a service may use only its own fixed `serviceKey` and its
own derived key, and can never turn itself into another service through parameters.

## 5. Manifest and route declarations

```ts
@Controller()
export class OrderController {
  @Get("list")
  @ClientUserAuth()
  list() {}
}
```

Core reads the versioned declaration at `/.well-known/mosaic-manifest` from the private application
origin. If publication is approved, Portal exposes the public description separately at
`/.well-known/mosaic/apps/{key}.json`. V2 can declare page and
asset patterns, scoped APIs, management entries, health checks, permission definitions, grant
requests and MF references. Optional `sdkRequirements` is discovery metadata. Core records the
observed candidate and its fingerprint, and installs approved entries against an explicit
installation and revision. Domain mappings, site identity, trusted ESMApp execution, platform
grants, and MF selection have separate approvals.

Commerce approves its fixed API and administration capabilities independently of the Shop and
Checkout instances. The signature scope remains stable when the public mount moves. A return URL is
validated against its currently authorized destination. The operations workbench projects the
existing directory, domain, probe, deployment and registry records. See the
[application integration and lifecycle guide](docs/APPLICATIONS.md).

## 6. Service-to-service calls

```ts
await serviceClient.call({
  targetServiceKey: "points-service",
  scope: "points",
  path: "/grant",
  method: "POST",
  body: { uid, amount },
  idempotencyKey: rewardEventId,
});
```

The Service Client actually requests `/internal/points/grant` and owns token audience, timeout,
requestId, traceparent, error normalization and the idempotency key. Non-idempotent write requests
are never retried automatically. A service receives only its own derived key; the platform master
key stays in L1, and the target service decides from the grant whether to allow the call.

## 7. Production deployment invariants

1. In the default CMS, Portal and mosaic-admin/BFF receive browser requests and then call
   Core/Gateway; an optional reverse proxy fronts those entry points. Business services are never
   directly exposed to the site. The legacy Caddy example's consolidated entry does not make it a
   required process of the default CMS.
2. `mosaic-portal` sends only API/Zone requests to the Gateway and never returns business target
   addresses to the browser.
3. L2 service ports are not published to the public network; even if a port were accidentally
   reachable, the production boundary still rejects requests without a valid Gateway context.
4. Disabling a service stops forwarding for its entire scope; traffic never falls back to another
   service.
5. All services emit structured stdout logs; tokens, passwords, full request bodies and sensitive
   user fields are redacted by default.

## 8. Dependency matrix

| Caller | Allowed dependencies | Forbidden dependencies |
|---|---|---|
| L0 | L1 Gateway/catalog/authentication/permission protocols | L2 host/port, L2 entities, business authorization decisions |
| L1 Gateway | L1 service catalog and generic components | L2 entities, L2 business rules, a complete business route table |
| L2 → L1 | `@mosaic-base/server-sdk`, `@mosaic-base/platform-client`, Internal Plane | raw HTTP introspection, the platform master key |
| L2 → L2 | Service Client, Internal Plane, domain events | direct ports, direct databases, cross-domain SQL joins |

## 9. Current implementation boundaries

Implemented today: the Gateway module, scope targets, the four entry planes, graded anonymity, the
Service Client, the production boundary for service ports, Next/Embed entry consolidation, and real
multi-process routing verification for order/partner/marketing (the Caddy entry shape retired with
the old deployment and remains history only). A standalone Gateway process, mTLS/asymmetric
context, a centralized log store and third-party source sandboxes are future evolution; none of
them change this routing contract.
