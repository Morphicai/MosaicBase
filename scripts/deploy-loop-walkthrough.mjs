#!/usr/bin/env node
/**
 * 部署闭环 walkthrough:经平台 API 把开发环境的供应商配好,并串起
 * 「Target 握手 → forge 代码源 → 建仓/Deploy Key → 应用注册 → 授权
 * deploy:{env}:{app} → (可选)触发部署」的完整链条
 * (openspec deployment-control-plane 任务 7.1/7.2 与闭环验证)。
 *
 * 设计口径(与 deploy/probe.mjs 一致):
 *   - 零依赖:Node 22 内置能力,任何装有 Node 的主机可跑;
 *   - 幂等可重复:已有 Target/代码源/应用/角色复用不重建;Deploy Key 仅在
 *     应用未注册时签发(同 label 重签会覆盖密钥管理里的私钥引用,故不重签);
 *   - 凭据只从环境变量或 git 忽略的本地文件读取,绝不写进输出;
 *   - 每步 PASS/FAIL/SKIP 落档,--json 出机器可读摘要;退出码全过(含 skip)为 0。
 *
 * 用法:
 *   node scripts/deploy-loop-walkthrough.mjs                  # 供应商配置半环
 *   node scripts/deploy-loop-walkthrough.mjs \
 *     --manifest examples/deploy-demo/mosaic.app.yaml --trigger   # 全链(Phase 3)
 *   node scripts/deploy-loop-walkthrough.mjs --dry-run        # 只读检查不写
 *
 * 关键输入(env 可代):
 *   --platform            平台 API(默认 http://127.0.0.1:8084/api)
 *   --admin-account/--admin-password  管理员凭据(也读 MOSAIC_WALK_* / MOSAIC_PROBE_*)
 *   --coolify-url         Coolify 面板地址(默认 http://127.0.0.1:8000)
 *   --coolify-token / --coolify-token-file  API token(默认 .env.coolify.local)
 *   --coolify-project-uuid / --coolify-server-uuid  实例布局(缺省经 Coolify API 发现)
 *   --forge-url           forge 地址(默认 http://127.0.0.1:3000)
 *   --forge-token / --forge-token-file      API token(默认 .env.forge.local)
 *   --app / --repo / --env-name             应用名 / 仓库(owner/repo 或裸名) / 环境(默认 prod)
 *   --manifest            mosaic.app.yaml 路径(给了才走注册/授权/触发段)
 *   --webhook-url         同信任域 push webhook(可选,进仓库准备)
 *   --trigger             注册+授权后触发部署(需 --manifest)
 *   --bind-user-id        授权角色绑定的目标用户(默认当前登录者;自增绑定需超管)
 */
import { parseArgs } from "node:util";
import { readFileSync, existsSync } from "node:fs";

const { values: args } = parseArgs({
    options: {
        platform: { type: "string", default: process.env.MOSAIC_WALK_PLATFORM || "http://127.0.0.1:8084/api" },
        "admin-account": { type: "string", default: process.env.MOSAIC_WALK_ADMIN_ACCOUNT || process.env.MOSAIC_PROBE_ADMIN_ACCOUNT || "" },
        "admin-password": { type: "string", default: process.env.MOSAIC_WALK_ADMIN_PASSWORD || process.env.MOSAIC_PROBE_ADMIN_PASSWORD || "" },
        "coolify-url": { type: "string", default: process.env.COOLIFY_URL || "http://127.0.0.1:8000" },
        "coolify-token": { type: "string", default: process.env.COOLIFY_API_TOKEN || "" },
        "coolify-token-file": { type: "string", default: process.env.COOLIFY_TOKEN_OUT || ".env.coolify.local" },
        "coolify-project-uuid": { type: "string", default: process.env.COOLIFY_PROJECT_UUID || "" },
        "coolify-server-uuid": { type: "string", default: process.env.COOLIFY_SERVER_UUID || "" },
        "target-name": { type: "string", default: "devloop-coolify" },
        "forge-url": { type: "string", default: process.env.FORGE_URL || "http://127.0.0.1:3000" },
        "forge-token": { type: "string", default: process.env.FORGE_TOKEN || "" },
        "forge-token-file": { type: "string", default: process.env.FORGE_TOKEN_OUT || ".env.forge.local" },
        "source-name": { type: "string", default: "devloop-forge" },
        app: { type: "string", default: process.env.MOSAIC_WALK_APP || "loop-demo" },
        repo: { type: "string", default: "" },
        "env-name": { type: "string", default: "prod" },
        manifest: { type: "string", default: "" },
        "webhook-url": { type: "string", default: process.env.MOSAIC_WALK_WEBHOOK_URL || "" },
        "role-name": { type: "string", default: "deploy-loop" },
        "bind-user-id": { type: "string", default: "" },
        trigger: { type: "boolean", default: false },
        "dry-run": { type: "boolean", default: false },
        json: { type: "boolean", default: false },
    },
    strict: false,
});

