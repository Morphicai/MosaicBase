import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { cpSync, createWriteStream, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createDeliveryFixture, reservePort, syntheticSecret, waitFor } from "./lib/application-delivery-fixture.mjs";
import { deploymentMcpAcceptance } from "./lib/deployment-mcp-acceptance.mjs";

/**
 * Isolated application-delivery acceptance for complete-application-delivery-mcp
 * tasks 1.2, 5.2 and 5.3.
 *
 * One run starts a disposable Core (built dist), Admin (built standalone) and
 * Portal on loopback with a temporary SQLite database, plus three synthetic
 * suppliers that Core reaches with its production drivers: a Gitea-shaped forge
 * holding one private repository and mosaic.app.yaml, a Coolify-shaped supplier
 * the real CoolifyApiDriver talks to over HTTP, and the deployed application
 * origin serving its v2 declaration and routes.
 *
 * No Seoul, Morphix dev, existing container, real GitHub resource or existing
 * credential is read or written. The run fails instead of falling back to an
 * external endpoint.
 *
 * What this does and does not prove
 * ----------------------------------
 * The Gitea forge and Coolify supplier below are in-process loopback fixtures. Core
 * reaches them with its production drivers over real HTTP, but there is no git clone,
 * no real build and no Portal page proxy: business assertions call the fixture
 * application origin directly. The lost-response case discards the returned tool result
 * and recovers by commandId; it is not a transport interruption. The synthetic baseline is
 * generated on each run, so it is not the candidate frozen before implementation.
 *
 * OAuth Consent, the secret-enrollment form and both Admin approvals are completed by
 * this script against the disposable synthetic instance. That is a local scripting
 * convenience only: it is not user consent and never real-environment evidence. The
 * real manual steps belong to the separately authorized live acceptance.
 *
 * Exit codes: 0 all selected stages passed, 1 an assertion failed, 2 a build is
 * missing. Output carries identifiers, counts and hashes only: never a
 * credential, ticket URL, token or secret value.
 */

const root = resolve(import.meta.dirname, "..");
const corePackage = join(root, "packages/core");
const adminPackage = join(root, "packages/mosaic-admin");
const requireCore = createRequire(join(corePackage, "package.json"));
const stageFilters = new Set(process.argv.filter(value => value.startsWith("--stage="))
    .flatMap(value => value.slice(8).split(",")));
const selected = stage => stageFilters.size === 0 || stageFilters.has(stage);
// The run copy and failure diagnostics are large. They must stay out of the worktree
// untracked set, which git ls-files callers such as the docs check read in full. The
// system temp directory is preferred; where it is not writable this falls back to the
// worktree tmp/ directory, which .gitignore excludes. The worktree keeps only the small
// latest.json evidence file. A fallback location that is not ignored fails the run.
const evidenceRoot = join(root, ".tmp", "application-delivery-evidence");
mkdirSync(evidenceRoot, { recursive: true });
const evidenceFile = join(evidenceRoot, "latest.json");

function writableDirectory(directory) {
    try {
        mkdirSync(directory, { recursive: true });
        const probe = mkdtempSync(join(directory, "mosaic-delivery-probe-"));
        rmSync(probe, { recursive: true, force: true });
        return true;
    } catch { return false; }
}

function ignoredByGit(directory) {
    try {
        execFileSync("git", ["check-ignore", "--quiet", join(directory, "probe")], { cwd: root, stdio: "ignore" });
        return true;
    } catch { return false; }
}

