import assert from "node:assert/strict";
import test from "node:test";
import { commerceStorefrontSetup } from "../src/lib/commerce-storefront-setup";
import type { AdminSelf } from "../src/lib/contracts";
import type { EmbedSession } from "../src/lib/embed";

test("a failed binding can be retried without another zone or a change to sales settings", async (t) => {
    const adminOrigin = "https://admin.example.test";
    const portalOrigin = "https://shop.example.test";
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
        shopScope: null, shopPath: null, revision: 1, salesEnabled: true,
        adminIds: ["1", "7"], serviceKeys: ["consumer"], locales: ["en", "zh-CN"], defaultLocale: "en",
        currencies: [], defaultCurrency: "USD",
    };
    const services = [
        { key: "order-service", baseUrl: "http://order-service:8104", entryType: "embed", trustLevel: "first-party" },
        { key: "consumer", enabled: true },
    ];
    let registrations = 0;
    let bindings = 0;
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
                registrations++;
                services.push(JSON.parse(String(init.body)));
                return ok({});
            }
            return ok(services);
        }
        if (path === "/admin/commerce/v1/app-settings") return ok({ items: [app] });
        if (path === "/admin/commerce/v1/app-settings/demo") {
            bindings++;
            if (bindings === 1) return Response.json({}, { status: 503 });
            const { expectedRevision, ...settings } = JSON.parse(String(Buffer.from(init.body as ArrayBuffer)));
            assert.equal(expectedRevision, app.revision);
            Object.assign(app, settings, { revision: app.revision + 1 });
            return ok(app);
        }
        throw new Error("Unexpected request " + path);
    });

    const submit = (shopPath = "/shop") => commerceStorefrontSetup(new Request(adminOrigin, {
        method: "POST", headers: { Origin: adminOrigin, "Content-Type": "application/json" },
        body: JSON.stringify({
            appKey: "demo", shopPath, realmKey: "default-client", applicationKey: "client-app", expectedRevision: 1, approved: true,
        }),
    }), "admin-session", user, session);
    const interrupted = await submit();
    assert.equal(interrupted.status, 503);
    assert.equal((await interrupted.json()).msg, "bindingFailed");
    assert.equal(app.shopPath, null);
    assert.equal((await submit("/other-shop")).status, 409);
    assert.equal((await submit()).status, 200);
    assert.equal(registrations, 1);
    assert.equal(bindings, 2);
    assert.equal(app.revision, 2);
    assert.equal(app.shopPath, "/shop");
    assert.equal(app.salesEnabled, true);
    assert.deepEqual(app.currencies, []);
    assert.deepEqual(app.adminIds, ["1", "7"]);
    assert.deepEqual(app.serviceKeys, ["consumer"]);
});
