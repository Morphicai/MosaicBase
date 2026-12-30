import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { commerceStorefrontSetup } from "../src/lib/commerce-storefront-setup";
import type { AdminSelf } from "../src/lib/contracts";
import type { EmbedSession } from "../src/lib/embed";

function setupFixture(
    t: TestContext,
    existing: boolean,
    options: {
        onPutService?: (entry: Record<string, unknown>, services: Record<string, unknown>[]) => Response | null;
        onAfterBind?: (services: Record<string, unknown>[]) => void;
    } = {},
) {
    const adminOrigin = "https://admin.example.test";
    const portalOrigin = "https://main.example.test";
    const original = { ...process.env };
    process.env.MOSAIC_ADMIN_PUBLIC_URL = adminOrigin;
    process.env.MOSAIC_PORTAL_PUBLIC_URL = portalOrigin;
    process.env.MOSAIC_API_URL = "http://core.test/api";
    t.after(() => {
        for (const key of ["MOSAIC_ADMIN_PUBLIC_URL", "MOSAIC_PORTAL_PUBLIC_URL", "MOSAIC_API_URL"]) {
            if (original[key] === undefined) delete process.env[key];
            else process.env[key] = original[key];
        }
    });

    const user: AdminSelf = {
        id: "1", account: "admin", fullName: "Admin", email: "", phoneNum: "", avatar: "", type: 0, perms: ["*"],
    };
    const session: EmbedSession = {
        token: "fixture." + Buffer.from(JSON.stringify({ mosaicEmbed: { serviceKey: "order-service" } })).toString("base64url") + ".fixture",
        expiresIn: 300, entry: { key: "order-service", scope: "commerce", trustLevel: "first-party", url: "/admin/commerce/" },
        user, perms: ["order-service:application:write"],
    };

    const app = {
        appKey: "demo", applicationKey: null, realmKey: "default-client", publicOrigin: portalOrigin,
        shopScope: null, shopPath: null, revision: existing ? 1 : 0, salesEnabled: true,
        checkoutPath: null, checkoutReturnPath: null,
        adminIds: ["1", "7"], serviceKeys: ["consumer"], locales: ["en", "zh-CN"], defaultLocale: "en",
        currencies: [], defaultCurrency: "USD",
    };
    let nextId = 10;
    const services: Record<string, unknown>[] = [
        { id: 1, configurationRevision: 1, key: "order-service", baseUrl: "http://order-service:8104", entryType: "embed", trustLevel: "first-party", enabled: true },
        { id: 2, configurationRevision: 1, key: "consumer", enabled: true },
    ];
    const registrations: Record<string, unknown>[] = [];
    const updates: Record<string, unknown>[] = [];
    const deletions: Record<string, unknown>[] = [];
    const bindings: Record<string, unknown>[] = [];
    const ok = (data: unknown) => Response.json({ code: 200, data });
    t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
        const path = new URL(url).pathname;
        if (path === "/api/auth/control/applications") return ok([{
            applicationKey: "client-app", name: "Site", enabled: true, sessionIssuerRef: "client-session",
            realms: [{ realmKey: "default-client", name: "Buyers", enabled: true }],
        }]);
        if (path === "/api/auth/introspect") return ok({
            active: true, embed: { scope: "commerce", serviceKey: "order-service", trustLevel: "first-party" },
        });
        if (path === "/api/system/services") {
            if (init.method === "POST") {
                const entry = JSON.parse(String(init.body));
                const created = { id: nextId++, configurationRevision: 1, ...entry };
                registrations.push(created);
                services.push(created);
                return ok({ key: created.key, id: created.id, configurationRevision: created.configurationRevision });
            }
            return ok(services);
        }
        if (path.startsWith("/api/system/services/")) {
            const key = decodeURIComponent(path.slice("/api/system/services/".length));
            const target = services.find(item => item.key === key);
            const body = JSON.parse(String(init.body ?? "{}"));
            if (init.method === "PUT") {
                updates.push({ key, ...body });
                const override = options.onPutService?.({ key, ...body }, services);
                if (override) return override;
                if (!target || target.id !== body.expectedServiceId || target.configurationRevision !== body.expectedRevision) {
                    return Response.json({ code: 409, msg: "SERVICE_CONFIGURATION_CONFLICT" }, { status: 409 });
                }
                assert.equal(Object.hasOwn(body, "adminEsmApp"), false);
                const { expectedRevision, expectedServiceId: _sid, ...fields } = body;
                Object.assign(target, fields, { configurationRevision: Number(expectedRevision) + 1 });
                return ok({ key, id: target.id, configurationRevision: target.configurationRevision });
            }
            if (init.method === "DELETE") {
                deletions.push({ key, ...body });
                if (!target || target.id !== body.expectedServiceId || target.configurationRevision !== body.expectedRevision) {
                    return Response.json({ code: 409, msg: "SERVICE_CONFIGURATION_CONFLICT" }, { status: 409 });
                }
                services.splice(services.indexOf(target), 1);
                return ok({ key });
            }
        }
        if (path === "/admin/commerce/v1/app-settings") return ok({ items: existing || bindings.length ? [app] : [] });
        if (path === "/admin/commerce/v1/app-settings/demo") {
            const { expectedRevision, ...settings } = JSON.parse(String(Buffer.from(init.body as ArrayBuffer)));
            bindings.push(settings);
            if (existing && bindings.length === 1) return Response.json({}, { status: 503 });
            assert.equal(expectedRevision, app.revision);
            Object.assign(app, settings, { revision: app.revision + 1 });
            options.onAfterBind?.(services);
            return ok(app);
        }
        throw new Error("Unexpected request " + path);
    });

    const setup = (fields: object, expectedRevision: number) => commerceStorefrontSetup(new Request(adminOrigin, {
        method: "POST", headers: { Origin: adminOrigin, "Content-Type": "application/json" },
        body: JSON.stringify({
            appKey: "demo", realmKey: "default-client", applicationKey: "client-app", expectedRevision, approved: true, ...fields,
        }),
    }), "admin-session", user, session);
    const readSetup = () => commerceStorefrontSetup(new Request(adminOrigin, { method: "GET" }), "admin-session", user, session);
    const release = (body: object) => commerceStorefrontSetup(new Request(adminOrigin, {
        method: "DELETE", headers: { Origin: adminOrigin, "Content-Type": "application/json" },
        body: JSON.stringify(body),
    }), "admin-session", user, session);
    return { setup, readSetup, release, services, registrations, updates, deletions, bindings, app, portalOrigin };
}

