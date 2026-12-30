# Gateway scope routing

This guide covers Gateway integration for service developers. [ARCHITECTURE](../ARCHITECTURE.md#3-gateway-routing-contract) describes the routing contract, authentication boundaries and service-to-service calls.

## The one-line version

A sub-application writes its local routes. The Gateway uses an approved `scope` to route API requests.

```text
local /list in the sub-application
       + platform scope=order
       = /api/order/list        (public API)
       = /admin/order/list      (admin API)
       = /internal/order/list   (service-to-service API)
```

For public pages, approve a Page Zone with a `pathPattern` such as `/marketing/*`. A domain can publish it at a different path or its own root. For example, `/marketing/invite` on the primary site and `/invite` on a mapped domain can both reach the same upstream page. The [entry guide](public-build/MOSAIC_APPLICATION_ENTRIES.md) shows how to approve a stable name and generate links to it.

## The four entries

| Entry | Path | Who can call it | What the sub-application declares |
| --- | --- | --- | --- |
| Public Page | Approved primary path pattern or published domain mount. Legacy scope-only pages use `/{scope}/*`. | Public visitors and signed-in users | Page controller or Zone application |
| Public API | `/api/{scope}/*` | Anonymous external callers or customer users | `@AllowAnonymous("external")` / `@ClientUserAuth()` |
| Admin | `/admin/{scope}/*` | Admin users | `@Perm` / `@PermResource` |
| Internal | `/internal/{scope}/*` | Business services and platform probes | `@ServiceAuth()` plus `@RequireGrant`, or an internal anonymous basic endpoint |

The same local path must declare its semantics separately for each entry. `/create` may have an admin version and a service version; one of them being anonymous never makes the other public.

## Admin governance surface

The admin console's `/services` page provides discovery/registration, run state, declaration adjudication, install retry, Gateway rollback and events. Reads require `platform:service:read`, writes require `platform:service:write`. Built-in core services are marked as such, managed by deployment configuration, and cannot be rewritten from the UI.

A successful health check does not mean the declaration pull succeeded; a failed pull keeps the last valid declaration and shows when it failed. Trust level and service grants are adjudicated by the platform — a service's self-declaration never changes them. Changes to entry shape, path prefix or primary permissions require review; non-sensitive copy such as names can be updated directly.

Keys and scopes are lowercase slugs of at most 50 characters. When editing, omitting the entry permission keeps the current value while an explicit `null` clears it; a non-empty `permCodes` is the union of entry permissions — an invalid empty array or an empty permission string is not a way to express "no setting". A failed edit keeps your input and locks during the write, so a late poll cannot overwrite a newer snapshot. Rollback reports clearly when there is no history, restores the versioned target when there is, and the restored routing still has to be verified with a real request.

HTTP forwarding isolates cookies per plane: admin and internal never forward browser cookies; page and public API keep applicable client access and application cookies while stripping platform admin, embed, client-refresh and pending-association credentials. Upstreams cannot set platform session cookies, and admin/internal never pass a sub-service `Set-Cookie` back to a browser. Platform Auth has its own entries and does not travel through these business routes — client refresh is handled by platform Auth. Application-owned cookies should use their own names and an appropriate `Path`, never borrowing platform-reserved names.

Platform probes and declaration pulls reach an existing scope through the Internal Gateway with platform internal identity; after the Gateway authorizes, it strips that entry credential and injects a signed context into the business service. Direct infrastructure requests without a scope carry no platform internal credential — the single exception is Core's own health probe when both the key and the address match protected deployment configuration. These infrastructure pulls reject redirects, so a sub-application must never rely on a redirect to receive platform credentials.

## Integration steps

### 1. Write local controller routes

```ts
@Controller()
export class OrderController {
  @Get("list")
  @ClientUserAuth()
  list() {}
}
```

Admin endpoints follow the same pattern:

```ts
@Controller("admin")
@PermResource("order-service:order")
export class OrderAdminController {
  @Get("list")
  list() {}
}
```

Service-to-service write endpoints must declare the capability they call:

```ts
@Controller("rewards")
export class RewardController {
  @Post("grant")
  @ServiceAuth()
  @RequireGrant("points:grant")
  grant() {}
}
```

### 2. Expose an application manifest

Serve `GET /.well-known/mosaic-manifest` at the fixed discovery path. A V2 declaration describes proposed page, asset and API entries. The administrator approves their integration and permissions. The platform records the declaration version, fingerprint, failure status and history. See the [V2 declaration examples](../examples/application-declarations/README.md).

### 3. Approve page entries and scope-based targets

In service governance, the administrator confirms the application's key and internal URL, approves entries and permissions, and sets trust level and grants. A V2 Page Zone can have a path pattern and approved name without an API scope. Its upstream target and `basePath` come from the approved entry. Use the domain mapping editor to configure additional public mounts.

For scope-based services, the administrator assigns the unique scope and the target with its optional `basePath` for each exposed plane.

The platform versions `gatewayTargets` and keeps the previous configuration. Use the protected Gateway rollback operation to restore it. Published domain mappings have their own version and rollback.

## Authentication and security

- `external anonymous` is allowed only on the Public plane; `internal anonymous` only on the Internal plane, and only for health, metrics, manifest and discovery endpoints.
- The Gateway injects a signed `plane/scope/audience/requestId/traceparent` context upstream. A client that sends the same headers itself is not trusted.
- The target service decides admin permission codes, customer data scope, service grants and business idempotency. Hiding a menu or button never replaces a backend guard.
- A service token's `sub` is always the calling service itself, with `iss/sub/aud/iat/exp/jti`; the SDK accepts no arbitrary `serviceKey` impersonation parameter.
- Business ports are never exposed to the public network in production. Even if one were reachable by accident, the business service boundary rejects any request without a valid Gateway context.

## First-party, second-party, third-party boundaries

- **First-party**: services maintained by the same platform team still go through the Gateway and the Service Client. Trust level only supplies default grants — it is not "owns every capability".
- **Second-party**: services maintained by a separate team use the same scope/manifest/Service Client contract. Database and business-domain boundaries stay independent, and the platform authorizes only through explicit grants.
- **Third-party (planned)**: source code only — the platform audits, builds, injects dedicated keys and deploys. No platform master key is delivered, and neither platform databases nor public business ports are available to them. Third-party sandboxing and egress limits are specified separately and do not change the Gateway contract.

## Failure behavior

- Unknown scope: the Gateway returns 404 and never tries another service.
- Disabled scope or unreachable target: fail-closed, returning a correlatable error and `requestId`.
- New local route on an existing scope: automatically reachable after the target service republishes — no per-route platform configuration.
- Target service errors: callers see only the uniform error shape and `requestId`. Internal addresses, stacks, tokens and full request bodies never enter default logs.
