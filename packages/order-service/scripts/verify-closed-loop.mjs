import assert from "node:assert/strict";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, unlink, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright";
import { MosaicServerSdk } from "@mosaic-base/server-sdk";
import { activate, integrate } from "../../../scripts/lib/declaration-acceptance.mjs";
import { verifyBuyerStorefront } from "./verify-buyer-storefront.mjs";

const root = resolve(import.meta.dirname, "../../..");
const dir = await mkdtemp(join(tmpdir(), "mosaic-commerce-acceptance-"));
const existingProject = process.env.MOSAIC_COMMERCE_TEST_UNINITIALIZED_PROJECT;
const project = existingProject || "commerce-check-" + randomUUID().slice(0, 8);
assert.match(project, /^commerce-check-[a-f0-9]{8}$/);
const roles = ["core", "portal", "default-site", "admin"];
const env = Object.fromEntries(["PATH", "HOME", "TMPDIR", "LANG", "DOCKER_HOST", "DOCKER_CONTEXT"]
    .filter(key => process.env[key]).map(key => [key, process.env[key]]));
const run = promisify(execFile);
async function inspectService(role) {
    const { stdout } = await run("docker", ["inspect", `${project}-${role}-1`]);
    const [container] = JSON.parse(stdout);
    assert.equal(container.Config.Labels["com.docker.compose.project"], project);
    return container;
}

const priorCore = existingProject ? await inspectService("core") : undefined;
const secretKeys = ["JWT_SECRET", "CLIENT_USER_JWT_SECRET", "SERVICE_TOKEN_SECRET", "MOSAIC_INTERNAL_CALL_SECRET",
    "AUTH_SECRET_ENCRYPTION_KEY", "AUTH_IDENTIFIER_LOOKUP_KEY", "MOSAIC_PREVIEW_SECRET", "CRYPTO_SECRET"];
for (const key of secretKeys) {
    const value = priorCore?.Config.Env.find(entry => entry.startsWith(key + "="))?.slice(key.length + 1);
    const encoding = ["AUTH_SECRET_ENCRYPTION_KEY", "AUTH_IDENTIFIER_LOOKUP_KEY"].includes(key) ? "base64" : "base64url";
    env[key] = value || randomBytes(32).toString(encoding);
}
async function port() {
    const server = createServer().listen(0, "127.0.0.1");
    await once(server, "listening");
    const value = server.address().port;
    await new Promise(done => server.close(done));
    return value;
}

const [corePort, portalPort, adminPort] = await Promise.all(
    [["core", "8084/tcp"], ["portal", "8086/tcp"], ["admin", "3000/tcp"]].map(async ([role, target]) => {
        if (!existingProject) return port();
        const container = role === "core" ? priorCore : await inspectService(role);
        const bindings = container.HostConfig.PortBindings;
        const exposed = bindings[target] ?? Object.values(bindings).flat();
        assert.equal(exposed.length, 1, `Expected a single acceptance port for ${role}`);
        assert.equal(exposed[0].HostIp, "127.0.0.1");
        return Number(exposed[0].HostPort);
    }),
);
const portal = `http://127.0.0.1:${portalPort}`;
const adminOrigin = `http://127.0.0.1:${adminPort}`;
const core = `http://127.0.0.1:${corePort}`;
const path = "/api/commerce/v1/apps/demo";
const apiRoot = "/admin/commerce/v1/apps/demo";
const checkoutMode = process.env.MOSAIC_COMMERCE_TEST_CHECKOUT || "automatic";
const esmappHistory = process.env.MOSAIC_COMMERCE_TEST_ESMAPP_HISTORY === "true";
const skipCheckoutOutage = process.env.MOSAIC_COMMERCE_TEST_SKIP_CHECKOUT_OUTAGE === "true";
const federated = process.env.MOSAIC_COMMERCE_TEST_PROVIDER === "mf";
const storefront = process.env.MOSAIC_COMMERCE_TEST_STOREFRONT === "true";
const appMarkets = process.env.MOSAIC_COMMERCE_TEST_APP_MARKETS === "true";
assert(!appMarkets || federated, "Market acceptance requires the independent Mock");
const adminPreview = process.env.MOSAIC_COMMERCE_TEST_ADMIN_PREVIEW === "true";
const adminWorkspace = process.env.MOSAIC_COMMERCE_TEST_ADMIN_WORKSPACE === "true";
const unifiedCheckout = process.env.MOSAIC_COMMERCE_TEST_UNIFIED_CHECKOUT === "true";
const transactionEngine = process.env.MOSAIC_COMMERCE_TEST_TRANSACTION_ENGINE === "true";
assert(!unifiedCheckout || federated, "Unified checkout acceptance requires the independent Mock");
assert(!transactionEngine || federated, "Transaction engine acceptance requires the independent Mock");
assert(!storefront || federated, "The buyer storefront requires the independent Mock");
const refundDelay = checkoutMode === "manual" ? 1200 : 0;
const webhookSecret = randomBytes(32).toString("base64url");
Object.assign(env, {
    MOSAIC_BIND_HOST: "127.0.0.1", MOSAIC_CORE_PORT: String(corePort), MOSAIC_PORTAL_PORT: String(portalPort),
    MOSAIC_ADMIN_PORT: String(adminPort), MOSAIC_AUTH_PUBLIC_ORIGIN: portal, MOSAIC_PORTAL_PUBLIC_URL: portal,
    SITE_PUBLIC_URL: portal, MOSAIC_ADMIN_PUBLIC_URL: adminOrigin, SITE_DOMAIN: adminOrigin,
    MOSAIC_COMMERCE_ENV: "development", MOSAIC_COMMERCE_MOCK_ENABLED: "true", MOSAIC_COMMERCE_MOCK_FAIL_FIRST: "demo/retry-pack",
    MOSAIC_COMMERCE_MOCK_CHECKOUT: unifiedCheckout ? "manual" : checkoutMode, MOSAIC_COMMERCE_MOCK_REFUND_DELAY_MS: String(refundDelay),
    MOSAIC_COMMERCE_MOCK_WEBHOOK_SECRET: webhookSecret,
    ...(appMarkets ? { MOSAIC_COMMERCE_SHOP_APP_KEY: "demo" } : {}),
    ...(appMarkets ? { MOSAIC_COMMERCE_MOCK_APPS: "demo,market" } : {}),
    MOSAIC_COMMERCE_IMAGE: process.env.MOSAIC_COMMERCE_IMAGE || "mosaic/order-service:local",
    ...(federated ? { MOSAIC_COMMERCE_MOCK_IMAGE: process.env.MOSAIC_COMMERCE_MOCK_IMAGE || "mosaic/commerce-provider-mock:local",
        MOSAIC_COMMERCE_MOCK_REFUND_DELAY_MS: "1200", MOSAIC_COMMERCE_MOCK_FIXTURES: "true" } : {}),
});

const images = Object.fromEntries(roles.map(role => {
    const key = "MOSAIC_COMMERCE_TEST_IMAGE_" + role.toUpperCase().replaceAll("-", "_");
    return [role, { image: process.env[key] || `mosaic-base/${role}:local`, pull_policy: "never" }];
}));
images.admin.environment = { MOSAIC_ORDER_WORKSPACE_PREVIEW: esmappHistory || adminPreview || storefront || unifiedCheckout ? "esmapp" : "iframe" };
const overlay = join(dir, "images.json");
const subnet = process.env.MOSAIC_COMMERCE_TEST_SUBNET;
const writeOverlay = () => writeFile(overlay, JSON.stringify({ services: images,
    ...(subnet ? { networks: { cms: { ipam: { config: [{ subnet }] } } } } : {}),
}));
await writeOverlay();
const compose = (...args) => run("docker", ["compose", "--env-file", "/dev/null", "--project-name", project,
    "-f", join(root, "docker-compose.cms.yml"), "-f", join(root, "docker-compose.commerce.yml"),
    ...(federated ? ["-f", join(root, "docker-compose.commerce-mock.yml")] : []),
    "-f", overlay, ...args], { cwd: root, env, timeout: 300_000, maxBuffer: 8 * 1024 * 1024 });

const password = randomBytes(24).toString("base64url") + "!9a";
let admin;
let browser;

async function http(origin, route, options = {}) {
    const { method = "GET", token, body, headers = {}, expected, raw = false,
        retryAdminAuth = false, retrySync = false, deadline = Date.now() + 65_000 } = options;
    const response = await fetch(origin + route, { method, redirect: "manual", headers: {
        ...(token ? { Authorization: token.startsWith("Bearer ") ? token : "Bearer " + token } : {}),
        ...(body ? { "Content-Type": "application/json" } : {}), ...headers,
    }, ...(body ? { body: JSON.stringify(body) } : {}) }).catch(error => {
        throw new Error(`${method} ${route.split("?")[0]}: ${error.cause?.code || error.name}`);
    });
    if (expected) {
        assert.equal(response.status, expected, `${method} ${route}`);
        return;
    }
    const json = await response.json();
    const internalIdentityUnavailable = method === "GET" && route.startsWith("/internal/commerce/") && json.msg === "Service identity unavailable";
    const adminIdentityUnavailable = retryAdminAuth && json.msg === "Invalid or expired token";
    if (Date.now() < deadline && (response.status === 401 && (internalIdentityUnavailable || adminIdentityUnavailable) ||
        response.status === 503 && retrySync)) {
        // Auth failures are returned by the guard before mutation. Sync rechecks the original record.
        await delay(2000);
        return http(origin, route, { ...options, deadline, token: retryAdminAuth ? await retryAdminAuth() : token });
    }
    assert(response.ok && (raw || json.code === 200), `${method} ${route}: ${response.status} ${json.msg || json.message || ""}`);
    return raw ? json : json.data;
}

async function finishSimulatedPayment(route, headers, input = {}) {
    const order = await http(portal, route + "/pay", { method: "POST", headers, body: input });
    if (!order.checkout) return order;
    assert.equal(order.checkout.type, "mock");
    return http(portal, `${route}/payments/${order.checkout.paymentId}/checkout`, { method: "POST", headers, body: {} });
}

async function confirmOnScreen(page, amount, exerciseResume = false) {
    const start = page.getByRole("button", { name: "Confirm simulated payment" });
    const checkout = page.getByRole("dialog", { name: "Simulated checkout" });
    await start.click();
    if (checkoutMode !== "manual") return;
    await checkout.getByText("Test payment. No money will be collected.", { exact: true }).waitFor();
    if (exerciseResume) {
        await checkout.getByRole("button", { name: "Back to order", exact: true }).click();
        await checkout.waitFor({ state: "hidden" });
        await start.click();
    }
    await checkout.getByRole("button", { name: "Pay " + amount, exact: true }).click();
    console.log("PASS: buyer viewed the Mock checkout and explicitly confirmed the saved amount");
}

async function sendMockNotification(event, valid = true) {
    const body = JSON.stringify(event);
    const timestamp = String(Math.floor(Date.now() / 1000));
    const scope = JSON.stringify(["demo", "local-mock", "mock", timestamp]);
    const signature = valid ? createHmac("sha256", webhookSecret).update(scope).update(body).digest("hex") : "0".repeat(64);
    const response = await fetch(portal + "/api/commerce/v1/webhooks/mock/demo/local-mock", {
        method: "POST", headers: { "Content-Type": "application/json", "X-Mosaic-Mock-Signature": timestamp + "." + signature }, body,
    });
    assert.equal(response.status, valid ? 200 : 401, "Mock notification HTTP status");
}

const platform = (path, method, body) => http(core, "/api/" + path, { method, token: admin, body });
const findService = async key => (await platform("system/services")).find(item => item.key === key);
const baseline = row => ({ expectedServiceId: row.id, expectedRevision: row.configurationRevision });
// The isolated runner shares Core's normal per-minute introspection budget across API and browser phases.
const nextAuthWindow = () => delay(61_000);