const systemTemp = tmpdir();
const worktreeTemp = join(root, "tmp");
let runRoot;
if (writableDirectory(systemTemp)) runRoot = systemTemp;
else if (writableDirectory(worktreeTemp) && ignoredByGit(worktreeTemp)) runRoot = worktreeTemp;
else throw new Error("No writable isolated run directory: the system temp directory is not writable and the worktree tmp/ directory is unavailable or not git-ignored");
// macOS reports /var/folders/... while the on-disk path is /private/var/...; Core requires
// the canonical root, so both the system temp and the worktree branches use realpath.
const fixtureDir = realpathSync(mkdtempSync(join(runRoot, "mosaic-application-delivery-")));
const coreDir = join(fixtureDir, "core");
const adminDir = join(fixtureDir, "admin");
const database = join(fixtureDir, "core.sqlite");
const secretKey = () => randomBytes(32).toString("base64");
const childEnv = { PATH: process.env.PATH, TMPDIR: fixtureDir, HOME: fixtureDir };
const children = [];
const listeners = [];
const clients = [];
// Recorded with every run so the evidence file cannot be mistaken for live acceptance.
const scope = {
    environment: "disposable local synthetic instance; not real-environment evidence",
    forge: "in-process Gitea-shaped loopback fixture",
    supplier: "in-process Coolify-shaped loopback fixture; no git clone and no real build",
    businessHttp: "calls the fixture application origin directly; the Portal page proxy is not exercised",
    lostResponse: "discards the returned tool result and recovers by commandId; not a transport interruption",
    baseline: "synthetic commits generated per run; not the candidate frozen before implementation",
    humanSteps: "OAuth Consent, secret-enrollment form and Admin approvals are scripted; no user consent is given",
};
const report = { startedAt: new Date().toISOString(), stages: [], scope };
const evidence = {};
let fixture;
let adminOrigin;
let portalOrigin;
const account = "delivery_admin";
let password;
let adminSession;
const clientName = "mosaic-application-delivery-acceptance";
let appId = "";
const envName = "prod";

const copy = (source, destination) => cpSync(source, destination, {
    recursive: true, filter: file => !basename(file).startsWith(".env"),
});

function start(script, cwd, variables, name) {
    const log = createWriteStream(join(fixtureDir, name + ".log"), { mode: 0o600 });
    const child = spawn(process.execPath, [script], { cwd, env: { ...childEnv, ...variables }, stdio: ["ignore", "pipe", "pipe"] });
    children.push(child);
    child.stdout.pipe(log, { end: false });
    child.stderr.pipe(log, { end: false });
    child.once("close", () => log.end());
    return child;
}

async function ready(url, child, name) {
    for (let attempt = 0; attempt < 160; attempt++) {
        if (child.exitCode !== null) throw new Error(name + " exited during startup; see " + fixtureDir);
        try {
            const response = await fetch(url, { signal: AbortSignal.timeout(1000) });
            if (response.ok) { await response.body?.cancel(); return; }
            await response.body?.cancel();
        } catch { /* not ready yet */ }
        await delay(250);
    }
    throw new Error(name + " did not become ready");
}

function stage(name, message) {
    report.stages.push({ name, message, at: new Date().toISOString() });
    console.log(name + ": " + message);
}

async function adminRequest(path, data, { method = data ? "POST" : "GET", cookie = adminSession, form = null } = {}) {
    return fetch(adminOrigin + "/api/" + path, {
        method, redirect: "manual", signal: AbortSignal.timeout(30_000),
        headers: {
            ...(data || form ? { Origin: adminOrigin } : {}),
            ...(form ? { "Content-Type": "application/x-www-form-urlencoded" }
                : data ? { "Content-Type": "application/json" } : {}),
            ...(cookie ? { Cookie: cookie } : {}),
        },
        ...(form ? { body: new URLSearchParams(form).toString() }
            : data ? { body: JSON.stringify(data) } : {}),
    });
}

async function adminJson(path, data, options) {
    const response = await adminRequest(path, data, options);
    const text = await response.text();
    let body;
    try { body = text ? JSON.parse(text) : null; } catch { body = null; }
    if (!response.ok) throw new Error("Admin " + path + " returned " + response.status);
    return body;
}

async function loginAdmin() {
    const response = await adminRequest("session", { account, password }, { cookie: "" });
    const body = await response.json().catch(() => null);
    if (!response.ok || body?.ok !== true) throw new Error("Fixture Admin login failed");
    adminSession = response.headers.getSetCookie().map(value => value.split(";")[0])
        .find(pair => pair.startsWith("mosaic_admin_session="));
    if (!adminSession) throw new Error("Missing fixture Admin session");
}

function parseMcp(result, name) {
    if (result.isError) throw new Error(name + " failed with " + (result.structuredContent?.failureCode || "unknown error"));
    const text = result.content?.[0]?.text;
    if (typeof text !== "string") throw new Error(name + " returned no text content");
    return JSON.parse(text);
}

async function call(client, name, args = {}) {
    try {
        return parseMcp(await client.callTool({ name, arguments: args }), name);
    } catch (error) {
        throw new Error(name + " transport error: " + JSON.stringify({
            message: error?.message, data: error?.data, code: error?.code,
        }).slice(0, 600));
    }
}

async function connect(acceptance, scopes) {
    const client = await acceptance.connect(scopes);
    clients.push(client);
    return client;
}

