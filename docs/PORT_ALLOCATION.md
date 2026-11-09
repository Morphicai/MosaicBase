# Port allocation

> Effective 2026-09-23. The machine-readable single source of truth is
> [`config/port-allocation.json`](../config/port-allocation.json); this document explains the
> rules and the runtime boundaries. Run `pnpm check:ports` before committing — CI re-checks that
> managed startup configuration matches the registry.

## Core rules

1. **Every application owns a pair of consecutive ports.** The even port is the main process's
   listen port; the following odd port belongs to the same application for a local admin frontend,
   sidecar or future use. A service that is not running never hands its reserved port to someone
   else.
2. **Allocation is not exposure.** The browser entries of the default CMS deployment are
   mosaic-admin `:8090` and optimus-next `:8086`. The legacy Caddy `:8080` belongs to a different,
   reserved deployment shape and is not part of the default CMS. L2/demo listen ports are used
   only on the container network; browsers reach them through the Gateway at `/api/{scope}`,
   `/admin/{scope}` and `/{scope}`.
3. **Business services use their slot's odd port for a local Vite frontend.** In production the
   admin app is built into the service's static output and that port is not published.
4. **New services take a slot in `config/port-allocation.json` first**, then add listen
   configuration, service-catalog addresses or Compose mappings. Never pick a port that "looks
   free".

## Allocation table

### Platform applications: 8080–8099

| Application | Main port | Reserved port | Exposure in the default CMS Compose |
| --- | ---: | ---: | --- |
| Caddy admin entry | 8080 | 8081 | not in the default CMS stack |
| optimus-ui | 8082 | 8083 | not exposed directly |
| optimus-api / Gateway | 8084 | 8085 | not exposed directly (loopback, probes and same-host consumers) |
| optimus-next | 8086 | 8087 | 8086 |
| agent-service | 8088 | 8089 | not exposed directly |
| mosaic-admin | 8090 | 8091 | 8090, loopback by default |

### L2 business services: 8100–8179

| Service | API / runtime port | Local Vite admin app | Exposure in production |
| --- | ---: | ---: | --- |
| partner-service | 8100 | 8101 | not exposed directly |
| marketing-service | 8102 | 8103 | not exposed directly |
| order-service | 8104 | 8105 | not exposed directly |
| auth-provider-better-auth-service | 8106 | 8107 | not exposed directly |
| zone-content (C-end pages, Next app) | 8108 | 8109 reserved | not exposed directly; served via Portal dispatch |
| zone-marketing (C-end pages, Next app) | 8112 | 8113 reserved | not exposed directly; served via Portal dispatch |

Further L2 services take the next free even slot.

### Demo: 8180–8199

| Application | Main port | Reserved port |
| --- | ---: | ---: |
| mosaic-shell-consumer-example | 8182 | 8183 |
| mosaic-default-site (standalone) | 8184 | 8185 |
| mosaic-notes | 8186 | 8187 |

### Development tools and infrastructure

| Component | Host port | Notes |
| --- | ---: | --- |
| Adminer | 8200 | still listens on 8080 inside the container; used only by `docker-compose.dev.yml` |
| MySQL | 3306 | vendor default |
| Redis | 6379 | vendor default |
| RustFS API / Console | 9000 / 9001 | vendor default |

## Overriding ports locally

The repository does not track `.env`, so local overrides are yours to manage. Services fall back
to the values in their `.env.example` and to the code defaults when no override is set:

```dotenv
AGENT_SERVICE_PORT=8088
PARTNER_SERVICE_BASE_URL=http://localhost:8100
MARKETING_SERVICE_BASE_URL=http://localhost:8102
ORDER_SERVICE_BASE_URL=http://localhost:8104

# Each business service's own .env
APP_PORT=8100 # partner-service
APP_PORT=8102 # marketing-service
APP_PORT=8104 # order-service
```

Legacy business-service addresses are not accepted: `pnpm check:ports` fails if an old service
port still appears in owned configuration.

## Verification

```bash
pnpm check:ports
node --test scripts/check-port-allocation.test.mjs
docker compose -f docker-compose.cms.yml config --quiet
```

[CMS Compose](../docker-compose.cms.yml) publishes only 8086 and 8090 and binds them to loopback
by default. The registry describes
application slots — actual exposure is decided by the Compose file you choose. L2 services must not
bypass the Gateway through host port mappings.