async function createBuyer(context, username = "commerce_" + randomBytes(6).toString("hex"), realm = "default-client") {
    const registration = await context.request.post(portal + `/api/auth/realms/${realm}/connections/username-password/register`, {
        headers: { Origin: portal },
        data: { username, password, nickname: "Commerce Test Buyer" },
    });
    assert(registration.ok(), "Buyer registration HTTP " + registration.status());
    const result = await registration.json();
    assert.equal(result.code, 200);
    const access = (await context.cookies()).find(cookie => cookie.name === "clientAccessToken");
    assert(access?.httpOnly && access.secure, "Mosaic issued no secure buyer session");
    return access.value;
}

const tokenFor = (key, audience) => new MosaicServerSdk({
    baseUrl: core + "/api", serviceKey: key, serviceTokenSecret: env.SERVICE_TOKEN_SECRET,
}).getServiceToken(audience);

async function product(token, productCode, name, amountMinor, status = "active", fulfillmentServiceKey) {
    await http(core, apiRoot + "/products", { token, method: "POST",
        body: { productCode, name, fulfillmentKey: "sample-receipt", fulfillmentServiceKey } });
    await http(core, apiRoot + "/products/" + productCode + "/channels", { token, method: "PUT",
        body: { connectionId: "local-mock", enabled: true, source: "mosaic", amountMinor, currency: "USD" } });
    if (status === "active") {
        await http(core, apiRoot + "/products/" + productCode, { token, method: "PATCH", body: { status } });
    }
}

async function advanceMockSupplier(paymentId, scenario) {
    // Update the Mock provider's own fixture through its isolated volume. Commerce
    // only observes the resulting facts when an authorized administrator syncs.
    const { stdout } = await compose("exec", "-T", "order-service", "node", "-e", `
        const assert = require("node:assert/strict");
        const { createHash, randomUUID } = require("node:crypto");
        const { readFileSync, renameSync, writeFileSync } = require("node:fs");
        const [paymentId, scenario] = process.argv.slice(1);
        const path = "/data/mock-provider/" + createHash("sha256").update(paymentId).digest("hex") + ".json";
        const fixture = JSON.parse(readFileSync(path, "utf8"));
        const { subscription, renewals, initial } = fixture;
        const transactionId = "mock-renewal:" + paymentId;
        if (scenario === "pending") {
            assert.equal(subscription.status, "active");
            assert.equal(renewals.length, 0);
            assert.equal(subscription.nextChargeAt, initial.endsAt);
            const end = new Date(initial.endsAt);
            end.setUTCMonth(end.getUTCMonth() + 1);
            const { attempts, ...terms } = initial;
            renewals.push({ ...terms, kind: "renewal", externalTransactionId: transactionId,
                startsAt: initial.endsAt, endsAt: end.toISOString(),
                attempts: [{ externalAttemptId: transactionId + ":1", status: "pending", paidAt: null }] });
            subscription.nextChargeAt = end.toISOString();
        } else if (scenario === "failed") {
            assert.equal(renewals[0].attempts[0].status, "pending");
            renewals[0].attempts[0].status = "failed";
            subscription.status = "past_due";
        } else if (scenario === "recovered") {
            assert.equal(renewals[0].attempts[0].status, "failed");
            const paidAt = new Date(Date.parse(renewals[0].startsAt) + 86400000).toISOString();
            renewals[0].attempts.push({ externalAttemptId: transactionId + ":2", status: "succeeded", paidAt });
            subscription.status = "active";
        } else {
            assert.equal(scenario, "ended");
            assert.equal(subscription.cancelEffectiveAt, renewals[0].endsAt);
            assert.equal(subscription.nextChargeAt, null);
            subscription.status = "canceled";
        }
        subscription.revision++;
        const temp = path + "." + randomUUID();
        writeFileSync(temp, JSON.stringify(fixture), { mode: 0o600 });
        renameSync(temp, path);
        console.log(JSON.stringify({ subscription, transaction: renewals[0], count: renewals.length }));
    `, paymentId, scenario);
    return JSON.parse(stdout);
}