function manifestYaml(domain, configValue) {
    return ["name: delivery-fixture", "domains:", "  prod: " + domain, "services:", "  - key: web",
        "    source: { type: git-deploykey, branch: main }", "    build: { pack: dockerfile }", "    port: 3100",
        "    healthCheck: /healthz", "env:", "  FIXTURE_CONFIG: { kind: value, default: \"" + configValue + "\" }",
        "  FIXTURE_SECRET: { kind: secret, required: true }", ""].join("\n");
}

async function supplierSubmissions() {
    return fixture.fixture.requestLog.filter(row => row.path === "/api/v1/deploy" && row.method === "POST").length;
}

async function main() {
    if (!existsSync(join(corePackage, "dist/src/main.js")))
        throw Object.assign(new Error("Core is not built; run pnpm --filter @mosaic-base/core build"), { code: "BUILD_MISSING" });
    if (!existsSync(join(adminPackage, ".next/standalone/packages/mosaic-admin/server.js")))
        throw Object.assign(new Error("Admin is not built; run pnpm --filter @mosaic-base/admin build"), { code: "BUILD_MISSING" });
    if (!existsSync(join(root, "packages/portal/dist/server.js")))
        throw Object.assign(new Error("Portal is not built; run pnpm --filter @mosaic-base/portal build"), { code: "BUILD_MISSING" });

    fixture = createDeliveryFixture({ coolifyToken: syntheticSecret(), forgeToken: syntheticSecret() });
    copy(join(corePackage, "dist"), join(coreDir, "dist"));
    copy(join(corePackage, "package.json"), join(coreDir, "package.json"));
    symlinkSync(join(corePackage, "node_modules"), join(coreDir, "node_modules"), "dir");
    copy(join(adminPackage, ".next/standalone"), adminDir);
    const nextDir = join(adminDir, "packages/mosaic-admin");
    copy(join(adminPackage, ".next/static"), join(nextDir, ".next/static"));

    const internalCallSecret = syntheticSecret();
    const corePort = await reservePort();
    const adminPort = await reservePort();
    const portalPort = await reservePort();
    const api = "http://127.0.0.1:" + corePort + "/api";
    adminOrigin = "http://127.0.0.1:" + adminPort;
    portalOrigin = "http://127.0.0.1:" + portalPort;
    const domain = "delivery.127.0.0.1.nip.io";

    const core = start("dist/src/main.js", coreDir, {
        NODE_ENV: "development", NODE_PATH: join(root, "node_modules"), MOSAIC_ADMIN_PUBLIC_URL: adminOrigin,
        APP_PORT: String(corePort), APP_LISTEN_HOST: "127.0.0.1", DATABASE_PROVIDER: "sqlite", SQLITE_DATABASE_PATH: database,
        DB_SYNCHRONIZE: "false", DB_LOGGING: "false", CACHE_PROVIDER: "memory", AUTH_STATE_PROVIDER: "database", STORAGE_PROVIDER: "local",
        STORAGE_DATA_DIR: join(fixtureDir, "media"), LOG_DIR: join(fixtureDir, "logs"), UPLOAD_TEMP_PATH: join(fixtureDir, "uploads"),
        JWT_SECRET: secretKey(), CLIENT_USER_JWT_SECRET: secretKey(), CRYPTO_SECRET: secretKey(),
        SERVICE_TOKEN_SECRET: secretKey(), AUTH_SECRET_ENCRYPTION_KEY: secretKey(), AUTH_IDENTIFIER_LOOKUP_KEY: secretKey(),
        MOSAIC_PREVIEW_SECRET: secretKey(), MOSAIC_INTERNAL_CALL_SECRET: internalCallSecret, BACKUP_ENABLED: "false", TEST_MODE: "false",
        MOSAIC_PORTAL_PUBLIC_URL: portalOrigin, MOSAIC_API_URL: api, SITE_PUBLIC_URL: portalOrigin,
        REMOTE_ENDPOINT_DEVELOPMENT_HTTP: "true",
    }, "core");
    const admin = start("server.js", nextDir, {
        NODE_ENV: "production", HOSTNAME: "127.0.0.1", PORT: String(adminPort), MOSAIC_API_URL: api, MOSAIC_ADMIN_PUBLIC_URL: adminOrigin,
        MOSAIC_PORTAL_PUBLIC_URL: portalOrigin,
    }, "admin");
    await Promise.all([ready(api + "/setup/status", core, "Core"), ready(adminOrigin + "/api/setup/status", admin, "Admin")]);

    const { createPortal } = await import("../packages/portal/dist/server.js");
    const portal = createPortal({
        apiBaseUrl: api, zoneTtlMs: 0, directoryHeaders: { "X-Mosaic-Internal-Secret": internalCallSecret },
        render(_request, response) { response.end("delivery fixture portal"); },
    });
    portal.listen(portalPort, "127.0.0.1");
    listeners.push(portal);
    await once(portal, "listening");

    password = randomBytes(20).toString("hex") + "-Aa!";
    const initialized = await adminJson("setup", { account, password, siteName: "Delivery fixture", fullName: "Fixture owner" }, { cookie: "" });
    assert.equal(initialized.ok, true);
    await loginAdmin();

    const SQLite = requireCore("better-sqlite3");
    const db = new SQLite(database);
    const userId = String(db.prepare("SELECT id FROM op_sys_user WHERE account = ?").get(account).id);
    db.close();

    const target = await adminJson("deploy/targets", {
        name: "delivery-fixture", driverKey: "coolify-api", baseUrl: await fixture.coolifyOrigin,
        credentialToken: fixture.coolifyToken, cloudConfirmed: false,
        driverConfig: { projectUuid: "fixture-project", serverUuid: "fixture-server" },
    });
    const targetId = String(target.targetId);
    assert(targetId.length > 0);

    const connection = await adminJson("deploy/repositories/connections", {
        name: "delivery-forge", provider: "gitea", baseUrl: await fixture.forgeOrigin, credentialToken: fixture.forgeToken,
        namespaces: ["fixture-org"], operatorIds: [userId],
    });
    const repository = await adminJson("deploy/repositories/connections/" + connection.id + "/bind", { remoteId: "101" });
    const repositoryId = repository.id;
    assert.match(repositoryId, /^[a-f0-9-]{36}$/);

    const firstSha = fixture.commit(manifestYaml(domain, "baseline"), {
        business: { config: "baseline" },
        routes: [/^\/delivery-fixture$/, /^\/delivery-fixture\/reports$/],
    });
    evidence.firstSha = firstSha;
    evidence.repositoryId = repositoryId;
    evidence.targetId = targetId;

    // Disposable synthetic instance only: the helper submits Consent itself. No real
    // account holder takes part, so this is not evidence of user consent.
    const acceptance = deploymentMcpAcceptance({ portal: portalOrigin, admin: adminOrigin, account, password, clientName });
    await acceptance.login();
    const operator = await connect(acceptance, ["platform:deploy:read", "platform:deploy:write"]);
    const context = { operator, targetId, domain };

    if (selected("1.2")) await stageBaseline(context);
    if (selected("5.2")) await stageConfigurationAndRoutes(context);
    if (selected("5.3")) await stageRecovery(context);
    report.finishedAt = new Date().toISOString();
    writeFileSync(join(fixtureDir, "evidence.json"), JSON.stringify({ report, evidence }, null, 2), { mode: 0o600 });
    writeFileSync(evidenceFile, JSON.stringify({ report, evidence }, null, 2), { mode: 0o600 });
    console.log("\nApplication delivery local acceptance passed");
    console.log("evidence: " + evidenceFile);
}

