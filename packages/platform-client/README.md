# @mosaic-base/platform-client

A server-side client for Mosaic Base platform capabilities: OSS uploads, short links, environment info and cross-service user profile lookups. Zero third-party dependencies, Node 18+.

Until this package existed, every sub-service read the `optimus-api` controller sources and wrote its own `fetch` wrapper. It collects the contract in one place — paths, request body shape, response unwrapping and field names stop being every consumer's problem.

Builds come from the workspace and its real artifacts; do not assume a matching version is published to public npm. Package selection, the server-side boundary and the doc-example checks are in the [SDK entry point](../../docs/SDK.md). From the repository root:

```bash
pnpm --filter @mosaic-base/platform-client build
```

```ts
import { randomUUID } from "node:crypto";
import { PlatformClient, extractClientToken } from "@mosaic-base/platform-client";

const platform = new PlatformClient({ baseUrl: process.env.MOSAIC_API_URL! }); // e.g. http://core:8084/api

// Upload as the initiating user; an explicit retry must reuse the same operationId.
const operationId = randomUUID();
const token = extractClientToken(req)!;
const media = await platform.uploadFile(
    { buffer: file.buffer, mimetype: file.mimetype, originalname: file.originalname },
    { token, uploadId: operationId, business: "external-task-proof" },
);

// Private media keeps its session check — never treat contentUrl as an anonymous public link.
const content = await platform.downloadFile(media.id, { token });

// Short link
const link = await platform.createShortLink({ token, target: { activity: "a1" }, remark: "promo channel" });

// Environment info (anonymous, cached by TTL)
const { rootDomain } = await platform.getEnvironment();
```

## Three things that bite

**1. A short link returns a site-root-relative path, not an absolute URL.**
`createShortLink()` gives a `url` like `/public/short-link/resolve/<token>`. This package does not prepend a domain for you — which domain is right depends on the distribution channel (in-site, SMS, QR code), and a short link with the wrong domain is worse than none. Build an absolute address yourself from `getEnvironment().rootDomain`.

**2. Uploads distinguish public addresses from private content.**
Client uploads are always the `client-media` purpose with private access and return `id`, `contentUrl`, an optional `thumbnailContentUrl`, `storageId`/`storageName`/`storageState`, file type and size. Read the real bytes with `downloadFile(id, { token, variant })`, which still checks the user, realm and connection state. The SDK exposes no provider keys or raw records and never chooses a bucket or provider. `publicUrl` exists only when the platform explicitly returns public media.

**3. Errors come in two classes with different retry policies.**
- `PlatformApiError`: the platform **responded** but the operation failed (carries `endpoint` / `status` / `code`, sometimes `failureCode` / `operationId`). Handle it by status: 409 means the operation conflicts or is still running, and 503 may leave an operation pending cleanup.
- Anything else (`TypeError: fetch failed`, `TimeoutError`): the platform was never reached. Rethrow it as-is, and on an explicit retry reuse the same `uploadId` — do not start another operation or switch connections.

`STORAGE_WRITE_REJECTED` means the upstream explicitly refused the write; after an administrator fixes the permission or credential, start a new upload operation deliberately — the SDK never silently swaps the connection or revision of an old one. `UPLOAD_CLEANUP_PENDING` / `UPLOAD_RESULT_UNKNOWN` mean the result is not confirmed yet: keep the operation identity and wait, or let a storage administrator handle it. Completed results are retained for at least 24 hours, and a file deleted after a successful upload is not recreated by replaying an old `uploadId`.

## Profile lookups

`getUserProfileBasic` / `getUserProfileFull` take a `serviceToken` you already hold plus a `userId` (URL-encoded into the path). They need the `user-profile:read-basic` / `user-profile:read-full` grants, and their errors are deliberately distinct: 404 means the user does not exist, 403 means this service lacks the grant (or is not registered / is offline), and 401 means the token is not a valid service token — for example a user token passed by mistake.

## Why this package does not depend on @mosaic-base/server-sdk

Issuing tokens belongs to `server-sdk`; this package only passes a token you already have. Adding a dependency just to look layered would introduce a runtime dependency nothing here uses. When a grant-authorized service-identity interface appears, prefer having the caller pass a token minted by `server-sdk` rather than making this package depend on it in reverse.

Identity introspection (`introspect` / `getServiceToken` / `verifyServiceToken` / `hasGrant`) lives in `@mosaic-base/server-sdk`. The two packages keep separate jobs: that one answers *who are you*, this one answers *do this for me*.

## Enforcement

Calling these platform endpoints with a bare `fetch` is caught by CI (`pnpm check:sdk-usage`). The rule applies only to new or modified code; existing violations are not backfilled.

## Develop

```bash
pnpm build   # tsc
pnpm test    # compiles first, then runs dist with the Node test runner
```

## Multiple connections and failure recovery

The upload location is chosen by Core for the fixed `client-media` purpose; the SDK sends no provider, bucket or object key. Every later read locates the file by its registered connection, so changing the default connection never rewrites historical addresses.

Besides the HTTP `status` and business `code`, a `PlatformApiError` can carry a safe `failureCode` / `operationId`. When a network response is lost, reuse the same `uploadId`: a 409 can mean the operation is still running, and `UPLOAD_CLEANUP_PENDING` / `UPLOAD_RESULT_UNKNOWN` on 503 mean availability is unconfirmed — keep the operation identity and wait, or hand it to a storage administrator.

`clearCache()` drops the cached environment info for tests and long-running processes.
