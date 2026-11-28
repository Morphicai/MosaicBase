# Mosaic Base names and identifiers

The product is **Mosaic Base**. Morphix is the copyright holder. The workspace is
`mosaic-base`; its packages use the `@mosaic-base/` scope. These are source and artifact names;
public package and stable image publication are separate release steps.

| Product role | Catalog key | Compose service | Package and source |
| --- | --- | --- | --- |
| Mosaic Core | `mosaic-core` | `core` | [`@mosaic-base/core`](../packages/core/package.json) |
| Mosaic Portal | `mosaic-portal` | `portal` | [`@mosaic-base/portal`](../packages/portal/package.json) |
| Mosaic Admin | `mosaic-admin` | `admin` | [`@mosaic-base/admin`](../packages/mosaic-admin/package.json) |
| Mosaic Default Site | `mosaic-default-site` | `default-site` | [`@mosaic-base/default-site`](../packages/default-site/package.json) |

The service names in Compose also act as private DNS names. The catalog keys identify
services at runtime. For Default Site, `mosaic-default-site` is also its Shell app ID:
Core registers it, assigns it ownership of the browser and Node mappings, and projects its
derived identity to the renderer and Portal’s session handoff. The [independent official website](https://github.com/Morphicai/mosaic-site)
has its own application identity, `mosaic-official-site`; it is registered separately when deployed.
[Mosaic Shell](../packages/shell/README.md) is a library and has no pages, service or port of its own.
The [CLI](../packages/cli/README.md) runs as `pnpm mosaic`.

| Integration surface | Current contract |
| --- | --- |
| SDK | `MosaicClient` / `createMosaicClient` in [Client SDK](../packages/client-sdk/src/index.ts); `MosaicServerSdk` / `MosaicServiceClient` in [Server SDK](../packages/server-sdk/src/index.ts) |
| Configuration | `MOSAIC_API_URL` for Core's API base address (including `/api`); `MOSAIC_PORTAL_BASE_URL` for Portal's private origin; `MOSAIC_SITE_URL` for the renderer's private origin; `MOSAIC_INTERNAL_CALL_SECRET` for trusted internal requests |
| Discovery and transport | `/.well-known/mosaic-manifest`, `x-mosaic-*` request headers and [Admin Embed](../packages/admin-embed/README.md) messages such as `mosaic:handshake` |
| Service identity | HKDF salt `mosaic-service-token-v1`, service token issuer `mosaic`, default audience `mosaic-internal` |
| Local state | `/data/sqlite/mosaic.db` in the standard image stack; `~/.mosaic-cli` for CLI state |

This contract is for fresh installations. Previous Optimus SDKs, application registrations,
tokens, CLI state and databases are outside its upgrade scope. Historical migrations, archived
docs and the legacy SQL snapshot retain original identifiers. Internal `op_*` table names remain.

See [Self-hosting](SELF_HOSTING.md) for the two startup modes and
[Environment](ENVIRONMENT.md) for the configuration and secrets contract.
