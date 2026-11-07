# Authentication and authorization (UnifiedAuthGuard)

`UnifiedAuthGuard` is registered globally in `app.module.ts`, so every endpoint passes through it.
It first resolves the **authentication mode** (who is calling); in `ADMIN` mode it then resolves
the **permission code** (what this caller may do).

The Gateway in front of Core authenticates the request and admits it to a routing plane
(`page` / `publicApi` / `admin` / `internal`), then signs a request context and forwards to the
target service. **Authorization is enforced in the target service**: permission codes, data scope
and grants are checked here, not at the Gateway. The Gateway's own job is authentication and plane
admission only.

The guard runs after `InitializationGuard`, which blocks endpoints until the system is
initialized — see [Initialization guard](../../../INITIALIZATION_GUARD.md).

## 1. Authentication modes (choose one)

Declare the mode with a decorator from `src/shared/decorators/auth-mode.decorator.ts`; with no
declaration the mode is `ADMIN`.

| Decorator | Mode | Credential |
| --- | --- | --- |
| `@AdminAuth()` | Administrator (default) | Administrator JWT via `Authorization: Bearer <jwt>` |
| `@ClientUserAuth()` | Customer-facing user | `clientAccessToken` HttpOnly cookie, or the same token sent as a Bearer token |
| `@AnonymousAuth(mode)` | Anonymous | None — but the source must be explicit: `'external'` or `'internal'` |
| `@ServiceAuth()` | Service identity | Service token; capabilities come from `@RequireGrant` |

**Customer users are JWT, not signatures.** `handleClientUserMode` takes the Bearer header or the
`clientAccessToken` cookie and verifies it through `ClientUserService.verifyTokenDetails()`; no
signing logic is involved. (An earlier HMAC header scheme — `client-uid` / `client-sign` /
`client-timestamp` plus `CLIENT_USER_SIGN_KEY` — has been deleted; `@ClientUserAuth()` always uses
the platform session.)

Every `@ClientUserAuth()` resource must also declare
`@RequireClientResource({ realmKeys, identityDomainKeys, minimumStrength })`. The guard checks
Realm, identity domain and authentication strength against the server-side session record; a
missing resource policy, a realm/domain mismatch or insufficient strength is rejected. Sessions
issued today always carry strength `1` — strength `2` can only be issued after the planned step-up
verification. Generic "current account" operations may use `realmKeys: ["*"]` and
`identityDomainKeys: ["*"]`, but the service must still verify ownership against the session's own
realm/domain; concrete business resources should list their actual allowed scope.

Anonymous routes must state their source. External anonymous (`'external'`) is admitted only on the
public planes — a Gateway context on the `admin` or `internal` plane is refused. Internal anonymous
(`'internal'`) requires a valid signed Gateway context on the internal plane, or the shared
`OPTIMUS_INTERNAL_CALL_SECRET` presented in `x-optimus-internal-secret`, or a loopback peer when
`NODE_ENV` is not `production`. A request carrying the Gateway marker without a verifiable context
is rejected.

**Service mode** only answers "which service are you": an unrecognizable token is `401`, and an
endpoint that declares no grant is `403` with a logged error — the same fail-closed stance as an
unannotated admin endpoint. Grants are re-read from the service catalog by `ServiceGrantGuard` on
every call. The two guards deliberately verify the token independently: `ServiceGrantGuard` is also
used for direct service-to-service calls that bypass the Gateway, so neither side may assume the
other already authenticated.

## 2. Permission codes: ADMIN mode is fail-closed

**This is the rule people trip over.** Since 2026-08-24, an ADMIN-mode endpoint that declares none
of the decorators below is rejected with `403` ("route does not declare permission semantics") —
it is not allowed through. Forgetting a declaration must produce an error, never a silent pass.

