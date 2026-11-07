# Glossary · 术语表

New to Mosaic Base? These are the terms the docs assume you know. Platform layers and routing
contracts are defined in [ARCHITECTURE](../ARCHITECTURE.md); naming rules in [NAMING](NAMING.md).

## Product & services

| Term | Meaning |
| --- | --- |
| **Mosaic Base** | The product. Short name **Mosaic**. A self-hostable application platform with a built-in CMS. |
| **Core** | The platform service (`packages/optimus-api`, package `@mosaic-base/core`), port 8084. Hosts the Gateway and all platform capabilities. Directory names (`optimus-api`, `optimus-next`) are legacy and do not match package names — mapping table in [NAMING](NAMING.md). |
| **Portal** | The server-side entry for the public site (`packages/optimus-next`, `@mosaic-base/portal`), port 8086. Proxies API/Zone traffic to the Gateway; owns SSR wiring. |
| **Admin** | The management console (`packages/mosaic-admin`, `@mosaic-base/admin`), port 8090. Users/roles, identity workspace, content, media, i18n, service catalog. |
| **BFF** | Backend-for-frontend: the Admin's server layer that constrains management calls before they reach the Gateway. |

## Layers

| Term | Meaning |
| --- | --- |
| **L0** | Access & rendering layer: Portal + site, Admin, Shell, Zones. Renders pages and proxies calls; holds no business facts. |
| **L1** | Platform capability layer (Core): service catalog, Gateway, identity, permissions, content, media, i18n, storage. |
| **L2** | Business apps: independent services with their own pages, data and migrations (e.g. the Notes example). |

## Routing & contracts

| Term | Meaning |
| --- | --- |
| **Gateway** | The single security boundary in Core. Resolves `plane + scope + localPath`, verifies entry identity, signs a request context, forwards to the target service. Business ports are never exposed to browsers. |
| **Plane** | One of four routing planes: **Public Page**, **Public API**, **Admin**, **Internal**. |
| **Scope** | The platform-assigned global identifier of a business domain (e.g. `notes`). Apps write only local controller paths; the Gateway routes by scope — no per-route registration. |
| **Target** | Where a `plane + scope` forwards to: `{serviceKey, basePath}`. At most one target per plane+scope. |
| **Manifest** | A versioned capability summary an app publishes (name, version, health, admin entries, permission catalog). It cannot change platform rulings (`key/scope/target/enabled/trustLevel/grants`). |
| **Grant** | A capability permission from one service to another, checked on internal calls via `@RequireGrant`. |
| **Service Client** | The SDK for L2→L2 / L2→L1 calls through the Internal Plane: token audience, idempotency keys, requestId/traceparent. Never call another service's port directly. |

## Frontend composition

| Term | Meaning |
| --- | --- |
| **MF** | Module Federation: runtime composition of independently built frontend modules. |
| **Shell** | The headless MF host (`packages/shell`): loads MF modules per the admin-maintained mappings and injects request/storage context. |
| **Zone** | An embedded, separately-documented frontend surface routed by Portal (path prefix). Independent from MF modules. |
| **Reference site** | `packages/mosaic-site`: the public-facing site consuming platform capabilities via Shell/MF — the working example of an L0 consumer. |

## Identity (RCAM)

| Term | Meaning |
| --- | --- |
| **RCAM** | Realm–Connection–Account Model — Mosaic's ownership model for authentication and accounts (not an industry standard). |
| **Realm** | An application's login entry and method list (owned by an `applicationKey`). |
| **Identity Domain** | The unique-ownership scope for account identifiers. |
| **Connection** | A configured provider link (e.g. an OIDC tenant) inside a Realm. |
| **Identity workspace** | The Admin three-step flow: **sources → login methods (publish & policy) → applications**. |
| **Admin SSO** | Signing in to the Admin console via enterprise identity sources (Feishu, standard OIDC…). The platform is an RP only — it never acts as an IdP. |

## Tooling

| Term | Meaning |
| --- | --- |
| **mx-env** | CLI of `morphix-env`: injects env files (`run -f <file> -- <cmd>`) before running a command. A dev tool, not a runtime dependency. |
| **stack.sh / sync.sh / probe.mjs** | The generic deploy toolkit ([deploy/README](../deploy/README.md)): one-command stack lifecycle, rsync source sync to another Docker host, machine-readable P0/P1/P2 probes. |
| **OpenSpec** | The repo's spec-driven change workflow: `openspec/specs` = normative behavior; `openspec/changes` = in-flight changes; `openspec/changes/archive/` = completed ones. |
