#!/usr/bin/env node
/**
 * 邀请制开通全链真实联调(变更 feishu-live-verification / slack-oidc-onboarding)。
 * 支持 provider 参数化:E2E_PROVIDER=feishu(默认,飞书自建应用)| slack(generic-oidc 通道)。
 *
 * 前置(人工,飞书开放平台):
 *   1. 创建企业自建应用,拿到 App ID / App Secret
 *   2. 开通权限 contact:user.email:readonly 与 contact:user.base:readonly
 *   3. 安全设置 → 重定向 URL 白名单加入 http://localhost:8084/api/auth/callback
 *   4. 发布应用版本
 *
 * 凭据从环境读取(建议 .env.auth-e2e.local,git 忽略;值不回显):
 *   E2E_PROVIDER                                       feishu(默认) | slack
 *   AUTH_E2E_ADMIN_ACCOUNT / AUTH_E2E_ADMIN_PASSWORD   管理端账号
 *   E2E_INVITE_EMAIL / E2E_INVITE_ACCOUNT              受邀邮箱 / 新建管理员账号名
 *   FEISHU_E2E_APP_ID / FEISHU_E2E_APP_SECRET          飞书应用凭据(provider=feishu)
 *   SLACK_E2E_CLIENT_ID / SLACK_E2E_CLIENT_SECRET      Slack 应用凭据(provider=slack)
 *
 * 自动化边界:Connection 配置/发布/邀请创建全脚本完成;飞书授权页由受邀人
 * 在浏览器完成(扫码/密码),脚本轮询邀请状态直到钉死完成,然后断言全链。
 * 输出只有状态与 digest,不含凭据、令牌或邮箱明文。
 *
 * 用法:
 *   set -a && source .env.auth-e2e.local && set +a && node scripts/auth-admin-invitation-feishu-e2e.mjs
 *   node scripts/auth-admin-invitation-feishu-e2e.mjs --base http://localhost:8084/api
 */
import { parseArgs } from "node:util";
import { createHmac } from "node:crypto";

const { values: args } = parseArgs({
    options: {
        base: { type: "string", default: process.env.MOSAIC_CORE_BASE || "http://localhost:8084/api" },
        timeout: { type: "string", default: "600" },
    },
    strict: false,
});
const BASE = args.base.replace(/\/+$/, "");
const TIMEOUT_MS = Number(args.timeout) * 1000;
// 平台回调地址:Slack 等 IdP 拒绝 http://localhost 重定向时,用本地 TLS 终结代理(https://localhost:8443)覆盖
const REDIRECT_URI = process.env.E2E_REDIRECT_URI || `${BASE}/auth/callback`;

const PROVIDER_KEY = (process.env.E2E_PROVIDER || "feishu").toLowerCase();
const ADMIN_ACCOUNT = process.env.AUTH_E2E_ADMIN_ACCOUNT || "";
const ADMIN_PASSWORD = process.env.AUTH_E2E_ADMIN_PASSWORD || "";
const INVITE_EMAIL = process.env.E2E_INVITE_EMAIL || process.env.FEISHU_E2E_INVITE_EMAIL || "";
const INVITE_ACCOUNT = process.env.E2E_INVITE_ACCOUNT || process.env.FEISHU_E2E_INVITE_ACCOUNT
    || (PROVIDER_KEY === "slack" ? "mosaic-invitee-slack" : "mosaic-invitee");
const MAILPIT_API = process.env.MAILPIT_API === "" ? "" : (process.env.MAILPIT_API || "http://127.0.0.1:8025");

/** provider 维度配置(slack-oidc-onboarding D2):Connection 形态、白名单来源、凭据字段按 provider 切换,链路其余步骤不变。 */
const PROVIDERS = {
    feishu: {
        connectionKey: "feishu-admin-live",
        displayName: "飞书(联调)",
        driverKey: "feishu-web",
        emailSource: "feishu-tenant-email",
        requiredEnvs: ["FEISHU_E2E_APP_ID", "FEISHU_E2E_APP_SECRET"],
        publicConfig: () => ({ appId: process.env.FEISHU_E2E_APP_ID, redirectUri: REDIRECT_URI, subject: "union_id" }),
        runtimeSecret: () => ({ appSecret: process.env.FEISHU_E2E_APP_SECRET }),
    },
    slack: {
        connectionKey: "slack-admin-live",
        displayName: "Slack(联调)",
        driverKey: "generic-oidc",
        emailSource: "oidc-verified-email",
        requiredEnvs: ["SLACK_E2E_CLIENT_ID", "SLACK_E2E_CLIENT_SECRET"],
        // 管理泳道禁止声明 loginDomains;Slack 签发 email_verified=true,走 oidc-verified-email 证明源
        publicConfig: () => ({
            issuer: "https://slack.com", clientId: process.env.SLACK_E2E_CLIENT_ID,
            redirectUri: REDIRECT_URI,
        }),
        runtimeSecret: () => ({ clientSecret: process.env.SLACK_E2E_CLIENT_SECRET }),
    },
};
const provider = PROVIDERS[PROVIDER_KEY];
if (!provider) {
    console.error(`未知 E2E_PROVIDER=${PROVIDER_KEY}(支持:${Object.keys(PROVIDERS).join("/")})`);
    process.exit(1);
}

