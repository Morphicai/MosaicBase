#!/usr/bin/env node
/**
 * Mosaic CMS 部署验证探针(自动化用,零依赖,任何装有 Node 的主机可跑)。
 *
 * 分三档,从易到难,前一档不过不必看后一档:
 *   P0 基础面  三服务健康 + 身份入口形状(无需身份源、无需管理员)
 *   P1 策略面  需要管理员凭据(环境变量注入),验登录端点应答
 *   P2 全链    需要企业身份源(如 Keycloak)与夹具,验 discover→begin→回调→会话
 *
 * 用法:
 *   node deploy/probe.mjs                      # P0
 *   node deploy/probe.mjs --base http://127.0.0.1:8084/api
 *   node deploy/probe.mjs --json                # 只输出机器可读 JSON
 *   node deploy/probe.mjs --init --admin-account ... --admin-password ...
 *       # 系统未初始化时,用注入的管理员凭据完成 /setup/initialize,再验形态
 *   node deploy/probe.mjs --level p1 --admin-account ... --admin-password ...
 *
 * 形态判定:未初始化时,身份入口应答 SYSTEM_NOT_INITIALIZED 契约即为正确形态
 * (needsSetup=true);初始化后应答真实发现/方式清单形态。两种都是 PASS,摘要区分。
 *
 * 安全:密码/令牌/密钥只从参数或环境变量读取,绝不写进输出;JSON 摘要只有结果与形状。
 * 退出码:本次执行的检查全部通过为 0,否则 1(供自动化判定)。
 * 缺前置(凭据/IdP 夹具)的检查记 skip:true(控制台 [SKIP]),不计失败、
 * 不影响退出码;跳过项在 JSON 摘要的 skipped 计数与 cases 里可见。
 */
import { parseArgs } from "node:util";

const { values: args } = parseArgs({
    options: {
        base: { type: "string", default: process.env.MOSAIC_PROBE_BASE || "http://127.0.0.1:8084/api" },
        portal: { type: "string", default: process.env.MOSAIC_PROBE_PORTAL || "http://127.0.0.1:8086" },
        admin: { type: "string", default: process.env.MOSAIC_PROBE_ADMIN_URL || "http://127.0.0.1:8090" },
        level: { type: "string", default: "p0" },
        init: { type: "boolean", default: false },
        "admin-account": { type: "string", default: process.env.MOSAIC_PROBE_ADMIN_ACCOUNT || "" },
        "admin-password": { type: "string", default: process.env.MOSAIC_PROBE_ADMIN_PASSWORD || "" },
        json: { type: "boolean", default: false },
    },
    strict: false,
});

const BASE = args.base.replace(/\/+$/, "");
const PORTAL = args.portal.replace(/\/+$/, "");
const ADMIN_URL = args.admin.replace(/\/+$/, "");
const results = [];
const quiet = args.json;
let needsSetup = false;

function record(id, title, pass, detail = "", skip = false) {
    results.push({ id, title, pass: !!pass, detail, ...(skip ? { skip: true } : {}) });
    const tag = skip ? "SKIP" : pass ? "PASS" : "FAIL";
    if (!quiet) console.log(`[${tag}] ${id} ${title}${detail ? ` :: ${detail}` : ""}`);
}

async function fetchJson(path, init = {}) {
    const response = await fetch(`${BASE}${path}`, {
        ...init,
        headers: { "content-type": "application/json", ...(init.headers || {}) },
        redirect: "manual",
    });
    let body = null;
    try { body = await response.json(); } catch { /* 非 JSON 也返回状态码 */ }
    return { status: response.status, body, headers: response.headers };
}

function shape(value) {
    if (value === null || value === undefined) return "absent";
    if (Array.isArray(value)) return `array[${value.length}]`;
    return typeof value;
}

/** 形态判定:初始化后应为 200,未初始化时应为 SYSTEM_NOT_INITIALIZED 契约。 */
function shapePass(status, initialized) {
    return initialized ? status === 200 : status === 403;
}
function shapeDetail(status, initialized, extra = "") {
    return `status=${status} ${initialized ? "initialized" : "pre-init(SYSTEM_NOT_INITIALIZED)"}${extra}`;
}

