# Initialization guard (InitializationGuard)

`InitializationGuard` keeps a fresh installation closed: until the system has been initialized,
only the endpoints marked with `@AllowBeforeInitialization()` are reachable. Everything else —
business APIs included — is refused, so a half-configured instance cannot serve data.

## What initialization does

`POST /api/setup/initialize` runs three steps:

1. **Initialize the database** (`databaseInitializer.initializeDatabase`)
   - `executeSeedData` reads `db/optimus-minimal.sql`, executes every statement to create the
     schema, inserts the initial data (roles, users, categories and so on) and runs custom
     initialization logic such as ensuring the built-in category exists.
   - `recordInitializationInfo` writes the `op_sys_database_info` row: `schema_version`,
     `seed_version`, `environment` (`development`, `production`, `e2e`), `node_env`,
     `app_version`, `initialization_source` (`auto`, `manual`, `migration`) and a JSON
     `metadata` field.
2. **Create the administrator user** (`createAdminUser`): checks whether the account already
   exists, hashes the password with bcryptjs, inserts the row into `op_sys_user` and assigns the
   administrator role in `op_sys_user_role`.
3. **Record system information** (`setSystemInfo`): updates the `metadata` field of
   `op_sys_database_info` with `siteName`, `siteDescription`, `initializedBy` and
   `initializedAt`.

## How "already initialized" is decided

1. If the `op_sys_database_info` table does not exist, the check returns "not initialized"
   immediately, without further probing.
2. When the table exists, the record is looked up for the current `environment`. A record means
   initialized; no record or a failed query means not initialized.

## Guard behaviour

- **Global protection** — by default every endpoint requires an initialized system.
- **Escape hatch** — mark the few endpoints that must work before setup with
  `@AllowBeforeInitialization()`.
- **Five-second cache** — the status is cached under the `system-guard` namespace, key
  `initialization-status`, for 5 seconds to avoid a database query per request. The cache goes
  through the local `ICacheService` instance on purpose: this guard runs on every request, so it
  must never take the `cache-remote` cross-service HTTP path.
- **Cache invalidation** — initialization clears the cache automatically; `initializationGuard.clearCache()`
  can also be called manually.

### Marking an endpoint as pre-initialization

```typescript
import { AllowBeforeInitialization } from "../../shared/decorators/allow-before-initialization.decorator";

@Controller("setup")
export class SetupController {
    @Get("status")
    @AllowBeforeInitialization()  // reachable before initialization
    async getStatus() {
        // ...
    }

    @Post("initialize")
    @AllowBeforeInitialization()  // reachable before initialization
    async initialize() {
        // ...
    }
}
```

### Default behaviour

Endpoints without `@AllowBeforeInitialization()` respond with HTTP `403` while the system is not
initialized:

```json
{
  "code": "SYSTEM_NOT_INITIALIZED",
  "message": "<initialization required>",
  "detail": "<see /api/setup/status or POST /api/setup/initialize>"
}
```

Once the system is initialized, the same endpoints work normally.

### Guard order

Both guards are registered as `APP_GUARD` providers in `app.module.ts`, in this order:

1. **InitializationGuard** (highest priority) — checks whether the system is initialized and
   rejects requests that are neither marked nor initialized.
2. **UnifiedAuthGuard** — performs authentication and permission checks; only requests that passed
   the initialization guard reach it. See the
   [guards README](src/shared/guards/README.md).

### Cache details

- **TTL:** 5 seconds.
- **Cached value:** the initialization status (boolean).
- **Cleared:** automatically after initialization completes, or manually through
  `initializationGuard.clearCache()`.

## Endpoints reachable before initialization

| Endpoint | Source | Purpose |
| --- | --- | --- |
| `GET /api/setup/status` | `src/system/setup/setup.controller.ts` | Report system status |
| `POST /api/setup/initialize` | `src/system/setup/setup.controller.ts` | Initialize the system |
| `GET /api` | `src/health.controller.ts` | Liveness check (returns `OK`) |
| `GET /api/health` | `src/health.controller.ts` | Detailed health check |
| `GET /api/metrics-lite` | `src/health.controller.ts` | Lightweight process metrics for probes |

The three health endpoints sit on `@Controller()` with no route prefix; the `/api` segment comes
from `setGlobalPrefix` in `main.ts`, which is why their real paths are `/api`, `/api/health` and
`/api/metrics-lite`.

## Failure modes

- **Cache consistency** — after initialization the cache is cleared automatically, but a request
  arriving while initialization is still running may see the old value for at most 5 seconds.
- **Database connection** — the guard needs a database connection to check the status; if the
  query fails it assumes the system is *not* initialized, and the failure is not cached, so the
  next request queries the database again instead of reusing a wrong answer for 5 seconds.
- **Performance** — the cache exists so that the global guard does not query the database on every
  request.
