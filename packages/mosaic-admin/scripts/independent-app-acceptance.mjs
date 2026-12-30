import assert from "node:assert/strict";
import { fork, spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { createHash, randomBytes } from "node:crypto";
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { activate, approval, baseline, declarations, integrate, waitForRelease } from "../../../scripts/lib/declaration-acceptance.mjs";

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
    const managed = process.env.MOSAIC_ACCEPTANCE_APP_MANAGED === "true";
    const key = managed ? "deploy-" + "a".repeat(40) : process.env.MOSAIC_ACCEPTANCE_APP_KEY || "mosaic-notes";
    const proof = managed ? randomBytes(32).toString("hex") : null;
    const definition = JSON.parse(readFileSync(join(applicationRoot, "dist/mosaic/.well-known/mosaic-manifest"), "utf8"));
    const scope = definition.entries.find(row => row.type === "publicApi").scope;
    const adminScope = definition.entries.find(row => row.type === "admin").scope;
    const envPrefix = "MOSAIC_" + scope.replaceAll("-", "_").toUpperCase();
    const runtimePrefix = process.env.MOSAIC_ACCEPTANCE_APP_PATH ? envPrefix : "MOSAIC_NOTES";
    assert.match(key, /^(?:deploy-[a-f0-9]{40}|audit-[a-z0-9-]{1,38}|mosaic-notes)$/);
    assert.match(scope, /^[a-z][a-z0-9-]{0,43}$/);
    let adminKey;
    const storage = mkdtempSync(join(tmpdir(), "mosaic-owned-app-"));
    const { secret } = await command({
        action: "service-identity",
        serviceKey: key,
    });
    const databasePath = join(storage, "application.sqlite");
    let child, port, viewer;
    async function start(directory = applicationRoot, deploymentProof = proof) {
        child = fork(join(directory, "server.mjs"), [], {
            cwd: directory,
            env: {
                PATH: process.env.PATH,
                NODE_ENV: "production",
                ...(deploymentProof ? { MOSAIC_DEPLOYMENT_IDENTITY: deploymentProof } : {}),
                PORT: String(port || 0),
                [runtimePrefix + "_API_URL"]: `http://127.0.0.1:${apiPort}/api`,
                [runtimePrefix + "_SERVICE_KEY"]: key,
                [runtimePrefix + "_SCOPE"]: scope,
                [runtimePrefix + "_IDENTITY_SECRET"]: secret,
                [runtimePrefix + "_DATABASE_PATH"]: databasePath,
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
        if (managed) {
            await runManagedWorkspaceAcceptance({ page, browser, origin, baseUrl, key, adminScope, proof, password, mutate,
                check, chooseLanguage, command, databasePath, applicationRoot, storage, restart: async (directory, newProof) => {
                    await stop();
                    await start(directory, newProof);
                    assert.equal(baseUrl, `http://127.0.0.1:${port}`);
                } });
            return;
        }
        const application = await integrate(mutate, key, baseUrl, ["auth:introspect", "shell-config:read"]);
        adminKey = (await mutate("services")).find(row => row.scope === adminScope && row.entryType === "embed").key;
        const release = await fetch(baseUrl + definition.mfReleases[0]).then(response => response.json());
        await activate(mutate, release.producer, release.version);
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
                const workspace = await page.request.get(
                    origin + "/api/workspaces/" + adminKey + "/api/notes",
                );
                assert.equal(workspace.status(), 403,
                    "Third-party Notes cannot access the first-party workspace proxy");
                for (let i = 0; i < 2; i++) {
                    const install = await fetch(
                        baseUrl + "/.well-known/mosaic-install",
                        { method: "POST" },
                    );
                    assert.equal(install.status, 200);
                    assert.equal((await install.json()).schemaVersion, process.env.MOSAIC_ACCEPTANCE_APP_PATH ? 2 : 3);
                }
                assert.equal((await fetch(baseUrl + "/")).status, 403);
                assert.equal(
                    (
                        await fetch(baseUrl + "/public/notes", {
                            headers: {
                                "X-Mosaic-Gateway-Context": "forged",
                                "X-Mosaic-Gateway-Signature": "forged",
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
                await frame.getByRole("dialog", { name: "Confirm delete", exact: true })
                    .getByRole("button", { name: "Confirm delete", exact: true }).click();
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
                    baseUrl + "/.well-known/mosaic-install",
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
        const endpoint = declarations + "/" + key;
        const concreteExample = !process.env.MOSAIC_ACCEPTANCE_APP_PATH && key === "mosaic-notes";
        if (concreteExample) {
            const available = await mutate(endpoint);
            const mounted = available.activePageEntries.find(entry => !entry.portalAsset);
            const mappedOrigin = "https://notes-workspace.example.test";
            await mutate("portal-domains/publish", "POST", {
                expectedVersion: 0,
                configuration: { origin: mappedOrigin, defaultApp: null,
                    mounts: [{ kind: "page", zoneKey: mounted.key, path: "/reading", preferred: true }] },
            });
            const runtime = page.getByTestId("application-runtime-" + key);
            const detail = () => page.locator('[data-slot="sheet-content"]');
            const open = key => page.goto(origin + "/services?app=" + key);
            await open("mosaic-default-site");
            await page.getByTestId("application-runtime-mosaic-default-site").getByText("Default site", { exact: true }).waitFor();
            await open(key);
            await runtime.getByText("iframe", { exact: true }).waitFor();
            await runtime.getByText("app.mosaic-notes.personal", { exact: true }).waitFor();
            await runtime.getByText("mosaic-notes:notes:write", { exact: true }).waitFor();
            await runtime.getByText(mappedOrigin + "/reading/*", { exact: true }).waitFor();
            assert.equal(await runtime.getByText("ESMApp", { exact: true }).count(), 0);
            await detail().getByRole("button", { name: "Pause pages", exact: true }).click();
            await page.getByRole("dialog", { name: "Pause pages" }).getByRole("button", { name: "Confirm", exact: true }).click();
            await runtime.getByText("Pages paused", { exact: true }).waitFor();

            await check("Notes page pause preserves public API, management, and saved business data", async () => {
                assert.equal((await fetch(portalOrigin + "/" + scope)).status, 404);
                const publicRows = await fetch(portalOrigin + "/api/" + scope + "/notes").then(r => r.json());
                assert.equal(publicRows.items[0].id, id);
                const direct = await mutate("service-applications/" + key + "/operations");
                assert.equal(direct.mounts.find(item => item.origin === mappedOrigin).state, "unavailable");
                assert.equal(direct.services.find(row => row.key === adminKey).adminMode, "iframe");
            });

            const paused = await mutate(endpoint);
            const stopped = await mutate(endpoint + "/enabled", "POST", { ...baseline(paused), enabled: false });
            await command({ action: "restart" });
            const afterRestart = await mutate(endpoint);
            assert.equal(afterRestart.state, "stopped");
            assert.equal(afterRestart.activePageEntries[0].enabled, false);
            assert.equal(afterRestart.serviceRevision, stopped.serviceRevision);
            const resumed = await mutate(endpoint + "/enabled", "POST", { ...baseline(afterRestart), enabled: true });
            assert.equal(resumed.activePageEntries[0].enabled, false);
            await open(key);
            await runtime.getByText("Pages paused", { exact: true }).waitFor();
            await check("Core restart and integration resume do not reopen paused Notes pages", async () => {
                assert.equal((await fetch(portalOrigin + "/" + scope)).status, 404);
                assert.equal((await fetch(portalOrigin + "/api/" + scope + "/notes")).status, 200);
            });
            await detail().getByRole("button", { name: "Resume pages", exact: true }).click();
            await page.getByRole("dialog", { name: "Resume pages" }).getByRole("button", { name: "Confirm", exact: true }).click();
            await runtime.getByText("Primary-site route", { exact: true }).waitFor();
            assert.equal((await fetch(portalOrigin + "/" + scope)).status, 200);
            await verifyMockWorkspace({ page, origin, portalOrigin, apiPort, root, storage, command, check, mutate, open });
        }
        const snapshot = await mutate(declarations + "/" + key);
        await mutate(declarations + "/" + key + "/enabled", "POST", { ...baseline(snapshot), enabled: false });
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
                    403,
                );
                assert.equal(
                    (await fetch(portalOrigin + "/")).status,
                    200,
                );
            },
        );
        if (concreteExample) {
            await page.goto(origin + "/services?app=" + key);
            await page.getByRole("button", { name: "Remove application declaration", exact: true }).click();
            const removal = page.getByRole("dialog", { name: "Remove application declaration" });
            await removal.getByText("Directory entries removed", { exact: true }).waitFor();
            await removal.getByText(/can recreate its registration/).waitFor();
            await removal.getByText(/SDK credentials separately/).waitFor();
            await removal.getByText("Domain mounts", { exact: true }).waitFor();
            await removal.getByRole("button", { name: "Cancel", exact: true }).click();
            await check("Notes removal preview shows owned entries, domain references, and separately governed credentials",
                async () => assert.equal((await mutate(endpoint)).state, "stopped"));
        }
        await page.goto(origin + "/i18n?namespace=portal");
    } finally {
        await viewer?.close();
        await stop();
        rmSync(storage, { recursive: true, force: true });
    }
}

function makeAlternateNotesRelease(applicationRoot, storage) {
    const directory = join(storage, "release-b");
    cpSync(applicationRoot, directory, { recursive: true, filter: source => !["node_modules", "data"].includes(source.split("/").at(-1)) });
    symlinkSync(join(applicationRoot, "node_modules"), join(directory, "node_modules"), "dir");
    const workspace = join(directory, "dist/admin-workspace");
    const file = join(workspace, "manifest.json");
    const manifest = JSON.parse(readFileSync(file, "utf8"));
    const oldEntry = manifest.clientEntry;
    const code = readFileSync(join(workspace, oldEntry), "utf8").replace(
        "    const { root, snapshot, location, navigate } = workspace;",
        '    const { root, snapshot, location, navigate } = workspace;\n    root.dataset.notesRelease = "b";',
    );
    assert.match(code, /notesRelease/);
    const digest = createHash("sha256").update(code).digest("hex");
    manifest.clientEntry = `assets/notes-${digest}.js`;
    manifest.appVersion = digest;
    manifest.assets = manifest.assets.map(asset => asset === oldEntry ? manifest.clientEntry : asset);
    writeFileSync(join(workspace, manifest.clientEntry), code);
    writeFileSync(file, JSON.stringify(manifest));
    return { directory, assetA: oldEntry, assetB: manifest.clientEntry };
}

async function verifyMockWorkspace({ page, origin, portalOrigin, apiPort, root, storage, command, check, mutate, open }) {
    const listen = createServer();
    listen.listen(0, "127.0.0.1");
    await once(listen, "listening");
    const { port } = listen.address();
    await new Promise(resolve => listen.close(resolve));
    const { secret } = await command({ action: "service-identity", serviceKey: "commerce-mock" });
    const baseUrl = "http://127.0.0.1:" + port;
    const appRoot = join(root, "packages/commerce-provider-mock");
    const mock = spawn(process.execPath, [join(appRoot, "server.mjs")], {
        cwd: appRoot, stdio: ["ignore", "ignore", "ignore"],
        env: {
            PATH: process.env.PATH, PORT: String(port), NODE_ENV: "test",
            MOSAIC_COMMERCE_ENV: "development", MOSAIC_COMMERCE_MOCK_ENABLED: "true", COMMERCE_MOCK_ENABLED: "true",
            COMMERCE_MOCK_BUYER_ORIGIN: portalOrigin, COMMERCE_MOCK_PORTAL_ORIGIN: portalOrigin,
            COMMERCE_MOCK_DB_PATH: join(storage, "commerce-mock.sqlite"),
            MOSAIC_API_URL: "http://127.0.0.1:" + apiPort + "/api",
            SERVICE_IDENTITY_SECRET: secret, GATEWAY_CONTEXT_SECRET: secret,
        },
    });
    try {
        const deadline = Date.now() + 10000;
        while (!await fetch(baseUrl + "/health").then(response => response.ok, () => false)) {
            assert(mock.exitCode === null && Date.now() < deadline, "Commerce Mock did not start");
            await delay(100);
        }
        const endpoint = declarations + "/commerce-mock";
        const pending = await mutate(declarations, "POST", { origin: baseUrl });
        assert.equal(pending.state, "pending");
        const active = await mutate(endpoint + "/approve", "POST", approval(pending, ["auth:introspect"]));
        assert.deepEqual(active.activePageEntries, []);
        assert.deepEqual(active.activeGrants, ["auth:introspect"]);
        const producer = "app.commerce-mock.sdk";
        const { registry, release } = await waitForRelease(mutate, producer, "1.0.0");
        assert.equal(release.published, false);
        await command({ action: "probe" });
        await open("commerce-mock");
        const runtime = page.getByTestId("application-runtime-commerce-mock");
        const detail = page.locator('[data-slot="sheet-content"]');
        await runtime.getByText("/api/commerce-provider-mock/*", { exact: true }).waitFor();
        await runtime.getByText("/internal/commerce-provider-mock/*", { exact: true }).waitFor();
        await detail.getByText("Healthy", { exact: true }).waitFor();
        assert.equal(await detail.getByRole("button", { name: "Pause pages", exact: true }).count(), 0);
        const unobserved = runtime.getByText("SDK loading by consumers is unobserved.", { exact: true });
        await unobserved.waitFor();
        await mutate("mf/selection", "POST", { producer, version: "1.0.0", expectedRevision: registry.revision });
        const selected = await mutate("mf/registry");
        await mutate("mf/selection", "POST", { producer, version: null, expectedRevision: selected.revision });
        const reduced = await mutate(endpoint + "/approve", "POST", approval(active, []));
        assert.deepEqual(reduced.activeGrants, []);
        await mutate("mf/identities", "POST", { serviceKey: "commerce-mock", expectedServiceId: active.serviceId,
            nodeCapabilities: ["app.mosaic-notes.personal"] });
        await open("commerce-mock");
        await detail.locator("summary").filter({ hasText: producer }).click();
        await detail.getByText("Published · not selected", { exact: true }).waitFor();
        await unobserved.waitFor();
        await runtime.getByRole("button", { name: "Revoke Node SDK credential", exact: true }).click();
        await page.getByRole("dialog", { name: "Revoke Node SDK credential" }).getByRole("button", { name: "Confirm", exact: true }).click();
        await runtime.getByRole("button", { name: "Revoke Node SDK credential", exact: true }).waitFor({ state: "hidden" });
        const revoked = await mutate("mf/registry");
        assert(!revoked.identities.some(item => item.serviceId === active.serviceId));
        const stopped = await mutate(endpoint + "/enabled", "POST", { ...baseline(reduced), enabled: false });
        await command({ action: "restart" });
        await check("Commerce Mock has independent API, platform grants, MF selection and credential revocation across restart", async () => {
            const after = await mutate(endpoint);
            const latest = await mutate("mf/registry");
            const sdk = latest.producers.find(item => item.key === producer);
            assert.equal(sdk.liveVersion, null);
            assert.equal(sdk.releases[0].published, true);
            assert(!latest.identities.some(item => item.serviceId === active.serviceId));
            assert.equal(after.state, "stopped");
            assert.equal(after.serviceRevision, stopped.serviceRevision);
            assert.deepEqual(after.activeGrants, []);
            assert.equal((await fetch(baseUrl + "/health")).status, 200);
        });
    } finally {
        if (mock.exitCode === null) {
            mock.kill("SIGTERM");
            await Promise.race([once(mock, "exit"), delay(3000)]);
            if (mock.exitCode === null) mock.kill("SIGKILL");
        }
    }
}

async function runManagedWorkspaceAcceptance({ page, browser, origin, baseUrl, key, adminScope, proof,
    password, mutate, check, chooseLanguage, command, databasePath, applicationRoot, storage, restart }) {
    const install = await fetch(baseUrl + "/.well-known/mosaic-install", { method: "POST" });
    assert.equal(install.status, 200);
    const pending = await command({ action: "notes-managed-release", serviceKey: key, origin: baseUrl, proof });
    assert.equal(pending.state, "pending");
    assert.equal(pending.canApproveEsmApp, true);
    const grants = ["auth:introspect", "shell-config:read"];
    const endpoint = declarations + "/" + key;
    const iframe = await mutate(endpoint + "/approve", "POST", approval(pending, grants));
    const entries = await mutate("services");
    const adminKey = entries.find(row => row.scope === adminScope).key;
    const address = origin + "/embed/" + adminKey;
    const notes = origin + "/api/workspaces/" + adminKey + "/api/notes";
    await check("verified deployment still uses iframe and denies workspace API until explicitly approved", async () => {
        assert.deepEqual(iframe.activeEsmAppEntries, []);
        assert.equal((await page.request.get(notes)).status(), 403);
        await page.goto(address);
        await page.frameLocator("iframe").getByRole("heading", { name: "笔记管理", exact: true }).waitFor();
    });

    await chooseLanguage(page, "en-US");
    await page.goto(origin + "/services?app=" + key);
    const change = await mutate(endpoint);
    assert.equal(change.canApproveEsmApp, true);
    const result = await mutate(endpoint + "/approve", "POST", { ...approval(change, grants), esmAppEntries: ["admin"], trustEsmAppCode: true });
    assert.deepEqual(result.activeEsmAppEntries, ["admin"]);
    const operations = () => mutate("service-applications/" + key + "/operations");
    assert.equal((await operations()).services.find(row => row.key === adminKey).adminMode, "esmapp");
    let note;
    await check("Mosaic Notes renders and writes through the registered ESMApp workspace", async () => {
        await page.goto(address);
        const editor = page.locator("[data-notes-admin]");
        await editor.getByRole("heading", { name: "Notes", exact: true }).waitFor();
        assert.equal(await page.locator("iframe").count(), 0);
        await editor.getByLabel("Title", { exact: true }).fill("Note in approved workspace");
        await editor.getByLabel("Body", { exact: true }).fill("Published through the generic request path");
        await editor.getByLabel("Published", { exact: true }).check();
        const [save] = await Promise.all([
            page.waitForResponse(response => response.url() === notes && response.request().method() === "POST"),
            editor.getByRole("button", { name: "Save note", exact: true }).click(),
        ]);
        assert.equal(save.status(), 201);
        await editor.getByRole("heading", { name: "Note in approved workspace", exact: true }).waitFor();
        note = (await (await page.request.get(notes)).json()).items[0];
        assert.equal(note.published, true);
        assert.equal((await page.request.put(notes + "/" + note.id, {
            headers: { Origin: "http://127.0.0.1:1" }, data: { title: "Rejected" },
        })).status(), 403);
        await editor.getByRole("button", { name: "Edit", exact: true }).click();
        await page.waitForURL(address + "/?note=" + note.id);
        await page.goBack();
        await page.waitForURL(address);
        await page.goForward();
        await page.waitForURL(address + "/?note=" + note.id);
        const refreshed = await page.reload();
        assert.match(await refreshed.text(), /Note in approved workspace/);
        await editor.getByRole("status").filter({ hasText: /^Connected$/ }).waitFor();
        assert.equal(await editor.getByLabel("Title", { exact: true }).inputValue(), note.title);
    });

    await check("asset load failure keeps the Admin shell usable and reload retries the workspace", async () => {
        const retryPage = await page.context().newPage();
        try {
            const modulePath = `/admin/${adminScope}/_esmapp/assets/`;
            const isModule = url => url.pathname.startsWith(modulePath) && url.pathname.endsWith(".js");
            let blocked = 0;
            await retryPage.route(isModule, route => {
                blocked++;
                return route.abort();
            });
            await retryPage.goto(address);
            await retryPage.getByRole("navigation").getByRole("link", { name: "Workspace", exact: true }).waitFor();
            const retry = retryPage.getByRole("button", { name: "Try again", exact: true });
            await retry.waitFor();
            assert(blocked > 0, "The Notes entry module must have been blocked");
            await retryPage.unroute(isModule);
            await retry.click();
            await retryPage.getByRole("status").filter({ hasText: /^Connected$/ }).waitFor();
            await retryPage.getByRole("heading", { name: note.title, exact: true }).waitFor();
        } finally {
            await retryPage.close();
        }
    });

    const operator = await command({ action: "prepare" });
    const database = new DatabaseSync(databasePath, { readOnly: true });
    try {
        assert.deepEqual(database.prepare("SELECT noteId, operatorId, action FROM note_admin_events").all().map(row => ({ ...row })),
            [{ noteId: note.id, operatorId: operator.adminId, action: "create" }]);
    } finally {
        database.close();
    }
    await check("approved ESMApp and host navigation fit at 360px", async () => {
        await page.setViewportSize({ width: 360, height: 780 });
        assert(await page.locator("[data-notes-admin]").evaluate(root => {
            const box = root.getBoundingClientRect();
            return box.width >= 320 && box.right <= innerWidth && root.scrollWidth <= root.clientWidth &&
                document.documentElement.scrollWidth <= innerWidth;
        }));
        const remove = page.getByRole("button", { name: "Delete", exact: true });
        await remove.click();
        const dialog = page.getByRole("dialog", { name: "Confirm delete", exact: true });
        assert(await dialog.evaluate(element => {
            const box = element.getBoundingClientRect();
            return !!element.closest("[data-esmapp-overlay-instance]") && box.left >= 0 && box.right <= innerWidth;
        }));
        await page.keyboard.press("Escape");
        await dialog.waitFor({ state: "hidden" });
        assert(await remove.evaluate(element => element === document.activeElement));
        await page.setViewportSize({ width: 1440, height: 1000 });
    });
    await command({ action: "permissions", perms: [key + ":notes:read", key + ":notes:write"] });
    const viewer = await browser.newContext();
    try {
        const member = await viewer.newPage();
        await member.goto(origin + "/login");
        await member.locator("[name=account]").fill("mosaic-editor");
        await member.locator("[name=password]").fill(password);
        await member.getByRole("button", { name: "登录", exact: true }).click();
        await member.waitForURL(origin + "/");
        await member.goto(address);
        await member.locator("[data-notes-admin]").getByRole("heading", { name: note.title, exact: true }).waitFor();
        await check("open ESMApp tabs respect write revocation on the next business request", async () => {
            await command({ action: "permissions", perms: [key + ":notes:read"] });
            assert.equal((await member.request.put(notes + "/" + note.id, {
                headers: { Origin: origin }, data: { title: "Rejected", body: "", published: false },
            })).status(), 403);
            await command({ action: "permissions", perms: ["platform:content:read"] });
            assert.equal((await member.request.get(notes)).status(), 403);
        });
    } finally {
        await viewer.close();
    }

    await check("same-origin Notes releases roll A to B to A while old tabs retain their assets and API", async () => {
        const { directory, assetA, assetB } = makeAlternateNotesRelease(applicationRoot, storage);
        const deploy = async (root, switchToIframe = false) => {
            const releaseProof = randomBytes(32).toString("hex");
            await restart(root, releaseProof);
            const candidate = await command({ action: "notes-managed-release", serviceKey: key, origin: baseUrl, proof: releaseProof });
            assert.equal(candidate.state, "pending");
            assert.deepEqual(candidate.activeEsmAppEntries, []);
            assert.equal(candidate.hasEsmAppApproval, true);
            assert.equal(candidate.canApproveEsmApp, true);
            assert.equal((await page.request.get(notes)).status(), 403);
            await page.goto(address);
            await page.getByRole("heading", { name: "This workspace needs release approval" }).waitFor();
            assert.equal(await page.locator("iframe").count(), 0);
            let pendingRelease = candidate;
            if (switchToIframe) {
                await page.goto(origin + "/services?app=" + key);
                const choice = page.getByRole("checkbox", { name: /Trust as first-party code/ });
                await choice.waitFor();
                assert.equal(await choice.isChecked(), false);
                const [response] = await Promise.all([
                    page.waitForResponse(response => response.url().endsWith(endpoint + "/esmapp/revoke") &&
                        response.request().method() === "POST"),
                    page.getByRole("button", { name: "Switch back to iframe", exact: true }).click(),
                ]);
                assert.equal(response.status(), 200);
                pendingRelease = await mutate(endpoint);
                assert.equal(pendingRelease.state, "pending");
                assert.equal(pendingRelease.hasEsmAppApproval, false);
                await page.goto(address + "?note=" + note.id);
                await page.frameLocator("iframe").getByRole("heading", { name: note.title, exact: true }).waitFor();
                assert.equal((await page.request.get(notes)).status(), 403);
            }
            const safe = await mutate(endpoint + "/approve", "POST", approval(pendingRelease, grants));
            assert.deepEqual(safe.activeEsmAppEntries, []);
            const trusted = await mutate(endpoint + "/approve", "POST", { ...approval(safe, grants), esmAppEntries: ["admin"], trustEsmAppCode: true });
            assert.deepEqual(trusted.activeEsmAppEntries, ["admin"]);
        };
        const verifyOldTab = async (tab, assetName) => {
            const target = `/admin/${adminScope}/_esmapp/assets/${assetName}`;
            const [asset, records] = await tab.evaluate(async ({ target, notes }) => {
                const [code, response] = await Promise.all([fetch(target, { cache: "reload" }), fetch(notes, { cache: "no-store" })]);
                return [await code.text(), (await response.json()).items];
            }, { target, notes });
            assert.equal(createHash("sha256").update(asset).digest("hex"), /notes-([0-9a-f]{64})/.exec(assetName)[1]);
            assert.equal(records[0].id, note.id);
        };
        const open = async () => {
            const tab = await page.context().newPage();
            await tab.goto(address);
            await tab.getByRole("status").filter({ hasText: /^Connected$/ }).waitFor();
            return tab;
        };
        const tabA = await open();
        const tabs = [tabA];
        try {
            await deploy(directory, true);
            const tabB = await open();
            tabs.push(tabB);
            assert.equal(await tabB.locator('[data-notes-release="b"]').count(), 1);
            await verifyOldTab(tabA, assetA);
            await deploy(applicationRoot);
            const restored = await open();
            tabs.push(restored);
            assert.equal(await restored.locator('[data-notes-release="b"]').count(), 0);
            await verifyOldTab(tabB, assetB);
        } finally {
            await Promise.all(tabs.map(tab => tab.close()));
        }
    });

    await check("iframe recovery keeps the record deep link even when deployment proof is unavailable", async () => {
        await command({ action: "notes-managed-expire-proof", serviceKey: key });
        assert.equal((await page.request.get(notes)).status(), 403);
        const actual = (await operations()).services.find(row => row.key === adminKey);
        assert.equal(actual.adminMode, "iframe");
        assert.equal(actual.savedEsmApp, true);
        const before = await mutate(endpoint);
        const fallback = await mutate(endpoint + "/esmapp/revoke", "POST", baseline(before));
        assert.deepEqual(fallback.activeEsmAppEntries, []);
        await page.goto(address + "?note=" + note.id);
        const frame = page.frameLocator("iframe");
        await frame.getByRole("heading", { name: note.title, exact: true }).waitFor();
        assert.equal(await frame.getByLabel("Title", { exact: true }).inputValue(), note.title);
    });
}