test("a failed binding can be retried without another zone or a change to sales settings", async (t) => {
    const { setup, readSetup, services, registrations, updates, deletions, bindings, app, portalOrigin } = setupFixture(t, true);
    const submit = (shopPath = "/shop") => setup({ shopPath }, 1);
    const interrupted = await submit();
    assert.equal(interrupted.status, 503);
    const interruptedBody = await interrupted.json();
    assert.equal(interruptedBody.msg, "bindingFailed");
    assert.equal(registrations.length, 1);
    assert.equal(registrations[0].enabled, false);
    assert.equal(services.find(item => item.pathPattern === "/shop/*")?.enabled, false);
    assert.equal(interruptedBody.data.pendingReservation.boundAppKey, null);
    const listed = await (await readSetup()).json();
    assert.equal(listed.data.pendingReservations.length, 1);
    assert.equal(listed.data.pendingReservations[0].path, "/shop");
    assert.equal(app.shopPath, null);
    assert.equal((await submit("/other-shop")).status, 409);
    assert.equal((await submit()).status, 200);
    assert.equal(registrations.length, 1);
    assert.equal(updates.length, 1);
    assert.equal(deletions.length, 0);
    assert.equal(services.find(item => item.pathPattern === "/shop/*")?.enabled, true);
    assert.equal(bindings.length, 2);
    assert.equal(app.revision, 2);
    assert.equal(app.shopPath, "/shop");
    assert.equal(app.salesEnabled, true);
    assert.deepEqual(app.currencies, []);
    assert.deepEqual(app.adminIds, ["1", "7"]);
    assert.deepEqual(app.serviceKeys, ["consumer"]);
    const checkout = { checkoutPath: "/checkout", checkoutReturnPath: "/billing/orders/{orderNo}" };
    for (const checkoutReturnPath of ["//external.test/{orderNo}", "/auth/{orderNo}", "/checkout/{orderNo}",
        "/billing?order={orderNo}", "/billing/../{orderNo}", "/billing/{orderNo}/{orderNo}"]) {
        assert.equal((await setup({ ...checkout, checkoutReturnPath }, 2)).status, 400);
    }
    assert.equal((await setup({ checkoutPath: "/shop" }, 2)).status, 409);
    assert.equal(registrations.length, 1);
    const activated = await setup(checkout, 2);
    assert.equal(activated.status, 200);
    assert.equal((await activated.json()).data.url, portalOrigin + "/checkout");
    assert.equal(app.shopPath, "/shop");
    assert.equal(app.checkoutPath, checkout.checkoutPath);
    assert.equal(app.checkoutReturnPath, checkout.checkoutReturnPath);
    assert.equal((await setup(checkout, 2)).status, 200);
    assert.equal((await setup({ checkoutPath: "/checkout", checkoutReturnPath: null }, 3)).status, 200);
    assert.equal(app.checkoutReturnPath, null);
    assert.equal(registrations.length, 2);
    assert.equal(app.salesEnabled, true);
    assert.deepEqual(app.serviceKeys, ["consumer"]);
});

