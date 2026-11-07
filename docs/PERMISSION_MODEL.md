# Permission model (technical design)

How Mosaic Base decides what a caller may do. The whole system is three actions:
**applications declare their permissions → administrators grant them to roles → one shared
matcher evaluates every request.** For the non-technical version see [Permissions](PERMISSIONS.md);
for the guard's code paths see the
[UnifiedAuthGuard README](../packages/optimus-api/src/shared/guards/README.md); terms follow the
[glossary](GLOSSARY.md).

## 1. Permission codes

A code is three lowercase segments: `namespace:resource:action`, for example
`partner:campaign:write`.

| Segment | Answers | Example |
| --- | --- | --- |
| namespace | Whose territory — the platform or one registered service. **This is the security boundary** | `partner` |
| resource | Which part of that territory | `campaign` |
| action | What may be done; today `read` and `write` | `write` |

Flat codes such as `OrderManagement` failed for one reason: the platform could not answer *who
owns this, what does it do, is the caller reaching out of its namespace* — with a segmented code
those questions are answered programmatically at registration time.

Wildcards exist only in matching semantics (`partner:campaign:*`, `partner:*`, and `*` for the
super administrator). Two asymmetries are intentional:

- **Requirement side must be concrete.** `@Perm("partner:campaign:read")` is valid; a declaration
  may never widen its own door with a wildcard.
- **Role storage only ever holds concrete action codes.** The dialog's "read and write" is expanded
  to the concrete codes of the moment when it is saved; a wildcard is never persisted as a role
  grant.

Service-to-service grants (`grants` on a service, checked by `@RequireGrant`) use the same syntax
but are a **separate mechanism with their own semantics** — they are capabilities the platform
grants to a service, not codes held by a person.

## 2. Subjects: five credential classes

Permission codes only mean something for one of them.

| Subject | Credential | What is checked |
| --- | --- | --- |
| Super administrator | Admin JWT with `type=0` | Passes **before** any code check — an identity rule, not a stored grant |
| **Role holder** | Admin JWT | **Three-segment codes — the subject of this document** |
| Customer user | `clientAccessToken` cookie or Bearer | JWT and session validity only; customer users have no codes |
| Service identity | Service token | *Which service are you*; capability comes from `@RequireGrant`, re-read from the service catalog |
| Anonymous | None | Plane and source rules only |

The authorization sources never merge: a service's grants do not grow because it forwarded an
administrator's token. Otherwise a service that can obtain an admin token would silently own
everything and the grants configuration would be meaningless.

To measure the current state, run `node scripts/perm-snapshot.mjs` (reachable endpoints per
channel) and `pnpm perm:audit` (grants, super-admin-equivalent combinations and the two extra
mechanisms in §8). Numbers in prose drift; those two commands do not.

## 3. Evaluation: UnifiedAuthGuard

The guard is registered as a global `APP_GUARD` and its branch order *is* the semantics — any
reordering changes who can reach what.

```
@AllowAnonymous ─────────────────────► allow (short-circuits before mode dispatch)

authMode = @AuthMode (method > class), default ADMIN
├─ ANONYMOUS ────────────────────────► allow, no code evaluation at all
├─ CLIENT_USER ──► verify clientAccessToken JWT
├─ SERVICE ──────► verify service token
└─ ADMIN
   ├─ 1 verify admin JWT
   ├─ 2 role permission check   ◄── three-segment codes apply only here
   │   ├─ @AllowNoPerm ─────────────► allow (login required, no code check)
   │   ├─ route whitelist ──────────► allow
   │   ├─ @RequireSuperAdmin, type≠0 ► 403
   │   ├─ type=0 ───────────────────► allow
   │   ├─ required code = @Perm (method > class)
   │   │             or @PermResource (method > class) + HTTP method (GET → read, else write)
   │   ├─ nothing declared ─────────► 403   ◄── fail-closed
   │   └─ matches(held, required) fails ► 403
   └─ 3 CASL policy step ───────────► returns immediately
```

Three consequences worth remembering:

- **Class-level mode markers override method-level codes.** A controller-level `@AnonymousAuth`
  makes a method-level `@Perm` inert; the reachability scanner treats that as a channel change so
  the baseline cannot be silently fooled.
- **`@RequireSuperAdmin` endpoints consume no codes at all** — they are decided before step 2, so
  they must not appear in any role's reachable set.
- **The CASL step is dead code.** `@UseAbility`/`PoliciesGuard` have zero call sites and
  `validateAbilityPermissions` returns as soon as no policy handler is declared; the only live
  check is the code comparison.

Fail-closed is the load-bearing property: an endpoint that forgets to declare its permission
semantics is refused, so a mistake shows up as an immediate 403 instead of an open door.

## 4. Delegation: who may grant what

An endpoint that lets people assign permissions would otherwise be a one-request path to
super-administrator. Four layers close it:

| Layer | Rule |
| --- | --- |
| 1 · membership is not visibility | Role list visibility follows `platform:role:read`, not "am I in it"; creating a role never auto-binds the creator |
| 2 · two separate capabilities | `platform:role:write` edits the role itself, `platform:permission:write` edits codes — separate endpoints, because a guard cannot read a request body |
| 3 · self-exclusion | A non-super-admin cannot change the permissions of a role they belong to, and cannot add themselves to any role (removing themselves is harmless and allowed) |
| 4 · non-delegatable codes | A non-super-admin cannot grant namespace-wide wildcards, or the permission-management / role-management capabilities themselves |

Layers 3 and 4 deliberately constrain **the grant, not the holder**: permission administration is
orthogonal to holding the permission — an IT/security operator must be able to grant
`order-service:order:read` while seeing no orders themselves. The rule "you may only grant what you
hold" would force the opposite and manufacture a highest-privilege account.

Validation in layer 4 applies only to **newly added** codes; codes already stored pass through, so
opening the dialog and saving unchanged always works, and a legacy bad code can still be removed by
saving. `pnpm perm:audit` lists accounts that are already super-admin-equivalent. Remember the one
dangerous combination: `platform:permission:write` **plus** `platform:role:write` ≈ super
administrator; only a super administrator can hand it out.

## 5. Boundary: the platform judges capability, services judge data scope

- **L1 (platform)** answers *may this caller do this kind of thing* — pure code matching that
  crosses processes as a `string[]`.
- **L2 (business service)** answers *which rows* — translated into ORM conditions over fields the
  platform has never seen. Encoding scope into codes (`…:read@own`) would explode the code space
  and mean nothing stable: "mine" is `channelManagerId` in one service and `regionId` in another.

Unifying both would require the platform to understand every business domain's data model — which
violates the layering rule that L1 knows nothing about L2. It would also mean shipping an ABAC
engine: serializing ability objects across processes, a third-party dependency in every service and
a language-locked contract, where a plain `string[]` is zero-dependency and language-neutral.

## 6. Menus and buttons

**Current console (`mosaic-admin`).** Navigation is computed from the signed-in user's codes with
`matches()` (`src/components/workspace-shell.tsx`); each workspace page performs its own read check
and renders a locked panel when it fails; write actions are only rendered for holders of the write
code. Routes are registered regardless of permission — the page decides, which is a UX choice, not
a security boundary.

**Retained console (`optimus-ui`, not part of the default deployment).** Static `SYSTEM_ROUTES`
nodes declare `requires: [ … ]` (any match shows the item), `public: true` marks always-visible
items, and a container without `requires` inherits visibility from its children; `<RequirePerm>`
guards routes and renders a 403 page naming the missing code instead of a misleading 404.
Buttons use `<PermButton code>` / `usePerm`, which call `canAny` → `@mosaic-base/permission`.

In both consoles: never hand-roll `perms.includes(code)` — held codes are often wildcards, so
`includes` is false for exactly the people who should see the button. Use `matches`/`canAny`.
Buttons are never stored in the database: codes are build-time facts and buttons are their
consumers.

## 7. Where the state lives