const PLATFORM = args.platform.replace(/\/+$/, "");
const results = [];
const quiet = args.json;
const dryRun = args["dry-run"];

function record(id, title, pass, detail = "", skip = false) {
    results.push({ id, title, pass: !!pass, detail, ...(skip ? { skip: true } : {}) });
    const tag = skip ? "SKIP" : pass ? "PASS" : "FAIL";
    if (!quiet) console.log(`[${tag}] ${id} ${title}${detail ? ` :: ${detail}` : ""}`);
}

/** git 忽略的本地 env 文件取值(KEY=VALUE 行);文件缺失返回空串。 */
function readTokenFile(path, key) {
    if (!path || !existsSync(path)) return "";
    for (const line of readFileSync(path, "utf8").split("\n")) {
        const m = /^\s*([A-Z_0-9]+)\s*=\s*(.*)$/.exec(line);
        if (m && m[1] === key) return m[2].trim().replace(/^['"]|['"]$/g, "");
    }
    return "";
}

const coolifyToken = args["coolify-token"] || readTokenFile(args["coolify-token-file"], "COOLIFY_API_TOKEN");
const coolifyUrl = readTokenFile(args["coolify-token-file"], "COOLIFY_URL") || args["coolify-url"];
const forgeToken = args["forge-token"] || readTokenFile(args["forge-token-file"], "FORGE_TOKEN");
const forgeUrl = readTokenFile(args["forge-token-file"], "FORGE_URL") || args["forge-url"];

let accessToken = "";
let currentUserId = "";

/** 平台 API:业务码与 HTTP 状态都要过(ResultData.fail 可能 HTTP 200 + 业务码非 200)。 */
async function api(path, init = {}) {
    const response = await fetch(`${PLATFORM}${path}`, {
        ...init,
        headers: {
            "content-type": "application/json",
            ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}),
            ...(init.headers || {}),
        },
        redirect: "manual",
    });
    let body = null;
    try { body = await response.json(); } catch { /* 非 JSON */ }
    const businessOk = response.status < 300 && (body?.code === undefined || body?.code === 200);
    return { status: response.status, body, ok: businessOk, msg: body?.msg ?? body?.message ?? "" };
}

/** 供应商 API 直连(仅发现/探活/最小补建用;凭据不落平台外的任何存储)。 */
async function supplier(baseUrl, path, init = {}) {
    const { body: reqBody, ...rest } = init;
    const response = await fetch(`${baseUrl.replace(/\/+$/, "")}${path}`, {
        ...rest,
        headers: {
            "content-type": "application/json",
            ...(init.token ? { authorization: `Bearer ${init.token}` } : {}),
            ...(init.headers || {}),
        },
        body: reqBody === undefined ? undefined : (typeof reqBody === "string" ? reqBody : JSON.stringify(reqBody)),
        redirect: "manual",
    });
    let body = null;
    try { body = await response.json(); } catch { /* 非 JSON */ }
    return { status: response.status, body };
}

/** 解 ResultData 信封({code,msg,data})后取列表:数组原样,{list/rows} 取列表,否则回退。 */
function firstOr(value, fallback) {
    const v = (value && typeof value === "object" && !Array.isArray(value) && "data" in value) ? value.data : value;
    return Array.isArray(v) ? v : (v?.list ?? v?.rows ?? fallback);
}

/* ── W0 登录平台 ───────────────────────────────────────────────── */
async function stepLogin() {
    const account = args["admin-account"];
    const password = args["admin-password"];
    if (!account || !password) {
        record("W0", "登录平台", false, "缺少管理员凭据(--admin-account/--admin-password 或 MOSAIC_WALK_*/MOSAIC_PROBE_* 环境变量)", true);
        return false;
    }
    const res = await api("/login", { method: "POST", body: JSON.stringify({ account, password }) });
    const token = res.body?.data?.accessToken;
    if (!res.ok || typeof token !== "string") {
        record("W0", "登录平台", false, `status=${res.status} code=${res.body?.code ?? "-"} msg=${res.msg || "(无)"}(登录保护开启时需先解挑战,详见 login/challenge)`);
        return false;
    }
    accessToken = token;
    currentUserId = String(res.body?.data?.user?.id ?? "");
    record("W0", "登录平台", true, `userId=${currentUserId || "?"}`);
    return true;
}

