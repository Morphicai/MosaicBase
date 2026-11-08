import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { serveNodeMf } from "../../../examples/shell-consumer/scripts/serve-node-mf.mjs";
import { provisionNotes } from "../../../scripts/lib/notes-fixture.mjs";

export async function runIndependentAppAcceptance({
    page,
    browser,
    origin,
    portalOrigin,
    apiPort,
    root,
    artifacts,
    password,
    check,
    chooseLanguage,
    command,
}) {
    const applicationRoot = process.env.MOSAIC_ACCEPTANCE_APP_PATH
        ? resolve(root, process.env.MOSAIC_ACCEPTANCE_APP_PATH)
        : join(root, "examples/mosaic-notes");
    const descriptor = process.env.MOSAIC_ACCEPTANCE_APP_PATH
        ? JSON.parse(
              readFileSync(join(applicationRoot, "mosaic-app.json"), "utf8"),
          )
        : { key: "audit-notes", scope: "notes", envPrefix: "MOSAIC_NOTES" };
    const { key, scope, envPrefix } = descriptor;
    assert.match(key, /^audit-[a-z0-9-]{1,38}$/);
    assert.match(scope, /^[a-z][a-z0-9-]{0,43}$/);
    assert.match(envPrefix, /^MOSAIC_[A-Z0-9_]+$/);
    const adminKey = key + "-admin",
        adminScope = scope + "-admin";
    const storage = mkdtempSync(join(tmpdir(), "mosaic-owned-app-"));
    const { secret } = await command({
        action: "service-identity",
        serviceKey: key,
    });
    let child, port, viewer, nodeMf;
    async function start() {
        child = fork(join(applicationRoot, "server.mjs"), [], {
            cwd: applicationRoot,
            env: {
                PATH: process.env.PATH,
                NODE_ENV: "production",
                PORT: String(port || 0),
                [envPrefix + "_API_URL"]: `http://127.0.0.1:${apiPort}/api`,
                [envPrefix + "_SERVICE_KEY"]: key,
                [envPrefix + "_SCOPE"]: scope,
                [envPrefix + "_IDENTITY_SECRET"]: secret,
                [envPrefix + "_DATABASE_PATH"]: join(
                    storage,
                    "application.sqlite",
                ),
            },
            stdio: ["ignore", "ignore", "ignore", "ipc"],
        });
        port = await new Promise((resolve, reject) => {
            const timer = setTimeout(
                () => reject(Error("Independent app did not start")),
                15000,
            );
            child.once("message", (message) => {
                clearTimeout(timer);
                resolve(message.port);
            });
            child.once("exit", (code) => {
                clearTimeout(timer);
                reject(Error("Independent app exited: " + code));
            });
        });
    }
    async function stop() {
        if (!child || child.exitCode !== null) return;
        await new Promise((resolve) => {
            const timer = setTimeout(() => child.kill("SIGKILL"), 5000);
            child.once("exit", () => {
                clearTimeout(timer);
                resolve();
            });
            child.kill("SIGTERM");
        });
    }
    const mutate = async (path, method, data) => {
        const result = await page.request.fetch(origin + "/api/" + path, {
            method,
            headers: { Origin: origin },
            ...(data ? { data } : {}),
        });
        assert.equal(result.status(), 200, await result.text());
        return result.json();
    };
    try {
        await start();
        const baseUrl = `http://127.0.0.1:${port}`;
        let primary = {
            key,
            name: "Independent Notes",
            baseUrl,
            scope,
            entryType: "zone",
            pathPattern: "/" + scope + "/*",
            enabled: true,
            healthPath: "/health",
            trustLevel: "third-party",
            grants: ["auth:introspect", "shell-config:read"],
            gatewayTargets: {
                page: { serviceKey: key, basePath: "" },
                publicApi: { serviceKey: key, basePath: "/public" },
                internal: { serviceKey: key, basePath: "" },
            },
        };
        let admin = {
            key: adminKey,
            name: "Notes administration",
            baseUrl: baseUrl + "/manage",
            scope: adminScope,
            entryType: "embed",
            embedUrl: baseUrl + "/manage/",
            menuTitle: "Notes",
            permCode: key + ":notes:read",
            enabled: true,
            healthPath: "/health",
            trustLevel: "third-party",
            grants: [],
            gatewayTargets: { admin: { serviceKey: key, basePath: "/manage" } },
        };
        if (process.env.MOSAIC_ACCEPTANCE_APP_PATH) {
            const registration = JSON.parse(
                readFileSync(
                    join(applicationRoot, "registration.json"),
                    "utf8",
                ).replaceAll("REPLACE_PORT", String(port)),
            );
            primary = registration.primary;
            admin = registration.admin;
        }
        await mutate("services", "POST", primary);
        await mutate("services", "POST", admin);
        nodeMf = await serveNodeMf({ notesRoot: applicationRoot });
        await provisionNotes({ call: (path, method, body) => mutate(path.replace(/^system\//, ""), method, body), serviceKey: key, scope, origin: portalOrigin, nodeOrigin: nodeMf.origin });
        for (const serviceKey of [key, adminKey]) {
            await command({ action: "fetch-manifest", key: serviceKey });
            const manifests = await (
                await page.request.get(origin + "/api/services/manifests")
            ).json();
            assert.equal(
                manifests.find((item) => item.key === serviceKey)?.hasManifest,
                true,
            );
            const snapshot = manifests.find((item) => item.key === serviceKey);
            if (snapshot?.pending)
                await mutate(
                    "services/" + serviceKey + "/manifest/approve",
                    "POST",
                    {expectedServiceId:snapshot.id,expectedRevision:snapshot.configurationRevision,expectedFingerprint:snapshot.pendingFingerprint},
                );
        }
        await check(
            "an independent C app and administration entry register through existing Core contracts",
            async () => {
                const entries = await (
                    await page.request.get(origin + "/api/services")
                ).json();
                assert.equal(
                    entries.find((item) => item.key === key).trustLevel,
                    "third-party",
                );
                assert.equal(
                    entries.find((item) => item.key === adminKey).gatewayTargets
                        .admin.serviceKey,
                    key,
                );
                for (let i = 0; i < 2; i++) {
                    const install = await fetch(
                        baseUrl + "/.well-known/optimus-install",
                        { method: "POST" },
                    );
                    assert.equal(install.status, 200);
                    assert.equal((await install.json()).schemaVersion, 2);
                }
                assert.equal((await fetch(baseUrl + "/")).status, 403);
                assert.equal(
                    (
                        await fetch(baseUrl + "/public/notes", {
                            headers: {
                                "X-Optimus-Gateway-Context": "forged",
                                "X-Optimus-Gateway-Signature": "forged",
                            },
                        })
                    ).status,
                    403,
                );
            },
        );
        await mutate("i18n/entries", "POST", {
            namespace: "notes",
            key: "heading",
            translations: {
                "zh-CN": "独立应用笔记",
                "en-US": "Managed independent notes",
            },
        });
        await chooseLanguage(page, "en-US");
        await page.goto(origin + "/embed/" + adminKey);
        const frame = page.frameLocator("iframe");
        await frame
            .locator("#status")
            .getByText("Connected", { exact: true })
            .waitFor();
        await frame.locator("#title").fill("Private application draft");
        await frame
            .locator("#body")
            .fill("Draft body <script>window.leaked=true</script>");
        await frame
            .getByRole("button", { name: "Save note", exact: true })
            .click();
        await frame
            .getByRole("heading", {
                name: "Private application draft",
                exact: true,
            })
            .waitFor();
        const session = await (
            await page.request.post(
                origin + "/api/embed/" + adminKey + "/session",
                { headers: { Origin: origin }, data: {} },
            )
        ).json();
        assert(session.token);
        const adminPath = origin + "/admin/" + adminScope + "/api/notes";
        const auth = { Authorization: "Bearer " + session.token };
        let notes = (
            await (await page.request.get(adminPath, { headers: auth })).json()
        ).items;
        const id = notes[0].id;
        await check(
            "drafts persist in application storage but stay out of anonymous C HTML and API",
            async () => {
                const response = await fetch(portalOrigin + "/" + scope);
                assert.equal(response.status, 200);
                const html = await response.text();
                assert(html.includes("Managed independent notes"));
                assert(html.includes("Mosaic Base"));
                assert(!html.includes("Private application draft"));
                const publicNotes = await (
                    await fetch(portalOrigin + "/api/" + scope + "/notes")
                ).json();
                assert.deepEqual(publicNotes.items, []);
                assert.equal(
                    (
                        await page.request.post(adminPath, {
                            headers: {
                                ...auth,
                                "Content-Type": "application/json",
                            },
                            data: { title: "", body: "" },
                        })
                    ).status(),
                    400,
                );
                assert.equal(
                    (
                        await page.request.get(
                            origin + "/admin/" + adminScope + "/public/notes",
                            { headers: auth },
                        )
                    ).status(),
                    404,
                );
            },
        );
        await frame.locator("#title").fill("Recoverable application draft");
        await frame.locator("#body").fill("Preserve this input");
        await page.route(
            "**/admin/" + adminScope + "/api/notes",
            (route) =>
                route.request().method() === "POST"
                    ? route.abort()
                    : route.continue(),
            { times: 1 },
        );
        await frame
            .getByRole("button", { name: "Save note", exact: true })
            .click();
        await check(
            "independent UI preserves failed input and completes retry and confirmed deletion",
            async () => {
                await frame
                    .getByRole("alert")
                    .getByText("Operation failed. Try again.", { exact: true })
                    .waitFor();
                assert.equal(
                    await frame.locator("#title").inputValue(),
                    "Recoverable application draft",
                );
                await page.screenshot({
                    path: join(
                        artifacts,
                        "independent-notes-admin-error-en.png",
                    ),
                    fullPage: true,
                });
                await frame
                    .getByRole("button", { name: "Save note", exact: true })
                    .click();
                const article = frame
                    .locator("article")
                    .filter({
                        has: frame.getByRole("heading", {
                            name: "Recoverable application draft",
                            exact: true,
                        }),
                    });
                await article.waitFor();
                await article
                    .getByRole("button", { name: "Delete", exact: true })
                    .click();
                await article
                    .getByRole("button", {
                        name: "Confirm delete",
                        exact: true,
                    })
                    .click();
                await article.waitFor({ state: "hidden" });
            },
        );
        await frame.getByRole("button", { name: "Edit", exact: true }).click();
        await frame.locator("#title").fill("Published independent note");
        await frame.locator("#published").check();
        await frame
            .getByRole("button", { name: "Save note", exact: true })
            .click();
        await frame
            .getByRole("heading", {
                name: "Published independent note",
                exact: true,
            })
            .waitFor();
        await check(
            "publishing through actual embedded UI exposes escaped content through the C Gateway",
            async () => {
                const response = await fetch(portalOrigin + "/" + scope);
                const html = await response.text();
                assert(html.includes("Published independent note"));
                assert(html.includes("&lt;script&gt;"));
                assert(!html.includes("<script>window.leaked"));
                assert.equal(
                    (
                        await (
                            await fetch(
                                portalOrigin + "/api/" + scope + "/notes",
                            )
                        ).json()
                    ).items[0].id,
                    id,
                );
                assert.equal(
                    (
                        await fetch(
                            portalOrigin + "/api/" + scope + "/api/notes",
                            {
                                method: "POST",
                                headers: { "Content-Type": "application/json" },
                                body: "{}",
                            },
                        )
                    ).status,
                    404,
                );
            },
        );
        const visitor = await browser.newContext();
        const consumer = await visitor.newPage();
        await consumer.goto(portalOrigin + "/" + scope);
        await consumer.screenshot({
            path: join(artifacts, "independent-notes-public-en.png"),
            fullPage: true,
        });
        await consumer.setViewportSize({ width: 360, height: 780 });
        await consumer.goto(portalOrigin + "/" + scope + "?locale=zh-CN");
        assert(
            await consumer.evaluate(
                () => document.documentElement.scrollWidth <= innerWidth,
            ),
        );
        await consumer
            .getByRole("heading", { name: "独立应用笔记", exact: true })
            .waitFor();
        await consumer.screenshot({
            path: join(artifacts, "independent-notes-public-zh-mobile.png"),
            fullPage: true,
        });
        await visitor.close();
        await chooseLanguage(page, "zh-CN");
        await frame
            .getByRole("heading", { name: "笔记管理", exact: true })
            .waitFor();
        await page
            .getByRole("button", { name: "切换主题", exact: true })
            .click();
        await page.setViewportSize({ width: 360, height: 780 });
        await check(
            "independent administration receives host locale and theme and fits a narrow viewport",
            async () => {
                await frame.locator("body.dark").waitFor();
                assert(
                    await page.evaluate(
                        () =>
                            document.documentElement.scrollWidth <= innerWidth,
                    ),
                );
                await page.screenshot({
                    path: join(
                        artifacts,
                        "independent-notes-admin-zh-dark-mobile.png",
                    ),
                    fullPage: true,
                });
            },
        );
        await page.setViewportSize({ width: 1440, height: 1000 });
        await chooseLanguage(page, "en-US");
        await stop();
        await start();
        await check(
            "complete independent process restart and repeated migration retain the exact application record",
            async () => {
                const install = await fetch(
                    baseUrl + "/.well-known/optimus-install",
                    { method: "POST" },
                );
                assert.equal(install.status, 200);
                const stored = (
                    await (
                        await page.request.get(adminPath, { headers: auth })
                    ).json()
                ).items;
                assert.equal(stored[0].id, id);
                assert.equal(stored[0].title, "Published independent note");
                assert.equal(stored[0].published, true);
                assert(stored[0].body.includes("<script>"));
                assert.equal(
                    (
                        await (
                            await fetch(
                                portalOrigin + "/api/" + scope + "/notes",
                            )
                        ).json()
                    ).items[0].id,
                    id,
                );
            },
        );
        await command({ action: "prepare" });
        await command({ action: "permissions", perms: [key + ":notes:read"] });
        viewer = await browser.newContext();
        const reader = await viewer.newPage();
        await reader.goto(origin + "/login");
        await reader.locator("[name=account]").fill("mosaic-editor");
        await reader.locator("[name=password]").fill(password);
        await reader.getByRole("button", { name: "登录", exact: true }).click();
        await reader.waitForURL(origin + "/");
        await reader.goto(origin + "/embed/" + adminKey);
        const readonly = reader.frameLocator("iframe");
        await readonly
            .getByRole("heading", {
                name: "Published independent note",
                exact: true,
            })
            .waitFor();
        await check(
            "entry permission permits reads while real application writes and UI editing remain denied",
            async () => {
                assert.equal(
                    await readonly.locator("#title").isDisabled(),
                    true,
                );
                assert.equal(
                    await readonly
                        .getByRole("button", { name: "保存笔记", exact: true })
                        .isDisabled(),
                    true,
                );
                const delegated = await (
                    await reader.request.post(
                        origin + "/api/embed/" + adminKey + "/session",
                        { headers: { Origin: origin }, data: {} },
                    )
                ).json();
                const response = await reader.request.put(
                    adminPath + "/" + id,
                    {
                        headers: {
                            Authorization: "Bearer " + delegated.token,
                            Origin: origin,
                        },
                        data: {
                            title: "Denied",
                            body: "denied",
                            published: true,
                        },
                    },
                );
                assert.equal(response.status(), 403);
                assert.equal(
                    (
                        await (
                            await page.request.get(adminPath, { headers: auth })
                        ).json()
                    ).items[0].title,
                    "Published independent note",
                );
            },
        );
        await viewer.close();
        viewer = null;
        const created = await page.request.post(adminPath, {
            headers: { ...auth, Origin: origin },
            data: {
                title: "Delete this note",
                body: "Temporary",
                published: false,
            },
        });
        assert.equal(created.status(), 201);
        const extra = (await created.json()).item;
        await check(
            "application deletion reads back only the intended removal",
            async () => {
                assert.equal(
                    (
                        await page.request.delete(adminPath + "/" + extra.id, {
                            headers: { ...auth, Origin: origin },
                        })
                    ).status(),
                    200,
                );
                const stored = (
                    await (
                        await page.request.get(adminPath, { headers: auth })
                    ).json()
                ).items;
                assert.equal(stored.length, 1);
                assert.equal(stored[0].id, id);
            },
        );
        const snapshot = (await (await page.request.get(origin + "/api/services")).json()).find(entry=>entry.key===key);
        await mutate("services/" + key, "PUT", { ...primary, enabled: false,expectedServiceId:snapshot.id,expectedRevision:snapshot.configurationRevision });
        await check(
            "disabling the application closes page, public API and existing delegated administration without taking down Portal",
            async () => {
                assert.equal(
                    (await fetch(portalOrigin + "/" + scope)).status,
                    404,
                );
                assert.equal(
                    (await fetch(portalOrigin + "/api/" + scope + "/notes"))
                        .status,
                    404,
                );
                assert.equal(
                    (
                        await page.request.get(adminPath, { headers: auth })
                    ).status(),
                    403,
                );
                assert.equal(
                    (
                        await page.request.post(
                            origin + "/api/embed/" + adminKey + "/session",
                            { headers: { Origin: origin }, data: {} },
                        )
                    ).status(),
                    404,
                );
                assert.equal(
                    (await fetch(portalOrigin + "/en-US")).status,
                    200,
                );
            },
        );
        await page.goto(origin + "/i18n?namespace=portal");
    } finally {
        await viewer?.close();
        await stop();
        await nodeMf?.close();
        rmSync(storage, { recursive: true, force: true });
    }
}
