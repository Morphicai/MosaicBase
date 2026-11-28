# Permissions (operations guide)

This guide is for operators, product managers and support staff: what permissions are, how to hand
them out, and what to do when something is not visible. Engineers should read
[the permission model](PERMISSION_MODEL.md) instead; terminology follows the
[glossary](GLOSSARY.md).

## The model in a paragraph

A **permission code** is a key, a **page** is a door, a **role** is a named keyring, and a person
carries the keys of every role they belong to (the sets are merged). Each door states which key it
needs, so you never configure pages one by one — you decide **which keys this person gets**, and
the pages they can open appear by themselves.

A key has three segments, `namespace:resource:action`:

- `platform:content:read` — the platform's · content · read-only
- `platform:content:write` — the same resource, but allowed to change and delete

Some doors deliberately have no lock: customer registration and login, published-content reads and
a few service-to-service calls must work for people who are not signed in. Keep two questions apart
— *"he does not have this key"* (a console door) and *"this data is not public"* (a separate
property). Which endpoints are public is an engineering concern, watched by an automated baseline
that turns red when a new public endpoint appears; you do not need the list, only the distinction.

## Who has what

Setup creates these editable starting roles. Every resource below uses the
`platform:<resource>:<action>` code format.

| Role | Default icon | Read and write | Read only | Other actions |
| --- | --- | --- | --- | --- |
| **Administrator** (31) | Shield | `user`, `role`, `client-user`, `content`, `file`, `document`, `i18n`, `dictionary`, `contact`, `form`, `short-link`, `service`, `storage`, `deploy` | `operation-log` | `permission:write`, `deploy:approve` |
| **Operations** (5) | Server settings | `deploy` | `service`, `storage`, `operation-log` | — |
| **Developer** (2) | Code | — | `deploy`, `service` | — |
| **Product manager** (5) | Compass | — | `content`, `file`, `document`, `i18n`, `deploy` | — |
| **Growth marketer** (6) | Megaphone | `content`, `file`, `short-link` | — | — |
| **Content editor** (4) | Document and pen | `content`, `file` | — | — |
| **Read-only reviewer** (3) | Eye | — | `content`, `file`, `document` | — |

Review the full sets in [the seed definitions](../packages/core/src/shared/database/seed-definitions.ts).
No role receives permissions for optional applications, backups, managed secrets, or per-app
deployment triggers automatically. Edit the role name and grants before assigning it, and remove
unused roles. Setup runs once; upgrades leave existing role grants intact. Each role icon can be
changed or cleared in the role editor. With no icon, Admin shows the first character of its name.

Three codes model the managed-content workspace and are never part of a starting role — grant them
deliberately: `platform:content-model:define` (submit and evolve model definitions),
`platform:content-model:activate` (enable, disable, set the public scope), and
`platform:content-model:grant` (assign record permissions on a model). Record editing inside a site
whose access mode is inherited keeps using `platform:content:read` / `platform:content:write`;
explicit mode uses the model's own record grants instead. Application backends manage their own
models and records through service capability grants (`content-model:define`, `content-record:read`,
`content-record:write`), not through role codes.

The Admin sidebar shows a model's configured entry only to members with record read access.
The content catalog lists the built-in content sections the member can read and their enabled
custom models. Custom models with their sidebar entry turned off remain in the catalog.
Record access is enforced by Core for both navigation paths.

The **super administrator** account created at installation is different: it is an identity-level
bypass that passes before any key check, kept for setup and emergencies. Do not use it for daily
work — it cannot tell you what an ordinary person actually sees.

## Granting permissions

Path: **Users and access → Roles** → **Permissions** on a role row. Reading the page requires
`platform:role:read`, which also lets you view the role's actual granted permissions.
Editing a role's icon, name, or members requires `platform:role:write`; assigning permission codes
requires `platform:permission:write`.

The dialog is grouped by resource, with a one-line purpose under each group and a checkbox per
action code (`platform:content:read`, `platform:content:write`, …), plus select-all and
clear-all per group. Its own description says it: *"Permissions are grouped by resource. Saving
replaces the selected set of actions."* The three effective levels are therefore:

| Level | What the person gets |
| --- | --- |
| **None** (both boxes cleared) | The pages do not appear, and the URL opens a locked panel |
| **Read only** (`:read` checked) | Can open the pages, lists and details; saving or deleting is refused |
| **Read and write** (`:read` + `:write`) | Can change and delete in this area |

After saving, the change applies to new requests; if someone's console still looks stale, have
them sign out and sign in again so the console reloads their keys.

### Rules enforced by the server (not UI quirks)