/* ── W1 供应商布局发现(Coolify project/server uuid) ─────────────── */
async function stepLayout() {
    if (!coolifyToken) {
        record("W1", "Coolify 实例布局(project/server)", false,
            "缺 COOLIFY_API_TOKEN(token 只能 UI 创建:登录面板 → Settings 开启 API → 创建 token → 写入 .env.coolify.local)", true);
        return null;
    }
    let projectUuid = args["coolify-project-uuid"];
    let serverUuid = args["coolify-server-uuid"];
    const discovered = [];
    if (!projectUuid) {
        const res = await supplier(coolifyUrl, "/api/v1/projects", { token: coolifyToken });
        const rows = firstOr(res.body, []);
        if (res.status < 300 && rows.length > 0) {
            projectUuid = String(rows[0].uuid ?? "");
            discovered.push(`project=${rows[0].name ?? projectUuid}`);
        } else {
            // 新实例零项目是常态:按最小需要补建一个(供应商配置的一部分)。
            const created = await supplier(coolifyUrl, "/api/v1/projects", {
                token: coolifyToken,
                method: "POST",
                body: { name: "mosaic", description: "Mosaic deploy control plane" },
            });
            const uuid = created.body?.uuid ?? created.body?.data?.uuid ?? "";
            if (created.status < 300 && uuid) {
                projectUuid = String(uuid);
                discovered.push("project=mosaic(新建)");
            }
        }
    }
    if (!serverUuid) {
        const res = await supplier(coolifyUrl, "/api/v1/servers", { token: coolifyToken });
        const rows = firstOr(res.body, []);
        if (res.status < 300 && rows.length > 0) {
            serverUuid = String(rows[0].uuid ?? "");
            discovered.push(`server=${rows[0].name ?? serverUuid}`);
        }
    }
    if (!projectUuid || !serverUuid) {
        record("W1", "Coolify 实例布局(project/server)", false,
            `未能取得完整布局(project=${projectUuid || "缺"},server=${serverUuid || "缺"})——可用 --coolify-project-uuid/--coolify-server-uuid 显式指定`);
        return null;
    }
    record("W1", "Coolify 实例布局(project/server)", true,
        `${args["coolify-project-uuid"] || args["coolify-server-uuid"] ? "env 显式" : "API 发现"} ${discovered.join(" ")}`.trim());
    return { projectUuid, serverUuid };
}

/* ── W2 Target 握手(接入或复用+重探) ──────────────────────────── */
async function stepTarget(layout) {
    if (!layout) {
        record("W2", "Target 握手(coolify-api)", false, "无实例布局,跳过", true);
        return null;
    }
    const name = args["target-name"];
    const list = await api("/system/deploy/targets");
    const targets = firstOr(list.body, []);
    const existing = targets.find((t) => t.name === name);
    if (existing) {
        const probe = await api(`/system/deploy/targets/${existing.targetId}/probe`, { method: "POST" });
        record("W2", "Target 握手(coolify-api)", probe.ok,
            `复用 target=${existing.targetId} 重探 status=${probe.status} ok=${probe.body?.data?.ok ?? probe.body?.data?.report?.ok ?? "?"}`);
        return String(existing.targetId);
    }
    if (dryRun) {
        record("W2", "Target 握手(coolify-api)", true, "dry-run:未创建(将接入的实例布局已就绪)", true);
        return null;
    }
    const res = await api("/system/deploy/targets", {
        method: "POST",
        body: JSON.stringify({
            name,
            driverKey: "coolify-api",
            baseUrl: coolifyUrl,
            credentialToken: coolifyToken,
            driverConfig: { projectUuid: layout.projectUuid, serverUuid: layout.serverUuid },
        }),
    });
    const targetId = String(res.body?.data?.targetId ?? "");
    record("W2", "Target 握手(coolify-api)", res.ok && !!targetId,
        res.ok ? `接入成功 target=${targetId}(握手=探活+能力发现)` : `status=${res.status} msg=${res.msg || "(无)"}`);
    return res.ok ? targetId : null;
}