async function verifyFederated(embed, orderService, readerAccount, readerId, adminId) {
    let embedValidUntil = Date.now() + 100_000;
    async function adminSession() {
        if (Date.now() >= embedValidUntil) {
            const session = await platform("auth/embed/order-service/session", "POST", {});
            embed = session.token;
            embedValidUntil = Date.now() + session.expiresIn * 1000 - 20_000;
        }
        return embed;
    }
    await compose("up", "-d", "--no-build", "--wait", "--wait-timeout", "60", "commerce-provider-mock");
    const operations = (path, method, body) => platform(`system/${path}`, method, body);
    const capabilityId = "app.commerce-mock.payment";
    const scope = "commerce-provider-mock";
    await integrate(operations, "commerce-mock", "http://commerce-provider-mock:8200", ["auth:introspect", "commerce:provider-events"]);
    const release = await activate(operations, "app.commerce-mock.sdk", "1.0.0");
    const adminApi = async (resource, method, body) => http(core, apiRoot + "/" + resource, {
        token: await adminSession(), method, body, retryAdminAuth: adminSession, retrySync: resource.endsWith("/sync"),
    });
    const originalImage = (await compose("images", "-q", "order-service")).stdout.trim();
    assert.equal((await adminApi("provider-connections")).federated.length, 0);
    const { credential } = await operations("mf/identities", "POST", {
        serviceKey: "order-service", expectedServiceId: orderService.id, nodeCapabilities: [capabilityId],
    });
    const credentialPath = join(dir, "node-mf-credential");
    await writeFile(credentialPath, credential, { mode: 0o600 });
    try { await compose("cp", credentialPath, "core:/data/identities/order-service/mf-credential"); }
    finally { await unlink(credentialPath); }
    await compose("exec", "-T", "--user", "root", "core", "sh", "-c",
        "chown 1000:1000 /data/identities/order-service/mf-credential && chmod 0400 /data/identities/order-service/mf-credential");
    await compose("restart", "order-service");
    await compose("up", "-d", "--no-build", "--wait", "--wait-timeout", "60", "order-service");
    assert.equal((await compose("images", "-q", "order-service")).stdout.trim(), originalImage);
    const listed = (await adminApi("provider-connections")).federated;
    assert(listed.some(item => item.capabilityId === capabilityId && item.browser));
    const binding = { capabilityId, contractMajor: 1, serviceKey: "commerce-mock", scope };
    for (const method of ["manual", "automatic"]) {
        const connectionId = `dynamic-${method}`;
        await adminApi("provider-connections", "POST", { connectionId, accountId: `mock-${method}`, mode: "mock",
            accountLabel: `Dynamic ${method}`, providerCode: "commerce-mock", salesEnabled: false, capability: binding });
        const readiness = await adminApi(`provider-connections/${connectionId}/check`, "POST");
        assert(readiness.passed, JSON.stringify(readiness.checks));
        const enabled = await adminApi(`provider-connections/${connectionId}`, "PATCH", { salesEnabled: true });
        assert(enabled.salesCheck.passed);
        const details = await adminApi(`provider-connections/${connectionId}`);
        assert.equal(details.release.selected, details.release.loaded);
    }
    if (storefront) {
        await platform("auth/control/connections/username-password/configuration", "POST", { publicConfig: {
            version: 1, loginIdentifiers: ["username"], registrationEnabled: true, password: { minimumLength: 10, maximumLength: 128 },
            recoveryEnabled: false, requireVerifiedIdentifier: false,
        } });
        await platform("auth/control/connections/username-password/status", "POST", { enabled: true });
        await platform("auth/control/realms/default-client/connections/username-password", "POST", { enabled: true, isDefault: true });
        browser = await chromium.launch({ channel: process.env.MOSAIC_COMMERCE_BROWSER || "msedge", headless: true });
        await verifyBuyerStorefront({ compose, platform, http, core, portal, browser, createBuyer, password, root, dir,
            adminApi, findService, tokenFor, path, adminOrigin, readerAccount, readerId, adminSession });
        return;
    }
    if (appMarkets) {
        await platform("auth/control/connections/username-password/configuration", "POST", { publicConfig: {
            version: 1, loginIdentifiers: ["username"], registrationEnabled: true, password: { minimumLength: 10, maximumLength: 128 },
            recoveryEnabled: false, requireVerifiedIdentifier: false,
        } });
        await platform("auth/control/connections/username-password/status", "POST", { enabled: true });
        await platform("auth/control/realms/default-client/connections/username-password", "POST", { enabled: true, isDefault: true });
        browser = await chromium.launch({ channel: process.env.MOSAIC_COMMERCE_BROWSER || "msedge", headless: true });
        const { verifyAppMarkets } = await import("./verify-app-markets.mjs");
        await verifyAppMarkets({ core, portal, browser, createBuyer, platform, http, tokenFor, adminApi, adminSession, adminId, compose, password,
            adminOrigin, readerAccount, readerId, esmappHistory });
        return;
    }
    if (transactionEngine || unifiedCheckout) {
        await platform("auth/control/connections/username-password/configuration", "POST", { publicConfig: {
            version: 1, loginIdentifiers: ["username"], registrationEnabled: true, password: { minimumLength: 10, maximumLength: 128 },
            recoveryEnabled: false, requireVerifiedIdentifier: false,
        } });
        await platform("auth/control/connections/username-password/status", "POST", { enabled: true });
        await platform("auth/control/realms/default-client/connections/username-password", "POST", { enabled: true, isDefault: true });
        browser = await chromium.launch({ channel: process.env.MOSAIC_COMMERCE_BROWSER || "msedge", headless: true });
        const context = await browser.newContext({ locale: "en-US" });
        const cookie = await createBuyer(context);
        const serviceSdk = new MosaicServerSdk({
            baseUrl: core + "/api", serviceKey: "commerce-consumer", serviceTokenSecret: env.SERVICE_TOKEN_SECRET,
        });
        const identity = await serviceSdk.getClientSession(cookie);
        assert(identity, "Expected authenticated buyer session");
        if (unifiedCheckout) {
            const { verifyUnifiedCheckout } = await import("./verify-unified-checkout.mjs");
            await verifyUnifiedCheckout({ core, portal, browser, context, cookie, createBuyer, identity, serviceSdk,
                platform, http, adminApi, adminSession, adminId, path, adminOrigin, password });
            return;
        }
        const { verifyTransactionEngine } = await import("./verify-transaction-engine.mjs");
        const consumer = await findService("commerce-consumer");
        const changeGrants = async grants => {
            const current = await findService("commerce-consumer");
            await platform("system/services/commerce-consumer", "PUT", {
                ...baseline(current), name: current.name, baseUrl: current.baseUrl,
                enabled: current.enabled, trustLevel: current.trustLevel, entryType: current.entryType, grants,
            });
        };
        await verifyTransactionEngine({ core, portal, context, cookie, identity, serviceSdk, adminApi, dir, nextAuthWindow,
            revokeDraftGrant: () => changeGrants(consumer.grants.filter(grant => grant !== "commerce:transaction:prepare")),
            restoreDraftGrant: () => changeGrants(consumer.grants),
        });
        return;
    }
    const checkManual = () => adminApi("provider-connections/dynamic-manual/check", "POST");
    if (!skipCheckoutOutage) {
        env.COMMERCE_MOCK_PORTAL_ORIGIN = "http://portal:1";
        try {
            await compose("up", "-d", "--no-deps", "--no-build", "--wait", "--wait-timeout", "60", "commerce-provider-mock");
            // The recreated provider can be healthy before Core can verify its identity.
            const deadline = Date.now() + 30_000;
            let readiness = await checkManual();
            while (Date.now() < deadline && readiness.checks.some(check => !check.passed && check.key !== "checkout")) {
                await delay(1500);
                readiness = await checkManual();
            }
            assert.equal(readiness.passed, false);
            assert.deepEqual(readiness.checks.filter(check => !check.passed).map(check => check.key), ["checkout"]);
        } finally {
            delete env.COMMERCE_MOCK_PORTAL_ORIGIN;
            await compose("up", "-d", "--no-deps", "--no-build", "--wait", "--wait-timeout", "60", "commerce-provider-mock");
        }
        console.log("PASS: checkout readiness detects an unreachable buyer Gateway and recovers through Portal");
    } else {
        console.log("SKIP: checkout outage scenario");
    }
    assert.equal((await checkManual()).passed, true);
    console.log("PASS: existing order image loaded independently published Node MF and verified both merchants");
    await http(core, `/internal/${scope}/v1/connection`, { token: tokenFor("commerce-ungranted", "commerce-mock"), method: "POST", body: {}, expected: 403 });
    await http(core, `/internal/${scope}/v1/connection`, { token: tokenFor("order-service", "order-service"), method: "POST", body: {}, expected: 403 });
    await http(portal, `/api/${scope}/v1/connection`, { token: tokenFor("order-service", "commerce-mock"), method: "POST", body: {}, expected: 404 });

    const supplierProductId = "mock-lab-pack";
    const supplierPriceId = "mock-lab-pack-usd";
    const catalogPath = "provider-connections/dynamic-automatic/catalog";
    await compose("exec", "-T", "commerce-provider-mock", "node", "--input-type=module", "-e", `
        import { execFileSync } from "node:child_process";
        execFileSync(process.execPath, ["catalog-admin.mjs", "mock-automatic"], { input: process.argv[1] });
    `, JSON.stringify({ products: [{ externalProductId: supplierProductId, name: "Mock lab pack", status: "active" }],
        prices: [{ externalPriceId: supplierPriceId, externalProductId: supplierProductId, name: "One-time lab price", status: "active",
            amountMinor: 700, currency: "USD", billingInterval: null }] }));
    await compose("restart", "commerce-provider-mock");
    await compose("up", "-d", "--no-build", "--wait", "--wait-timeout", "60", "commerce-provider-mock");
    assert((await adminApi(catalogPath)).items.some(item => item.externalProductId === supplierProductId));
    assert((await adminApi(`${catalogPath}?productId=${supplierProductId}`)).items.some(item => item.externalPriceId === supplierPriceId));
    const supplierPrice = await adminApi(`${catalogPath}/${supplierProductId}/prices/${supplierPriceId}`);
    assert.equal(supplierPrice.price.amountMinor, 700);

    await adminApi("products", "POST", { productCode: "federated-pack", name: "Federated Token Pack", fulfillmentKey: "sample-receipt", fulfillmentServiceKey: "commerce-consumer" });
    const manual = await adminApi("products/federated-pack/channels", "PUT", { connectionId: "dynamic-manual", enabled: true,
        source: "mosaic", amountMinor: 700, currency: "USD" });
    const otherProduct = (await adminApi(catalogPath)).items.find(item => item.externalProductId !== supplierProductId);
    assert(otherProduct);
    await http(core, apiRoot + "/products/federated-pack/channels", { token: await adminSession(), method: "PUT", expected: 409,
        body: { connectionId: "dynamic-automatic", enabled: true, source: "provider",
            externalProductId: otherProduct.externalProductId, externalPriceId: supplierPriceId } });
    const automatic = await adminApi("products/federated-pack/channels", "PUT", { connectionId: "dynamic-automatic", enabled: true,
        source: "provider", externalProductId: supplierProductId, externalPriceId: supplierPriceId });
    await adminApi("products/federated-pack", "PATCH", { status: "active" });
    await platform("auth/control/connections/username-password/configuration", "POST", { publicConfig: {
        version: 1, loginIdentifiers: ["username"], registrationEnabled: true, password: { minimumLength: 10, maximumLength: 128 },
        recoveryEnabled: false, requireVerifiedIdentifier: false,
    } });
    await platform("auth/control/connections/username-password/status", "POST", { enabled: true });
    await platform("auth/control/realms/default-client/connections/username-password", "POST", { enabled: true, isDefault: true });
    browser = await chromium.launch({ channel: process.env.MOSAIC_COMMERCE_BROWSER || "msedge", headless: true });
    const buyer = await browser.newContext({ locale: "en-US" });
    const cookie = await createBuyer(buyer);
    const headers = { Cookie: `clientAccessToken=${cookie}`, Origin: portal };
    let page = await buyer.newPage();
    page.setDefaultTimeout(15_000);
    const shop = portal + path + "/shop";

    async function buy(channel, { name = "Federated Token Pack", total = "$7.00 USD", supplierPricing = false } = {}) {
        await page.goto(shop);
        const card = page.getByRole("article").filter({ hasText: name });
        await card.waitFor();
        const selector = card.getByRole("combobox", { name: "Payment channel" });
        if (await selector.count()) await selector.selectOption(channel.bindingId);
        if (supplierPricing) {
            await card.getByLabel("Billing email").fill("mosaic@example.com");
            await card.getByLabel(/Billing country/).fill("US");
        }
        await card.getByRole("button", { name: "Buy", exact: true }).click();
        await card.getByText(`Total ${total}`, { exact: true }).waitFor();
        await card.getByRole("button", { name: "Confirm order" }).click();
        await page.getByRole("button", { name: "Confirm simulated payment" }).waitFor();
        return new URL(page.url()).searchParams.get("order");
    }

    const orderNo = await buy(manual);
    for (const [field, value, message] of [
        ["expiresAt", new Date(0).toISOString(), "This checkout is no longer available."],
        ["contractMajor", 2, "This checkout version is unavailable. Reload the shop to continue."],
    ]) {
        await page.route(portal + path + `/orders/${orderNo}/pay`, async route => {
            const response = await route.fetch();
            const json = await response.json();
            await route.fulfill({ response, json: { ...json, data: { ...json.data, checkout: { ...json.data.checkout, [field]: value } } } });
        }, { times: 1 });
        await page.getByRole("button", { name: "Confirm simulated payment" }).click();
        await page.getByText(message, { exact: true }).waitFor();
        assert.equal(await page.getByRole("dialog").count(), 0);
    }
    const paymentResponse = page.waitForResponse(response => response.url() === portal + path + `/orders/${orderNo}/pay`);
    await page.getByRole("button", { name: "Confirm simulated payment" }).click();
    const first = (await (await paymentResponse).json()).data;
    assert.equal(first.checkout.type, "browser-mf");
    const session = `/api/${scope}/v1/checkout/details`;
    await http(portal, session, { method: "POST", headers: { ...headers, Origin: "https://other.example" },
        body: { ticket: first.checkout.context }, expected: 403 });
    const stranger = await browser.newContext();
    try {
        const foreign = await createBuyer(stranger);
        await http(portal, session, { method: "POST", headers: { ...headers, Cookie: `clientAccessToken=${foreign}` },
            body: { ticket: first.checkout.context }, expected: 404 });
    } finally { await stranger.close(); }
    let dialog = page.getByRole("dialog", { name: "Simulated checkout" });
    await dialog.getByRole("button", { name: "Back to order" }).click();
    await page.close();
    page = await buyer.newPage();
    await page.goto(`${shop}?order=${orderNo}`);
    dialog = page.getByRole("dialog", { name: "Simulated checkout" });
    await page.getByRole("button", { name: "Confirm simulated payment" }).click();
    await dialog.getByRole("button", { name: "Pay $7.00", exact: true }).click();
    await dialog.waitFor({ state: "hidden" });
    await page.close();

    const business = tokenFor("commerce-consumer", "order-service");
    const internal = (resource, method, body) => http(core, "/internal/commerce/v1/apps/demo/" + resource, { token: business, method, body });
    async function until(check, timeout = 25_000) {
        const deadline = Date.now() + timeout;
        do {
            const result = await check();
            if (result) return result;
            await delay(500);
        } while (Date.now() < deadline);
        throw new Error("Timed out waiting for the original Commerce order change");
    }
    const paid = await until(async () => {
        const order = await internal(`orders/${orderNo}`);
        return order.status === "paid" && order;
    });
    assert.equal(paid.payment.paymentId, first.payment.paymentId);
    assert.equal(paid.amountMinor, 700);
    assert.equal(paid.receiptEvidence?.state, "captured");
    assert.equal(paid.receiptEvidence?.amountMinor, 700);
    assert.equal(paid.receiptEvidence?.currency, "USD");
    console.log("PASS: buyer resumed the original MF checkout after reopening the shop, then the supplier event confirmed payment");
    assert.deepEqual(await adminApi(`orders/${orderNo}`), paid);
    assert.deepEqual(await http(portal, path + `/orders/${orderNo}`, { headers }), paid);
    const delivery = await internal("fulfillments");
    assert.equal(delivery.items.filter(item => item.orderNo === orderNo).length, 1);
    assert.deepEqual(await internal("fulfillments"), delivery);
    assert.deepEqual((await internal(`fulfillments?cursor=${delivery.nextCursor}`)).items, []);
    const audit = (await adminApi(`orders/${orderNo}/events`)).items;
    assert.equal(audit.filter(item => item.type === "payment_verified").length, 1);
    const captureEvent = await until(async () => (await adminApi(`orders/${orderNo}/events`)).items.find(item => item.type === "provider_event_verified"));
    const notification = { eventId: captureEvent.reason, connection: { appKey: "demo", connectionId: "dynamic-manual",
        providerCode: "commerce-mock", mode: "mock", accountId: "mock-manual" }, kind: "payment", externalRef: paid.payment.externalRef,
        paymentId: paid.payment.paymentId };
    const submit = (token, body, expected) => http(core, "/internal/commerce/v1/provider-events", { token, body, method: "POST", expected });
    const sender = tokenFor("commerce-mock", "order-service");
    await submit(tokenFor("commerce-ungranted", "order-service"), notification, 403);
    await submit(sender, { ...notification, connection: { ...notification.connection, accountId: "mock-automatic" } }, 403);
    await submit(sender, notification, 202);
    assert.equal((await adminApi(`orders/${orderNo}/events`)).items.filter(item => item.type === "payment_verified").length, 1);
    const wrongConnectionEvent = { ...notification, eventId: randomUUID(),
        connection: { ...notification.connection, connectionId: "dynamic-automatic", accountId: "mock-automatic" } };
    await submit(sender, wrongConnectionEvent, 202);
    const rejected = await until(async () => (await adminApi("provider-connections/dynamic-automatic/events")).items
        .find(item => item.eventId === wrongConnectionEvent.eventId && item.outcome === "rejected"));
    assert.equal(rejected.reason, "ownership_mismatch");
    assert.equal((await internal(`orders/${orderNo}`)).status, "paid");
    await nextAuthWindow();
    const readOnly = await platform("role", "POST", { name: "Catalog Reader" });
    await platform(`role/${readOnly.id}/perms`, "PUT", { menuCodes: ["order-service:product:read"] });
    await platform("user/role/update", "POST", { userIds: [readerId], roleId: String(readOnly.id), type: "create" });
    const readerLogin = await platform("login", "POST", { account: readerAccount, password });
    const openReaderSession = () => http(core, "/api/auth/embed/order-service/session", {
        method: "POST", token: readerLogin.accessToken, body: {},
    });
    const readerSession = await openReaderSession();
    await http(core, apiRoot + `/orders/${orderNo}/workspace`, { token: readerSession.token, expected: 403 });
    await http(core, apiRoot + "/provider-connections/dynamic-manual/events", { token: readerSession.token, expected: 403 });
    await http(core, apiRoot.replace("/demo", "/other") + `/orders/${orderNo}/workspace`,
        { token: await adminSession(), expected: 403 });
    const reader = await browser.newContext();
    assert.equal((await reader.request.post(adminOrigin + "/api/session", {
        headers: { Origin: adminOrigin }, data: { account: readerAccount, password },
    })).status(), 200);
    const adminDeepLink = no => `${adminOrigin}/embed/order-service?app=demo&order=${no}`;
    const readerPage = await reader.newPage();
    if (esmappHistory) {
        await reader.close();
        const context = await browser.newContext();
        assert.equal((await context.request.post(adminOrigin + "/api/session", {
            headers: { Origin: adminOrigin }, data: { account: "admin", password },
        })).status(), 200);
        const page = await context.newPage();
        page.on("pageerror", error => console.error("Commerce browser error", error.message));
        const listUrl = adminOrigin + "/commerce/order?app=demo";
        const waitList = async step => {
            console.log("Checking Commerce order list", step);
            await page.waitForURL(url => url.pathname === "/commerce/order" && !url.searchParams.has("order"));
            try {
                await page.getByRole("button", { name: orderNo, exact: true }).waitFor();
            } catch (error) {
                console.error("Commerce list state", await page.evaluate(() => ({
                    path: location.pathname + location.search,
                    pending: Boolean(document.querySelector("[data-esmapp-pending]")),
                    main: document.querySelector("main")?.innerText.slice(0, 300),
                })));
                throw error;
            }
            assert.equal(await page.getByRole("heading", { name: orderNo, exact: true }).count(), 0);
            await page.locator("header").getByText("Commerce", { exact: true }).waitFor();
        };
        const waitDetail = async step => {
            console.log("Checking Commerce order detail", step);
            await page.waitForURL(url => url.pathname === "/commerce/order" && url.searchParams.get("order") === orderNo);
            await page.getByRole("heading", { name: orderNo, exact: true }).waitFor();
            await page.locator("header").getByText("Commerce", { exact: true }).waitFor();
        };
        await page.goto(listUrl);
        await waitList("initial load");
        const open = () => page.getByRole("button", { name: orderNo, exact: true }).click();
        await open();
        await waitDetail("open from list");
        await page.goBack();
        await waitList("browser back");
        await page.goForward();
        await waitDetail("browser forward");
        await page.reload();
        await waitDetail("reload detail");
        await page.goBack();
        await waitList("browser back after reload");
        await open();
        await waitDetail("open again");
        await page.getByRole("button", { name: /^(返回订单|Back to orders)$/ }).click();
        await waitList("return button");
        await page.goto(listUrl + "&order=" + orderNo);
        await waitDetail("explicit app link");
        // The order drawer is modal, so the host sidebar is only interactive after it closes.
        await page.getByRole("button", { name: /^(返回订单|Back to orders)$/ }).click();
        await waitList("close explicit detail");
        await page.getByRole("link", { name: "订单管理", exact: true }).first().click();
        await waitList("host order menu");
        await page.goto(adminOrigin + "/embed/order-service/order?order=" + orderNo);
        await waitDetail("legacy order-only link");
        await page.getByRole("button", { name: /^(返回订单|Back to orders)$/ }).click();
        await waitList("close legacy detail");
        await page.getByRole("link", { name: "商品管理", exact: true }).first().click();
        await page.waitForURL(url => url.pathname === "/commerce/product");
        await page.getByRole("heading", { name: /^(商品目录|Products)$/ }).waitFor();
        assert.equal(await page.getByRole("dialog").count(), 0);
        await page.goBack();
        await waitList("back from product menu");
        await context.close();
        console.log("PASS: ESMApp browser history, reload, legacy deep link and menu navigation");
    } else {
        await readerPage.goto(adminDeepLink(orderNo));
        const readerFrame = readerPage.frameLocator("iframe");
        await readerFrame.getByText("无权查看此应用或订单").waitFor();
        assert.equal(await readerFrame.getByRole("button", { name: "订单", exact: true }).count(), 0);
        await readerPage.goto(adminOrigin + "/embed/order-service");
        await readerFrame.getByRole("row").filter({ hasText: "Federated Token Pack" }).waitFor();
        assert.equal(await readerFrame.getByRole("button", { name: "新建商品" }).count(), 0);
        await reader.close();
    }

    const adminContext = await browser.newContext();
    assert.equal((await adminContext.request.post(adminOrigin + "/api/session", {
        headers: { Origin: adminOrigin }, data: { account: "admin", password },
    })).status(), 200);
    const adminPage = await adminContext.newPage();
    const adminFrame = esmappHistory ? adminPage : adminPage.frameLocator("iframe");
    if (esmappHistory) {
        await adminPage.goto(`${adminOrigin}/commerce/order?app=demo&order=${orderNo}`);
        await adminFrame.getByText("已进入业务交接", { exact: true }).waitFor();
    } else {
        await adminPage.goto(adminOrigin);
        await adminPage.getByRole("link", { name: "Commerce", exact: true }).click();
        const search = adminFrame.getByPlaceholder("按订单号查单");
        await search.fill(orderNo);
        await search.press("Enter");
        await adminFrame.getByRole("button", { name: orderNo, exact: true }).click();
        await adminPage.waitForURL(adminDeepLink(orderNo));
        await adminPage.reload();
        await adminFrame.getByRole("heading", { name: orderNo }).waitFor();
        await adminFrame.getByText("已进入业务交接", { exact: true }).waitFor();
        const themeButton = adminPage.getByRole("button", { name: "切换主题", exact: true });
        const originalTheme = await adminFrame.locator("html").getAttribute("class");
        await themeButton.click();
        await adminFrame.locator(originalTheme?.includes("dark") ? "html:not(.dark)" : "html.dark").waitFor();
        await adminPage.getByRole("combobox", { name: "界面语言", exact: true }).click();
        await adminPage.getByRole("option", { name: "English", exact: true }).click();
        await adminFrame.getByRole("heading", { name: "Original order and quote" }).waitFor();
        await adminPage.getByRole("combobox", { name: "Interface language", exact: true }).click();
        await adminPage.getByRole("option", { name: "简体中文", exact: true }).click();
        await adminFrame.getByRole("heading", { name: "原单与报价" }).waitFor();
        const embedRefresh = adminPage.waitForResponse(response => response.url().endsWith("/api/embed/order-service/session"));
        await adminPage.locator("iframe").contentFrame().locator("html").evaluate(() => window.MosaicAdminEmbed.requestToken().then(() => null));
        assert.equal((await embedRefresh).status(), 200);
    }
    await adminFrame.getByRole("heading", { name: orderNo }).waitFor();
    await adminFrame.getByRole("button", { name: "发起模拟退款" }).click();
    await adminFrame.getByRole("alertdialog").press("Escape");
    await adminFrame.getByRole("alertdialog").waitFor({ state: "hidden" });
    assert.deepEqual((await adminApi(`orders/${orderNo}`)).refunds, []);
    await adminFrame.getByRole("button", { name: "发起模拟退款" }).click();
    await adminFrame.getByLabel(/退款金额/).fill("200");
    await adminFrame.getByLabel("退款原因").fill("Independent Mock acceptance");
    const submitted = adminPage.waitForResponse(response => new URL(response.url()).pathname.endsWith(`/orders/${orderNo}/refunds`) &&
        response.request().method() === "POST");
    await adminFrame.getByRole("button", { name: "确认模拟退款" }).click();
    const refundResponse = await submitted;
    assert.equal(refundResponse.status(), 200);
    const refundRequest = refundResponse.request().postDataJSON();
    const refund = (await refundResponse.json()).data;
    assert.equal(refund.status, "pending_approval");
    assert.equal((await adminApi(`orders/${orderNo}/refunds`, "POST", refundRequest)).refundId, refund.refundId);
    await http(core, apiRoot + `/orders/${orderNo}/refunds`, { token: embed, method: "POST", expected: 409,
        body: { ...refundRequest, requestId: randomUUID(), amountMinor: 501 } });
    const refundResult = await until(async () => {
        const result = (await internal(`orders/${orderNo}`)).refunds.find(item => item.refundId === refund.refundId);
        return result?.status === "approved" && result;
    });
    assert.equal(refundResult.amountMinor, 200);
    assert.equal(refundResult.currency, paid.currency);
    await adminFrame.getByRole("button", { name: "核对退款", exact: true }).click();
    await adminFrame.getByText("已批准", { exact: true }).waitFor();
    const changes = await internal("refund-changes");
    assert.equal(changes.items.filter(item => item.refundId === refund.refundId).length, 1);
    const refundedOrder = await internal(`orders/${orderNo}`);
    assert.equal(refundedOrder.payment.externalRef, paid.payment.externalRef);
    assert.deepEqual(refundedOrder.receiptEvidence, paid.receiptEvidence);
    assert.deepEqual(await internal("fulfillments"), delivery);
    assert.deepEqual(await http(portal, path + `/orders/${orderNo}`, { headers }), refundedOrder);
    await adminApi("provider-connections/dynamic-manual", "PATCH", { salesEnabled: false });
    await adminApi(`orders/${orderNo}/sync`, "POST", {});
    assert.equal((await internal(`orders/${orderNo}`)).payment.externalRef, paid.payment.externalRef);
    await adminApi("provider-connections/dynamic-manual", "PATCH", { salesEnabled: true });
    console.log(JSON.stringify({ project, orderNo, paymentId: paid.payment.paymentId, externalRef: paid.payment.externalRef,
        eventId: captureEvent?.reason,
        deliveryCursor: delivery.nextCursor, refundId: refund.refundId, refundCursor: changes.nextCursor,
        refundedAmountMinor: refundResult.amountMinor, refundCurrency: refundResult.currency, release }));
    if (esmappHistory) {
        console.log("PASS: independent Mock checkout, unique fulfillment handoff and original-order partial refund in ESMApp");
        return;
    }

    await adminFrame.getByRole("button", { name: "支付连接", exact: true }).click();
    await adminFrame.getByRole("row").filter({ hasText: "dynamic-manual" }).getByRole("button", { name: "查看连接" }).click();
    await adminFrame.getByText(captureEvent.reason, { exact: true }).waitFor();
    await adminFrame.getByRole("button", { name: "在 Services 管理发行" }).click();
    await adminPage.waitForURL(adminOrigin + "/services");
    await adminPage.goto(adminOrigin + "/embed/order-service");
    await nextAuthWindow();

    const testQuote = { bindingId: automatic.bindingId, billing: { email: "mosaic@example.com", countryCode: "US" } };
    const fixturePrice = (amountMinor, status) => http(core, `/internal/${scope}/v1/fixture-price`, {
        token: tokenFor("order-service", "commerce-mock"), method: "POST", raw: true,
        body: { accountId: "mock-automatic", priceId: supplierPriceId, amountMinor, status },
    });
    await fixturePrice(710, "archived");
    const archivedReview = await adminApi("products/federated-pack/channels/dynamic-automatic/check");
    assert.equal(archivedReview.available, false);
    assert.equal(archivedReview.options[0].status, "mismatch");
    await http(portal, path + "/products/federated-pack/quotes", { method: "POST", headers, body: testQuote, expected: 409 });
    assert.equal((await http(portal, path + "/products/federated-pack/quotes", { method: "POST", headers, body: { bindingId: manual.bindingId } })).amountMinor, 700);
    await fixturePrice(710, "active");
    const review = await adminApi("products/federated-pack/channels/dynamic-automatic/check");
    assert(review.available);
    assert.equal(review.remote.price.amountMinor, 710);
    await adminFrame.getByRole("button", { name: "商品目录", exact: true }).click();
    await adminFrame.getByRole("row").filter({ hasText: "Federated Token Pack" }).getByRole("button", { name: "渠道", exact: true }).click();
    await adminFrame.getByRole("combobox", { name: "支付连接" }).click();
    await adminFrame.getByRole("option", { name: /Dynamic automatic/ }).click();
    await adminFrame.getByRole("button", { name: "复核已保存渠道" }).click();
    await adminFrame.getByText("可售", { exact: true }).waitFor();

    const quote = await http(portal, path + "/products/federated-pack/quotes", { method: "POST", headers, body: testQuote });
    assert.equal(quote.amountMinor, 710);
    assert.equal((await internal(`orders/${orderNo}`)).amountMinor, 700);
    page = await buyer.newPage();
    const automaticOrder = await buy(automatic, { total: "$7.10 USD", supplierPricing: true });
    const automaticRoute = path + `/orders/${automaticOrder}/pay`;
    let lostResult;
    await page.route(portal + automaticRoute, async route => {
        const response = await route.fetch();
        lostResult = response.ok() ? (await response.json()).data : undefined;
        await route.abort();
    }, { times: 1 });
    const lostResponse = page.waitForEvent("requestfailed", { predicate: request => request.url() === portal + automaticRoute });
    await page.getByRole("button", { name: "Confirm simulated payment" }).click();
    await lostResponse;
    assert.equal(lostResult?.status, "paid");
    const payAutomatically = () => http(portal, automaticRoute, { method: "POST", headers, body: {} });
    const automaticResults = await Promise.all([payAutomatically(), payAutomatically()]);
    const automaticPaid = await internal(`orders/${automaticOrder}`);
    assert.equal(automaticPaid.status, "paid");
    assert.equal(automaticPaid.payments.length, 1);
    assert(automaticResults.every(item => !item.checkout && item.payment.paymentId === automaticPaid.payment.paymentId));
    assert.equal(automaticPaid.payment.externalRef, lostResult.payment.externalRef);
    assert.equal((await internal("fulfillments")).items.filter(item => item.orderNo === automaticOrder).length, 1);
    await page.reload();
    await page.getByText("$7.10 · Paid (simulation)", { exact: true }).waitFor();
    console.log("PASS: supplier-priced automatic Mock paid the original order");
    await nextAuthWindow();

    await adminApi("products", "POST", { productCode: "federated-month", name: "Federated Monthly Pack", purchaseType: "subscription",
        billingInterval: "month", fulfillmentKey: "sample-receipt", fulfillmentServiceKey: "commerce-consumer" });
    const month = await adminApi("products/federated-month/channels", "PUT", { connectionId: "dynamic-automatic", enabled: true,
        source: "provider", externalProductId: "mock-pack", externalPriceId: "mock-monthly-usd" });
    await adminApi("products/federated-month", "PATCH", { status: "active" });
    const monthOrder = await buy(month, { name: "Federated Monthly Pack", total: "$12.00 USD / month", supplierPricing: true });
    await page.getByRole("button", { name: "Confirm simulated payment" }).click();
    await page.getByRole("heading", { name: "Subscription", exact: true }).waitFor();
    const firstMonth = await internal(`orders/${monthOrder}`);
    assert.equal(firstMonth.status, "paid");
    const subscriptionPath = `subscriptions/${firstMonth.subscriptionId}`;
    const subscription = await internal(subscriptionPath);
    const advance = outcome => http(core, `/internal/${scope}/v1/fixture-renewal`, { token: tokenFor("order-service", "commerce-mock"), method: "POST", raw: true,
        body: { outcome, binding: { appKey: subscription.appKey, buyer: subscription.buyer, mode: subscription.mode,
            connectionId: subscription.connectionId, externalSubscriptionId: subscription.externalSubscriptionId } } });
    await advance("failed");
    const overdue = await adminApi(`${subscriptionPath}/sync`, "POST", {});
    assert.equal(overdue.status, "past_due");
    const renewal = overdue.periods.at(-1);
    await advance("recovered");
    const recovered = await adminApi(`${subscriptionPath}/sync`, "POST", {});
    assert.deepEqual(await adminApi(`${subscriptionPath}/sync`, "POST", {}), recovered);
    assert.equal(recovered.periods.at(-1).orderNo, renewal.orderNo);
    assert.equal((await internal(`orders/${renewal.orderNo}`)).status, "paid");
    await nextAuthWindow();
    const cancellationReader = await openReaderSession();
    await http(core, apiRoot + `/${subscriptionPath}/cancel`, { token: cancellationReader.token, method: "POST", body: { reason: "Denied" }, expected: 403 });
    await http(core, apiRoot.replace("/demo", "/other") + `/${subscriptionPath}/cancel`, {
        token: await adminSession(), method: "POST", body: { reason: "Denied" }, expected: 403,
    });
    await adminPage.goto(adminDeepLink(monthOrder));
    const requestCancellation = async name => {
        await adminFrame.getByRole("button", { name, exact: true }).click();
        await adminFrame.getByLabel("取消原因").fill("Commerce Admin acceptance");
        await adminFrame.getByRole("button", { name: "确认期末取消" }).click();
    };
    const pendingCancellation = adminFrame.getByText("期末取消待核对", { exact: true });
    await compose("stop", "commerce-provider-mock");
    try {
        await requestCancellation("申请期末取消");
        await pendingCancellation.waitFor();
        await adminPage.reload();
        await pendingCancellation.waitFor();
        assert.equal((await adminApi(subscriptionPath)).cancellationPending, true);
        assert.equal((await internal(subscriptionPath)).cancellationPending, undefined);
    } finally {
        await compose("up", "-d", "--no-deps", "--no-build", "--wait", "--wait-timeout", "60", "commerce-provider-mock");
    }
    await requestCancellation("重试期末取消");
    await adminFrame.getByText("期末取消已安排", { exact: true }).waitFor();
    assert.equal(await pendingCancellation.count(), 0);
    console.log("PASS: Admin shows an unconfirmed cancellation after reload and safely retries on the same subscription");
    const duplicateCancel = await adminApi(`${subscriptionPath}/cancel`, "POST", { reason: "Commerce Admin acceptance" });
    assert.equal(duplicateCancel.subscription.cancelEffectiveAt, renewal.endsAt);
    assert.equal(duplicateCancel.subscription.paidThrough, renewal.endsAt);
    await adminContext.close();
    assert.equal((await internal(subscriptionPath)).cancelEffectiveAt, renewal.endsAt);
    await advance("ended");
    const ended = await adminApi(`${subscriptionPath}/sync`, "POST", {});
    assert.equal(ended.status, "canceled");
    assert.equal(ended.nextChargeAt, null);
    assert.equal(ended.periods.length, 2);
    console.log("PASS: recovered one supplier renewal on the original billing period and confirmed period-end cancellation");
    console.log(JSON.stringify({ automaticOrder, initialPeriodId: firstMonth.period.periodId, renewalOrder: renewal.orderNo, renewalPeriodId: renewal.periodId }));

    if (process.env.MOSAIC_COMMERCE_TEST_RELEASE_SWITCH === "true") {
        async function startCheckout(order, button = "Confirm simulated payment") {
            return until(async () => {
                const response = page.waitForResponse(item => item.url() === portal + path + `/orders/${order}/pay`);
                await page.getByRole("button", { name: button, exact: true }).click();
                const result = await response;
                if (result.ok()) return (await result.json()).data;
                assert([429, 503].includes(result.status()), `Unexpected checkout response: ${result.status()}`);
                await delay(5_000);
                return false;
            }, 75_000);
        }
        const pendingOrder = await buy(manual);
        const oldAttempt = await startCheckout(pendingOrder);
        assert.equal(oldAttempt.checkout?.type, "browser-mf");
        await page.getByRole("dialog", { name: "Simulated checkout" }).getByRole("button", { name: "Pay $7.00", exact: true }).waitFor();
        await adminApi("provider-connections/dynamic-manual", "PATCH", { salesEnabled: false });
        const upgraded = await activate(operations, "app.commerce-mock.sdk", "1.0.1");
        await compose("restart", "order-service", "commerce-provider-mock");
        await compose("up", "-d", "--no-build", "--wait", "--wait-timeout", "60", "order-service", "commerce-provider-mock");
        assert.equal((await adminApi("provider-connections")).federated.find(item => item.capabilityId === capabilityId).version, "1.0.1");
        const registry = await http(portal, "/api/public/mf/registry");
        assert.equal(registry.capabilities[capabilityId].version, "1.0.1");
        await http(portal, path + "/products/federated-pack/quotes", { method: "POST", headers, expected: 503,
            body: { bindingId: manual.bindingId } });
        const paused = await http(portal, path + `/orders/${pendingOrder}/pay`, { method: "POST", headers, body: {} });
        assert(!paused.checkout);
        assert.equal(paused.payment.paymentId, oldAttempt.payment.paymentId);
        await page.getByRole("dialog", { name: "Simulated checkout" }).getByRole("button", { name: "Pay $7.00", exact: true }).click();
        await page.getByRole("dialog", { name: "Simulated checkout" }).waitFor({ state: "hidden" });
        await page.close();
        const settled = await until(async () => {
            const order = await internal(`orders/${pendingOrder}`);
            return order.status === "paid" && order;
        }, 75_000);
        assert.equal(settled.payment.paymentId, oldAttempt.payment.paymentId);
        await adminApi(`orders/${orderNo}/sync`, "POST", {});
        assert.deepEqual((await internal(`orders/${orderNo}`)).refunds, [refundResult]);
        const pausedRefund = await adminApi(`orders/${pendingOrder}/refunds`, "POST", {
            requestId: randomUUID(), amountMinor: 100, reason: "Refund while sales are paused",
        });
        assert(await until(async () => (await internal(`orders/${pendingOrder}`)).refunds.some(row =>
            row.refundId === pausedRefund.refundId && row.status === "approved"), 75_000));
        await adminApi("provider-connections/dynamic-automatic", "PATCH", { salesEnabled: false });
        assert.equal((await adminApi(`${subscriptionPath}/sync`, "POST", {})).cancelEffectiveAt, renewal.endsAt);
        await adminApi("provider-connections/dynamic-manual", "PATCH", { salesEnabled: true });
        page = await buyer.newPage();
        const newOrder = await buy(manual);
        const browserSnapshot = page.waitForResponse(response => response.url() === portal + "/api/public/mf/registry" && response.ok());
        const canceled = await startCheckout(newOrder);
        const actualBrowser = (await (await browserSnapshot).json()).data;
        assert.equal(actualBrowser.revision, registry.revision);
        assert.equal(actualBrowser.capabilities[capabilityId].version, "1.0.1");
        await page.getByRole("dialog", { name: "Simulated checkout" }).getByRole("button", { name: "Back to order" }).click();
        await until(async () => {
            const closing = page.waitForResponse(item => item.url() === portal + path + `/orders/${newOrder}/payments/${canceled.payment.paymentId}/checkout/cancel`);
            await page.getByRole("button", { name: "Cancel payment", exact: true }).click();
            const response = await closing;
            if (response.ok()) return true;
            assert([429, 503].includes(response.status()), `Unexpected cancel response: ${response.status()}`);
            await delay(5_000);
            return false;
        }, 75_000);
        await page.getByRole("button", { name: "Retry simulated payment", exact: true }).waitFor();
        await http(portal, session, { method: "POST", headers, body: { ticket: canceled.checkout.context }, expected: 409 });
        const retried = await startCheckout(newOrder, "Retry simulated payment");
        assert.notEqual(retried.payment.externalRef, canceled.payment.externalRef);
        await page.getByRole("dialog", { name: "Simulated checkout" }).getByRole("button", { name: "Pay $7.00", exact: true }).click();
        const newPaid = await until(async () => {
            const order = await internal(`orders/${newOrder}`);
            return order.status === "paid" && order;
        }, 75_000);
        assert.equal(newPaid.payments.length, 2);
        assert.equal(newPaid.payment.paymentId, retried.payment.paymentId);
        const rollback = await activate(operations, "app.commerce-mock.sdk", "1.0.0");
        await compose("restart", "order-service");
        await compose("up", "-d", "--no-build", "--wait", "--wait-timeout", "60", "order-service");
        assert.equal((await adminApi("provider-connections")).federated.find(item => item.capabilityId === capabilityId).version, "1.0.0");
        const restoredRegistry = await http(portal, "/api/public/mf/registry");
        assert.equal(restoredRegistry.capabilities[capabilityId].version, "1.0.0");
        await adminApi(`orders/${orderNo}/sync`, "POST", {});
        assert.equal((await internal(`orders/${orderNo}`)).payment.externalRef, paid.payment.externalRef);
        assert.equal((await internal(`orders/${newOrder}`)).payment.externalRef, newPaid.payment.externalRef);
        const { stdout: nodeLogs } = await compose("logs", "--no-color", "order-service");
        const revisions = [...nodeLogs.matchAll(/Loaded app\.commerce-mock\.payment (1\.0\.[01]) from registry revision (\d+)/g)]
            .map(([, version, revision]) => ({ version, revision: Number(revision) }));
        assert(revisions.some(item => item.version === upgraded.version && item.revision === upgraded.revision));
        assert(revisions.some(item => item.version === rollback.version && item.revision === rollback.revision));
        console.log(JSON.stringify({ pendingOrder, pausedRefund: pausedRefund.refundId, newOrder, revisions,
            browser: [{ version: upgraded.version, revision: registry.revision }, { version: rollback.version, revision: restoredRegistry.revision }] }));
        console.log("PASS: observed both runtime releases and rolled back without changing the original transaction");
    }
}

