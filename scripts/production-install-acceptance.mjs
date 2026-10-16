import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
const root = resolve(import.meta.dirname, "..");
const state = JSON.parse(readFileSync(process.argv[2], "utf8"));
assert(
    existsSync(join(state.artifacts, "build-complete.json")),
    "Finish the selected application images first.",
);
const artifacts = mkdtempSync(join(state.artifacts, "install-"));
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
    "OPTIMUS_INTERNAL_CALL_SECRET",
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
const portalOrigin = "http://localhost:" + portalPort,
    origin = "http://localhost:" + adminPort;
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
const overrides = join(artifacts, "runtime.override.json");
writeFileSync(
    overrides,
    JSON.stringify(
        {
            services: Object.fromEntries(
                ["core", "portal", "admin", ...(state.withRedis ? ["cache"] : [])].map((target) => [
                    target === 'cache' ? 'redis' : target,
                    { image: state.imagePrefix + "-" + target + ":local" },
                ]),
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
    ...(state.withRedis ? ["-f", join(state.context, "docker-compose.redis.yml")] : []),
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
const compose = (args, options) => run([...base, ...args], options);
const requireAdmin = createRequire(
    join(root, "packages/mosaic-admin/package.json"),
);
const requireApi = createRequire(
    join(root, "packages/optimus-api/package.json"),
);
const { chromium } = requireAdmin("@playwright/test");
const checks = [];
const check = async (name, action) => {
    await action();
    checks.push(name);
    console.log("PASS " + name);
};
let browser,
    success = false;
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
try {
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
    for (const target of ["core", "portal", "admin"]) {
        const image = state.imagePrefix + "-" + target + ":local";
        const verify = `const fs=require('node:fs');if(process.getuid()===0)throw Error('Root runtime');const root='/app';let bad=[];function walk(path){for(const entry of fs.readdirSync(path,{withFileTypes:true})){if(entry.isSymbolicLink())continue;const p=path+'/'+entry.name;if(entry.name==='node_modules'||entry.name==='.next')continue;if(entry.name.startsWith('.env')||entry.name.includes('context-private')||entry.name.endsWith('.sqlite')||entry.name.endsWith('.db'))bad.push(p);if(entry.isDirectory())walk(p);}}walk(root);if(bad.length)throw Error('Private runtime file present');if(!fs.readFileSync(root+'/LICENSE','utf8').includes('Copyright (c) 2026 Morphix'))throw Error('Missing owned license');for(const p of ['THIRD_PARTY_NOTICES.md','packages/mosaic-admin/src/components/ui/LICENSE.md','packages/mosaic-admin/vendor/SHADCN_LICENSE.md'])if(!fs.statSync(root+'/'+p).isFile())throw Error('Missing third-party notice');const packages=JSON.parse(fs.readFileSync('/app/runtime-packages.json'));if(!packages.length)throw Error('Missing dependency inventory');const notices=JSON.parse(fs.readFileSync(root+'/third-party/notices.json'));if(!notices.length)throw Error('Missing dependency notices');for(const n of notices)for(const f of n.files)fs.accessSync(root+'/'+f);fs.accessSync(root+'/licenses/redis-7.4.11/LICENSE.txt');if(packages.some(p=>['jest','ts-jest','@nestjs/cli','@nestjs/schematics'].includes(p.name)))throw Error('Orphan build/test tooling shipped');${
            target === "core"
                ? "require('better-sqlite3');require('@mosaic-base/database-config');require('sharp');"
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
        viewport: { width: 1440, height: 1000 },
        deviceScaleFactor: 4,
    });
    const page = await context.newPage();
    page.setDefaultTimeout(25000);
    const account = "container_owner",
        password = randomBytes(18).toString("base64url");
    values.push(password);
    const request = async (path, method = "GET", data) => {
        const response = await page.request.fetch(origin + "/api/" + path, {
            method,
            headers: { Origin: origin },
            ...(data === undefined ? {} : { data }),
        });
        assert.equal(
            response.status(),
            200,
            path + " returned " + response.status(),
        );
        return response.json();
    };
    await page.goto(origin + "/setup");
    await page.getByRole("combobox", { name: "界面语言", exact: true }).click();
    await page.getByRole("option", { name: "English", exact: true }).click();
    await page.locator("[name=siteName]").fill("Container reference site");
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
    await check("production login rejects an unknown captcha", async () => {
        const response = await page.request.post(origin + "/api/session", {
            headers: { Origin: origin },
            data: {
                account,
                password,
                captchaId: "unknown",
                verifyCode: "1111",
            },
        });
        assert.equal(response.status(), 400);
        assert.equal((await response.json()).error, "invalidCaptcha");
    });
    let authenticated = false;
    for (let attempt = 1; attempt <= 3 && !authenticated; attempt++) {
        const captchaPath = join(
                artifacts,
                "container-captcha-" + attempt + ".png",
            ),
            answerPath = join(artifacts, "captcha-answer.txt");
        await page
            .getByRole("img", { name: "Verification code", exact: true })
            .screenshot({ path: captchaPath, scale: "device" });
        console.log("CAPTCHA_IMAGE " + captchaPath);
        console.log("CAPTCHA_ANSWER_FILE " + answerPath);
        for (let i = 0; !existsSync(answerPath) && i < 480; i++)
            await delay(500);
        assert(
            existsSync(answerPath),
            "Read the real captcha image before the deadline.",
        );
        const answer = readFileSync(answerPath, "utf8").trim();
        rmSync(answerPath);
        assert.match(answer, /^\d{4}$/);
        const oldImage = await page
            .getByRole("img", { name: "Verification code", exact: true })
            .getAttribute("src");
        await page.locator("[name=verifyCode]").fill(answer);
        const [result] = await Promise.all([
            page.waitForResponse(
                (response) =>
                    response.url().endsWith("/api/session") &&
                    response.request().method() === "POST",
            ),
            page.getByRole("button", { name: "Sign in", exact: true }).click(),
        ]);
        authenticated = result.ok();
        if (!authenticated) {
            assert.equal((await result.json()).error, "invalidCaptcha");
            console.log("CAPTCHA_RETRY " + attempt);
            await page.waitForFunction(
                (previous) =>
                    document
                        .querySelector('img[alt="Verification code"]')
                        ?.getAttribute("src") !== previous,
                oldImage,
            );
        }
    }
    assert(authenticated, "Actual rendered captcha was not entered correctly.");
    await page.waitForURL(origin + "/");
    await check(
        "real captcha login returns a safe authenticated administrator without fixed test credentials",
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
            if(['mosaic-admin','optimus-api','optimus-next'].every(key=>statuses.find(row=>row.key===key)?.ok))return;
            await delay(1000);
        }
        throw Error('The three active platform service probes did not become healthy.');
    });
    await check('the production local adapter reports actual storage health', async()=>{
        const response=await fetch(portalOrigin+'/api/files/health');const body=await response.json();assert.equal(body.code,200);assert.equal(body.data.provider,'local');assert.equal(body.data.healthy,true);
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
                file: { name, mimeType: "image/png", buffer: bytes },
            },
        });
        assert.equal(response.status(), 200);
        return response.json();
    };
    const publicMedia = await upload("Container public.png", "public"),
        privateMedia = await upload("Container private.png", "private");
    await check('production local uploads generate real public and protected thumbnails',async()=>{
        assert(publicMedia.thumbnailUrl);const thumb=await fetch(new URL(publicMedia.thumbnailUrl,portalOrigin));assert.equal(thumb.status,200);const meta=await sharp(Buffer.from(await thumb.arrayBuffer())).metadata();assert.equal(meta.format,'jpeg');assert.equal(meta.width,256);assert.equal(meta.height,256);
        assert(privateMedia.thumbnailUrl);assert.equal((await fetch(new URL(privateMedia.thumbnailUrl,portalOrigin))).status,403);
    });
    const category = await request("categories", "POST", {
        name: "Container articles",
        code: "container-articles",
    });
    const article = await request("articles", "POST", {
        title: "Container published article",
        slug: "container-published",
        language: "en-US",
        categoryId: Number(category.id),
        summary: "Container summary",
        content: `<p>Container published body</p><img src="${publicMedia.url}" alt="Container image">`,
        coverImages: [publicMedia.url],
    });
    const articleId = String(article.id);
    await request("articles/" + articleId + "/publish", "POST", {});
    await request("i18n/entries", "POST", {
        namespace: "portal",
        key: "blog.searchPlaceholder",
        translations: {
            "zh-CN": "容器持久化搜索",
            "en-US": "Container-managed search",
        },
    });
    const site = await request("site");
    site.copy["en-US"].name = "Persistent container site";
    site.copy["en-US"].seo.title = "Container SEO";
    site.publicUrl = portalOrigin;
    await request("site", "PUT", site);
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
                (await fetch(new URL(privateMedia.url, portalOrigin))).status,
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
    await preview.close();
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
    const { createAuthClient } = createRequire(
        join(root, "packages/auth-sdk/package.json"),
    )("./dist/index.js");
    const clientContext = await browser.newContext();
    const authClient = createAuthClient({
        realmKey: "default-client",
        transport: {
            async request(input) {
                const response = await clientContext.request.fetch(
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
                              message: "Auth request rejected",
                              status: response.status(),
                              retryable: false,
                          },
                      };
            },
        },
    });
    await check(
        "production identity keys support actual client registration login and persisted authentication settings",
        async () => {
            const created = await authClient.register({
                connectionKey: connection.connectionKey,
                username: "container_visitor",
                password,
            });
            assert.equal(created.error, null);
            const signed = await authClient.signInWithPassword({
                connectionKey: connection.connectionKey,
                identifier: { kind: "username", value: "container_visitor" },
                password,
            });
            assert.equal(signed.error, null);
            assert(signed.data.user?.userId);
        },
    );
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
    await check(
        "recreated production containers preserve administrator settings translations published version and exact image bytes",
        async () => {
            assert.equal((await status()).isInitialized, true);
            assert.equal((await request("me")).account, account);
            assert.equal(
                (await request("site")).copy["en-US"].name,
                "Persistent container site",
            );
            assert(
                (await request("i18n/entries?namespace=portal")).items.some(
                    (item) =>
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
                (await fetch(new URL(privateMedia.url, portalOrigin))).status,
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
            const session = await authClient.getUser();
            assert.equal(session.error, null);
            assert(session.data.user);
            assert(
                (await request("auth/control/summary")).connections.some(
                    (item) => item.connectionKey === connection.connectionKey,
                ),
            );
        },
    );
    await clientContext.close();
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
                imagePrefix: state.imagePrefix,
                platform: "linux/arm64",
                database: "sqlite",
                storage: "local",
                testBypass: false,
                artifacts,
            },
            null,
            2,
        ),
    );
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
    await compose(["down", "--volumes", "--remove-orphans"], {
        allowFailure: true,
    }).catch(() => {});
    if (existsSync(join(artifacts, "captcha-answer.txt")))
        rmSync(join(artifacts, "captcha-answer.txt"));
}
