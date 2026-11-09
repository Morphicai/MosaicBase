# @mosaic-base/server-sdk

A thin server-side wrapper for calling Mosaic Base. The package name is `@mosaic-base/server-sdk`; the existing Optimus export names are still the running contract and their migration is tracked in [technical identifiers](../../docs/NAMING.md). The capabilities themselves remain HTTP APIs — the SDK only standardizes requests, caching and the way service tokens are issued.

Where the workspace build comes from and how SDKs divide the work is in the [SDK entry point](../../docs/SDK.md). Portal's `/docs/sdk/server` carries the current Chinese and English examples. This package runs on the server only: never put derived secrets or service-identity issuance code in a browser.

## Introspecting a user identity

```ts
const sdk = new OptimusServerSdk({
  baseUrl: process.env.OPTIMUS_API_URL!,
});

const identity = await sdk.introspect(userToken, "client");
const canManage = await sdk.hasPerm(adminToken, "marketing-service:activity:read");
```

## Identity of an embedded admin page

The admin console issues a 120-second, service-scoped identity. A backend that receives it must pin its own `serviceKey` and dedicated derived secret, and hold the `auth:introspect` grant. `sdk.introspect(token, "admin")` uses that key as the audience by default; other targets, a disabled catalog entry or a missing entry permission all return `inactive`, and an entry permission is never a business write permission.

An introspection result can contain `embed` (`ownerKey`/`serviceKey`/`scope`/`trustLevel`) and `expiresAt` (Unix seconds). The cache never outlives the identity itself and defaults to 60 seconds; set `cacheTtlMs: 0` when permission revocation or deactivation must be confirmed on every call, otherwise changes are delayed by up to one cache TTL. A runnable example is [mosaic-service](../../examples/mosaic-service/README.md), and the browser side is [admin-embed](../admin-embed/README.md).

## Service identity

A service signs short-lived tokens locally at startup with **its own derived secret**, then verifies them through the platform's `/auth/introspect`. The platform master secret is never distributed; keep secrets out of code, databases and logs:

```ts
const sdk = new OptimusServerSdk({
  baseUrl: process.env.OPTIMUS_API_URL!,
  serviceKey: "marketing-service",
  serviceIdentitySecret: process.env.SERVICE_IDENTITY_SECRET!,
  serviceTokenExpiresIn: "5m",
});

// The argument is the target audience, not the issuer; `sub` is always the calling service.
const token = sdk.getServiceToken("points-service");
const identity = await sdk.verifyServiceToken(token);
if (!identity.active) throw new Error("invalid service token or service is offline");
```

`serviceKey` must be the key this process is registered under in the service catalog — the SDK never accepts a caller-supplied one. `getServiceToken(audience)` only names the target service. Platform introspection also checks that the calling service is `enabled`, so tokens that have not expired still fail once the service goes offline. `getServiceToken()` returns the token **without** the `Bearer ` prefix; add it when you build the header:

```text
Authorization: Bearer <token>
```

Service identity is one of three parallel identity kinds alongside admin and client user identities. A service token says *which service* is calling: it carries no user permissions and does not replace a user token for delegated calls.

## Service-to-service calls

```ts
const client = new OptimusServiceClient({
  gatewayUrl: process.env.OPTIMUS_GATEWAY_URL!,
  sdk,
});

await client.call({
  targetServiceKey: "points-service",
  scope: "points",
  path: "/grant",
  method: "POST",
  body: { uid: "u1", amount: 10 },
  idempotencyKey: "reward-event-123",
});
```

That call reaches only `/internal/points/grant`; it neither exposes nor accepts the business service's host or port. `scope` and `targetServiceKey` must be lowercase slugs, `path` must be a safe local absolute path, and retrying a write requires an `idempotencyKey`.

## Verify

```sh
pnpm --filter @mosaic-base/server-sdk build
pnpm --filter @mosaic-base/server-sdk test
```
