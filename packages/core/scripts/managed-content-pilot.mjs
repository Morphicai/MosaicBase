#!/usr/bin/env node
/**
 * 统一内容管理（unify-content-management-with-payload）任务 0.4 / 0.5 的产品闭环证据。
 *
 * 在一份隔离的 SQLite 试点里走完「定义 → 启用与授权 → 运营维护 → 公开读取 → 撤权与停用 → 重启读回」，
 * 每一步都经过编译后的 Core 的真实守卫：管理员 JWT、平台权限码、应用服务身份（服务令牌 + grant）、匿名公开接口。
 * 只使用本脚本自己创建的临时目录与随机密钥，不读取项目本地配置，不触碰任何体验数据。
 *
 *   pnpm --filter @mosaic-base/core pilot:managed-content            跑完证据后清理临时目录（失败时保留）
 *   … pilot:managed-content --admin                                   同一份场景里，管理面的用户会话改走真实 Admin（BFF 与页面）
 *   … pilot:managed-content --site                                    同一份场景里，另起真实 default-site 并核对 /events 页面
 *   … pilot:managed-content --browser                                 启用 --admin 和 --site，再用 Edge 实际操作 Admin 和 /events
 *   … pilot:managed-content --serve [--admin] [--site] [--admin-port=18090] [--site-port=18184]
 *                                                                   只起隔离的 Core / Admin / Default Site 供人工验证，不跑场景
 *
 * 这里的断言只说明被测路径的行为；任务 0.3 的数据库语义由 managed-content-engine-experiment.mjs 另行证明。
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, createHmac, hkdfSync, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { access, cp, mkdir, mkdtemp, open, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { buildPilotCore, coreRoot, freePort } from "./lib/pilot-core-build.mjs";

const serve = process.argv.includes("--serve");
const withBrowser = process.argv.includes("--browser");
if (serve && withBrowser) throw new Error("--browser runs the automated pilot and cannot be combined with --serve");
// --admin：管理面上「用户会话」的请求改走真实 Admin（会话 Cookie、同源校验、路由白名单、平台权限码镜像），并核对 Admin 页面的服务端渲染。
// --site：另起真实的 default-site，核对 /events 页面的服务端渲染。两者可以单独使用；与 --serve 一起时只起服务、不跑场景。
const withAdmin = withBrowser || process.argv.includes("--admin");
const withSite = withBrowser || process.argv.includes("--site");
const option = (name, fallback) => {
    const value = process.argv.find((arg) => arg.startsWith(`--${name}=`))?.split("=")[1];
    return value === undefined ? fallback : Number(value);
};
const adminPort = option("admin-port", 18090);
const sitePort = option("site-port", 18184);
for (const [name, value] of [["admin-port", adminPort], ["site-port", sitePort]]) {
    if (!Number.isInteger(value) || value < 1024 || value > 65535) throw new Error(`--${name} must be an integer between 1024 and 65535`);
}

const run = await realpath(await mkdtemp(join(tmpdir(), "mosaic-managed-content-pilot-")));
const app = join(run, "core");
const platformDb = join(run, "platform.sqlite");
const pilotDir = join(run, "content");
const log = join(run, "core.log");
const serviceTokenSecret = randomBytes(32).toString("hex");
const password = randomBytes(24).toString("base64url");
const SITE = "/manage/content/site";
const SELF = "/manage/content/self";
const PUBLIC = "/public/content";
const tracks = [
    { key: "a", label: { "zh-CN": "前端", "en-US": "Frontend" } },
    { key: "b", label: { "zh-CN": "后端", "en-US": "Backend" } },
    { key: "c", label: { "zh-CN": "数据", "en-US": "Data" } },
];
const t = (zh, en = zh) => ({ "zh-CN": zh, "en-US": en });
const activitySettings = {
    kind: "singleton",
    modelKey: "activity-settings",
    label: t("活动设置", "Activity settings"),
    menu: { group: "events", groupLabel: t("活动", "Events"), order: 10 },
    listColumns: ["name"],
    fields: [
        { key: "name", type: "text", label: t("活动名称", "Name"), localized: true, required: true, public: true, maxLength: 120 },
        { key: "registrationUrl", type: "link", label: t("报名链接", "Registration link"), public: true },
        { key: "registrationOpen", type: "boolean", label: t("开放报名", "Registration open"), public: true },
    ],
};
const speakers = (extra = []) => ({
    kind: "multiple",
    modelKey: "speakers",
    label: t("讲师", "Speakers"),
    menu: { group: "events", groupLabel: t("活动", "Events"), order: 20 },
    listColumns: ["name", "track"],
    fields: [
        { key: "name", type: "text", label: t("姓名", "Name"), localized: true, required: true, public: true, maxLength: 80 },
        { key: "bio", type: "textarea", label: t("简介", "Bio"), localized: true, public: true, maxLength: 400 },
        {
            key: "track",
            type: "select",
            label: t("方向", "Track"),
            required: true,
            public: true,
            filterable: true,
            options: tracks,
        },
        { key: "internalNote", type: "textarea", label: t("内部备注", "Internal note"), maxLength: 500 },
        ...extra,
    ],
});
// 站内显式授权实验用的独立模型（不并入 activity-settings：后续步骤依赖站内运营的继承权限通道）。
const pressKit = {
    kind: "singleton",
    modelKey: "press-kit",
    label: t("媒体资料", "Press kit"),
    menu: { group: "press", groupLabel: t("媒体", "Press"), order: 10 },
    listColumns: ["name"],
    fields: [
        { key: "name", type: "text", label: t("名称", "Name"), localized: true, required: true, public: true, maxLength: 120 },
        { key: "note", type: "textarea", label: t("内部备注", "Internal note"), maxLength: 500 },
    ],
};

let child;
let childExited;
let port;
let api;
let adminOrigin;
let siteOrigin;
/** --admin 下：Core 用户令牌 → 对应的 Admin 会话 Cookie。带用户令牌的管理面请求自动改走 Admin。 */
const adminSessions = new Map();
const adminNames = new Map();
/** serve 模式下起着的 Admin / 站点进程；脚本无论成功失败都负责停掉它们。 */
const servers = [];
const passed = [];
const pass = (name, detail) => {
    passed.push(name);
    console.log(`PASS ${name} — ${detail}`);
};

// ---- 进程 ----

async function start() {
    const handle = await open(log, "a", 0o600);
    child = spawn(process.execPath, [join(app, "dist", "src", "main.js")], {
        cwd: app,
        env: {
            PATH: process.env.PATH,
            NODE_ENV: "development",
            SENTRY_DSN: "",
            APP_PORT: String(port),
            APP_LISTEN_HOST: "127.0.0.1",
            DATABASE_PROVIDER: "sqlite",
            SQLITE_DATABASE_PATH: platformDb,
            CACHE_PROVIDER: "memory",
            STORAGE_PROVIDER: "local",
            STORAGE_DATA_DIR: join(run, "media"),
            MOSAIC_MF_STORE: join(run, "mf"),
            LOG_DIR: join(run, "logs"),
            JWT_SECRET: randomBytes(32).toString("hex"),
            MOSAIC_PREVIEW_SECRET: randomBytes(32).toString("hex"),
            BACKUP_ENCRYPTION_SECRET: randomBytes(32).toString("hex"),
            AUTH_SECRET_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
            SERVICE_TOKEN_SECRET: serviceTokenSecret,
            MOSAIC_PAYLOAD_SQLITE_PILOT_DIR: pilotDir,
        },
        stdio: ["ignore", handle.fd, handle.fd],
    });
    childExited = once(child, "exit");
    await handle.close();
    for (let attempt = 0; attempt < 150; attempt += 1) {
        if (child.exitCode !== null || child.signalCode !== null) break;
        try {
            if ((await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(1000) })).ok) return;
        } catch {
            // Core 还在启动
        }
        await delay(200);
    }
    throw new Error(`Core did not start; see ${log}`);
}

async function stop(processToStop, exited) {
    if (!processToStop) return;
    if (processToStop.exitCode === null && processToStop.signalCode === null) processToStop.kill("SIGTERM");
    await exited;
}

async function startNext(source, name, targetPort, env, ready) {
    const stage = join(run, name);
    await mkdir(stage);
    // 站点的全局样式用 @config 引回包根的 tailwind.config.js；没有这个文件的包跳过它。
    for (const entry of ["src", "public", "package.json", "tsconfig.json", "next-env.d.ts", "next.config.ts", "postcss.config.mjs", "tailwind.config.js"]) {
        if (entry === "tailwind.config.js" && !(await access(join(source, entry)).then(() => true, () => false))) continue;
        await cp(join(source, entry), join(stage, entry), { recursive: true });
    }
    if (name === "default-site") {
        const fixture = fileURLToPath(new URL("../../../scripts/fixtures/managed-content-site/", import.meta.url));
        await cp(fixture, join(stage, "src"), { recursive: true });
    }
    await symlink(join(source, "node_modules"), join(stage, "node_modules"), "dir");
    // default-site 的 tailwind.config.js 用相对路径引用兄弟包 site-kit 的设计令牌和组件源码：复制出去以后相对路径就断了。
    // 把复制件换成指回原文件的链接，再给试点目录配一个同名的 site-kit 链接——两种解析方式（按真实路径或按链接所在目录）都找得到。
    const tailwind = join(source, "tailwind.config.js");
    if (await access(tailwind).then(() => true, () => false)) {
        await rm(join(stage, "tailwind.config.js"));
        await symlink(tailwind, join(stage, "tailwind.config.js"), "file");
        const sibling = await realpath(join(source, "..", "site-kit"));
        if (await access(sibling).then(() => true, () => false)) await symlink(sibling, join(run, "site-kit"), "dir");
    }
    const next = createRequire(join(source, "package.json")).resolve("next/dist/bin/next");
    const output = join(run, `${name}.log`);
    const handle = await open(output, "a", 0o600);
    const started = spawn(process.execPath, [next, "dev", "--webpack", "-H", "127.0.0.1", "-p", String(targetPort)], {
        cwd: stage,
        env: { PATH: process.env.PATH, NEXT_TELEMETRY_DISABLED: "1", ...env },
        stdio: ["ignore", handle.fd, handle.fd],
    });
    const exited = once(started, "exit");
    await handle.close();
    for (let attempt = 0; attempt < 240; attempt += 1) {
        if (started.exitCode !== null || started.signalCode !== null) break;
        try {
            if (await ready(`http://127.0.0.1:${targetPort}`)) return { started, exited };
        } catch {
            // 还在编译
        }
        await delay(500);
    }
    throw new Error(`${name} did not start; see ${output}`);
}

