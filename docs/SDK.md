# SDK guide

The product is Mosaic Base (short: Mosaic) and owned packages are published under `@mosaic-base/*`. Package names and SDK export names are separate concerns: existing Mosaic class/factory names are still the real exports, and the remaining rename work is tracked in [naming](NAMING.md). Consume packages from this repository's workspace and its actual build artifacts — do not assume any target version exists on public npm. Out-of-repo applications and packages install, build and deploy on their own through the [developer kit](DEVELOPER_KIT.md); they never borrow platform source or `node_modules`.

## From zero to first call

Prerequisites: a running Mosaic Base instance (see [Quick start](../README.md#quick-start--run-it))
and a completed `/setup` (create an administrator). Replace `<YOUR_PASSWORD>` and
`<YOUR_ACCOUNT>` with your own credentials — the docs never ship default passwords.

### Tier 1 — public read (no authentication)

```sh
curl -s http://localhost:8086/api/public/site | jq '.data.siteName'
```

```js
// Node.js — public read
const res = await fetch('http://localhost:8086/api/public/site');
const { data } = await res.json();
console.log(data.siteName);
```

### Tier 2 — admin session read/write (Setup account)

```sh
# Login
TOKEN=$(curl -s -X POST http://localhost:8086/api/login \
  -H 'Content-Type: application/json' \
  -d '{"account":"<YOUR_ACCOUNT>","password":"<YOUR_PASSWORD>"}' \
  | jq -r '.data.accessToken' | sed 's/Bearer //')

# Create a content model
curl -s -X POST http://localhost:8086/api/manage/content/site/models \
  -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"kind":"multiple","modelKey":"posts","label":{"zh-CN":"文章","en-US":"Posts"},"fields":[{"key":"title","type":"text","label":{"zh-CN":"标题","en-US":"Title"},"localized":true,"required":true}]}'
```

```js
// Node.js — admin session
const login = await fetch('http://localhost:8086/api/login', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ account: '<YOUR_ACCOUNT>', password: '<YOUR_PASSWORD>' }),
});
const { data: { accessToken } } = await login.json();

const models = await fetch('http://localhost:8086/api/manage/content/site/models', {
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
  baseUrl: 'http://localhost:8086/api',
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
| Shell | `platform.shell` | Browser + Node | Shell startup and scoped SDK loading |
| Shell | `platform.http` | Browser + Node | Request-scoped HTTP passed to SDK factories |
| Shell | `platform.locale` | Browser + Node | Read locale on Node; read, set and subscribe in Browser |
| Shell | `platform.storage` | Browser | Host-supplied key/value cache; not object storage |
| Auth SDK | `auth.client` | Browser + Node | Customer auth, session reads and Portal renewal |
| Client SDK | `site.config` | Browser + Node | Public site configuration |
| Client SDK | `i18n.messages` | Browser + Node | Translation entries by namespace and language |
| Client SDK | `content.articles` | Browser + Node | Published article lists and details |
| Client SDK | `content.dynamic` | Browser + Node | Published keyed text, images and links |
| Client SDK | `content.entries` | Browser + Node | Public model entries and metadata groups |

Shared capabilities are selected together with their producer's package and all declared targets. Admin shows the version and installation state separately from whether a consumer actually loaded it. The [Notes example](../examples/mosaic-notes/README.md#select-the-shell-and-mf-capabilities) publishes `app.mosaic-notes.personal` as a business extension enabled from the global registry. Its capability never substitutes for a platform capability, and access to its Node files does not grant access to note data.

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

The eight MCP scopes are `platform:content:read`, `platform:content:write`, `platform:content-model:define`, `platform:content-model:activate`, `platform:site:read`, `platform:site:write`, `platform:deploy:read` and `platform:deploy:write`; `openid` is the separate identity scope. DCR and discovery advertise only this allowlist. Consent explains deployment reads separately from registration, repository-target grants, deployment submission and runtime control. Deployment write does not imply deployment read: a complete workflow must explicitly request both scopes.

An OAuth scope is the client capability ceiling, not proof of a business permission. Every call separately loads the current user and checks current server-side permissions. Built-in blog calls use current `platform:content:*`, while site configuration also requires current `platform:document:*`. Deployment reads require current `platform:deploy:read`; preview, registration and repository-target grants require current `platform:deploy:write` plus repository operator scope. Triggering or controlling `appId` in `envName` requires the dynamic `deploy:{env}:{app}` permission, even when the token and user have `platform:deploy:write`. Repository, target and integration checks remain additional gates.

| Deployment tools | OAuth scope | Current business authorization |
| --- | --- | --- |
| `deploy_list_repositories`, `deploy_list_branches` | `platform:deploy:read` | `platform:deploy:read` and current repository operator/namespace visibility |
| `deploy_list_targets`, `deploy_list_applications`, `deploy_list_deployments`, `deploy_get_deployment`, `deploy_get_application_status` | `platform:deploy:read` | `platform:deploy:read`; command recovery is also restricted to the submitting user |
| `deploy_preview_application`, `deploy_register_application`, `deploy_grant_repository_target` | `platform:deploy:write` | `platform:deploy:write`, repository operator/namespace scope and domain/source/branch or active-Target rules |
| `deploy_trigger_deployment`, `deploy_start_application`, `deploy_stop_application`, `deploy_restart_application` | `platform:deploy:write` | Current `deploy:{env}:{app}` plus target, grant and active-release checks; global deploy write is not a substitute |

Existing tokens gain neither site nor deployment scopes automatically. Repeat browser Consent and request only the additional scopes needed when upgrading access; a content-only token cannot discover or directly call `deploy_*` tools, and a deployment-only token cannot discover or call `cms_*` tools. A super administrator can revoke a compromised dynamic client and all of its grants at `POST /oauth/clients/{clientId}/revoke`.

Deployment tools return new per-tool DTOs rather than domain entities or Admin responses. Repositories expose only repository identity/state and connection id/name/provider; Targets expose identity, driver/capabilities and probe state; applications and previews expose identity, digest, domains, service build/source-type summaries and environment entries containing only `key`, `kind` and `required`. Grants expose only ids, version, state, verification time and the last stable operation code. Deployment and application-status DTOs expose deployment/application/target/environment ids, `commandId`, attempt/runtime state, timestamps, stale/deploying flags, digest, source revision, safe URLs and integration status. URLs must be HTTP(S), contain no userinfo and match a declared application domain or the configured Target host; query strings and fragments are removed even on an allowed host.

Raw YAML, environment defaults/overrides/ref targets, `repoRef`, `credentialRef`, `driverConfig`, key material, tokens, supplier refs/raw responses, raw runtime state and failure-log tails are not MCP result fields. The same boundary applies to error details and MCP OperationLog metadata; do not infer that an omitted Admin field is available through another deployment tool.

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
| `REPO_CONNECTION_DISABLED`, `GITHUB_APP_REVOKED` | A repository administrator must enable/reinstall the connection before preview, registration or grant |
| `TARGET_DISABLED`, `TARGET_UNREACHABLE` | Restore/probe the Target; status reads remain available and no runtime action is replayed |
| `MANAGED_REPOSITORY_GRANT_REQUIRED` | Run `deploy_grant_repository_target` as a repository operator, then submit once with a new command only when no prior command exists |
| `MANIFEST_INVALID`, `REPO_PREVIEW_STALE` | Fix the field-level issues or preview the moved branch again; no application/source is written on failure |
| Long call, `unknown`, lost submission response | Query `deploy_get_deployment` by the original lowercase UUID `commandId`; never blindly issue another deployment |
| `RUNTIME_ACTION_UNCONFIRMED` | Query application/deployment status using the returned deployment id; do not automatically repeat start/stop/restart |
| MCP audit storage degradation | Treat the completed business operation as authoritative; operations investigates the logging alert without replaying the call |

These cases correspond to `mcp-transport.integration.spec.ts`, `application-lifecycle-mcp.service.spec.ts`, `managed-repositories.spec.ts`, `deployment-orchestration.spec.ts`, `application-runtime-control.spec.ts`, `mcp-errors.spec.ts` and `mcp-audit.service.spec.ts`. Arguments, results, stable error details and OperationLog metadata are independently checked with secret canaries; audit records only sub/client/grant/request and repository/target/app/environment/deployment/command identifiers, never parameter or result bodies.

For a later, isolated real deployment acceptance, use `node scripts/verify-application-lifecycle-mcp.mjs`. It uses the official SDK for discovery, DCR, PKCE and Consent and covers the applicable deployment tools, negative scope checks, command recovery and safe-output checks. Protected `MOSAIC_TEST_*` inputs select the GitHub repository, active Target and optional isolated registration/runtime fixture. The script is not run by local unit/build checks and must not print tokens, secrets or raw results.

For a complete official-SDK example covering discovery, DCR, browser Consent, custom tools, built-in content, guidance, Skill Resources, scope rejection, client revocation and refresh replay, run `node scripts/verify-cms-mcp-oauth.mjs` against a disposable instance. Its `MOSAIC_TEST_*` variables are only for local test accounts and must never be production credentials.