async function stageBaseline({ operator, targetId, domain }) {
    stage("1.2", "Admin re-sync baseline then MCP publishes the new digest on the same appId/env/target");

    const preview = await call(operator, "deploy_preview_application", { repositoryId: evidence.repositoryId, branch: "main" });
    assert.equal(preview.commitSha, evidence.firstSha);
    evidence.firstDigest = preview.manifestDigest;

    const registered = await call(operator, "deploy_register_application", { repositoryId: evidence.repositoryId, branch: "main", expectedCommitSha: evidence.firstSha });
    appId = String(registered.appId);
    evidence.appId = appId;

    await call(operator, "deploy_grant_repository_target", { repositoryId: evidence.repositoryId, targetId });

    const releaseSha = fixture.commit(manifestYaml(domain, "release-2"), { business: { config: "release-2" } });
    evidence.releaseSha = releaseSha;

    const syncedByAdmin = await adminJson("deploy/apps/" + appId + "/manifest", { manifestYaml: manifestYaml(domain, "release-2") }, { method: "PUT" });
    assert(syncedByAdmin && syncedByAdmin.manifestDigest);

    const secondPreview = await call(operator, "deploy_preview_application", { repositoryId: evidence.repositoryId, branch: "main" });
    assert.equal(secondPreview.commitSha, releaseSha);

    const listed = (await call(operator, "deploy_list_applications")).find(item => String(item.appId) === appId);
    assert(listed, "registered application is visible");
    if (listed.manifestDigest !== secondPreview.manifestDigest) {
        const synced = await call(operator, "deploy_sync_application", {
            appId, expectedCommitSha: releaseSha, expectedManifestDigest: listed.manifestDigest,
        });
        assert.equal(synced.manifestDigest, secondPreview.manifestDigest);
        assert.equal(synced.commitSha, releaseSha);
        assert.equal(String(synced.appId), appId);
    }

    let rejected = false;
    try {
        await call(operator, "deploy_trigger_deployment", {
            commandId: randomUUID(), appId, envName, targetId, manifestDigest: secondPreview.manifestDigest, expectedCommitSha: releaseSha,
        });
    } catch { rejected = true; }
    assert(rejected, "missing secret must reject the trigger before supplier submission");
    assert.equal(await supplierSubmissions(), 0);
    stage("1.2", "missing-secret rejection confirmed with no supplier submission");
}

