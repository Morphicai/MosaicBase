# File storage and object storage

The default install writes original files and thumbnails to Core's `/data/media` volume. The
`mosaic_content` PostgreSQL database stores the file catalog, storage connections, encrypted
credentials, operation records and content references. A remote connection stores its bytes in
its own volume or a private object bucket. Preserve those bytes together with the content database
and storage encryption key for [recovery](SELF_HOSTING.md#persistence-stop-and-recovery).

In the PostgreSQL install, the Media Library can publish PNG, JPEG, GIF, WebP, MP4, WAV and PDF files.
MP4 and WAV are served inline. PDF is served as an attachment. Image fields still accept only
images. The size limit for direct uploads is 10 MB.

## Providers

Connections and file ownership live in the database, and several connections can exist at once.
RustFS, R2, Supabase, AWS S3 and TOS share the S3 object driver; Aliyun OSS uses its vendor SDK.
Every file records its connection and the real location of the original and its thumbnail.

The console's `/storage` page manages connections, candidate configurations, upload locations and
pending operations in one place. A file always belongs to the connection selected at upload time —
changing the default never migrates or redirects existing files.

| `STORAGE_PROVIDER` | Service | Endpoint | Region | Default addressing |
| --- | --- | --- | --- | --- |
| `local` | Core's local filesystem | none | none | local directory |
| `rustfs` | self-hosted RustFS | `http://<private-hostname>:9000` | `us-east-1` | path-style |
| `r2` | Cloudflare R2 | `https://<account-id>.r2.cloudflarestorage.com` | driver-fixed `auto` | path-style |
| `supabase` | Supabase Storage S3 | `https://<project-ref>.storage.supabase.co/storage/v1/s3` | the project's real region | path-style |
| `s3` | AWS S3 or another S3-compatible service | AWS may be omitted (the SDK derives it from the region); other services take their real address | the real region | virtual-hosted |
| `tos` | Volcano Engine TOS | for example `https://tos-s3-cn-beijing.volces.com` | for example `cn-beijing` | virtual-hosted |
| `aliyun` | Aliyun OSS | configured with `ALIYUN_OSS_*` | the OSS region | vendor SDK |

Endpoints and regions come from the respective console; example hostnames must be replaced. TOS
requires its **S3-compatible endpoint**; Supabase requires the S3 endpoint that includes
`/storage/v1/s3`. Use HTTPS for cloud production endpoints — RustFS may use plain HTTP inside a
private project network.

The presence of configuration does not mean a cloud account has been accepted. By current
decision, the four cloud services ship code and variables first, while real test buckets and
credentials are verified later: see the
[overall status table](PUBLIC_BUILD_REQUIREMENTS.md) (Chinese) and the
[cloud verification backlog](../openspec/changes/storage-cloud-provider-verification/tasks.md).
Local RustFS results do not substitute for cloud runs.

## Adding a connection in the console

1. Give Core a stable `MOSAIC_STORAGE_SECRET_ENCRYPTION_KEY` and add each custom endpoint exactly
   to `MOSAIC_STORAGE_ALLOWED_ENDPOINTS`, then restart. Pure `local` needs no root key.
2. With an account that holds `platform:storage:write`, open **Storage**, add a connection and
   fill in the location and fresh credentials. Cloud buckets must already exist — the console
   never creates buckets or changes public bucket policy.
3. Save, then test the candidate configuration. The test performs real reads, writes and cleanup
   for both the original and the thumbnail; apply it explicitly once it passes. Saving or testing
   alone never replaces the active credentials.
4. Under **Upload locations**, choose the global default and per-purpose connections. Regular
   media, article images, site brand images and client private media can be routed separately;
   purposes without a rule inherit the default.
5. Stopping new uploads keeps existing reads working; disabling a connection makes new reads of its
   existing files fail, so confirm the affected count first. Deleting a connection requires that no
   file, rule, pending operation or retained upload identity depends on it.

A failed candidate keeps the current active configuration. Concurrent-edit conflicts keep your
input: load the latest configuration explicitly before resolving. Editors with media permission
can keep uploading and selecting images without gaining storage management rights;
`platform:storage:read` gives read-only visibility.

## Bootstrap variables (S3)

These variables are used **only to bootstrap an empty instance** — they are not the runtime source
of truth for dynamic connections. After bootstrap, Core's vendor access keys can be removed; the
encrypted credentials in the database, the dedicated root key and the deployment allow-list must
stay. You can also install with `local` first and add a remote connection later in the console. The
[no-secret template](../deploy/storage/s3.env.example) keeps the existing database, auth state and
site configuration.

| Variable | Meaning |
| --- | --- |
| `STORAGE_PROVIDER` | Bootstrap provider for an empty instance, default `local`; never overrides an existing database policy |
| `MOSAIC_S3_ENDPOINT` | S3 API address including scheme and any required path; may be omitted for native AWS |
| `MOSAIC_S3_REGION` | The provider's real region; `us-east-1` by default for RustFS, fixed `auto` for R2 |
| `MOSAIC_S3_BUCKET` | An existing private bucket; originals and thumbnails share it |
| `MOSAIC_S3_ACCESS_KEY_ID` | Backend S3 access key ID |
| `MOSAIC_S3_SECRET_ACCESS_KEY` | The matching backend secret |
| `MOSAIC_S3_SESSION_TOKEN` | Optional session token for temporary credentials |
| `MOSAIC_S3_FORCE_PATH_STYLE` | Optional `true`/`false`; follow the table above. Must be `true` for Supabase |
| `MOSAIC_S3_CREATE_BUCKET` | Default `false`; only RustFS may set it to `true` to create a missing private bucket |

Create cloud buckets in advance, with permissions covering the bucket probe, object
read/write/delete and listing. The driver never sets public ACLs or modifies bucket policy, and a
public bucket is not a substitute for platform media authorization.

Supabase uses the **S3 access key pair** generated in its Storage settings — not the anon /
publishable / service_role API keys. That S3 key bypasses RLS, so it may only live in Core; user
permissions are still enforced by Mosaic. The current integration does not include Supabase's
native TUS, browser-side RLS uploads or image transforms:
[Supabase S3 authentication](https://supabase.com/docs/guides/storage/s3/authentication).

Aliyun OSS keeps using `ALIYUN_OSS_REGION`, `ALIYUN_OSS_ACCESS_KEY_ID`,
`ALIYUN_OSS_ACCESS_KEY_SECRET`, `ALIYUN_OSS_BUCKET` and `ALIYUN_OSS_THUMBNAIL_BUCKET`, with an
optional CDN/endpoint; it does not use the `MOSAIC_S3_*` credentials.

## RustFS in Docker

The default [CMS Compose](../docker-compose.cms.yml) runs three application services and needs no
Redis. To self-host object storage, add the
[storage overlay](../examples/docker-compose.storage.yml):

```sh
# Fill in the base configuration from the self-hosting guide first, then an S3 key pair.
# Never use public default credentials.
docker compose -f docker-compose.cms.yml -f examples/docker-compose.storage.yml up -d --build
docker compose -f docker-compose.cms.yml -f examples/docker-compose.storage.yml ps
```

The overlay initializes RustFS and the empty-instance Core connection from
`MOSAIC_S3_ACCESS_KEY_ID` / `MOSAIC_S3_SECRET_ACCESS_KEY`, requires a separate stable
`MOSAIC_STORAGE_SECRET_ENCRYPTION_KEY`, and explicitly allows `http://rustfs:9000`. It creates one
private bucket on first start; when the database already holds a policy, the environment never
overrides it, so `local` or the console-selected connection remains the default. Originals and
thumbnails share one bucket by default, though a separate thumbnail bucket can be chosen when
creating a connection in the console.

The same overlay also supplies RustFS's own startup credentials, so keep both Compose inputs. If
you withdraw Core's bootstrap credentials, remove only Core's mapping and keep RustFS's own values;
rotating client credentials in the console does not change RustFS's server identity. Additional
custom endpoints must be added to the allow-list in your deployment overlay.

[Dockerfile.rustfs](../Dockerfile.rustfs) pins RustFS 1.0.1, prepares permissions on an empty
volume and runs the main process as UID 10001. RustFS's `/data` and Core's `/data` are **two
separate volumes**. Only the private-network API is used, the console is disabled, and neither the
object service nor a public-read bucket is opened to the internet.

On shutdown, keep the named volumes — never use `down -v`. This proves object retention across a
single-node rebuild; it says nothing about cluster HA or cross-instance backup. The legacy
development overlay only provides basic database/Redis/admin tooling and does not require RustFS
credentials just because storage defaults to `local`.

## Application, SDK and file lifecycle

Applications keep using the [media API](MEDIA.md) and the
[existing SDK](SDK.md) — there is no per-cloud browser SDK. An upload returns the platform file
key plus an API proxy URL; administrators can read their own private files, and anonymous clients
only read media registered as public together with its thumbnails.

The new backend keeps upload validation, public/private visibility, MIME and size checks,
thumbnails, article-reference protection and deletion semantics. Vendor errors and 403s are never
treated as "file not found"; reads resolve through the registered connection and object location,
and a provider in the URL takes no part in routing. The generic S3 integration does not claim
support for every vendor's ACLs, object versioning, lifecycle rules or native direct-upload
features.

Switching provider, bucket or endpoint never migrates files automatically. Existing MinIO
configuration is no longer supported: an old MinIO data directory is not mounted into RustFS and
old records are not rewritten. If you still run a MinIO instance, plan object copying,
metadata/article-reference handling and byte-level verification separately; existing local
experience data is not cleaned up in this round.

## Connection configuration and stable access

The control API is `/api/system/storage` and requires the separate `platform:storage:read` /
`platform:storage:write` permissions. After creating a connection, test the exact candidate
revision, then commit the active revision, status, default connection and purpose mapping
together through `configuration/commit`. A connection's provider, endpoint, region, bucket,
`rootId` and prefix are immutable — a location change means a new connection. Stale
`expectedConfigRevision` / `expectedRowRevision` values return 409.

Purposes are fixed to `media`, `article-image`, `site-brand` and `client-media`; entry points and
permissions are validated server-side, and `business` is only a classification label. The default
location can be cleared explicitly: with no matching rule, uploads stop — there is no fallback to
`local`. `draining` stops new uploads, `disabled` rejects new reads of platform objects; bytes
already issued and signed URLs are not recalled instantly.

| Deployment constraint | Purpose |
| --- | --- |
| `MOSAIC_STORAGE_SECRET_ENCRYPTION_KEY` | Base64 of 32 random bytes: an independent AES-256-GCM storage root key. Not needed for `local`; remote hosted credentials require it and it must stay stable |
| `MOSAIC_STORAGE_LOCAL_ROOTS` | Optional secret-free JSON mapping `rootId` → absolute directory; when unset, only the `default` root behind `STORAGE_DATA_DIR` exists |
| `MOSAIC_STORAGE_ALLOWED_ENDPOINTS` | Secret-free JSON array of URLs; custom endpoints from the console must match exactly, and Supabase includes the `/storage/v1/s3` path |

Credentials are written through an authorized POST; read-back exposes only configured state and
revision identity — never the key. Deployment variables bootstrap an empty instance only; existing
connections use encrypted snapshots, so changing an environment variable is not an online
rotation. Inject the root key through a protected environment — see [ENVIRONMENT](ENVIRONMENT.md).

When the database already holds hosted credentials, a missing or wrong storage root key refuses
Core startup instead of starting an instance that cannot read its objects. A scheduled health
check updates its timestamp and health projection every five minutes; it never rewrites connection
state, default locations or purpose rules.

The `.mosaic-storage-root` marker in a `local` root directory is generated when the connection is
created and confirms that the same dataset is mounted; keep it with the media volume. If the
marker is missing or does not match, file operations fail explicitly and the directory is never
re-initialized, while other Core modules keep running. The console accepts neither arbitrary
paths nor hand-typed root identities.

Public URLs stay at `/api/proxy/file/:fileKey` and never expose the physical bucket or object key.
Authenticated admin reads use `/api/files/:id/content`, clients use `/api/files/:id/client-content`;
both support `variant=thumbnail`. Private content checks owner type, realm and user, and responses
are `no-store`. SDK: [platform-client](../packages/platform-client/README.md).

Pending operations are listed through `GET /api/system/storage/operations` with `storageId`,
`status`, `page` and `pageSize`, returning `items` / `total` / `page` / `pageSize` / `totalPages`.
`status=unfinished` queries unfinished items directly, so old failures are not hidden by newer
successful records. Recovery of a disabled connection stays paused until the connection is
re-enabled. When an upstream write or delete outcome is unknown, the operation enters `attention`
— no implicit SDK retry and no silent connection switch.

A confirmed upload identity is retained for at least 24 hours: even if the file is deleted in the
meantime, deleting the connection cannot destroy the idempotency record. After an explicitly
cleaned-up failure, the same `uploadId` and request can resend the bytes and still target the
original connection/revision; media that succeeded and was later deleted by a user is not
recreated by a resend.

## Converting ownership of existing media

Structural migrations never guess the ownership of old records. Unowned media makes file
operations report `STORAGE_SETUP_REQUIRED` while other business modules keep running. Configure
and verify the source connection first, then run from a protected process:

```sh
# Build Core first and pass the existing database's DATABASE_PROVIDER plus its connection variables.
# The command loads no .env, runs no migration, seed or Core bootstrap.
mx-env run --profile deployment -- node packages/core/scripts/storage-inventory.cjs inventory
mx-env run --profile deployment -- node packages/core/scripts/storage-inventory.cjs apply manifest.json --apply
```

The manifest is an explicit `FileMapping` array defined in
[storage-inventory.service.ts](../packages/core/src/system/oss/storage-inventory.service.ts):
each entry carries `fileId`, the inventoried `recordFingerprint`, `storageId`,
`ownerKind` / `ownerRealm`, plus the original/thumbnail variant, platform `fileKey`, real
`objectKey`, `locationKind`, MIME, size and SHA256. Every object is HEAD-checked and byte-verified
before it is registered in one short transaction; ambiguous platform keys, unknown locations or
verification mismatches reject the whole batch — no renaming, no partial writes. Original media
IDs and URLs are preserved.

## Cloud acceptance

Prepare an independent private test bucket per service, enter the S3 variables through the
mx-env interface described in [ENVIRONMENT](ENVIRONMENT.md) — keys never enter Git, chat or the
browser. After building Core you can run:

```sh
mx-env run --profile storage-r2 -- node scripts/storage-provider-acceptance.mjs
```

The profile name is an example — create it in your own mx-env configuration. The
[acceptance script](../scripts/storage-provider-acceptance.mjs) creates and deletes no buckets: it
uploads a few bytes under a random prefix for this run, verifies real stream reads, signed reads,
size and anonymous denial, then removes only the objects it created. It never prints keys or
signed URLs. Media and article flows in a real application are accepted separately against the
candidate release.

References: [RustFS Docker](https://docs.rustfs.com/en/installation/container/docker),
[R2 AWS SDK v3](https://developers.cloudflare.com/r2/examples/aws/aws-sdk-js-v3/),
[Supabase compatibility matrix](https://supabase.com/docs/guides/storage/s3/compatibility),
[TOS S3 SDK](https://docs.volcengine.com/docs/TorchObjectStorage/AccessingTOSUsingAWSS3SDK?lang=zh).
