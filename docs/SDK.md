# SDK guide

The product is Mosaic Base (short: Mosaic) and owned packages are published under `@mosaic-base/*`. Package names and SDK export names are separate concerns: existing Mosaic class/factory names are still the real exports, and the remaining rename work is tracked in [naming](NAMING.md). Consume packages from this repository's workspace and its actual build artifacts — do not assume any target version exists on public npm. Out-of-repo applications and packages install, build and deploy on their own through the [developer kit](DEVELOPER_KIT.md); they never borrow platform source or `node_modules`.

## From zero to first call

Prerequisites: a running Mosaic Base instance (see [Quick start](../README.md#quick-start--run-it))
and a completed `/setup`. The examples use the quick-start Portal address. Use the configured Portal origin for other installs, and replace account and password placeholders with your Setup credentials.

### Tier 1 — public read (no authentication)

```sh
curl -fsS http://127.0.0.1:8086/api/public/site | jq -r '.data.name'
```

```js
// Node.js — public read
const res = await fetch('http://127.0.0.1:8086/api/public/site');
if (!res.ok) throw new Error(`Site request failed with HTTP ${res.status}`);
const { data } = await res.json();
console.log(data.name);
```

### Tier 2 — admin session read/write (Setup account)

```sh
# Login
TOKEN=$(curl -s -X POST http://127.0.0.1:8086/api/login \
  -H 'Content-Type: application/json' \
  -d '{"account":"<YOUR_ACCOUNT>","password":"<YOUR_PASSWORD>"}' \
  | jq -r '.data.accessToken' | sed 's/Bearer //')

# Create a content model
curl -s -X POST http://127.0.0.1:8086/api/manage/content/site/models \
  -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"kind":"multiple","modelKey":"posts","label":{"zh-CN":"文章","en-US":"Posts"},"fields":[{"key":"title","type":"text","label":{"zh-CN":"标题","en-US":"Title"},"localized":true,"required":true}]}'
```

```js
// Node.js — admin session
const login = await fetch('http://127.0.0.1:8086/api/login', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ account: '<YOUR_ACCOUNT>', password: '<YOUR_PASSWORD>' }),
});
const { data: { accessToken } } = await login.json();

const models = await fetch('http://127.0.0.1:8086/api/manage/content/site/models', {
  headers: { Authorization: accessToken },
});
console.log(await models.json());
```

### Tier 3 — service identity (advanced, for standalone apps)

Server SDK requires a service identity secret delivered out-of-band (see
[DEVELOPER_KIT](DEVELOPER_KIT.md)). Not available on a fresh instance without key delivery.

```js
// Node.js — Server SDK (requires service identity)
import { MosaicServerSdk } from '@mosaic-base/server-sdk';

const sdk = new MosaicServerSdk({
  baseUrl: 'http://127.0.0.1:8086/api',
  serviceKey: '<YOUR_SERVICE_KEY>',
  serviceIdentitySecret: '<YOUR_SERVICE_IDENTITY_SECRET>',
});

const models = await sdk.getContentModels();
console.log(models);
```

Out-of-repo installs use the [developer kit](DEVELOPER_KIT.md). Its first internal closure contains Shell, AuthSDK/AuthUI, ClientSDK, ServerSDK, admin-embed, plus brand/site-contract/permission — `platform-client` is not in that closure. The generated business SDK and the second Next consumer have their own independent builds and real container/MF acceptance; the scope is listed in the developer kit's delivery matrix.

## Which SDK for which job

| Capability | Package and current usage | Where it runs |
| --- | --- | --- |
| Site, published articles, collections/dynamic content, entries, plain HTTP | [client-sdk](../packages/client-sdk/README.md) | Browser or public SSR; contains no Auth client |
| Login configuration, sessions, auth transactions | [auth-sdk](../packages/auth-sdk/README.md) | Browser client, or a server-side client created per request |
| React login panels and context | [auth-ui](../packages/auth-ui/README.md) | React; depends on the standalone AuthSDK |
| Service identity, introspection, internal service calls | [server-sdk](../packages/server-sdk/README.md) | Node server side; service-specific derived secrets never reach a browser |
| User-delegated uploads, short links, environment reads | [platform-client](../packages/platform-client/README.md) | Node server side; identity requirements follow each API — a service identity never substitutes for a user identity |
| Controlled admin page handshake, context and identity renewal | [admin-embed](../packages/admin-embed/README.md) | Admin sub-application browser pages; not a customer-facing identity protocol |

For an application using Shell, its runtime SDKs come from the global MF registry by capability ID.
The workspace packages above supply implementations, types and adapters. See the
[MF capability catalog](#mf-capability-catalog) for the current producers, hosts and consumers.

## Where packages come from

Inside the repository, install with the pinned Node/pnpm versions and build the packages you need plus their workspace dependencies. Out of the repository, install through the [developer kit](DEVELOPER_KIT.md).

## Build and verify

The admin write protocol for articles, conflict handling and fixed-snapshot previews are covered by the [content guide](CONTENT.md); the public ArticleSDK still only reads the published projection.

Files go through the existing media API and the user-delegated upload interface — no per-vendor browser storage SDK is needed for RustFS, R2, Supabase, AWS S3 or TOS. Connections, credentials and upload-purpose rules are managed by Core; public/private status and article reference rules stay uniform across the platform. `platform-client.uploadFile` retries explicitly by reusing the same `uploadId`, accepts only a real user identity, and returns the confirmed connection identity plus the authenticated `contentUrl`; private bytes are read back with `downloadFile`. Callers never submit a vendor, bucket or physical object key. Variables, service boundaries and the cloud items still to be verified are in [storage](STORAGE.md).

The [Mosaic official site](https://github.com/Morphicai/mosaic-site) maintains public developer
documentation. Run `pnpm check:examples` in that project to compile its current examples.
These commands in the Base repository verify the retained legacy renderer and fixtures:

```sh
pnpm --filter @mosaic-base/default-site check:doc-examples --compile-only
pnpm --filter @mosaic-base/default-site check:doc-examples
pnpm --filter @mosaic-base/default-site test:documentation
```

- `--compile-only` compiles the shared examples and needs no running Core.
- The plain `check:doc-examples` also compiles the [legacy documentation fixtures](../examples/mosaic-official-docs/src/components/docs/examples.ts) and runs the applicable public API / anonymous-session reads; it needs an isolated Core plus explicit service identity configuration for that application.
- `test:documentation` checks the retained legacy renderer and expects a Portal with the old Docs
  image already registered. The current Content package cannot serve those pages. None of these
  commands perform real cloud authorization, SMS/email delivery or arbitrary business writes.

Public SSR uses an absolute API URL and never puts user cookies or `Authorization` headers into a shared client. Browsers use same-origin `/api`. The ServerAuthSDK is created per request, and server-side secrets are used only inside protected process environments.

## Content and runtime rules

- Add new pages and search content to the shared bilingual catalog in the [official site repository](https://github.com/Morphicai/mosaic-site). Keep the platform's legacy fixture for compatibility checks.
- Documentation defaults to English and is selected with `?locale=zh-CN` or `?locale=en-US`. Documentation language is managed separately from article/site language settings.
- Article and site SDKs merge only in-flight reads; the entries SDK caches with a 60-second TTL by default. Saving in the admin console does not push updates to every open application — see the [entries guide](TRANSLATIONS.md).
- Documentation covers the delivered Shell/MF, Zone/Notes user flows and the app skill. Out-of-repo artifacts and deployments come from the developer kit. Public npm releases and local artifact delivery are tracked separately.

## Shell / MF integration

[Mosaic Shell](../packages/shell/README.md) is a library, not an HTTP service. Core owns the registry and both sets of artifacts; Portal serves public Browser assets from `/mf/<digest>/`. Default Site and independent applications consume the same capability IDs, with their own service identity and request context. See [release and access management](MF_REGISTRY.md).

### MF capability catalog

| Producer | Capability ID | Target | Purpose |
| --- | --- | --- | --- |
| `mosaic.shell` | `mosaic.shell` | Browser + Node | Shell startup and scoped SDK loading |
| `mosaic.shell` | `mosaic.http` | Browser + Node | Request-scoped HTTP for SDK factories |
| `mosaic.shell` | `mosaic.navigation` | Browser + Node | [Resolve page links](#unified-page-navigation) |
| `mosaic.shell` | `mosaic.locale` | Browser + Node | Read locale on Node. Read, set and subscribe in Browser |
| `mosaic.shell` | `mosaic.storage` | Browser | Host-supplied key/value cache |
| `mosaic.auth` | `mosaic.auth` | Browser + Node | Sign-in, session reads and Portal renewal |
| `mosaic.content` | `mosaic.site.config` | Browser + Node | Public site configuration |
| `mosaic.content` | `mosaic.i18n` | Browser + Node | Translation entries by namespace and language |
| `mosaic.content` | `mosaic.content.articles` | Browser + Node | Published article lists and details |
| `mosaic.content` | `mosaic.content.dynamic` | Browser + Node | Published keyed text, images and links |
| `mosaic.content` | `mosaic.content.entries` | Browser + Node | Public model entries and metadata groups |
| `mosaic.commerce` | `mosaic.commerce.buyer` | Browser | [Buyer checkout, orders and subscriptions](../packages/commerce-web-sdk/README.md) |

These IDs are used when the Mosaic generation is selected. The [entry guide](public-build/MOSAIC_APPLICATION_ENTRIES.md#官方-sdk-迁移表) gives the legacy equivalents. Use `getOfficialSdk(shell, bootstrap, id)` when a host must handle either generation.

Shared capabilities are selected together with their producer's package and all declared targets. For a V2 application, `sdkRequirements` can declare a dependency such as `{ "id": "mosaic.auth", "target": "browser", "major": 1 }`. The workbench displays the requirement as discovery metadata. SDK selection, credentials and business permissions are approved separately. Consumer loading is unobserved in the registry. The [Notes example](../examples/mosaic-notes/README.md#select-the-shell-and-mf-capabilities) publishes `app.mosaic-notes.personal` as a business extension enabled from the global registry. Its capability never substitutes for a platform capability, and access to its Node files does not grant access to note data.

### Unified page navigation

Navigation major 2 uses `mosaic.navigation` in the Mosaic generation and `platform.navigation` in the legacy generation. The Shell startup contract remains major 1. Existing major 1 SDK consumers interpret bare paths as global logical paths and pass `{ local: true }` for the current mount.

1. In **Service management**, approve a stable name for the page entry. Use **Mapped domains only** when the application should be available exclusively on its published domains.
2. In **Domain mappings**, mount the complete entry at a domain root or a prefix such as `https://store.example.com/mall`. Choose **Preferred link** on one enabled mount. Enable `site` for browser navigation requests and `assets` for the Shell projection.
3. In **Site navigation**, select the approved page and enter the path within it. A named entry also accepts an address such as `mosaic://shop/orders` if `shop` is an approved name in this installation. The editor stores the page binding and the application-relative suffix. Literal links keep their normal browser behavior.

#### Browser MF host

For a browser-only document, fetch the selected projection once with `readPublicBootstrap(appId, { format: 3 })`. A server-rendered document uses the Browser projection its server pinned. See [registry bootstrap choices](MF_REGISTRY.md#consume-a-capability).

Pass the Gateway page mount from the document host when starting Shell. A request without a mount can still resolve named targets and the primary home. Current-app paths require the mount.

```ts
import { createModuleLoader, getOfficialSdk, officialCapability, officialModule, startShell } from '@mosaic-base/shell/bootstrap'
import type { Bootstrap } from '@mosaic-base/shell'
import type { MosaicPageMount } from '@mosaic-base/common'

export async function startBrowserNavigation(bootstrap: Bootstrap, mount?: MosaicPageMount) {
  const id = 'mosaic.navigation'
  const capability = officialModule(bootstrap, id)
  if (!capability?.enabled || capability.contractMajor !== 2) {
    throw new Error('This page requires navigation major 2')
  }
  const shell = await startShell({
    bootstrap,
    loader: createModuleLoader({ target: 'browser' }),
    host: { apiBaseUrl: '/api', capabilityOptions: { [officialCapability(bootstrap, id)]: { version: 2, mount } } },
  })
  try {
    return { shell, navigation: await getOfficialSdk(shell, bootstrap, id) }
  } catch (error) {
    await shell.dispose()
    throw error
  }
}
```

Keep the Shell with the document and dispose it at host teardown. `navigation.hrefs(['mosaic://', 'mosaic://shop/orders', '/orders'])` resolves a batch. In a browser event handler, `navigation.go('/orders')` returns whether it navigated. Node returns `false` from `go()`.

At `https://store.example.com/mall/products/42`, `/orders` resolves to `https://store.example.com/mall/orders`. A named target follows the preferred mount. Use `mosaic://` for the primary home. The resolver also accepts `mosaic:///` as a root alias and rejects non-root paths under it. Named targets address approved page entries through the catalog. If a named preferred mount cannot serve the full target, the resolver can return the primary URL when the same entry still owns that full path. A mapped-only named entry and a current-mount target have no primary fallback. Unavailable targets yield `null`. A transport or response validation error rejects the request. The public path accepts validated `page`, `lang` and simple fragments.

#### Site Kit and independent link resolution

```tsx
<MosaicLink to="mosaic://">Home</MosaicLink>
<MosaicLink to="mosaic://shop/orders">Preferred shop's orders</MosaicLink>
<MosaicLink to="/orders">This shop's orders</MosaicLink>
```

Next.js Server Components import `MosaicLink` from `@mosaic-base/site-kit/server`. Client components under `SiteRuntime` import it from `@mosaic-base/site-kit/ui`. Pass the trusted Gateway page mount as `navigationMount` to `SiteRuntime`. Both components keep the same target syntax during navigation rollback on a platform that still serves the V2 public resolver.

An independent host can build real anchor addresses without a Shell runtime.

```ts
import { createPublicNavigationV2, parseMosaicPageMount } from '@mosaic-base/shell/navigation'

const mount = parseMosaicPageMount(request.headers.get('x-mosaic-page-mount'))
const resolver = createPublicNavigationV2(coreApiBaseUrl, mount)
const href = await resolver.href('/orders')
```

Use the mount header on requests received through the trusted Gateway. `coreApiBaseUrl` is the absolute API base for server-side callers. A standalone resolver provides `href` and `hrefs`. Its `go()` returns `false`. Keep login callbacks, payment returns and native links on their own contracts. Site identity and authorized API operations must be approved for the mapped origin before enabling a buyer or authenticated workflow.

See the [entry and navigation design](public-build/MOSAIC_APPLICATION_ENTRIES.md) for worked examples and the [registry operator guide](MF_REGISTRY.md#official-releases) for activation and rollback.

### Site-defined content

An authorized business developer can open **Content models** in Mosaic Admin and register a new
singleton or collection by declaring its model key, fields and menu. The administrator enables the
model, confirms its public fields and can give each role different read and write access per model.
Operators fill the generated form or list. Frontend developers use the same SDK for any enabled
model by passing its key. Public and visible records are readable through the Shell in Browser and
Node. Public results include each translated field's actual language in `fieldLocales` and omit
private fields. Use the same visitor locale for SSR and browser reads.

When an operator chooses **Choose metadata** in a content field, the record stores that source
selection. Public entry, article, site and translation reads return the resolved field values.
Publishing a metadata group updates the referencing content on the next uncached read. Operators
can keep editing the content while an unpublished source draft is pending.

To read a public model owned by an application, pass `scope: 'app:<serviceKey>'`. The same
public-field rules apply. Application backends access their private records through the
[application content HTTP API](THIRD_PARTY_ONBOARDING.md#application-owned-content).

```ts
import type { ContentEntriesSDK } from '@mosaic-base/client-sdk';

declare module '@mosaic-base/shell/contracts' {
  interface SdkRegistry {
    'content.entries': Pick<ContentEntriesSDK, 'getSingleton' | 'getRecord' | 'list' | 'getMetadata'>;
  }
}

const content = await shell.getSdk('content.entries');
const support = await content.getSingleton({ model: 'support-contact', locale: 'ja-JP' });
const speakers = await content.list({ model: 'speakers', locale: 'ja-JP', filter: { track: 'b' } });
```

### Metadata configuration

Open **Content management → Metadata** to maintain and publish reusable values. Applications that
need source data directly can use the same metadata reader in Browser and Node.

```ts
const content = await shell.getSdk('content.entries');
const group = await content.getMetadata('events.ai-workshop', { locale: 'en-US' });
const seats = await content.getMetadata('events.ai-workshop', { field: 'capacity', as: 'number' });
const query = new URLSearchParams();
if (seats) query.set('seats', String(seats.data.capacity));
```

Omit `as` to retain source types, including lists and objects. A single field can be requested as `text`, `number`, `boolean` or `link`. An inaccessible, unpublished or unconvertible value returns `null`. `fieldLocales` reports the actual language of each localized value. Declared applications read their own private groups on their backend at `GET /api/manage/content/self/metadata/groups/{key}` using their service identity and `content-record:read`.

### Public language preference

Request the official `platform.locale` capability. On Node, call `readRequestLocale({ apiBaseUrl, headers })` from `@mosaic-base/shell/bootstrap` once per incoming request (the base ends in `/api`). Pass that snapshot via `host.capabilityOptions['platform.locale']` and serialize the snapshot for browser hydration. The Node capability has only `getLocale()` and `getSupportedLocales()`. The read adapter forwards only the language Cookie and browser language hint; it never forwards session credentials.

On the browser, create `createBrowserLocaleHost(initialSnapshot)` once per document and pass the same host to each mounted Shell with `host.capabilityOptions['platform.locale']`. The adapter uses the same-origin `/api/public/locale` endpoint, loads the initial language for browser-only apps, and keeps the state across Auth Shell rebuilds. Use the locale SDK from application code:

```ts
const preference = await shell.getSdk('platform.locale') as BrowserLocale
const stop = preference.subscribe(locale => updateMyView(locale))
await preference.setLocale('zh-CN') // writes only when explicitly called
stop() // or dispose the owning Shell
```

Type `BrowserLocale` is exported by `@mosaic-base/shell`. A successful save does not navigate. React descendants of `SiteRuntime` can read the reactive preference with `useLocale()` from `@mosaic-base/site-kit/browser`; use the locale SDK to write. `useSiteLanguage()` gives the application's display language, so a route with its own language can remain fixed while the preference changes. The shared `SiteLayout` lets the host choose how to update server content. Default Site uses an App Router refresh, while Content Zone requests the localized page and layout data at the current URL.

Default resolution is saved preference, then the browser's first supported match, then `en-US`. The current preference remains distinct from the language of a particular brand string, entry or article. See [translation entries](TRANSLATIONS.md) for the explicit read pattern.

Administrator login/recovery differs from the customer AuthSDK realm session. The admin's primary identity has its own server-side `sid`; an embed's short-lived delegation is bound to the parent session, and Core introspection rejects a stale delegation after the parent signs out or the credential version changes. Business SDKs never receive the admin's primary cookie or token, and a restricted recovery identity cannot obtain a delegation either. Third-party SDK introspection caches honor their TTL when revoking — see the [admin session guide](ADMIN_LOGIN.md).

## MCP + OAuth: let an Agent manage content and applications

Mosaic Base exposes a standard Streamable HTTP MCP endpoint at `/mcp` for Pi, Claude Code and other MCP clients. Use OAuth Authorization Code + PKCE instead of putting an administrator password or long-lived Admin JWT in an Agent configuration. The same endpoint serves content, site configuration and governed application deployment without sharing one domain's scopes with another.

### Public configuration

Set these values on Core, Portal and Admin as appropriate:

```dotenv
SITE_PUBLIC_URL=https://site.example.com
SITE_DOMAIN=https://admin.example.com
MOSAIC_ADMIN_PUBLIC_URL=https://admin.example.com
MOSAIC_OAUTH_ISSUER=https://site.example.com
MOSAIC_MCP_RESOURCE_URL=https://site.example.com/mcp
MOSAIC_OAUTH_JWKS_PATH=/data/identities/oauth/jwks.json
```

Production startup fails when issuer/resource is missing. Metadata, authorization/token/registration/JWKS endpoints and resume URLs all use the configured public origin, never an untrusted Host header. Preserve the OAuth volume and platform database together during backup and Core recreation.

### Authorize a client

1. Read `/.well-known/oauth-protected-resource` (or `/mcp` suffix) and the AS metadata.
2. Register a public client at `POST /oauth/register` with a loopback or HTTPS callback.
3. Start `/oauth/authorize` with the exact callback, `response_type=code`, required scopes and PKCE S256.
4. The browser enters `/oauth/interaction/:uid` and the existing Admin password/SSO flow. Consent displays client identity, redirect URI and scopes.
5. Exchange the authorization code at `/oauth/token` using `application/x-www-form-urlencoded` and the matching verifier.
6. Call `/mcp` with the OAuth access token. Refresh at the same token endpoint when it expires.

The fifteen MCP scopes are `platform:content:read`, `platform:content:write`, `platform:content-model:define`, `platform:content-model:activate`, `platform:site:read`, `platform:site:write`, `platform:deploy:read`, `platform:deploy:write`, `platform:deploy:approve`, `platform:deploy:bootstrap`, `platform:auth:read`, `platform:auth:write`, `platform:service:read`, `platform:service:write` and `platform:service:admin`; `openid` is the separate identity scope. DCR and discovery advertise only this allowlist. Consent explains deployment reads separately from registration, repository-target grants, deployment submission and runtime control. Bootstrap and `platform:service:admin` each have separate high-risk Consent items. Bootstrap covers infrastructure credential enrollment, connection configuration and Target creation/probe/enable without implying deployment read or write. `platform:service:admin` covers Site Login registration/withdrawal on mapped domains and first-party Admin ESMApp approval/revocation, and requires a current super administrator on every call. Request every scope the workflow uses. The deployment approval consent covers explicit integration and Portal approvals.

An OAuth scope is the client capability ceiling, not proof of a business permission. Every call separately loads the current user and checks current server-side permissions. Built-in blog calls use current `platform:content:*`, while site configuration also requires current `platform:document:*`. Deployment reads require current `platform:deploy:read`; preview, registration and repository-target grants require current `platform:deploy:write` plus repository operator scope. Triggering or controlling `appId` in `envName` requires the dynamic `deploy:{env}:{app}` permission, even when the token and user have `platform:deploy:write`. Repository, target and integration checks remain additional gates.

| Deployment tools | OAuth scope | Current business authorization |
| --- | --- | --- |
| `deploy_list_repositories`, `deploy_list_branches` | `platform:deploy:read` | `platform:deploy:read` and current repository operator/namespace visibility |
| `deploy_list_targets`, `deploy_list_applications`, `deploy_list_deployments`, `deploy_get_deployment`, `deploy_get_application_status` | `platform:deploy:read` | `platform:deploy:read`; command recovery is also restricted to the submitting user |
| `deploy_preview_application`, `deploy_register_application`, `deploy_grant_repository_target` | `platform:deploy:write` | `platform:deploy:write`, repository operator/namespace scope and domain/source/branch or active-Target rules |
| `deploy_sync_application` | `platform:deploy:write` | Current deploy write, repository operator/namespace scope and deploy permission for every environment in the old and new declarations |
| `deploy_get_environment_configuration`, `deploy_get_origin_preview`, `deploy_get_approval_candidate` | `platform:deploy:read` | Current deploy read and `deploy:{env}:{app}` |
| `deploy_update_environment_configuration` | `platform:deploy:write` | Current deploy write and `deploy:{env}:{app}` |
| `deploy_start_application_secret_enrollment` | `platform:deploy:write` | Current deploy write and `deploy:{env}:{app}`. The original Admin user submits the one-time form |
| `deploy_get_application_secret_enrollment` | `platform:deploy:read` | Current deploy read, `deploy:{env}:{app}` and original initiator |
| `deploy_trigger_deployment`, `deploy_start_application`, `deploy_stop_application`, `deploy_restart_application` | `platform:deploy:write` | Current `deploy:{env}:{app}` plus target, grant and active-release checks. A new managed Git deployment requires the confirmed full `expectedCommitSha` |
| `deploy_approve_integration` | `platform:deploy:approve` | Current `platform:deploy:approve` and `deploy:{env}:{app}` |
| `deploy_approve_application` | `platform:deploy:approve` | Current `platform:service:write` and `deploy:{env}:{app}` on the deployment-owned application declaration |
| Repository/Target setup writes | `platform:deploy:bootstrap` | Current bootstrap business permission and current super administrator; never inferred from deploy write |
| Repository bind exception | `platform:deploy:write` or `platform:deploy:bootstrap` | Deploy write additionally requires current connection operator and explicit namespace authorization; bootstrap requires current super administrator |
| `service_list`, `service_list_applications`, `service_get_application`, `portal_domain_list`, `portal_domain_history` | `platform:service:read` or `platform:service:write` | Current `platform:service:read` |
| `service_upsert_manual`, `service_remove_manual`, `service_register_application`, `service_set_application_enabled`, `service_remove_application` | `platform:service:write` | Current `platform:service:write`; manual upsert forbids `adminEsmApp` |
| `service_approve_application` | `platform:service:write` (plus `platform:service:admin` when setting `esmAppEntries` or `trustEsmAppCode`) | Current `platform:service:write`; approving first-party Admin ESMApp additionally requires `platform:service:admin` and a current super administrator |
| `portal_domain_preview`, `portal_domain_publish`, `portal_domain_approve_request`, `portal_domain_disable`, `portal_domain_rollback` | `platform:service:write` | Current `platform:service:write`; `portal_domain_publish` and `portal_domain_preview` omit `identity` |
| `service_revoke_esmapp`, `portal_domain_set_identity` | `platform:service:admin` | Current super administrator on every call |

Existing tokens gain neither site, deployment nor bootstrap scopes automatically. Repeat browser Consent and request only the additional scopes needed when upgrading access; a content-only token cannot discover or directly call `deploy_*` tools, and a deployment-only token cannot discover or call `cms_*` tools. A super administrator can revoke a compromised dynamic client and all of its grants at `POST /oauth/clients/{clientId}/revoke`.

Deployment tools return new per-tool DTOs rather than domain entities or Admin responses. Repositories expose only repository identity/state and connection id/name/provider; Targets expose identity, driver/capabilities, probe state; applications and previews expose identity, digest, domains, service build/source-type summaries and environment entries containing only `key`, `kind` and `required`. Grants expose only ids, version, state, verification time and the last stable operation code. Deployment and application-status DTOs expose deployment/application/target/environment ids, `commandId`, attempt/runtime state, timestamps, stale/deploying flags, digest, source revision, safe URLs and integration status. URLs must be HTTP(S), contain no userinfo and match a declared application domain, the configured Target host or the deployment’s persisted runtime origin. The last is visible only with the corresponding app/environment deploy permission; query strings and fragments are removed even on an allowed host.

Application summaries returned by `deploy_list_applications`, registration and sync tools expose `displayName` together with `displayNameSource` (`override`, `manifest` or `name`). An Admin override set in the application detail takes precedence over the manifest `displayName` and is not changed by `deploy_sync_application`.

`deploy_get_origin_preview` returns the selected environment's explicit `origin` (or null) and its planned Coolify `domains`. It reads the registered manifest without making a network probe. Use the current manifest digest when deploying an explicit origin.

Raw YAML, environment defaults/overrides/ref targets, `repoRef`, `credentialRef`, `driverConfig`, key material, tokens, supplier refs/raw responses, raw runtime state and failure-log tails are not MCP result fields. The same boundary applies to error details and MCP OperationLog metadata; do not infer that an omitted Admin field is available through another deployment tool.

### Approving a delivery

After the supplier build has settled, call `deploy_get_approval_candidate` with
`appId`, `envName` and `targetId`. Its integration and Portal stages have
separate `approval` argument objects, or null while no approval is available.
The Portal stage shows candidate paths, route planes, the allowed requested `grantCodes`,
and any previously approved paths for the environment.

- For integration approval, pass `integration.approval` to
  `deploy_approve_integration`. It contains `appId`, `envName`, `targetId`,
  `deploymentId` and `expectedManifestDigest`.
- For Portal approval, pass `portal.approval` to `deploy_approve_application`
  and add the reviewed `grants` array. Use `[]` if approving no grants. The
  reference contains `appId`, `envName`, `targetId`, `deploymentId`,
  `serviceId`, `expectedServiceRevision`, `expectedSourceRevision` and
  `expectedFingerprint`. Both tools check live permissions and the current
  healthy release. Portal approval also checks fresh deployment identity.

After a timeout or stale-reference conflict, read the candidate again to see
whether the approval took effect. Reconfirm any changed candidate or grants
before submitting another approval. Verify the resulting paths and running
release with `deploy_get_application_status`.

### Repository and Target onboarding

Setup tools are published alongside the deployment lifecycle tools. Read the current catalog before choosing a Provider or Driver. The catalog stays populated on an empty installation and describes supported strategies, closed options schemas and instance constraints. Use the connection list for configured repository access and `deploy_list_targets` for configured Targets.

| Tool | Accepted arguments | OAuth scope and current authorization |
| --- | --- | --- |
| `deploy_get_setup_catalog` | `{}` | Deploy read or bootstrap, with the corresponding business permission |
| `deploy_start_setup` | `commandId`, `flowVersion`, `catalogRevision`, `resource` | Bootstrap permission and super administrator |
| `deploy_get_setup` | Exactly one of `flowId` and `commandId` | Bootstrap permission and super administrator, plus the original actor and OAuth client |
| `deploy_advance_setup` | `flowId`, `commandId`, `expectedRevision`, `action` and the action's `input` when required | Bootstrap permission and super administrator, plus the original actor and OAuth client |
| `deploy_list_repository_connections` | `{}` | Deploy read with the corresponding permission and connection operator or super administrator, or bootstrap with the corresponding permission and super administrator |
| `deploy_list_repository_namespaces` | `connectionId`, optional `page` | Same as connection listing, with an enabled connection and live namespace access |
| `deploy_discover_repositories` | `connectionId`, `namespaceId`, optional `page` | Same as namespace listing, with the explicit namespace and live repository access |
| `deploy_bind_repository` | `commandId`, `connectionId`, `remoteId`, `expectedNamespaceId` | Deploy write with the corresponding permission, current connection operator and explicit namespace, or bootstrap with the corresponding permission, super administrator and explicit namespace |
| `deploy_get_repository_connection` | `connectionId` | Deploy read or bootstrap with the corresponding permission, and connection operator or super administrator |
| `deploy_manage_repository_connection` | `commandId`, `connectionId`, `action`, `input` for `update` | Bootstrap with the corresponding permission and a live super administrator |
| `deploy_manage_repository` | `commandId`, `repositoryId`, `action`, `input` for `update` and `revoke-grant` | Deploy write or bootstrap with the corresponding permission, and current connection operator |

Deploy read, deploy write and bootstrap refer to the independent `platform:deploy:read`, `platform:deploy:write` and `platform:deploy:bootstrap` scopes and business permissions. Write-only tokens get `deploy_bind_repository` and `deploy_manage_repository` as their setup tools. Bootstrap-only tokens can set up repositories and Targets and bind repositories. Viewing deployment history, registering applications, triggering deployments and runtime control each require the corresponding lifecycle scopes and permissions.

For example, pass the returned `flowVersion` and `catalogRevision` with a fresh UUID as `commandId`. A Gitea resource can be selected as follows.

```json
{
  "provider": "gitea",
  "strategy": "access-token",
  "options": {
    "name": "example-forge",
    "baseUrl": "https://forge.example.com",
    "operatorIds": []
  }
}
```

GitLab uses the same option keys with `provider: "gitlab"`. For GitHub choose `provider: "github"`, `strategy: "github-app-manifest"` and options `name`, `baseUrl: "https://github.com"`, `organization`, `webhookEnabled` and `operatorIds`. The Target resource uses `driverKey: "coolify-api"`, `strategy: "access-token"` and options `name`, `baseUrl`, `projectUuid`, `serverUuid` and `cloudConfirmed`. After Target credential enrollment, advance through `verify`, `configure`, `finalize`, `probe` and `enable`. Target `configure` uses the start options and takes no additional input. Finalize creates a disabled Target owned by the flow. Enable requires a successful probe of that Target within 60 seconds and moves the flow to `READY`.

1. Advance a new flow with `action: "external-authorization"` and its current `expectedRevision`. Open the returned `browserAction` as the authorized operator. For access-token enrollment, sign in to Admin as the flow owner and submit the credential through the protected form. For a GitHub Manifest action, open the returned GET link: Admin hosts a page that submits the manifest to GitHub, so the Agent never builds the form itself; the returned `manifest` is informational and expires with the link. Follow the installation link after conversion. Core processes the GitHub callbacks and holds the resulting credentials. Keep action URLs and Manifest state out of logs and conversations.
2. Poll `deploy_get_setup` with the `flowId`. For a token Provider, submit `verify`, then `configure` with `input.namespaces` containing explicit remote namespace selections, then `complete`. Use `{ "id": "42", "kind": "group" }` or `{ "path": "acme/tools", "kind": "subgroup" }` with the matching Provider kind. Select each subgroup explicitly. Use a fresh command UUID and the returned revision for each new action.
3. Retrieve configured connections, list the connection's explicit live namespaces, then discover repositories in the selected namespace. Pages are one-based and continue only through the numeric `nextPage` returned by the tool. Bind with the discovered `remoteId` and repeat the selected namespace as `expectedNamespaceId`. Binding returns a `repositoryId` for the existing lifecycle tools and leaves release grants and applications to those tools.

A READY repository connection records verified instance, identity, version and readable discovery in the explicit namespaces. It grants no supplier write authority. To deploy, call `deploy_grant_repository_target` for the intended repository and active Target with the existing deploy-write and repository permissions. Core registers and reads back that repository's read-only Deploy Key. `registered` permits the first deployment, and `verified` records a successful build on that Target. A supplier denial leaves the grant unusable and does not remove readable discovery.

Without a webhook, a suspended GitHub installation surfaces on the next remote call: that call returns `INSTALLATION_SUSPENDED`, the connection becomes `REVOKED`, later calls return `GITHUB_APP_REVOKED`, and the repository disappears from the repository list. Only the governed Admin recovery applies; it re-inspects the original installation and refuses a still-suspended one with `GITHUB_APP_INSTALLATION_SCOPE_MISMATCH` and reduced App permissions with `GITHUB_APP_PERMISSIONS_INSUFFICIENT`. A reinstallation that produces a new installation ID requires a new setup flow. A connection probe, whether it succeeds or fails, never lifts a recorded revocation.

Ready connections and bound repositories are managed after setup through three tools that share the setup command recovery. `deploy_get_repository_connection` returns the safe status, authorized namespaces, operators and linked repository count. `deploy_manage_repository_connection` accepts `update` (`input.namespaces`, `input.operatorIds`), `probe`, `disable`, `enable`, `reauthorize` and `archive` with `commandId`; the same command and arguments return the recorded result, different arguments return `SETUP_COMMAND_REUSED`, and a command with no recorded outcome is reported as `SETUP_OUTCOME_UNCONFIRMED` rather than replayed. Failed commands are not executed again; inspect the supplier and local state before deciding whether a new command is safe. Repository result recovery checks current operator and namespace access, including after unbinding. `reauthorize` only applies to token connections and returns a one-time `browserAction` GET link whose credential form is submitted in Admin; the command result stores that time-limited link for recovery, so protect database backups accordingly. `archive` only applies to GitHub App connections. Other combinations return `REPOSITORY_ACTION_NOT_APPLICABLE`. `deploy_manage_repository` accepts `refresh`, `update` (`input.description`), `unbind` and `revoke-grant` (`input.targetId`) and follows the bind exception, so an operator needs no bootstrap scope. Connecting and archiving never delete anything on the Provider.

Discovery and bind return the Provider, instance, namespace and repository identity, paths and default branch for handoff to the external repository client. The existing `deploy_list_repositories` tool labels its stored handoff as a snapshot. It omits the whole repository entry for a known revoked connection and omits the handoff for other known unavailable connections. Repository creation, push and PRs belong in that client. The setup tools have no application sync or generic configuration endpoint. Credential values go only through protected browser and provider callback channels. A setup flow may return `credentials` entries with an opaque `secretRef`, kind, state and timestamp. The repository handoff contains no credentials or secret references.

For a lost start or advance response, retry with identical arguments and the original `commandId`, or use `deploy_get_setup` with that command ID from the same actor and OAuth client. An unrelated catalog change leaves existing command recovery available. Use the current catalog for a new start, and use the flow ID to refresh current state or obtain a fresh browser action when waiting. A reused command ID with changed inputs returns `SETUP_COMMAND_REUSED`. `SETUP_ADAPTER_INCOMPATIBLE` requires Admin reconciliation.

For a lost bind response, repeat the same bind command and arguments, or retrieve its receipt by command ID if the caller also has bootstrap access. The current identity, connection, operator, namespace and remote repository are checked again. Missing and invisible resources share `SETUP_RESOURCE_NOT_FOUND`. If the repository moved, rediscover it under an explicitly allowed namespace. After `SETUP_COMMAND_IN_PROGRESS`, query or retry the existing command. `SETUP_BIND_CLAIM_EXPIRED` means an expired local-only bind had no committed binding and a fresh command can be authorized and verified again. An unconfirmed outcome requires reconciliation before attempting another write.

### Tools and errors

The server exposes fourteen `cms_*` tools: twelve existing custom-model tools plus `cms_execute_record_action` and `cms_get_guidance`. Start with `cms_get_guidance` (获取指导作为 Agent 的指导), then discover custom and built-in models through `cms_list_models`. Built-in providers include `builtin.blog.category`, `builtin.blog.article` and `builtin.site.config`; their native input schemas, revisions, capabilities and actions come from `cms_get_model`, not hardcoded prompts.

Generic record tools preserve the custom `values + expectedDefinitionRevision` branch. Built-in content uses the mutually exclusive native `input` branch, current business revisions and `commandId`. Categories are read-only. Blog publishing uses `cms_execute_record_action(action=publish)`; site language impact uses the same generic action before a confirmed update. The singleton site config is read and updated with `_singleton`, without create/visibility/archive.

The read-only, versioned Skill is exposed through standard MCP Resources at `mosaic://skills/mosaic-cms/SKILL.md`. Use resources/list and resources/read to obtain the current Markdown and revision. Skill updates ship as reviewed Core assets; no remote Skill write tool exists.

Invalid token responses use HTTP 401 and `WWW-Authenticate`. Tool failures use MCP/JSON-RPC errors or `isError:true` results with stable codes such as `INSUFFICIENT_SCOPE`, `CONTENT_ACCESS_DENIED`, `CONTENT_INPUT_INVALID`, `CONTENT_CAPABILITY_UNSUPPORTED`, `CONTENT_REVISION_CONFLICT` and `SITE_REVISION_CONFLICT`.

Deployment failures stay in a separate domain: malformed tool input uses `DEPLOYMENT_INPUT_INVALID`, scope-valid but currently unauthorized calls use `DEPLOYMENT_ACCESS_DENIED`, and allowlisted domain outcomes return `isError:true` with a stable `failureCode`. A provider-side 403 such as `GITHUB_APP_REVOKED` retains that business code instead of becoming a user-permission error. Missing required values use `ENV_VALUE_MISSING` or `SECRET_VALUE_MISSING` with a format-checked `details.envKey`. `MANIFEST_INVALID` exposes only `details.issues[{field,code}]`; untrusted YAML mapping keys are replaced by safe parent paths, and neither rejected values nor raw YAML are returned. Deployment recovery rules are:

| Condition | Client/operator recovery |
| --- | --- |
| Anonymous, invalid, expired or revoked token (HTTP 401) | Repeat OAuth discovery/PKCE/Consent; do not reuse an Admin cookie or print the token |
| `INSUFFICIENT_SCOPE` | Request the missing deployment read/write scope in a new Consent; write does not imply read |
| `DEPLOYMENT_ACCESS_DENIED` | Restore current `platform:deploy:*` or `deploy:{env}:{app}` permission; Consent cannot replace it |
| `MANAGED_REPOSITORY_NOT_FOUND` | Check the binding, current operator and namespace; the same code intentionally covers missing and other-operator repositories |
| `REPO_CONNECTION_DISABLED` | A repository administrator must enable the connection before preview, registration or grant |
| `INSTALLATION_SUSPENDED`, `GITHUB_APP_REVOKED` | An organization owner lifts the suspension of the same installation, or restores and approves the required App permissions; a super administrator then recovers the connection through Admin re-verification |
| `TARGET_DISABLED`, `TARGET_UNREACHABLE` | Restore/probe the Target; status reads remain available and no runtime action is replayed |
| `MANAGED_REPOSITORY_GRANT_REQUIRED` | Run `deploy_grant_repository_target` as a repository operator, then submit once with a new command only when no prior command exists |
| `MANIFEST_INVALID`, `REPO_PREVIEW_STALE` | Fix the field-level issues or preview the moved branch again; no application/source is written on failure |
| Long call, `unknown`, lost submission response | Query `deploy_get_deployment` by the original lowercase UUID `commandId`; never blindly issue another deployment |
| `RUNTIME_ACTION_UNCONFIRMED` | Query application/deployment status using the returned deployment id; do not automatically repeat start/stop/restart |
| MCP audit storage degradation | Treat the completed business operation as authoritative; operations investigates the logging alert without replaying the call |

These cases correspond to `mcp-transport.integration.spec.ts`, `application-lifecycle-mcp.service.spec.ts`, `managed-repositories.spec.ts`, `deployment-orchestration.spec.ts`, `application-runtime-control.spec.ts`, `mcp-errors.spec.ts` and `mcp-audit.service.spec.ts`. Arguments, results, stable error details and OperationLog metadata are independently checked with secret canaries; audit records only sub/client/grant/request and repository/target/app/environment/deployment/command identifiers, never parameter or result bodies.

For a later, isolated real deployment acceptance, use `node scripts/verify-application-lifecycle-mcp.mjs`. It uses the official SDK for discovery, DCR, PKCE and Consent and covers the applicable deployment tools, negative scope checks, command recovery and safe-output checks. Protected `MOSAIC_TEST_*` inputs select the GitHub repository, active Target and optional isolated registration/runtime fixture. The script is not run by local unit/build checks and must not print tokens, secrets or raw results.

The setup verifier is `node scripts/verify-repository-provider-onboarding-mcp.mjs`.
Its empty-instance and prepared Provider modes use the [onboarding acceptance fixture and evidence contract](DEPLOY_DELIVERY.md#repository-provider-onboarding-acceptance).

For a complete official-SDK example covering discovery, DCR, browser Consent, custom tools, built-in content, guidance, Skill Resources, scope rejection, client revocation and refresh replay, run `node scripts/verify-cms-mcp-oauth.mjs` against a disposable instance. Its `MOSAIC_TEST_*` variables are only for local test accounts and must never be production credentials.