async function stageConfigurationAndRoutes({ operator, targetId, domain }) {
    stage("5.2", "non-secret configuration and newly enrolled secret drive the business result; Portal route waits for Admin approval");
    if (!appId) throw new Error("stage 5.2 requires stage 1.2");

    const enrollment = await call(operator, "deploy_start_application_secret_enrollment", { appId, envName, key: "FIXTURE_SECRET" });
    const enrollmentId = String(enrollment.enrollmentId);
    assert.match(enrollmentId, /^[a-f0-9-]{36}$/);
    evidence.enrollmentId = enrollmentId;

    const enrollmentPath = String(enrollment.enrollmentUrl).replace(adminOrigin, "");
    assert.match(enrollmentPath, /^\/api\/deploy\/application-secret-enrollments\/[A-Za-z0-9_-]{43}$/);

    const enrolledSecret = syntheticSecret();
    const form = await adminRequest(enrollmentPath.slice(5));
    assert.equal(form.status, 200);
    assert.equal(form.headers.get("cache-control"), "no-store");
    const html = await form.text();
    const csrf = /name="csrfToken" value="([A-Za-z0-9_-]{43})"/.exec(html)?.[1];
    assert(csrf, "enrollment form carries a CSRF token");
    const submitted = await adminRequest(enrollmentPath.slice(5), null, { method: "POST",
        form: { csrfToken: csrf, credential: enrolledSecret } });
    assert.equal(submitted.status, 303);
    await waitFor(async () => (await call(operator, "deploy_get_application_secret_enrollment", { enrollmentId })).state === "completed",
        { timeoutMs: 20_000, label: "secret enrollment completion" });
    fixture.enrolledSecret = enrolledSecret;
    assert.equal((await call(operator, "deploy_get_application_secret_enrollment", { enrollmentId })).state, "completed");

    const before = await call(operator, "deploy_get_environment_configuration", { appId, envName });
    const updated = await call(operator, "deploy_update_environment_configuration", {
        appId, envName, manifestDigest: before.manifestDigest, expectedConfigRevision: before.configRevision,
        overrides: { FIXTURE_CONFIG: "acceptance-config" },
    });
    assert.equal(updated.values.find(item => item.key === "FIXTURE_CONFIG")?.source, "override");
    evidence.configuration = { before: before.configRevision, after: updated.configRevision };

    const preview = await call(operator, "deploy_preview_application", { repositoryId: evidence.repositoryId, branch: "main" });
    const deployed = await call(operator, "deploy_trigger_deployment", {
        commandId: randomUUID(), appId, envName, targetId, manifestDigest: preview.manifestDigest, expectedCommitSha: preview.commitSha,
    });
    assert.equal(String(deployed.appId), appId);
    assert.equal(deployed.expectedCommitSha, preview.commitSha);
    assert.equal(deployed.manifestDigest, preview.manifestDigest);
    evidence.deployed = { deploymentId: String(deployed.deploymentId), commandId: deployed.commandId };

    const settled = await waitFor(async () => {
        const current = await call(operator, "deploy_get_deployment", { deploymentId: String(deployed.deploymentId) });
        return ["healthy", "failed", "unknown"].includes(current.attemptPhase) ? current : null;
    }, { timeoutMs: 90_000, label: "deployment settlement" });
    assert.equal(settled.attemptPhase, "healthy");
    assert.equal(settled.sourceRevision, preview.commitSha);
    assert.equal(settled.sourceFailureCode, null);

    const status = await call(operator, "deploy_get_application_status", { appId, envName, targetId });
    const group = status.environments.find(item => item.targetId === targetId);
    assert(group?.portalRoutes, "Portal route projection exists");
    assert(["pending", "waiting", "active"].includes(group.portalRoutes.state));
    evidence.routeBeforeApproval = { state: group.portalRoutes.state, candidate: group.portalRoutes.candidate?.paths ?? [] };

    const integration = await adminJson("deploy/apps/" + appId + "/integration");
    const row = Array.isArray(integration) ? integration.find(item => item.envName === envName) : null;
    assert(row, "integration row exists for the environment");
    assert.equal(row.state, "pending", "a first deployment waits for Admin approval");

    const approval = await adminJson("deploy/apps/" + appId + "/integration/approve", { envName, deploymentId: row.approvalDeploymentId });
    assert.equal(approval.state, "approved");
    const declarationKey = "deploy-" + createHash("sha256").update(JSON.stringify([appId, envName])).digest("hex").slice(0, 40);
    const active = await waitFor(async () => {
        const declaration = await adminJson("application-declarations/" + declarationKey);
        return declaration.state === "pending" && declaration.candidate ? declaration : null;
    }, { timeoutMs: 30_000, label: "runtime route candidate" });
    const approved = await adminJson("application-declarations/" + declarationKey + "/approve", {
        expectedServiceId: active.serviceId, expectedRevision: active.serviceRevision,
        expectedSourceRevision: active.sourceRevision, expectedDeploymentAttempt: active.deploymentAttempt,
        expectedFingerprint: active.candidate.integrationFingerprint, grants: [],
    });
    assert.equal(approved.state, "active");
    evidence.routeApproval = { key: declarationKey, serviceId: active.serviceId, fingerprint: active.candidate.integrationFingerprint };

    const after = await call(operator, "deploy_get_application_status", { appId, envName, targetId });
    const afterGroup = after.environments.find(item => item.targetId === targetId);
    assert.equal(afterGroup.portalRoutes.state, "active");
    assert.equal(afterGroup.currentRunning.state, "verified");
    assert.equal(afterGroup.currentRunning.sourceRevision, preview.commitSha);
    assert.deepEqual(afterGroup.portalRoutes.candidate.paths.sort(), ["/delivery-fixture", "/delivery-fixture/reports"]);
    evidence.routeAfterApproval = { state: afterGroup.portalRoutes.state, running: afterGroup.currentRunning.state,
        sourceRevision: afterGroup.currentRunning.sourceRevision, runningDeploymentId: afterGroup.portalRoutes.runningDeploymentId,
        approvedPaths: afterGroup.portalRoutes.candidate.paths.sort() };

    const business = await fetch((await fixture.applicationOrigin) + "/delivery-fixture/reports").then(response => response.json());
    assert.equal(business.config, "acceptance-config");
    assert.equal(business.secretOk, true);
    evidence.business = { config: business.config, secretOk: business.secretOk, version: business.version };

    // Runtime route change: publish a release whose v2 declaration adds one page entry.
    const routeSha = fixture.commit(manifestYaml(domain, "route-change"), {
        routes: [/^\/delivery-fixture$/, /^\/delivery-fixture\/reports$/, /^\/delivery-fixture\/settings$/],
        entries: [{ id: "home", type: "page", pathPattern: "/delivery-fixture" },
            { id: "reports", type: "page", pathPattern: "/delivery-fixture/reports" },
            { id: "settings", type: "page", pathPattern: "/delivery-fixture/settings" }],
    });
    evidence.routeChangeSha = routeSha;
    const syncedRoute = await call(operator, "deploy_sync_application", {
        appId, expectedCommitSha: routeSha,
        expectedManifestDigest: (await call(operator, "deploy_list_applications")).find(item => String(item.appId) === appId).manifestDigest,
    });
    assert.equal(syncedRoute.commitSha, routeSha);
    const routePreview = await call(operator, "deploy_preview_application", { repositoryId: evidence.repositoryId, branch: "main" });
    assert.equal(routePreview.commitSha, routeSha);

    const beforeRouteStatus = await call(operator, "deploy_get_application_status", { appId, envName, targetId });
    const beforeRouteGroup = beforeRouteStatus.environments.find(item => item.targetId === targetId);
    assert.equal(beforeRouteGroup.portalRoutes.state, "active");
    const routeDeployed = await call(operator, "deploy_trigger_deployment", {
        commandId: randomUUID(), appId, envName, targetId, manifestDigest: routePreview.manifestDigest, expectedCommitSha: routeSha,
    });
    await waitFor(async () => {
        const current = await call(operator, "deploy_get_deployment", { deploymentId: String(routeDeployed.deploymentId) });
        return ["healthy", "failed", "unknown"].includes(current.attemptPhase) ? current : null;
    }, { timeoutMs: 90_000, label: "route-change settlement" });
    const changed = await waitFor(async () => {
        const status = await call(operator, "deploy_get_application_status", { appId, envName, targetId });
        const group = status.environments.find(item => item.targetId === targetId);
        return group?.portalRoutes?.state === "pending" ? group : null;
    }, { timeoutMs: 60_000, label: "route-change candidate" });
    assert.deepEqual(changed.portalRoutes.candidate.paths.sort(),
        ["/delivery-fixture", "/delivery-fixture/reports", "/delivery-fixture/settings"]);
    evidence.routeChange = { state: changed.portalRoutes.state, candidatePaths: changed.portalRoutes.candidate.paths.sort(),
        deploymentId: String(routeDeployed.deploymentId) };

    const routeCandidate = await waitFor(async () => {
        const declaration = await adminJson("application-declarations/" + evidence.routeApproval.key);
        return declaration.state === "pending" && declaration.candidate ? declaration : null;
    }, { timeoutMs: 30_000, label: "changed route candidate" });
    const routeApproved = await adminJson("application-declarations/" + evidence.routeApproval.key + "/approve", {
        expectedServiceId: routeCandidate.serviceId, expectedRevision: routeCandidate.serviceRevision,
        expectedSourceRevision: routeCandidate.sourceRevision, expectedDeploymentAttempt: routeCandidate.deploymentAttempt,
        expectedFingerprint: routeCandidate.candidate.integrationFingerprint, grants: [],
    });
    assert.equal(routeApproved.state, "active");

    const finalRoutes = await call(operator, "deploy_get_application_status", { appId, envName, targetId });
    const finalGroup = finalRoutes.environments.find(item => item.targetId === targetId);
    assert.equal(finalGroup.portalRoutes.state, "active");
    assert(finalGroup.portalRoutes.candidate.paths.includes("/delivery-fixture/settings"));
    assert(finalGroup.portalRoutes.approved.paths.includes("/delivery-fixture/settings"));
    const settings = await fetch((await fixture.applicationOrigin) + "/delivery-fixture/settings").then(response => response.json());
    assert.equal(settings.app, "delivery-fixture");
    evidence.routeChange.approvedPaths = finalGroup.portalRoutes.approved.paths.sort();
    stage("5.2", "runtime route change produced a new candidate that waits for Admin approval");
    stage("5.2", "configuration and secret took effect, route approved by Admin, running source verified");
}

