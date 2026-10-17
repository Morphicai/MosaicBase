import { provisionReferenceSite } from '../../../scripts/lib/reference-site-fixture.mjs';
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { spawn } from "node:child_process";

const freePort = () =>
    new Promise((resolve) => {
        const server = createServer();
        server.listen(0, "127.0.0.1", () => {
            const port = server.address().port;
            server.close(() => resolve(port));
        });
    });

export async function runBetterAuthAcceptance({
    page,
    browser,
    origin,
    apiPort,
    root,
    realmKey,
    artifacts,
    password,
    check,
    chooseLanguage,
    command,
}) {
    const directory = await mkdtemp(join(tmpdir(), "mosaic-auth-supplier-"));
    const providerRoot = join(
        root,
        "packages/auth-provider-better-auth-service",
    );
    const { migrateProvider } = await import(
        pathToFileURL(join(providerRoot, "src/migrate.mjs"))
    );
    const { createBetterAuthProvider } = await import(
        pathToFileURL(join(providerRoot, "src/service.mjs"))
    );
    const { providerHttpServer } = await import(
        pathToFileURL(join(providerRoot, "src/server.mjs"))
    );
    const port = await freePort(),
        baseURL = `http://localhost:${port}`,
        apiOrigin = `http://127.0.0.1:${apiPort}`;
    const options = {
        baseURL,
        sqlitePath: join(directory, "supplier.sqlite"),
        databaseProvider: "sqlite",
        secret: randomBytes(32).toString("hex"),
        clientSecret: randomBytes(32).toString("hex"),
        managementKey: randomBytes(32).toString("hex"),
        clientId: "optimus-broker",
        redirectUri: apiOrigin + "/api/auth/callback",
    };
    const storedSecret = randomBytes(32).toString("hex");
    const secrets = [
        options.secret,
        options.clientSecret,
        options.managementKey,
        storedSecret,
        password,
    ];
    let provider, server, portal, visitor, user, siteFixture;
    const dialog = () => page.getByRole("dialog");
    const sourceName = "Acceptance Better Auth";
    const closeDialog = async () => {
        await page.locator("[role=listbox]").waitFor({ state: "hidden" });
        await page
            .locator("[role=dialog]")
            .getByRole("button", { name: /^(Close|关闭)$/ })
            .click();
        await page.locator("[role=dialog]").waitFor({ state: "hidden" });
    };
    try {
        await migrateProvider({
            databaseConfig: {
                type: "better-sqlite3",
                database: options.sqlitePath,
            },
        });
        async function startSupplier() {
            provider = await createBetterAuthProvider(options);
            server = providerHttpServer(provider, options);
            await new Promise((resolve, reject) => {
                server.once("error", reject);
                server.listen(port, "127.0.0.1", resolve);
            });
        }
        async function stopSupplier() {
            if (server?.listening)
                await new Promise((resolve) => server.close(resolve));
            await provider?.close();
        }
        await startSupplier();
        await page.getByRole("tab", { name: "Sources", exact: true }).click();
        await page
            .getByRole("button", { name: "Connect source", exact: true })
            .click();
        await dialog()
            .getByRole("combobox", { name: "Provider", exact: true })
            .click();
        await page
            .getByRole("option", { name: "Better Auth", exact: true })
            .click();
        await dialog().locator("#source-name").fill(sourceName);
        await dialog().locator("#provider-serviceUrl").fill(baseURL);
        await dialog().locator("#provider-clientId").fill(options.clientId);
        await dialog()
            .locator("#provider-clientSecret")
            .fill(options.clientSecret);
        await dialog()
            .locator("#provider-managementKey")
            .fill(options.managementKey);
        await check(
            "provider-owned English fields keep the fixed actual callback and write-only inputs",
            async () => {
                await dialog()
                    .getByLabel(/Better Auth service URL/)
                    .waitFor();
                assert.equal(
                    await dialog()
                        .locator("#provider-redirectUri")
                        .inputValue(),
                    options.redirectUri,
                );
                assert.equal(
                    await dialog()
                        .locator("#provider-redirectUri")
                        .isDisabled(),
                    true,
                );
                assert.equal(
                    await dialog()
                        .locator("#provider-clientSecret")
                        .getAttribute("type"),
                    "password",
                );
            },
        );
        await dialog()
            .getByRole("button", { name: "Save source", exact: true })
            .click();
        await dialog().waitFor({ state: "hidden" });
        const row = page.locator("tr").filter({ hasText: sourceName });
        await row.waitFor();
        const key = (await row.getAttribute("data-testid")).replace(
            "auth-source-",
            "",
        );
        const settingsPath =
            origin + "/api/auth/onboarding/integrations/" + key + "/settings";
        const snapshot = async () => {
            const response = await page.request.get(settingsPath);
            assert.equal(response.status(), 200);
            return response.json();
        };
        await row
            .getByRole("button", { name: "Configure", exact: true })
            .click();
        await check(
            "reading a saved provider source never returns its runtime or management secret",
            async () => {
                assert(
                    (await dialog()
                        .locator("#provider-clientSecret")
                        .inputValue()) === "",
                    "Runtime secret was returned",
                );
                assert(
                    (await dialog()
                        .locator("#provider-managementKey")
                        .inputValue()) === "",
                    "Management secret was returned",
                );
                await page.screenshot({
                    path: join(artifacts, "auth-source-config-en.png"),
                    fullPage: true,
                    mask: [dialog().locator("input[type=password]")],
                });
                await closeDialog();
            },
        );
        await row
            .getByRole("button", { name: "Provider settings", exact: true })
            .click();
        await dialog()
            .getByRole("combobox", {
                name: "Method or delivery channel",
                exact: true,
            })
            .click();
        await page.getByRole("option", { name: "Google", exact: true }).click();
        await dialog()
            .locator("#provider-clientId")
            .fill("disabled-google-fixture");
        await dialog().locator("#provider-clientSecret").fill(storedSecret);
        await dialog()
            .getByRole("button", { name: "Save settings", exact: true })
            .click();
        await dialog().waitFor({ state: "hidden" });
        await check(
            "real supplier settings encrypt a disabled provider secret and return only a presence flag",
            async () => {
                const result = await snapshot();
                const google = result.values.methods.find(
                    (method) => method.methodKey === "google",
                );
                assert.equal(google.enabled, false);
                assert.equal(google.clientSecretConfigured, true);
                assert(
                    !JSON.stringify(result).includes(storedSecret),
                    "Supplier secret leaked in settings",
                );
                assert(
                    !provider.database
                        .prepare("SELECT ciphertext FROM op_ba_auth_settings")
                        .get()
                        .ciphertext.includes(storedSecret),
                    "Supplier settings contain plaintext",
                );
            },
        );
        await row
            .getByRole("button", { name: "Provider settings", exact: true })
            .click();
        await dialog()
            .getByRole("combobox", {
                name: "Method or delivery channel",
                exact: true,
            })
            .click();
        await page.getByRole("option", { name: "Google", exact: true }).click();
        await page.locator("[role=listbox]").waitFor({ state: "hidden" });
        await page
            .context()
            .grantPermissions(["clipboard-read", "clipboard-write"], {
                origin,
            });
        await check(
            "provider callback is readable and copies its exact supplier URL without exposing stored credentials",
            async () => {
                const expected = new URL(
                    "/api/auth/callback/google",
                    baseURL,
                ).toString();
                assert.equal(
                    await dialog()
                        .locator("#provider-oauth-callback")
                        .inputValue(),
                    expected,
                );
                assert(
                    (await dialog()
                        .locator("#provider-clientSecret")
                        .inputValue()) === "",
                    "Stored supplier secret was returned",
                );
                await dialog()
                    .getByRole("button", { name: "Copy callback", exact: true })
                    .click();
                assert.equal(
                    await page.evaluate(() => navigator.clipboard.readText()),
                    expected,
                );
                await dialog()
                    .getByRole("status")
                    .getByText("Callback copied", { exact: true })
                    .waitFor();
            },
        );
        await check(
            "supplier method and field labels localize without changing their stable keys",
            async () => {
                await dialog()
                    .getByRole("combobox", {
                        name: "Method or delivery channel",
                        exact: true,
                    })
                    .click();
                await page
                    .getByRole("option", {
                        name: "Username and password",
                        exact: true,
                    })
                    .click();
                await dialog()
                    .getByLabel("Allow registration", { exact: true })
                    .waitFor();
                await dialog()
                    .getByLabel("Enable method or delivery channel", {
                        exact: true,
                    })
                    .check();
            },
        );
        await dialog()
            .getByRole("button", { name: "Save settings", exact: true })
            .click();
        await dialog().waitFor({ state: "hidden" });
        await row
            .getByRole("button", { name: "Provider settings", exact: true })
            .click();
        await dialog()
            .getByRole("combobox", {
                name: "Method or delivery channel",
                exact: true,
            })
            .click();
        await page
            .getByRole("option", { name: "Email and password", exact: true })
            .click();
        const stale = (await snapshot()).revision;
        await provider.updateSettings({
            operationKey: "email",
            expectedRevision: stale,
            input: { enabled: true, registrationEnabled: false },
        });
        await dialog()
            .getByRole("button", { name: "Save settings", exact: true })
            .click();
        await check(
            "stale provider revision cannot overwrite a newer real supplier configuration",
            async () => {
                await dialog()
                    .getByRole("alert")
                    .getByText(
                        "Settings changed. Reload the current settings before saving again.",
                        { exact: true },
                    )
                    .waitFor();
                assert.equal(
                    (await snapshot()).values.methods.find(
                        (method) => method.methodKey === "email",
                    ).registrationEnabled,
                    false,
                );
            },
        );
        await dialog()
            .getByRole("button", {
                name: "Reload current settings",
                exact: true,
            })
            .click();
        await page.waitForFunction(() => {
            const input = document.querySelector(
                "#provider-registrationEnabled",
            );
            return (
                input?.getAttribute("aria-checked") === "false" &&
                !input.disabled
            );
        });
        await dialog()
            .getByLabel("Allow registration", { exact: true })
            .check();
        await dialog()
            .getByRole("button", { name: "Save settings", exact: true })
            .click();
        await dialog().waitFor({ state: "hidden" });
        const beforeRestart = await snapshot();
        await stopSupplier();
        await startSupplier();
        await check(
            "supplier restart preserves encrypted settings, their revision and available username method",
            async () => {
                const after = await snapshot();
                assert.equal(after.revision, beforeRestart.revision);
                assert.equal(
                    after.values.methods.find(
                        (method) => method.methodKey === "google",
                    ).clientSecretConfigured,
                    true,
                );
                assert.equal(
                    after.values.methods.find(
                        (method) => method.methodKey === "username",
                    ).enabled,
                    true,
                );
                assert(
                    provider
                        .publicMethods()
                        .methods.some(
                            (method) => method.methodKey === "username",
                        ),
                );
            },
        );
        await row
            .getByRole("button", { name: "Provider settings", exact: true })
            .click();
        await dialog()
            .getByRole("combobox", {
                name: "Method or delivery channel",
                exact: true,
            })
            .click();
        await page
            .getByRole("option", { name: "Username and password", exact: true })
            .click();
        await page.locator("[role=listbox]").waitFor({ state: "hidden" });
        await page.screenshot({
            path: join(artifacts, "auth-settings-en.png"),
            fullPage: true,
        });
        await closeDialog();
        await chooseLanguage(page, "zh-CN");
        await row
            .getByRole("button", { name: "供应商设置", exact: true })
            .click();
        await dialog()
            .getByRole("combobox", { name: "登录方式或投递通道", exact: true })
            .click();
        await page
            .getByRole("option", { name: "用户名密码", exact: true })
            .click();
        await check(
            "provider metadata switches to Chinese while preserving the enabled method and business name",
            async () => {
                assert.equal(
                    await dialog()
                        .getByLabel("允许注册", { exact: true })
                        .isChecked(),
                    true,
                );
                assert.equal(
                    await dialog()
                        .getByLabel("启用方式或投递通道", { exact: true })
                        .isChecked(),
                    true,
                );
                await page.screenshot({
                    path: join(artifacts, "auth-settings-zh.png"),
                    fullPage: true,
                });
            },
        );
        await page.setViewportSize({ width: 360, height: 780 });
        await check("provider settings fit a narrow viewport", async () => {
            assert(
                await dialog().evaluate(
                    (element) =>
                        element.getBoundingClientRect().right <= innerWidth &&
                        element.scrollWidth <= element.clientWidth,
                ),
            );
            await page.screenshot({
                path: join(artifacts, "auth-settings-mobile.png"),
                fullPage: true,
            });
        });
        await closeDialog();
        await page.setViewportSize({ width: 1440, height: 1000 });
        await page
            .getByRole("button", { name: "切换主题", exact: true })
            .click();
        await page.waitForFunction(() =>
            document.documentElement.classList.contains("dark"),
        );
        await row
            .getByRole("button", { name: "供应商设置", exact: true })
            .click();
        await page.waitForFunction(() => {
            const dialog = document.querySelector("[role=dialog]"),
                control = dialog?.querySelector("[data-slot=select-trigger]");
            return (
                dialog &&
                control &&
                getComputedStyle(dialog).color ===
                    getComputedStyle(control).color
            );
        });
        await page.screenshot({
            path: join(artifacts, "auth-settings-dark.png"),
            fullPage: true,
        });
        await closeDialog();
        await page
            .getByRole("button", { name: "切换主题", exact: true })
            .click();
        await chooseLanguage(page, "en-US");
        await row.getByRole("button", { name: "Check", exact: true }).click();
        await page.getByRole("status").waitFor();
        await row.getByRole("button", { name: "Methods", exact: true }).click();
        const method = page
            .locator("div.rounded-md")
            .filter({ has: page.getByText("用户名密码", { exact: true }) });
        await method
            .getByRole("button", { name: "Import method", exact: true })
            .click();
        const summary = await (
            await page.request.get(origin + "/api/auth/control/summary")
        ).json();
        const integrations = await (
            await page.request.get(origin + "/api/auth/onboarding/integrations")
        ).json();
        const integration = integrations.find(
            (item) => item.integrationKey === key,
        );
        const imported = summary.connections.find(
            (connection) =>
                connection.integrationId ===
                    String(integration.integrationId) &&
                connection.publicConfig?.authMethod === "username",
        );
        assert(imported, "Username method was not imported");
        const demoRealm = summary.realms.find(
            (realm) => realm.realmKey === "default-client",
        );
        assert(demoRealm, "Portal project is missing");
        const portalRealmKey = demoRealm.realmKey;
        const portalPort = await freePort(),
            portalOrigin = `http://127.0.0.1:${portalPort}`;
        const requireAdmin = createRequire(
            join(root, "packages/mosaic-admin/package.json"),
        );
        const cookie = (await page.context().cookies()).find(item => item.name === 'mosaic_admin_session');
        const raw = decodeURIComponent(cookie.value), token = raw.startsWith('Bearer ') ? raw : 'Bearer ' + raw;
        siteFixture = await provisionReferenceSite({ apiUrl: apiOrigin + '/api', token, origin: portalOrigin, serviceKey: 'supplier-reference-site',
            getIdentity: serviceKey => command({ action: 'service-identity', serviceKey }) });
        portal = spawn(process.execPath, [join(root, 'packages/optimus-next/dist/main.js'), '--dev'], {
            cwd: root, env: { ...process.env, ...siteFixture.environment, PORT: String(portalPort), MOSAIC_LISTEN_HOST: '127.0.0.1', MOSAIC_AUTH_REALM: portalRealmKey,
                MOSAIC_SITE_OUTPUT_DIR: '.next/auth-supplier-' + randomUUID() }, stdio: ['ignore', 'ignore', 'ignore'],
        });
        for (let i = 0; i < 100; i++) {
            try {
                if (
                    (
                        await fetch(portalOrigin + "/auth", {
                            signal: AbortSignal.timeout(2000),
                        })
                    ).ok
                )
                    break;
            } catch {}
            await new Promise((resolve) => setTimeout(resolve, 300));
        }
        await page
            .getByRole("tab", { name: "Project login", exact: true })
            .click();
        await page
            .getByRole("combobox", { name: "Current project", exact: true })
            .click();
        await page
            .getByRole("option", { name: demoRealm.name, exact: true })
            .click();
        await page.getByRole("listbox").waitFor({ state: "hidden" });
        await page
            .getByRole("button", { name: "Set return URL", exact: true })
            .click();
        await dialog()
            .locator("#project-redirect")
            .fill(portalOrigin + "/auth/callback");
        await dialog()
            .getByRole("button", { name: "Save project", exact: true })
            .click();
        await dialog().waitFor({ state: "hidden" });
        const methodRow = page.locator("tr").filter({
            hasText: imported.displayName || imported.connectionKey,
        });
        await methodRow
            .getByRole("button", { name: "Publish settings", exact: true })
            .click();
        await dialog().locator("#publish-name").fill("Provider username");
        await dialog()
            .getByRole("button", { name: "Publish", exact: true })
            .click();
        await dialog().waitFor({ state: "hidden" });
        await check(
            "provider directory import and project publication expose the exact executable method",
            async () => {
                const response = await fetch(
                    apiOrigin +
                        "/api/auth/realms/" +
                        portalRealmKey +
                        "/public-config",
                );
                const config = (await response.json()).data;
                assert(
                    config.methods.some(
                        (method) =>
                            method.connectionKey === imported.connectionKey &&
                            method.name === "Provider username",
                    ),
                );
            },
        );
        const signup = await fetch(baseURL + "/api/auth/sign-up/email", {
            method: "POST",
            headers: { origin: baseURL, "content-type": "application/json" },
            body: JSON.stringify({
                email: "provider-visitor@mosaic.test",
                username: "provider_visitor",
                name: "Provider visitor",
                password,
            }),
        });
        assert(
            signup.status === 200,
            "Could not create the isolated supplier user",
        );
        visitor = await browser.newContext();
        user = await visitor.newPage();
        const deferredRequests = [];
        user.on("request", (request) => {
            if (
                /\/api\/(?:biz\/(?:partner|points)|partner|points)(?:\/|\?)/.test(
                    request.url(),
                )
            )
                deferredRequests.push(request.url());
        });
        const loginReferenceUser = async () => {
            await user.goto(portalOrigin + "/auth?redirect=/profile");
            await user
                .getByRole("button", {
                    name: "Continue with Provider username",
                    exact: true,
                })
                .click();
            await user.waitForURL(
                (url) => url.origin === baseURL && url.pathname === "/login",
            );
            await user
                .getByLabel("用户名", { exact: true })
                .fill("provider_visitor");
            await user.getByLabel("密码", { exact: true }).fill(password);
            await user
                .getByRole("button", { name: "登录", exact: true })
                .click();
            await user.waitForURL(portalOrigin + "/profile", {
                timeout: 30000,
            });
        };
        await loginReferenceUser();
        const { createAuthClient } = createRequire(
            join(root, "packages/auth-sdk/package.json"),
        )("./dist/index.js");
        const client = createAuthClient({
            realmKey: portalRealmKey,
            transport: {
                async request(input) {
                    const response = await visitor.request.fetch(
                        portalOrigin + "/api" + input.path,
                        { method: input.method, data: input.body },
                    );
                    const body = await response.json();
                    return response.ok() && body.code === 200
                        ? { data: body.data, error: null }
                        : {
                              data: null,
                              error: {
                                  code: String(body.code || response.status()),
                                  message: "Auth rejected",
                                  status: response.status(),
                                  retryable: false,
                              },
                          };
                },
            },
        });
        await check(
            "actual Portal/AuthSDK completes the hosted username OIDC flow and verifies its session",
            async () => {
                const result = await client.getUser();
                assert.equal(result.error, null);
                assert(result.data.user?.userId);
                const response = await visitor.request.get(
                    portalOrigin + "/api/client-user/profile",
                );
                assert.equal(response.status(), 200);
                const profile = (await response.json()).data;
                assert.equal(profile.userId, result.data.user.userId);
                const display =
                    profile.nickname ||
                    profile.username ||
                    profile.email?.split("@")[0] ||
                    profile.phone ||
                    "User";
                await user
                    .getByText(display, { exact: true })
                    .first()
                    .waitFor();
                assert(
                    (await visitor.cookies(baseURL)).every(
                        (cookie) =>
                            cookie.name !== "clientAccessToken" &&
                            cookie.name !== "mosaic_admin_session",
                    ),
                    "Platform cookie reached supplier origin",
                );
                const refreshed = await client.refreshSession();
                assert.equal(refreshed.error, null);
                await user.screenshot({
                    path: join(artifacts, "auth-provider-profile.png"),
                    fullPage: true,
                });
            },
        );
        await check(
            "reference profile reload uses AuthSDK without deferred business requests or dead links",
            async () => {
                await user
                    .getByRole("button", {
                        name: "Reload profile",
                        exact: true,
                    })
                    .click();
                await user.waitForFunction(() =>
                    [...document.querySelectorAll("button")].some(
                        (button) =>
                            button.textContent === "Reload profile" &&
                            !button.disabled,
                    ),
                );
                assert.equal(
                    await user
                        .locator(
                            'a[href="/business-demo"],a[href="/api-examples"]',
                        )
                        .count(),
                    0,
                );
                assert.equal(deferredRequests.length, 0);
                await user
                    .getByRole("link", {
                        name: "Read the documentation",
                        exact: true,
                    })
                    .waitFor();
            },
        );
        await check(
            "reference profile shows read failure without losing verified fields and recovers",
            async () => {
                const before = await user
                    .getByRole("heading", { level: 2 })
                    .textContent();
                await user.route(
                    "**/api/auth/session",
                    (route) =>
                        route.fulfill({
                            status: 503,
                            contentType: "application/json",
                            body: '{"code":503}',
                        }),
                    { times: 1 },
                );
                await user
                    .getByRole("button", {
                        name: "Reload profile",
                        exact: true,
                    })
                    .click();
                await user
                    .getByRole("alert")
                    .getByText(
                        "The identity service is unavailable. Try again.",
                        { exact: true },
                    )
                    .waitFor();
                assert.equal(
                    await user.getByRole("heading", { level: 2 }).textContent(),
                    before,
                );
                await user
                    .getByRole("button", {
                        name: "Reload profile",
                        exact: true,
                    })
                    .click();
                await user
                    .getByRole("alert")
                    .getByText(
                        "The identity service is unavailable. Try again.",
                        { exact: true },
                    )
                    .waitFor({ state: "hidden" });
            },
        );
        await check(
            "reference profile signs out through AuthSDK and protected SSR requires login again",
            async () => {
                await user
                    .getByRole("button", { name: "Sign out", exact: true })
                    .click();
                await user.waitForURL((url) => url.pathname === "/auth");
                assert.equal((await client.getUser()).data.user, null);
                await user.goto(portalOrigin + "/profile");
                await user.waitForURL((url) => url.pathname === "/auth");
            },
        );
        await loginReferenceUser();
        let externalNavigation = false;
        await user.route("**://outside.test/**", (route) => {
            externalNavigation = true;
            return route.abort();
        });
        await user.evaluate(() =>
            sessionStorage.setItem("optimus:auth:return-to", "/\\outside.test"),
        );
        await user.goto(portalOrigin + "/auth/callback");
        await check(
            "a poisoned browser return intent cannot turn sign-in into an external redirect",
            async () => {
                await user.waitForURL(
                    (url) =>
                        url.origin === portalOrigin &&
                        url.pathname === "/en-US",
                );
                assert.equal(externalNavigation, false);
            },
        );
        await page.getByRole("tab", { name: "Sources", exact: true }).click();
        await row.getByRole("button", { name: "Pause", exact: true }).click();
        await dialog()
            .getByRole("combobox", { name: "Session action", exact: true })
            .click();
        await page
            .getByRole("option", {
                name: "Revoke existing sessions",
                exact: true,
            })
            .click();
        await dialog()
            .getByRole("button", { name: "Confirm", exact: true })
            .click();
        await dialog().waitFor({ state: "hidden" });
        await check(
            "pausing the supplier with revocation denies its real platform session and future sign-in",
            async () => {
                const session = await client.getUser();
                assert(session.error || !session.data.user);
                await client.getConfig();
                assert(
                    (
                        await client.beginRedirect({
                            connectionKey: imported.connectionKey,
                        })
                    ).error,
                );
            },
        );
        await row.getByRole("button", { name: "Delete", exact: true }).click();
        await dialog()
            .getByRole("button", { name: "Confirm", exact: true })
            .click();
        await check(
            "deleting a used supplier is refused without losing its source or account relationships",
            async () => {
                await dialog()
                    .getByRole("alert")
                    .getByText(
                        "此来源已关联用户身份或用户会话，不能删除。请暂停来源以保留账号关系。",
                        { exact: true },
                    )
                    .waitFor();
                assert.equal(await row.count(), 1);
                await dialog()
                    .getByRole("button", { name: "Cancel", exact: true })
                    .click();
            },
        );
        await page
            .getByRole("button", { name: "Connect source", exact: true })
            .click();
        await dialog()
            .getByRole("combobox", { name: "Provider", exact: true })
            .click();
        await page
            .getByRole("option", { name: "Better Auth", exact: true })
            .click();
        await dialog().locator("#source-name").fill("Unused supplier source");
        await dialog().locator("#provider-serviceUrl").fill(baseURL);
        await dialog().locator("#provider-clientId").fill(options.clientId);
        await dialog()
            .locator("#provider-clientSecret")
            .fill(options.clientSecret);
        await dialog()
            .getByRole("button", { name: "Save source", exact: true })
            .click();
        await dialog().waitFor({ state: "hidden" });
        const unused = page
            .locator("tr")
            .filter({ hasText: "Unused supplier source" });
        await unused.waitFor();
        const unusedKey = (await unused.getAttribute("data-testid")).replace(
            "auth-source-",
            "",
        );
        await unused
            .getByRole("button", { name: "Delete", exact: true })
            .click();
        await check(
            "unused-source deletion has no irrelevant session choice and removes only the chosen local source",
            async () => {
                assert.equal(
                    await dialog()
                        .getByRole("combobox", {
                            name: "Session action",
                            exact: true,
                        })
                        .count(),
                    0,
                );
                await dialog()
                    .getByRole("button", { name: "Confirm", exact: true })
                    .click();
                await unused.waitFor({ state: "hidden" });
                const integrations = await (
                    await page.request.get(
                        origin + "/api/auth/onboarding/integrations",
                    )
                ).json();
                assert(
                    !integrations.some(
                        (item) => item.integrationKey === unusedKey,
                    ),
                );
                assert(
                    integrations.some((item) => item.integrationKey === key),
                );
                assert.equal((await fetch(baseURL + "/health")).status, 200);
            },
        );
    } catch (error) {
        if (user)
            try {
                await user.screenshot({
                    path: join(artifacts, "auth-provider-failure.png"),
                    fullPage: true,
                    mask: [user.locator("input[type=password]")],
                });
            } catch {}
        let message = String(error?.message || error);
        for (const secret of secrets)
            message = message.split(secret).join("[REDACTED]");
        message = message.replace(
            /([?&](?:code|state|nonce|ticket|token)=)[^&\s"<>]+/gi,
            "$1[REDACTED]",
        );
        throw new Error(message);
    } finally {
        await siteFixture?.close();
        await visitor?.close();
        portal?.kill("SIGTERM");
        if (server?.listening)
            await new Promise((resolve) => server.close(resolve));
        await provider?.close();
        await rm(directory, { recursive: true, force: true });
    }
}