1. **Granting is separate from holding.** You can assign a permission you do not have yourself —
   that is deliberate separation of duties, not a bug.
2. **You cannot change the permissions of a role you belong to** (super administrators are
   exempt). Adjust your own access through a super administrator.
3. **You cannot add yourself to a role.** Removing yourself is allowed.
4. **Only super administrators can grant namespace-wide wildcards, or the permission-management and
   role-management capabilities themselves.** Those rows are read-only for everyone else, because
   whoever holds them can mint a stronger role and join it.
5. **Codes must be concrete three-segment codes in a registered namespace** — `platform`, `deploy`,
   or a service that is registered in the service catalog.
6. **The checks apply to newly added codes.** Codes a role already holds pass through untouched,
   so opening the dialog and saving without changes always succeeds.
7. Holding `platform:permission:write` **and** `platform:role:write` together is effectively
   super-administrator power; only a super administrator can hand out that combination.

Resources of embedded business modules (partner, marketing, order services …) come from each
service's own manifest into the same list, marked with the service name. You still only pick
levels — nobody types a permission code.

## What permissions can and cannot do

**Can**

- Control access per page and per module, with read-only as a first-class level: one key opens
  every page that needs it, so nothing is configured page by page.
- Keep a read-only role genuinely read-only — lists and details open, save and delete are refused.
- Configure embedded business modules from the same dialog, without switching systems.
- Control actions: write buttons only appear for people who hold the write code.

**Cannot**

- **Scope by data.** "Only see the orders I am responsible for" is not expressible: anyone holding
  the order key sees all orders.

Treat the interface as a courtesy, not a boundary. Hidden menus and buttons are UX; the real door
is the API, which refuses a request that lacks the code regardless of what the screen shows.

## When something is wrong

1. **A menu item is missing.** Did the person sign out and back in after the change? Does their
   role have the code — open the role's permission dialog and look at the resource row (each row
   lists which areas it unlocks)? If both are yes, send it to engineering with the details below.
2. **The page opens but saving is refused.** That is almost always read-versus-write: they hold
   `:read` but not `:write`. Grant the write action.
3. **A locked panel** ("You do not have access to this workspace") means the read code for that
   page is missing, or the session ended. A **404** means the address itself is wrong or the page
   was removed — that is not a permission problem.
4. **For engineering**, include: the account, the page or URL, the exact message text, and the
   role name. That is usually half the work.

## Terms you will hear

| Term | Meaning |
| --- | --- |
| Permission code / code | One key, `namespace:resource:action` |
| Role | A named set of codes; a person may hold several roles, sets merge |
| Super admin | The installation account that bypasses codes by identity |
| Read / write | The third segment: view only, versus change and delete |
| Menu / navigation | The sidebar, rendered per person from their codes |
| 403 / locked | The address is right, the key is missing |
| 404 / not found | The address itself is wrong; unrelated to permissions |
| fail-closed | When in doubt, deny: an endpoint that declares nothing is refused |
| Sub-app / embed | An independent business module mounted inside the console |

## For engineers

- **API:** class-level `@PermResource("platform:content")` (the action is derived from the HTTP
  method — `GET` reads, everything else writes) or a method-level `@Perm` on Core controllers.
  ADMIN endpoints are fail-closed: declaring nothing yields `403`. The managed-content workspace
  follows the same rule: site routes under `/api/manage/content/site` declare the three
  `platform:content-model:*` codes literally, model and record reads/writes are decided by the
  shared access module (`@AllowNoPerm()` routes), application routes under
  `/api/manage/content/app/:appKey` and `/api/manage/content/self` are grant-checked server-side,
  and `/api/public/content/...` reads are anonymous.
- **Console:** navigation and page checks live in
  `packages/mosaic-admin/src/components/workspace-shell.tsx` and each
  `packages/mosaic-admin/src/app/(workspace)/*/page.tsx`, all calling `matches()` from
  `@mosaic-base/permission`.
- **Grantable catalog:** `packages/platform-permissions` (`defineCatalog`) plus each service's
  `mosaic-manifest.json` `permissions` section, pulled from `GET /.well-known/mosaic-manifest`;
  namespace ownership is registered in `permissions.registry.json`.
- **Storage:** `op_sys_role_menu` (role → code) and `op_sys_user_role` (user → role).
- **Checks:** `pnpm check:perm-codes`, `pnpm check:perm-sync`,
  `node scripts/perm-snapshot.mjs --check`, `pnpm perm:audit`.

Design and trade-offs: [the permission model](PERMISSION_MODEL.md). Guard internals:
[UnifiedAuthGuard](../packages/core/src/shared/guards/README.md).
