## Context

Application declarations have a stable `appKey`; MF producer keys and capability IDs already use `app.<appKey>.*`. Core has an immutable release store, a global snapshot, a manual import grant, per-capability registrations, and per-target approvals.

## Goals / Non-Goals

Keep the business application identity, namespace uniqueness, same-origin discovery, technical integrity checks, immutable releases and package selection. Remove operator-driven MF import grants, manual review, and capability registration. Do not change Gateway grants, private Node consumer credentials, or official capability reservations.

## Decisions

- One source of naming: `appKey` -> `app.<appKey>`. The approved application service instance owns its namespace; ownership persists and a conflicting service cannot assume it. No editable namespace alias.
- Core discovers from integrated services when extensions are enabled. Import never activates code and does not supply a consumer credential. A request may refresh the read-only discovery status without setting release policy.
- A release declaration is the source of capability IDs, contracts and descriptions. A transaction rejects duplicate IDs in the active snapshot, including across packages in one namespace. Runtime projections still carry the declared major; Core no longer pins a contract row.
- The activation permission chooses one verified release per package or disables it. Core revalidates bytes, checks ownership and first-activation conditions, and atomically updates both projections. Preserve already-selected releases and previously published assets when removing old review state.
- Keep platform feature flags for remote Browser and Node code and keep use of private Node artifacts explicitly scoped.

## Risks / Trade-offs

Enablement is a trust decision even without a separate reviewer. Technical verification does not establish code behavior. A package may change its declared contract; consumers that require a particular major can enforce it in Shell. Disable affects future snapshots, not running hosts.