// ---- HTTP ----

/** --admin 下，带「用户会话」的管理面请求改走真实 Admin 的 BFF：断言不变，中间多了 Admin。
 *  应用自管入口只用服务身份、公开读取不带身份，这两类始终直连 Core。direct 专门用于证明 Core 自己拒绝的请求
 *  （Admin 的 BFF 会先丢掉不认识的查询参数，那类请求经 Admin 到不了 Core）。 */
function adminRelay(route, token, direct) {
    if (!withAdmin || direct || !token || !adminSessions.has(token)) return null;
    if (!route.startsWith("/manage/content/") || route === SELF || route.startsWith(`${SELF}/`)) return null;
    return `${adminOrigin}/api/content-models${route.slice("/manage/content".length)}`;
}

async function request(method, route, { token, body, audience, expected, direct } = {}) {
    // 路由一律相对 Core 的 /api 前缀书写，并且必须以 "/" 开头（漏掉斜杠会拼成 /apimanage/… 这样的 404）。
    assert.ok(route.startsWith("/"), `route must start with "/": ${route}`);
    const relay = adminRelay(route, token, direct);
    // Admin 的 BFF 要求写请求带 JSON 对象（Admin 界面里的停用、撤权也是这样发的）。
    const json = body !== undefined || (relay !== null && method !== "GET");
    const response = await fetch(relay ?? `${api}${route}`, {
        method,
        // 经 Admin 的第一次请求要等 Next 编译这个路由。
        signal: AbortSignal.timeout(relay === null ? 20000 : 180000),
        headers: {
            ...(relay === null ? (token ? { Authorization: `Bearer ${token}` } : {}) : { Cookie: adminSessions.get(token) }),
            // BFF 对写请求做同源校验：浏览器发的写请求一定带 Origin，这里照发。
            ...(relay !== null && method !== "GET" ? { Origin: adminOrigin } : {}),
            ...(audience ? { "x-mosaic-audience": audience } : {}),
            ...(json ? { "Content-Type": "application/json" } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : json ? { body: "{}" } : {}),
    });
    const payload = await response.json().catch(() => ({}));
    // 经 Admin 时 BFF 成功就直接返回 Core 的 data（没有 code 信封），失败是 { error: 种类, failureCode, fields?, details?, message }。
    const cause = relay === null ? (payload?.data && typeof payload.data === "object" ? payload.data : {}) : payload ?? {};
    const rejected = relay !== null && (!response.ok || typeof cause.error === "string");
    const outcome = relay === null
        ? { code: payload?.code, data: payload?.data, failure: cause.failureCode, error: payload?.error }
        : rejected
            ? { code: cause.error, data: undefined, failure: cause.failureCode, error: cause.message }
            : { code: 200, data: payload, failure: undefined, error: undefined };
    const describe = () => `${method} ${route}${relay === null ? "" : "（经 Admin）"} → HTTP ${response.status} ${JSON.stringify({ ...outcome, fields: payload?.fields, details: cause.details })}`;
    if (expected) assert.ok(expected.includes(response.status), `expected HTTP ${expected}: ${describe()}`);
    return { status: response.status, ...outcome, describe };
}

async function ok(method, route, options = {}) {
    const result = await request(method, route, { ...options, expected: [200, 201] });
    assert.equal(result.code, 200, result.describe());
    return result.data;
}

async function fails(method, route, status, failureCode, options = {}) {
    const result = await request(method, route, { ...options, expected: [status] });
    if (failureCode) assert.equal(result.failure, failureCode, result.describe());
    return result;
}

// 服务令牌由应用自己用派生密钥签发（与 packages/server-sdk 相同的算法）；平台不提供换取服务身份的接口。
const base64url = (value) => Buffer.from(value).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const serviceToken = (serviceKey, audience = "mosaic-internal") => {
    const now = Math.floor(Date.now() / 1000);
    const secret = Buffer.from(hkdfSync("sha256", serviceTokenSecret, "mosaic-service-token-v1", serviceKey, 32)).toString("hex");
    const encoding = (value) => base64url(JSON.stringify(value));
    const head = `${encoding({ alg: "HS256", typ: "JWT" })}.${encoding({ iss: "mosaic", sub: serviceKey, aud: audience, type: "service", iat: now, exp: now + 300, jti: randomUUID() })}`;
    return `${head}.${base64url(createHmac("sha256", secret).update(head).digest())}`;
};

// ---- 真实 Admin（--admin）----

async function adminSession(account) {
    const response = await fetch(`${adminOrigin}/api/session`, {
        method: "POST",
        signal: AbortSignal.timeout(180000),
        headers: { "Content-Type": "application/json", Origin: adminOrigin },
        body: JSON.stringify({ account, password }),
    });
    const payload = await response.json().catch(() => ({}));
    assert.ok(response.ok, `Admin login ${account} → HTTP ${response.status} ${JSON.stringify(payload)}`);
    const cookie = response.headers.get("set-cookie")?.split(";")[0];
    assert.match(cookie ?? "", /^mosaic_admin_session=/, `Admin login ${account} did not set the session cookie`);
    return cookie;
}

/** 直接调用 Admin 的 BFF：不经 request() 的自动改道，可以不带会话、换 Origin，用来单独证明 Admin 自己的边界。 */
async function adminApi(method, route, { cookie, body, origin = adminOrigin } = {}) {
    const response = await fetch(`${adminOrigin}/api/content-models${route}`, {
        method,
        signal: AbortSignal.timeout(180000),
        headers: { ...(cookie ? { Cookie: cookie } : {}), ...(origin ? { Origin: origin } : {}), ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: await response.json().catch(() => ({})) };
}

/** 开发模式下构建工具会给每个元素加 data-morphix-loc（源码位置，含本机临时路径）。断言与落盘都先去掉它。 */
const withoutLocations = (html) => html.replace(/ data-morphix-loc="[^"]*"/g, "");
/** 落盘文件名只用路径部分，查询串（可能是很长的游标）换成短摘要。 */
const pageFile = (path) => `${path.split("?")[0].replace(/[^a-zA-Z0-9]+/g, "_")}${path.includes("?") ? `-${createHash("sha1").update(path).digest("hex").slice(0, 8)}` : ""}`;

/** 页面上所有按钮的文字（去掉图标标签）：判断某个操作入口有没有渲染出来。 */
const buttonTexts = (html) => [...rendered(html).matchAll(/<button\b[^>]*>([\s\S]*?)<\/button>/g)].map(match => match[1].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim());
/** 去掉脚本后的页面，用来判断「界面上渲染了什么」。 */
const rendered = (html) => html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ");
/** 页面去掉标签与脚本后的可见文字，只用于失败信息：断言不通过时能直接看到页面渲染了什么。 */
function excerpt(html) {
    return html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 320);
}

/**
 * Admin 工作区是流式渲染（`(workspace)/loading.tsx`）：页面调用 notFound() 时，HTTP 状态码仍然是先发出去的壳的 200，
 * 「页面不存在」出现在随后流出的内容里。所以这里看渲染结果，不看状态码。
 */
function adminNotFound(page) {
    return page.status === 200 && /<meta name="next-error" content="not-found"\/>/.test(page.html);
}

/** Admin 页面的服务端渲染结果（不执行页面脚本）。 */
async function adminPage(path, person) {
    const response = await fetch(`${adminOrigin}${path}`, { signal: AbortSignal.timeout(180000), headers: person?.admin ? { Cookie: person.admin } : {}, redirect: "manual" });
    const html = withoutLocations(await response.text());
    // 需要逐页核对渲染结果时，把每页的完整 HTML 落到 PILOT_DUMP_PAGES 指向的目录。
    if (process.env.PILOT_DUMP_PAGES) await writeFile(join(process.env.PILOT_DUMP_PAGES, `${pageFile(path)}.${adminNames.get(person?.admin) ?? "anonymous"}.html`), html);
    return { status: response.status, location: response.headers.get("location") ?? "", html, excerpt: excerpt(html) };
}

// ---- 真实 default-site 的 /events 页面（--site）----

/** /events 的服务端渲染结果。语言来自站点的语言 cookie 或 Accept-Language，与线上的解析规则相同。 */
async function eventsPage(path, { locale, language } = {}) {
    const response = await fetch(`${siteOrigin}${path}`, {
        signal: AbortSignal.timeout(180000),
        redirect: "manual",
        headers: { ...(locale ? { Cookie: `mosaic_locale=${locale}` } : {}), ...(language ? { "Accept-Language": language } : {}) },
    });
    const html = withoutLocations(await response.text());
    if (process.env.PILOT_DUMP_PAGES) await writeFile(join(process.env.PILOT_DUMP_PAGES, `site${pageFile(path)}.${locale ?? language ?? "default"}.html`), html);
    const open = (name) => html.match(new RegExp(`<section[^>]*data-content-section="${name}"[^>]*>`))?.[0] ?? "";
    const part = (name) => {
        const at = html.indexOf(`data-content-section="${name}"`);
        return at < 0 ? "" : html.slice(at, html.indexOf("</section>", at));
    };
    return {
        status: response.status,
        html,
        part,
        state: (name) => open(name).match(/ data-content-state="([a-z-]+)"/)?.[1],
        keys: (name) => (open(name).match(/ data-record-keys="([^"]*)"/)?.[1] ?? "").split(" ").filter(Boolean),
        track: () => open("speakers").match(/ data-track="([^"]*)"/)?.[1] ?? "",
    };
}

// ---- 证据 ----

async function identities() {
    assert.equal((await ok("GET", "/setup/status")).isInitialized, false);
    const owner = { account: "pilot-owner", password };
    await ok("POST", "/setup/initialize", { body: owner });
    const root = (await ok("POST", "/login", { body: owner })).accessToken;
    const user = async (account, roleName, menuCodes) => {
        const role = await ok("POST", "/role", { token: root, body: { name: roleName } });
        if (menuCodes.length) await ok("PUT", `/role/${role.id}/perms`, { token: root, body: { menuCodes } });
        const credentials = { account, password };
        const created = await ok("POST", "/register", { token: root, body: credentials });
        await ok("PUT", "/user", { token: root, body: { id: String(created.id), roleIds: [String(role.id)] } });
        const token = (await ok("POST", "/login", { body: credentials })).accessToken;
        return { token, roleId: String(role.id), ...(await seat(account, token)) };
    };
    // --admin 下每个账号再经真实 Admin 登录一次：之后带这个用户令牌的管理面请求自动改走 Admin 的 BFF。
    const seat = async (account, token) => {
        if (!withAdmin) return {};
        const admin = await adminSession(account);
        adminSessions.set(token, admin);
        adminNames.set(admin, account);
        return { admin };
    };
    const people = {
        root: { token: root, ...(await seat(owner.account, root)) },
        developer: await user("pilot-developer", "pilot-developer", ["platform:content-model:define", "platform:content-model:activate", "platform:content-model:grant"]),
        siteOperator: await user("pilot-site-operator", "pilot-site-operator", ["platform:content:read", "platform:content:write"]),
        appDeveloper: await user("pilot-app-developer", "pilot-app-developer", []),
        appManager: await user("pilot-app-manager", "pilot-app-manager", []),
        appOperator: await user("pilot-app-operator", "pilot-app-operator", []),
        viewer: await user("pilot-viewer", "pilot-viewer", []),
    };
    if (withBrowser) people.browserDeveloper = await user("pilot-browser-dev", "pilot-browser-dev", ["platform:content-model:define"]);
    const contentGrants = ["content-model:define", "content-record:read", "content-record:write"];
    const apps = {};
    for (const [key, grants] of [["events", contentGrants], ["events-twin", contentGrants], ["billing", []]]) {
        await ok("POST", "/system/services", { token: root, body: { key, name: key, baseUrl: `http://127.0.0.1:${key.length}`, enabled: true, trustLevel: "first-party", grants } });
        // 服务令牌五分钟过期：每次使用时现签，与 server-sdk 的用法一致
        apps[key] = { get token() { return serviceToken(key); } };
    }
    // 应用归属内的第一份授权只能由安装管理者给出：被委派之后，应用管理者才能自己分配模型权限
    await ok("PUT", "/manage/content/app/events/grants", { token: root, body: { modelKey: "", subjectType: "role", subjectId: people.appDeveloper.roleId, actions: ["define"] } });
    await ok("PUT", "/manage/content/app/events/grants", { token: root, body: { modelKey: "", subjectType: "role", subjectId: people.appManager.roleId, actions: ["manage"] } });
    pass("身份与应用登记", `空库初始化、超管、开发者、站内运营、应用开发者/管理者/运营、只读查看者、三个已登记应用（events、同名的 events-twin、没有任何内容能力的 billing）${withAdmin ? "；每个账号都经真实 Admin 登录，管理面请求走 Admin 的 BFF" : ""}`);
    return { ...people, ...apps };
}

async function siteDefinition(who) {
    const created = await ok("POST", `${SITE}/models`, { token: who.developer.token, body: activitySettings });
    assert.equal(created.status, "candidate");
    await fails("POST", `${SITE}/models`, 403, undefined, { token: who.siteOperator.token, body: activitySettings });
    const revised = await ok("PUT", `${SITE}/models/activity-settings/candidate`, {
        token: who.developer.token,
        body: {
            expectedCandidateRevision: created.candidateRevision,
            definition: { ...activitySettings, label: { ...activitySettings.label, "en-US": "Activity settings (revised)" } },
        },
    });
    assert.equal(revised.candidateRevision, created.candidateRevision + 1);
    const active = await ok("POST", `${SITE}/models/activity-settings/activate`, { token: who.developer.token, body: { expectedCandidateRevision: revised.candidateRevision } });
    assert.equal(active.status, "active");
    await ok("PUT", `${SITE}/models/activity-settings/access`, { token: who.developer.token, body: { isPublic: true } });
    assert.deepEqual(await ok("GET", `${PUBLIC}/site/activity-settings`), { status: "missing" });
    const groups = await ok("GET", "/manage/content/menus?locale=zh-CN", { token: who.siteOperator.token });
    const group = groups.find((entry) => entry.group === "events");
    // 菜单标签按语言整包返回，由界面按语言取用；无菜单权(没有任何内容授权)的主体得到空列表。
    assert.equal(group.label["zh-CN"], "活动");
    assert.equal(group.label["en-US"], "Events");
    assert.ok(group.items.some((item) => item.modelKey === "activity-settings" && item.canWrite));
    await fails("GET", "/manage/content/menus?locale=fr-FR", 400, "CONTENT_LOCALE_INVALID", { token: who.siteOperator.token });
    assert.equal((await ok("GET", "/manage/content/menus", { token: who.appOperator.token })).length, 0);
    if (withSite) await siteDefault();
    pass("从后台定义、启用并配置菜单", "开发者建站内模型、改候选、启用并确认公开范围；运营无建模权（403）；启用但未填写时公开端是缺省结果；菜单分组来自模型定义，按权限出现");
}

async function siteRecord(who) {
    const route = `${SITE}/models/activity-settings/records/_singleton`;
    const values = (name, url, open) => ({ shared: { registrationUrl: url, registrationOpen: open }, localized: { "en-US": { name: `${name} (EN)` }, "zh-CN": { name } } });
    const saved = await ok("PUT", route, { token: who.siteOperator.token, body: { values: values("春季活动", "https://example.com/register", true), expectedDefinitionRevision: 1 } });
    assert.deepEqual([saved.outcome, saved.record.revision], ["created", 1]);
    // 不带修订的保存只表示创建：单条已被别人填写时是重复创建（设计：重复创建单例被拒绝），不能拿别人的修订盲写。
    await fails("PUT", route, 409, "CONTENT_RECORD_CONFLICT", { token: who.siteOperator.token, body: { values: values("盲写", "/", true), expectedDefinitionRevision: 1 } });
    const updated = await ok("PUT", route, { token: who.siteOperator.token, body: { values: { localized: { "zh-CN": { name: "春季开发者活动" } } }, expectedDefinitionRevision: 1, expectedRevision: 1 } });
    assert.deepEqual([updated.outcome, updated.record.revision, updated.record.values.localized["en-US"].name, updated.record.values.shared.registrationUrl], ["updated", 2, "春季活动 (EN)", "https://example.com/register"]);
    await fails("PUT", route, 400, "CONTENT_FIELDS_INVALID", { token: who.siteOperator.token, body: { values: { shared: { registrationOpen: "yes" } }, expectedDefinitionRevision: 1, expectedRevision: 2 } });
    await fails("PUT", route, 400, "CONTENT_FIELDS_INVALID", { token: who.siteOperator.token, body: { values: { shared: { registrationUrl: "javascript:alert(1)" } }, expectedDefinitionRevision: 1, expectedRevision: 2 } });
    assert.equal((await ok("GET", `${PUBLIC}/site/activity-settings?locale=zh-CN`)).data.name, "春季开发者活动");
    if (withAdmin) await adminSitePages(who);
    pass("运营填写两语种活动设置", "保存即生效；重复创建单例被拒（409，提示带上当前修订）；过期修订被拒（409，提示重新加载）；只改一种语言不覆盖另一种；类型不符与不安全的链接返回字段错误");
}

async function appDeclaration(who) {
    const token = who.events.token;
    const created = await ok("POST", `${SELF}/models/speakers/declarations`, { token, body: { version: 1, definition: speakers() } });
    assert.equal(created.outcome, "created");
    assert.equal((await ok("GET", `${SELF}/models`, { token })).length, 1);
    await fails("POST", `${SELF}/models/speakers/records`, 409, "CONTENT_DEFINITION_INVALID", { token, body: { values: {}, expectedDefinitionRevision: 0 } });
    assert.equal((await ok("POST", `${SELF}/models/speakers/declarations`, { token, body: { version: 1, definition: speakers() } })).outcome, "unchanged");
    await fails("POST", `${SELF}/models/speakers/declarations`, 409, "CONTENT_DECLARATION_CONFLICT", { token, body: { version: 1, definition: speakers([{ key: "extra", type: "text", label: t("额外") }]) } });
    // 应用自管入口只认服务身份：后台用户会话(哪怕有站内内容权限)在服务令牌校验处就是 401；这一层没有「新建模型」路由。
    await fails("GET", `${SELF}/models`, 401, undefined, { token: who.siteOperator.token });
    await fails("POST", `${SELF}/models`, 404, undefined, { token });
    pass("应用凭据提交候选并查询定义", "服务令牌声明模型、幂等重放得到确认；同一声明版本不能对应不同定义；未启用的模型不能写记录；后台用户会话不能走应用自管入口（401）");
}

async function appActivation(who) {
    const route = "/manage/content/app/events";
    const grant = { modelKey: "speakers", subjectType: "role", subjectId: who.appOperator.roleId, actions: ["read", "write"] };
    await fails("POST", `${route}/models/speakers/activate`, 403, undefined, { token: who.appDeveloper.token, body: { expectedCandidateRevision: 1 } });
    await fails("PUT", `${route}/grants`, 403, undefined, { token: who.appDeveloper.token, body: grant });
    const activated = await ok("POST", `${route}/models/speakers/activate`, { token: who.appManager.token, body: { expectedCandidateRevision: 1 } });
    assert.equal(activated.definitionRevision, 1);
    assert.deepEqual(await ok("GET", `${PUBLIC}/app/events/speakers/records?locale=zh-CN`), { status: "missing" });
    await ok("PUT", `${route}/models/speakers/access`, { token: who.appManager.token, body: { isPublic: true } });
    await ok("PUT", `${route}/grants`, { token: who.appManager.token, body: grant });
    await ok("PUT", `${route}/grants`, { token: who.appManager.token, body: { ...grant, subjectId: who.viewer.roleId, actions: ["read"] } });
    assert.equal((await ok("GET", `${route}/models/speakers/records`, { token: who.appOperator.token })).items.length, 0);
    // 只读的受限运营能看不能写：读授权不隐含写授权。
    await fails("PUT", `${route}/models/speakers/records/s-001`, 403, undefined, { token: who.viewer.token, body: { values: { shared: { internalNote: "viewer" } }, expectedDefinitionRevision: 1, expectedRevision: 1 } });
    pass("应用管理者启用、确认公开范围并分配权限", "应用开发者能提交但不能启用、不能分配权限（403）；应用管理者启用模型，公开范围单独确认后才对外可读，记录权限另行授予运营（读写）与只读查看者（只读，写入 403）");
}

async function appRecords(who) {
    const token = who.events.token;
    const route = `${SELF}/models/speakers/records`;
    const total = 12;
    for (let index = 0; index < total; index += 1) {
        const key = `s-${String(index + 1).padStart(3, "0")}`;
        const saved = await ok("POST", route, {
            token,
            body: {
                recordKey: key,
                values: {
                    shared: { track: tracks[index % 3].key, internalNote: `private ${key}` },
                    localized: { "en-US": { name: `Speaker ${index + 1}`, bio: `Bio ${index + 1}` }, ...(index % 4 === 0 ? {} : { "zh-CN": { name: `讲师 ${index + 1}`, bio: `简介 ${index + 1}` } }) },
                },
                expectedDefinitionRevision: 1,
            },
        });
        assert.equal(saved.outcome, "created");
    }
    await fails("POST", route, 409, "CONTENT_RECORD_CONFLICT", { token, body: { recordKey: "s-001", values: {}, expectedDefinitionRevision: 1 } });
    assert.equal((await ok("GET", route, { token })).items.length, 0, "新记录默认隐藏");
    const all = await ok("GET", `${route}?state=all`, { token });
    assert.equal(all.items.length, total);
    assert.ok(all.items.every((item) => item.values.shared.internalNote.startsWith("private ")));
    if (withSite) await siteEmpty();
    pass("应用管理本应用的讲师记录", `服务身份写入 ${total} 条（两语种，其中 3 条缺中文）并读回；重复的记录键被拒（409）；新记录默认隐藏；内部备注只出现在管理接口`);
}

async function appEvolution(who) {
    const token = who.events.token;
    const route = "/manage/content/app/events";
    // 新增的可选字段：省略 public 时默认私有(不对外输出)，这里按「新增一个对外展示的头衔」声明为公开。
    // 已有私有字段改公开是另一回事——见下方 internalNote 的用例(被拒)。
    const optional = { key: "title", type: "text", label: t("头衔", "Title"), localized: true, public: true, maxLength: 60 };
    const declare = (version, definition) => ok("POST", `${SELF}/models/speakers/declarations`, { token, body: { version, definition } });
    const activating = (candidateRevision) => ({ token: who.appManager.token, body: { expectedCandidateRevision: candidateRevision } });
    const accepted = await declare(2, speakers([optional]));
    assert.equal(accepted.outcome, "accepted");
    await fails("POST", `${SELF}/models/speakers/declarations`, 409, "CONTENT_DECLARATION_STALE", { token, body: { version: 1, definition: speakers() } });
    const incompatible = await declare(3, { ...speakers(), fields: speakers().fields.filter((field) => field.key !== "bio") });
    await fails("POST", `${route}/models/speakers/activate`, 409, "CONTENT_INCOMPATIBLE_DEFINITION", activating(incompatible.model.candidateRevision));
    const exposed = await declare(4, { ...speakers([optional]), fields: speakers([optional]).fields.map((field) => (field.key === "internalNote" ? { ...field, public: true } : field)) });
    await fails("POST", `${route}/models/speakers/activate`, 409, "CONTENT_FIELD_BECOMES_PUBLIC", activating(exposed.model.candidateRevision));
    const restored = await declare(5, speakers([optional]));
    const current = await ok("POST", `${route}/models/speakers/activate`, activating(restored.model.candidateRevision));
    assert.equal(current.definitionRevision, 2);
    await fails("PUT", `${SELF}/models/speakers/records/s-002`, 409, "CONTENT_REVISION_CONFLICT", { token, body: { values: { shared: { internalNote: "stale form" } }, expectedDefinitionRevision: 1, expectedRevision: 1 } });
    const fresh = await ok("PUT", `${SELF}/models/speakers/records/s-002`, { token, body: { values: { localized: { "zh-CN": { title: "架构师" } } }, expectedDefinitionRevision: 2, expectedRevision: 1 } });
    assert.deepEqual([fresh.record.values.shared.track, fresh.record.values.localized["zh-CN"].name, fresh.record.values.localized["zh-CN"].title], ["b", "讲师 2", "架构师"]);
    // 此刻 12 条都还没显示：对外是缺省结果；显示后的对外读取在「运营筛选、编辑、隐藏与归档」一步验证。
    assert.deepEqual(await ok("GET", `${PUBLIC}/app/events/speakers/records/s-002?locale=zh-CN`), { status: "missing" }, "尚未显示的记录对外不存在");
    if (withAdmin) await adminAppModelPages(who);
    pass("定义演进", "新增可选字段后原值保留；旧表单基线的写入被拒（409 CONTENT_REVISION_CONFLICT）；尚未显示的记录对外是缺省结果；已过时的声明版本、删除字段、把私有字段改为公开的定义都在确认版本时被拒");
}

async function operatorEdits(who) {
    const token = who.appOperator.token;
    const route = "/manage/content/app/events/models/speakers/records";
    const all = await ok("GET", `${route}?state=all`, { token });
    assert.equal(all.items.length, 12);
    for (const item of all.items) await ok("PATCH", `${route}/${item.recordKey}/visibility`, { token, body: { visible: true, expectedRevision: item.revision } });
    const edited = await ok("PUT", `${route}/s-003`, { token, body: { values: { localized: { "zh-CN": { name: "改名的讲师" } }, shared: { internalNote: "changed by operator" } }, expectedDefinitionRevision: 2, expectedRevision: 2 } });
    assert.equal(edited.record.revision, 3);
    await ok("PATCH", `${route}/s-006/visibility`, { token, body: { visible: false, expectedRevision: 2 } });
    await ok("DELETE", `${route}/s-009`, { token, body: { expectedRevision: 2 } });
    await fails("PUT", `${route}/s-009`, 409, "CONTENT_RECORD_ARCHIVED", { token, body: { values: { shared: { internalNote: "x" } }, expectedDefinitionRevision: 2, expectedRevision: 3 } });
    await fails("PATCH", `${route}/s-010/visibility`, 409, "CONTENT_REVISION_CONFLICT", { token, body: { visible: false, expectedRevision: 1 } });
    const backend = ["s-002", "s-005", "s-008", "s-011"];
    const keys = [];
    let cursor;
    do {
        const page = await ok("GET", `${route}?track=b&limit=2${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`, { token });
        keys.push(...page.items.map((item) => item.recordKey));
        cursor = page.nextCursor ?? undefined;
    } while (cursor);
    assert.deepEqual(keys, backend);
    await fails("GET", `${route}?track=b&internalNote=x`, 400, "CONTENT_FILTER_INVALID", { token });
    await fails("GET", `${route}?track=b&limit=2&sort=name`, 400, "CONTENT_FILTER_INVALID", { token, direct: true });
    // 经 Admin 时也一样：BFF 分不清「排序参数」和「字段键」，原样带给 Core，由 Core 按模型定义拒绝。Admin 不比 Core 更宽。
    if (withAdmin) await fails("GET", `${route}?track=b&limit=2&sort=name`, 400, "CONTENT_FILTER_INVALID", { token });
    const zh = await ok("GET", `${PUBLIC}/app/events/speakers/records?locale=zh-CN&track=b&limit=2`);
    assert.deepEqual([zh.items.map((item) => item.recordKey), zh.items.map((item) => item.fieldLocales.name)], [["s-002", "s-005"], ["zh-CN", "en-US"]]);
    assert.ok(zh.items.every((item) => !("internalNote" in item.data)));
    const en = await ok("GET", `${PUBLIC}/app/events/speakers/records?locale=en-US&track=b&limit=2`);
    const rest = await ok("GET", `${PUBLIC}/app/events/speakers/records?locale=en-US&track=b&limit=2&cursor=${encodeURIComponent(en.nextCursor)}`);
    assert.deepEqual([...en.items, ...rest.items].map((item) => item.recordKey), backend);
    assert.equal(rest.nextCursor, null);
    await fails("GET", `${PUBLIC}/app/events/speakers/records?locale=en-US&track=b&limit=2&cursor=${encodeURIComponent(zh.nextCursor)}`, 400, "CONTENT_CURSOR_INVALID");
    // 定义演进后的单条对外读取：填写过的新字段正常输出；没填过的条目里这个字段不出现；缺中文的条目回退英文并标明实际语言。
    const titled = await ok("GET", `${PUBLIC}/app/events/speakers/records/s-002?locale=zh-CN`);
    assert.deepEqual([titled.status, titled.data.title, titled.data.name, titled.data.track], ["ready", "架构师", "讲师 2", "b"]);
    const untitled = await ok("GET", `${PUBLIC}/app/events/speakers/records/s-005?locale=zh-CN`);
    assert.deepEqual([untitled.status, "title" in untitled.data, untitled.fieldLocales.name, "internalNote" in untitled.data], ["ready", false, "en-US", false]);
    if (withAdmin) await adminRecordPages(who);
    if (withSite) await sitePages();
    pass("运营筛选、编辑、隐藏与归档", "12 条讲师逐条显示；编辑推修订；隐藏与归档带修订条件，过期修订被拒；归档后不可再改；方向筛选在库端完成后稳定分页（track=b：s-002、s-005、s-008、s-011，两页）；私有字段与排序明确拒绝；公开端不含内部备注，缺中文的记录回退英文，没填过的新字段不输出；换语言的游标被拒（400 CONTENT_CURSOR_INVALID）");
}

async function separation(who) {
    const twinToken = who["events-twin"].token;
    const twin = await ok("POST", `${SELF}/models/speakers/declarations`, { token: twinToken, body: { version: 1, definition: speakers() } });
    assert.equal(twin.outcome, "created");
    await ok("PUT", "/manage/content/app/events-twin/grants", { token: who.root.token, body: { modelKey: "", subjectType: "role", subjectId: who.appManager.roleId, actions: ["manage"] } });
    await ok("POST", "/manage/content/app/events-twin/models/speakers/activate", { token: who.appManager.token, body: { expectedCandidateRevision: twin.model.candidateRevision } });
    assert.equal((await ok("GET", `${SELF}/models/speakers/records?state=all`, { token: twinToken })).items.length, 0);
    await fails("GET", "/manage/content/app/events-twin/models", 404, "CONTENT_SCOPE_NOT_FOUND", { token: who.appOperator.token });
    await fails("PUT", "/manage/content/app/events/grants", 403, undefined, { token: who.appOperator.token, body: { modelKey: "speakers", subjectType: "role", subjectId: who.appOperator.roleId, actions: ["read", "write", "manage"] } });
    await fails("GET", `${SITE}/models`, 403, undefined, { token: who.appOperator.token });
    await fails("PUT", "/manage/content/app/events/models/speakers/records/s-001", 403, undefined, { token: who.appDeveloper.token, body: { values: { shared: { internalNote: "developer without record grant" } }, expectedDefinitionRevision: 2, expectedRevision: 2 } });
    await fails("PUT", `${SITE}/models/activity-settings/records/_singleton`, 403, undefined, { token: who.appOperator.token, body: { values: { shared: { registrationOpen: false } }, expectedDefinitionRevision: 1, expectedRevision: 1 } });
    await fails("GET", `${SITE}/models/activity-settings/records/_singleton`, 403, undefined, { token: who.appOperator.token });
    await fails("GET", `${SELF}/models`, 403, undefined, { token: who.billing.token });
    // audience 不符的令牌在签名校验处就是 401(不是授权层面的 403)：拿 events 的令牌冒充别的应用。
    await fails("GET", `${SELF}/models`, 401, undefined, { token: who.events.token, audience: "billing" });
    await fails("GET", `${SITE}/models`, 401, undefined, { token: who.events.token });
    await fails("GET", `${SELF}/models`, 401, undefined, { token: who.root.token });
    assert.deepEqual(await ok("GET", `${PUBLIC}/app/unknown/speakers/records`), { status: "missing" });
    assert.deepEqual(await ok("GET", `${PUBLIC}/app/events/speakers`), { status: "missing" });
    const grantRows = await ok("GET", "/manage/content/app/events/grants?modelKey=speakers", { token: who.appManager.token });
    const revoked = await ok("DELETE", `/manage/content/app/events/grants/${grantRows.find((row) => row.subjectId === who.appOperator.roleId).id}?modelKey=speakers`, { token: who.appManager.token });
    assert.ok(!revoked.some((row) => row.subjectId === who.appOperator.roleId));
    await fails("GET", "/manage/content/app/events/models/speakers/records", 404, undefined, { token: who.appOperator.token });
    if (withAdmin) {
        // 撤权后的新请求：Admin 不缓存授权，运营的页面随即打不开；没有被撤权的只读查看者照常可读。
        const revokedPage = await adminPage("/content-models/records/app/events/speakers", who.appOperator);
        assert.ok(adminNotFound(revokedPage) && !revokedPage.html.includes("改名的讲师"), `撤权后运营打不开记录页：${revokedPage.excerpt}`);
        assert.equal((await adminPage("/content-models/records/app/events/speakers", who.viewer)).status, 200, "未被撤权的只读查看者仍然可读");
    }
    pass("权限分离与撤权", "同名模型互不可见（events-twin 的 speakers 是空的）；无归属的访问是 404；运营不能给自己授权（403）；没有内容能力的应用 403；换 audience 的令牌、服务令牌与管理令牌混用一律 401；未登记应用与单条模型在公开端是缺省结果；撤权后的新请求立即 404");
}

async function explicitAccess(who) {
    // 站内显式授权：模型启用 accessMode:"explicit" 后，记录权限只来自按模型授权——platform:content:read|write 不再覆盖它。
    const created = await ok("POST", `${SITE}/models`, { token: who.developer.token, body: pressKit });
    const active = await ok("POST", `${SITE}/models/press-kit/activate`, { token: who.developer.token, body: { expectedCandidateRevision: created.candidateRevision } });
    assert.equal(active.status, "active");
    const explicit = await ok("PUT", `${SITE}/models/press-kit/access`, { token: who.developer.token, body: { isPublic: false, accessMode: "explicit" } });
    assert.equal(explicit.accessMode, "explicit");
    const route = `${SITE}/models/press-kit/records/_singleton`;
    const definitionRevision = explicit.definitionRevision;
    const values = { shared: { note: "内部资料" }, localized: { "en-US": { name: "Press kit" }, "zh-CN": { name: "媒体资料" } } };
    // 未授权：有 platform:content:read|write 的站内运营读写记录都被拒；管理码能看到结构，但不因此读得到记录。
    // 403 的失败码断言走直连：Admin 共享的通用错误映射（core.ts 对 401/403 快速归并）不带 failureCode，经 Admin 只断言状态。
    await fails("GET", route, 403, undefined, { token: who.siteOperator.token });
    await fails("GET", route, 403, "CONTENT_FORBIDDEN", { token: who.siteOperator.token, direct: true });
    await fails("PUT", route, 403, "CONTENT_FORBIDDEN", { token: who.siteOperator.token, body: { values, expectedDefinitionRevision: definitionRevision }, direct: true });
    await fails("GET", route, 403, "CONTENT_FORBIDDEN", { token: who.developer.token, direct: true });
    assert.equal((await ok("GET", `${SITE}/models/press-kit`, { token: who.developer.token })).accessMode, "explicit");
    // 按模型授 read+write 后恢复。
    await ok("PUT", `${SITE}/grants`, { token: who.developer.token, body: { modelKey: "press-kit", subjectType: "role", subjectId: who.siteOperator.roleId, actions: ["read", "write"] } });
    const saved = await ok("PUT", route, { token: who.siteOperator.token, body: { values, expectedDefinitionRevision: definitionRevision } });
    assert.deepEqual([saved.outcome, saved.record.revision], ["created", 1]);
    assert.equal((await ok("GET", route, { token: who.siteOperator.token })).record.values.localized["zh-CN"].name, "媒体资料");
    // 只授 read：读得到、写不了。
    await ok("PUT", `${SITE}/grants`, { token: who.developer.token, body: { modelKey: "press-kit", subjectType: "role", subjectId: who.viewer.roleId, actions: ["read"] } });
    assert.equal((await ok("GET", route, { token: who.viewer.token })).record.recordKey, "_singleton");
    await fails("PUT", route, 403, "CONTENT_FORBIDDEN", { token: who.viewer.token, body: { values: { shared: { note: "越权" } }, expectedDefinitionRevision: definitionRevision, expectedRevision: 1 }, direct: true });
    // 只授 write：写得进、读不到（显式分支按动作精确匹配，写不隐含读）。
    await ok("PUT", `${SITE}/grants`, { token: who.developer.token, body: { modelKey: "press-kit", subjectType: "role", subjectId: who.appDeveloper.roleId, actions: ["write"] } });
    const rewritten = await ok("PUT", route, { token: who.appDeveloper.token, body: { values: { shared: { note: "应用开发者补写" } }, expectedDefinitionRevision: definitionRevision, expectedRevision: 1 } });
    assert.deepEqual([rewritten.outcome, rewritten.record.revision], ["updated", 2]);
    await fails("GET", route, 403, "CONTENT_FORBIDDEN", { token: who.appDeveloper.token, direct: true });
    // 授权形状的边界：模型级只有 read/write；继承模式的模型拒绝按模型授权；站内没有作用域级授权。
    await fails("PUT", `${SITE}/grants`, 400, "CONTENT_INPUT_INVALID", { token: who.developer.token, body: { modelKey: "press-kit", subjectType: "role", subjectId: who.viewer.roleId, actions: ["manage"] } });
    await fails("PUT", `${SITE}/grants`, 409, "CONTENT_GRANT_NOT_APPLICABLE", { token: who.developer.token, body: { modelKey: "activity-settings", subjectType: "role", subjectId: who.viewer.roleId, actions: ["read"] } });
    await fails("PUT", `${SITE}/grants`, 400, "CONTENT_INPUT_INVALID", { token: who.developer.token, body: { modelKey: "", subjectType: "role", subjectId: who.viewer.roleId, actions: ["manage"] } });
    // 菜单按模型授权出现：被授权的运营看得到可写的媒体资料，只读者看得到但没有写入口。
    const items = async (token) => (await ok("GET", "/manage/content/menus?locale=zh-CN", { token })).flatMap((group) => group.items).filter((item) => item.modelKey === "press-kit");
    assert.equal((await items(who.siteOperator.token)).some((item) => item.canWrite), true, "已授权的运营在菜单里看到可写的媒体资料");
    assert.equal((await items(who.viewer.token)).some((item) => item.canWrite === false), true, "只读者在菜单里看到不可写的媒体资料");
    // 撤权立即生效；未公开的模型在公开端是缺省结果。
    const rows = await ok("GET", `${SITE}/grants?modelKey=press-kit`, { token: who.developer.token });
    const revoked = await ok("DELETE", `${SITE}/grants/${rows.find((row) => row.subjectId === who.siteOperator.roleId).id}?modelKey=press-kit`, { token: who.developer.token });
    assert.ok(!revoked.some((row) => row.subjectId === who.siteOperator.roleId));
    await fails("PUT", route, 403, "CONTENT_FORBIDDEN", { token: who.siteOperator.token, body: { values: { shared: { note: "撤权后" } }, expectedDefinitionRevision: definitionRevision, expectedRevision: 2 }, direct: true });
    assert.deepEqual(await ok("GET", `${PUBLIC}/site/press-kit`), { status: "missing" });
    pass("站内显式授权", "显式模型的记录权限只来自按模型授权：有 platform:content:read|write 的运营在授权前读写 403，管理码只看得到结构；授 read+write 后可写可读，只授 read 写被拒、只授 write 读被拒（写不隐含读）；模型级授权只有 read/write（manage 被拒 400），继承模型拒绝按模型授权（409），站内没有作用域级授权（400）；菜单按授权出现；撤权立即生效；未公开模型在公开端缺省");
}

async function appLifecycle(who) {
    const row = (await ok("GET", "/system/services", { token: who.root.token })).find((entry) => entry.key === "events");
    const entry = { name: row.name, baseUrl: row.baseUrl, trustLevel: row.trustLevel, grants: row.grants, expectedRevision: row.configurationRevision, expectedServiceId: row.id };
    await ok("PUT", "/system/services/events", { token: who.root.token, body: { ...entry, enabled: false } });
    await fails("GET", "/manage/content/app/events/models", 410, "CONTENT_APP_DISABLED", { token: who.appManager.token });
    await fails("GET", `${SELF}/models`, 403, undefined, { token: who.events.token });
    assert.deepEqual(await ok("GET", `${PUBLIC}/app/events/speakers/records?locale=zh-CN`), { status: "missing" });
    if (withAdmin) {
        const page = await adminPage("/content-models/models/app/events/speakers", who.appManager);
        // 开发模式会把整份界面文案内联进脚本：判断界面上有没有渲染某段文字，必须看去掉脚本后的页面。
    const view = rendered(page.html);
    const management = ["保存候选", "确认版本并启用", "停用模型", "保存公开范围", "添加授权"].filter(label => buttonTexts(page.html).includes(label));
    assert.deepEqual([page.status, view.includes("应用已停用，内容管理不可用"), view.includes("候选定义（JSON）"), management], [200, true, false, []], "Admin 对停用的应用显示停用说明，不再渲染管理界面");
    }
    if (withSite) await siteAppDisabled();
    await ok("PUT", "/system/services/events", { token: who.root.token, body: { ...entry, enabled: true, expectedRevision: row.configurationRevision + 1 } });
    assert.equal((await ok("GET", `${SELF}/models/speakers/records?state=all`, { token: who.events.token })).items.length, 12);
    const disabled = await ok("POST", "/manage/content/app/events/models/speakers/deactivate", { token: who.appManager.token });
    assert.equal(disabled.status, "disabled");
    assert.deepEqual(await ok("GET", `${PUBLIC}/app/events/speakers/records?locale=zh-CN`), { status: "missing" });
    await ok("POST", "/manage/content/app/events/models/speakers/activate", { token: who.appManager.token, body: { expectedCandidateRevision: disabled.candidateRevision } });
    pass("停止访问后记录保留", "停用应用：管理 410、服务身份 403、公开缺省；恢复后 12 条记录仍在；停用模型后公开端立即缺省，重新启用后恢复");
}

/** 构建并加载 client-sdk：证据读的是 Node 端实际发布的入口（dist/index.js），站点页面的服务端渲染用的也是它。 */
async function clientSdkModule() {
    const require = createRequire(import.meta.url);
    const clientSdk = join(coreRoot, "..", "client-sdk");
    const tsc = createRequire(join(clientSdk, "package.json")).resolve("typescript/bin/tsc");
    const build = spawn(process.execPath, [tsc, "-p", clientSdk], { cwd: clientSdk, stdio: "ignore" });
    assert.equal((await once(build, "exit"))[0], 0, "client-sdk build failed");
    return require(join(clientSdk, "dist", "index.js"));
}

async function sdkReads(who) {
    const { createMosaicClient, ContentEntriesSDK } = await clientSdkModule();
    // 每次读取用新的客户端：BaseHttpService 会对相同的 GET 做短暂去重，证据里要读到的是改值之后的结果
    const entries = () => new ContentEntriesSDK(createMosaicClient({ apiBaseUrl: api, timeout: 10000 }).http);
    const zh = await entries().getSingleton({ model: "activity-settings", locale: "zh-CN" });
    const en = await entries().getSingleton({ model: "activity-settings", locale: "en-US" });
    assert.deepEqual([zh.data.name, zh.data.registrationOpen, en.data.name, en.fieldLocales.name], ["春季开发者活动", true, "春季活动 (EN)", "en-US"]);
    const hidden = await entries().getRecord({ scope: "app:events", model: "speakers", recordKey: "s-006", locale: "zh-CN" });
    assert.equal(hidden, null);
    assert.equal(await entries().getRecord({ scope: "app:events", model: "speakers", recordKey: "s-009", locale: "zh-CN" }), null);
    const visible = await entries().getRecord({ scope: "app:events", model: "speakers", recordKey: "s-003", locale: "zh-CN" });
    assert.deepEqual([visible.recordKey, visible.data.name, "internalNote" in visible.data], ["s-003", "改名的讲师", false]);
    const keys = [];
    let cursor;
    do {
        const page = await entries().list({ scope: "app:events", model: "speakers", locale: "zh-CN", filter: { track: "b" }, limit: 2, ...(cursor ? { cursor } : {}) });
        assert.notEqual(page, null);
        keys.push(...page.items.map((item) => item.recordKey));
        cursor = page.nextCursor ?? undefined;
    } while (cursor);
    assert.deepEqual(keys, ["s-002", "s-005", "s-008", "s-011"]);
    const fallback = await entries().list({ scope: "app:events", model: "speakers", locale: "zh-CN", filter: { track: "a" }, limit: 10 });
    const byKey = (key) => fallback.items.find((item) => item.recordKey === key);
    // 缺中文的是 s-001、s-005、s-009：track=a 里只有 s-001 回退英文；其余按所请求的语言输出。
    assert.deepEqual(fallback.items.map((item) => item.recordKey), ["s-001", "s-004", "s-007", "s-010"]);
    assert.deepEqual([byKey("s-001").fieldLocales.name, byKey("s-001").data.name, byKey("s-004").fieldLocales.name, byKey("s-004").data.name], ["en-US", "Speaker 1", "zh-CN", "讲师 4"]);
    await assert.rejects(entries().list({ scope: "app:events", model: "speakers", locale: "zh-CN", filter: { internalNote: "x" } }), (error) => error.status === 400);
    await assert.rejects(entries().getSingleton({ model: "activity-settings", locale: "fr-FR" }), (error) => error.status === 400);
    assert.deepEqual(await entries().list({ scope: "app:billing", model: "speakers", locale: "zh-CN" }), null);
    pass("Node SDK 读取", "单条两语种、多条按方向筛选并翻页（s-002、s-005、s-008、s-011）、缺中文的记录回退英文并报告 fieldLocales.name=en-US、隐藏与归档是 null、公开数据不含内部备注；私有字段筛选与未启用语言抛错，不降格为空结果");
    return { entries };
}

// ---- 页面证据：以下两组只在 --admin / --site 下执行 ----

/** Admin 的入口页、表单与 BFF：站内模型启用并填写之后。 */
async function adminSitePages(who) {
    const index = await adminPage("/content-models", who.siteOperator);
    assert.equal(index.status, 200, "运营打开内容模型入口页");
    assert.match(index.html, /href="\/content-models\/records\/site\/activity-settings"/, "入口页按定义里的分组列出可进入的模型");
    assert.ok(rendered(index.html).includes("活动设置"), "模型名称取自定义");
    // 未登录被送到登录页；没有任何内容权限的账号打不开记录页（菜单是可见性的唯一来源）。
    assert.ok((await adminPage("/content-models")).location.endsWith("/login"), "未登录访问内容模型页被送到登录页");
    const outsider = await adminPage("/content-models/records/site/activity-settings", who.appDeveloper);
    assert.ok(adminNotFound(outsider) && !outsider.html.includes("春季开发者活动"), `没有内容权限的账号打不开记录页：${outsider.excerpt}`);
    const form = await adminPage("/content-models/records/site/activity-settings", who.siteOperator);
    assert.equal(form.status, 200, "运营打开单条表单");
    assert.match(form.html, /value="春季开发者活动"/, "表单里是刚保存的值");
    assert.match(form.html, /value="https:\/\/example\.com\/register"/, "共享字段原样出现");
    const model = await adminPage("/content-models/models/site/activity-settings", who.developer);
    assert.equal(model.status, 200, "开发者打开模型页");
    assert.ok(rendered(model.html).includes("已启用") && rendered(model.html).includes("registrationUrl"), "模型页显示启用状态与生效定义的字段");
    // BFF 把 Core 的失败码、字段错误和原因文案原样带回；不带修订的保存仍然是重复创建。
    const route = "/site/models/activity-settings/records/_singleton";
    const blind = await adminApi("PUT", route, { cookie: who.siteOperator.admin, body: { values: { localized: { "zh-CN": { name: "Admin 盲写" } } }, expectedDefinitionRevision: 1 } });
    assert.deepEqual([blind.status, blind.body.error, blind.body.failureCode], [409, "validation", "CONTENT_RECORD_CONFLICT"], JSON.stringify(blind.body));
    assert.match(blind.body.message ?? "", /当前修订/, "带上 Core 的原因文案");
    const invalid = await adminApi("PUT", route, { cookie: who.siteOperator.admin, body: { values: { shared: { registrationOpen: "yes" } }, expectedDefinitionRevision: 1, expectedRevision: 2 } });
    assert.deepEqual([invalid.status, invalid.body.failureCode, invalid.body.fields], [400, "CONTENT_FIELDS_INVALID", { registrationOpen: "TYPE" }], JSON.stringify(invalid.body));
    // Admin 自己的边界：跨源或没有 Origin 的写请求、未登录的写请求都到不了 Core；没有建模权的账号不能经 Admin 新建模型。
    const draft = { values: { localized: { "zh-CN": { name: "跨源写入" } } }, expectedDefinitionRevision: 1, expectedRevision: 2 };
    assert.equal((await adminApi("PUT", route, { cookie: who.siteOperator.admin, body: draft, origin: "https://other.example.test" })).status, 403, "跨源的写请求被拒");
    assert.equal((await adminApi("PUT", route, { cookie: who.siteOperator.admin, body: draft, origin: null })).status, 403, "没有 Origin 的写请求被拒");
    assert.equal((await adminApi("PUT", route, { body: draft })).status, 401, "未登录的写请求被拒");
    assert.equal((await adminApi("POST", "/site/models", { cookie: who.siteOperator.admin, body: activitySettings })).status, 403, "没有建模权的账号不能经 Admin 新建模型");
    assert.equal((await ok("GET", `${PUBLIC}/site/activity-settings?locale=zh-CN`)).data.name, "春季开发者活动", "被拒的写入都没有生效");
    pass("真实 Admin：站内模型的入口、表单与 BFF", "运营经会话 Cookie 打开入口页与单条表单，看到的是刚保存的值；未登录去登录页，无权限账号 404；BFF 原样带回 Core 的 409/400（失败码、字段错误、原因）；跨源、无 Origin、未登录的写请求与越权建模型在 Admin 就被拦下（403/401），内容未被改动");
}

/** Admin 上应用模型的清单、定义与适用权限：定义演进到第 2 版之后。 */
async function adminAppModelPages(who) {
    const list = await adminPage("/content-models/models", who.appManager);
    assert.equal(list.status, 200, "应用管理者打开模型清单");
    assert.match(list.html, /href="\/content-models\/models\/app\/events\/speakers"/, "模型清单列出应用归属内的模型");
    const page = "/content-models/models/app/events/speakers";
    const model = await adminPage(page, who.appManager);
    assert.equal(model.status, 200, "应用管理者打开应用模型页");
    assert.ok(rendered(model.html).includes("已启用") && rendered(model.html).includes("头衔") && rendered(model.html).includes("internalNote"), "定义页列出第 2 版生效定义的字段");
    const access = await adminPage(`${page}?tab=access`, who.appManager);
    assert.equal(access.status, 200);
    assert.match(access.html, new RegExp(`<td[^>]*>${who.appOperator.roleId}</td>`), "适用权限里列出被授予记录权限的角色");
    assert.ok(rendered(access.html).includes("读取") && rendered(access.html).includes("写入"), "动作逐项列出");
    // 作用域级的「定义」授权只够看和改候选：启用、停用与分配权限的入口都不出现；只有记录授权的运营只看到只读说明；站内运营只能查看站内模型的定义。
    // 分页签的页面只渲染当前页签的内容，所以两件事分别在两个地址上核对。
    const developer = await adminPage(`${page}?tab=access`, who.appDeveloper);
    assert.equal(developer.status, 200, "应用开发者（只有定义授权）打开模型页");
    assert.ok(rendered(developer.html).includes("当前账号不能分配这个模型的权限") && !buttonTexts(developer.html).includes("添加授权"), "不能分配权限：授权表单不出现，改为说明");
    const definition = await adminPage(page, who.appDeveloper);
    const buttons = buttonTexts(definition.html);
    assert.ok(rendered(definition.html).includes("候选定义（JSON）"), "应用开发者看得到候选定义");
    assert.deepEqual(
        [buttons.includes("保存候选"), buttons.includes("确认版本并启用"), buttons.includes("停用模型")],
        [true, false, false],
        `能改候选，不能启用或停用：${buttons.join(" | ")}`,
    );
    const operator = await adminPage(page, who.appOperator);
    assert.deepEqual([operator.status, rendered(operator.html).includes("当前账号只能查看这个模型的定义"), buttonTexts(operator.html).includes("保存候选")], [200, true, false], "只有记录授权的账号得到只读说明，而不是报错页");
    const site = await adminPage("/content-models/models/site/activity-settings", who.siteOperator);
    assert.deepEqual([site.status, rendered(site.html).includes("当前账号只能查看这个模型的定义"), rendered(site.html).includes("候选定义（JSON）")], [200, true, true], "站内运营只能查看站内模型的定义");
    pass("真实 Admin：应用模型的清单、定义与适用权限", "应用管理者在清单里看到应用归属内的模型，定义页是第 2 版生效定义，适用权限逐项列出被授权的角色与动作；只有定义授权的账号看得到定义但没有分配入口；只有记录授权的账号得到无权限说明；站内运营只能查看站内模型");
}

/** Admin 上多条记录的列表、编辑与只读：运营维护完之后。 */
async function adminRecordPages(who) {
    const page = "/content-models/records/app/events/speakers";
    // 记录键所在单元格由应用内 shadcn 的 TableCell 渲染：class 里带 font-mono text-xs，前面还有组件自己的类与属性。
    // 记录编辑器是页面上 class 为 space-y-6 的那个表单（筛选表单是另一个）。
    const editorForm = (html) => { const start = html.indexOf('<form class="space-y-6"'); assert.ok(start >= 0, "页面上有记录表单"); return html.slice(start, html.indexOf("</form>", start)); };
    const rowKeys = (html) => [...html.matchAll(/<td\b[^>]*class="[^"]*\bfont-mono text-xs"[^>]*>([^<]+)<\/td>/g)].map((match) => match[1]);
    const list = await adminPage(page, who.appOperator);
    assert.equal(list.status, 200, "运营打开讲师记录页");
    assert.deepEqual(rowKeys(list.html), ["s-001", "s-002", "s-003", "s-004", "s-005", "s-007", "s-008", "s-010", "s-011", "s-012"], "首屏只列显示中的记录（隐藏的 s-006 与归档的 s-009 不在）");
    assert.ok(rendered(list.html).includes("改名的讲师"), "列表列按界面语言（zh-CN）显示");
    const edit = await adminPage(`${page}?edit=s-003`, who.appOperator);
    assert.equal(edit.status, 200, "运营打开编辑器");
    assert.match(edit.html, /value="改名的讲师"/, "编辑器里是记录的当前值");
    assert.ok(rendered(edit.html).includes("changed by operator"), "内部备注只在管理端可见");
    assert.match(editorForm(edit.html), /<button[^>]*type="submit"/, "有写授权的运营有保存按钮");
    const readonly = await adminPage(`${page}?edit=s-003`, who.viewer);
    assert.equal(readonly.status, 200, "只读查看者能打开同一条记录");
    assert.match(readonly.html, /value="改名的讲师"/, "只读查看者看到同一条记录");
    assert.doesNotMatch(editorForm(readonly.html), /type="submit"/, "只读查看者的记录表单没有保存按钮");
    assert.match(editorForm(readonly.html), /disabled=""/, "只读查看者的输入框不可编辑");
    const stranger = await adminPage(page, who.appDeveloper);
    assert.ok(adminNotFound(stranger) && !stranger.html.includes("改名的讲师"), `没有记录读取权的账号打不开记录页：${stranger.excerpt}`);
    pass("真实 Admin：讲师记录的列表、编辑与只读", "运营的列表首屏只有显示中的 10 条，编辑器里是当前值与内部备注；只读查看者看得到同一条记录但保存按钮不可用；没有记录读取权的账号得到不存在页");
}

/** 站内模型已启用但还没填写、应用模型还没启用：缺省与缺失是两种结果，各自渲染。 */
async function siteDefault() {
    const page = await eventsPage("/events");
    assert.equal(page.status, 200, "/events 渲染");
    assert.deepEqual([page.state("settings"), page.part("settings").includes('data-content-default="true"')], ["ready", true], "没填写的单条显示缺省");
    assert.deepEqual([page.state("speakers"), page.part("speakers").includes('data-content-empty="true"'), page.keys("speakers")], ["ready", true, []], "未启用的应用模型在页面上是「尚未公布」，不是错误");
    pass("站点页面：单条缺省与列表缺失", "/events 上没填写的活动设置显示缺省内容，未启用的讲师模型显示尚未公布；两者都是 200，不显示错误态");
}

async function siteEmpty() {
    const page = await eventsPage("/events?track=a");
    assert.deepEqual([page.status, page.state("speakers"), page.track(), page.keys("speakers"), page.part("speakers").includes('data-content-empty="true"')], [200, "ready", "a", [], true], "还没有显示中的记录时是成功的空列表");
    pass("站点页面：空列表", "应用写入 12 条但都还没显示时，按方向筛选得到成功的空列表（空态），不是错误");
}

/** 运营维护完之后：改值生效、语言与回退、筛选与翻页。 */
async function sitePages() {
    const zh = await eventsPage("/events", { locale: "zh-CN" });
    assert.equal(zh.status, 200, "/events 渲染");
    assert.deepEqual([zh.state("settings"), zh.part("settings").includes("春季开发者活动"), zh.part("settings").includes('href="https://example.com/register"'), zh.state("speakers")], ["ready", true, true, "ready"], "运营保存的值即时生效");
    assert.deepEqual(zh.keys("speakers"), ["s-001", "s-002", "s-003", "s-004", "s-005"], "每页 5 条，隐藏与归档的记录不在其中");
    const cards = zh.part("speakers");
    assert.match(cards, /<span[^>]* lang="en-US"[^>]*>Speaker 1<\/span>/, "缺中文的记录回退英文");
    assert.ok(cards.includes(">English (United States)<"), "回退标记显示实际语言的名称");
    assert.ok(cards.includes(">改名的讲师<") && cards.includes(">架构师<"), "编辑后的值与新增的字段正常显示");
    for (const absent of ["s-006", "s-009", "private s-", "changed by operator", "internalNote"]) assert.ok(!zh.html.includes(absent), `${absent} 不出现在页面里`);
    // 英文来自浏览器语言；英文是默认语言，没有回退标注。
    const en = await eventsPage("/events", { language: "en-US,en;q=0.9" });
    assert.ok(en.part("settings").includes("春季活动 (EN)") && en.part("settings").includes("Register"), "界面语言取自浏览器语言");
    assert.ok(en.part("speakers").includes(">Speaker 3<") && !en.part("speakers").includes("<span lang="), "英文页面按请求语言取值，没有回退标注");
    // 语言 cookie 优先于浏览器语言。
    const mixed = await eventsPage("/events", { locale: "zh-CN", language: "en-US,en;q=0.9" });
    assert.ok(mixed.part("settings").includes("春季开发者活动"), "语言 cookie 优先于 Accept-Language");
    // 站点不支持的语言不能用于请求：回退到站点默认语言，既不是 400 也不是空页面。
    const unsupported = await eventsPage("/events", { locale: "fr-FR", language: "fr-FR,fr;q=0.9" });
    assert.deepEqual([unsupported.status, unsupported.part("settings").includes("春季活动 (EN)")], [200, true], "不支持的语言回退默认语言");
    const backend = await eventsPage("/events?track=b", { locale: "zh-CN" });
    assert.deepEqual([backend.track(), backend.keys("speakers")], ["b", ["s-002", "s-005", "s-008", "s-011"]], "按方向筛选在库端完成后分页");
    assert.equal(backend.part("speakers").includes("下一页"), false, "一页放得下就没有下一页");
    const next = zh.part("speakers").match(/href="(\/events\?cursor=[^"]+)"[^>]*>下一页<\/a>/)?.[1];
    assert.ok(next, "第二页的入口由服务端签发的游标给出");
    const second = await eventsPage(next, { locale: "zh-CN" });
    assert.deepEqual([second.status, second.keys("speakers")], [200, ["s-007", "s-008", "s-010", "s-011", "s-012"]], "第二页接着第一页，没有重复或遗漏");
    assert.equal(second.part("speakers").includes("下一页"), false, "最后一页没有下一页");
    assert.ok(second.part("speakers").includes("回到第一页"), "翻页后可以回到第一页");
    // 地址栏里的旧游标换了筛选后被 Core 拒绝：页面回到第一页并说明，不报错，也不停在空列表。
    const stale = (await ok("GET", `${PUBLIC}/app/events/speakers/records?locale=zh-CN&track=b&limit=2`)).nextCursor;
    const restarted = await eventsPage(`/events?track=a&cursor=${encodeURIComponent(stale)}`, { locale: "zh-CN" });
    assert.deepEqual([restarted.status, restarted.track(), restarted.keys("speakers"), restarted.part("speakers").includes('role="status"')], [200, "a", ["s-001", "s-004", "s-007", "s-010"], true], "换了筛选的旧游标回到第一页并给出说明");
    pass("站点页面：运营改值生效、语言与回退、筛选与翻页", "/events 上是运营保存后的活动设置与 10 条显示中的讲师（每页 5 条）；缺中文的记录回退英文并标注；中英两种语言、cookie 优先、不支持的语言回退默认语言；track=b 筛选出 4 条；两页连续；隐藏、归档与内部备注不出现在页面里；换了筛选的旧游标回到第一页并说明");
}

async function siteAppDisabled() {
    const page = await eventsPage("/events", { locale: "zh-CN" });
    assert.deepEqual([page.state("settings"), page.state("speakers"), page.keys("speakers"), page.part("speakers").includes('data-content-empty="true"')], ["ready", "ready", [], true], "应用停用后讲师列表回到缺失，站内的活动设置不受影响");
    pass("站点页面：应用停用", "/events 上讲师列表回到「尚未公布」，站内的活动设置照常显示；页面不是错误态");
}

async function siteReadback() {
    const page = await eventsPage("/events?track=b", { locale: "zh-CN" });
    assert.deepEqual([page.part("settings").includes("春季开发者活动"), page.keys("speakers")], [true, ["s-002", "s-005", "s-008", "s-011"]], "重启后页面读回同一批内容");
    pass("站点页面：重启后读回", "Core 重启后 /events 读回的活动设置与讲师列表与重启前一致");
}

async function siteUnavailable() {
    const page = await eventsPage("/events", { locale: "zh-CN" });
    assert.equal(page.status, 200, "Core 不可用时页面本身仍然渲染");
    assert.deepEqual([page.state("settings"), page.state("speakers")], ["unavailable", "unavailable"]);
    for (const name of ["settings", "speakers"]) {
        assert.ok(page.part(name).includes('role="alert"'), `${name} 显示错误态`);
        assert.equal(page.part(name).includes("data-content-empty") || page.part(name).includes("data-content-default"), false, `${name} 不被降格成缺省或空列表`);
    }
    pass("站点页面：Core 故障时的错误态", "停掉 Core 后 /events 的两个区块都显示错误态（role=alert），没有被降格成缺省内容或空列表");
}

async function main() {
    await buildPilotCore(run);
    port = await freePort();
    api = `http://127.0.0.1:${port}/api`;
    await start();
    console.log(`版本：node ${process.version} · payload ${JSON.parse(await readFile(join(coreRoot, "node_modules", "payload", "package.json"), "utf8")).version} · @payloadcms/db-sqlite ${JSON.parse(await readFile(join(coreRoot, "node_modules", "@payloadcms", "db-sqlite", "package.json"), "utf8")).version}`);
    const ready = (path) => async (origin) => (await fetch(`${origin}${path}`, { signal: AbortSignal.timeout(60000) })).ok;
    const stageAdmin = async (targetPort) => {
        adminOrigin = `http://127.0.0.1:${targetPort}`;
        servers.push(await startNext(join(coreRoot, "..", "mosaic-admin"), "admin", targetPort, { MOSAIC_API_URL: api, MOSAIC_ADMIN_PUBLIC_URL: adminOrigin, MOSAIC_ADMIN_PAYLOAD_PILOT: "1" }, ready("/api/setup/status")));
    };
    const stageSite = async (targetPort) => {
        siteOrigin = `http://127.0.0.1:${targetPort}`;
        servers.push(await startNext(join(coreRoot, "..", "default-site"), "default-site", targetPort, { MOSAIC_SITE_PAYLOAD_PILOT: "1", MOSAIC_API_URL: api }, ready("/api/health")));
    };
    // Both manual and automated Default Site sessions consume the built SDK.
    if (withSite) await clientSdkModule();
    if (serve) {
        console.log(`Managed content pilot Core: ${api}/docs\nData and logs: ${run}`);
        if (withAdmin) {
            await stageAdmin(adminPort);
            console.log(`Pilot Admin: ${adminOrigin}/content-models\nFirst launch: ${adminOrigin}/setup`);
        }
        if (withSite) {
            await stageSite(sitePort);
            console.log(`Pilot Default Site: ${siteOrigin}/events（语言取 cookie mosaic_locale 或 Accept-Language）`);
        }
        const stopAll = () => child?.kill("SIGTERM");
        process.once("SIGINT", stopAll);
        process.once("SIGTERM", stopAll);
        await childExited;
        return;
    }
    // 自动化的页面证据用临时端口；人工验证（--serve）才用固定端口。
    if (withAdmin) await stageAdmin(await freePort());
    if (withSite) await stageSite(await freePort());
    const who = await identities();
    await siteDefinition(who);
    await siteRecord(who);
    await appDeclaration(who);
    await appActivation(who);
    await appRecords(who);
    await appEvolution(who);
    await operatorEdits(who);
    await separation(who);
    await explicitAccess(who);
    const { verifyContentPermissionRegressions } = await import("./lib/managed-content-permission-cases.mjs");
    await verifyContentPermissionRegressions({ who, ok, fails, pass });
    await appLifecycle(who);
    const { entries } = await sdkReads(who);
    if (withBrowser) {
        const { verifyContentBrowser } = await import("./lib/managed-content-browser-cases.mjs");
        await verifyContentBrowser({ adminOrigin, siteOrigin, password, who, pass });
    }
    await stop(child, childExited);
    await start();
    assert.equal((await entries().getSingleton({ model: "activity-settings", locale: "zh-CN" })).data.name, "春季开发者活动");
    assert.deepEqual((await entries().list({ scope: "app:events", model: "speakers", locale: "zh-CN", filter: { track: "b" }, limit: 10 })).items.map((item) => item.recordKey), ["s-002", "s-005", "s-008", "s-011"]);
    if (withSite) await siteReadback();
    pass("重启后读回", `Core 重启后同一批内容经 SDK${withSite ? "与站点页面" : ""}读回的结果一致`);
    if (withSite) {
        await stop(child, childExited);
        await siteUnavailable();
    }
    console.log(`全部 ${passed.length} 项通过，试点目录已清理。`);
}

let failure;
try {
    await main();
} catch (error) {
    failure = error;
} finally {
    for (const server of servers) await stop(server.started, server.exited).catch(() => undefined);
    await stop(child, childExited).catch(() => undefined);
}
if (failure) {
    console.error(`\nFAIL ${failure?.message ?? failure}`);
    for (const line of String(failure?.stack ?? "").split("\n").slice(1)) if (/managed-content-(pilot|browser-cases|permission-cases)\.mjs/.test(line)) console.error(line);
    const tail = (await readFile(log, "utf8").catch(() => "")).split("\n").slice(-12).join("\n");
    if (tail) console.error(tail);
    console.error(`Pilot diagnostics retained in ${run}`);
    process.exit(1);
}
if (!serve) await rm(run, { recursive: true, force: true });
