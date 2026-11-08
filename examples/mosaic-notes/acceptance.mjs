import assert from "node:assert/strict";
import { fork, spawn } from "node:child_process";
import { createServer } from "node:net";
import { createServer as createHttpServer } from "node:http";
import { createRequire } from "node:module";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { once } from "node:events";
import { randomBytes, randomUUID } from "node:crypto";
import { provisionReferenceSite } from "../../scripts/lib/reference-site-fixture.mjs";
import { provisionNotes } from "../../scripts/lib/notes-fixture.mjs";
import { startShell } from "@mosaic-base/shell/bootstrap";
import { createNodeModuleLoader } from "@mosaic-base/shell/node";
import { readAsset } from "./assets.mjs";

const root = resolve(import.meta.dirname, "../.."), artifacts = join(import.meta.dirname, "artifacts/p5");
await mkdir(artifacts, { recursive: true });
const storage = await mkdtemp(join(tmpdir(), "mosaic-notes-p5-"));
const { chromium } = createRequire(join(root, "package.json"))("playwright");
const env = { ...Object.fromEntries(["PATH", "HOME", "TMPDIR", "LANG"].filter(key => process.env[key]).map(key => [key, process.env[key]])), OPTIMUS_INTERNAL_CALL_SECRET: randomBytes(32).toString("hex") };
const core = fork(join(root, "examples/mosaic-shell/scripts/isolated-core.cjs"), [], { cwd: join(root, "packages/optimus-api"), env, stdio: ["ignore", "pipe", "pipe", "ipc"] });
let logs = "", corePort, notesPort, notes, portal, application, browser, token, identity, externalMf;
const checks = [], errors = [], notesRequests = [];
function capture(child) { child.stdout?.on("data", value => { logs += value; }); child.stderr?.on("data", value => { logs += value; }); }
capture(core);
const check = async (name, run) => { await run(); checks.push({ name, passed: true }); console.log(`PASS ${name}`); };
function command(action, extra = {}) {
    const id = randomUUID(); return new Promise((yes, no) => {
        const timer = setTimeout(() => { core.off("message", listen); no(new Error("Core command timed out")); }, 30000);
        function listen(message) { if (message.id === id) { clearTimeout(timer); core.off("message", listen); message.ok ? yes(message.data) : no(new Error(message.error)); } }
        core.on("message", listen); core.send({ id, action, ...extra });
    });
}
async function api(path, method = "GET", body) {
    const response = await fetch(`http://127.0.0.1:${corePort}/api/${path}`, { method, headers: { ...(token ? { Authorization: token } : {}), ...(body ? { "Content-Type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const value = await response.json(); assert(response.ok && value.code === 200, `${method} ${path}: HTTP ${response.status} ${value.message || value.msg || ""}`); return value.data;
}
async function freePort() { const probe = createServer(); await new Promise(resolve => probe.listen(0, "127.0.0.1", resolve)); const port = probe.address().port; await new Promise(resolve => probe.close(resolve)); return port; }
async function stop(child) { if (child && child.exitCode === null) { const exited = once(child, "exit"); child.kill("SIGTERM"); await exited; } }
async function startNotes() {
    notes = fork(join(import.meta.dirname, "server.mjs"), [], { cwd: import.meta.dirname, env: { ...env, NODE_ENV: "production", PORT: String(notesPort || 0), MOSAIC_NOTES_API_URL: `http://127.0.0.1:${corePort}/api`, MOSAIC_NOTES_IDENTITY_SECRET: identity.secret, MOSAIC_NOTES_DATABASE_PATH: join(storage, "notes.sqlite") }, stdio: ["ignore", "pipe", "pipe", "ipc"] });
    capture(notes);
    notesPort = await new Promise((yes, no) => { const timer = setTimeout(() => no(new Error("Notes startup timed out")), 15000); notes.once("message", message => { clearTimeout(timer); yes(message.port); }); notes.once("exit", () => { clearTimeout(timer); no(new Error("Notes exited")); }); });
}
try {
    corePort = await new Promise((yes, no) => { const timer = setTimeout(() => no(new Error("Core startup timed out")), 90000); core.on("message", message => { if (message.type === "ready") { clearTimeout(timer); yes(message.port); } else if (message.type === "failure") { clearTimeout(timer); no(new Error(message.error)); } }); });
    const password = randomBytes(20).toString("hex");
    await api("setup/initialize", "POST", { account: "admin", password, siteName: "Mosaic Notes acceptance" });
    const login = await api("login", "POST", { account: "admin", password,  });
    token = login.accessToken.startsWith("Bearer ") ? login.accessToken : `Bearer ${login.accessToken}`;
    const origin = `http://127.0.0.1:${await freePort()}`;
    application = await provisionReferenceSite({ apiUrl: `http://127.0.0.1:${corePort}/api`, token, origin, getIdentity: serviceKey => command("service-identity", { serviceKey }) });
    identity = await command("service-identity", { serviceKey: "mosaic-notes" });
    await startNotes();
    const primary = { key: "mosaic-notes", name: "Mosaic Notes", baseUrl: `http://127.0.0.1:${notesPort}`, scope: "notes", entryType: "zone", pathPattern: "/notes/*", enabled: true, healthPath: "/health", trustLevel: "third-party", grants: ["auth:introspect", "shell-config:read"], gatewayTargets: { page: { serviceKey: "mosaic-notes", basePath: "" }, publicApi: { serviceKey: "mosaic-notes", basePath: "/public" }, internal: { serviceKey: "mosaic-notes", basePath: "" } } };
    const admin = { key: "mosaic-notes-admin", name: "Notes administration", baseUrl: primary.baseUrl + "/manage", scope: "notes-admin", entryType: "embed", embedUrl: primary.baseUrl + "/manage/", menuTitle: "Notes", permCode: "mosaic-notes:notes:read", enabled: true, healthPath: "/health", trustLevel: "third-party", grants: [], gatewayTargets: { admin: { serviceKey: "mosaic-notes", basePath: "/manage" } } };
    let primaryConfiguration = await api("system/services", "POST", primary); await api("system/services", "POST", admin);
    await provisionNotes({ call: api, serviceKey: primary.key, scope: "notes", origin, nodeOrigin: application.mf.origin });
    await api("system/i18n/entries", "POST", { namespace: "notes", key: "heading", translations: { "en-US": "Independent application notes", "zh-CN": "独立应用笔记" } });
    const source = await api("auth/onboarding/sources", "POST", { providerKind: "username-password", displayName: "Notes sign-in", values: { allowUsername: true, allowEmail: false, allowPhone: false, registrationEnabled: true, minimumPasswordLength: 10, maximumPasswordLength: 128 } });
    await api(`auth/control/connections/${source.sourceKey}/status`, "POST", { enabled: true });
    await api("auth/control/realms/default-client/connections", "POST", { connectionId: String(source.source.connectionId), enabled: true, isDefault: true });
    portal = spawn(process.execPath, [join(root, "packages/optimus-next/dist/main.js")], { cwd: root, env: { ...env, ...application.environment, NODE_ENV: "production", PORT: new URL(origin).port, MOSAIC_LISTEN_HOST: "127.0.0.1" }, stdio: ["ignore", "pipe", "pipe"] }); capture(portal);
    for (let i = 0; i < 100; i++) { if (portal.exitCode !== null) throw new Error("Portal exited"); try { if ((await fetch(origin + "/api/health", { signal: AbortSignal.timeout(5000) })).ok) break; } catch {} await new Promise(resolve => setTimeout(resolve, 200)); }
    browser = await chromium.launch();
    const a = await browser.newContext({ viewport: { width: 1360, height: 1000 } }), b = await browser.newContext(), anonymous = await browser.newContext();
    for (const context of [a, b, anonymous]) context.on("page", page => { page.on("pageerror", error => errors.push(error.message)); page.on("request", request => { if (new URL(request.url()).pathname.startsWith("/notes/")) notesRequests.push(new URL(request.url()).pathname); }); });
    const page = await a.newPage(), userPassword = randomBytes(20).toString("hex"), users = [];
    for (const [context, username] of [[a, "notes_user_a"], [b, "notes_user_b"]]) {
        const response = await context.request.post(`${origin}/api/auth/realms/default-client/connections/${source.sourceKey}/register`, { headers: { Origin: origin }, data: { username, password: userPassword } });
        const value = await response.json(); assert.equal(value.code, 200); users.push(value.data.user.userId);
    }
    await check("published/admin flow remains separate; private/raw/forged and wrong-plane entries are denied", async () => {
        const delegated = await api("auth/embed/mosaic-notes-admin/session", "POST", {});
        const adminPath = `http://127.0.0.1:${corePort}/admin/notes-admin/api/notes`, headers = { Authorization: `Bearer ${delegated.token}`, Origin: origin };
        const draft = await a.request.post(adminPath, { headers, data: { title: "Managed draft", body: "Never public" } }); assert.equal(draft.status(), 201);
        const result = await a.request.post(adminPath, { headers, data: { title: "Managed publication", body: "Published independently", published: true } }); assert.equal(result.status(), 201);
        const response = await fetch(origin + "/notes?locale=zh-CN"), html = await response.text(); assert(html.includes("独立应用笔记")); assert(html.includes("Managed publication")); assert(!html.includes("Managed draft"));
        assert.equal((await fetch(primary.baseUrl + "/mine")).status, 403);
        assert.equal((await fetch(primary.baseUrl + "/public/mine", { headers: { "X-Optimus-Gateway-Context": "forged", "X-Optimus-Gateway-Signature": "forged" } })).status, 403);
        assert.equal((await fetch(origin + "/api/notes/api/notes")).status, 404);
        assert.equal((await fetch(origin + "/notes/public/mine")).status, 404);
    });
    await check("real Shell/browser MF exposes notes.personal; UI creates and reads an owned record", async () => {
        await page.goto(origin + "/notes/mine?locale=en-US&view=owned");
        await page.getByRole("status").filter({ hasText: "Session verified" }).waitFor();
        // Selectors are confirmed from this rendered DOM, not inferred CSS from a different app.
        await writeFile(join(artifacts, "initial-ui.txt"), await page.locator("body").innerText());
        await page.getByLabel("Title", { exact: true }).fill("A private note"); await page.getByLabel("Body", { exact: true }).fill("A personal body <script>never executed</script>");
        await page.getByRole("button", { name: "Save note", exact: true }).click();
        await page.getByRole("heading", { name: "A private note", exact: true }).waitFor();
        assert(notesRequests.includes("/notes/mf/notes/remoteEntry.js")); assert(notesRequests.includes("/notes/mf/shell/remoteEntry.js")); assert(notesRequests.includes("/notes/mf/auth/remoteEntry.js"));
        await page.screenshot({ path: join(artifacts, "private-desktop.png"), fullPage: true });
    });
    const record = (await (await a.request.get(origin + "/api/notes/mine")).json()).items[0];
    const notePath = origin + `/api/notes/mine/${record.id}`;
    await check("A/B/anonymous read/update/delete boundaries and caller-supplied ownership are enforced", async () => {
        for (const [context, expected] of [[b, 404], [anonymous, 401]]) for (const method of ["GET", "PUT", "DELETE"]) {
            const response = await context.request.fetch(notePath, { method, headers: { Origin: origin }, ...(method === "PUT" ? { data: { title: "Forged", body: "Wrong owner" } } : {}) }); assert.equal(response.status(), expected);
        }
        for (const value of [{ userId: users[1] }, { realmKey: "other" }, { published: true }]) assert.equal((await a.request.post(origin + "/api/notes/mine", { headers: { Origin: origin }, data: { title: "Injected", body: "", ...value } })).status(), 400);
        assert.equal((await a.request.get(origin + `/api/notes/mine?userId=${users[1]}`)).status(), 400);
        assert.equal((await a.request.put(notePath, { headers: { Origin: "https://foreign.test" }, data: { title: "CSRF", body: "" } })).status(), 403);
        assert.deepEqual((await (await b.request.get(origin + "/api/notes/mine")).json()).items, []);
        assert(!(await fetch(origin + "/api/notes/notes").then(r => r.text())).includes("A private note"));
        assert(!(await fetch(origin + "/notes").then(r => r.text())).includes("A private note"));
    });
    await check("deep links/query/reload return private SSR HTML and app assets without internal URLs", async () => {
        const response = await page.goto(origin + `/notes/mine/${record.id}?locale=en-US&view=detail`), html = await response.text();
        assert(html.includes("A private note")); assert(html.includes("&lt;script&gt;")); assert(!html.includes(application.mf.origin)); assert(!html.includes(primary.baseUrl));
        await page.getByRole("status").filter({ hasText: "Session verified" }).waitFor();
        await page.reload(); await page.getByRole("heading", { name: "A private note", exact: true }).waitFor(); assert.equal(new URL(page.url()).searchParams.get("view"), "detail");
        assert.equal((await a.request.get(origin + "/notes/mine/999999")).status(), 404);
        assert.equal((await b.request.get(origin + `/notes/mine/${record.id}`)).status(), 404);
        for (const path of ["/notes/mf/node/remoteEntry.js", "/notes/mf/notes/node/remoteEntry.js", "/notes/assets/no-such.js"]) assert.equal((await fetch(origin + path)).status, 404);
    });
    await check("user updates via actual UI; failed write retains input and retry writes once", async () => {
        await page.getByLabel("Title", { exact: true }).fill("A updated note");
        await page.route("**/api/notes/mine/*", route => route.request().method() === "PUT" ? route.abort() : route.continue(), { times: 1 });
        await page.getByRole("button", { name: "Save note", exact: true }).click();
        await page.getByRole("alert").filter({ hasText: "Operation failed" }).waitFor(); assert.equal(await page.getByLabel("Title", { exact: true }).inputValue(), "A updated note");
        assert.equal((await (await a.request.get(notePath)).json()).item.title, "A private note");
        await page.getByRole("button", { name: "Save note", exact: true }).click(); await page.getByRole("heading", { name: "A updated note", exact: true }).waitFor();
        assert.equal((await (await a.request.get(origin + "/api/notes/mine")).json()).items.length, 1);
    });
    await check("expired access renews at Portal before Zone SSR; rotated HttpOnly Cookies remain outside Notes", async () => {
        const before = await a.cookies(), expired = await command("expired-client-access", { token: before.find(cookie => cookie.name === "clientAccessToken").value });
        await a.addCookies([{ name: "clientAccessToken", value: expired.token, url: origin, httpOnly: true }]);
        const response = await page.reload(); assert((await response.text()).includes("A updated note")); assert.equal(response.status(), 200);
        assert.equal((await response.headersArray()).filter(header => header.name.toLowerCase() === "set-cookie").length, 2);
        const after = await a.cookies(); for (const name of ["clientAccessToken", "clientRefreshToken"]) { const cookie = after.find(cookie => cookie.name === name); assert(cookie.httpOnly); assert.notEqual(cookie.value, before.find(cookie => cookie.name === name).value); }
        await page.getByRole("status").filter({ hasText: "Session verified" }).waitFor();
    });
    await check("Node consumer loads the business MF with request-local credentials through the same capability name", async () => {
        const bootstrap = await api("system/federation/applications/mosaic-notes");
        // Read the service-authorized projection rather than the editable administration model.
        const { OptimusServerSdk } = await import("@mosaic-base/server-sdk");
        const sdk = new OptimusServerSdk({ baseUrl: `http://127.0.0.1:${corePort}/api`, serviceKey: primary.key, serviceIdentitySecret: identity.secret });
        const config = await sdk.getShellBootstrap(primary.key);
        assert(bootstrap);
        const cookies = (await a.cookies()).filter(cookie => cookie.name === "clientAccessToken").map(cookie => `${cookie.name}=${cookie.value}`).join("; ");
        const shell = await startShell({ bootstrap: config.node, loader: createNodeModuleLoader(), host: { apiBaseUrl: origin + "/api", httpPolicies: { "notes.personal": { headers: { Cookie: cookies } } }, capabilityOptions: { "notes.personal": { scope: "notes" } } } });
        try { const notesSdk = await shell.getSdk("notes.personal"); assert.equal((await notesSdk.get(record.id)).title, "A updated note"); }
        finally { await shell.dispose(); }
        assert(application.mf.requests.includes("/mf/notes/remoteEntry.js"));
    });
    await check("independent Notes and Core restarts retain records, ownership and MF selection", async () => {
        await stop(notes); await startNotes(); assert.equal((await (await a.request.get(notePath)).json()).item.title, "A updated note");
        await command("restart"); assert.equal((await (await a.request.get(notePath)).json()).item.body, record.body);
        assert.equal((await b.request.get(notePath)).status(), 404); await page.reload(); await page.getByRole("status").filter({ hasText: "Session verified" }).waitFor();
    });
    await check("browser business MF failure hides private controls; explicit reconnect restores the selected SDK", async () => {
        const context = await browser.newContext();
        await context.addCookies(await a.cookies()); const broken = await context.newPage();
        await broken.route("**/notes/mf/notes/mf-manifest.json", route => route.fulfill({ status: 503, body: "unavailable" }));
        await broken.goto(origin + "/notes/mine?locale=en-US");
        await broken.getByRole("button", { name: "Reconnect", exact: true }).waitFor();
        assert.equal(await broken.locator("#private").isVisible(), false);
        await broken.unroute("**/notes/mf/notes/mf-manifest.json"); await broken.getByRole("button", { name: "Reconnect", exact: true }).click();
        await broken.getByRole("status").filter({ hasText: "Session verified" }).waitFor();
        await broken.getByRole("heading", { name: "A updated note", exact: true }).waitFor(); await context.close();
    });
    await check("administrator-selected external business MF loads under the app CSP without changing Shell", async () => {
        externalMf = createHttpServer(async (req, res) => {
            const asset = req.url.startsWith("/mf/notes/") ? await readAsset(req.url) : null;
            res.setHeader("Access-Control-Allow-Origin", "*");
            if (!asset) { res.writeHead(404); return res.end(); }
            res.writeHead(200, { "Content-Type": asset.type }); res.end(asset.body);
        });
        await new Promise(resolve => externalMf.listen(0, "127.0.0.1", resolve));
        const entry = `http://127.0.0.1:${externalMf.address().port}/mf/notes/mf-manifest.json`;
        const capturedModule = await api("system/federation/modules/mosaic-notes-notes-browser");
        await api("system/federation/modules/mosaic-notes-notes-browser", "PUT", { expectedRevision:capturedModule.rowRevision, name: "External Notes SDK", target: "browser", entry, expose: "./sdk", enabled: true });
        await stop(notes); await startNotes();
        const context = await browser.newContext(); await context.addCookies(await a.cookies()); const consumer = await context.newPage();
        const loaded = consumer.waitForResponse(response => response.url() === entry && response.ok());
        await consumer.goto(origin + "/notes/mine?locale=en-US"); await loaded;
        await consumer.getByRole("heading", { name: "A updated note", exact: true }).waitFor();
        await consumer.getByRole("status").filter({ hasText: "Session verified" }).waitFor(); await context.close();
        await api("system/federation/modules/mosaic-notes-notes-browser", "PUT", { expectedRevision:capturedModule.rowRevision+1, name: "Notes SDK", target: "browser", entry: origin + "/notes/mf/notes/mf-manifest.json", expose: "./sdk", enabled: true });
        await stop(notes); await startNotes();
        externalMf.closeAllConnections(); await new Promise(resolve => externalMf.close(resolve)); externalMf = undefined;
    });
    await check("cross-Zone theme/language survive navigation, mobile reload and return home", async () => {
        await page.goto(origin + "/zh-CN"); await page.evaluate(() => localStorage.setItem("optimus-theme", "dark"));
        await page.goto(origin + `/notes/mine/${record.id}?locale=zh-CN`); await page.getByRole("status").filter({ hasText: "会话已验证" }).waitFor();
        assert.equal(await page.locator("html").getAttribute("lang"), "zh-CN"); await page.locator("body.dark").waitFor();
        await page.setViewportSize({ width: 390, height: 844 }); await page.screenshot({ path: join(artifacts, "private-zh-dark-mobile.png"), fullPage: true }); assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        await page.reload(); await page.locator("body.dark").waitFor(); await page.getByRole("link", { name: "返回主站", exact: true }).click(); await page.waitForURL(origin + "/zh-CN");
        await page.locator("html.dark").waitFor();
    });
    await check("real login returns to the safe original Zone address; logout removes both tabs and backend write authority", async () => {
        const outsider = await anonymous.newPage(); await outsider.goto(origin + `/notes/mine/${record.id}?locale=en-US&view=return`);
        await outsider.waitForURL(url => url.pathname === "/auth"); assert.equal(new URL(outsider.url()).searchParams.get("redirect"), `/notes/mine/${record.id}?locale=en-US&view=return`);
        await outsider.getByLabel("Username", { exact: true }).fill("notes_user_a"); await outsider.getByLabel("Password", { exact: true }).fill(userPassword); await outsider.getByRole("button", { name: "Sign in with password", exact: true }).click();
        await outsider.waitForURL(origin + `/notes/mine/${record.id}?locale=en-US&view=return`); await outsider.getByRole("status").filter({ hasText: "Session verified" }).waitFor();
        const second = await anonymous.newPage(); await second.goto(origin + "/notes/mine?locale=en-US"); await second.getByRole("heading", { name: "A updated note", exact: true }).waitFor();
        await outsider.getByRole("button", { name: "Sign out", exact: true }).click();
        for (const tab of [outsider, second]) { await tab.waitForURL(url => url.pathname === "/auth"); assert(!(await tab.locator("body").innerText()).includes("A updated note")); }
        assert.equal((await anonymous.request.put(notePath, { headers: { Origin: origin }, data: { title: "After logout", body: "" } })).status(), 401);
    });
    await check("UI confirmed deletion removes only the selected personal record and reads back 404", async () => {
        await page.goto(origin + "/notes/mine?locale=en-US"); await page.getByRole("status").filter({ hasText: "Session verified" }).waitFor();
        await page.getByRole("button", { name: "Delete", exact: true }).click(); await page.getByRole("button", { name: "Confirm delete", exact: true }).click();
        await page.getByText("No private notes yet.", { exact: true }).waitFor(); assert.equal((await a.request.get(notePath)).status(), 404);
        assert.equal((await fetch(origin + "/api/notes/notes").then(r => r.json())).items.length, 1);
    });
    const keptResponse = await a.request.post(origin + "/api/notes/mine", { headers: { Origin: origin }, data: { title: "Retained during disable", body: "Keep the owned data" } }); assert.equal(keptResponse.status(), 201);
    const kept = (await keptResponse.json()).item;
    await check("app outage is distinct from missing data, the main site survives, and recovery retains data", async () => {
        await stop(notes); assert.equal((await fetch(origin + "/notes/mine")).status, 502); assert.equal((await fetch(origin + "/en-US")).status, 200);
        await startNotes(); assert.equal((await (await a.request.get(origin + `/api/notes/mine/${kept.id}`)).json()).item.title, kept.title);
    });
    await check("disable rejects cached pages, assets, API and delegated admin; re-enable retains data", async () => {
        const delegated = await api("auth/embed/mosaic-notes-admin/session", "POST", {});
        primaryConfiguration = (await api("system/services")).find(row => row.key === primary.key);
        assert(primaryConfiguration, "The tested entry must still be registered");
        primaryConfiguration = await api("system/services/mosaic-notes", "PUT", { ...primary, enabled: false, expectedServiceId: primaryConfiguration.id, expectedRevision: primaryConfiguration.configurationRevision });
        for (const path of ["/notes", "/notes/mine", `/notes/mine/${kept.id}`, "/notes/assets/notes.js", "/api/notes/notes", "/api/notes/mine"]) assert.equal((await a.request.get(origin + path)).status(), 404);
        assert.equal((await a.request.get(`http://127.0.0.1:${corePort}/admin/notes-admin/api/notes`, { headers: { Authorization: `Bearer ${delegated.token}` } })).status(), 404);
        assert.equal((await fetch(origin + "/en-US")).status, 200);
        primaryConfiguration = await api("system/services/mosaic-notes", "PUT", { ...primary, expectedServiceId: primaryConfiguration.id, expectedRevision: primaryConfiguration.configurationRevision });
        assert.equal((await (await a.request.get(origin + `/api/notes/mine/${kept.id}`)).json()).item.body, kept.body);
    });
    assert.deepEqual(errors, []);
    await writeFile(join(artifacts, "verification.json"), JSON.stringify({ checks, browserErrors: errors, cleanup: "All created Core/Notes data and sessions were isolated; temporary database/media directory removed and owned processes stopped. Existing experience data untouched." }, null, 2));
    await Promise.all(["failure.log", "failure.json"].map(file => rm(join(artifacts, file), { force: true })));
    console.log(`Notes P5 acceptance passed: ${checks.length} checks`);
} catch (error) {
    await writeFile(join(artifacts, "failure.log"), logs); await writeFile(join(artifacts, "failure.json"), JSON.stringify({ message: error.message, checks, browserErrors: errors }, null, 2)); throw error;
} finally {
    await browser?.close(); await stop(notes); await stop(portal); await application?.close();
    if (externalMf) { externalMf.closeAllConnections(); await new Promise(resolve => externalMf.close(resolve)); }
    if (core.exitCode === null) { try { await command("stop"); } catch { await stop(core); } }
    await rm(storage, { recursive: true, force: true });
}
