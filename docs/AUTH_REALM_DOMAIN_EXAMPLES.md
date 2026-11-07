# Realm and Identity Domain configuration examples

A **Realm** is an application's login entry point and method list (it carries a scalar
`applicationKey` that assigns it to an application, defaulting to `client-app`). An **Identity
Domain** is the unique-ownership scope for account identifiers. The names below are arbitrary
administrator choices — nothing here implies built-in regions or user segmentation.

All endpoints are Core routes under the `/api` global prefix and require a super-admin session.

## Two Realms sharing one account directory

1. Create the directory:

   ```sh
   POST /api/auth/control/identity-domains
   { "domainKey": "shared-users", "name": "Shared user directory" }
   ```

   Note the returned `identityDomainId`.

2. Create both Realms with that same `identityDomainId`. `applicationKey` defaults to
   `client-app`:

   ```sh
   POST /api/auth/control/realms
   { "realmKey": "storefront", "name": "Storefront", "identityDomainId": "<id>" }

   POST /api/auth/control/realms
   { "realmKey": "members", "name": "Members", "identityDomainId": "<id>" }
   ```

3. Publish the ready methods you need. The publish call takes the method's `connectionId`:

   ```sh
   POST /api/auth/control/realms/:realmKey/connections
   { "connectionId": "<id>", "enabled": true, "isDefault": false, "displayOrder": 10 }
   ```

   Adjust ordering, licensing and the default entry later through
   `POST /api/auth/control/realms/:realmKey/connections/:connectionKey`. Pausing new sign-ins
   versus ending existing sessions is an explicit intent on that call —
   `sessionAction: "pause" | "revoke"` — so unpublishing is never treated as revoking every
   session.

Each Realm's `public-config` returns only the methods that are published, enabled **and** ready
for that Realm. Within `shared-users` an email, phone or username still has exactly one formal
owner regardless of which Realm is used. Which business resources a session can reach is decided
by the resource's own Realm/Domain policy, not by this configuration.

## Two Realms with separate account directories

Create a second Domain, `project-users`, and point a third Realm `project` at it. Even when a
user of `project` verifies the same email as a `storefront` user, the two `userId` values are
never linked just because the strings match — each Domain has its own unique-index scope.
Data isolation between tenants additionally requires resource authorization and data-layer
partitioning.

Creating a Domain or a Realm exposes no login method by itself: publication is always explicit.
`GET /api/auth/realms/:realmKey/public-config` returns a 404 for an unknown or disabled Realm
(and for a Realm that is not on the client `client-jit` lane) and an empty method list when
nothing ready has been published. A method whose email/SMS delivery is not ready must not be
published as an available login.

## The admin application entry

A Realm owned by `admin-app` has the same structure as a client Realm; the difference is the
capability references on the application row (the admin completion policy hands out a one-time
ticket instead of a client session). Methods never carry an application scalar: the same method
can be published by Realms of different applications, and the unified chain decides ownership from
`transaction.applicationKey ∈ the method's published application set`, fail-closed.

See [Admin SSO](AUTH_ADMIN_SSO.md) for the admin flow and
[Client authentication architecture](AUTH_ARCHITECTURE.md) for the model behind these objects.
