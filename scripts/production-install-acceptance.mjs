import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { createServer as httpsServer, request as httpsRequest } from 'node:https';
import { request as httpRequest } from 'node:http';
import { Readable } from 'node:stream';
import { existsSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { provisionProductionStorage } from './lib/storage-production-cases.mjs';
import { runContentProductionCases } from './lib/content-production-cases.mjs';
import { runConfigurationProductionCases } from './lib/configuration-production-cases.mjs';
import { externalProductionOverlay, runExternalProductionCases } from './lib/external-production-cases.mjs';
import { activate, baseline, declarations, integrate } from './lib/declaration-acceptance.mjs';
import { runAdminSessionProductionCases } from './lib/admin-session-production-cases.mjs';
import { runApplicationOperationsProductionCases } from './lib/application-operations-production-cases.mjs';
const root = resolve(import.meta.dirname, "..");
const state = JSON.parse(readFileSync(process.argv[2], "utf8"));
const splitDefaultSite = /^  default-site:$/m.test(readFileSync(join(state.context, 'docker-compose.cms.yml'), 'utf8'));
const defaultRoles = ['core', 'portal', 'admin', ...(splitDefaultSite ? ['default-site'] : [])];
const acceptanceScriptHashes=Object.fromEntries(['scripts/production-install-acceptance.mjs','scripts/lib/storage-production-cases.mjs','scripts/lib/content-production-cases.mjs','scripts/lib/configuration-production-cases.mjs','scripts/lib/external-production-cases.mjs','scripts/lib/admin-session-production-cases.mjs','scripts/lib/application-operations-production-cases.mjs',...(state.externalApplications?['scripts/external-application-images.mjs']:[])].map(path=>[path,createHash('sha256').update(readFileSync(join(root,path))).digest('hex')]));
assert(
    existsSync(join(state.artifacts, "build-complete.json")),
    "Finish the selected application images first.",
);
const artifacts = mkdtempSync(join(state.artifacts, "install-"));
process.umask(0o077);
console.log("INSTALL_ARTIFACTS " + artifacts);
const safeEnv = Object.fromEntries(
    ["PATH", "HOME", "TMPDIR", "LANG", "DOCKER_HOST", "DOCKER_CONTEXT"]
        .filter((key) => process.env[key])
        .map((key) => [key, process.env[key]]),
);
const secret = () => randomBytes(32).toString("base64");
const required = [
    ...(state.withRedis ? ["REDIS_PASSWORD"] : []),
    "JWT_SECRET",
    "CLIENT_USER_JWT_SECRET",
    "CRYPTO_SECRET",
    "SERVICE_TOKEN_SECRET",
    "MOSAIC_INTERNAL_CALL_SECRET",
    "AUTH_SECRET_ENCRYPTION_KEY",
    "AUTH_IDENTIFIER_LOOKUP_KEY",
    "MOSAIC_PREVIEW_SECRET",
];
const env = {
    ...safeEnv,
    ...Object.fromEntries(required.map((key) => [key, secret()])),
};
const values = required.map((key) => env[key]);
const redact = (text) =>
    values.reduce(
        (result, value) => result.replaceAll(value, "[REDACTED]"),
        String(text),
    );
const freePort = () =>
    new Promise((resolve) => {
        const server = createServer();
        server.listen(0, "127.0.0.1", () => {
            const port = server.address().port;
            server.close(() => resolve(port));
        });
    });
const [portalPort, adminPort] = await Promise.all([freePort(), freePort()]);
const certificate = join(artifacts, 'localhost.crt'), privateKey = join(artifacts, 'localhost.key');
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', privateKey, '-out', certificate, '-days', '1', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1'], { stdio: 'ignore' });
async function tlsIngress(targetPort) {
    const server = httpsServer({ key: readFileSync(privateKey), cert: readFileSync(certificate) }, (req, res) => {
        const outgoing = httpRequest({ hostname: '127.0.0.1', port: targetPort, path: req.url, method: req.method, headers: { ...req.headers, 'x-forwarded-proto': 'https' } }, response => {
            res.writeHead(response.statusCode, response.headers); response.pipe(res);
        });
        outgoing.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end(); }); req.pipe(outgoing);
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    return { server, origin: 'https://localhost:' + server.address().port };
}
const portalIngress = await tlsIngress(portalPort), adminIngress = await tlsIngress(adminPort);
const portalOrigin = portalIngress.origin, origin = adminIngress.origin;
// Trust only this test's generated certificate, without disabling TLS verification globally.
const fetch = (url, options = {}) => new Promise((yes, no) => {
    const request = httpsRequest(url, { method: options.method || 'GET', headers: options.headers, ca: readFileSync(certificate) }, response => {
        yes(new Response(Readable.toWeb(response), { status: response.statusCode, headers: Object.entries(response.headers).flatMap(([key, value]) => Array.isArray(value) ? value.map(item => [key, item]) : [[key, value]]) }));
    }); request.on('error', no); request.end(options.body);
});
Object.assign(env, {
    MOSAIC_BIND_HOST: "127.0.0.1",
    MOSAIC_PORTAL_PORT: String(portalPort),
    MOSAIC_ADMIN_PORT: String(adminPort),
    MOSAIC_ADMIN_PUBLIC_URL: origin,
    MOSAIC_PORTAL_PUBLIC_URL: portalOrigin,
    SITE_DOMAIN: origin,
    SITE_PUBLIC_URL: portalOrigin,
    MOSAIC_AUTH_PUBLIC_ORIGIN: portalOrigin,
});
const project = "mosaic-install-" + randomUUID().slice(0, 8);
let storageEnabled = false;
const overrides = join(artifacts, "runtime.override.json");
const externalOverlay = externalProductionOverlay({ external: state.externalApplications, root, masterSecret: env.SERVICE_TOKEN_SECRET, values });
if (state.externalApplications || state.withNotes) Object.assign(env, { MOSAIC_MF_EXTENSIONS: "true", MOSAIC_MF_NODE_EXTENSIONS: "true" });
writeFileSync(
    overrides,
    JSON.stringify(
        {
            ...externalOverlay,
            services: Object.fromEntries(
                [...[...defaultRoles, ...(state.withNotes ? ["notes"] : []), ...(state.withRedis ? ["cache"] : [])].map((target) => [
                    target === 'cache' ? 'redis' : target,
                    { image: state.imagePrefix + "-" + target + ":local" },
                ]), ...Object.entries(externalOverlay.services || {})],
            ),
        },
        null,
        2,
    ),
);
const base = [
    "compose",
    "--project-name",
    project,
    "--env-file",
    "/dev/null",
    "-f",
    join(state.context, "docker-compose.cms.yml"),
    ...(state.withRedis ? ["-f", join(state.context, "examples", "docker-compose.redis.yml")] : []),
    ...(state.withNotes ? ["-f", join(state.context, "docker-compose.notes.yml")] : []),
    "-f",
    overrides,
];
const run = (args, { input, allowFailure = false } = {}) =>
    new Promise((yes, no) => {
        const child = spawn("docker", args, {
            env,
            stdio: ["pipe", "pipe", "pipe"],
        });
        let stdout = "",
            stderr = "";
        child.stdout.on("data", (data) => (stdout += data));
        child.stderr.on("data", (data) => (stderr += data));
        child.once("error", no);
        child.once("exit", (code) => {
            if (code === 0 || allowFailure) yes({ stdout, stderr, code });
            else
                no(
                    Error(
                        redact(
                            "Docker command failed (" +
                                code +
                                "): " +
                                stderr.slice(-1800),
                        ),
                    ),
                );
        });
        child.stdin.end(input);
    });
