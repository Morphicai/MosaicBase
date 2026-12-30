import "reflect-metadata";
import { Test } from "@nestjs/testing";
import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Connection } from "typeorm";
import request from "supertest";
import { createHmac, randomUUID } from "crypto";
import { join } from "path";
import { tmpdir } from "os";
import { rmSync } from "fs";
import { TEST_ADMIN_ACCOUNT, TEST_ADMIN_PASSWORD } from "../../shared/testing/credentials";
import { SiteService } from "./site.service";
import { ServiceRegistryEntity } from "../service-ops/service-registry.entity";
import { matchesSiteApiRoute } from "../service-ops/portal-site-identity";
import { PortalDomainService } from "../service-ops/portal-domain.service";
import { ServiceTokenService } from "../auth/service-token.service";

const storageTestRoot = require("node:fs").realpathSync(require("node:fs").mkdtempSync(require("node:path").join(require("node:os").tmpdir(), "mosaic-test-media-")));

describe("public site settings HTTP boundary", () => {
    let app: INestApplication, authorization: string;
    const path = join(tmpdir(), `morphix-site-${randomUUID()}.sqlite`);
    const envKeys = [
        "DATABASE_PROVIDER",
        "SQLITE_DATABASE_PATH",
        "NODE_ENV",
        "TEST_MODE",
        "CACHE_PROVIDER",
        "MOSAIC_PORTAL_PUBLIC_URL",
        "STORAGE_PROVIDER", "STORAGE_DATA_DIR",
        "SERVICE_TOKEN_SECRET",
    ];
    const previous = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));
    async function boot() {
        const { AppModule } = require("../../app.module");
        const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
        await module.get(Connection).runMigrations({ transaction: "each" });
        app = module.createNestApplication();
        app.setGlobalPrefix("api");
        app.useGlobalPipes(new ValidationPipe({ transform: true }));
        await app.init();
    }
    beforeAll(async () => {
        Object.assign(process.env, {
            DATABASE_PROVIDER: "sqlite",
            SQLITE_DATABASE_PATH: path,
            NODE_ENV: "e2e",
            TEST_MODE: "true",
            CACHE_PROVIDER: "memory",
            MOSAIC_PORTAL_PUBLIC_URL: "https://portal.test",
            STORAGE_PROVIDER: "local", STORAGE_DATA_DIR: storageTestRoot,
            SERVICE_TOKEN_SECRET: randomUUID(),
        });
        await boot();
        await request(app.getHttpServer())
            .post("/api/setup/initialize")
            .send({ account: TEST_ADMIN_ACCOUNT, password: TEST_ADMIN_PASSWORD, siteName: "First site" })
            .expect(201);
        const login = await request(app.getHttpServer())
            .post("/api/login")
            .send({
                account: TEST_ADMIN_ACCOUNT,
                password: TEST_ADMIN_PASSWORD,
            })
            .expect(201);
        authorization = login.body.data.accessToken;
    }, 90000);
    afterAll(async () => {
        await app?.close(); require("node:fs").rmSync(storageTestRoot, { recursive: true, force: true });
        for (const key of envKeys) {
            if (previous[key] === undefined) delete process.env[key];
            else process.env[key] = previous[key];
        }
        for (const suffix of ["", "-wal", "-shm", "-journal"]) rmSync(path + suffix, { force: true });
    }, 30000);
    const http = () => request(app.getHttpServer());
    const stored = async () => (await http().get("/api/site").set("Authorization", authorization).expect(200)).body.data;
    const save = (config: unknown, expectedRevision: number) => http().put("/api/site").set("Authorization", authorization).send({ config, expectedRevision });
    it("separates site identity approvals from ordinary publication, withdrawal and rollback", async () => {
        const domains = app.get(PortalDomainService);
        const origin = "https://tickets.other.test";
        const registry = app.get(Connection).getRepository(ServiceRegistryEntity);
        const key = "tickets-fixture";
        await registry.insert({ key, name: key, baseUrl: "http://tickets:8900", pathPattern: "/tickets/*",
            entryType: "zone", enabled: true, trustLevel: "first-party" });
        const page = { kind: "page", path: "/", zoneKey: key };
        const config = { origin, defaultApp: page };
        const identity = { applicationKey: "client-app", realmKey: "default-client" };
        const registration = "/api/system/portal-domains/identity";
        const register = (expectedVersion: number, selection: unknown) => http().post(registration)
            .set("Authorization", authorization).send({ expectedVersion, origin, identity: selection });
        await domains.publish({ expectedVersion: 0, configuration: { ...config, identity } }, "publisher");
        expect(await domains.siteIdentity(origin)).toBeNull();
        await http().post(registration).send({ origin, identity, expectedVersion: 1 }).expect(401);
        await register(1, { ...identity, redirectUri: "https://other.test/" }).expect(400);
        await register(1, { ...identity, applicationKey: "admin-app" }).expect(400);
        await register(1, { ...identity, realmKey: "unknown" }).expect(400);
        await register(1, identity).expect(201);
        const first = await domains.siteIdentity(origin);
        expect(first).toMatchObject({ ...identity, redirectUri: origin + "/auth/site/callback", version: 2 });
        await register(1, null).expect(409);
        await domains.publish({ expectedVersion: 2, configuration: { ...config, defaultApp: { ...page, preferred: true } } }, "publisher");
        expect(await domains.siteIdentity(origin)).toEqual(first);
        await domains.disable({ origin, expectedVersion: 3 }, "publisher");
        await domains.rollback({ origin, expectedVersion: 4, version: 2 }, "publisher");
        expect(await domains.siteIdentity(origin)).toBeNull();
        await register(5, identity).expect(201);
        expect((await domains.siteIdentity(origin))!.clientId).not.toEqual(first!.clientId);
        await expect(domains.publish({ expectedVersion: 0, configuration: { ...config, origin: origin + ":9443" } }, "admin"))
            .rejects.toThrow("PORTAL_IDENTITY_HOST_CONFLICT");
        await registry.update({ key }, { baseUrl: "http://replacement:8888", configurationRevision: 2 });
        expect(await domains.siteIdentity(origin)).toBeNull();
        await registry.update({ key }, { baseUrl: "http://tickets:8900", configurationRevision: 3 });
        expect(await domains.siteIdentity(origin)).toBeNull();
        await register(6, null).expect(201);
        await domains.publish({ expectedVersion: 7, configuration: { ...config, publicReads: ["/api/unknown-service/items"] } }, "admin");
        await register(8, identity).expect(400);
        await domains.publish({ expectedVersion: 8, configuration: config }, "admin");
        await domains.publish({ expectedVersion: 0, configuration: { ...config, origin: origin + ":9443" } }, "admin");
        await register(9, identity).expect(409);
        await registry.update({ key }, { enabled: false, configurationRevision: 4 });
        expect(await domains.siteIdentity(origin)).toBeNull();
        await register(9, identity).expect(400);
    });

    it("binds publicApis, protocolDelegations, and sharedSiteAssets into site identity trust boundary", async () => {
        const domains = app.get(PortalDomainService);
        const registry = app.get(Connection).getRepository(ServiceRegistryEntity);
        const origin = "https://bound-extended.portal.test";
        const pageKey = "bound-ext-page";
        const apiKey = "bound-ext-api";
        const thirdPartyApiKey = "bound-ext-third-party-api";
        await registry.insert([
            {
                key: pageKey, name: "Bound Ext Page", entryType: "zone", pathPattern: "/bound-ext/*",
                portalVisibility: "mapped-only", baseUrl: "http://bound-ext-page:8900", enabled: true, trustLevel: "first-party",
                gatewayTargets: { page: { serviceKey: pageKey, basePath: "" } },
            },
            {
                key: apiKey, name: "Bound Ext API", entryType: "none", scope: "boundext",
                baseUrl: "http://bound-ext-api:8901", enabled: true, trustLevel: "first-party",
                grants: ["auth:introspect"],
                gatewayTargets: { publicApi: { serviceKey: apiKey, basePath: "" } },
            },
            {
                key: thirdPartyApiKey, name: "Third Party API", entryType: "none", scope: "thirdpartyext",
                baseUrl: "http://third-party-api:8902", enabled: true, trustLevel: "third-party",
                gatewayTargets: { publicApi: { serviceKey: thirdPartyApiKey, basePath: "" } },
            },
        ]);
        const page = { kind: "page" as const, path: "/", zoneKey: pageKey, targetPrefix: "/bound-ext" };
        const identity = { applicationKey: "client-app", realmKey: "default-client" };
        const registration = "/api/system/portal-domains/identity";
        const register = (expectedVersion: number, selection: unknown) => http().post(registration)
            .set("Authorization", authorization).send({ expectedVersion, origin, identity: selection });

        // Base publish + identity registration
        await domains.publish({ expectedVersion: 0, configuration: { origin, defaultApp: page } }, "publisher");
        await register(1, identity).expect(201);
        expect(await domains.siteIdentity(origin)).toMatchObject(identity);

        // Adding publicApis invalidates existing identity until explicitly re-approved
        await domains.publish({
            expectedVersion: 2,
            configuration: {
                origin,
                defaultApp: page,
                publicApis: [{ scope: "boundext", path: "/items/:id", methods: ["GET"] }],
            },
        }, "publisher");
        expect(await domains.siteIdentity(origin)).toBeNull();
        await register(3, identity).expect(201);
        expect(await domains.siteIdentity(origin)).toMatchObject(identity);

        // Adding protocolDelegations or toggling sharedSiteAssets invalidates existing identity until re-approved
        await domains.publish({
            expectedVersion: 4,
            configuration: {
                origin,
                defaultApp: page,
                sharedSiteAssets: false,
                publicApis: [{ scope: "boundext", path: "/items/:id", methods: ["GET"] }],
                protocolDelegations: [{ method: "GET", path: "/oauth/consent", zoneKey: pageKey }],
            },
        }, "publisher");
        expect(await domains.siteIdentity(origin)).toBeNull();
        await register(5, identity).expect(201);
        expect(await domains.siteIdentity(origin)).toMatchObject(identity);

        // Third-party publicApi cannot be bound into first-party site identity
        await domains.publish({
            expectedVersion: 6,
            configuration: {
                origin,
                defaultApp: page,
                publicApis: [{ scope: "thirdpartyext", path: "/public", methods: ["GET"] }],
            },
        }, "publisher");
        expect(await domains.siteIdentity(origin)).toBeNull();
        await register(7, identity).expect(400);

        // Exact single-file page mount does not break identity.api sole-mount inference
        await domains.publish({
            expectedVersion: 7,
            configuration: {
                origin,
                defaultApp: page,
                mounts: [{ kind: "page", path: "/robots.txt", zoneKey: pageKey, targetPrefix: "/bound-ext/robots.txt", exact: true }],
                publicApis: [{ scope: "boundext", path: "/v1/*", methods: ["GET", "HEAD", "POST"] }],
            },
        }, "publisher");
        await register(8, {
            ...identity,
            api: { zoneKey: pageKey, appKey: "demo", scope: "boundext", allow: ["POST /v1/orders", "GET /v1/orders/:id"] },
        }).expect(201);
        const registered = await domains.siteIdentity(origin);
        expect(registered?.api?.prefix).toBe("/");
        // Protected operation variants (trailing slash, dot param, HEAD on GET) are claimed by site-api matcher
        expect(matchesSiteApiRoute(registered!.api!, "POST", "/api/boundext/v1/orders/")).toBe(true);
        expect(matchesSiteApiRoute(registered!.api!, "GET", "/api/boundext/v1/orders/ord.1")).toBe(true);
        expect(matchesSiteApiRoute(registered!.api!, "HEAD", "/api/boundext/v1/orders/ord1")).toBe(true);
        expect(matchesSiteApiRoute(registered!.api!, "GET", "/api/boundext/v1/catalog/sku-1")).toBe(false);
    });

    it("requires the owning service to request a mapping and an administrator to publish it", async () => {
        const domain = "https://content.portal.test";
        const zone = "domain-test-articles";
        const endpoints = "/api/system/portal-domains";
        const requests = "/api/manage/portal-domains/self/requests";
        const registry = app.get(Connection).getRepository(ServiceRegistryEntity);
        await registry.insert({
            key: zone, name: "Domain fixture", entryType: "zone", pathPattern: "/domain-test/*",
            baseUrl: "http://domain-test:8080", enabled: true, grants: ["portal-domain:request"],
        });
        const serviceToken = app.get(ServiceTokenService).issue(zone);
        await http().post(endpoints + "/publish").send({ expectedVersion: 0, configuration: { origin: domain, defaultApp: null } }).expect(401);
        await http().post(requests).set("Authorization", authorization).send({}).expect(401);
        const submitted = await http().post(requests).set("Authorization", "Bearer " + serviceToken).send({
            origin: domain, expectedVersion: 0, mapping: { kind: "page", path: "/read", zoneKey: zone },
        }).expect(201);
        const { id } = submitted.body.data;
        await http().post(endpoints + "/requests/" + id + "/approve").set("Authorization", "Bearer " + serviceToken).send({}).expect(401);
        const found = await http().get(endpoints).set("Authorization", authorization).expect(200);
        expect(found.body.data.pending).toEqual(expect.arrayContaining([expect.objectContaining({ id, requester: zone })]));
        const approved = await http().post(endpoints + "/requests/" + id + "/approve")
            .set("Authorization", authorization).send({}).expect(201);
        expect(approved.body.data).toMatchObject({ host: "content.portal.test", version: 1, action: "approve", actor: TEST_ADMIN_ACCOUNT });
        await http().post(endpoints + "/requests/" + id + "/approve").set("Authorization", authorization).send({}).expect(409);
        const menu = "/api/site/menu";
        const selected = { label: "Document", href: "/42",
            entry: { zoneKey: zone, id: (await registry.findOneOrFail({ key: zone })).id } };
        const literal = { label: "Original", href: "/domain-test" };
        const external = { label: "External", href: "https://external.test/help" };
        const current = (await http().get(menu).set("Authorization", authorization).expect(200)).body.data;
        expect(current.pageEntries).toEqual(expect.arrayContaining([
            { key: zone, pathPattern: "/domain-test/*", id: selected.entry.id },
        ]));
        await http().put(menu).set("Authorization", authorization)
            .send({ expectedRevision: current.revision, items: [{ ...selected, entry: { ...selected.entry, zoneKey: "wrong-zone" } }] }).expect(400);
        await http().put(menu).set("Authorization", authorization)
            .send({ expectedRevision: current.revision, items: [selected, literal, external] }).expect(200);
        const published = await http().post(endpoints + "/publish").set("Authorization", authorization)
            .send({ expectedVersion: 1, configuration: { origin: domain, defaultApp: null, mounts: [
                { kind: "page", path: "/read", zoneKey: zone, preferred: true },
            ] } }).expect(201);
        expect(published.body.data.configuration.mounts[0].preferred).toBe(true);
        const paths = JSON.stringify(["/", "/domain-test/42", "/domain-test/unknown?token=test"]);
        const links = await http().get("/api/public/site-links").query({ paths }).expect(200);
        expect(links.body.data).toEqual(["https://portal.test/", domain + "/read/42", null]);
        const publicMenu = async () => (await http().get("/api/public/site/menu").expect(200)).body.data.items;
        expect(await publicMenu()).toEqual([{ label: selected.label, href: domain + "/read/42" }, literal, external]);
        await http().post(endpoints + "/disable").set("Authorization", authorization)
            .send({ origin: domain, expectedVersion: 2 }).expect(201);
        expect((await publicMenu())[0].href).toBe("https://portal.test/domain-test/42");
        await registry.update({ key: zone }, { portalVisibility: "mapped-only" });
        expect(await publicMenu()).toEqual([literal, external]);
        const editorKeys = async () => (await http().get(menu).set("Authorization", authorization).expect(200))
            .body.data.entries.map(entry => entry.key);
        expect(await editorKeys()).not.toContain(zone);
        await http().post(endpoints + "/publish").set("Authorization", authorization)
            .send({ expectedVersion: 3, configuration: { origin: domain, defaultApp: null, mounts: [
                { kind: "page", path: "/read", zoneKey: zone, preferred: true },
            ] } }).expect(201);
        expect(await editorKeys()).toContain(zone);
        expect((await publicMenu())[0].href).toBe(domain + "/read/42");
        expect((await http().get("/api/public/site-links").query({ paths, primaryRoot: "/domain-test" })
            .expect(200)).body.data).toEqual([null, null, null]);
        await registry.update({ key: zone }, { enabled: false });
        expect(await publicMenu()).toEqual([literal, external]);
    });
    it("resolves published translation references via the public batch endpoint", async () => {
        const reference = {
            kind: "message", namespace: "portal", key: "auth.signInPassword",
            fallback: { text: "Sign in with password", locale: "en-US" },
        };
        const projection = await http().post("/api/i18n/text/resolve").send({
            locale: "zh-CN", values: [{ kind: "text", parts: ["→ ", reference] }, { ...reference, key: "removed.message" }],
        }).expect("Cache-Control", "no-store").expect(200);
        expect(projection.body.data).toEqual([
            { text: "→ 使用密码登录", locale: "zh-CN" },
            { text: "Sign in with password", locale: "en-US" },
        ]);
        await http().post("/api/i18n/text/resolve").send({
            locale: "zh-CN", values: [{ kind: "ref", scope: "app:private", group: "brand", field: "name" }],
        }).expect(400);
    });
    it("publishes the Setup-seeded password label and keeps another application's override independent", async () => {
        const control = "/api/auth/control";
        const post = (path: string, body: object) => http().post(control + path).set("Authorization", authorization).send(body)
            .expect(response => { if (response.status !== 201) throw new Error(`POST ${path}: ${JSON.stringify(response.body)}`); });
        const { data: current } = (await http().get(control + "/summary").set("Authorization", authorization).expect(200)).body;
        const domain = String(current.realms.find(realm => realm.realmKey === "default-client").identityDomainId);
        const suffix = randomUUID().slice(0, 8);
        const connectionKey = `localized-password-${suffix}`;
        const { data: connection } = (await post("/connections", { connectionKey, driverKey: "local-password" })).body;
        const connectionId = String(connection.connectionId);
        const primary = `localized-primary-${suffix}`;
        const partner = `localized-partner-${suffix}`;
        await post("/realms", { realmKey: primary, name: "Primary site", identityDomainId: domain });
        await post(`/realms/${primary}/connections`, { connectionId, isDefault: true });
        await post("/applications", { applicationKey: partner, name: "Partner", sessionIssuerRef: "client-session", completionPolicyRef: "client-jit" });
        await post("/realms", { realmKey: partner, name: "Partner site", applicationKey: partner, identityDomainId: domain });
        await post(`/realms/${partner}/connections`, { connectionId, displayOrder: 20, bindingConfig: { displayName: "Partner password" } });
        for (const [locale, name] of [["en-US", "Sign in with password"], ["zh-CN", "使用密码登录"]]) {
            const publicConfig = (key: string) => http().get(`/api/auth/realms/${key}/public-config`).query({ locale }).expect(200);
            expect((await publicConfig(primary)).body.data).toMatchObject({ defaultConnectionKey: connectionKey,
                methods: [{ connectionKey, name, nameLocale: locale, displayOrder: 0 }] });
            expect((await publicConfig(partner)).body.data.methods[0]).toMatchObject({
                connectionKey, name: "Partner password", displayOrder: 20,
            });
        }
    });
    it("negotiates anonymously and persists only a same-origin, enabled explicit choice", async () => {
        const path = "/api/public/locale";
        const automatic = await http().get(path).set("Accept-Language", "zh").expect("Cache-Control", "no-store").expect(200);
        expect(automatic.body.data).toEqual({ locale: "zh-CN", supportedLocales: ["en-US", "zh-CN"], fallbackLocale: "en-US", source: "browser" });
        expect(automatic.headers["set-cookie"]).toBeUndefined();
        const written = await http().put(path).set("Origin", "https://portal.test").send({ locale: "zh-CN" }).expect("Cache-Control", "no-store").expect(200);
        expect(written.body.data.source).toBe("preference");
        const cookie = written.headers["set-cookie"][0];
        expect(cookie).toMatch(/^mosaic_locale=zh-CN; Max-Age=31536000; Path=\//);
        for (const flag of ["HttpOnly", "Secure", "SameSite=Lax"]) expect(cookie).toContain("; " + flag);
        expect(cookie).not.toContain("Domain=");
        const selected = await http().get(path).set("Cookie", cookie.split(";")[0]).set("Accept-Language", "en-US").expect(200);
        expect(selected.body.data).toMatchObject({ locale: "zh-CN", source: "preference" });
        for (const [origin, locale, status] of [["https://elsewhere.test", "en-US", 403], ["https://portal.test", "de-DE", 400]] as const) {
            const refused = await http().put(path).set("Origin", origin).send({ locale }).expect(status);
            expect(refused.headers["set-cookie"]).toBeUndefined();
        }
        const languages = jest.spyOn(app.get(SiteService), "enabledLanguages").mockRejectedValueOnce(new Error("site store unavailable"));
        try {
            const unavailable = await http().put(path).set("Origin", "https://portal.test").send({ locale: "en-US" })
                .expect("Cache-Control", "no-store").expect(503);
            expect(unavailable.headers["set-cookie"]).toBeUndefined();
        } finally { languages.mockRestore(); }
    });
    it("Setup exposes managed revision while the public SDK remains flattened", async () => {
        const state = await stored(), publicSite = (await http().get("/api/public/site").expect(200)).body.data;
        expect(state.revision).toBe(1); expect(state.config.defaultLanguage).toBe("en-US"); expect(state.config.enabledLanguages).toEqual(["en-US", "zh-CN"]);
        expect(state.config.copy["en-US"].name).toBe("First site");
        expect(publicSite).toMatchObject({ name: "First site", language: "en-US", copyMissing: false });
        for (const field of ["config", "revision", "rowRevision", "copy", "defaultLanguage", "updatedBy", "updatedAt"]) expect(publicSite).not.toHaveProperty(field);
        expect(await app.get(Connection).getRepository("op_sys_document").count()).toBe(0);
        expect(await app.get(Connection).getRepository("op_sys_document_perm").count()).toBe(0);
    });
    it("resolves separate copy and explicit fallback only for an enabled language", async () => {
        expect((await http().get("/api/public/site?language=zh-CN").expect(200)).body.data.name).toBe("Mosaic Base");
        const { config, revision } = await stored();
        await save({ ...config, enabledLanguages: [...config.enabledLanguages, "ja-JP"] }, revision).expect(200);
        expect((await http().get("/api/public/site?language=ja-JP").expect(200)).body.data).toMatchObject({ name: "First site", language: "en-US", copyMissing: true });
        await http().get("/api/public/site?language=fr-FR").expect(400);
    });
    it("rejects anonymous, missing baselines, unknown fields and unsafe URLs without changing stored data", async () => {
        const state = await stored(), { config, revision } = state;
        await http().put("/api/site").send({ config, expectedRevision: revision }).expect(401);
        await http().put("/api/site").set("Authorization", authorization).send(config).expect(400);
        for (const candidate of [
            { ...config, secretKey: "must-not-persist" },
            { ...config, copy: { ...config.copy, "zh-CN": { ...config.copy["zh-CN"], navigation: [{ label: "Unsafe", href: "javascript:alert(1)" }] } } },
            { ...config, copy: { ...config.copy, "zh-CN": { ...config.copy["zh-CN"], home: { title: "x" } } } },
            { ...config, publicUrl: "https://credential:password@example.com" },
            { ...config, copy: { ...config.copy, "fr-FR": config.copy["zh-CN"] } },
        ]) await save(candidate, revision).expect(400);
        expect(await stored()).toEqual(state);
    });
    it("saves typed configuration, rejects stale updates and protects its real media reference", async () => {
        const bytes = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jZFoAAAAASUVORK5CYII=", "base64");
        const upload = (accessType: string) => http().post("/api/files/upload").set("Authorization", authorization)
            .field("uploadId", randomUUID()).field("purpose", "site-brand").field("business", "site").field("accessType", accessType)
            .attach("file", bytes, { filename: "logo.png", contentType: "image/png" }).expect(200);
        const file = (await upload("public")).body.data[0], { config, revision } = await stored();
        const changed = { ...config, publicUrl: "https://example.test", logoUrl: "/api/proxy/file/" + encodeURIComponent(file.fileKey), copy: { ...config.copy, [config.defaultLanguage]: { ...config.copy[config.defaultLanguage], name: "Changed site" } } };
        const result = (await save(changed, revision).expect(200)).body.data;
        await save(config, revision).expect(409);
        expect((await http().get("/api/public/site").expect(200)).body.data).toMatchObject({ name: "Changed site", logoUrl: changed.logoUrl, publicUrl: "https://example.test" });
        await http().delete("/api/files/" + file.id).set("Authorization", authorization).expect(409);
        const privateUrl = "/api/proxy/file/" + encodeURIComponent((await upload("private")).body.data[0].fileKey);
        for (const candidate of [{ ...changed, seo: { ...changed.seo, imageUrl: privateUrl } }, { ...changed, logoUrl: privateUrl }]) await save(candidate, result.revision).expect(400);
        expect(await stored()).toEqual(result);
    });
    it("requires a real language preview before removing site copy and disabling public language access", async () => {
        const { config, revision } = await stored();
        const input = { config: { ...config, defaultLanguage: "zh-CN", enabledLanguages: ["zh-CN"], copy: { "zh-CN": config.copy["zh-CN"] } }, expectedRevision: revision };
        await http().put("/api/site").set("Authorization", authorization).send(input).expect(409);
        await http().post("/api/site/language-impact/preview").send(input).expect(401);
        const preview = (await http().post("/api/site/language-impact/preview").set("Authorization", authorization).send(input).expect(201)).body.data;
        expect(preview.impact.removedCopyLanguages).toContain("en-US");
        await http().put("/api/site").set("Authorization", authorization).send({ ...input, confirmation: preview.confirmation }).expect(200);
        await http().get("/api/public/site?language=en-US").expect(400);
        await save(config, revision + 1).expect(200);
    });
    it("persists new language tags and localized content over restart without code or schema changes per language", async () => {
        const { config, revision } = await stored();
        const tags = ["ar", "ja-JP", "sr-Latn", "sr-Latn-RS-u-ca-gregory", "he"];
        const names = ["اسم الموقع", "サイト名", "Ime sajta", "Ime sajta u Srbiji", "שם האתר"];
        const candidate = {
            ...config,
            enabledLanguages: [...new Set([...config.enabledLanguages, "ar", "ja-JP", "SR-latn", "sr-Latn-RS-u-ca-gregory", "iw"])],
            copy: { ...config.copy, ...Object.fromEntries(tags.map((tag, i) => [tag, { ...config.copy[config.defaultLanguage], name: names[i] }])) },
        };
        await save({ ...candidate, enabledLanguages: [...candidate.enabledLanguages, "HE"] }, revision).expect(400);
        await save({ ...candidate, copy: { ...candidate.copy, iw: candidate.copy.he } }, revision).expect(400);
        const added = (await save(candidate, revision).expect(200)).body.data;
        expect(added.config.enabledLanguages).toEqual(expect.arrayContaining(tags));
        const path = "/api/public/locale";
        const preference = await http().put(path).set("Origin", "https://portal.test").send({ locale: "SR-latn" }).expect(200);
        const cookie = preference.headers["set-cookie"][0].split(";")[0];
        expect(cookie).toBe("mosaic_locale=sr-Latn");
        expect((await http().get(path).set("Accept-Language", "sr-Latn-RS-u-ca-gregory, en-US;q=0.5").expect(200)).body.data.locale).toBe(tags[3]);
        const categoryId = Number((await http().post("/api/category").set("Authorization", authorization).send({ name: "Languages", code: "languages" }).expect(201)).body.data.id);
        const article = (await http().post("/api/article").set("Authorization", authorization).send({ commandId: randomUUID(), categoryId, title: "Article", content: "<p>Base content</p>", slug: "languages" }).expect(201)).body.data;
        const command = { commandId: randomUUID(), sourceVersionId: Number(article.versionId) };
        const translationPath = `/api/article/${article.id}/translations`;
        const translated = (await http().post(translationPath).set("Authorization", authorization).send({ ...command, language: tags[3] }).expect(201)).body.data;
        expect(translated.language).toBe(tags[3]);
        const repeat = (await http().post(translationPath).set("Authorization", authorization).send({ ...command, language: tags[3].toLowerCase() }).expect(201)).body.data;
        expect(repeat).toEqual(translated);
        await http().post(translationPath).set("Authorization", authorization).send({ ...command, commandId: randomUUID(), language: tags[3] }).expect(409);
        const actorId = String((await http().get("/api/user/me").set("Authorization", authorization).expect(200)).body.data.id);
        const preview = JSON.stringify({ aud: "article-preview", actorId, articleId: String(translated.id), versionId: Number(translated.versionId), language: tags[3], expiresAt: Date.now() + 60_000 });
        const signature = createHmac("sha256", process.env.MOSAIC_PREVIEW_SECRET || "mosaic-preview-dev").update(preview).digest("base64url");
        const token = Buffer.from(preview).toString("base64url") + "." + signature;
        await http().get(`/api/public/articles/preview/${translated.id}`).query({ language: tags[3], token }).expect(200);
        await http().get(`/api/public/articles/preview/${translated.id}`).query({ language: "ar", token }).expect(401);
        await http().post(`/api/article/${translated.id}/publish`).set("Authorization", authorization)
            .send({ commandId: randomUUID(), expectedRevision: translated.editRevision, versionId: Number(translated.versionId) }).expect(201);
        await http().post("/api/system/i18n/entries").set("Authorization", authorization)
            .send({ namespace: "runtime-locales", key: "brand", translations: { ar: names[0], "ja-JP": names[1], "SR-latn": names[2] } }).expect(201);

        await app.close();
        await boot();
        await request(app.getHttpServer()).post("/api/login").send({ account: TEST_ADMIN_ACCOUNT, password: TEST_ADMIN_PASSWORD }).expect(201);
        expect((await http().get(path).set("Cookie", cookie).set("Accept-Language", "ar").expect(200)).body.data).toMatchObject({ locale: "sr-Latn", source: "preference" });
        for (const [i, language] of tags.entries()) {
            const site = (await http().get("/api/public/site").query({ language }).expect(200)).body.data;
            expect(site).toMatchObject({ name: names[i], language, copyMissing: false });
        }
        expect((await http().get("/api/i18n/runtime-locales").query({ locale: "SR-latn" }).expect(200)).body.data.messages).toEqual({ brand: names[2] });
        expect((await http().get(`/api/public/articles/${translated.id}`).query({ language: tags[3] }).expect(200)).body.data.language).toBe(tags[3]);
    }, 90000);
});