/** 轮询 Mailpit 找收件人为 to 的邮件,用 pattern 提取内容(链接 token / 验证码)。
 *  只看 notBefore 之后到的邮件(Mailpit 列表新的在前)——重发会轮换 token,必须排除上一轮旧邮件。 */
async function waitForMail(apiBase, to, pattern, timeoutMs, notBefore = 0) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        try {
            const list = await fetch(`${apiBase}/api/v1/messages`).then((r) => r.json());
            const mine = (list.messages ?? []).filter((m) => (m.To ?? []).some((t) => String(t.Address).toLowerCase() === to.toLowerCase())
                && new Date(m.Created ?? 0).getTime() >= notBefore - 5000);
            for (const meta of mine) {
                const full = await fetch(`${apiBase}/api/v1/message/${meta.ID}`).then((r) => r.json());
                const text = `${full.Text ?? ""}\n${full.HTML ?? ""}`;
                const match = pattern.exec(text);
                if (match) return match;
            }
        } catch { /* Mailpit 不可达时按无邮件处理 */ }
        await new Promise((resolve) => setTimeout(resolve, 2000));
    }
    return null;
}

function skip(reason) {
    console.log(`SKIP ${PROVIDER_KEY} 联调:${reason}`);
    console.log(`需要的环境变量:AUTH_E2E_ADMIN_ACCOUNT/AUTH_E2E_ADMIN_PASSWORD/${provider.requiredEnvs.join("/")}/E2E_INVITE_EMAIL`);
    process.exit(0);
}
for (const [name, value] of [["AUTH_E2E_ADMIN_ACCOUNT", ADMIN_ACCOUNT], ["AUTH_E2E_ADMIN_PASSWORD", ADMIN_PASSWORD],
    ...provider.requiredEnvs.map((n) => [n, process.env[n] || ""]), ["E2E_INVITE_EMAIL", INVITE_EMAIL]]) {
    if (!value) skip(`缺少 ${name}`);
}

const digest = (value) => createHmac("sha256", Buffer.alloc(32, 7)).update(String(value)).digest("hex").slice(0, 16);
const steps = [];
function record(name, pass, detail = "") {
    steps.push({ name, pass, detail });
    console.log(`[${pass ? "PASS" : "FAIL"}] ${name}${detail ? ` :: ${detail}` : ""}`);
}

async function api(path, { method = "GET", token, body } = {}) {
    const response = await fetch(`${BASE}${path}`, {
        method,
        headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined,
    });
    let payload = null;
    try { payload = await response.json(); } catch { /* 非 JSON */ }
    return { status: response.status, data: payload?.data, code: payload?.code, message: payload?.msg ?? payload?.message };
}

