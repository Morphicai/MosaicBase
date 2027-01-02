import { createServer, request as httpRequest, Server } from "node:http";
import { randomUUID } from "node:crypto";
import { AddressInfo } from "node:net";
import { deriveServiceSecret, verifyGatewayContext } from "@mosaic-base/server-sdk";
import { Connection, createConnection } from "typeorm";
import { createPortal } from "../../../../portal/src/server";
import { PortalDomainRequest, PortalDomainRevision } from "../service-ops/portal-domain.entity";
import { pageMountContract, PortalDomainService } from "../service-ops/portal-domain.service";
import { SiteMenuEntity } from "../site/site-menu.entity";
import { SiteMenuService } from "../site/site-menu.module";
import { PublicZoneRoutesController } from "../service-ops/public-zone-routes.controller";
import { ServiceRegistryEntity } from "../service-ops/service-registry.entity";
import { ServiceRegistryService } from "../service-ops/service-registry.service";
import { GatewayService } from "./gateway.service";
import { mountGateway } from "./http-gateway";

jest.mock("../../shared/libs/log4js/log4j.util", () => ({ Logger: { log: jest.fn(), error: jest.fn() } }));

describe("Portal domain dispatch through real HTTP and persisted policy", () => {
    const servers: Server[] = [];
    const main = "http://main.mosaic.test";
    const blog = "http://blog.mosaic.test";
    const shop = "http://shop.other.test";
    const other = "http://archive.other.test";
    const deep = "http://deep.other.test";
    const routingSecret = "portal-routing-test-only";
    const env = { ...process.env };
    let db: Connection, registry: ServiceRegistryService, domains: PortalDomainService, portal: string, core: string;

    async function listen<T extends Server>(server: T) {
        servers.push(server);
        await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
        return "http://127.0.0.1:" + (server.address() as AddressInfo).port;
    }

    function zone(key: string, pathPattern: string, baseUrl: string, basePath = "", portalVisibility: "primary" | "mapped-only" = "primary") {
        const repo = db.getRepository(ServiceRegistryEntity);
        return repo.save(repo.create({
            key, name: key, pathPattern, portalVisibility, baseUrl, enabled: true, entryType: "zone",
            gatewayTargets: { page: { serviceKey: key, basePath } },
        }));
    }

    function mount(kind: "page" | "asset", path: string, zoneKey: string, preservePath = false) {
        return { kind, path, zoneKey, preservePath };
    }

    function upstream(name: string) {
        const server = createServer((request, response) => {
            const audience = String(request.headers["x-mosaic-audience"] ?? "");
            const context = verifyGatewayContext({
                context: String(request.headers["x-mosaic-gateway-context"] ?? ""),
                signature: String(request.headers["x-mosaic-gateway-signature"] ?? ""),
            }, deriveServiceSecret(process.env.GATEWAY_CONTEXT_SECRET!, audience), { audience, plane: "page" });
            if (audience && !context) { response.writeHead(403).end(); return; }
            response.setHeader("Cache-Control", "public, max-age=600");
            if (request.url === "/blog/cache-cdn") {
                response.setHeader("CDN-Cache-Control", "public, max-age=3600");
                response.setHeader("Surrogate-Control", "max-age=3600");
                response.setHeader("Vary", "Accept-Encoding");
            }
            if (request.url === "/blog/cache-private") {
                response.setHeader("Cache-Control", "private, max-age=600");
                response.setHeader("CDN-Cache-Control", "public, max-age=3600");
                response.setHeader("Cloudflare-CDN-Cache-Control", "public, max-age=3600");
                response.setHeader("Fastly-Cache-Control", "public, max-age=3600");
            }
            if (request.url === "/blog/cache-quoted-bypass") {
                response.setHeader("Cache-Control", 'no-cache="x-foo, public, x-bar", max-age=60');
                response.setHeader("Cloudflare-CDN-Cache-Control", "public, max-age=3600");
            }
            if (request.url === "/blog/cache-public-param") {
                response.setHeader("Cache-Control", "public=1, max-age=60");
                response.setHeader("CDN-Cache-Control", "public, max-age=3600");
            }
            if (request.url === "/blog/set-cookie-test") {
                response.setHeader("Set-Cookie", ["host_only=1; Path=/", "tossed=1; Domain=.mosaic.test; Path=/"]);
                response.setHeader("CDN-Cache-Control", "public, max-age=3600");
            }
            if (request.url === "/blog/go?x=1") response.writeHead(307, { Location: "/blog/42?a=2" });
            if (request.url === "/blog/missing") response.statusCode = 404;
            const redirects: Record<string, [number, string]> = {
                "/blog/series/go": [307, "/blog/series/43?view=a%2Bb#section"],
                "/blog/series/absolute": [308, "http://" + request.headers.host + "/blog/series/43?q=a+b#section"],
                "/blog/series/public": [307, deep + "/read/43?q=a+b#section"],
                "/blog/series/format?old=1": [302, "?page=2#section"],
                "/blog/series/shadowed": [307, "/blog/series/special"],
                "/blog/series/public-shadowed": [307, deep + "/read/special"],
                "/blog/series/aliased": [303, "/blog/series/alias?q=old"],
                "/blog/series/data": [307, "/blog/series/alias?q=old"],
                "/blog/series/outside": [307, "/blog/another"],
                "/blog/series/ambiguous": [307, "//payments.other.test/checkout"],
                "/blog/series/internal-port": [307, "https://" + request.headers.host + "/blog/series/43"],
                "/blog/series/loop": [307, "/blog/series/loop#same"],
                "/blog/series/created": [201, "/blog/series/43"],
                "/blog/series/created-outside": [201, "/blog/another"],
                "/blog/slash": [307, "/blog/"],
                "/blog/preserve": [307, "/blog/42?keep=1"],
                "/transport/next/go": [301, "target?q=one#two"],
                "/go-logo": [307, "/logo.svg"],
                "/go-reserved": [307, "/auth"],
                "/go-external": [302, "https://payments.other.test/checkout?q=xyz#resume"],
                "/go-empty": [307, "/free?ok=true#chapter"],
            };
            const redirect = redirects[request.url ?? ""];
            if (redirect) response.writeHead(redirect[0], {
                Location: redirect[1], "Set-Cookie": "fixture=original", "X-Upstream": "fixture",
            });
            response.end(JSON.stringify({ name, path: request.url, origin: request.headers["x-mosaic-portal-origin"],
                mount: request.headers["x-mosaic-portal-mount"], secret: request.headers["x-mosaic-portal-routing-secret"],
                cookie: request.headers.cookie, acceptLanguage: request.headers["accept-language"],
                ...(request.method === "POST" && { authorization: request.headers.authorization, forwardedHost: request.headers["x-forwarded-host"] }),
                pageMount: request.headers["x-mosaic-page-mount"] && JSON.parse(String(request.headers["x-mosaic-page-mount"])) }));
        });
        server.on("upgrade", (request, socket) => socket.end(
            "HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: fixture\r\n" +
            "Set-Cookie: ws_session=secret; Path=/\r\n" +
            `X-Fixture-Target: ${name}\r\nX-Fixture-Path: ${request.url}\r\n` +
            `X-Fixture-Auth: ${request.headers.authorization ?? ""}\r\n` +
            `X-Fixture-Cookie: ${request.headers.cookie ?? ""}\r\n\r\n`,
        ));
        return server;
    }

    function through(origin: string, path: string) {
        return require("supertest")(portal).get(path).set("Host", new URL(origin).host);
    }

    beforeAll(async () => {
        process.env.MOSAIC_PORTAL_PUBLIC_URL = main;
        process.env.MOSAIC_PORTAL_ROUTING_SECRET = routingSecret;
        process.env.GATEWAY_CONTEXT_SECRET = "fixture-context-secret";
        db = await createConnection({
            name: randomUUID(), type: "better-sqlite3", database: ":memory:", synchronize: true,
            entities: [PortalDomainRevision, PortalDomainRequest, ServiceRegistryEntity, SiteMenuEntity],
        });
        registry = new ServiceRegistryService(db.getRepository(ServiceRegistryEntity), {} as any);
        domains = new PortalDomainService(db.getRepository(PortalDomainRevision), registry);
        const blogUrl = await listen(upstream("blog"));
        const shopUrl = await listen(upstream("shop"));
        process.env.MOSAIC_SITE_URL = await listen(upstream("default"));
        await zone("blog", "/blog/*", blogUrl, "/blog");
        await zone("blog-assets", "/content-static/:group/*", blogUrl, "/content-static");
        await zone("shop", "/shop/*", shopUrl, "/storefront");
        await zone("docs", "/docs/*", blogUrl, "/docs");
        await zone("home", "/*", shopUrl);
        await zone("mounted", "/mounted/*", blogUrl + "/transport", "/next/");
        const express = require("express");
        const app = express();
        const server = createServer(app);
        mountGateway(app, new GatewayService(registry, undefined, domains), server);
        app.get("/api/public/locale", (request, response) => response.json({ verifiedOrigin: request.get("x-mosaic-portal-origin") }));
        const publicRoutes = new PublicZoneRoutesController(registry, domains);
        app.get("/api/public/site-links", async ({ query }, response) => {
            try {
                response.json(await publicRoutes.links(query.paths, query.origin, query.prefix, query.original,
                    query.primaryRoot, query.version, query.targets, query.mount));
            } catch (error) { response.status(error.getStatus()).end(); }
        });
        app.get("/api/i18n/portal", (_request, response) => response.json({ namespace: "portal" }));
        app.get("/oauth/consent", (_request, response) => response.json({ handler: "core-oauth-consent" }));
        app.get("/api/proxy/file/:key", (request, response) => {
            if (request.params.key === "array-public.png") {
                response.writeHead(200, [
                    "Content-Type", "application/json",
                    "Cache-Control", "public, max-age=3600",
                    "Cloudflare-CDN-Cache-Control", "public, max-age=3600",
                ]);
                response.end(JSON.stringify({ key: request.params.key }));
                return;
            }
            if (request.params.key === "partial.png") {
                response.writeHead(206, {
                    "Content-Type": "application/json",
                    "Cache-Control": "public, max-age=3600",
                });
                response.end(JSON.stringify({ key: request.params.key }));
                return;
            }
            response.json({
                key: request.params.key,
                authorization: request.get("authorization") ?? null,
            });
        });
        core = await listen(server);
        portal = await listen(createPortal({
            apiBaseUrl: core + "/api", siteUrl: process.env.MOSAIC_SITE_URL, publicUrl: main,
            multiDomain: true, routingSecret, fetch: async () => new Response(JSON.stringify({
                code: 200, data: [{ key: "blog", pathPattern: "/blog/*" }, { key: "shop", pathPattern: "/shop/*" },
                    { key: "docs", pathPattern: "/docs/*" }, { key: "home", pathPattern: "/*" }],
            })),
        }));
        await domains.publish({ expectedVersion: 0, configuration: {
            origin: blog, defaultApp: mount("page", "/", "blog"), capabilities: ["assets", "locale", "upgrade"],
            mounts: [mount("asset", "/content-static", "blog-assets", true), mount("page", "/read", "blog"),
                mount("page", "/blog", "blog", true)],
            aliases: [{ path: "/blog", exact: false, origin: blog, destination: "/", query: ["q", "page"] }],
        } }, "admin");
        await domains.publish({ expectedVersion: 0, configuration: {
            origin: shop, defaultApp: mount("page", "/", "shop"),
            mounts: [mount("page", "/read", "shop"), mount("page", "/shop", "shop", true)],
            aliases: [
                { path: "/old", exact: false, origin: blog, destination: "/read", query: ["view"] },
                { path: "/shop", exact: true, origin: shop, destination: "/", query: ["app", "product"] },
            ],
        } }, "admin");
        await domains.publish({ expectedVersion: 0, configuration: {
            origin: other, defaultApp: null, mounts: [mount("page", "/blog", "blog", true), mount("page", "/shop", "shop", true)],
        } }, "admin");
        await domains.publish({ expectedVersion: 0, configuration: {
            origin: deep, defaultApp: mount("page", "/", "home"), capabilities: ["site"],
            mounts: [
                { ...mount("page", "/read", "blog"), targetPrefix: "/blog/series" },
                mount("page", "/read/special", "docs"),
                mount("page", "/open", "mounted"),
            ],
            aliases: [{ path: "/read/alias", exact: true, origin: deep, destination: "/read/target", query: ["q"] }],
        } }, "admin");
        await domains.publish({ expectedVersion: 0, configuration: {
            origin: "http://preview.mosaic.test", defaultApp: null,
        } }, "admin");
    });

    it("only lets administrators select a unique full page mount, including on rollback", async () => {
        const origin = "https://preferred.alpha.test";
        const next = "https://next.beta.test";
        const selected = { ...mount("page", "/read", "docs"), preferred: true };
        const config = { origin, defaultApp: null, mounts: [selected] };
        expect(() => domains.request({ origin, expectedVersion: 0, mapping: selected }, "docs"))
            .toThrow("PORTAL_PREFERENCE_ADMIN_ONLY");
        for (const invalid of [{ ...selected, targetPrefix: "/docs/part" }, { ...selected, kind: "asset" },
            { ...selected, enabled: false }]) {
            await expect(domains.preview({ ...config, mounts: [invalid] })).rejects.toThrow("PORTAL_PREFERRED_MOUNT_INVALID");
        }
        await expect(domains.preview({ ...config, mounts: [selected, { ...selected, path: "/also" }] }))
            .rejects.toThrow("PORTAL_PREFERRED_CONFLICT");
        await domains.publish({ expectedVersion: 0, configuration: config }, "admin");
        await expect(domains.publish({ expectedVersion: 0, configuration: { ...config, origin: next } }, "admin"))
            .rejects.toThrow("PORTAL_PREFERRED_CONFLICT");
        await domains.disable({ origin, expectedVersion: 1 }, "admin");
        await domains.publish({ expectedVersion: 0, configuration: { ...config, origin: next } }, "admin");
        await expect(domains.rollback({ origin, expectedVersion: 2, version: 1 }, "admin"))
            .rejects.toThrow("PORTAL_PREFERRED_CONFLICT");
        await domains.disable({ origin: next, expectedVersion: 1 }, "admin");
        await domains.rollback({ origin, expectedVersion: 2, version: 1 }, "admin");
        await domains.disable({ origin, expectedVersion: 3 }, "admin");
    });

    it("isolates an independent product domain and forwards only its declared cookies", async () => {
        const origin = "http://product.beta.test";
        const configuration = { origin, defaultApp: mount("page", "/", "blog"), productCookies: ["host_only", "tossed"] };
        for (const invalid of [{ productCookies: ["clientAccessToken"] }, { capabilities: ["cache"] }]) {
            await expect(domains.publish({ expectedVersion: 0, configuration: { ...configuration, ...invalid } }, "admin"))
                .rejects.toThrow("PORTAL_PRODUCT_INVALID");
        }
        await domains.publish({ expectedVersion: 0, configuration }, "admin");
        for (const path of ["/auth/embed", "/profile", "/api/chat", "/_next/static/test.js"]) {
            const response = await through(origin, path).set("Cookie", "host_only=ok; other=no; clientRefreshToken=no")
                .set("Authorization", "Bearer blocked").expect(200);
            expect(JSON.parse(response.text)).toMatchObject({ path: "/blog" + path, cookie: "host_only=ok" });
        }
        const posted = await require("supertest")(portal).post("/api/chat").set("Host", new URL(origin).host)
            .set("Origin", origin).set("Authorization", "Bearer blocked").set("Cookie", "host_only=ok; clientAccessToken=no")
            .send({ message: "hello" }).expect(200);
        const received = JSON.parse(posted.text);
        expect(received).toMatchObject({ path: "/blog/api/chat", cookie: "host_only=ok", forwardedHost: new URL(origin).host });
        expect(received.authorization).toBeUndefined();
        const response = await through(origin, "/set-cookie-test").expect(200);
        expect(response.headers["set-cookie"]).toEqual(["host_only=1; Path=/"]);
        await domains.disable({ origin, expectedVersion: 1 }, "admin");
    });

    it("round-trips global and current deep links and never links to a shadowing application", async () => {
        const origin = "http://help.beta.test";
        const config = { origin, defaultApp: null, mounts: [
            { ...mount("page", "/desk", "docs"), preferred: true },
            mount("page", "/desk/admin", "shop"),
        ] };
        const href = "/docs/tickets/42?page=3#details";
        const current = { origin, prefix: "/desk", original: "/docs" };
        await domains.publish({ expectedVersion: 0, configuration: config }, "admin");
        const urls = await domains.links([{ href: "/" }, { href }, { href: "/docs/admin" }, { href, zoneKey: "shop" }]);
        expect(urls).toEqual([main + "/", origin + "/desk/tickets/42?page=3#details", main + "/docs/admin", null]);
        const actual = new URL(urls[1]!);
        const response = await through(actual.origin, actual.pathname + actual.search).expect(200);
        expect(JSON.parse(response.text).path).toBe("/docs/tickets/42?page=3");
        expect(await domains.links([{ href }, { href: "/docs/admin" }, { href: "/shop" }], current))
            .toEqual([urls[1], null, null]);
        const invalid = ["/auth", "/api", "//other.test", "/docs/%2e%2e", "/docs?token=secret",
            "/docs#access_token=secret", "/docs/a%2Fb", "/docs/../other", "/unknown"];
        expect(await domains.links(invalid.map(href => ({ href })))).toEqual(invalid.map(() => null));
        const nested = { origin: deep, prefix: "/read", original: "/blog/series" };
        expect(await domains.links([{ href: "/blog/series/43" }, { href: "/blog/series/special" },
            { href: "/blog/series/alias" }], nested)).toEqual([deep + "/read/43", null, null]);
        await domains.disable({ origin, expectedVersion: 1 }, "admin");
        expect(await domains.links([{ href }])).toEqual([main + href]);
        expect(await domains.links([{ href }], current)).toEqual([null]);
    });

    it("routes named hidden entries without exposing their logical paths or confusing two mounts", async () => {
        const origin = "http://named-shop.mosaic.test";
        const secondOrigin = "http://second-shop.mosaic.test";
        const service = await listen(upstream("named-shop"));
        const hiddenRoot = "/_apps/shops/store-a";
        const secondRoot = "/_apps/shops/store-b";
        const entries = db.getRepository(ServiceRegistryEntity);
        const first = await zone("named-shop", hiddenRoot + "/*", service, "/storefront", "mapped-only");
        const second = await zone("named-shop-b", secondRoot + "/*", service, "/store-b", "mapped-only");
        await entries.update(first.id, { pageEntryName: "named-shop" });
        await entries.update(second.id, { pageEntryName: "named-shop-b" });
        const asset = await zone("named-assets", "/_apps/shops/store-a-assets/*", service, "/assets", "mapped-only");
        await entries.update(asset.id, { portalAsset: true });
        await expect(domains.preview({ origin, defaultApp: null, mounts: [mount("page", "/assets", asset.key)] }))
            .rejects.toThrow("PORTAL_RESOURCE_MOUNT_REQUIRED");
        await domains.publish({ expectedVersion: 0, configuration: { origin, capabilities: ["site"],
            defaultApp: { kind: "page", path: "/", entryName: "named-shop", preferred: true },
            mounts: [mount("page", "/shadowed", "docs"), mount("asset", "/assets", asset.key)] } }, "admin");
        await domains.publish({ expectedVersion: 0, configuration: { origin: secondOrigin,
            defaultApp: { ...mount("page", "/", second.key), preferred: true } } }, "admin");

        const menu = new SiteMenuService(db.getRepository(SiteMenuEntity), registry,
            { resolve: async labels => labels.map(() => null) } as any, domains);
        const editor = await menu.editor();
        expect(editor.pageEntries).toEqual(expect.arrayContaining([
            { key: first.key, id: first.id, pathPattern: hiddenRoot + "/*", name: "named-shop" },
        ]));
        expect(editor.pageEntries.some(entry => entry.key === asset.key)).toBe(false);
        const a = { kind: "entry", name: "named-shop", path: "/orders?page=2#details" } as const;
        const b = { kind: "entry", name: "named-shop-b", path: "/orders" } as const;
        const local = { kind: "current", path: "/orders" } as const;
        const rendered = await through(origin, "/orders").set("X-Mosaic-Page-Mount", '{"kind":"site","origin":"http://foreign.test"}').expect(200);
        const aHtml = JSON.parse(rendered.text);
        const aMount = aHtml.pageMount;
        const bMount = JSON.parse((await through(secondOrigin, "/orders").expect(200)).text).pageMount;
        expect(aHtml).toMatchObject({ name: "named-shop", path: "/storefront/orders",
            pageMount: { kind: "mount", origin, prefix: "/", zoneKey: first.key } });
        await expect(Promise.all([
            domains.pageLinks([a, local, a, b, { kind: "current", path: "/shadowed" }, { kind: "home" }], aMount),
            domains.pageLinks([local, b], bMount),
        ])).resolves.toEqual([
            [origin + "/orders?page=2#details", origin + "/orders", origin + "/orders?page=2#details", secondOrigin + "/orders", null, main + "/"],
            [secondOrigin + "/orders", secondOrigin + "/orders"],
        ]);
        expect(JSON.parse((await through(origin, "/assets/client.js").expect(200)).text)).toMatchObject({
            path: "/assets/client.js",
        });
        const apiQuery = new URLSearchParams({ version: "2", mount: JSON.stringify(aMount),
            targets: JSON.stringify([local, a, { kind: "entry", name: "named-shop", path: "/api/private" }, { kind: "home" }]) });
        const v2 = await through(origin, "/api/public/site-links?" + apiQuery).expect(200);
        expect(v2.body.data).toEqual([origin + "/orders", origin + "/orders?page=2#details", null, main + "/"]);
        apiQuery.set("version", "3");
        await through(origin, "/api/public/site-links?" + apiQuery).expect(400);
        await through(main, "/api/public/site-links?" + new URLSearchParams({ paths: '["/","/shop/orders"]' }))
            .expect(200).expect(response => expect(response.body.data[0]).toBe(main + "/"));
        await through(main, hiddenRoot + "/orders").expect(404);
        await through(origin, hiddenRoot + "/orders").expect(404);
        expect(JSON.parse((await through(main, "/shop/orders").expect(200)).text))
            .toMatchObject({ name: "shop", path: "/storefront/orders", pageMount: { kind: "mount", origin: main, prefix: "/shop" } });
        expect(await domains.pageLinks([{ ...a, path: "/shadowed" }])).toEqual([null]);
        expect(await domains.links([{ href: hiddenRoot + "/orders" }])).toEqual([null]);
        await expect(domains.preview({ origin, defaultApp: null,
            mounts: [mount("page", hiddenRoot, first.key)] })).rejects.toThrow("PORTAL_PATH_INVALID");
        await domains.disable({ origin, expectedVersion: 1 }, "admin");
        expect(await domains.pageLinks([a, local, b], aMount)).toEqual([null, null, secondOrigin + "/orders"]);
        const relocatedOrigin = "http://relocated-shop.mosaic.test";
        await domains.publish({ expectedVersion: 0, configuration: { origin: relocatedOrigin,
            defaultApp: null, mounts: [{ kind: "page", path: "/store", entryName: "named-shop", preferred: true }] } }, "admin");
        expect(await domains.pageLinks([a, local, b], aMount)).toEqual([
            relocatedOrigin + "/store/orders?page=2#details", null, secondOrigin + "/orders",
        ]);
        await domains.disable({ origin: relocatedOrigin, expectedVersion: 1 }, "admin");
        await domains.disable({ origin: secondOrigin, expectedVersion: 1 }, "admin");
    });

    it("rejects a retained page context after the published mount changes its target prefix", async () => {
        const origin = "http://collections.mosaic.test";
        const config = (targetPrefix: string) => ({
            origin, defaultApp: null, mounts: [{ ...mount("page", "/read", "blog"), targetPrefix }],
        });
        const local = [{ kind: "current", path: "/42" }] as const;
        const view = async () => JSON.parse((await through(origin, "/read/42").expect(200)).text);
        await domains.publish({ expectedVersion: 0, configuration: config("/blog/series") }, "admin");
        const old = await view();
        expect(old.path).toBe("/blog/series/42");
        expect(await domains.pageLinks(local, old.pageMount)).toEqual([origin + "/read/42"]);

        await domains.publish({ expectedVersion: 1, configuration: config("/blog/archive") }, "admin");
        const current = await view();
        expect(current.path).toBe("/blog/archive/42");
        expect(await domains.pageLinks(local, old.pageMount)).toEqual([null]);
        expect(await domains.pageLinks(local, current.pageMount)).toEqual([origin + "/read/42"]);
        await domains.disable({ origin, expectedVersion: 2 }, "admin");
    });

    it("stores verified menu bindings, preserves literal links and keeps unavailable bindings editable", async () => {
        const repo = db.getRepository(ServiceRegistryEntity);
        const saved = await zone("menu-target", "/menu-target/*", (await registry.getByKey("docs"))!.baseUrl, "/docs");
        await repo.update(saved.id, { pageEntryName: "menu-target" });
        const menu = new SiteMenuService(db.getRepository(SiteMenuEntity), registry,
            { resolve: async labels => labels.map(() => null) } as any, domains);
        const legacy = { label: "Legacy", href: "/menu-target/legacy", zoneKey: saved.key };
        const literal = { label: "Literal", href: "/menu-target/literal" };
        const protocol = { label: "Orders", href: "mosaic://menu-target/orders" };
        const menuRows = db.getRepository(SiteMenuEntity);
        await expect(menu.update({ expectedRevision: 0, items: [legacy] })).rejects.toThrow("INVALID_SITE_MENU_TARGET");
        await menuRows.insert({ id: 1, revision: 1, items: [legacy, literal] });
        expect(await menu.getPublic()).toEqual([literal]);

        const withNamed = await menu.update({ expectedRevision: 1, items: [legacy, literal, protocol] });
        const bound = { label: "Orders", href: "/orders", entry: { zoneKey: saved.key, id: saved.id } };
        expect(withNamed.items).toEqual([legacy, literal, bound]);
        expect(await menu.getPublic()).toEqual([literal, { label: "Orders", href: "/menu-target/orders" }]);

        await repo.update(saved.id, { enabled: false });
        expect(await menu.getPublic()).toEqual([literal]);
        await expect(menu.update({ expectedRevision: 2, items: [bound, { ...bound, label: "Copied" }] }))
            .rejects.toThrow("INVALID_SITE_MENU");
        await expect(menu.update({ expectedRevision: 2, items: [{ ...bound, href: "/another" }] }))
            .rejects.toThrow("INVALID_SITE_MENU_TARGET");

        await repo.delete(saved.id);
        const replacement = await zone(saved.key, "/menu-target/*", saved.baseUrl, "/docs");
        await repo.update(replacement.id, { pageEntryName: "menu-target" });
        const changedLiteral = { ...literal, label: "Still literal" };
        expect(await menu.getPublic()).toEqual([literal]);
        const updated = await menu.update({ expectedRevision: 2, items: [legacy, bound, changedLiteral] });
        expect(updated.items).toEqual([legacy, bound, changedLiteral]);
        expect(await menu.getPublic()).toEqual([changedLiteral]);
        await menu.update({ expectedRevision: 3, items: [] });
        expect(await menu.getPublic()).toEqual([]);
        await repo.delete(replacement.id);
    });

    it("uses an underscored name solely for addressing while dispatching signed requests on a public host", async () => {
        const origin = "http://logical-shop.mosaic.test";
        const service = await listen(upstream("logical-shop"));
        await zone("logical-shop", "/_shop/*", service, "/storefront", "mapped-only");
        const target = [{ href: "/_shop/orders" }];
        expect(await domains.links(target)).toEqual([null]);
        await domains.publish({ expectedVersion: 0, configuration: { origin,
            defaultApp: { ...mount("page", "/", "logical-shop"), preferred: true } } }, "admin");
        expect(await domains.links(target)).toEqual([origin + "/orders"]);
        expect(JSON.parse((await through(origin, "/orders").expect(200)).text)).toMatchObject({
            name: "logical-shop", path: "/storefront/orders",
        });
        expect((await registry.listZoneRoutes()).some(entry => entry.key === "logical-shop")).toBe(false);
        await domains.disable({ origin, expectedVersion: 1 }, "admin");
        expect(await domains.links(target)).toEqual([null]);
    });

    it("keeps mapped-only descendants separate from primary fallback and supports relocation", async () => {
        const origin = "http://only.mosaic.test";
        const nextOrigin = "http://relocated.mosaic.test";
        const service = await listen(upstream("unique"));
        await zone("manual-only", "/docs/unique/*", service, "", "mapped-only");
        const paths = [{ href: "/docs/unique/42" }, { href: "/docs/unique/42", zoneKey: "docs" }];
        expect(await domains.links(paths)).toEqual([null, null]);
        await domains.publish({ expectedVersion: 0, configuration: { origin,
            defaultApp: { ...mount("page", "/", "manual-only"), preferred: true } } }, "admin");
        expect(await domains.links(paths)).toEqual([origin + "/42", null]);
        expect(JSON.parse((await through(origin, "/42").expect(200)).text).name).toBe("unique");
        await domains.disable({ origin, expectedVersion: 1 }, "admin");
        expect(await domains.links(paths)).toEqual([null, null]);
        await domains.publish({ expectedVersion: 0, configuration: { origin: nextOrigin, defaultApp: null,
            mounts: [{ ...mount("page", "/new", "manual-only"), preferred: true }] } }, "admin");
        expect(await domains.links(paths)).toEqual([nextOrigin + "/new/42", null]);
        expect(JSON.parse((await through(nextOrigin, "/new/42").expect(200)).text).name).toBe("unique");
        const unconfigured = jest.spyOn(domains, "primaryOrigin").mockReturnValue(null);
        try {
            expect(await domains.links([{ href: "/" }, { href: "/docs/42" }])).toEqual([null, null]);
        } finally { unconfigured.mockRestore(); }
        await domains.disable({ origin: nextOrigin, expectedVersion: 1 }, "admin");
        expect(await domains.links([{ href: "/docs/42" }, { href: "/shop" }], { primaryRoot: "/docs" }))
            .toEqual(["/docs/42", null]);
    });

    it("does not refresh a drifted preference when approving another service", async () => {
        const origin = "https://drift.test";
        const repo = db.getRepository(ServiceRegistryEntity);
        await zone("drift", "/drift/*", core);
        await zone("proposal", "/proposal/*", core);
        await repo.update({ key: "proposal" }, { grants: ["portal-domain:request"] });
        const config = { origin, defaultApp: { ...mount("page", "/", "drift"), preferred: true } };
        await domains.publish({ expectedVersion: 0, configuration: config }, "admin");
        const request = await domains.request({ origin, expectedVersion: 1, mapping: mount("page", "/other", "proposal") }, "proposal");
        await repo.update({ key: "drift" }, { gatewayTargets: { page: { serviceKey: "drift", basePath: "/new" } } });
        await expect(domains.approve(request.id, "admin")).rejects.toThrow("PORTAL_ZONE_CONTRACT_CHANGED");
        expect(await domains.route(origin, "/", "GET")).toMatchObject({ kind: "error", status: 503 });
        expect(await domains.history(origin)).toHaveLength(1);
    });

    it("resolves local links without applying more-specific main routes and preserves local subtrees", async () => {
        await zone("docs-nested", "/docs/manual/*", core);
        const origin = "https://docs.other.test";
        await domains.publish({ expectedVersion: 0, configuration: { origin,
            defaultApp: { ...mount("page", "/", "docs"), preferred: true },
        } }, "admin");
        const links = [{ href: "/docs/manual/42" }];
        expect(await domains.links(links, { origin, prefix: "/", original: "/docs" })).toEqual([origin + "/manual/42"]);
        expect(await domains.links(links)).toEqual([main + "/docs/manual/42"]);
        const mapped = await domains.navigationEntries(deep);
        expect(mapped).toContainEqual(expect.objectContaining({ key: "blog", publicHref: "/read" }));
        await domains.disable({ origin, expectedVersion: 1 }, "admin");
    });

    afterAll(async () => {
        for (const server of [...servers].reverse()) await new Promise<void>(resolve => server.close(() => resolve()));
        await db?.close();
        for (const name of ["MOSAIC_PORTAL_PUBLIC_URL", "MOSAIC_PORTAL_ROUTING_SECRET", "GATEWAY_CONTEXT_SECRET", "MOSAIC_SITE_URL"]) {
            if (env[name] === undefined) delete process.env[name];
            else process.env[name] = env[name];
        }
    });

    it("preserves primary routes and shares independent page and asset resolution", async () => {
        await through(main, "/api/health").expect(200, { status: "ok", role: "portal" });
        expect(JSON.parse((await through(main, "/blog/42").expect(200)).text).path).toBe("/blog/42");
        expect(JSON.parse((await through(main, "/docs-static/_next/static/app.js").expect(200)).text).name).toBe("blog");
        expect(JSON.parse((await through(other, "/").expect(200)).text).name).toBe("default");
        expect(JSON.parse((await through(other, "/blog/42").expect(200)).text).path).toBe("/blog/42");
        expect(JSON.parse((await through(other, "/shop/orders").expect(200)).text).path).toBe("/storefront/orders");
        const resource = await through(blog, "/content-static/_next/static/app.js").expect(200);
        expect(JSON.parse(resource.text).path).toBe("/content-static/_next/static/app.js");
        const a = await through(blog, "/read/42?q=1").expect(200);
        const b = await through(shop, "/read/42?q=1").expect(200);
        expect(JSON.parse(a.text).path).toBe("/blog/42?q=1");
        expect(JSON.parse(b.text).path).toBe("/storefront/42?q=1");
        expect(a.headers["cache-control"]).toBe("private, no-store");
        expect(b.headers["cache-control"]).toBe("private, no-store");
        await through(blog, "/go?x=1").expect("Location", "/42?a=2").expect(307);
        await through(blog, "/missing").expect(404);
        const upgraded = await new Promise<Record<string, unknown>>((resolve, reject) => {
            const request = httpRequest(portal + "/read/socket", {
                headers: { Host: new URL(blog).host, Connection: "Upgrade", Upgrade: "fixture" },
            });
            request.once("upgrade", (response, socket) => { socket.destroy(); resolve(response.headers); });
            request.once("response", response => { response.resume(); reject(new Error("Upgrade returned HTTP " + response.statusCode)); });
            request.once("error", reject);
            request.end();
        });
        expect(upgraded).toMatchObject({ "x-fixture-target": "blog", "x-fixture-path": "/blog/socket" });
    });

    it("trusts the Portal boundary, preserves callback-shaped requests and separates failures", async () => {
        const response = await through(blog, "/42").set("X-Forwarded-Host", "shop.other.test")
            .set("X-Mosaic-Portal-Origin", shop).set("Cookie", "clientAccessToken=old; mosaic_locale=zh-CN").expect(200);
        expect(JSON.parse(response.text)).toEqual({ name: "blog", path: "/blog/42", origin: blog, mount: "/", cookie: "mosaic_locale=zh-CN",
            pageMount: { kind: "mount", origin: blog, prefix: "/", zoneKey: "blog", contract: pageMountContract((await domains.history(blog))[0].configuration.defaultApp!) } });
        await require("supertest")(core).get("/42").set("X-Mosaic-Portal-Origin", blog).expect(403);
        await through(blog, "/api/public/locale").expect(200, { verifiedOrigin: blog });
        await through(shop, "/api/public/locale").expect(404);
        await through(shop, "/auth/callback").expect(404);
        await through("http://unknown.mosaic.test", "/read/42").expect(404);
        await through("http://unknown.mosaic.test", "/read/42")
            .set("Connection", "x-mosaic-portal-origin, x-mosaic-portal-routing-secret").expect(404);
        await through(shop, "/%72ead/42").expect(400);
        jest.spyOn(domains, "route").mockRejectedValueOnce(new Error("directory offline"));
        await through(shop, "/read/42").expect(503);
        await through(shop, "/old/42?view=short").expect("Location", blog + "/read/42?view=short").expect(307);
        const callback = await through(shop, "/old/42?paddleCheckout=fixture").expect(200);
        expect(JSON.parse(callback.text).path).toBe("/storefront/old/42?paddleCheckout=fixture");
    });

    it("follows mapped page redirects to the exact upstream path across prefix combinations", async () => {
        const cases = [
            [deep, "/read/go", 307, "/read/43?view=a%2Bb#section", "blog", "/blog/series/43?view=a%2Bb"],
            [deep, "/read/absolute", 308, "/read/43?q=a+b#section", "blog", "/blog/series/43?q=a+b"],
            [deep, "/read/public", 307, "/read/43?q=a+b#section", "blog", "/blog/series/43?q=a+b"],
            [deep, "/read/format?old=1", 302, "/read/format?page=2#section", "blog", "/blog/series/format?page=2"],
            [deep, "/open/go", 301, "/open/target?q=one#two", "blog", "/transport/next/target?q=one"],
            [deep, "/go-empty", 307, "/free?ok=true#chapter", "shop", "/free?ok=true"],
            [other, "/blog/preserve", 307, "/blog/42?keep=1", "blog", "/blog/42?keep=1"],
        ] as const;
        for (const [origin, source, status, location, name, path] of cases) {
            const redirect = await through(origin, source).expect(status).expect("Location", location);
            const followed = await through(origin, redirect.headers.location.split("#")[0]).expect(200);
            expect(JSON.parse(followed.text)).toMatchObject({ name, path });
        }
        await through(deep, "/go-external").expect(302).expect("Location", "https://payments.other.test/checkout?q=xyz#resume");
        await through(deep, "/read/created").expect(201).expect("Location", "/read/43");
        await through(deep, "/read/created-outside").expect(201).expect(response => expect(response.headers.location).toBeUndefined());
    });

    it("rejects redirects before leaking an upstream response when the follow-up leaves the mount", async () => {
        const rejected = [
            "/read/shadowed", "/read/public-shadowed", "/read/aliased", "/read/outside",
            "/read/ambiguous", "/read/internal-port", "/read/loop", "/go-logo", "/go-reserved",
        ];
        for (const path of rejected) {
            const res = await through(deep, path).expect(502);
            expect(res.headers).not.toHaveProperty("location");
            expect(res.headers).not.toHaveProperty("set-cookie");
            expect(res.headers).not.toHaveProperty("x-upstream");
            expect(res.body).toEqual({ code: 502, msg: "Portal redirect unavailable", data: { requestId: res.headers["x-request-id"] } });
        }
        await through(blog, "/slash").expect(502);
        const post = (path: string) => require("supertest")(portal).post(path).set("Host", new URL(deep).host);
        await post("/read/aliased").expect(502); // 303 would enter the GET alias.
        await post("/read/data").expect(307).expect("Location", "/read/alias?q=old");
        const followed = await post("/read/alias?q=old").expect(200);
        expect(JSON.parse(followed.text)).toMatchObject({ name: "blog", path: "/blog/series/alias?q=old" });
        expect(JSON.parse((await through(deep, "/read/special").expect(200)).text).path).toBe("/docs");
    });

    it("keeps Shop links working on the primary path and on both mounts of the Shop host", async () => {
        const query = "?app=demo&product=token-pack";
        await through(shop, "/shop" + query).expect("Location", shop + "/" + query).expect(307);
        const home = await through(shop, "/" + query).expect(200);
        expect(JSON.parse(home.text)).toMatchObject({ path: "/storefront" + query, origin: shop, mount: "/" });
        const primaryOrder = await through(main, "/shop/orders?app=demo").expect(200);
        expect(JSON.parse(primaryOrder.text)).toMatchObject({ path: "/storefront/orders?app=demo" });
        for (const [path, internalPath] of [
            ["/orders?app=demo", "/storefront/orders?app=demo"],
            ["/config.json?app=demo", "/storefront/config.json?app=demo"],
            ["/assets/index.js", "/storefront/assets/index.js"],
        ]) {
            const root = await through(shop, path).expect(200);
            const prefixed = await through(shop, "/shop" + path).expect(200);
            expect(JSON.parse(root.text)).toMatchObject({ path: internalPath, origin: shop, mount: "/" });
            expect(JSON.parse(prefixed.text)).toMatchObject({ path: internalPath, origin: shop, mount: "/shop" });
        }
        const withReturn = await through(shop, "/shop?app=demo&returnTo=%2F").expect(200);
        expect(JSON.parse(withReturn.text)).toMatchObject({ path: "/storefront?app=demo&returnTo=%2F", mount: "/shop" });
        await through(shop, "/api/commerce/v1/apps/demo/orders").expect(404);
    });

    it("retains Blog search and article links on the mapped host", async () => {
        const query = "?q=mosaic&page=2";
        const primary = await through(main, "/blog" + query).expect(200);
        expect(JSON.parse(primary.text)).toMatchObject({ path: "/blog" + query });
        await through(blog, "/blog" + query).expect("Location", blog + "/" + query).expect(307);
        const listing = await through(blog, "/" + query).expect(200);
        expect(JSON.parse(listing.text)).toMatchObject({ path: "/blog" + query, mount: "/" });
        await through(blog, "/blog/42").expect("Location", blog + "/42").expect(307);
        const original = await through(blog, "/blog/42?ref=entry").expect(200);
        expect(JSON.parse(original.text)).toMatchObject({ path: "/blog/42?ref=entry", mount: "/blog" });
    });

    it("retains public media and the site dictionary within the approved capabilities", async () => {
        const filePath = "/api/proxy/file/legacy%2Flogo%25.png";
        await through(blog, filePath).set("Authorization", "Bearer ignored")
            .expect("Cache-Control", "private, no-store")
            .expect(200, { key: "legacy/logo%.png", authorization: null });
        await through(shop, filePath).expect(404);
        await require("supertest")(portal).post(filePath).set("Host", new URL(blog).host).expect(404);
        await through(blog, "/api/i18n/portal").expect(200, { namespace: "portal" });
        await through(shop, "/api/i18n/portal").expect(404);
        await through(blog, "/api/i18n/admin").expect(404);
    });

    it("redirects an exact alias to an approved primary page while the entry remains live", async () => {
        await zone("marketing", "/marketing/*", await listen(upstream("marketing")));
        const origin = "http://marketing-alias.mosaic.test";
        const alias = { path: "/summary", exact: true, origin: main, destination: "/marketing", query: ["view"] };
        const configuration = { origin, defaultApp: null, aliases: [alias] };
        await domains.publish({ expectedVersion: 0, configuration }, "admin");
        await through(origin, "/summary?view=short")
            .expect("Location", main + "/marketing?view=short").expect(307);
        expect(JSON.parse((await through(main, "/marketing").expect(200)).text).name).toBe("marketing");
        await require("supertest")(portal).head("/summary").set("Host", new URL(origin).host)
            .expect("Location", main + "/marketing").expect(307);
        expect((await require("supertest")(portal).post("/summary").set("Host", new URL(origin).host)).headers.location).toBeUndefined();
        expect((await through(origin, "/summary?view=short&extra=ignored")).headers.location).toBeUndefined();
        expect((await through(origin, "/summary?paddleCheckout=fixture")).headers.location).toBeUndefined();
        await expect(domains.preview({ ...configuration, aliases: [{ ...alias, exact: false }] }))
            .rejects.toThrow("PORTAL_ALIAS_TARGET_INVALID");
        await expect(domains.preview({ ...configuration, aliases: [{ ...alias, destination: "/unregistered" }] }))
            .rejects.toThrow("PORTAL_ALIAS_TARGET_INVALID");
        await db.getRepository(ServiceRegistryEntity).update({ key: "marketing" }, { enabled: false });
        await through(origin, "/summary").expect(404).expect(response => expect(response.headers.location).toBeUndefined());
    });

    it("enforces opt-in upgrade capability, strict Origin validation, and anonymous upgrade credential/Set-Cookie isolation", async () => {
        const upgrade = (targetUrl: string, headers: Record<string, string>) =>
            new Promise<{ kind: "upgrade"; headers: Record<string, unknown> } | { kind: "response"; status: number }>((resolve, reject) => {
                const req = httpRequest(targetUrl, {
                    headers: { Connection: "Upgrade", Upgrade: "fixture", ...headers },
                });
                req.once("upgrade", (response, socket) => { socket.destroy(); resolve({ kind: "upgrade", headers: response.headers }); });
                req.once("response", response => { response.resume(); resolve({ kind: "response", status: response.statusCode ?? 0 }); });
                req.once("error", reject);
                req.end();
            });

        // shop does not opt into "upgrade": must return 403.
        expect(await upgrade(portal + "/read/socket", { Host: new URL(shop).host, Origin: shop }))
            .toEqual({ kind: "response", status: 403 });
        // Asset mount on blog must never allow upgrade even when host opts into "upgrade".
        expect(await upgrade(portal + "/content-static/socket", { Host: new URL(blog).host, Origin: blog }))
            .toEqual({ kind: "response", status: 403 });

        // blog opts into "upgrade": mismatched Origin rejected 403; matching Origin succeeds and strips auth/cookies/Set-Cookie.
        expect(await upgrade(portal + "/read/socket", { Host: new URL(blog).host, Origin: "http://evil.test" }))
            .toEqual({ kind: "response", status: 403 });
        expect(await upgrade(portal + "/read/socket", { Host: new URL(blog).host, Origin: blog + "/" }))
            .toEqual({ kind: "response", status: 403 });
        expect(await upgrade(portal + "/read/socket", { Host: new URL(blog).host, Origin: "http://blog.mosaic.test." }))
            .toEqual({ kind: "response", status: 403 });
        const allowed = await upgrade(portal + "/read/socket", {
            Host: new URL(blog).host,
            Origin: blog,
            Authorization: "Bearer secret",
            Cookie: "clientAccessToken=secret; mosaic_locale=zh-CN",
        });
        expect(allowed.kind).toBe("upgrade");
        if (allowed.kind === "upgrade") {
            expect(allowed.headers["set-cookie"]).toBeUndefined();
            expect(allowed.headers["x-fixture-auth"]).toBe("");
            expect(allowed.headers["x-fixture-cookie"]).toBe("mosaic_locale=zh-CN");
        }

        // HTTPS mapped host requires an exact matching Origin header (missing Origin rejected 403).
        const secureOrigin = "https://ws.mosaic.test";
        await domains.publish({ expectedVersion: 0, configuration: {
            origin: secureOrigin, defaultApp: mount("page", "/", "blog"), capabilities: ["upgrade"], mounts: [],
        } }, "admin");
        const trustedHeaders = {
            "X-Mosaic-Portal-Origin": secureOrigin,
            "X-Mosaic-Portal-Routing-Secret": routingSecret,
        };
        expect(await upgrade(core + "/socket", trustedHeaders)).toEqual({ kind: "response", status: 403 });
        expect(await upgrade(core + "/socket", { ...trustedHeaders, Origin: "https://evil.test" })).toEqual({ kind: "response", status: 403 });
        expect(await upgrade(core + "/socket.io/", { ...trustedHeaders, Origin: secureOrigin })).toEqual({ kind: "response", status: 403 });
        expect((await upgrade(core + "/socket", { ...trustedHeaders, Origin: secureOrigin })).kind).toBe("upgrade");
    });

    it("strips anonymous mapped Set-Cookie and enables opt-in public cache with Vary: Host and locale-cookie protection", async () => {
        // Default mapped host (no "cache"): strips Set-Cookie and forces private, no-store.
        const defaultCookieRes = await through(blog, "/set-cookie-test").expect(200);
        expect(defaultCookieRes.headers["set-cookie"]).toBeUndefined();
        expect(defaultCookieRes.headers["cache-control"]).toBe("private, no-store");
        expect(defaultCookieRes.headers["cdn-cache-control"]).toBeUndefined();

        const defaultCdnRes = await through(blog, "/cache-cdn").expect(200);
        expect(defaultCdnRes.headers["cache-control"]).toBe("private, no-store");
        expect(defaultCdnRes.headers["cdn-cache-control"]).toBeUndefined();

        // Opt-in "cache" mapped host: preserves public cache + CDN headers + Vary: Host when safe.
        const cachedOrigin = "http://cached.mosaic.test";
        await domains.publish({ expectedVersion: 0, configuration: {
            origin: cachedOrigin,
            defaultApp: mount("page", "/", "blog"),
            capabilities: ["assets", "locale", "cache"],
            mounts: [mount("asset", "/content-static", "blog-assets", true)],
        } }, "admin");

        const publicPage = await through(cachedOrigin, "/cache-cdn").expect(200);
        expect(publicPage.headers["cache-control"]).toBe("public, max-age=600");
        expect(publicPage.headers["cdn-cache-control"]).toBe("public, max-age=3600");
        expect(publicPage.headers["surrogate-control"]).toBe("max-age=3600");
        expect(publicPage.headers.vary).toBe("Accept-Encoding, Host, Accept-Language");

        // Locale cookie on a mapped page must fall back to private, no-store to prevent cross-locale cache poisoning.
        const localizedPage = await through(cachedOrigin, "/cache-cdn").set("Cookie", "mosaic_locale=zh-CN").expect(200);
        expect(localizedPage.headers["cache-control"]).toBe("private, no-store");
        expect(localizedPage.headers["cdn-cache-control"]).toBeUndefined();

        // Asset mount strips locale cookie + Accept-Language and remains publicly cacheable with Vary: Host.
        const assetRes = await through(cachedOrigin, "/content-static/_next/static/app.js")
            .set("Cookie", "mosaic_locale=zh-CN").set("Accept-Language", "zh-CN").expect(200);
        const assetBody = JSON.parse(assetRes.text);
        expect(assetBody.cookie).toBeUndefined();
        expect(assetBody.acceptLanguage).toBeUndefined();
        expect(assetRes.headers["cache-control"]).toBe("public, max-age=600");
        expect(assetRes.headers.vary).toBe("Host");

        // Mapped host with "cache" but without "locale" strips Accept-Language and varies only on Host.
        const nonLocaleCached = "http://static.mosaic.test";
        await domains.publish({ expectedVersion: 0, configuration: {
            origin: nonLocaleCached, defaultApp: mount("page", "/", "blog"), capabilities: ["assets", "cache"], mounts: [],
        } }, "admin");
        const staticPage = await through(nonLocaleCached, "/cache-cdn")
            .set("Cookie", "mosaic_locale=zh-CN").set("Accept-Language", "zh-CN").expect(200);
        const staticBody = JSON.parse(staticPage.text);
        expect(staticBody.cookie).toBeUndefined();
        expect(staticBody.acceptLanguage).toBeUndefined();
        expect(staticPage.headers["cache-control"]).toBe("public, max-age=600");
        expect(staticPage.headers.vary).toBe("Accept-Encoding, Host");

        // Core mapped routes enforce private, no-store (even for header arrays) when "cache" is off,
        // add Vary: Host directly from Core on cacheable 200 when "cache" is on, and block 206 caching.
        const uncachedCoreArray = await require("supertest")(core).get("/api/proxy/file/array-public.png")
            .set("X-Mosaic-Portal-Origin", blog).set("X-Mosaic-Portal-Routing-Secret", routingSecret).expect(200);
        expect(uncachedCoreArray.headers["cache-control"]).toBe("private, no-store");
        expect(uncachedCoreArray.headers["cloudflare-cdn-cache-control"]).toBeUndefined();

        const cachedCoreArray = await require("supertest")(core).get("/api/proxy/file/array-public.png")
            .set("X-Mosaic-Portal-Origin", cachedOrigin).set("X-Mosaic-Portal-Routing-Secret", routingSecret).expect(200);
        expect(cachedCoreArray.headers["cache-control"]).toBe("public, max-age=3600");
        expect(cachedCoreArray.headers.vary).toBe("Host");

        const cachedCorePartial = await require("supertest")(core).get("/api/proxy/file/partial.png")
            .set("X-Mosaic-Portal-Origin", cachedOrigin).set("X-Mosaic-Portal-Routing-Secret", routingSecret).expect(206);
        expect(cachedCorePartial.headers["cache-control"]).toBe("private, no-store");

        // Private/quoted-bypass/parameterized-public cache-control, vendor CDN headers, Set-Cookie, 404, POST force private, no-store.
        const privatePage = await through(cachedOrigin, "/cache-private").expect(200);
        expect(privatePage.headers["cache-control"]).toBe("private, no-store");
        expect(privatePage.headers["cdn-cache-control"]).toBeUndefined();
        expect(privatePage.headers["cloudflare-cdn-cache-control"]).toBeUndefined();
        expect(privatePage.headers["fastly-cache-control"]).toBeUndefined();

        const quotedBypass = await through(cachedOrigin, "/cache-quoted-bypass").expect(200);
        expect(quotedBypass.headers["cache-control"]).toBe("private, no-store");
        expect(quotedBypass.headers["cloudflare-cdn-cache-control"]).toBeUndefined();

        const publicParam = await through(cachedOrigin, "/cache-public-param").expect(200);
        expect(publicParam.headers["cache-control"]).toBe("private, no-store");
        expect(publicParam.headers["cdn-cache-control"]).toBeUndefined();

        const cookiePage = await through(cachedOrigin, "/set-cookie-test").expect(200);
        expect(cookiePage.headers["set-cookie"]).toBeUndefined();
        expect(cookiePage.headers["cache-control"]).toBe("private, no-store");
        expect(cookiePage.headers["cdn-cache-control"]).toBeUndefined();

        const missingPage = await through(cachedOrigin, "/missing").expect(404);
        expect(missingPage.headers["cache-control"]).toBe("private, no-store");

        const postRes = await require("supertest")(portal).post("/cache-cdn").set("Host", new URL(cachedOrigin).host).expect(200);
        expect(postRes.headers["cache-control"]).toBe("private, no-store");
    });

    it("applies approval, compare-and-swap and revocation per host", async () => {
        const preview = "http://preview.mosaic.test";
        await db.getRepository(ServiceRegistryEntity).update({ key: "blog" }, { grants: ["portal-domain:request"] });
        const body = { origin: preview, expectedVersion: 1, mapping: mount("page", "/read", "blog") };
        await expect(domains.request(body, "shop")).rejects.toThrow("PORTAL_ZONE_OWNERSHIP_REQUIRED");
        const request = await domains.request(body, "blog");
        expect(JSON.parse((await through(preview, "/read/42").expect(200)).text).name).toBe("default");
        const approved = await domains.approve(request.id, "reviewer");
        expect(approved.version).toBe(2);
        expect(approved.actor).toBe("reviewer");
        expect(JSON.parse((await through(preview, "/read/42").expect(200)).text).name).toBe("blog");
        await expect(domains.disable({ origin: preview, expectedVersion: 1 }, "reviewer")).rejects.toThrow("PORTAL_VERSION_CHANGED");
        await domains.disable({ origin: preview, expectedVersion: 2 }, "reviewer");
        await through(preview, "/read/42").expect(404);
        await through(shop, "/read/42").expect(200);
        await domains.rollback({ origin: preview, expectedVersion: 3, version: 2 }, "reviewer");
        await through(preview, "/read/42").expect(200);
        await db.getRepository(ServiceRegistryEntity).update({ key: "blog" }, { enabled: false });
        await through(preview, "/read/42").expect(503);
        await through(shop, "/read/42").expect(200);
    });

    it("rejects directory pattern duplication and a conflicting external prefix in one host", async () => {
        await expect(zone("blog-copy", "/blog/*", core)).rejects.toThrow();
        await expect(domains.preview({
            origin: "http://conflict.mosaic.test", defaultApp: null,
            mounts: [mount("page", "/same", "shop"), mount("page", "/same", "docs")],
        })).rejects.toThrow("PORTAL_PATH_CONFLICT");
        await zone("detail-only", "/detail/:id", core);
        await expect(domains.preview({
            origin: "http://detail.mosaic.test", defaultApp: mount("page", "/", "detail-only"),
        })).rejects.toThrow("PORTAL_DEFAULT_ROOT_UNAVAILABLE");
    });

    it("supports dot/underscore static segments, exact mounts, sharedSiteAssets override, and mapped-only zone visibility (2.1)", async () => {
        const standaloneUrl = await listen(upstream("standalone"));
        await zone("standalone", "/standalone/*", standaloneUrl, "", "mapped-only");
        await db.getRepository(ServiceRegistryEntity).update({ key: "standalone" }, { menuTitle: "Standalone App", scope: "standalone" });

        // mapped-only zone is invisible on primary domain dispatch, navigation, links, and primary aliases
        expect((await registry.listZoneRoutes()).some(entry => entry.key === "standalone")).toBe(false);
        expect((await domains.navigationEntries()).some(entry => entry.key === "standalone")).toBe(false);
        expect(await domains.links([{ href: "/standalone" }, { href: "/standalone/hello" }])).toEqual([null, null]);
        const primaryHit = JSON.parse((await through(main, "/standalone/hello").expect(200)).text);
        expect(primaryHit.name).not.toBe("standalone");
        // Direct Core Gateway primary request (HTTP & WebSocket) must not leak via scope-based page fallback
        const directCoreHit = JSON.parse((await require("supertest")(core).get("/standalone/hello").expect(200)).text);
        expect(directCoreHit.name).toBe("shop");
        const primaryWsTarget = await new Promise<string>((resolve, reject) => {
            const req = httpRequest(core + "/standalone/ws", {
                headers: { Connection: "Upgrade", Upgrade: "websocket" },
            });
            req.on("response", res => { res.resume(); resolve(`status:${res.statusCode ?? 0}`); });
            req.on("upgrade", (res, socket) => { socket.destroy(); resolve(String(res.headers["x-fixture-target"] ?? "")); });
            req.on("error", reject);
            req.end();
        });
        expect(primaryWsTarget).toBe("shop");
        await expect(domains.preview({
            origin: "http://mapped-alias.mosaic.test",
            defaultApp: null,
            aliases: [{ path: "/go", exact: true, origin: main, destination: "/standalone", query: [], permanent: false }],
        })).rejects.toThrow("PORTAL_ALIAS_TARGET_INVALID");
        const preferredOrigin = "http://mapped-pref.mosaic.test";
        await domains.publish({
            expectedVersion: 0, configuration: {
                origin: preferredOrigin,
                defaultApp: { ...mount("page", "/", "standalone"), preferred: true },
                mounts: [mount("page", "/other", "shop")],
            },
        }, "admin");
        const links = [{ href: "/standalone/hello" }, { href: "/standalone/other" }];
        expect(await domains.links(links)).toEqual([preferredOrigin + "/hello", null]);
        expect(JSON.parse((await through(preferredOrigin, "/hello").expect(200)).text).name).toBe("standalone");
        expect((await domains.navigationEntries()).some(entry => entry.key === "standalone")).toBe(false);
        expect(await domains.links(links, { primaryRoot: "/standalone" })).toEqual([null, null]);
        await domains.disable({ origin: preferredOrigin, expectedVersion: 1 }, "admin");
        expect(await domains.links(links)).toEqual([null, null]);

        // Reject invalid dot/underscore paths and invalid exact combinations
        await expect(domains.preview({
            origin: "http://bad-paths.mosaic.test",
            defaultApp: null,
            mounts: [{ kind: "asset", path: "/.env", zoneKey: "standalone" }],
        })).rejects.toThrow("PORTAL_PATH_INVALID");
        await expect(domains.preview({
            origin: "http://bad-paths.mosaic.test",
            defaultApp: null,
            mounts: [{ kind: "asset", path: "/_mosaic", zoneKey: "standalone" }],
        })).rejects.toThrow("PORTAL_PATH_INVALID");
        await expect(domains.preview({
            origin: "http://bad-paths.mosaic.test",
            defaultApp: { kind: "page", path: "/", zoneKey: "standalone", targetPrefix: "/standalone", exact: true },
        })).rejects.toThrow("PORTAL_DEFAULT_INVALID");

        // Per-path override of sharedSiteAssets + exact mount + /_next/static prefix mount
        const assetOverrideOrigin = "http://assets-override.mosaic.test";
        await domains.publish({
            expectedVersion: 0,
            configuration: {
                origin: assetOverrideOrigin,
                capabilities: ["site", "cache"],
                defaultApp: { kind: "page", path: "/", zoneKey: "standalone", targetPrefix: "/standalone" },
                mounts: [
                    { kind: "asset", path: "/_next/static", zoneKey: "standalone", targetPrefix: "/standalone/_next/static" },
                    { kind: "asset", path: "/favicon.ico", zoneKey: "standalone", targetPrefix: "/standalone/favicon.ico", exact: true },
                    { kind: "page", path: "/robots.txt", zoneKey: "standalone", targetPrefix: "/standalone/robots.txt", exact: true },
                ],
            },
        }, "admin");

        expect(JSON.parse((await through(assetOverrideOrigin, "/hello").expect(200)).text)).toMatchObject({
            name: "standalone", path: "/hello",
        });
        expect(JSON.parse((await through(assetOverrideOrigin, "/_next/static/chunks/app.js").expect(200)).text)).toMatchObject({
            name: "standalone", path: "/_next/static/chunks/app.js",
        });
        expect(JSON.parse((await through(assetOverrideOrigin, "/favicon.ico").expect(200)).text)).toMatchObject({
            name: "standalone", path: "/favicon.ico",
        });
        // Non-overridden sharedSiteAssets path still goes to default-site when sharedSiteAssets is not false
        expect(JSON.parse((await through(assetOverrideOrigin, "/logo.svg").expect(200)).text)).toMatchObject({
            name: "default", path: "/logo.svg",
        });
        // Exact mount does not capture sub-paths (falls through to defaultApp instead of asset mount)
        const subFavicon = await through(assetOverrideOrigin, "/favicon.ico/extra").set("Cookie", "mosaic_locale=zh-CN").expect(200);
        expect(JSON.parse(subFavicon.text)).toMatchObject({ name: "standalone", path: "/favicon.ico/extra" });
        expect(JSON.parse((await through(assetOverrideOrigin, "/robots.txt").expect(200)).text)).toMatchObject({
            name: "standalone", path: "/robots.txt",
        });
        // Trailing slash does not match exact mount /robots.txt (falls through to defaultApp)
        expect(JSON.parse((await through(assetOverrideOrigin, "/robots.txt/").expect(200)).text)).toMatchObject({
            name: "standalone", path: "/robots.txt/", mount: "/",
        });
        // Mapped-only zone appears in its mapped domain's own publicEntries, while exact mount /robots.txt is excluded
        expect(await domains.publicEntries(assetOverrideOrigin)).toEqual([
            expect.objectContaining({ key: "standalone", publicHref: "/" }),
        ]);
        expect(await domains.links([{ href: "/standalone/hello", zoneKey: "standalone" }], {
            origin: assetOverrideOrigin, prefix: "/", original: "/standalone",
        })).toEqual([assetOverrideOrigin + "/hello"]);

        // Domain-level sharedSiteAssets: false routes all 6 brand assets to defaultApp even with "site" capability enabled
        const ownBrandOrigin = "http://own-brand.mosaic.test";
        await domains.publish({
            expectedVersion: 0,
            configuration: {
                origin: ownBrandOrigin,
                capabilities: ["site"],
                sharedSiteAssets: false,
                defaultApp: { kind: "page", path: "/", zoneKey: "standalone", targetPrefix: "/standalone" },
            },
        }, "admin");
        expect(JSON.parse((await through(ownBrandOrigin, "/favicon.ico").expect(200)).text)).toMatchObject({
            name: "standalone", path: "/favicon.ico",
        });
        expect(JSON.parse((await through(ownBrandOrigin, "/logo.svg").expect(200)).text)).toMatchObject({
            name: "standalone", path: "/logo.svg",
        });
        expect(JSON.parse((await through(ownBrandOrigin, "/manifest.webmanifest").expect(200)).text)).toMatchObject({
            name: "standalone", path: "/manifest.webmanifest",
        });
    });

    it("supports controlled mapped-domain publicApis with fail-closed validation and credential isolation (2.2)", async () => {
        const apiServer = createServer((request, response) => {
            const audience = String(request.headers["x-mosaic-audience"] ?? "");
            const context = verifyGatewayContext({
                context: String(request.headers["x-mosaic-gateway-context"] ?? ""),
                signature: String(request.headers["x-mosaic-gateway-signature"] ?? ""),
            }, deriveServiceSecret(process.env.GATEWAY_CONTEXT_SECRET!, audience), { audience, plane: "publicApi" });
            if (!context) { response.writeHead(403).end(); return; }
            response.setHeader("Cache-Control", "public, max-age=600");
            response.setHeader("CDN-Cache-Control", "public, max-age=3600");
            response.setHeader("Set-Cookie", "upstream_api=leak; Path=/");
            response.end(JSON.stringify({
                method: request.method,
                path: request.url,
                origin: request.headers["x-mosaic-portal-origin"],
                authorization: request.headers.authorization ?? null,
                cookie: request.headers.cookie ?? null,
                acceptLanguage: request.headers["accept-language"] ?? null,
                forged: request.headers["x-mosaic-user"] ?? null,
            }));
        });
        const apiUrl = await listen(apiServer);
        await db.getRepository(ServiceRegistryEntity).save(db.getRepository(ServiceRegistryEntity).create({
            key: "catalog-api",
            name: "Catalog API",
            scope: "catalog",
            baseUrl: apiUrl,
            enabled: true,
            entryType: "none",
            gatewayTargets: { publicApi: { serviceKey: "catalog-api", basePath: "/v1" } },
        }));

        const apiOrigin = "http://catalog-site.mosaic.test";
        // Validation rejections: reserved scopes, unknown fields, duplicate shapes, unavailable scope
        await expect(domains.preview({
            origin: apiOrigin,
            defaultApp: null,
            publicApis: [{ scope: "auth", path: "/session", methods: ["GET"] }],
        })).rejects.toThrow("PORTAL_PUBLIC_API_INVALID");
        await expect(domains.preview({
            origin: apiOrigin,
            defaultApp: null,
            publicApis: [{ scope: "manage", path: "/content/*", methods: ["GET"] }],
        })).rejects.toThrow("PORTAL_PUBLIC_API_INVALID");
        await expect(domains.preview({
            origin: apiOrigin,
            defaultApp: null,
            publicApis: [{ scope: "catalog", path: "/items/:id", methods: ["GET"], extra: true }],
        })).rejects.toThrow("PORTAL_PUBLIC_API_INVALID");
        await expect(domains.preview({
            origin: apiOrigin,
            defaultApp: null,
            publicApis: [
                { scope: "catalog", path: "/items/:id", methods: ["GET"] },
                { scope: "catalog", path: "/items/:slug", methods: ["POST"] },
            ],
        })).rejects.toThrow("PORTAL_PUBLIC_API_CONFLICT");
        await expect(domains.preview({
            origin: apiOrigin,
            defaultApp: null,
            publicApis: [{ scope: "nonexistent", path: "/items", methods: ["GET"] }],
        })).rejects.toThrow("PORTAL_PUBLIC_API_UNAVAILABLE");

        await domains.publish({
            expectedVersion: 0,
            configuration: {
                origin: apiOrigin,
                capabilities: ["cache", "locale", "upgrade"],
                defaultApp: null,
                publicApis: [
                    { scope: "catalog", path: "/items/:itemId", methods: ["GET", "HEAD"] },
                    { scope: "catalog", path: "/docs/*", methods: ["GET"] },
                    { scope: "catalog", path: "/leads/submit", methods: ["POST"] },
                ],
            },
        }, "admin");

        const itemRes = await require("supertest")(portal)
            .get("/api/catalog/items/sku-42?currency=USD")
            .set("Host", new URL(apiOrigin).host)
            .set("Authorization", "Bearer user-secret")
            .set("Cookie", "mosaic_locale=zh-CN; clientAccessToken=secret")
            .set("Accept-Language", "zh-CN")
            .set("X-Mosaic-User", "forged")
            .expect(200);
        expect(itemRes.headers["cache-control"]).toBe("private, no-store");
        expect(itemRes.headers["cdn-cache-control"]).toBeUndefined();
        expect(itemRes.headers["set-cookie"]).toBeUndefined();
        expect(JSON.parse(itemRes.text)).toEqual({
            method: "GET",
            path: "/v1/items/sku-42?currency=USD",
            origin: apiOrigin,
            authorization: null,
            cookie: null,
            acceptLanguage: null,
            forged: null,
        });

        const wildcardRes = await through(apiOrigin, "/api/catalog/docs/v2/guide").expect(200);
        expect(JSON.parse(wildcardRes.text)).toMatchObject({ method: "GET", path: "/v1/docs/v2/guide" });

        const postRes = await require("supertest")(portal)
            .post("/api/catalog/leads/submit")
            .set("Host", new URL(apiOrigin).host)
            .set("Authorization", "Bearer secret")
            .set("Cookie", "session=secret")
            .expect(200);
        expect(postRes.headers["set-cookie"]).toBeUndefined();
        expect(JSON.parse(postRes.text)).toMatchObject({
            method: "POST",
            path: "/v1/leads/submit",
            authorization: null,
            cookie: null,
        });

        // Disallowed method, unmatched path, trailing slash on exact rule, and unrelated mapped host all 404
        await require("supertest")(portal).delete("/api/catalog/items/sku-42").set("Host", new URL(apiOrigin).host).expect(404);
        await through(apiOrigin, "/api/catalog/secret").expect(404);
        await through(apiOrigin, "/api/catalog/items/sku-42/").expect(404);
        await through(apiOrigin, "/api/catalog/docs/v2/").expect(404);
        await through(shop, "/api/catalog/items/sku-42").expect(404);

        // WebSocket upgrade on publicApi is rejected
        const wsStatus = await new Promise<number>((resolve, reject) => {
            const req = httpRequest(portal + "/api/catalog/docs/stream", {
                headers: {
                    Host: new URL(apiOrigin).host,
                    Origin: apiOrigin,
                    Connection: "Upgrade",
                    Upgrade: "websocket",
                },
            });
            req.on("response", res => { res.resume(); resolve(res.statusCode ?? 0); });
            req.on("upgrade", (_res, socket) => { socket.destroy(); resolve(101); });
            req.on("error", reject);
            req.end();
        });
        expect([403, 404]).toContain(wsStatus);
    });

    it("delegates only explicitly approved GET /oauth/consent without weakening reserved routes (2.3)", async () => {
        const consentServer = createServer((request, response) => {
            const audience = String(request.headers["x-mosaic-audience"] ?? "");
            const context = verifyGatewayContext({
                context: String(request.headers["x-mosaic-gateway-context"] ?? ""),
                signature: String(request.headers["x-mosaic-gateway-signature"] ?? ""),
            }, deriveServiceSecret(process.env.GATEWAY_CONTEXT_SECRET!, audience), { audience, plane: "page" });
            if (!context) { response.writeHead(403).end(); return; }
            response.setHeader("Cache-Control", "public, max-age=600");
            response.setHeader("CDN-Cache-Control", "public, max-age=3600");
            response.setHeader("Set-Cookie", "consent_leak=1; Path=/");
            if (request.url === "/oauth/consent?redirect=external") {
                response.writeHead(302, { Location: "https://idp.other.test/callback?ok=1" }).end();
                return;
            }
            if (request.url === "/oauth/consent?redirect=local") {
                response.writeHead(302, { Location: "/login?next=consent" }).end();
                return;
            }
            if (request.url === "/oauth/consent?redirect=reserved") {
                response.writeHead(302, { Location: "/oauth/authorize?client_id=evil" }).end();
                return;
            }
            response.end(JSON.stringify({
                handler: "delegated-consent",
                method: request.method,
                path: request.url,
                origin: request.headers["x-mosaic-portal-origin"],
                authorization: request.headers.authorization ?? null,
                cookie: request.headers.cookie ?? null,
            }));
        });
        const consentUrl = await listen(consentServer);
        await zone("consent-app", "/consent-app/*", consentUrl, "", "mapped-only");

        const delegatedOrigin = "http://oauth-delegated.mosaic.test";
        // Reject non-allowlisted reserved paths, POST method, reserved custom targetPath, and duplicates
        await expect(domains.preview({
            origin: delegatedOrigin,
            defaultApp: null,
            protocolDelegations: [{ method: "GET", path: "/oauth/authorize", zoneKey: "consent-app" }],
        })).rejects.toThrow("PORTAL_PROTOCOL_DELEGATION_INVALID");
        await expect(domains.preview({
            origin: delegatedOrigin,
            defaultApp: null,
            protocolDelegations: [{ method: "POST", path: "/oauth/consent", zoneKey: "consent-app" }],
        })).rejects.toThrow("PORTAL_PROTOCOL_DELEGATION_INVALID");
        await expect(domains.preview({
            origin: delegatedOrigin,
            defaultApp: null,
            protocolDelegations: [{ method: "GET", path: "/oauth/consent", zoneKey: "consent-app", targetPath: "/oauth/authorize" }],
        })).rejects.toThrow("PORTAL_PROTOCOL_DELEGATION_INVALID");
        await expect(domains.preview({
            origin: delegatedOrigin,
            defaultApp: null,
            protocolDelegations: [
                { method: "GET", path: "/oauth/consent", zoneKey: "consent-app" },
                { method: "GET", path: "/oauth/consent", zoneKey: "blog" },
            ],
        })).rejects.toThrow("PORTAL_PROTOCOL_DELEGATION_CONFLICT");

        await domains.publish({
            expectedVersion: 0,
            configuration: {
                origin: delegatedOrigin,
                capabilities: ["cache", "locale", "upgrade"],
                defaultApp: { kind: "page", path: "/", zoneKey: "consent-app", targetPrefix: "/consent-app" },
                protocolDelegations: [{ method: "GET", path: "/oauth/consent", zoneKey: "consent-app" }],
            },
        }, "admin");

        // Primary domain /oauth/consent still reaches Core OAuth handler
        expect(JSON.parse((await through(main, "/oauth/consent").expect(200)).text)).toEqual({ handler: "core-oauth-consent" });
        // Unapproved mapped host still gets 404
        await through(shop, "/oauth/consent?challenge=1").expect(404);

        // Approved mapped host routes GET & HEAD /oauth/consent anonymously and uncached
        const consentRes = await require("supertest")(portal)
            .get("/oauth/consent?consent_challenge=abc")
            .set("Host", new URL(delegatedOrigin).host)
            .set("Authorization", "Bearer leak")
            .set("Cookie", "clientAccessToken=secret; mosaic_locale=en-US")
            .expect(200);
        expect(consentRes.headers["cache-control"]).toBe("private, no-store");
        expect(consentRes.headers["cdn-cache-control"]).toBeUndefined();
        expect(consentRes.headers["set-cookie"]).toBeUndefined();
        expect(JSON.parse(consentRes.text)).toEqual({
            handler: "delegated-consent",
            method: "GET",
            path: "/oauth/consent?consent_challenge=abc",
            origin: delegatedOrigin,
            authorization: null,
            cookie: "mosaic_locale=en-US",
        });
        await require("supertest")(portal)
            .head("/oauth/consent?consent_challenge=abc")
            .set("Host", new URL(delegatedOrigin).host)
            .expect(200);

        // Safe redirects work; redirect to reserved route fails closed with 502
        await through(delegatedOrigin, "/oauth/consent?redirect=external")
            .expect(302)
            .expect("location", "https://idp.other.test/callback?ok=1");
        await through(delegatedOrigin, "/oauth/consent?redirect=local")
            .expect(302)
            .expect("location", "/login?next=consent");
        await through(delegatedOrigin, "/oauth/consent?redirect=reserved").expect(502);

        // POST /oauth/consent, sub-paths, and other /oauth/* routes remain blocked
        await require("supertest")(portal).post("/oauth/consent").set("Host", new URL(delegatedOrigin).host).expect(404);
        await through(delegatedOrigin, "/oauth/consent/extra").expect(404);
        await through(delegatedOrigin, "/oauth/authorize").expect(404);
        await through(delegatedOrigin, "/oauth/interaction/123").expect(404);

        // WebSocket upgrade on /oauth/consent is rejected
        const wsStatus = await new Promise<number>((resolve, reject) => {
            const req = httpRequest(portal + "/oauth/consent", {
                headers: {
                    Host: new URL(delegatedOrigin).host,
                    Origin: delegatedOrigin,
                    Connection: "Upgrade",
                    Upgrade: "websocket",
                },
            });
            req.on("response", res => { res.resume(); resolve(res.statusCode ?? 0); });
            req.on("upgrade", (_res, socket) => { socket.destroy(); resolve(101); });
            req.on("error", reject);
            req.end();
        });
        expect([403, 404]).toContain(wsStatus);

        // Disabling delegated zone fails closed with 503
        await db.getRepository(ServiceRegistryEntity).update({ key: "consent-app" }, { enabled: false });
        await through(delegatedOrigin, "/oauth/consent?consent_challenge=abc").expect(503);
        await db.getRepository(ServiceRegistryEntity).update({ key: "consent-app" }, { enabled: true });
        await through(delegatedOrigin, "/oauth/consent?consent_challenge=abc").expect(200);

        // Protocol delegation prefers a non-exact mount over an exact mount for redirect rebasing
        const nonExactOrigin = "http://oauth-nonexact.mosaic.test";
        await domains.publish({
            expectedVersion: 0,
            configuration: {
                origin: nonExactOrigin,
                defaultApp: null,
                mounts: [
                    { kind: "page", path: "/robots.txt", zoneKey: "consent-app", targetPrefix: "/consent-app/robots.txt", exact: true },
                    { kind: "page", path: "/app", zoneKey: "consent-app", targetPrefix: "/consent-app" },
                ],
                protocolDelegations: [{ method: "GET", path: "/oauth/consent", zoneKey: "consent-app" }],
            },
        }, "admin");
        await through(nonExactOrigin, "/oauth/consent?redirect=local")
            .expect(302)
            .expect("location", "/app/login?next=consent");
    });
});
