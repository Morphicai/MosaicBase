# @mosaic-base/platform-permissions

The permission catalog for the platform's own `platform` namespace: which resources exist, which actions each one has, and what each of them is for.

```ts
import { PLATFORM } from "@mosaic-base/platform-permissions";

PLATFORM.content.read          // → "platform:content:read"; a typo fails at compile time
PLATFORM.$all                  // → every code, as a flat list
PLATFORM.$catalog.content.purpose // → why this resource exists, for the authorization UI
```

## Why this is a separate package (an exception — do not copy it)

The rule is **declaration and implementation in the same library, at the same version**, so a sub-service's permission catalog must stay inside its own package.

The platform is the single exception: its implementation spans two packages — the permission guards in Core (`optimus-api`) and the admin console's menu requirements — and both have to reference the same codes, while the UI must not depend on the API's source. The catalog therefore lives in their common downstream, which is this package.

**Sub-services such as `marketing-service` do not qualify.** Their implementation is in the same library as their declaration, so the catalog simply travels with it. Moving it into a shared package would only push a sub-service's declaration further from the implementation it describes — the opposite of what the rule wants.

## What `source` on an action means

| Value | Meaning |
| --- | --- |
| `explicit` | The code was written out in the source, e.g. `@Perm("platform:xxx:yyy")` |
| `derived` | Inferred from a class-level `@PermResource` plus the HTTP method: `GET → read`, everything else `→ write` |

`derived` means **nobody has confirmed what that action actually means**. The inference rule is wrong sometimes: a `GET /export/all` that triggers a full export is judged `read`, and a `POST /search` that only queries is judged `write`.

It takes no part in decisions — decisions look at codes only — so it is a backlog of "which action granularity still needs to be pinned down". Of the 39 actions across the 20 resources in the catalog, 34 are currently `derived`.

## Editing this file

The catalog is **authoritative**, not a mirror of the code:

```bash
pnpm check:perm-sync    # reconcile: every action required by code must be in the catalog; non-zero exit on drift
pnpm perm:sync:write    # write the differences into the catalog so the diff goes to git for review
```

There is no "auto-sync" gear. Adding an action must be a decision a human has looked at — that is the other half of the problem "granting one action hands it to every role holding a wildcard".

The tool only reconciles and produces a diff; it never rewrites this file on its own, because a scanner can misread declarations (a doc comment mentioning an annotation once counted as a real one and would have dropped an endpoint out of the baseline).

## Verify

```sh
pnpm --filter @mosaic-base/platform-permissions build
pnpm --filter @mosaic-base/platform-permissions test
```