async function stageRecovery({ operator, targetId }) {
    stage("5.3", "lost trigger response is recovered by the original commandId; broken build is repaired by a new command");
    if (!appId) throw new Error("stage 5.3 requires stage 1.2");

    const preview = await call(operator, "deploy_preview_application", { repositoryId: evidence.repositoryId, branch: "main" });
    const commandId = randomUUID();
    evidence.lostCommandId = commandId;

    const raw = await operator.callTool({ name: "deploy_trigger_deployment", arguments: {
        commandId, appId, envName, targetId, manifestDigest: preview.manifestDigest, expectedCommitSha: preview.commitSha,
    } });
    const submitted = parseMcp(raw, "deploy_trigger_deployment");
    assert.equal(String(submitted.appId), appId);
    // The response is dropped here on purpose: recovery must rely on the original commandId only.
    const recovered = await call(operator, "deploy_get_deployment", { commandId });
    assert.equal(String(recovered.deploymentId), String(submitted.deploymentId));
    assert.equal(recovered.commandId, commandId);
    // The replay must settle the in-flight slot first; a same-command retry never resubmits.
    const settledCommand = await waitFor(async () => {
        const current = await call(operator, "deploy_get_deployment", { commandId });
        return ["healthy", "failed", "unknown"].includes(current.attemptPhase) ? current : null;
    }, { timeoutMs: 90_000, label: "lost-response deployment settlement" });
    const duplicate = await operator.callTool({ name: "deploy_trigger_deployment", arguments: {
        commandId, appId, envName, targetId, manifestDigest: preview.manifestDigest, expectedCommitSha: preview.commitSha,
    } });
    const duplicateBody = parseMcp(duplicate, "deploy_trigger_deployment replay");
    assert.equal(String(duplicateBody.deploymentId), String(submitted.deploymentId), "same commandId must map to one record");
    evidence.recoveredDeploymentId = String(recovered.deploymentId);
    evidence.recoveredPhase = settledCommand.attemptPhase;
    evidence.commandReplay = "same-commandId returned the original deployment";

    let rejected = false;
    try {
        await call(operator, "deploy_trigger_deployment", {
            commandId: randomUUID(), appId, envName, targetId, manifestDigest: preview.manifestDigest, expectedCommitSha: "b".repeat(40),
        });
    } catch { rejected = true; }
    assert(rejected, "wrong SHA must be rejected");

    fixture.breakNextBuild();
    const failedCommand = randomUUID();
    const failed = await call(operator, "deploy_trigger_deployment", {
        commandId: failedCommand, appId, envName, targetId, manifestDigest: preview.manifestDigest, expectedCommitSha: preview.commitSha,
    });
    const failedSettled = await waitFor(async () => {
        const current = await call(operator, "deploy_get_deployment", { deploymentId: String(failed.deploymentId) });
        return ["failed", "unknown", "healthy"].includes(current.attemptPhase) ? current : null;
    }, { timeoutMs: 90_000, label: "failed build settlement" });
    assert.equal(failedSettled.attemptPhase, "failed");
    evidence.failedDeploymentId = String(failed.deploymentId);

    const status = await call(operator, "deploy_get_application_status", { appId, envName, targetId });
    const group = status.environments.find(item => item.targetId === targetId);
    assert.equal(String(group.latestAttempt.deploymentId), String(failed.deploymentId));
    assert(group.latestHealthy, "previous healthy attempt is retained");
    evidence.afterFailure = { latestAttempt: group.latestAttempt.attemptPhase, latestHealthy: String(group.latestHealthy.deploymentId),
        currentRunning: group.currentRunning.state };

    const repaired = await call(operator, "deploy_trigger_deployment", {
        commandId: randomUUID(), appId, envName, targetId, manifestDigest: preview.manifestDigest, expectedCommitSha: preview.commitSha,
    });
    const repairedSettled = await waitFor(async () => {
        const current = await call(operator, "deploy_get_deployment", { deploymentId: String(repaired.deploymentId) });
        return ["healthy", "failed", "unknown"].includes(current.attemptPhase) ? current : null;
    }, { timeoutMs: 90_000, label: "repaired build settlement" });
    assert.equal(repairedSettled.attemptPhase, "healthy");
    assert.equal(repairedSettled.sourceRevision, preview.commitSha);

    const final = await call(operator, "deploy_get_application_status", { appId, envName, targetId });
    const finalGroup = final.environments.find(item => item.targetId === targetId);
    assert.equal(finalGroup.latestAttempt.attemptPhase, "healthy");
    assert.equal(finalGroup.currentRunning.state, "verified");
    assert.equal(finalGroup.currentRunning.sourceRevision, preview.commitSha);
    evidence.repairedDeploymentId = String(repaired.deploymentId);
    stage("5.3", "commandId recovery, wrong-SHA rejection, failed build retention and repaired redeploy verified");
}

let exitCode = 0;
try {
    await main();
} catch (error) {
    exitCode = error?.code === "BUILD_MISSING" ? 2 : 1;
    console.error("Application delivery local acceptance failed: " + (error?.message ?? "unknown error"));
    if (fixture) console.error("supplier request count: " + fixture.fixture.requestLog.length);
    console.error("fixture diagnostics: " + fixtureDir);
} finally {
    await Promise.allSettled(clients.map(client => client.close()));
    for (const server of listeners) await new Promise(resolve => server.close(resolve));
    await fixture?.close();
    await Promise.all(children.map(async child => {
        if (child.exitCode !== null || child.signalCode !== null) return;
        child.kill();
        await once(child, "close");
    }));
    if (exitCode === 0) {
        try { rmSync(fixtureDir, { recursive: true, force: true }); } catch { /* keep diagnostics */ }
    }
    process.exitCode = exitCode;
}
