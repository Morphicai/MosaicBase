# Design

## Context

See `proposal.md` for motivation. The current code has valid but independently assigned defaults:
platform processes occupy 8080-8088, L2 services occupy 8089-8091, demo processes use 8088 and
5190, and Vite admin apps use 5191-5193. Service-directory records and closed-loop scripts embed
those values. The prior port document intentionally preserved them, which no longer meets the
confirmed paired-slot policy.

Gateway topology is an invariant: production browsers enter through Caddy `:8080` or
optimus-next `:8086`, then reach `optimus-api` Gateway. L2 and demo process ports are internal
targets, not public browser addresses.

## Goals / Non-Goals

**Goals:**

- Give every application one deterministic two-port slot and make its API, optional local frontend,
  container declaration, registry address, scripts and documentation agree.
- Make the allocation reviewable and mechanically checked before configuration drift reaches main.
- Preserve the existing Gateway/Admin Plane security and public exposure boundary.

**Non-Goals:**

- Do not add host `ports:` mappings for L2 services or Vite servers in production.
- Do not introduce a second production frontend process for a service whose admin app is built into
  the backend image; odd ports are local-development or future-expansion capacity.
- Do not alter API paths, Gateway scope names, database schemas, permission codes or public domains.
- Do not retain old ports as compatibility listeners; this is a local/deployment configuration
  migration, not a multi-version public API transition.

## Decisions

### D1: Allocate port pairs by application identity

The allocated pair is `(even API/runtime, odd local frontend or reserve)`. A service consumes the
whole pair even when its odd port has no production listener. No other process may use a reserved
odd port.

| Range | Slot assignment |
|---|---|
| 8080-8089 | Caddy `8080/8081`; optimus-ui `8082/8083`; optimus-api `8084/8085`; optimus-next `8086/8087`; agent-service `8088/8089` |
| 8100-8179 | L2 services: partner `8100/8101`, marketing `8102/8103`, order `8104/8105`; future services take the next unused even pair |
| 8180-8199 | demos: zone-activity `8180/8181`, demo-activity `8182/8183`; future demos take the next unused even pair |
| 8200-8299 | development operations tools; Adminer uses `8200` |
| 3306, 6379, 9000-9001 | MySQL, Redis and MinIO retain their ecosystem defaults |

This replaces a process-type split (808x vs 519x) with a service-identity split. It lets a service
run its Nest/Next API and an independently debugged admin frontend without claiming a port later.
Keeping the old L2 8089-8091 ports and moving only Vite would preserve a mixed scheme and make
paired allocation impossible, so it is rejected.

### D2: Separate allocation from exposure

`config/port-allocation.json` will be the machine-readable authority. Each record states the
service key, runtime port, optional local frontend port, class and whether a port is host-published.
`docs/PORT_ALLOCATION.md` becomes its human-readable policy and allocation table.

The production Compose file continues to publish only Caddy `8080` and the C-end entry `8086`.
L2 `EXPOSE` declarations document container listeners but do not become host mappings. This keeps
the allocation useful without weakening `gateway-topology` or `admin-embed-protocol`.

### D3: Migrate every source of an address atomically

Defaults and references must move together: application fallback ports, `.env.example`, Vite
servers, Docker `EXPOSE`, dev Compose, built-in service/subapp registry declarations, seed data,
closed-loop scripts, E2E fixtures and public installation/examples. The optimus-api migration
mechanism will include an idempotent data migration for existing `op_sys_service_registry` rows,
so an existing development database does not retain stale internal base URLs or the demo's stale
embed URL.

Environment overrides remain supported. A user with an untracked local `.env` must update it before
starting services; documentation will make that explicit rather than silently accepting old values.

### D4: Make drift fail in CI

A `check-port-allocation` script will read the allocation registry and assert the configured ports
in the known startup, Compose, Docker, Vite and service-registry sources. It will also reject a
new literal listening port in owned application configuration unless it is declared in the registry.
The check runs in GitHub Actions alongside the existing static architecture checks.

It deliberately does not scan generated bundles, archived SQL, transient test servers using port
`0`, database defaults or documentation prose; those would make the check noisy rather than a
reliable guardrail.

## Risks / Trade-offs

- **[Stale local `.env`]** → Document the breaking migration prominently and provide a verification
  command that reports the effective listener addresses before manual testing.
- **[Existing service registry data still routes to old L2 ports]** → Add an idempotent TypeORM data
  migration and test it against rows that have both old and already-new values.
- **[A broad literal scan breaks on unrelated test ports]** → Keep the CI allowlist limited to owned
  configuration paths and exempt ephemeral `listen(0)` test fixtures by construction.
- **[Port change is mistaken for public exposure]** → Validate production Compose has no L2 `ports:`
  mapping and retain Gateway direct-access rejection tests.
- **[Demo migration is lower priority but blocks a clean rule]** → Move both zone-activity and
  demo-activity in the same change; leaving either on 8088/5190 would create permanent exceptions.

## Migration Plan

1. Add the port registry and checker before changing listeners; write failing tests/check fixtures
   for the current drift.
2. Change platform, L2, demo and Adminer defaults in one code change, including all address
   consumers and the service-directory data migration.
3. Update the allocation document, architecture/quick-start documentation and user-facing examples.
4. Start the relevant multi-process development topology on the new ports; verify Gateway routes,
   admin embeds, zone pages and each Vite admin app.
5. Run repository builds, unit suites, closed-loop scripts and the new port CI check.
6. Roll back by reverting the single migration change before other deployments consume the new
   configuration. If an existing database has run the data migration, its reverse migration restores
   the previous base URLs.
