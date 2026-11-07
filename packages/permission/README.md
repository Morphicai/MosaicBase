# @mosaic-base/permission

The permission decision core. It collapses "can this person or this service do this thing" into one pure function, so the **Core guards, business sub-service guards, admin menu filtering and embedded application iframes** all run the same logic — today each of them keeps its own copy of that one line of judgment, and the copies drift.

It has zero runtime dependencies and touches no Node built-in module: it runs in a browser and can be installed on its own outside the platform.

> The full design (current state, four viewpoints and the explicit non-goals) is in the [permission model](../../docs/PERMISSION_MODEL.html).

## Permission codes

```
namespace : resource : action
partner   : campaign : write
```

Each segment has one job: **namespace** is ownership (a service may only declare codes under its own namespace — the only line of defense against a sub-application declaring permissive codes to borrow visibility), **resource** is *what*, and **action** is *doing what*.

All three segments are lowercase slugs: letters first, digits and hyphens allowed, at most 50 characters.

## Wildcards

**Only suffix wildcards are allowed.** Once `*` appears, everything after it must be `*`:

| | |
| --- | --- |
| Valid (grant side) | `a:b:c` `a:b:*` `a:*` `a:*:*` `*` |
| Invalid | `*:b:c` `a:*:c` — an infix wildcard crosses the namespace boundary and opens a hole around the ownership check |
| Required side | **No wildcards at all.** A requirement must be concrete, or the declaring side could widen its own threshold with a wildcard |

## Usage

```ts
import { evaluate, can, canAny, definePermissions } from "@mosaic-base/permission";

// Declaration — kept in the service's own code, same library and version as the implementation.
export const P = definePermissions("partner", {
  campaign: ["read", "write", "publish"],
});
P.campaign.write   // "partner:campaign:write", typed: a typo fails at compile time
P.$all             // reported when registering with the platform

// Decision
const subject = { type: "admin", codes: ["partner:campaign:*"] };
can(subject, P.campaign.write);                    // true
canAny(subject, ["a:b:c", P.campaign.read]);       // any match; empty array → false

const d = evaluate(subject, P.campaign.write);
// { allowed: true, matched: "partner:campaign:*", scope: "all" }
```

## Two semantics to remember

**`canAny([])` returns `false`.** An empty array reads intuitively as "no restriction", but the semantics must be the strictest case: a menu node that declares no `requires` is visible to super administrators only, not to everyone.

**Evaluation never throws.** A mistyped code, a missing subject or an invalid requirement all produce "not allowed". Letting a guard throw a 500 because of a typo would be worse than returning 403.

## Boundaries

This package **only decides; it never fetches**. Where codes come from — introspection, an embed handshake, the service catalog — is the consumer's problem.

The three subject types (`admin` / `client` / `service`) share the decision logic, but their **code sources never mix**: a service's capabilities do not grow because it forwarded an admin token, and that isolation is the consumer's responsibility.

`Decision.scope` is currently always `all`: the platform only answers *may this be done*, while data scope is translated into `where` clauses by each sub-service according to its own domain model. The platform knows nothing about L2 fields, and that boundary must not be broken.

## Extending

`evaluate(subject, required, { rules })` takes a rule chain that defaults to `holdsCode`. Conditions such as "and the resource belongs to me" can be added as one more rule without touching the core. This is deliberately not pre-implemented — the shape written today is unlikely to be the one needed later.

## Verify

```sh
pnpm --filter @mosaic-base/permission build
pnpm --filter @mosaic-base/permission test
```
