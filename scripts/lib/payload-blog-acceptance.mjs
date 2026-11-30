import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { cp, mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { configureContentBlog } from "../../deploy/runtime/content-blog.mjs";
import { deriveIdentity } from "../../deploy/runtime/export-identity.mjs";

const root = resolve(import.meta.dirname, "../..");
const require = createRequire(import.meta.url);

async function freePort() {
    const socket = createServer().listen(0, "127.0.0.1");
    await once(socket, "listening");
    const { port } = socket.address();
    await new Promise(resolve => socket.close(resolve));
    return port;
}

async function until(run, name) {
    for (let attempt = 0; attempt < 80; attempt++) {
        try { if (await run()) return; } catch {}
        await delay(300);
    }
    throw new Error(`${name} did not become ready`);
}

export async function verifyPayloadBrowser({ origin, englishHome, translatedHome, articleId, englishArticle, translatedArticle, admin }) {
    const { chromium } = await import("playwright");
    const { expect } = await import("playwright/test");
    const browser = await chromium.launch(process.env.MOSAIC_EDGE_CHANNEL ? { channel: "msedge" } : {});
    let page;
    const browserErrors = [];
    try {
        if (admin) {
            const editorContext = await browser.newContext({ locale: "en-US" });
            const editor = await editorContext.newPage();
            await editor.goto(`${admin.origin}/login`);
            await editor.locator('input[name="account"]').fill(admin.account);
            await editor.locator('input[name="password"]').fill(admin.password);
            await editor.getByRole("button", { name: /^(登录|Sign in)$/ }).click();
            await editor.waitForURL(`${admin.origin}/`);
            await editor.goto(`${admin.origin}/site`);
            await editor.getByRole("tab", { name: /^(默认首页|Default homepage)$/ }).click();
            await expect(editor).toHaveURL(`${admin.origin}/site?tab=home`);
            await expect(editor.locator('textarea[id="home.hero.title"]')).toBeVisible();
            const existing = editor.getByText(/^(已配置的附加内容|Existing additional content)$/);
            await expect(existing).toBeVisible();
            await existing.click();
            await expect(editor.getByText(/^(介绍|Introduction)$/, { exact: true })).toBeVisible();
            await expect(editor.getByText(/^(亮点|Highlight) 1$/, { exact: true })).toHaveCount(0);
            await editor.goto(`${admin.origin}/site/home-copy?language=sr-Latn`);
            await expect(editor).toHaveURL(`${admin.origin}/site?tab=home&language=sr-Latn`);
            await expect(existing).toHaveCount(0);
            const title = editor.locator('textarea[id="home.hero.title"]');
            await title.fill(translatedHome);
            const [saved] = await Promise.all([
                editor.waitForResponse(response => response.request().method() === "PUT" &&
                    new URL(response.url()).pathname === "/api/content/home-copy/home.hero.title"),
                title.locator("xpath=ancestor::form").locator('button[type="submit"]').click(),
            ]);
            assert.equal(saved.status(), 200, "Admin saved the translated Home title");
            await editor.reload();
            await expect(title).toHaveValue(translatedHome);
            await editorContext.close();
            console.log("PASS browser — 实际 Admin 登录并保存 sr-Latn 首页标题，重载读回");
        }
        const context = await browser.newContext({ locale: "en-US" });
        page = await context.newPage();
        page.on("pageerror", error => browserErrors.push(error.message));
        const saveLanguage = () => page.waitForResponse(response => response.url() === `${origin}/api/public/locale` &&
            response.request().method() === "PUT", { timeout: 15000 });
        await page.goto(origin, { waitUntil: "load" });
        await expect(page.getByRole("heading", { name: englishHome, exact: true })).toBeVisible({ timeout: 15000 });
        await page.evaluate(() => { window.mosaicContentDocument = "home"; });
        await page.getByTestId("site-language-trigger").click();
        const [homeSaved] = await Promise.all([saveLanguage(), page.getByRole("menuitemradio").and(page.locator('[lang="sr-Latn"]')).click()]);
        assert.equal(homeSaved.status(), 200, "Portal accepted the selected Home language");
        await expect(page.getByRole("heading", { name: translatedHome, exact: true })).toBeVisible({ timeout: 15000 });
        assert.equal(await page.evaluate(() => window.mosaicContentDocument), "home");
        assert.equal(new URL(page.url()).pathname, "/");

        const detail = `${origin}/blog/${articleId}`;
        await page.goto(detail, { waitUntil: "load" });
        await expect(page.locator('article[lang="sr-Latn"]').getByRole("heading", { name: translatedArticle, exact: true })).toBeVisible();
        await page.evaluate(() => { window.mosaicContentDocument = "blog"; });
        await page.getByTestId("site-language-trigger").click();
        const [blogSaved, blogView] = await Promise.all([
            saveLanguage(),
            page.waitForResponse(response => response.url() === detail &&
                response.request().headers().accept === "application/vnd.mosaic.content-blog+json", { timeout: 15000 }),
            page.getByRole("menuitemradio").and(page.locator('[lang="en-US"]')).click(),
        ]);
        assert.equal(blogSaved.status(), 200, "Portal accepted the selected Blog language");
        assert.equal(blogView.status(), 200, "Blog returned the translated view for the same URL");
        const { data } = await blogView.json();
        assert.equal(data.article.language, "en-US");
        assert.equal(data.article.title, englishArticle);
        await expect(page.locator('article[lang="en-US"]').getByRole("heading", { name: englishArticle, exact: true })).toBeVisible({ timeout: 15000 });
        assert.equal(await page.evaluate(() => window.mosaicContentDocument), "blog");
        assert.equal(page.url(), detail);
        console.log("PASS browser — Default Site 与 Blog 在无语言前缀的同一 URL 内切换 sr-Latn / en-US；跨应用保留语言偏好，无整页刷新");
    } catch (error) {
        if (page) console.error("Visitor browser state", await page.evaluate(() => ({
            path: location.pathname, document: window.mosaicContentDocument,
            articles: Array.from(document.querySelectorAll("article"), article => article.lang),
            headings: Array.from(document.querySelectorAll("h1"), heading => heading.textContent),
            alerts: Array.from(document.querySelectorAll('[role="alert"]'), alert => alert.textContent),
        })).catch(() => null), browserErrors.slice(-5));
        throw error;
    } finally {
        await browser.close();
    }
}

/** Real Portal, Next pages and the official Shell/MF registry, against a disposable Core. */
export async function verifyPayloadBlog({ apiOrigin, adminToken, internalSecret, serviceTokenSecret, categoryCode, article, portalPort }) {
    const core = new URL(apiOrigin);
    assert.equal(core.hostname, "127.0.0.1", "The fixture requires an isolated loopback Core");
    assert.ok(article?.id, "Publish an article fixture before verifying its rendered page");
    const dir = await mkdtemp(join(tmpdir(), "mosaic-payload-blog-"));
    const token = adminToken.startsWith("Bearer ") ? adminToken : `Bearer ${adminToken}`;
    const processes = [];
    const forbiddenLogValues = [adminToken, internalSecret, serviceTokenSecret];
    let log = "";
    let portal;
    const ports = [portalPort, ...await Promise.all([freePort(), freePort()])];
    const [portalOrigin, siteOrigin, blogOrigin] = ports.map(port => `http://127.0.0.1:${port}`);

    async function api(path, method = "GET", data) {
        const response = await fetch(apiOrigin + path, {
            method,
            headers: { Authorization: token, ...(data ? { "Content-Type": "application/json" } : {}) },
            ...(data ? { body: JSON.stringify(data) } : {}),
            signal: AbortSignal.timeout(15000),
        });
        const body = await response.json();
        assert(response.ok && body.code === 200, `${method} ${path} → ${response.status} (${body.code ?? "unknown"})`);
        return body.data;
    }

    async function register(key, baseUrl) {
        const data = { name: key, baseUrl, healthPath: "/api/health", entryType: "none", enabled: true, trustLevel: "first-party", grants: ["shell-config:read"] };
        const current = (await api("/system/services")).find(row => row.key === key);
        if (!current) return api("/system/services", "POST", { key, ...data });
        return api(`/system/services/${key}`, "PUT", { ...data, expectedServiceId: current.id, expectedRevision: current.configurationRevision });
    }

    async function startNext(packageName, key, port, category) {
        const source = join(root, "packages", packageName);
        const target = join(dir, packageName);
        await mkdir(target);
        await Promise.all(["package.json", "next.config.ts", "src", "tsconfig.json", "tailwind.config.js", "postcss.config.mjs", "next-env.d.ts"]
            .map(file => cp(join(source, file), join(target, file), { recursive: true })));
        await Promise.all(["node_modules", "public"].map(part => symlink(join(source, part), join(target, part), "dir")));
        const next = createRequire(join(source, "package.json")).resolve("next/dist/bin/next");
        const identity = deriveIdentity(serviceTokenSecret, key);
        forbiddenLogValues.push(identity);
        const child = spawn(process.execPath, [next, "dev", "--webpack", "-H", "127.0.0.1", "-p", String(port)], {
            cwd: target,
            env: {
                PATH: process.env.PATH, NEXT_TELEMETRY_DISABLED: "1", NODE_ENV: "development",
                MOSAIC_API_URL: apiOrigin, MOSAIC_APP_ID: key, MOSAIC_SERVICE_KEY: key, MOSAIC_SERVICE_IDENTITY_SECRET: identity,
                MOSAIC_INTERNAL_CALL_SECRET: internalSecret, MOSAIC_PORTAL_PUBLIC_URL: portalOrigin,
                ...(category ? { MOSAIC_CONTENT_BLOG_CATEGORY: category } : {}),
            },
            stdio: ["ignore", "pipe", "pipe"],
        });
        processes.push(child);
        for (const stream of [child.stdout, child.stderr]) stream.on("data", chunk => { log = (log + chunk).slice(-12000); });
        await until(async () => {
            if (child.exitCode !== null || child.signalCode !== null) return false;
            const response = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(2000) });
            await response.body?.cancel();
            return response.ok;
        }, packageName);
    }

    const page = (path, locale = "en-US") => fetch(portalOrigin + path, {
        headers: { "Accept-Language": locale }, signal: AbortSignal.timeout(30000),
    });
    try {
        // Both site Tailwind configurations load tokens from the sibling workspace.
        await symlink(join(root, "packages", "site-kit"), join(dir, "site-kit"), "dir");
        const registry = await api("/public/mf/registry");
        for (const key of ["platform.shell", "platform.locale", "site.config", "content.articles"]) assert.ok(registry.capabilities?.[key]?.entry, `${key} must be selected from the official registry`);
        await register("mosaic-default-site", siteOrigin);
        await register("zone-content", blogOrigin);
        const site = await api("/site");
        await api("/site", "PUT", { config: { ...site.config, publicUrl: portalOrigin }, expectedPresentationRevision: site.presentationRevision, expectedPolicyRevision: site.policyRevision });

        await Promise.all([
            startNext("default-site", "mosaic-default-site", ports[1]),
            startNext("zone-content", "zone-content", ports[2], categoryCode),
        ]);
        const { createPortal } = require("../../packages/portal/dist/server.js");
        portal = createPortal({ apiBaseUrl: apiOrigin, publicUrl: portalOrigin, siteUrl: siteOrigin, zoneTtlMs: 100,
            directoryHeaders: { "X-Mosaic-Internal-Secret": internalSecret } });
        portal.listen(ports[0], "127.0.0.1");
        await once(portal, "listening");
        assert.equal((await page("/blog")).status, 404);
        assert.equal((await fetch(`${blogOrigin}/blog-render?entry=${article.id}`, { signal: AbortSignal.timeout(15000) })).status, 404);
        assert.equal((await configureContentBlog({ origin: portalOrigin, token, category: categoryCode })).state, "ready");

        const publicPath = `/public/articles/${article.id}?language=${article.language}`;
        const live = await api(publicPath);
        const listing = await page("/blog", article.language);
        assert.equal(listing.status, 200);
        assert((await listing.text()).includes(live.title));
        const detail = await page(`/blog/${article.id}`, article.language);
        assert.equal(detail.status, 200);
        assert.match(detail.headers.get("cache-control"), /\b(?:no-store|no-cache)\b/);
        assert((await detail.text()).includes(live.title));
        const translation = live.translations.find(item => item.language === "sr-Latn");
        assert(translation, "The published article should have a Serbian Latin translation");
        const translated = await api(`/public/articles/slug/${encodeURIComponent(translation.slug)}?language=sr-Latn`);
        const localized = await page(`/blog/${article.id}`, "sr-Latn");
        assert.equal(localized.status, 200);
        const html = await localized.text();
        assert(html.includes(translated.title));
        assert.match(html, /<article[^>]+lang="sr-Latn"/);

        const draft = await api("/article", "POST", { commandId: randomUUID(), title: "Private PostgreSQL article fixture",
            slug: `payload-private-${randomUUID()}`, content: "<p>Private content</p>", categoryId: Number(live.category.id), language: article.language });
        assert.equal((await page(`/blog/${draft.id}`, article.language)).status, 404);
        const home = await page("/", "ja-JP");
        assert.equal(home.status, 200);
        const publicSite = await api("/public/site?language=ja-JP");
        assert((await home.text()).includes(publicSite.name));
        console.log("PASS PostgreSQL Portal/Blog SSR — 官方 Shell 与 Article SDK 读取发布稿和 sr-Latn 译文，草稿为 404，默认站显示日语品牌");
        if (process.env.MOSAIC_PAYLOAD_BROWSER === "1") {
            const englishHome = await api("/public/dynamic-content/home.hero.title?language=en-US");
            const translatedHome = "Početna stranica iz Payload-a";
            await api("/system/content/home-copy/home.hero.title?language=sr-Latn", "PUT", { value: translatedHome });
            await verifyPayloadBrowser({ origin: portalOrigin, englishHome, translatedHome, articleId: article.id,
                englishArticle: live.title, translatedArticle: translated.title });
        }
    } catch (error) {
        console.error(forbiddenLogValues.filter(Boolean).reduce((value, secret) => value.replaceAll(secret, "[redacted]"), log));
        throw error;
    } finally {
        if (portal?.listening) {
            portal.closeAllConnections();
            await new Promise(resolve => portal.close(resolve));
        }
        await Promise.all(processes.map(async child => {
            if (child.exitCode !== null || child.signalCode !== null) return;
            const exit = once(child, "exit");
            child.kill();
            await Promise.race([exit, delay(3000)]);
            if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
        }));
        await rm(dir, { recursive: true, force: true });
    }
}