test("an administrator can approve checkout without provisioning a Shop", async t => {
    const { setup, registrations, bindings } = setupFixture(t, false);
    const result = await setup({ checkoutPath: "/pay" }, 0);
    assert.equal(result.status, 200);
    assert.equal(registrations.length, 1);
    assert.equal(registrations[0].pathPattern, "/pay/*");
    assert.deepEqual(registrations[0].gatewayTargets, { page: { serviceKey: "order-service", basePath: "/checkout" } });
    assert.equal(bindings.length, 1);
    assert.equal(bindings[0].shopPath, undefined);
    assert.equal(bindings[0].shopScope, undefined);
    assert.equal(bindings[0].checkoutPath, "/pay");
    assert.equal(bindings[0].salesEnabled, false);
    assert.equal((await setup({ checkoutPath: "/pay" }, 0)).status, 200);
    assert.equal((await setup({ shopPath: "/shop" }, 1)).status, 200);
    assert.equal(bindings[1].checkoutPath, "/pay");
    assert.equal(bindings[1].shopPath, "/shop");
});

test("an administrator can enable primary-origin SDK-only trading with zero official pages and invalid identity is rejected", async t => {
    const { setup, registrations, bindings, app, portalOrigin } = setupFixture(t, false);
    // Rejects invalid identity binding (unknown realm / applicationKey).
    const badIdentity = await setup({ tradingOnly: true, realmKey: "missing-realm" }, 0);
    assert.equal(badIdentity.status, 400);
    assert.equal((await badIdentity.json()).msg, "invalidIdentity");
    assert.equal(registrations.length, 0);

    // Rejects mixing tradingOnly with page paths.
    assert.equal((await setup({ tradingOnly: true, shopPath: "/shop" }, 0)).status, 400);
    assert.equal((await setup({ tradingOnly: true, checkoutPath: "/checkout" }, 0)).status, 400);

    // Enables trading-only primary-origin App without provisioning any Page Zone.
    const enabled = await setup({ tradingOnly: true }, 0);
    assert.equal(enabled.status, 200);
    assert.equal((await enabled.json()).data.url, portalOrigin);
    assert.equal(registrations.length, 0);
    assert.equal(bindings.length, 1);
    assert.equal(bindings[0].shopPath, undefined);
    assert.equal(bindings[0].checkoutPath, undefined);
    assert.equal(bindings[0].salesEnabled, false);
    assert.equal(app.revision, 1);

    // Idempotent retry succeeds without creating a zone or another write.
    assert.equal((await setup({ tradingOnly: true }, 0)).status, 200);
    assert.equal(registrations.length, 0);
    assert.equal(bindings.length, 1);
});