| Kind | Location | Holds |
| --- | --- | --- |
| Database | `op_sys_role_menu`, `op_sys_user_role`, `op_sys_role` | Who holds which codes — the only authorization store for roles |
| Database | `op_sys_service_registry` (`perm_code`/`perm_codes`, `trust_level`, `grants`, `manifest…`) | Service registration, menu entry codes, and the platform-granted `grants` (independent of role codes) |
| Database | `op_sys_service_manifest_history` | Manifest revisions, including platform fields ignored during adjudication |
| Database | `op_sys_document_perm`, `op_sys_dictionary_collection` (`accessType`) | The two extra mechanisms of §8 |
| Build time | `permissions.registry.json` | Namespace ownership and resource registration, enforced by CI |
| Build time | `packages/platform-permissions` | The platform's action catalog (`defineCatalog`) |
| Build time | `<service>/src/optimus-manifest.json` | A service's own action catalog, pulled from `GET /.well-known/optimus-manifest` |
| Frontend | `mosaic-admin` nav/page checks; `optimus-ui` `SYSTEM_ROUTES` | Which doors the console shows |

"Which permissions exist" is a build-time fact on purpose: CI must be able to read the same list
that the runtime enforces, and CI has no database. The price — adding a code requires a release —
is acceptable because a code no endpoint requires cannot be matched anyway.

## 8. Three authorization mechanisms coexist

| Mechanism | Stored in | Judgment | In the reachability baseline? |
| --- | --- | --- | --- |
| Three-segment codes | `op_sys_role_menu` | held codes vs required codes | Yes, pinned per channel |
| Dictionary collection `accessType` | `op_sys_dictionary_collection` | the collection only — never the caller | No |
| Per-document ACL | `op_sys_document_perm` | user/role × document | No (same endpoint, different result per document) |

The dictionary-collection rule deserves a sentence: a collection marked `public_write` is writable
by **anyone on the internet**, because the public signup forms rely on it. That is intentional, so
the practical requirement is that someone periodically reviews which collections are open —
`pnpm perm:audit` lists them. Whether the three mechanisms should be merged into one model is a
product decision, not a technical one; the current position is *coexist but visible*.

## 9. Automated checks

| Command | What it enforces |
| --- | --- |
| `pnpm check:perm-codes` | Code shape (valid three segments), namespace ownership from `permissions.registry.json`, resource registration, and no hand-written `perms.includes` checks — including nested sub-application frontends |
| `pnpm check:perm-sync` | Declared actions match the catalogs line by line (missing, extra, wrong source, mismatched purpose), covering the platform package and service manifests |
| `node scripts/perm-snapshot.mjs --check` | Every channel's reachable endpoint set is identical to the committed baseline — so a change that quietly alters who can reach what fails CI, including a newly public endpoint |
| `pnpm perm:audit` | Super-admin-equivalent combinations and the two extra mechanisms of §8 (report only, not CI-gated) |

## 10. Explicitly not doing

| Not doing | Why |
| --- | --- |
| An ABAC engine (CASL, Casbin) as the foundation | Conditional rules reference L2 domain fields the platform must not know, and would need serialization plus a third-party engine in every service. It may later be one rule in a rule chain — never the base |
| A relationship-graph engine (OpenFGA, Zanzibar) | The only resource-level scenario today is the per-document ACL; a graph engine for one module is disproportionate |
| A centralized IdP (Keycloak, Auth0) | The platform already has its own authentication center and introspection; the gain would be "standardization" without current pain |
| Encoding scope into codes | Combinations explode and scope semantics differ per business domain |
| Buttons as menu-table rows | An order of magnitude more items than menus, mostly empty fields, two meanings in one table |
| Sub-application internal tabs as platform entries | Sidebar bloat and a code to configure per tab; control them with action codes inside the page |

## Related

[Permissions for operators](PERMISSIONS.md) · [Architecture](../ARCHITECTURE.md) ·
[Security model](SECURITY_MODEL.md) · [Glossary](GLOSSARY.md) ·
[UnifiedAuthGuard](../packages/optimus-api/src/shared/guards/README.md)