const compose = (args, options) => run([...(storageEnabled ? [...base.slice(0, -2), '-f', join(state.context, 'examples', 'docker-compose.storage.yml'), ...base.slice(-2)] : base), ...args], options);
async function enableStorage() {
    for (const key of ['MOSAIC_STORAGE_SECRET_ENCRYPTION_KEY', 'MOSAIC_S3_ACCESS_KEY_ID', 'MOSAIC_S3_SECRET_ACCESS_KEY']) { env[key] = key === 'MOSAIC_S3_ACCESS_KEY_ID' ? randomBytes(16).toString('hex') : secret(); values.push(env[key]); }
    // Keys supplied only through process environment. Core intentionally receives no bootstrap
    // IAM credentials after its Local bootstrap; RustFS retains its own generated credentials.
    const overlay = JSON.parse(readFileSync(overrides, 'utf8'));
    overlay.services.rustfs = { image: state.imagePrefix + '-rustfs:local', ports: ['127.0.0.1::9000'] };
    overlay.services.core.environment = { STORAGE_PROVIDER: 'rustfs', MOSAIC_S3_ACCESS_KEY_ID: '', MOSAIC_S3_SECRET_ACCESS_KEY: '', MOSAIC_S3_CREATE_BUCKET: 'false' };
    writeFileSync(overrides, JSON.stringify(overlay)); storageEnabled = true;
    await compose(['up', '-d', '--no-build', '--wait', '--wait-timeout', '180']);
}
const requireAdmin = createRequire(
    join(root, "packages/mosaic-admin/package.json"),
);
const requireApi = createRequire(
    join(root, "packages/core/package.json"),
);
const { chromium } = requireAdmin("@playwright/test");
const checks = [];
const debugConnections = [];
const check = async (name, action) => {
    await action();
    checks.push(name);
    console.log("PASS " + name);
};
let browser,
    success = false;
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
try {
    await check('default Compose declares the expected application services and private PostgreSQL', async () => {
        const result = await run(['compose', '--env-file', '/dev/null', '-f', join(state.context, 'docker-compose.cms.yml'), 'config', '--services']);
        assert.deepEqual(result.stdout.trim().split('\n').sort(), [...defaultRoles, 'postgres'].sort());
    });
    const missing = await new Promise((yes, no) => {
        const child = spawn("docker", [...base, "config", "--quiet"], {
            env: safeEnv,
            stdio: ["ignore", "pipe", "pipe"],
        });
        let error = "";
        child.stderr.on("data", (data) => (error += data));
        child.once("error", no);
        child.once("exit", (code) => yes({ code, error }));
    });
    await check(
        "missing production configuration fails with key names before creating containers",
        async () => {
            assert.notEqual(missing.code, 0);
            assert.match(missing.error, /Set |required|missing/i);
        },
    );
    if (state.withRedis) await check('patched cache image runs without root and retains distribution notices', async () => {
        const image = state.imagePrefix + '-cache:local';
        const identity = await run(['run', '--rm', '--network', 'none', '--entrypoint', 'id', image, '-u']);
        assert.equal(identity.code, 0);
        assert(Number(identity.stdout.trim()) > 0);
        const notices = await run(['run', '--rm', '--network', 'none', '--entrypoint', 'sh', image, '-c',
            'test -s /app/LICENSE && test -s /app/THIRD_PARTY_NOTICES.md && test -s /app/licenses/redis-7.4.11/LICENSE.txt']);
        assert.equal(notices.code, 0);
    });
    for (const target of [...defaultRoles, ...(state.withNotes ? ["notes"] : [])]) {
        const image = state.imagePrefix + "-" + target + ":local";
        const verify = `const fs=require('node:fs');if(process.getuid()===0)throw Error('Root runtime');const root='/app';let bad=[];function walk(path){for(const entry of fs.readdirSync(path,{withFileTypes:true})){if(entry.isSymbolicLink())continue;const p=path+'/'+entry.name;if(entry.name==='node_modules'||entry.name==='.next')continue;if(entry.name.startsWith('.env')||entry.name.includes('context-private')||entry.name.endsWith('.sqlite')||entry.name.endsWith('.db'))bad.push(p);if(entry.isDirectory())walk(p);}}walk(root);if(bad.length)throw Error('Private runtime file present');if(!fs.readFileSync(root+'/LICENSE','utf8').includes('Copyright (c) 2026 Morphix'))throw Error('Missing owned license');for(const p of ['THIRD_PARTY_NOTICES.md','packages/mosaic-admin/src/components/ui/LICENSE.md','packages/mosaic-admin/vendor/SHADCN_LICENSE.md'])if(!fs.statSync(root+'/'+p).isFile())throw Error('Missing third-party notice');const packages=JSON.parse(fs.readFileSync('/app/runtime-packages.json'));if(!packages.length)throw Error('Missing dependency inventory');const notices=JSON.parse(fs.readFileSync(root+'/third-party/notices.json'));if(!notices.length)throw Error('Missing dependency notices');for(const n of notices)for(const f of n.files)fs.accessSync(root+'/'+f);fs.accessSync(root+'/licenses/redis-7.4.11/LICENSE.txt');if(packages.some(p=>['jest','ts-jest','@nestjs/cli','@nestjs/schematics'].includes(p.name)))throw Error('Orphan build/test tooling shipped');${
            target === "core"
                ? "require('better-sqlite3');require('@mosaic-base/database-config');require('sharp');"
                : target === 'portal' ? `fs.accessSync('dist/main.js');${splitDefaultSite ? "if(packages.some(p=>p.name==='@mosaic-base/default-site'))throw Error('Portal includes the Default Site runtime');" : "require('@mosaic-base/default-site/package.json');"}`
                : target === 'default-site' ? "require('next');fs.accessSync('.next/BUILD_ID');if(fs.existsSync('public/mf'))process.exit(1);"
                : target === 'notes' ? "fs.accessSync('server.mjs');require('node:sqlite');"
                : "require('next');fs.accessSync('server.js');"
        }console.log(JSON.stringify({uid:process.getuid(),packages:packages.length,privateFiles:bad.length}));`;
        await check(
            target +
                " image has non-root runtime, required modules and no local environment/database sentinels",
            async () => {
                const result = await run([
                    "run",
                    "--rm",
                    "--entrypoint",
                    "node",
                    image,
                    "-e",
                    verify,
                ]);
                const data = JSON.parse(result.stdout.trim());
                assert(data.uid > 0);
                assert.equal(data.privateFiles, 0);
            },
        );
    }
    await compose([
        "up",
        "-d",
        "--no-build",
        "--wait",
        "--wait-timeout",
        "180",
    ]);
    const status = async () => {
        const response = await fetch(portalOrigin + "/api/setup/status");
        assert.equal(response.status, 200);
        return (await response.json()).data;
    };
    await check(
        "fresh production Compose is healthy with actual migrations and no installation record",
        async () => {
            const result = await status();
            assert.equal(result.isInitialized, false);
            assert.equal(result.databaseStatus.connected, true);
            assert.equal(result.apiStatus.status, "ok");
            const processes = await compose(["ps", "--format", "json"]);
            writeFileSync(
                join(artifacts, "containers-safe.txt"),
                processes.stdout,
            );
        },
    );
    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({
        ignoreHTTPSErrors: true,
        viewport: { width: 1440, height: 1000 },
        deviceScaleFactor: 4,
    });
    const page = await context.newPage();
    context.on('page', tab => tab.on('websocket', socket => { if (socket.url().includes('47729')) debugConnections.push(socket.url()); }));
    page.on('websocket', socket => { if (socket.url().includes('47729')) debugConnections.push(socket.url()); });
    page.setDefaultTimeout(25000);
    const account = "container_owner",
        password = randomBytes(18).toString("base64url");
    values.push(password);
    const request = async (path, method = "GET", data, expected = 200) => {
        const response = await page.request.fetch(origin + "/api/" + path, {
            method,
            headers: { Origin: origin },
            ...(data === undefined ? {} : { data }),
        });
        assert.equal(
            response.status(),
            expected,
            path + " returned " + response.status(),
        );
        return response.json();
    };
    await page.goto(origin + "/setup");
    await check('production administration does not inject a localhost Harness connection', async () => {
        const html = await page.content();
        assert(!html.includes('47729/ws')); assert(!html.includes('data-harness-script'));
        assert.equal(await page.locator('script[src*="harness"]').count(), 0);
    });
    await page.getByRole("combobox", { name: "界面语言", exact: true }).click();
    await page.getByRole("option", { name: "English", exact: true }).click();
    await page.locator("[name=siteName]").fill("Container default site");
    await page.locator("[name=account]").fill(account);
    await page.locator("[name=password]").fill(password);
    await page.locator("[name=confirmPassword]").fill(password);
    await page
        .getByRole("button", { name: "Create site", exact: true })
        .click();
    await page.waitForURL(origin + "/login");
    await check(
        "empty-volume Setup creates a self-chosen administrator and closes installation",
        async () => {
            assert.equal((await status()).isInitialized, true);
            const again = await page.request.post(origin + "/api/setup", {
                headers: { Origin: origin },
                data: { account: "another_owner", password },
            });
            assert.equal(again.status(), 409);
        },
    );
    await page.locator("[name=account]").fill(account);
    await page.locator("[name=password]").fill(password);
    await check("production failure threshold requires a real calculation proof", async () => {
        for (let i = 0; i < 3; i++) {
            const response = await page.request.post(origin + "/api/session", {
                headers: { Origin: origin }, data: { account, password: "incorrect-password" },
            });
            assert.equal(response.status(), 400);
            assert.equal((await response.json()).protection.challengeRequired, i === 2);
        }
        const response = await page.request.post(origin + "/api/session", {
            headers: { Origin: origin }, data: { account, password },
        });
        assert.equal(response.status(), 400);
        assert.equal((await response.json()).error, "challengeRequired");
    });
    // The page learns the server requirement on submission and computes locally.
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.locator("altcha-widget").waitFor();
    await page.waitForFunction(() => document.querySelector('altcha-widget')?.getState() === 'verified');
    await page.locator('[name=password]').fill(password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.waitForURL(origin + "/");
    await check(
        "real calculation login returns a safe authenticated administrator without fixed test credentials",
        async () => {
            assert.equal((await request("me")).account, account);
            const cookie = (await context.cookies()).find(
                (cookie) => cookie.name === "mosaic_admin_session",
            );
            assert(cookie?.httpOnly);
            assert.equal(cookie.sameSite, "Lax");
        },
    );
    await check('production service probes use configured container addresses and internal authentication', async () => {
        for(let attempt=0;attempt<35;attempt++){
            const statuses=await request('services/status');
            if(defaultRoles.every(role=>statuses.find(row=>row.key===`mosaic-${role}`)?.ok)){
                if (splitDefaultSite) assert.equal(statuses.find(row=>row.key==='mosaic-default-site').baseUrl, 'http://default-site:8184');
                return;
            }
            await delay(1000);
        }
        throw Error('The default stack service probes did not become healthy.');
    });
    await check('the production local adapter reports actual storage health', async()=>{
        const response=await fetch(portalOrigin+'/api/files/health');const body=await response.json();assert.equal(body.code,200);assert.equal(body.data.provider,'local');assert.equal(body.data.healthy,true);
        await compose(['exec', '-T', 'core', 'node', '-e', "if(process.env.MOSAIC_STORAGE_SECRET_ENCRYPTION_KEY)process.exit(1);if(!/^[a-f0-9-]{36}$/.test(require('fs').readFileSync('/data/media/.mosaic-storage-root','utf8').trim()))process.exit(1)"]);
    });
    const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
    const sharp = requireApi("sharp");
    const bytes = await sharp({
        create: {
            width: 48,
            height: 32,
            channels: 3,
            background: { r: 22, g: 163, b: 74 },
        },
    })
        .png()
        .toBuffer();
    const upload = async (name, accessType) => {
        const response = await page.request.post(origin + "/api/media/upload", {
            headers: { Origin: origin },
            multipart: {
                accessType,
                purpose: 'media',
                uploadId: randomUUID(),
                needThumbnail: 'true',
                file: { name, mimeType: "image/png", buffer: bytes },
            },
        });
        assert.equal(response.status(), 200);
        return response.json();
    };
    const publicMedia = await upload("Container public.png", "public"),
        privateMedia = await upload("Container private.png", "private");
    let storageProof;
    if (state.withStorage) storageProof = await provisionProductionStorage({ root, page, origin, portalOrigin, request, fetch, compose, enable: enableStorage, getCredentials: () => ({ accessKeyId: env.MOSAIC_S3_ACCESS_KEY_ID, secretAccessKey: env.MOSAIC_S3_SECRET_ACCESS_KEY }), bytes, check, artifacts });
    await check('production local uploads generate real public and protected thumbnails',async()=>{
        assert(publicMedia.thumbnailUrl);const thumb=await fetch(new URL(publicMedia.thumbnailUrl,portalOrigin));assert.equal(thumb.status,200);const meta=await sharp(Buffer.from(await thumb.arrayBuffer())).metadata();assert.equal(meta.format,'jpeg');assert.equal(meta.width,200);assert.equal(meta.height,200);
        assert.equal(privateMedia.url, ''); assert.equal(privateMedia.thumbnailUrl, undefined); assert(privateMedia.thumbnailContentUrl);
        assert.equal((await fetch(new URL(privateMedia.thumbnailContentUrl,origin))).status,401);
        const protectedThumbnail = await page.request.get(new URL(privateMedia.thumbnailContentUrl,origin).href); assert.equal(protectedThumbnail.status(),200); assert.equal((await sharp(await protectedThumbnail.body()).metadata()).format,'jpeg');
    });
    const category = await request("categories", "POST", {
        name: "Container articles",
        code: "container-articles",
    });
    const article = await request("articles", "POST", {
        commandId: randomUUID(),
        title: "Container published article",
        slug: "container-published",
        language: "en-US",
        categoryId: Number(category.id),
        summary: "Container summary",
        content: `<p>Container published body</p><img src="${publicMedia.url}" alt="Container image">${storageProof ? `<img src="${storageProof.remote.url}" alt="Container remote image">` : ''}`,
        coverImages: [publicMedia.url],
    });
    const articleId = String(article.id);
    await request("articles/" + articleId + "/publish", "POST", { commandId: randomUUID(), expectedRevision: article.editRevision, versionId: article.versionId });
    await check('candidate publication protects referenced originals in the deployed storage locations from deletion', async () => {
        for (const media of [publicMedia, ...(storageProof ? [storageProof.remote] : [])]) {
            const response = await page.request.delete(origin + '/api/media/' + media.id, { headers: { Origin: origin } });
            assert.equal(response.status(), 409);
            assert.equal((await fetch(new URL(media.url, portalOrigin))).status, 200);
        }
    });
    const searchEntryQuery = "i18n/entries?namespace=portal&keyword=blog.searchPlaceholder";
    const { items: messages } = await request(searchEntryQuery);
    const searchWord = messages.find(row => row.key === "blog.searchPlaceholder");
    assert.ok(searchWord, "Setup seeded the public blog search label");
    await request("i18n/entries/" + searchWord.id, "PUT", {
        expectedRevision: searchWord.rowRevision,
        translations: {
            "zh-CN": "容器持久化搜索",
            "en-US": "Container-managed search",
        },
    });
    const siteState = await request("site"), site = siteState.config;
    site.copy["en-US"].name = "Persistent container site";
    site.copy["en-US"].seo.title = "Container SEO";
    site.publicUrl = portalOrigin;
    if (storageProof) site.logoUrl = storageProof.logo.url;
    await request("site", "PUT", { config: site, expectedRevision: siteState.revision });
    await check(
        "production content and real public media reach anonymous SDK/SSR consumers while private media stays protected",
        async () => {
            const response = await fetch(
                portalOrigin + "/en-US/blog/container-published",
            );
            assert.equal(response.status, 200);
            const html = await response.text();
            assert(html.includes("Container published body"));
            assert(html.includes(publicMedia.url));
            const image = await fetch(new URL(publicMedia.url, portalOrigin));
            assert.equal(image.status, 200);
            assert.equal(
                sha(Buffer.from(await image.arrayBuffer())),
                sha(bytes),
            );
            assert.equal(
                (await fetch(new URL('/api/proxy/file/' + encodeURIComponent(privateMedia.fileKey), portalOrigin))).status,
                403,
            );
            assert(
                (
                    await (await fetch(portalOrigin + "/en-US/blog")).text()
                ).includes("Container-managed search"),
            );
            assert(
                (await (await fetch(portalOrigin + "/en-US")).text()).includes(
                    "Persistent container site",
                ),
            );
        },
    );
    await page.goto(origin + "/articles/editor/" + articleId);
    const editor = page.locator(".ProseMirror[contenteditable=true]");
    await editor.focus();
    await editor.press("ControlOrMeta+A");
    await editor.press("Backspace");
    await editor.pressSequentially("Container private draft");
    const [preview] = await Promise.all([
        context.waitForEvent("page"),
        page
            .getByRole("button", { name: "Authorized preview", exact: true })
            .click(),
    ]);
    await preview.waitForURL(
        (url) =>
            url.origin === portalOrigin &&
            url.pathname === "/en-US/preview/" + articleId,
    );
    const persistedDraft=await request('articles/'+articleId);
    assert(persistedDraft.content.includes('Container private draft'),'The current article draft did not persist the edited body');
    await preview.screenshot({path:join(artifacts,'container-draft-preview.png'),fullPage:true});
    await check(
        "same production admin image uses its runtime public origin for a real authorized draft preview",
        async () => {
            await preview
                .getByText("Container private draft", { exact: true })
                .waitFor();
            assert.equal(
                await preview.evaluate(() => window.opener === null),
                true,
            );
            assert(
                !(
                    await (
                        await fetch(
                            portalOrigin + "/en-US/blog/container-published",
                        )
                    ).text()
                ).includes("Container private draft"),
            );
        },
    );
    await check('the Default Site leaves documentation routes to independent applications', async () => {
        assert.equal((await fetch(portalOrigin + '/docs')).status, 404);
    });
    await preview.close();
    const contentProof = await runContentProductionCases({ request, page, origin, portalOrigin, fetch, check });
    await page.goto(origin + "/auth-providers");
    await page
        .getByRole("button", { name: "Connect source", exact: true })
        .click();
    const dialog = page.getByRole("dialog");
    await dialog
        .getByRole("combobox", { name: "Provider", exact: true })
        .click();
    await page
        .getByRole("option", { name: "Built-in authentication", exact: true })
        .click();
    await dialog.locator("#source-name").fill("Container username source");
    await dialog
        .getByRole("checkbox", { name: "Allow registration", exact: true })
        .check();
    await dialog
        .getByRole("button", { name: "Save source", exact: true })
        .click();
    await dialog.waitFor({ state: "hidden" });
    const sources = await request("auth/onboarding/integrations");
    const authSummary = await request("auth/control/summary");
    const connection = authSummary.connections.find(
        (item) => item.displayName === "Container username source",
    );
    assert(connection);
    await request("auth/control/realms/default-client/connections", "POST", {
        connectionId: connection.connectionId,
        enabled: true,
        isDefault: true,
        displayOrder: 1,
        bindingConfig: { displayName: "Container sign in" },
    });
    const clientContext = await browser.newContext({ ignoreHTTPSErrors: true });
    const consumer = await clientContext.newPage();
    const created = await clientContext.request.post(portalOrigin + '/api/auth/realms/default-client/connections/' + connection.connectionKey + '/register', {
        headers: { Origin: portalOrigin }, data: { username: 'container_visitor', password },
    });
    const createdBody = await created.json(); assert.equal(createdBody.code, 200);
    const userId = createdBody.data.user.userId;
    await clientContext.request.post(portalOrigin + '/api/auth/session/logout', { headers: { Origin: portalOrigin } });
    await check('production browser consumes selected Auth MF for real password login and safe identity', async () => {
        await consumer.goto(portalOrigin + '/auth?redirect=/profile');
        await consumer.getByLabel('Username', { exact: true }).fill('container_visitor');
        await consumer.getByLabel('Password', { exact: true }).fill(password);
        await consumer.getByRole('button', { name: 'Sign in with password', exact: true }).click();
        await consumer.waitForURL(portalOrigin + '/profile');
        await consumer.getByRole('heading', { name: 'container_visitor', exact: true }).waitFor();
        assert((await clientContext.cookies()).filter(cookie => ['clientAccessToken', 'clientRefreshToken'].includes(cookie.name)).every(cookie => cookie.secure && cookie.httpOnly));
    });
    let personal, publishedNote, notesAdminKey, notesStatus;
    const second = await browser.newContext({ ignoreHTTPSErrors: true });
    const externalProof = state.externalApplications ? await runExternalProductionCases({ external: state.externalApplications, page, browser, origin, portalOrigin, request, fetch, check, compose, run, overrides, values, password, clientContext, second, connection, artifacts }) : null;
    if (state.withNotes) {
        notesStatus = await integrate(request, 'mosaic-notes', 'http://notes:8186', ['shell-config:read', 'auth:introspect']);
        notesAdminKey = (await request('services')).find(row => row.scope === 'notes-admin').key;
        const notesRelease = await activate(request, 'app.mosaic-notes.sdk', '1.0.0');
        await compose(['restart','portal']);
        await compose(['up','-d','--no-build','--wait','--wait-timeout','120','portal']);
        await check('deployed controlled management publishes real Notes content without exposing personal records', async () => {
            const delegated = await request('embed/' + notesAdminKey + '/session', 'POST', {}); values.push(delegated.token);
            const response = await page.request.post(origin + '/admin/notes-admin/api/notes', { headers: { Authorization: 'Bearer ' + delegated.token, Origin: origin }, data: { title: 'Published container note', body: 'Controlled application publication', published: true } });
            assert.equal(response.status(), 201); publishedNote = (await response.json()).item;
            assert((await fetch(portalOrigin + '/notes').then(response => response.text())).includes(publishedNote.title));
        });
        await check('optional Notes is a private service; real browser MF creates owned data and rejects a second user', async () => {
            const signup = await second.request.post(portalOrigin + '/api/auth/realms/default-client/connections/' + connection.connectionKey + '/register', { headers: { Origin: portalOrigin }, data: { username: 'container_second', password } });
            assert.equal((await signup.json()).code, 200);
            const loaded = consumer.waitForResponse(response => response.url().includes('/mf/' + notesRelease.digests.browser + '/remoteEntry.js') && response.ok());
            await consumer.goto(portalOrigin + '/notes/mine?locale=en-US&view=owned'); await loaded;
            await consumer.getByRole('status').filter({ hasText: 'Session verified' }).waitFor();
            await consumer.getByLabel('Title', { exact: true }).fill('Persistent personal note');
            await consumer.getByLabel('Body', { exact: true }).fill('Actual business-owned SQLite data');
            await consumer.getByRole('button', { name: 'Save note', exact: true }).click();
            await consumer.getByRole('heading', { name: 'Persistent personal note', exact: true }).waitFor();
            personal = (await (await clientContext.request.get(portalOrigin + '/api/notes/mine')).json()).items[0];
            for (const method of ['GET', 'PUT', 'DELETE']) assert.equal((await second.request.fetch(portalOrigin + '/api/notes/mine/' + personal.id, { method, headers: { Origin: portalOrigin }, ...(method === 'PUT' ? { data: { title: 'Denied', body: '' } } : {}) })).status(), 404);
            assert(!(await fetch(portalOrigin + '/api/notes/notes').then(response => response.text())).includes(personal.title));
            await consumer.screenshot({ path: join(artifacts, 'container-notes-en.png'), fullPage: true });
        });
    }
    await check('browser bootstrap and MF chunks use public HTTPS paths; Node distributions stay on the private Core network', async () => {
        const config = await fetch(portalOrigin + '/api/public/mf/registry').then(response => response.json());
        assert.equal(config.code, 200);
        const serialized = JSON.stringify(config.data); assert(!serialized.includes('core:8084')); assert(!serialized.includes('/_mosaic/'));
        for (const module of Object.values(config.data.capabilities)) { assert(module.entry.startsWith('/mf/')); assert.equal((await fetch(portalOrigin + module.entry)).status, 200); }
        for (const path of ['/_mosaic/mf/node/shell/mf-manifest.json', '/api/_mosaic/mf/node/shell/mf-manifest.json', '/mf/shell/node/remoteEntry.js']) assert.notEqual((await fetch(portalOrigin + path)).status, 200);
        const nodeRead = await compose(['exec', '-T', 'portal', 'node', '-e', "const fs=require('fs');const {MosaicServerSdk}=require('@mosaic-base/server-sdk');const sdk=new MosaicServerSdk({baseUrl:process.env.MOSAIC_API_URL,serviceKey:process.env.MOSAIC_SERVICE_KEY,serviceIdentitySecret:fs.readFileSync(process.env.MOSAIC_SERVICE_IDENTITY_SECRET_FILE,'utf8').trim()});sdk.getRegistrySnapshot().then(async s=>{const r=await fetch(s.node.capabilities['platform.shell'].entry);if(!r.ok||!(await r.json()).metaData)process.exit(1)}).catch(()=>process.exit(1))"]); assert.equal(nodeRead.code, 0);
        const files = await compose(['exec', '-T', 'portal', 'node', '-e', "const fs=require('fs');if(fs.readdirSync('/run/mosaic-identity').join(',')!=='secret')process.exit(1);if(fs.existsSync('/data/identities/mosaic-notes/secret'))process.exit(1)"]); assert.equal(files.code, 0);
    });
    const registryRevision = (await request('mf/registry')).revision;
    const configurationProof = await runConfigurationProductionCases({request,page,origin,portalOrigin,fetch,check});
    const adminSessionProof = await runAdminSessionProductionCases({ browser, origin, request, check, values });
    const applicationOperationsProof = await runApplicationOperationsProductionCases({ browser, origin, request, check, values, notes: state.withNotes });
    const before = await compose(["ps", "-q"]);
    await compose([
        "up",
        "-d",
        "--no-build",
        "--force-recreate",
        "--wait",
        "--wait-timeout",
        "180",
    ]);
    const after = await compose(["ps", "-q"]);
    assert.notEqual(before.stdout, after.stdout);
    await check('retained production authentication state keeps revoked sessions invalid and the other live sid valid after complete container replacement', () => adminSessionProof.verifyPersistent());
    await check('retained production volumes preserve application relations, single-entry state and CAS rejection after container replacement', () => applicationOperationsProof.verifyPersistent());
    if (externalProof) await check('external Next SSR/browser MF and business-owned data survive retained-volume replacement of the complete Compose stack', () => externalProof.verifyPersistent());
    if (storageProof) await check('retained SQLite, Local marker and RustFS volumes preserve saved policy, private access and actual SDK results after container replacement', () => storageProof.verifyPersistent());
    await check('retained production volumes preserve content revisions, original command receipts and fixed preview snapshots after container replacement', () => contentProof.verifyPersistent());
    await check('retained production volumes preserve word/site/MF control revisions and administrator-selected mappings; signed confirmation and stale-write rejection survive replacement', () => configurationProof.verifyPersistent());
    await check(
        "recreated production containers preserve administrator settings translations published version and exact image bytes",
        async () => {
            assert.equal((await status()).isInitialized, true);
            assert.equal((await request("me")).account, account);
            assert.equal(
                (await request("site")).config.copy["en-US"].name,
                "Persistent container site",
            );
            assert(
                (await request(searchEntryQuery)).items.some(
                    (item) => item.key === "blog.searchPlaceholder" &&
                        item.translations["en-US"] ===
                        "Container-managed search",
                ),
            );
            const html = await (
                await fetch(portalOrigin + "/en-US/blog/container-published")
            ).text();
            assert(html.includes("Container published body"));
            assert(!html.includes("Container private draft"));
            assert.equal(
                sha(
                    Buffer.from(
                        await (
                            await fetch(new URL(publicMedia.url, portalOrigin))
                        ).arrayBuffer(),
                    ),
                ),
                sha(bytes),
            );
            assert.equal(
                (await fetch(new URL('/api/proxy/file/' + encodeURIComponent(privateMedia.fileKey), portalOrigin))).status,
                403,
            );
            assert.equal(
                (
                    await page.request.get(
                        origin + "/api/media/" + privateMedia.id + "/content",
                    )
                ).status(),
                200,
            );
            const session = await (await clientContext.request.get(portalOrigin + '/api/auth/session')).json();
            assert.equal(session.data.user.userId, userId);
            assert.equal((await request('mf/registry')).revision, registryRevision);
            if (personal) {
                assert.equal((await (await clientContext.request.get(portalOrigin + '/api/notes/mine/' + personal.id)).json()).item.body, personal.body);
                assert.equal((await second.request.get(portalOrigin + '/api/notes/mine/' + personal.id)).status(), 404);
                assert((await fetch(portalOrigin + '/notes').then(response => response.text())).includes(publishedNote.title));
            }
            assert(
                (await request("auth/control/summary")).connections.some(
                    (item) => item.connectionKey === connection.connectionKey,
                ),
            );
        },
    );
    if (personal) await check('disable survives Core restart and closes old Zone/API/admin entries while retaining business data', async () => {
        const delegated = await request('embed/' + notesAdminKey + '/session', 'POST', {}); values.push(delegated.token);
        const adminPath = origin + '/admin/notes-admin/api/notes';
        assert.equal((await page.request.get(adminPath, { headers: { Authorization: 'Bearer ' + delegated.token } })).status(), 200);
        const disabled = await request(declarations + '/mosaic-notes/enabled', 'POST', { ...baseline(notesStatus), enabled: false });
        await compose(['up', '-d', '--no-build', '--force-recreate', '--wait', '--wait-timeout', '180', 'core']);
        assert.equal((await request('services')).find(item => item.key === 'mosaic-notes').enabled, false);
        for (const path of ['/notes/mine/' + personal.id, '/api/notes/mine', '/notes/assets/notes.js']) assert.equal((await clientContext.request.get(portalOrigin + path)).status(), 404);
        assert([403, 404].includes((await page.request.get(adminPath, { headers: { Authorization: 'Bearer ' + delegated.token } })).status()));
        assert.equal((await fetch(portalOrigin + '/en-US')).status, 200);
        await request(declarations + '/mosaic-notes/enabled', 'POST', { ...baseline(disabled), enabled: true });
        assert.equal((await (await clientContext.request.get(portalOrigin + '/api/notes/mine/' + personal.id)).json()).item.body, personal.body);
    });
    await second.close(); await clientContext.close();
    await page.goto(origin + "/site");
    await page.screenshot({
        path: join(artifacts, "container-site-en.png"),
        fullPage: true,
    });
    await page.goto(origin + "/media");
    await page.screenshot({
        path: join(artifacts, "container-media-en.png"),
        fullPage: true,
    });
    writeFileSync(
        join(artifacts, "verification.json"),
        JSON.stringify(
            {
                checks,
                baseCommit: state.baseCommit,
                patchHashes: state.hashes,
                acceptanceScriptHashes,
                imagePrefix: state.imagePrefix,
                composeProject: project,
                platform: (await run(['image', 'inspect', state.imagePrefix + '-core:local', '--format', '{{.Os}}/{{.Architecture}}'])).stdout.trim(),
                database: "postgresql",
                storage: storageProof ? 'local + current RustFS image, two connections and three buckets' : 'local',
                testBypass: false,
                debugConnections,
                ingress: 'Two local HTTPS origins through isolated reverse proxies and a test-only trusted certificate; not a public managed-platform deployment',
                withNotes: !!state.withNotes,
                externalApplications: externalProof?.evidence || null,
                reusedPlatformImages: state.reusedPlatformImages || null,
                redis: !!state.withRedis,
                images: (await run(['image', 'inspect', ...[...defaultRoles, ...(state.withNotes ? ['notes'] : []), ...(state.withStorage ? ['rustfs'] : [])].map(role => state.imagePrefix + '-' + role + ':local'), '--format', '{{json .Id}}'])).stdout.split('\n').filter(Boolean).map(line => JSON.parse(line)),
                artifacts,
            },
            null,
            2,
        ),
    );
    assert.deepEqual(debugConnections, [], 'Production must not open a localhost debugging connection');
    success = true;
    console.log("ARTIFACTS " + artifacts);
} catch (error) {
    if (browser)
        await browser
            .contexts()[0]
            ?.pages()[0]
            ?.screenshot({
                path: join(artifacts, "container-failure.png"),
                fullPage: true,
                mask: [
                    browser
                        .contexts()[0]
                        ?.pages()[0]
                        ?.locator("input[type=password]"),
                ].filter(Boolean),
            })
            .catch(() => {});
    const logs = await compose(["logs", "--no-color"], {
        allowFailure: true,
    }).catch(() => null);
    if (logs)
        writeFileSync(
            join(artifacts, "runtime-redacted.log"),
            redact(logs.stdout + "\n" + logs.stderr),
            { mode: 0o600 },
        );
    console.error(
        "Production install acceptance failed: " +
            redact(error.message) +
            "; artifacts: " +
            artifacts,
    );
    process.exitCode = 1;
} finally {
    await browser?.close();
    for (const ingress of [portalIngress, adminIngress]) { ingress.server.closeAllConnections(); await new Promise(resolve => ingress.server.close(resolve)); }
    await compose(["down", "--volumes", "--remove-orphans"], {
        allowFailure: true,
    }).catch(() => {});
    rmSync(privateKey, { force: true });
}
