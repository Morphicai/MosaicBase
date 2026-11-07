# Cache and auth state

A default single-instance deployment needs no Redis: Core, Portal and Admin are enough. Ordinary
cache lives in process memory; short-lived auth state lives in the existing database and survives
in the SQLite data volume. Configuration readiness and auth readiness are reported separately,
and SDK/business interfaces do not change with the storage choice.

| Variable | Default | Options and responsibility |
| --- | --- | --- |
| `CACHE_PROVIDER` | `memory` | `memory` or `redis` — ordinary cache entries that can be recomputed |
| `AUTH_STATE_PROVIDER` | `database` | `database` or `redis` — auth transactions, admin login failures/computation challenges, one-time tickets, anti-replay records and rate-limit counters |

Auth state is never an LRU cache: both the database and Redis modes need atomic creation,
one-time consumption and exact counting. The database mode checks expiry per request and clears
expired records in small batches each minute, so capacity never evicts live state. When the
selected backend is unavailable, auth requests fail explicitly — there is no silent fallback to
memory or another backend.

Sessions and revocation already live in the database; the auth-state store additionally maintains
short-lived revocation records. Keep the database volume and the original signing/encryption keys
across rebuilds so unexpired auth state and rate-limit counters stay valid. The database state
tables are managed by normal TypeORM version migrations — never turn on `synchronize` by hand.

## Default deployments

Run the three application services as described in [SELF_HOSTING](SELF_HOSTING.md): no Redis
service to create, no Redis password to fill in, no Redis port to open. SQLite runs a single Core
instance; more throughput and multi-instance operation need their own acceptance — selecting Redis
alone is not evidence of horizontal scaling.

## Enabling Redis explicitly

Keep the base configuration and merge the [Redis template](../deploy/cache/redis.env.example).
Core reads `REDIS_HOST`, `REDIS_PORT` and `REDIS_PASSWORD`; `REDIS_DB` is optional and may be `0`.
Portal and Admin need no Redis credentials.

A direct Docker install can add the [Redis overlay](../examples/docker-compose.redis.yml):

```sh
docker compose -f docker-compose.cms.yml -f examples/docker-compose.redis.yml up -d --build
```

That overlay selects `redis` for both ordinary cache and auth state and adds a private-network
Redis service with its own volume. `REDIS_PASSWORD` must come from protected configuration —
never a public default password. It stacks with the
[storage overlay](../examples/docker-compose.storage.yml).

The repository's image acceptance tool `node scripts/build-cms-images.mjs` builds the three
application images by default; add `--with-redis` when the optional cache image is needed too. The
install acceptance tool reads the same build state and runs against the combination you selected.

Local development infrastructure does not start Redis either; for debugging use
`docker compose -f docker-compose.dev.yml --profile redis up -d redis`. That service binds to
loopback only and is not a production entry point.

### Choosing a combination

| Need | `CACHE_PROVIDER` | `AUTH_STATE_PROVIDER` |
| --- | --- | --- |
| Default, no Redis | `memory` | `database` |
| Share only auth state | `memory` | `redis` |
| Cache only ordinary reads | `redis` | `database` |
| Both in Redis | `redis` | `redis` |

Only combinations that select Redis need Redis connection variables; an unknown provider, or
auth state set to `memory`, is rejected. An ordinary cache failure can be treated as a cache miss;
an auth-state failure must reject the request.

## Switching and support boundaries

Short-lived transactions are not migrated between auth-state backends. Pause new authentication
entry points before switching, drain existing tickets, anti-replay records and rate-limit windows,
then switch — restart the login flow if necessary. Do not flip the provider repeatedly while auth
requests are in flight. Users, saved sessions, articles and media stay in their original database
and storage backend.

The supported baseline is persistent SQLite with a single Core. The database state adapter does
not widen the whole-application PostgreSQL support promise, and it does not fix pre-existing MySQL
schema drift in other modules. Full backup/restore, external cloud Redis and cross-architecture
deployments are accepted separately — see the
[overall status table](PUBLIC_BUILD_REQUIREMENTS.md) (Chinese).