try {
    console.log("Starting isolated Mosaic composition", project);
    await compose("up", "-d", "--no-build", ...(existingProject ? ["--no-recreate"] : []), "--wait", "--wait-timeout", "160", ...roles);
    assert.equal((await platform("setup/status")).isInitialized, false);
    await platform("setup/initialize", "POST", { account: "admin", password, siteName: "Commerce acceptance" });
    admin = (await platform("login", "POST", { account: "admin", password })).accessToken;
    const adminId = (await platform("user/me")).id;
    assert(!await findService("order-service"));
    await http(portal, path + "/products", { expected: 404 });

    const readerAccount = "commerce-reader";
    const readerId = String((await platform("register", "POST", { account: readerAccount, password })).id);
    const marketAccount = "market-reader";
    const marketId = adminPreview || adminWorkspace
        ? String((await platform("register", "POST", { account: marketAccount, password })).id) : undefined;
    const operatorAccount = "commerce-operator";
    const operatorId = adminWorkspace
        ? String((await platform("register", "POST", { account: operatorAccount, password })).id) : undefined;
    env.MOSAIC_COMMERCE_APPS = JSON.stringify([
        { appKey: "demo", realmKey: "default-client", publicOrigin: portal,
            adminIds: [adminId, readerId, ...(operatorId ? [operatorId] : [])], serviceKeys: ["commerce-consumer"] },
        { appKey: marketId ? "market" : "other", realmKey: adminWorkspace ? "market-buyers" : "elsewhere", publicOrigin: portal,
            adminIds: marketId ? [adminId, marketId] : [], serviceKeys: [] },
    ]);
    await compose("up", "-d", "--no-build", "--wait", "--wait-timeout", "60", "order-service");
    await compose("exec", "-T", "order-service", "node", "-e", `
        const assert = require('node:assert/strict');
        assert(!Object.hasOwn(process.env, 'MOSAIC_INTERNAL_CALL_SECRET'));
        fetch('http://127.0.0.1:8104/_ready').then(response => assert.equal(response.status, 204));
    `);
    await compose("exec", "-T", "core", "node", "-e", `
        const assert = require('node:assert/strict');
        Promise.all(['/health', '/_ready'].map(path => fetch('http://order-service:8104' + path)))
            .then(responses => responses.forEach(response => assert.equal(response.status, 404)));
    `);
    await http(portal, path + "/products", { expected: 404 });
    const serviceKey = "order-service";
    const service = { name: "Commerce", baseUrl: "http://order-service:8104", enabled: true,
        entryType: "embed", scope: "commerce", healthPath: "/health", menuTitle: "Commerce",
        permCodes: ["order-service:order:read", "order-service:product:read", "order-service:provider:read", "order-service:application:write"],
        trustLevel: "first-party",
        grants: ["auth:introspect", ...(federated ? ["shell-config:read", "commerce:provider-control"] : [])],
        gatewayTargets: { publicApi: { serviceKey: "order-service", basePath: "/public" },
            admin: { serviceKey: "order-service", basePath: "/admin" }, internal: { serviceKey: "order-service" } },
    };
    await platform("system/services", "POST", { key: serviceKey, name: service.name, baseUrl: service.baseUrl,
        scope: service.scope, healthPath: service.healthPath, trustLevel: service.trustLevel, grants: service.grants,
        entryType: "none", gatewayTargets: { internal: service.gatewayTargets.internal },
    });
    const manifestDeadline = Date.now() + 80_000;
    let manifest;
    do {
        manifest = (await platform("system/services/manifests")).find(item => item.key === serviceKey);
        if (manifest?.pendingFingerprint || manifest?.error) break;
        await delay(1_000);
    } while (Date.now() < manifestDeadline);
    assert(manifest?.pendingFingerprint, `Commerce declaration was not ready for approval: ${manifest?.error || "not observed"}`);
    await http(portal, path + "/products", { expected: 404 });
    assert(!(await platform("system/services/entries")).some(item => item.key === serviceKey));
    const approved = await platform(`system/services/${serviceKey}/manifest/approve`, "POST", {
        ...baseline(await findService(serviceKey)), expectedFingerprint: manifest.pendingFingerprint,
    });
    assert.equal(approved.approved, true);
    const registration = await platform(`system/services/${serviceKey}`, "PUT", {
        ...service, ...baseline(await findService(serviceKey)),
    });
    await http(core, "/internal/commerce/health", {
        headers: { "X-Mosaic-Internal-Secret": env.MOSAIC_INTERNAL_CALL_SECRET }, expected: 200,
    });
    console.log("PASS: container readiness and signed platform probes without a shared secret in Commerce");
    await platform("system/services", "POST", { key: "commerce-consumer", name: "Commerce consumer",
        baseUrl: "http://order-service:8104", enabled: true, trustLevel: "first-party", entryType: "none", grants: ["order:verify",
            ...(transactionEngine || unifiedCheckout ? ["commerce:transaction:prepare", "commerce:transaction:price"] : []),
            ...(transactionEngine ? ["commerce:refund:request"] : []), ...(transactionEngine || process.env.MOSAIC_COMMERCE_TEST_PRODUCT_CONTENT === "true"
                ? ["commerce:product-extensions:write", "commerce:fulfillment:report"] : [])] });
    await platform("system/services", "POST", { key: "commerce-ungranted", name: "Commerce ungranted",
        baseUrl: "http://order-service:8104", enabled: true, trustLevel: "first-party", entryType: "none", grants: [] });
    const embed = (await platform("auth/embed/order-service/session", "POST", {})).token;
    if (adminWorkspace) {
        browser = await chromium.launch({ channel: process.env.MOSAIC_COMMERCE_BROWSER || "msedge", headless: true });
        const { verifyAdminWorkspace } = await import("./verify-admin-workspace.mjs");
        const switchMode = async mode => {
            if (mode) images.admin.environment = { MOSAIC_ORDER_WORKSPACE_PREVIEW: mode };
            else delete images.admin.environment;
            await writeOverlay();
            await compose("up", "-d", "--no-deps", "--no-build", "--wait", "--wait-timeout", "60", "admin");
        };
        await verifyAdminWorkspace({ adminOrigin, apiRoot, browser, compose, core, createBuyer, http, nextAuthWindow, password,
            path, platform, portal, product, project, readerAccount, readerId, operatorAccount, operatorId, switchMode });
    } else if (adminPreview) {
        browser = await chromium.launch({ channel: process.env.MOSAIC_COMMERCE_BROWSER || "msedge", headless: true });
        const { verifyAdminPreview } = await import("./verify-admin-preview.mjs");
        await verifyAdminPreview({ core, http, platform, adminOrigin, browser, embed, password, project,
            operators: [{ app: "demo", account: readerAccount, id: readerId }, { app: "market", account: marketAccount, id: marketId }] });
    } else if (federated) {
        await verifyFederated(embed, registration, readerAccount, readerId, adminId);
    } else {
    await http(core, apiRoot + "/provider-connections", { token: embed, method: "POST",
        body: { connectionId: "local-mock", providerCode: "mock", mode: "mock", accountLabel: "Local Mock", salesEnabled: true } });
    await product(embed, "sample-pack", "Sample Token Pack", 700, "inactive", "commerce-consumer");
    await product(embed, "retry-pack", "Retry Token Pack", 900);
    const readerRole = await platform("role", "POST", { name: "Commerce Reader" });
    await platform(`role/${readerRole.id}/perms`, "PUT", { menuCodes: ["order-service:product:read", "order-service:order:read"] });
    await platform("user/role/update", "POST", { userIds: [readerId], roleId: String(readerRole.id), type: "create" });
    const readerLogin = await platform("login", "POST", { account: readerAccount, password });
    const reader = await http(core, "/api/auth/embed/order-service/session", {
        method: "POST", token: readerLogin.accessToken, body: {},
    });
    assert((await http(core, apiRoot + "/products", { token: reader.token })).items.some(item => item.productCode === "sample-pack"));
    await http(core, apiRoot + "/products/sample-pack", {
        token: reader.token, method: "PATCH", body: { amountMinor: 1 }, expected: 403,
    });
    const beforePublish = await http(portal, path + "/products");
    assert(!beforePublish.items.some(item => item.productCode === "sample-pack"));
    browser = await chromium.launch({ channel: process.env.MOSAIC_COMMERCE_BROWSER || "msedge", headless: true });
    const adminContext = await browser.newContext();
    assert.equal((await adminContext.request.post(adminOrigin + "/api/session", {
        headers: { Origin: adminOrigin }, data: { account: "admin", password },
    })).status(), 200);
    const adminPage = await adminContext.newPage();
    await adminPage.goto(adminOrigin + "/embed/order-service");
    const adminFrame = adminPage.frameLocator("iframe");
    await adminFrame.getByRole("button", { name: "商品目录", exact: true }).click();
    const productRow = adminFrame.getByRole("row").filter({ hasText: "Sample Token Pack" });
    await productRow.getByRole("button", { name: "上架", exact: true }).click();
    await productRow.getByRole("button", { name: "下架", exact: true }).waitFor();
    await adminFrame.getByRole("button", { name: "新建商品" }).click();
    await adminFrame.getByLabel("商品代码").fill("monthly-pack");
    await adminFrame.getByLabel("商品名称").fill("Monthly Token Pack");
    await adminFrame.getByRole("combobox", { name: "购买类型" }).click();
    await adminFrame.getByRole("option", { name: "订阅", exact: true }).click();
    await adminFrame.getByText("计费周期 · 每月", { exact: true }).waitFor();
    await adminFrame.getByRole("button", { name: /^保\s*存$/ }).click();
    await adminFrame.getByLabel(/价格（货币最小单位/).fill("1200");
    await adminFrame.getByRole("button", { name: "保存渠道" }).click();
    await adminFrame.getByText(/版本 1 · 最近核对/).waitFor();
    await adminFrame.getByRole("button", { name: "返回商品" }).click();
    const monthlyRow = adminFrame.getByRole("row").filter({ hasText: "Monthly Token Pack" });
    await monthlyRow.getByRole("cell", { name: "固定月付" }).waitFor();
    await monthlyRow.getByRole("button", { name: "上架", exact: true }).click();
    await monthlyRow.getByRole("button", { name: "下架", exact: true }).waitFor();
    await http(core, apiRoot + "/products/monthly-pack", {
        token: embed, method: "PATCH", body: { purchaseType: "one_time" }, expected: 400,
    });
    console.log("PASS: approved Gateway entry and product publication from embedded Mosaic Admin");
    await http(core, apiRoot.replace("/demo", "/other") + "/products", { token: embed, expected: 403 });
    await http(portal, path + "/orders", { method: "POST", body: { quoteId: randomUUID(), requestId: "anon" }, expected: 401 });
    await platform("auth/control/connections/username-password/configuration", "POST", { publicConfig: {
        version: 1, loginIdentifiers: ["username"], registrationEnabled: true, password: { minimumLength: 10, maximumLength: 128 },
        recoveryEnabled: false, requireVerifiedIdentifier: false,
    } });
    await platform("auth/control/connections/username-password/status", "POST", { enabled: true });
    await platform("auth/control/realms/default-client/connections/username-password", "POST", { enabled: true, isDefault: true });

    const buyerAccount = "commerce_" + randomBytes(6).toString("hex");
    const seedContext = await browser.newContext();
    await createBuyer(seedContext, buyerAccount);
    await seedContext.close();
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "en-US" });
    const page = await context.newPage();
    await page.goto(portal + path + "/shop");
    const sample = page.locator("article").filter({ hasText: "Sample Token Pack" });
    await sample.getByRole("heading").waitFor();
    const createOrderUrl = portal + path + "/orders";
    const anonymousQuote = page.waitForResponse(response => response.url() === portal + path + "/products/sample-pack/quotes" && response.request().method() === "POST");
    await sample.getByRole("button", { name: "Buy", exact: true }).click();
    const anonymousResponse = await anonymousQuote;
    assert.equal(anonymousResponse.status(), 401);
    const loginConfig = page.waitForResponse(response => new URL(response.url()).pathname === "/api/auth/realms/default-client/public-config");
    await page.getByRole("link", { name: "Sign in", exact: true }).click();
    assert((await loginConfig).ok());
    const lookup = page.locator("form").filter({ has: page.locator('input[type="email"]') }).first();
    await lookup.locator('input[type="email"]').pressSequentially("commerce-review@example.com");
    const discovered = page.waitForResponse(response => new URL(response.url()).pathname === "/api/auth/discover");
    await lookup.locator('button[type="submit"]').click();
    assert((await discovered).ok());
    const signIn = page.locator("form").filter({ has: page.locator('input[type="password"]') }).first();
    await signIn.locator('input[type="text"], input[autocomplete="username"]').first().fill(buyerAccount);
    await signIn.locator('input[type="password"]').fill(password);
    await signIn.locator('button[type="submit"]').first().click();
    await page.waitForURL(portal + path + "/shop");
    const cookie = (await context.cookies()).find(cookie => cookie.name === "clientAccessToken");
    assert(cookie?.httpOnly && cookie.secure);
    const buyerHeaders = { Cookie: "clientAccessToken=" + cookie.value, Origin: portal };

    // Commit the first create in Commerce and drop its response at the browser boundary.
    let committedOrder;
    let originalRequestId;
    await page.route(createOrderUrl, async route => {
        const body = route.request().postDataJSON();
        originalRequestId = body.requestId;
        committedOrder = await http(portal, path + "/orders", { method: "POST", headers: buyerHeaders, body });
        await route.abort("connectionreset");
    }, { times: 1 });
    await sample.getByRole("button", { name: "Buy", exact: true }).click();
    await sample.getByText("Total $7.00 USD", { exact: true }).waitFor();
    await sample.getByRole("button", { name: "Confirm order", exact: true }).click();
    await page.getByRole("status").filter({ hasText: /failed to fetch|load failed/i }).waitFor();
    assert(committedOrder?.orderNo);
    await page.reload();
    const trackedOrder = page.waitForResponse(response => response.url() === createOrderUrl && response.request().method() === "POST");
    await sample.getByRole("button", { name: "Continue purchase", exact: true }).click();
    const orderResponse = await trackedOrder;
    assert.equal(orderResponse.request().postDataJSON().requestId, originalRequestId);
    const made = (await orderResponse.json()).data;
    assert.equal(made.orderNo, committedOrder.orderNo);
    const { items: orders } = await http(core, apiRoot + "/orders", { token: embed });
    assert.deepEqual(orders.filter(order => order.product.productCode === "sample-pack").map(order => order.orderNo), [made.orderNo]);
    assert.equal(made.amountMinor, 700);
    console.log("PASS: buyer sign-in and refresh after a lost create response reused the same purchase and order");
    await confirmOnScreen(page, "$7.00", true);
    await page.getByText("Paid (simulation)", { exact: false }).first().waitFor();
    await page.reload();
    await page.getByText("Paid (simulation)", { exact: false }).first().waitFor();
    const orderNo = made.orderNo;
    const viaBuyer = await http(portal, path + "/orders/" + orderNo, { headers: buyerHeaders });
    const viaAdmin = await http(core, apiRoot + "/orders/" + orderNo, { token: embed });
    const token = tokenFor("commerce-consumer", "order-service");
    const internal = "/internal/commerce/v1/apps/demo/orders/" + orderNo;
    const feed = "/internal/commerce/v1/apps/demo/";
    const viaService = await http(core, internal, { token });
    assert.deepEqual(viaBuyer, viaAdmin);
    assert.deepEqual(viaService, viaAdmin);
    assert.equal(viaService.payment.mode, "mock");
    const delivery = await http(core, feed + "fulfillments", { token });
    assert.deepEqual(delivery.items, [{ orderNo, periodId: null, mode: "mock" }]);
    const refundsBefore = await http(core, feed + "refund-changes", { token });
    assert.deepEqual(refundsBefore.items, []);
    console.log("PASS: Portal buyer completed a simulated purchase, confirmed by all three views");
    await http(core, internal, { token: tokenFor("commerce-ungranted", "order-service"), expected: 403 });
    await http(core, internal.replace("/demo", "/other"), { token, expected: 403 });
    await http(core, apiRoot + "/orders/" + orderNo, { token, expected: 401 });
    const otherContext = await browser.newContext();
    const otherCookie = await createBuyer(otherContext);
    await http(portal, path + "/orders/" + orderNo, { headers: { Cookie: "clientAccessToken=" + otherCookie }, expected: 404 });
    await http(portal, path.replace("/demo", "/other") + "/orders", { method: "POST",
        headers: buyerHeaders,
        body: { quoteId: made.quote.quoteId, requestId: "other-realm" }, expected: 403 });
    await http(portal, path + "/orders", { method: "POST", headers: buyerHeaders,
        body: { quoteId: made.quote.quoteId, requestId: "bad-price", amountMinor: 1 }, expected: 400 });
    await http(portal, path + "/orders/" + orderNo + "/pay", { method: "POST", headers: { ...buyerHeaders, Origin: adminOrigin },
        body: {}, expected: 403 });
    await http(portal, path + "/orders/" + orderNo + "/pay", { method: "POST", headers: buyerHeaders,
        body: { status: "succeeded" }, expected: 400 });

    const refundRoute = apiRoot + "/orders/" + orderNo + "/refunds";
    const refundInput = { requestId: randomUUID(), amountMinor: 200, reason: "Local acceptance" };
    await http(core, refundRoute, { token: reader.token, method: "POST", body: refundInput, expected: 403 });
    await http(core, refundRoute.replace("/demo/", "/other/"), { token: embed, method: "POST", body: refundInput, expected: 403 });
    await http(core, refundRoute, { token: embed, method: "POST", body: { ...refundInput, currency: "EUR" }, expected: 400 });
    await adminFrame.getByRole("button", { name: /^订\s*单$/ }).click();
    await adminFrame.getByRole("button", { name: orderNo, exact: true }).click();
    await adminFrame.getByRole("button", { name: "发起模拟退款" }).click();
    await adminFrame.getByLabel(/退款金额/).fill(String(refundInput.amountMinor));
    await adminFrame.getByLabel("退款原因").fill(refundInput.reason);
    const submitted = adminPage.waitForResponse(response => new URL(response.url()).pathname.endsWith(`/orders/${orderNo}/refunds`) &&
        response.request().method() === "POST");
    await adminFrame.getByRole("button", { name: "确认模拟退款" }).click();
    const refundResponse = await submitted;
    assert.equal(refundResponse.status(), 200);
    refundInput.requestId = refundResponse.request().postDataJSON().requestId;
    let refund = (await refundResponse.json()).data;
    if (refundDelay) {
        assert.equal(refund.status, "pending_approval");
        assert.deepEqual((await http(core, feed + "refund-changes", { token })).items, []);
        await delay(refundDelay);
        await adminFrame.getByRole("button", { name: "核对退款", exact: true }).click();
        await adminFrame.getByText("已批准", { exact: false }).waitFor();
        refund = (await http(core, apiRoot + "/orders/" + orderNo, { token: embed })).refunds[0];
    }
    assert.deepEqual(refund, { refundId: refund.refundId, orderNo, amountMinor: 200, currency: "USD",
        status: "approved", externalRefundId: refund.externalRefundId });
    await adminFrame.getByText(refund.refundId, { exact: false }).waitFor();
    const afterRefund = { ...viaService, refunds: [refund] };
    await page.reload();
    await page.getByText(refund.refundId, { exact: false }).waitFor();
    assert.deepEqual(await http(portal, path + "/orders/" + orderNo, { headers: buyerHeaders }), afterRefund);
    assert.deepEqual(await http(core, apiRoot + "/orders/" + orderNo, { token: embed }), afterRefund);
    assert.deepEqual(await http(core, internal, { token }), afterRefund);
    await http(core, refundRoute, { token: embed, method: "POST", body: { ...refundInput, amountMinor: 201 }, expected: 409 });
    await http(core, refundRoute, { token: embed, method: "POST", body: { ...refundInput, requestId: randomUUID(), amountMinor: 501 }, expected: 409 });
    console.log("PASS: Admin partial Mock refund, scoped access and consistent original order across all three views");

    const dynamicPath = path + "/orders";
    const retryProduct = (await http(portal, path + "/products")).items.find(item => item.productCode === "retry-pack");
    const retryQuote = await http(portal, path + "/products/retry-pack/quotes",
        { method: "POST", headers: buyerHeaders, body: { bindingId: retryProduct.channels[0].bindingId } });
    await http(portal, dynamicPath, { method: "POST", headers: { ...buyerHeaders, Cookie: "clientAccessToken=" + otherCookie },
        body: { quoteId: retryQuote.quoteId, requestId: "foreign-quote" }, expected: 404 });
    const duplicate = { quoteId: retryQuote.quoteId, requestId: "retry-scenario" };
    const [a, b] = await Promise.all(Array.from({ length: 2 }, () => http(portal, dynamicPath,
        { method: "POST", headers: buyerHeaders, body: duplicate })));
    assert.equal(a.orderNo, b.orderNo);
    const retryRoute = dynamicPath + "/" + a.orderNo;
    const failed = await finishSimulatedPayment(retryRoute, buyerHeaders);
    assert.equal(failed.payment.status, "failed");
    await adminFrame.getByRole("button", { name: /^订\s*单$/ }).click();
    await adminFrame.getByRole("button", { name: "返回订单", exact: true }).click();
    const search = adminFrame.getByPlaceholder("按订单号查单");
    await search.fill(a.orderNo);
    await search.press("Enter");
    await adminFrame.getByRole("button", { name: a.orderNo, exact: true }).click();
    await adminFrame.getByRole("cell", { name: "失败", exact: true }).waitFor();
    const [retried, repeated] = await Promise.all(Array.from({ length: 2 }, () =>
        finishSimulatedPayment(retryRoute, buyerHeaders, { retryOf: failed.payment.paymentId })));
    assert.equal(retried.payment.paymentId, repeated.payment.paymentId);
    assert.notEqual(retried.payment.paymentId, failed.payment.paymentId);
    assert.equal(repeated.fulfillment.receipt, "mock:" + a.orderNo);
    const audit = (await http(core, apiRoot + "/orders/" + a.orderNo + "/events", { token: embed })).items;
    assert.equal(audit.filter(e => e.type === "payment_verified").length, 1);
    assert.equal(audit.filter(e => e.type === "fulfillment_succeeded").length, 1);
    await adminFrame.getByRole("button", { name: "刷新", exact: true }).click();
    await adminFrame.getByText("已支付", { exact: true }).waitFor();
    await adminFrame.getByRole("cell", { name: "成功", exact: true }).waitFor();
    await adminFrame.getByRole("button", { name: "返回订单", exact: true }).click();
    console.log("PASS: Admin displayed payment failure separately from order status and reflected the retry");

    await compose("restart", "core", "order-service");
    await compose("up", "-d", "--no-build", "--wait", "--wait-timeout", "60", "core", "order-service");
    assert.deepEqual(await http(core, internal, { token }), afterRefund);
    const deliveries = await http(core, feed + "fulfillments?cursor=" + delivery.nextCursor, { token });
    assert.deepEqual(deliveries.items, []);
    assert.deepEqual(await http(core, refundRoute, { token: embed, method: "POST", body: refundInput }), refund);
    const refundPage = feed + "refund-changes?cursor=" + refundsBefore.nextCursor;
    const refunds = await http(core, refundPage, { token });
    assert.deepEqual(refunds.items, [{ refundId: refund.refundId, orderNo, periodId: null, mode: "mock", amountMinor: 200, currency: "USD" }]);
    assert.deepEqual(await http(core, refundPage, { token }), refunds);
    assert.deepEqual((await http(core, feed + "refund-changes?cursor=" + refunds.nextCursor, { token })).items, []);
    assert.notEqual(deliveries.nextCursor, refunds.nextCursor);
    await http(core, feed + "refund-changes?cursor=" + deliveries.nextCursor, { token, expected: 400 });
    await http(core, feed + "refund-changes", { token: tokenFor("commerce-ungranted", "order-service"), expected: 403 });
    assert.deepEqual(await http(portal, path + "/orders/" + orderNo + "/pay", {
        method: "POST", headers: buyerHeaders, body: {},
    }), afterRefund);
    console.log("PASS: business consumer resumes refund cursor after restart and replay preserves the original payment and delivery");

    if (checkoutMode === "manual") {
        const sampleBinding = (await http(portal, path + "/products")).items.find(item => item.productCode === "sample-pack").channels[0];
        const offer = await http(portal, path + "/products/sample-pack/quotes",
            { method: "POST", headers: buyerHeaders, body: { bindingId: sampleBinding.bindingId } });
        const closedPageOrder = await http(portal, dynamicPath,
            { method: "POST", headers: buyerHeaders, body: { quoteId: offer.quoteId, requestId: "notify-after-close" } });
        const route = dynamicPath + "/" + closedPageOrder.orderNo;
        const pending = await http(portal, route + "/pay", { method: "POST", headers: buyerHeaders, body: {} });
        assert.equal(pending.status, "pending");
        // The fixture advances the supplier side only. The gateway notification settles the local order.
        await compose("exec", "-T", "order-service", "node", "-e", `
            const { createHash } = require("node:crypto");
            const { readFileSync } = require("node:fs");
            const { ConfigService } = require("@nestjs/config");
            const { CommerceMockProvider } = require("./dist/src/business/commerce/mock-payment.provider");
            const paymentId = process.argv[1];
            const file = "/data/mock-provider/" + createHash("sha256").update(paymentId).digest("hex") + ".json.checkout";
            const { firstPayment } = JSON.parse(readFileSync(file, "utf8"));
            new CommerceMockProvider(new ConfigService()).completeCheckout(firstPayment).catch(() => { process.exitCode = 1; });
        `, pending.payment.paymentId);
        const event = { eventId: randomUUID(), orderNo: pending.orderNo, paymentId: pending.payment.paymentId, kind: "payment" };
        await sendMockNotification(event, false);
        assert.equal((await http(portal, route, { headers: buyerHeaders })).status, "pending");
        await Promise.all([sendMockNotification(event), sendMockNotification(event)]);
        let observed;
        for (let attempt = 0; attempt < 12; attempt++) {
            observed = await http(portal, route, { headers: buyerHeaders });
            if (observed.status === "paid") break;
            await delay(500);
        }
        assert.equal(observed.status, "paid");
        assert.equal(observed.receiptEvidence.state, "captured");
        const history = (await http(core, apiRoot + "/orders/" + pending.orderNo + "/events", { token: embed })).items;
        assert.equal(history.filter(item => item.type === "payment_verified").length, 1);
        console.log("PASS: a signed Gateway notification confirmed the original order without browser participation");
    }

    const monthly = page.locator("article").filter({ hasText: "Monthly Token Pack" });
    await monthly.getByText("$12.00 / month", { exact: true }).waitFor();
    await monthly.getByRole("button", { name: "Buy", exact: true }).click();
    await monthly.getByRole("button", { name: "Confirm order", exact: true }).click();
    await page.getByText("Awaiting payment", { exact: false }).waitFor();
    const initialNo = new URL(page.url()).searchParams.get("order");
    const subscriptionOrder = path + "/orders/" + initialNo;
    const pendingInitial = await http(portal, subscriptionOrder, { headers: buyerHeaders });
    assert.equal(pendingInitial.kind, "subscription_initial");
    assert.equal(pendingInitial.subscriptionId, null);
    await confirmOnScreen(page, "$12.00");
    await page.getByRole("heading", { name: "Subscription", exact: true }).waitFor();
    await page.getByText(/Next charge: \d{4}-/).waitFor();
    const first = await http(portal, subscriptionOrder, { headers: buyerHeaders });
    assert.equal(first.fulfillment.receipt, "mock:" + first.orderNo);
    const subscription = "/subscriptions/" + first.subscriptionId;
    const internalRoot = "/internal/commerce/v1/apps/demo";
    const adminSubscription = apiRoot + subscription;
    const syncPath = adminSubscription + "/sync";
    const buyerSub = () => http(portal, path + subscription, { headers: buyerHeaders });
    const sync = () => http(core, syncPath, { token: embed, method: "POST", body: {} });
    const initialSubscription = await buyerSub();
    assert.equal(initialSubscription.paidThrough, first.period.endsAt);
    assert.equal(initialSubscription.periods.length, 1);
    assert.deepEqual(await sync(), initialSubscription);
    await http(core, syncPath, { token: reader.token, method: "POST", body: {}, expected: 403 });
    assert.deepEqual(await http(core, adminSubscription, { token: reader.token }), initialSubscription);
    await http(core, syncPath, { token: embed, method: "POST", body: { status: "active", amountMinor: 1 }, expected: 400 });
    await http(core, adminSubscription.replace("/demo", "/other"), { token: embed, expected: 403 });
    await http(portal, path + subscription, { headers: { Cookie: "clientAccessToken=" + otherCookie }, expected: 404 });
    await http(portal, path + subscription + "/cancel", { headers: { Cookie: "clientAccessToken=" + otherCookie, Origin: portal },
        method: "POST", body: {}, expected: 404 });
    await http(portal, path + subscription + "/cancel", { headers: buyerHeaders,
        method: "POST", body: { effectiveAt: first.period.startsAt }, expected: 400 });
    await http(core, internalRoot + subscription, { token: tokenFor("commerce-ungranted", "order-service"), expected: 403 });
    await http(core, internalRoot.replace("/demo", "/other") + subscription, { token, expected: 403 });
    assert.deepEqual(await http(core, internalRoot + subscription, { token }), initialSubscription);

    await search.fill(first.orderNo);
    await search.press("Enter");
    await adminFrame.getByRole("button", { name: first.orderNo, exact: true }).click();
    const detail = adminFrame.getByRole("region", { name: "订阅详情" });
    const syncButton = detail.getByRole("button", { name: "同步供应商状态" });
    const synchronizeOnScreen = async () => {
        const synced = adminPage.waitForResponse(response => new URL(response.url()).pathname.endsWith(subscription + "/sync"));
        await syncButton.click();
        const response = await synced;
        assert.equal(response.status(), 200);
        return (await response.json()).data;
    };
    const waitingFixture = await advanceMockSupplier(first.payment.paymentId, "pending");
    assert.deepEqual(await buyerSub(), initialSubscription);
    const pendingSub = await synchronizeOnScreen();
    assert.equal(pendingSub.periods.length, 2);
    const renewalPeriod = pendingSub.periods[1];
    const renewal = "/orders/" + renewalPeriod.orderNo;
    assert.equal(renewalPeriod.externalTransactionId, waitingFixture.transaction.externalTransactionId);
    assert.equal(pendingSub.paidThrough, first.period.endsAt);
    assert.equal(renewalPeriod.paidAt, null);
    assert.equal(pendingSub.nextChargeAt, waitingFixture.subscription.nextChargeAt);
    assert.equal((await http(core, internalRoot + renewal, { token })).payment.status, "pending");
    await http(portal, path + renewal + "/pay", { method: "POST", headers: buyerHeaders, body: {}, expected: 409 });
    await detail.getByRole("cell", { name: "未付款", exact: true }).waitFor();
    await page.reload();
    await page.getByRole("link", { name: renewalPeriod.orderNo }).click();
    await page.getByText(/Awaiting payment/).waitFor();
    assert.equal(await page.getByRole("button", { name: "Confirm simulated payment" }).count(), 0);
    await advanceMockSupplier(first.payment.paymentId, "failed");
    const failedSub = await synchronizeOnScreen();
    assert.equal(failedSub.status, "past_due");
    assert.equal(failedSub.paidThrough, first.period.endsAt);
    await detail.getByRole("button", { name: renewalPeriod.orderNo, exact: true }).click();
    await detail.getByText("付款失败", { exact: true }).waitFor();

    const successFixture = await advanceMockSupplier(first.payment.paymentId, "recovered");
    const recovered = await synchronizeOnScreen();
    assert.equal(recovered.periods[1].periodId, renewalPeriod.periodId);
    assert.equal(recovered.paidThrough, renewalPeriod.endsAt);
    assert.equal(recovered.periods[1].paidAt, successFixture.transaction.attempts[1].paidAt);
    assert.notEqual(recovered.periods[1].paidAt, renewalPeriod.startsAt);
    await detail.getByText("付款成功", { exact: true }).waitFor();
    const renewalProof = await http(core, internalRoot + renewal, { token });
    assert.equal(renewalProof.kind, "subscription_renewal");
    assert.equal(renewalProof.fulfillment.attempts, 1);
    assert.equal(renewalProof.fulfillment.receipt, "mock:" + renewalPeriod.orderNo);
    assert.deepEqual(renewalProof.payments.map(payment => payment.status), ["failed", "succeeded"]);
    assert.deepEqual(await http(portal, path + renewal, { headers: buyerHeaders }), renewalProof);
    assert.deepEqual(await http(core, apiRoot + renewal, { token: embed }), renewalProof);
    assert.deepEqual(await http(core, internalRoot + "/orders/" + first.orderNo, { token }), first);
    assert.deepEqual(await buyerSub(), recovered);
    assert.deepEqual(await http(core, adminSubscription, { token: embed }), recovered);
    assert.deepEqual(await http(core, internalRoot + subscription, { token }), recovered);
    await page.reload();
    await page.getByText(/Latest paid period ends: \d{4}-/).waitFor();
    await page.getByRole("button", { name: "Cancel at period end" }).click();
    await page.getByText(/Cancellation effective: \d{4}-/).waitFor();
    const cancel = await buyerSub();
    assert.equal(cancel.cancelEffectiveAt, renewalPeriod.endsAt);
    assert.equal(cancel.paidThrough, renewalPeriod.endsAt);
    const endedFixture = await advanceMockSupplier(first.payment.paymentId, "ended");
    assert.equal(endedFixture.count, 1);
    const ended = await synchronizeOnScreen();
    assert.equal(ended.status, "canceled");
    assert.equal(ended.paidThrough, renewalPeriod.endsAt);
    assert.equal(ended.periods.length, 2);
    await page.reload();
    await page.getByText("Canceled", { exact: true }).waitFor();
    console.log("PASS: monthly product, two-step initial purchase, pending/failed/recovered renewal and period-end cancellation");

    await compose("restart", "core", "order-service");
    await compose("up", "-d", "--no-build", "--wait", "--wait-timeout", "60", "core", "order-service");
    assert.deepEqual(await http(core, internal, { token }), afterRefund);
    assert.deepEqual(await sync(), ended);
    assert.deepEqual(await http(core, internalRoot + renewal, { token }), renewalProof);
    const renewalAudit = (await http(core, apiRoot + renewal + "/events", { token: embed })).items;
    assert.equal(renewalAudit.filter(event => event.type === "payment_verified").length, 1);
    assert.equal(renewalAudit.filter(event => event.type === "fulfillment_succeeded").length, 1);
    const rows = (await platform("system/services")).filter(item => item.key === serviceKey);
    assert.deepEqual(rows.map(row => row.id), [registration.id]);
    await platform(`system/services/${serviceKey}`, "PUT", { ...service, enabled: false, ...baseline(rows[0]) });
    await http(portal, path + "/products", { expected: 404 });
    assert(!(await platform("system/services/entries")).some(item => item.key === "order-service"));

    console.log(JSON.stringify({ project, evidenceDirectory: dir, orderNo, paymentId: viaService.payment.paymentId,
        amountMinor: viaService.amountMinor, currency: viaService.currency, receipt: viaService.fulfillment.receipt,
        refund, retryOrder: a.orderNo, subscription: { id: first.subscriptionId, externalId: recovered.externalSubscriptionId,
            initial: first.period, initialAttempt: first.payment.externalAttemptId, renewal: renewalProof.period,
            renewalAttempts: renewalProof.payments.map(({ externalAttemptId, status }) => ({ externalAttemptId, status })),
            receipt: renewalProof.fulfillment.receipt, paidThrough: ended.paidThrough, cancellation: ended.cancelEffectiveAt,
            status: ended.status },
        pass: ["opt-in", "scoped health checks", "buyer sign-in", "lost order response", "three scoped views",
            "Admin payment state", "retry", "restart", "disable"] }, null, 2));
    }
} catch (error) {
    console.error(error.message.replaceAll(password, "<test password>"));
    console.error(`Isolated composition retained for inspection: ${project}. Directory: ${dir}`);
    process.exitCode = 1;
} finally {
    await browser?.close();
    if (process.exitCode !== 1) await compose("down", "--volumes", "--remove-orphans");
}