test("exclusive unbound reservation can be released safely, while enabled/bound/shared/stale entries are protected", async t => {
    const { setup, release, services, deletions, app } = setupFixture(t, true);
    const interrupted = await setup({ shopPath: "/shop" }, 1);
    assert.equal(interrupted.status, 503);
    const pending = (await interrupted.json()).data.pendingReservation;

    // Foreign key and stale revision are rejected.
    assert.equal((await release({ appKey: "other", key: pending.key, expectedRevision: pending.configurationRevision, expectedServiceId: pending.id })).status, 409);
    assert.equal((await release({ appKey: "demo", key: pending.key, expectedRevision: 99, expectedServiceId: pending.id })).status, 409);
    assert.equal(deletions.length, 0);

    // Unbound disabled exclusive reservation can be released cleanly.
    const released = await release({ appKey: "demo", key: pending.key, expectedRevision: pending.configurationRevision, expectedServiceId: pending.id });
    assert.equal(released.status, 200);
    assert.equal(services.some(item => item.key === pending.key), false);
    assert.equal(deletions.length, 1);

    // An existing enabled shared zone is never disabled or deleted when binding fails.
    services.push({
        id: 55, configurationRevision: 3, key: "shared-shop-zone", name: "Shared",
        baseUrl: "http://order-service:8104", entryType: "zone", pathPattern: "/shared-shop/*",
        enabled: true, trustLevel: "first-party",
        gatewayTargets: { page: { serviceKey: "order-service", basePath: "/storefront" } },
    });
    const sharedFail = await setup({ shopPath: "/shared-shop" }, 1);
    assert.equal(sharedFail.status, 200);
    const shared = services.find(item => item.key === "shared-shop-zone");
    assert.equal(shared?.enabled, true);
    assert.equal(deletions.length, 1);
    assert.equal(app.shopPath, "/shared-shop");

    // Enabled/bound entry cannot be released via DELETE.
    assert.equal((await release({ appKey: "demo", key: "shared-shop-zone", expectedRevision: 3, expectedServiceId: 55 })).status, 409);
});

test("ownership change between bind and enable returns 409 activationConflict without overwriting or deleting", async t => {
    const { setup, services, updates, deletions } = setupFixture(t, false, {
        onAfterBind(list) {
            const zone = list.find(item => item.pathPattern === "/shop/*");
            if (zone) zone.gatewayTargets = { page: { serviceKey: "other-service", basePath: "/hijacked" } };
        },
    });
    const result = await setup({ shopPath: "/shop" }, 0);
    assert.equal(result.status, 409);
    assert.equal((await result.json()).msg, "activationConflict");
    assert.equal(updates.length, 0);
    assert.equal(deletions.length, 0);
    assert.equal(services.find(item => item.pathPattern === "/shop/*")?.enabled, false);
});

test("concurrent identical enable returning 409 on PUT succeeds after re-reading matching active entry", async t => {
    const { setup, updates } = setupFixture(t, false, {
        onPutService(entry, list) {
            const target = list.find(item => item.key === entry.key);
            if (target) {
                target.enabled = true;
                target.configurationRevision = Number(target.configurationRevision) + 1;
            }
            return Response.json({ code: 409, msg: "SERVICE_CONFIGURATION_CONFLICT" }, { status: 409 });
        },
    });
    const result = await setup({ shopPath: "/shop" }, 0);
    assert.equal(result.status, 200);
    assert.equal(updates.length, 1);
});

test("enabled shared zone is untouched when binding fails", async t => {
    const { setup, services, updates, deletions } = setupFixture(t, true);
    services.push({
        id: 77, configurationRevision: 2, key: "existing-shared", name: "Existing Shared",
        baseUrl: "http://order-service:8104", entryType: "zone", pathPattern: "/shop/*",
        enabled: true, trustLevel: "first-party",
        gatewayTargets: { page: { serviceKey: "order-service", basePath: "/storefront" } },
    });
    const failed = await setup({ shopPath: "/shop" }, 1);
    assert.equal(failed.status, 503);
    const body = await failed.json();
    assert.equal(body.msg, "bindingFailed");
    assert.equal(body.data.pendingReservation, undefined);
    assert.equal(services.find(item => item.key === "existing-shared")?.enabled, true);
    assert.equal(updates.length, 0);
    assert.equal(deletions.length, 0);
});

test("replays an identical request after Commerce binds and enabling the reservation fails", async (t) => {
    let fail = true;
    const { setup, bindings, registrations, updates, app } = setupFixture(t, false, {
        onPutService() {
            if (!fail) return null;
            fail = false;
            return Response.json({ code: 503 }, { status: 503 });
        },
    });
    const submit = () => setup({ shopPath: "/custom-shop" }, 0);
    assert.equal((await submit()).status, 503);
    assert.equal(app.revision, 1);
    assert.equal((await submit()).status, 200);
    assert.equal(bindings.length, 1);
    assert.equal(registrations.length, 1);
    assert.equal(updates.length, 2);
});