/* ── W3 forge 代码源(建或复用) ────────────────────────────────── */
async function stepCodeSource() {
    if (!forgeToken) {
        record("W3", "forge 代码源接入", false, `缺 FORGE_TOKEN(${args["forge-token-file"]} 不存在或未配;scripts/forge-gitea-init.sh 会生成)`, true);
        return null;
    }
    const name = args["source-name"];
    const list = await api("/system/deploy/code-sources");
    const sources = firstOr(list.body, []);
    const existing = sources.find((s) => s.name === name);
    if (existing) {
        record("W3", "forge 代码源接入", true, `复用 codeSourceId=${existing.codeSourceId} baseUrl=${existing.config?.baseUrl ?? "?"}`);
        return String(existing.codeSourceId);
    }
    if (dryRun) {
        record("W3", "forge 代码源接入", true, `dry-run:未创建(baseUrl=${forgeUrl} token 就绪)`, true);
        return null;
    }
    const res = await api("/system/deploy/code-sources", {
        method: "POST",
        body: JSON.stringify({ name, kind: "forge", config: { baseUrl: forgeUrl }, credential: { token: forgeToken } }),
    });
    const codeSourceId = String(res.body?.data?.codeSourceId ?? "");
    record("W3", "forge 代码源接入", res.ok && !!codeSourceId,
        res.ok ? `接入成功 codeSourceId=${codeSourceId} baseUrl=${forgeUrl}(token write-only 入密钥管理)` : `status=${res.status} msg=${res.msg || "(无)"}`);
    return res.ok ? codeSourceId : null;
}

/* ── W4 Deploy Key + 仓库准备(建仓/公钥/webhook,幂等) ─────────── */
async function stepPrepareRepo(codeSourceId, appExists) {
    if (!codeSourceId) {
        record("W4", "仓库准备(建仓+Deploy Key)", false, "无代码源,跳过", true);
        return null;
    }
    const repoRef = args.repo || args.app;
    let deployKeyPublic = "";
    let deployKeyRef = "";
    if (appExists) {
        // 应用已注册:不重签(同 label 重签会覆盖私钥引用),直接复用挂载的公钥。
        const apps = firstOr((await api("/system/deploy/apps")).body, []);
        const app = apps.find((a) => a.name === args.app);
        deployKeyPublic = app?.deployKeyPublic ?? "";
        deployKeyRef = app?.deployKeyRef ? String(app.deployKeyRef) : "";
    } else if (!dryRun) {
        const issued = await api("/system/deploy/code-sources/deploy-keys", {
            method: "POST",
            body: JSON.stringify({ label: args.app }),
        });
        if (!issued.ok) {
            record("W4", "仓库准备(建仓+Deploy Key)", false, `签发失败 status=${issued.status} msg=${issued.msg || "(无)"}`);
            return null;
        }
        deployKeyPublic = String(issued.body?.data?.publicKey ?? "");
        deployKeyRef = String(issued.body?.data?.privateKeyRef ?? "");
    }
    if (dryRun) {
        record("W4", "仓库准备(建仓+Deploy Key)", true, `dry-run:将对 ${repoRef} 建仓并注册 Deploy Key${args["webhook-url"] ? "+webhook" : ""}`, true);
        return { repoRef, deployKeyPublic, deployKeyRef };
    }
    const res = await api(`/system/deploy/code-sources/${codeSourceId}/prepare-repo`, {
        method: "POST",
        body: JSON.stringify({
            repoRef,
            deployKeyPublic: deployKeyPublic || undefined,
            webhookUrl: args["webhook-url"] || undefined,
        }),
    });
    const data = res.body?.data;
    if (!res.ok) {
        record("W4", "仓库准备(建仓+Deploy Key)", false, `status=${res.status} msg=${res.msg || "(无)"}`);
        return null;
    }
    record("W4", "仓库准备(建仓+Deploy Key)", true,
        `repo=${data?.repo?.owner}/${data?.repo?.name} created=${data?.repo?.created} `
        + `deployKey=${data?.deployKey?.registered ? `registered(created=${data?.deployKey?.created})` : "skipped"} `
        + `webhook=${data?.webhook?.registered ? "registered" : "skipped"} `
        + `clone=${data?.repo?.sshUrl ?? data?.repo?.cloneUrl ?? "?"}`);
    return { repoRef, deployKeyPublic, deployKeyRef };
}