| Decorator | Meaning | When to use |
| --- | --- | --- |
| `@Perm("namespace:resource:action")` | Requires this exact permission code | Override on a method when the derived action would be wrong (for example a query implemented as `POST`) |
| `@PermResource("namespace:resource")` | Declares the resource for the controller; the action is derived from the HTTP method (`GET` → `read`, everything else → `write`) | The default for controllers — one class-level declaration covers the whole controller |
| `@AllowNoPerm()` | Login required, no code check | Self-service endpoints that only touch the caller's own data |
| `@RequireSuperAdmin()` | Super administrators only | Dangerous operations: wiping data, direct balance edits, pure debugging endpoints |

Permission codes are the same strings the Admin menu uses (`op_sys_role_menu.permission_code`).
Decorators work at class and method level, and **method level wins**. User permission codes are
preloaded during `validateUser` — the guard does not query the database again.

> ⚠️ `@AllowNoPerm()` is evaluated **before** the super-admin check, so putting it on a method
> overrides a class-level `@Perm`. A historical `database-backup` controller carried
> `@AllowNoPerm` everywhere while its comments claimed "super admins only", which let any signed-in
> account pull a full database backup. Think before adding it.

### Why it flipped to fail-closed

An audit found several ADMIN endpoints riding the old "no `@Perm` means allow" default: changing
credit balances, wiping data, reading full order lists — none had a permission code. A missing
declaration should be a bug report, not an opening.

## 3. Writing a new endpoint

```typescript
@Controller("biz/example")
@PermResource("platform:example")          // class level: default requirement for the controller
export class ExampleController {

    @Get("list")                           // inherits the class-level requirement → platform:example:read
    async list() {}

    @Post("dangerous")
    @RequireSuperAdmin()                   // method level overrides: this one is dangerous
    async dangerous() {}

    @Get("public-stats")
    @AnonymousAuth("external")             // switches auth mode; permission codes no longer apply
    async publicStats() {}
}
```

A customer-facing endpoint:

```typescript
@Get("me")
@ClientUserAuth()
@RequireClientResource({ realmKeys: ["*"], identityDomainKeys: ["*"], minimumStrength: 1 })
async me(@Req() req) {
    const userId = req.clientUser?.userId;
}
```

A service-to-service endpoint:

```typescript
@Get("basic/:userId")
@ServiceAuth()
@RequireGrant("user-profile:read-basic")   // checked by ServiceGrantGuard against the service catalog
async basic(@Param("userId") userId: string) {}
```

## 4. Route whitelist

Routes listed under the `perm.router.whitelist` configuration key skip the permission-code check.
They are configured per environment in `src/shared/config/{dev,prod,e2e}.yml` as a list of
`{ path, method }` entries (`method: "*"` matches any method; `path` is matched with
`path-to-regexp`). Use them only for the few paths that genuinely cannot go through the regular
check, and confirm there is no other way before adding one.

## 5. Related files

- `unified-auth.guard.ts` — this guard; the fail-closed logic lives in `handleAdminMode`
- `../decorators/auth-mode.decorator.ts` — `@AdminAuth` / `@ClientUserAuth` / `@AnonymousAuth` / `@ServiceAuth`
- `../decorators/perm.decorator.ts` — `@Perm`, `@PermResource`, `@AllowNoPerm`
- `../decorators/super-admin.decorator.ts` — `@RequireSuperAdmin`
- `../decorators/client-resource-policy.decorator.ts` — `@RequireClientResource`
- `../decorators/require-grant.decorator.ts` — `@RequireGrant`
- `service-grant.guard.ts` — re-reads grants from the service catalog for service calls
- `initialization.guard.ts` — blocks access until the system is initialized, see
  [Initialization guard](../../../INITIALIZATION_GUARD.md)

> CASL (`@UseAbility` / `PoliciesGuard`) currently has **zero call sites** in this project and
> `validateAbilityPermissions` returns immediately when no policy handlers are declared. The
> mechanism that is actually in effect is the permission-code check above.