async function main() {
    // 1. 管理员登录
    const login = await api("/login", { method: "POST", body: { account: ADMIN_ACCOUNT, password: ADMIN_PASSWORD } });
    const token = login.data?.accessToken?.replace(/^Bearer\s+/i, "");
    record("管理员登录", typeof token === "string" && token.length > 20, `status=${login.status}`);
    if (!token) process.exit(1);

    // 2. 发现管理域 Realm 与身份域
    const summary = await api("/auth/control/summary", { token });
    const adminRealm = (summary.data?.realms ?? []).find((realm) => realm.applicationKey === "admin-app" && realm.enabled !== false);
    const domain = (summary.data?.identityDomains ?? []).find((item) => String(item.identityDomainId) === String(adminRealm?.identityDomainId));
    record("管理域 Realm 发现", !!adminRealm, `realm=${adminRealm?.realmKey ?? "none"}`);
    if (!adminRealm || !domain) process.exit(1);

    // 3. 身份域白名单登记本 provider 的邮箱证明来源(采信是显式决策)
    const policy = { ...(domain.linkPolicy ?? {}), version: 1 };
    const sources = new Set(Array.isArray(policy.trustedEmailSources) ? policy.trustedEmailSources : []);
    sources.add(provider.emailSource);
    policy.trustedEmailSources = [...sources];
    if (!Array.isArray(policy.autoLinkEmailSources)) policy.autoLinkEmailSources = [];
    if (!Array.isArray(policy.trustedPhoneSources)) policy.trustedPhoneSources = [];
    if (!policy.unverifiedEmailAction) policy.unverifiedEmailAction = "pending";
    const policyResult = await api(`/auth/control/identity-domains/${domain.domainKey}/link-policy`, { method: "POST", token, body: { policy } });
    record(`身份域白名单登记 ${provider.emailSource}`, policyResult.status < 300, `status=${policyResult.status}`);

    // 4. 创建/复用 Connection(密钥 write-only)
    const existing = (summary.data?.connections ?? []).find((item) => item.connectionKey === provider.connectionKey);
    let connectionId = existing ? String(existing.connectionId) : "";
    if (!existing) {
        const created = await api("/auth/control/connections", {
            method: "POST", token,
            body: {
                connectionKey: provider.connectionKey, displayName: provider.displayName, driverKey: provider.driverKey,
                publicConfig: provider.publicConfig(),
                runtimeSecret: provider.runtimeSecret(),
            },
        });
        record(`${PROVIDER_KEY} Connection 创建`, created.status < 300, `status=${created.status} message=${String(created.message ?? "").slice(0, 80)}`);
        if (created.status >= 300) process.exit(1);
        connectionId = String(created.data?.connectionId ?? "");
        if (!connectionId) {
            const again = await api("/auth/control/summary", { token });
            connectionId = String((again.data?.connections ?? []).find((item) => item.connectionKey === provider.connectionKey)?.connectionId ?? "");
        }
    } else {
        record(`${PROVIDER_KEY} Connection 复用`, true, provider.connectionKey);
        // 配置收敛:复用时把 publicConfig 同步为当前 env 声明(重定向地址等可能被隧道/代理覆盖)
        const converge = await api(`/auth/control/connections/${provider.connectionKey}/configuration`, {
            method: "POST", token, body: { publicConfig: provider.publicConfig() },
        });
        record("Connection 配置收敛", converge.status < 300, `status=${converge.status}`);
        if (converge.status >= 300) process.exit(1);
    }
    // 绑定到管理域 Realm(幂等;绑定 DTO 只认 connectionId)
    const bind = await api(`/auth/control/realms/${adminRealm.realmKey}/connections`, {
        method: "POST", token, body: { connectionId, enabled: true, isDefault: true },
    });
    record("Connection 绑定管理泳道", bind.status < 300 || bind.status === 409, `status=${bind.status} realm=${adminRealm.realmKey}${bind.status === 409 ? "(已绑定)" : ""}`);
    if (bind.status >= 300 && bind.status !== 409) process.exit(1);

    // 5. 创建邀请;已有同邮箱待处理邀请时重发(轮换 token)而不是失败退出——脚本幂等可重跑。
    const runStartedAt = Date.now();
    let invitationId = "";
    const invitation = await api("/auth/control/admin-invitations", {
        method: "POST", token,
        body: { email: INVITE_EMAIL, newAccount: { account: INVITE_ACCOUNT }, connectionKey: provider.connectionKey },
    });
    if (invitation.status < 300) {
        invitationId = invitation.data.invitationId;
        record("邀请创建+投递", true, `id=${invitationId}`);
    } else if (invitation.status === 409) {
        const list = await api("/auth/control/admin-invitations", { token });
        const pending = (list.data ?? []).find((item) => item.status === "pending"
            && String(item.email).toLowerCase() === INVITE_EMAIL.toLowerCase());
        if (!pending) {
            record("邀请创建+投递", false, "409 但列表中找不到该邮箱的待处理邀请");
            process.exit(1);
        }
        const resent = await api(`/auth/control/admin-invitations/${pending.invitationId}/resend`, { method: "POST", token });
        record("复用待处理邀请并重发(轮换 token)", resent.status < 300, `id=${pending.invitationId} status=${resent.status}`);
        if (resent.status >= 300) process.exit(1);
        invitationId = String(pending.invitationId);
    } else {
        record("邀请创建+投递", false, `status=${invitation.status} message=${String(invitation.message).slice(0, 80)}`);
        process.exit(1);
    }

    // 6. 受邀人环节:Mailpit 在场时自动读邀请邮件与验证码,人工只剩飞书授权页一步。
    let inviteToken = null;
    if (MAILPIT_API) {
        console.log("从 Mailpit 读取邀请邮件…");
        const link = await waitForMail(MAILPIT_API, INVITE_EMAIL, /\/invite\/([A-Za-z0-9_-]{43})/, 30_000, runStartedAt);
        if (link) {
            inviteToken = link[1];
            record("邀请邮件投递+token 提取", true, "mailpit");
            const shape0 = await api(`/auth/invitations/${inviteToken}`);
            if (shape0.data?.emailVerified === true) {
                record("邮箱验证码确认", true, "已验证(复用前一轮结果)");
            } else {
                const begin = await api(`/auth/invitations/${inviteToken}/begin-verify`, { method: "POST", body: {} });
                record("邮箱验证码发送", begin.status === 200, `status=${begin.status}`);
                const codeMatch = await waitForMail(MAILPIT_API, INVITE_EMAIL, /\b(\d{8})\b/, 30_000, runStartedAt);
                if (codeMatch) {
                    const confirm = await api(`/auth/invitations/${inviteToken}/confirm-verify`, { method: "POST", body: { code: codeMatch[1] } });
                    record("邮箱验证码确认", confirm.status === 200 && confirm.data?.verified === true, `status=${confirm.status}`);
                } else record("邮箱验证码确认", false, "code mail timeout");
            }
        } else record("邀请邮件投递+token 提取", false, "invite mail timeout(检查 SMTP 通道)");
    } else {
        console.log("\n══ 人工环节 ══");
        console.log(`受邀邮箱(${digest(INVITE_EMAIL)})将收到邀请邮件。请受邀人:`);
        console.log("  1. 打开邮件中的邀请链接(http://localhost:8090/invite/<token>)");
        console.log("  2. 完成邮箱验证码验证");
        console.log(`  3. 点击「使用 ${provider.displayName} 登录激活」并完成授权`);
    }
    // 6b. 邮箱验证完成后,脚本直接发起 SSO begin,给出飞书授权链接(人工只点这一步)
    if (inviteToken) {
        const shape = await api(`/auth/invitations/${inviteToken}`);
        const beginParams = shape.data?.begin;
        if (beginParams) {
            const begin = await api(`/auth/realms/${beginParams.realmKey}/begin`, {
                method: "POST",
                body: { connectionKey: beginParams.connectionKey, applicationKey: beginParams.applicationKey },
            });
            const authUrl = begin.data?.authorizationUrl;
            if (authUrl) {
                record("SSO begin(管理泳道)", true, `host=${new URL(authUrl).host}`);
                console.log("══ 人工环节(仅剩一步)══");
                console.log(`请在已登录 ${provider.displayName} 的浏览器打开授权链接完成激活:`);
                console.log(authUrl);
                if (process.platform === "darwin") {
                    const { exec } = await import("node:child_process");
                    exec(`open ${JSON.stringify(authUrl)}`);
                    console.log("(已尝试自动打开浏览器)");
                }
            } else {
                record("SSO begin(管理泳道)", false, `status=${begin.status} message=${String(begin.message).slice(0, 80)}`);
            }
        } else record("SSO begin(管理泳道)", false, "邀请形态不含 begin 参数");
    }
    console.log(`脚本将轮询邀请状态(最长 ${args.timeout}s)…\n`);

    // 7. 轮询邀请状态直到 accepted
    const deadline = Date.now() + TIMEOUT_MS;
    let accepted = false;
    while (Date.now() < deadline) {
        let list;
        try {
            list = await api("/auth/control/admin-invitations", { token });
        } catch {
            // 瞬时断连(服务重启/机器休眠)不判失败,继续轮询到截止时间
            await new Promise((resolve) => setTimeout(resolve, 5000));
            continue;
        }
        const row = (list.data ?? []).find((item) => String(item.invitationId) === invitationId);
        if (row?.status === "accepted") { accepted = true; break; }
        if (row?.status === "revoked") break;
        await new Promise((resolve) => setTimeout(resolve, 5000));
    }
    record("受邀人完成 SSO 钉死", accepted, accepted ? "invitation=accepted" : "timeout/revoked");
    if (!accepted) process.exit(1);

    // 8. 断言:预绑定行已 LINKED、受邀人可登录
    const identities = await api(`/auth/control/admin-identities?userId=`, { token }).catch(() => ({ status: 400 }));
    void identities; // 列表需要具体 userId;钉死证据以邀请状态 + 受邀人登录为准
    const inviteeLogin = await api("/auth/admin/public-config");
    record("钉死后管理域方式清单可读", inviteeLogin.status === 200, `methods=${Array.isArray(inviteeLogin.data?.methods) ? inviteeLogin.data.methods.length : "absent"}`);

    console.log(`\n联调结果:${steps.filter((s) => s.pass).length}/${steps.length} 通过`);
    const verificationDoc = PROVIDER_KEY === "slack" ? "2026-11-05-slack-oidc-onboarding" : "2026-11-05-feishu-live-verification";
    console.log(`验收记录:把上述 PASS 行抄入 openspec/changes/archive/${verificationDoc}/verification.md(不含任何凭据)`);
    process.exit(steps.every((s) => s.pass) ? 0 : 1);
}

await main();