/* ── W5 应用注册(manifest 是唯一事实源) ───────────────────────── */
async function stepRegister(codeSourceId, key) {
    const manifestPath = args.manifest;
    if (!codeSourceId && manifestPath) {
        record("W5", "应用注册", false, "代码源未就绪(W3 未过),注册跳过", true);
        return null;
    }
    if (!manifestPath) {
        record("W5", "应用注册", false, "未给 --manifest(mosaic.app.yaml),应用段跳过——供应商配置半环到 W4 为止", true);
        return null;
    }
    if (!existsSync(manifestPath)) {
        record("W5", "应用注册", false, `manifest 不存在:${manifestPath}`);
        return null;
    }
    const manifestYaml = readFileSync(manifestPath, "utf8");
    const nameMatch = /^name:\s*([^\s#]+)/m.exec(manifestYaml);
    if (!nameMatch || nameMatch[1] !== args.app) {
        record("W5", "应用注册", false, `manifest.name=${nameMatch?.[1] ?? "(缺失)"} 与 --app=${args.app} 不一致`);
        return null;
    }
    const apps = firstOr((await api("/system/deploy/apps")).body, []);
    const existing = apps.find((a) => a.name === args.app);
    if (existing) {
        record("W5", "应用注册", true, `复用 appId=${existing.appId}(manifest 同步走 PUT apps/:id/manifest,此处不覆盖)`);
        return String(existing.appId);
    }
    if (dryRun) {
        record("W5", "应用注册", true, "dry-run:未注册", true);
        return null;
    }
    const res = await api("/system/deploy/apps", {
        method: "POST",
        body: JSON.stringify({
            codeSourceId,
            repoRef: key?.repoRef || args.repo || args.app,
            manifestYaml,
            ...(key?.deployKeyRef ? { deployKeyRef: key.deployKeyRef } : {}),
            ...(key?.deployKeyPublic ? { deployKeyPublic: key.deployKeyPublic } : {}),
        }),
    });
    const appId = String(res.body?.data?.appId ?? "");
    record("W5", "应用注册", res.ok && !!appId,
        res.ok
            ? `注册成功 appId=${appId}(域名唯一性预检+manifest 解析快照)${key?.deployKeyRef ? "" : " 未挂 Deploy Key(W4 未过;私有仓拉取需要,可删除后重跑注册)"}`
            : `status=${res.status} msg=${res.msg || "(无)"}`);
    return res.ok ? appId : null;
}

/* ── W6 授权 deploy:{env}:{app}(角色授予 + 用户绑定) ──────────── */
async function stepGrant(appId) {
    const deployCode = `deploy:${args["env-name"]}:${args.app}`;
    if (!args.manifest) {
        record("W6", `授权 ${deployCode}`, false, "无 --manifest,跳过", true);
        return false;
    }
    if (!appId) {
        record("W6", `授权 ${deployCode}`, false, "应用未注册(注册未执行或失败),跳过", true);
        return false;
    }
    const roleName = args["role-name"];
    // 角色:按名复用;授权码为覆盖式保存,故按「现有码 ∪ 目标码」合并,不动别人的码。
    const roles = firstOr((await api("/role/list")).body, []);
    let role = roles.find((r) => r.name === roleName);
    if (!role && dryRun) {
        record("W6", `授权 ${deployCode}`, true, `dry-run:将建角色 ${roleName} 并授予 ${deployCode}`, true);
        return true;
    }
    if (!role) {
        const created = await api("/role", { method: "POST", body: JSON.stringify({ name: roleName, remark: "deploy loop walkthrough" }) });
        role = created.body?.data;
        if (!created.ok || !role?.id) {
            record("W6", `授权 ${deployCode}`, false, `建角色失败 status=${created.status} msg=${created.msg || "(无)"}`);
            return false;
        }
    }
    const roleId = String(role.id);
    const permsRes = await api(`/role/one/${roleId}/perms`);
    const codes = firstOr(permsRes.body, []);
    const merged = [...new Set([...(Array.isArray(codes) ? codes.map(String) : []), deployCode])];
    if (JSON.stringify(merged.sort()) !== JSON.stringify([...(Array.isArray(codes) ? codes.map(String) : [])].sort())) {
        const put = await api(`/role/${roleId}/perms`, { method: "PUT", body: JSON.stringify({ menuCodes: merged }) });
        if (!put.ok) {
            record("W6", `授权 ${deployCode}`, false, `授予失败 msg=${put.msg || "(无)"}(部署码按存在性校验:应用与 env 必须已登记)`);
            return false;
        }
    }
    // 用户绑定:按角色成员查重后再绑(绑定表无唯一约束,重复 create 会插重复行)。
    const bindUserId = args["bind-user-id"] || currentUserId;
    if (!bindUserId) {
        record("W6", `授权 ${deployCode}`, false, "无法确定绑定用户(--bind-user-id 或登录响应 user.id)");
        return false;
    }
    const members = firstOr((await api(`/user/list?roleId=${encodeURIComponent(roleId)}&size=100`)).body, []);
    const memberIds = new Set((Array.isArray(members) ? members : []).map((u) => String(u.id)));
    if (memberIds.has(bindUserId)) {
        record("W6", `授权 ${deployCode}`, true, `role=${roleName}(${roleId}) codes=[${merged.join(", ")}] 用户 ${bindUserId} 已在角色中(复用)`);
        return true;
    }
    const bind = await api("/user/role/update", { method: "POST", body: JSON.stringify({ userIds: [bindUserId], roleId, type: "create" }) });
    if (!bind.ok) {
        record("W6", `授权 ${deployCode}`, false,
            `绑定用户 ${bindUserId} 失败 msg=${bind.msg || "(无)"}(不能自助绑角色:用超管执行或 --bind-user-id 指定账号)`);
        return false;
    }
    record("W6", `授权 ${deployCode}`, true, `role=${roleName}(${roleId}) codes=[${merged.join(", ")}] 绑定用户=${bindUserId}`);
    return true;
}

/* ── W7 触发部署(需 --trigger;状态验证走 deploy/probe.mjs) ────── */
async function stepTrigger(targetId) {
    if (!args.trigger) {
        record("W7", "触发部署", false, "未给 --trigger(触发与状态验证在闭环验证阶段执行)", true);
        return false;
    }
    if (!args.manifest || !targetId) {
        record("W7", "触发部署", false, "缺应用注册或 Target,跳过", true);
        return false;
    }
    const apps = firstOr((await api("/system/deploy/apps")).body, []);
    const app = apps.find((a) => a.name === args.app);
    if (!app) {
        record("W7", "触发部署", false, `应用 ${args.app} 未注册`);
        return false;
    }
    const res = await api(`/system/deploy/apps/${app.appId}/deploy`, {
        method: "POST",
        body: JSON.stringify({ envName: args["env-name"], targetId }),
    });
    const data = res.body?.data;
    record("W7", "触发部署", res.ok,
        res.ok
            ? `deploymentId=${data?.deploymentId ?? "?"} state=${data?.state ?? "?"}${data?.alert ? ` alert=${data.alert}` : ""}`
            : `status=${res.status} msg=${res.msg || "(无)"}`);
    return res.ok;
}

/* ── 主流程 ───────────────────────────────────────────────────── */
if (!quiet) console.log(`部署闭环 walkthrough · platform=${PLATFORM} · app=${args.app}/${args["env-name"]}${dryRun ? " · dry-run" : ""}`);

const loggedIn = await stepLogin();
let layout = null;
let targetId = null;
let codeSourceId = null;
let key = null;
if (loggedIn) {
    layout = await stepLayout();
    targetId = await stepTarget(layout);
    codeSourceId = await stepCodeSource();

    const apps = args.manifest && !dryRun ? firstOr((await api("/system/deploy/apps")).body, []) : [];
    const appExists = Array.isArray(apps) && apps.some((a) => a.name === args.app);
    key = await stepPrepareRepo(codeSourceId, appExists);
    const appId = await stepRegister(codeSourceId, key);
    await stepGrant(appId);
    await stepTrigger(targetId);
}

const passed = results.filter((r) => r.pass && !r.skip).length;
const skipped = results.filter((r) => r.skip).length;
const summary = {
    platform: PLATFORM,
    app: args.app,
    envName: args["env-name"],
    dryRun,
    total: results.length,
    passed,
    skipped,
    failed: results.length - passed - skipped,
    cases: results.map(({ id, title, pass, detail, skip }) => ({ id, title, pass, detail, ...(skip ? { skip: true } : {}) })),
};
if (quiet) console.log(JSON.stringify(summary));
else console.log(`\n总计 ${passed} 通过 / ${skipped} 跳过 / ${summary.failed} 未过`);
process.exit(results.every((r) => r.pass || r.skip) ? 0 : 1);