/* ── P0:基础面(无需任何凭据) ───────────────────────────────────── */
async function probeP0() {
    for (const [name, url] of [
        ["core", `${BASE}/setup/status`],
        ["portal", `${PORTAL}/api/health`],
        ["admin", `${ADMIN_URL}/api/health`],
    ]) {
        try {
            const response = await fetch(url, { signal: AbortSignal.timeout(5000) });
            record(`P0.1.${name}`, `${name} 健康端点可达`, response.status === 200, `status=${response.status}`);
        } catch (error) {
            record(`P0.1.${name}`, `${name} 健康端点可达`, false, String(error).slice(0, 80));
        }
    }

    // 先读初始化状态,决定后续形态口径
    const setup = await fetchJson("/setup/status");
    const initialized = setup.body?.data?.isInitialized === true;
    needsSetup = !initialized && setup.status === 200;
    record("P0.5", "系统初始化状态可读", setup.status === 200 && typeof setup.body?.data?.isInitialized === "boolean",
        `isInitialized=${setup.body?.data?.isInitialized}`);

    // --init:显式授权时用注入凭据完成初始化(仅在未初始化时有效)
    if (args.init && !initialized) {
        const account = args["admin-account"];
        const password = args["admin-password"];
        if (!account || !password) {
            record("P0.0", "系统初始化(--init)", false, "缺少 --admin-account/--admin-password(或环境变量)");
        } else {
            const init = await fetchJson("/setup/initialize", {
                method: "POST",
                body: JSON.stringify({ account, password, siteName: "Mosaic Base" }),
            });
            record("P0.0", "系统初始化(--init)", init.status === 200, `status=${init.status}`);
            needsSetup = init.status !== 200;
        }
        const after = await fetchJson("/setup/status");
        if (after.body?.data?.isInitialized === true) {
            needsSetup = false;
            record("P0.5b", "初始化后状态确认", true, "isInitialized=true");
        }
    }

    const initializedNow = !needsSetup;

    const discover = await fetchJson("/auth/discover", {
        method: "POST", body: JSON.stringify({ identifier: "probe-nonexistent@example.com" }),
    });
    const mode = discover.body?.data?.mode;
    const discoverOk = shapePass(discover.status, initializedNow)
        && (!initializedNow || mode === "default" || mode === "sso");
    record("P0.2", "标识符优先发现应答形状", discoverOk,
        shapeDetail(discover.status, initializedNow, ` mode=${mode}`));

    // realmKey 因部署而异:优先用发现应答的,否则回退常见默认键
    const realmCandidates = [discover.body?.data?.realmKey, "default-client", "default", "client"].filter(Boolean);
    let methodsStatus = 0, methodsShape = "absent", realmHit = "";
    for (const realmKey of realmCandidates) {
        const methods = await fetchJson(`/auth/realms/${encodeURIComponent(realmKey)}/public-config`);
        if (methods.status === 200 || (methods.status === 403 && !initializedNow)) {
            methodsStatus = methods.status;
            methodsShape = shape(methods.body?.data?.methods);
            realmHit = realmKey;
            break;
        }
        methodsStatus = methods.status;
    }
    record("P0.3", "C 端登录方式清单可读", shapePass(methodsStatus, initializedNow),
        shapeDetail(methodsStatus, initializedNow, ` realm=${realmHit || "none"} methods=${methodsShape}`));

    const adminMethods = await fetchJson("/auth/admin/public-config");
    record("P0.4", "管理端 SSO 方式清单可读", shapePass(adminMethods.status, initializedNow),
        shapeDetail(adminMethods.status, initializedNow, ` methods=${shape(adminMethods.body?.data?.methods)}`));

    // 邀请面(变更 invitation-based-account-onboarding):无效 token 与畸形 token 应答一致(防枚举)
    const missing = await fetchJson(`/auth/invitations/${"A".repeat(43)}`);
    const malformed = await fetchJson("/auth/invitations/short");
    const uniform = missing.status === malformed.status
        && String(missing.body?.message ?? missing.body?.msg ?? "") === String(malformed.body?.message ?? malformed.body?.msg ?? "");
    const invitationOk = initializedNow ? (missing.status === 404 && uniform) : (missing.status === 403 && malformed.status === 403);
    record("P0.6", "邀请公开面防枚举形态", invitationOk,
        initializedNow ? `missing=${missing.status} malformed=${malformed.status} uniform=${uniform}` : "pre-init(SYSTEM_NOT_INITIALIZED)");
}

/* ── P1:策略面(需管理员凭据) ──────────────────────────────────── */
async function probeP1() {
    const account = args["admin-account"];
    const password = args["admin-password"];
    if (!account || !password) {
        record("P1.0", "P1 管理员凭据", false, "缺少 --admin-account/--admin-password(或环境变量),跳过 P1", true);
        return;
    }
    // 登录受验证码/登录保护约束时按 4xx 报告,不猜测绕过
    const login = await fetchJson("/login", { method: "POST", body: JSON.stringify({ account, password }) });
    record("P1.1", "管理员登录端点应答", [200, 201, 400, 401, 429].includes(login.status),
        `status=${login.status} hasAccessToken=${typeof login.body?.data?.accessToken === "string"}`);
}

/* ── P2:全链(需企业身份源与夹具) ─────────────────────────────── */
async function probeP2() {
    // 只验「发现路由到企业方式」这一段;完整 SSO 需要 IdP 凭据夹具,由
    // scripts/auth-sso-probe.sh 在配好 IdP 后执行。
    const discover = await fetchJson("/auth/discover", {
        method: "POST", body: JSON.stringify({ identifier: process.env.MOSAIC_PROBE_ENFORCED_EMAIL || "alice@corp.test" }),
    });
    const data = discover.body?.data;
    record("P2.1", "enforced 域名路由到企业方式", data?.mode === "sso" && !!data?.connectionKey,
        `mode=${data?.mode} enforced=${data?.enforced}`);
    record("P2.2", "企业方式可发起统一链", false,
        "需 IdP 夹具:配好后跑 scripts/auth-sso-probe.sh", true);
}

const level = String(args.level || "p0").toLowerCase();
if (!quiet) console.log(`Mosaic CMS 探针 · base=${BASE} · level=${level}`);
await probeP0();
if (level !== "p0") await probeP1();
if (level === "p2") await probeP2();

const passed = results.filter((r) => r.pass).length;
const skipped = results.filter((r) => r.skip).length;
const p0Failures = results.filter((r) => r.id.startsWith("P0") && !r.pass).length;
const summary = {
    base: BASE,
    level,
    needsSetup,
    total: results.length,
    passed,
    skipped,
    failed: results.length - passed - skipped,
    p0Closed: p0Failures === 0,
    cases: results.map(({ id, title, pass, detail, skip }) => ({ id, title, pass, detail, ...(skip ? { skip: true } : {}) })),
};
if (quiet) console.log(JSON.stringify(summary));
else {
    console.log(`\n总计 ${passed} 通过 / ${skipped} 跳过 / ${summary.failed} 未过 · P0 基础面${summary.p0Closed ? "闭环 ✓" : "未闭环 ✗"}`
        + (needsSetup ? " · needsSetup=true(未初始化,身份入口为 pre-init 契约)" : ""));
}
process.exit(results.every((r) => r.pass || r.skip) ? 0 : 1);
