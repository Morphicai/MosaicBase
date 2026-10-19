#!/usr/bin/env node
/**
 * 权限目录与代码的对账。
 *
 *   node scripts/perm-sync.mjs --check    # 不一致则非零退出（CI 用）
 *   node scripts/perm-sync.mjs --write    # 把差异写进目录，diff 进 git 供人过目
 *
 * **没有第三档「自动同步」，这是刻意的。**
 *
 * 目录是「这个应用有哪些权限」的**权威**，不是代码的镜像。让工具无人过目地
 * 改写它，等于把"新增一个动作"变成一件自动发生的事——而那正是缺口 ①
 * （通配码落库→加一个 action 就给所有持通配的角色发权限）的另一半。
 *
 * 另一个理由是工具会错：`perm-snapshot` 的扫描器曾因正则未锚定行首，把类注释里
 * 提到的 `@AllowNoPerm`（在讲历史）当成真声明，让 `POST /backups/trigger` 整条从
 * 基线里消失，`platform:backup` 差点被写成只有 `read`。若目录由扫描自动生成，
 * 那个洞会直接变成目录的洞，而**基线与目录同源，永远查不出来**。
 *
 * 所以下面所有匹配装饰器的正则**必须锚定行首**（`^@`）。注释同样是缩进的，
 * `l.startsWith(" ")` 拦不住它。
 *
 * ## 判定顺序必须镜像守卫
 *
 * `unified-auth.guard.ts:321` 的顺序是：
 *   方法级放行标记 > 方法级 @Perm > 类级 @Perm > 类级 @PermResource + HTTP 推导
 * 这里和它任何一处不一致，对账结果就是假的。
 */
import { readFileSync, writeFileSync, readdirSync, existsSync } from "node:fs";
import { join, resolve, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { makeAuthDecoratorClassifier } from "./lib/auth-decorators.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PKGS = join(ROOT, "packages");

// 与 perm-snapshot 共用同一份识别规则（模式装饰器从定义处解析）。
// 名单散在多处手写，是漏认 @RequireSuperAdmin / @AnonymousAuth 的共同根因
const AUTH = makeAuthDecoratorClassifier(join(PKGS, "optimus-api/src"));
const require = createRequire(import.meta.url);

/**
 * `permissions.registry.json` 的资源登记。
 *
 * 它与权限目录**各管一件事**：登记本管「谁占了哪个 resource」（跨包、覆盖全部
 * 命名空间、零构建），目录管「这个 resource 有哪些动作」（可被 TS 消费、带
 * explicit/derived 来源）。
 *
 * 但 `purpose` 两边都写了——同一句话存两份、没有交叉校验，于是实测漂了一处：
 * `platform:permission` 在登记本里是「…(只有 write;/perm 下的自省接口是
 * @AllowNoPerm)」，在目录里只剩前半句。授权界面向管理员解释资源的唯一来源就是
 * 这句话，两份不一致时没人说得清哪份对。
 *
 * **登记本是 purpose 的事实源**（新资源必须先登记，登记那一刻就要写清用途），
 * 目录里的那份必须逐字一致。下面 `checkPurpose` 强制这条。
 */
const REGISTRY = join(ROOT, "permissions.registry.json");

/**
 * 目录所在。**两种形态，都是同一份「这个应用有哪些权限」的权威：**
 *
 * - `kind: "package"` —— 平台专用。目录要被 TS 消费方 import（optimus-api 的守卫、
 *   optimus-ui 的菜单），所以是 `defineCatalog` 的产物，需先构建再 `require(dist)`。
 *
 * - `kind: "manifest"` —— 子应用。声明写在自己的 manifest JSON 里，因为那份 JSON
 *   最终要经 HTTP 被平台拉取（协议 v1 的 `/.well-known/optimus-manifest`），源文件
 *   就该是 JSON。**关键收益是零构建**：CI 上对账不必为了读三个资源名去构建整个
 *   NestJS 应用外加 Vite admin-app —— `perm-codes.yml` 刻意只装权限这一支。
 *
 * 加一个子服务 = 它自己写一份 manifest；脚本自动发现每个 package 的
 * `src/optimus-manifest.json`。
 * 别为每个子服务新建一个「xxx-permissions」包：那是平台的例外（实现横跨两包），
 * 不是通用做法。
 */
const PLATFORM_CATALOG_CONFIG = {
    namespace: "platform",
    kind: "package",
    pkg: "platform-permissions",
    dist: join(PKGS, "platform-permissions/dist/index.js"),
    source: join(PKGS, "platform-permissions/src/index.ts"),
    exportName: "PLATFORM",
};

const CATALOGS = [
    PLATFORM_CATALOG_CONFIG,
    ...readdirSync(PKGS, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && existsSync(join(PKGS, entry.name, "src/optimus-manifest.json")))
        .map((entry) => ({
            namespace: entry.name,
            kind: "manifest",
            pkg: entry.name,
            source: join(PKGS, entry.name, "src/optimus-manifest.json"),
        })),
];

// ── 扫描：代码里实际要求了什么 ────────────────────────────────────

function walk(dir, out = []) {
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return out; }
    for (const e of entries) {
        if (["node_modules", "dist", "build"].includes(e.name) || e.name.startsWith(".")) continue;
        const p = join(dir, e.name);
        if (e.isDirectory()) walk(p, out);
        else if (/\.controller\.ts$/.test(e.name)) out.push(p);
    }
    return out;
}

/**
 * @returns {{ actions: Map<string, Map<string, {source: string, files: Set<string>}>>,
 *             declaredResources: Map<string, Set<string>> }}
 *   actions           —— 有活端点的 资源 → 动作 → 来源
 *   declaredResources —— 出现过 @PermResource / @Perm 的资源（哪怕零活端点）
 */
function scanCode() {
    const actions = new Map();
    const declaredResources = new Map();

    const noteResource = (res, file) => {
        if (!declaredResources.has(res)) declaredResources.set(res, new Set());
        declaredResources.get(res).add(relative(ROOT, file));
    };
    const noteAction = (code, source, file) => {
        const [ns, res, act] = code.split(":");
        const key = `${ns}:${res}`;
        if (!actions.has(key)) actions.set(key, new Map());
        const m = actions.get(key);
        if (!m.has(act)) m.set(act, { sources: new Set(), files: new Set() });
        m.get(act).sources.add(source);
        m.get(act).files.add(relative(ROOT, file));
    };

    for (const pkg of readdirSync(PKGS)) {
        const src = join(PKGS, pkg, "src");
        if (!existsSync(src)) continue;
        for (const file of walk(src)) {
            const lines = readFileSync(file, "utf8").split("\n");

            // 一个文件可以有多个 Controller 类（site.controller.ts: SiteController +
            // PublicSiteController）。类级状态必须按类分段：不分段时第二个类的
            // @AllowAnonymous 会压住第一个类的 @PermResource，SiteController 的
            // platform:document:read/write 推导动作整个消失。规则与 perm-snapshot
            // 一致：列 0 装饰器累计进 pending，export class 提交为当前类上下文。
            const freshPending = () => ({ perm: null, resource: null, kind: undefined });
            let pending = freshPending();
            let current = null;
            let http = null, perm = null, kind = undefined;

            for (const l of lines) {
                const s = l.trim();
                const col0 = l === l.trimStart();

                if (col0 && (l.startsWith("@") || l.startsWith("export class"))) {
                    if (l.startsWith("@")) {
                        // 已有已提交的类上下文 → 下一个类的第一条装饰器
                        if (current) {
                            current = null;
                            pending = freshPending();
                            http = null; perm = null; kind = undefined;
                        }
                        let m;
                        if ((m = /^@Perm\("([^"]+)"\)/.exec(l))) pending.perm = m[1];
                        if ((m = /^@PermResource\("([^"]+)"\)/.exec(l))) pending.resource = m[1];
                        const k = AUTH.kindOf(l);
                        if (k !== undefined) pending.kind = k === "admin" ? null : k;
                    } else {
                        if (pending.resource) noteResource(pending.resource, file);
                        if (pending.perm) noteResource(pending.perm.split(":").slice(0, 2).join(":"), file);
                        current = { ...pending };
                        pending = freshPending();
                    }
                    continue;
                }
                if (!current) continue;

                const clsPerm = current.perm, clsResource = current.resource, clsKind = current.kind;

                let m;
                if ((m = /^@(Get|Post|Put|Patch|Delete)\(/.exec(s))) http = m[1].toUpperCase();
                // 三个正则都锚定行首。见文件头：注释里提到的装饰器不是声明
                if ((m = /^@Perm\("([^"]+)"\)/.exec(s)) && l.startsWith(" ")) {
                    perm = m[1];
                    noteResource(perm.split(":").slice(0, 2).join(":"), file);
                }
                // 放行类装饰器一律不给权限目录贡献动作。以 @RequireSuperAdmin 为例:
                // 守卫在码校验之前就按 type 判完,端点不消费任何权限码;不认它的话,
                // 一个挂在 @PermResource 类下的 @RequireSuperAdmin 方法会凭空要求
                // 一个"资源:write",逼着目录里多出一个没人真正要求的动作
                if (l.startsWith(" ")) {
                    const k = AUTH.kindOf(s);
                    // 三态:undefined=没声明(继承类级)、"admin"=显式要查码(压过类级)、
                    // 其他=归那一类。混成两态会让方法级的 @AdminAuth 顶不回类级的放行标记
                    if (k !== undefined) kind = k === "admin" ? null : k;
                }

                const isMethodSig =
                    http && s && !s.startsWith("@") && !s.startsWith("//") &&
                    !s.startsWith("*") && !s.startsWith("/*") && s.includes("(");
                if (isMethodSig) {
                    const effective = kind !== undefined ? kind : clsKind;
                    if (!effective) {
                        if (perm) noteAction(perm, "explicit", file);
                        else if (clsPerm) noteAction(clsPerm, "explicit", file);
                        else if (clsResource) {
                            noteAction(`${clsResource}:${http === "GET" ? "read" : "write"}`, "derived", file);
                        }
                    }
                    http = null; perm = null; kind = undefined;
                }
            }
        }
    }
    return { actions, declaredResources };
}

/** 多个端点对同一动作给出不同来源时取 derived——只要还有推导来的，就没人确认过 */
function resolveSource(sources) {
    return sources.has("derived") ? "derived" : "explicit";
}

// ── 对账 ──────────────────────────────────────────────────────────

/** manifest 的 `permissions` → 统一的目录形态 `{ res: { purpose, actions: { act: source } } }` */
function catalogFromManifest(c) {
    let doc;
    try {
        doc = JSON.parse(readFileSync(c.source, "utf8"));
    } catch (e) {
        console.error(`读不到 ${relative(ROOT, c.source)}：${e.message}`);
        process.exit(2);
    }
    const out = {};
    for (const [res, entry] of Object.entries(doc.permissions ?? {})) {
        if (typeof entry?.purpose !== "string" || entry.purpose.trim() === "") {
            console.error(`${relative(ROOT, c.source)} 的 ${res} 缺 purpose——授权界面向管理员解释这个资源的唯一来源就是它`);
            process.exit(2);
        }
        const actions = {};
        for (const [act, meta] of Object.entries(entry.actions ?? {})) {
            const src = meta?.source;
            if (src !== "explicit" && src !== "derived") {
                console.error(`${relative(ROOT, c.source)} 的 ${res}.${act} 的 source 需为 "explicit" 或 "derived"，收到 ${JSON.stringify(src)}`);
                process.exit(2);
            }
            actions[act] = src;
        }
        out[res] = { purpose: entry.purpose, actions };
    }
    return out;
}

function loadCatalog(c) {
    if (c.kind === "manifest") return catalogFromManifest(c);

    if (!existsSync(c.dist)) {
        console.error(`${c.pkg} 没有构建产物，先跑 pnpm --filter @mosaic-base/${c.pkg} build`);
        process.exit(2);
    }
    const mod = require(c.dist);
    const defined = mod[c.exportName];
    if (!defined?.$catalog) {
        console.error(`${c.pkg} 的 ${c.exportName} 不是 defineCatalog 的产物`);
        process.exit(2);
    }
    return defined.$catalog;
}

function reconcile(c, scanned) {
    const catalog = loadCatalog(c);
    const missing = [];   // 代码要求了，目录里没有 —— 致命
    const stale = [];     // 目录里有，代码里没有 —— 致命
    const drifted = [];   // 动作在，但 source 不符 —— 致命
    const dormant = [];   // 资源已声明，但当前不守任何端点 —— 只报告

    const inNs = (res) => res.startsWith(`${c.namespace}:`);
    const short = (res) => res.slice(c.namespace.length + 1);

    // 代码 → 目录
    for (const [res, acts] of scanned.actions) {
        if (!inNs(res)) continue;
        const entry = catalog[short(res)];
        if (!entry) {
            missing.push({ what: `资源 ${res}`, detail: `代码里要求了 ${[...acts.keys()].join("/")}，目录里没有这个资源` });
            continue;
        }
        for (const [act, info] of acts) {
            const declared = entry.actions[act];
            const actual = resolveSource(info.sources);
            if (!declared) {
                missing.push({ what: `${res}:${act}`, detail: `代码里要求（${actual}），目录里没有。来源：${[...info.files][0]}` });
            } else if (declared !== actual) {
                drifted.push({ what: `${res}:${act}`, detail: `目录写 ${declared}，代码实际是 ${actual}` });
            }
        }
    }

    // 目录 → 代码
    for (const [resShort, entry] of Object.entries(catalog)) {
        const res = `${c.namespace}:${resShort}`;
        const acts = scanned.actions.get(res);
        if (!acts) {
            // 整个资源零活端点。若代码里确实声明过它（@PermResource 挂着但方法全部
            // 放行），这是**合法状态**：资源存在、暂时不守门。哪天加一个不放行的
            // 方法它立刻生效，所以目录留着是对的。
            if (scanned.declaredResources.has(res)) {
                dormant.push({ what: res, detail: `已声明但当前不守任何端点（方法可能全是 @AllowNoPerm）` });
            } else {
                stale.push({ what: `资源 ${res}`, detail: `目录里有，但代码里既无声明也无端点` });
            }
            continue;
        }
        for (const act of Object.keys(entry.actions)) {
            if (!acts.has(act)) {
                stale.push({ what: `${res}:${act}`, detail: `目录里有，但没有端点要求它` });
            }
        }
    }

    return { catalog, missing, stale, drifted, dormant };
}

// ── 写回 ──────────────────────────────────────────────────────────

function renderCatalogBlock(c, scanned, catalog) {
    const merged = {};
    // 以代码为输入生成建议值，但**保留目录里已有的 purpose**——
    // 用途是人写的，扫描器造不出来
    for (const [res, acts] of [...scanned.actions].sort()) {
        if (!res.startsWith(`${c.namespace}:`)) continue;
        const key = res.slice(c.namespace.length + 1);
        merged[key] = {
            purpose: catalog[key]?.purpose ?? "TODO: 写清这个资源是干什么的",
            actions: Object.fromEntries([...acts].sort().map(([a, i]) => [a, resolveSource(i.sources)])),
        };
    }
    // 零活端点但已声明的资源原样保留（见 reconcile 里的 dormant）
    for (const [key, entry] of Object.entries(catalog)) {
        if (merged[key]) continue;
        if (scanned.declaredResources.has(`${c.namespace}:${key}`)) merged[key] = entry;
    }

    let out = "";
    for (const key of Object.keys(merged).sort()) {
        const e = merged[key];
        const name = /^[a-z][a-zA-Z0-9]*$/.test(key) ? key : JSON.stringify(key);
        const acts = Object.entries(e.actions).sort().map(([a, s]) => `${a}: "${s}"`).join(", ");
        out += `    ${name}: {\n        purpose: ${JSON.stringify(e.purpose)},\n        actions: { ${acts} },\n    },\n`;
    }
    return out;
}

function writeCatalog(c, scanned, catalog) {
    const src = readFileSync(c.source, "utf8");
    const head = `export const ${c.exportName} = defineCatalog("${c.namespace}", {\n`;
    const tail = "} as const);";
    const i = src.indexOf(head);
    const j = src.indexOf(tail, i);
    if (i < 0 || j < 0) {
        console.error(`在 ${relative(ROOT, c.source)} 里找不到 defineCatalog 块，无法写回`);
        process.exit(2);
    }
    const next = src.slice(0, i + head.length) + renderCatalogBlock(c, scanned, catalog) + src.slice(j);
    if (next === src) return false;
    writeFileSync(c.source, next);
    return true;
}

// ── CLI ───────────────────────────────────────────────────────────

const mode = process.argv[2];
if (mode !== "--check" && mode !== "--write") {
    console.error("用法: perm-sync.mjs --check | --write");
    console.error("（没有自动同步模式——目录是权威，不是代码的镜像）");
    process.exit(2);
}

/**
 * 登记本与目录的 purpose 逐字比对。
 *
 * 只报「两边都有但不一致」。「登记本有、目录没有」由 reconcile 的
 * 缺声明/多声明覆盖，不在这里重复报。
 */
function checkPurpose(c) {
    const rows = [];
    let reg;
    try {
        reg = JSON.parse(readFileSync(REGISTRY, "utf8"));
    } catch (e) {
        console.error(`读不到 ${relative(ROOT, REGISTRY)}：${e.message}`);
        process.exit(2);
    }
    const catalog = loadCatalog(c);
    for (const entry of reg.resources ?? []) {
        const [ns, res] = String(entry.resource).split(":");
        if (ns !== c.namespace) continue;
        const inCatalog = catalog[res];
        if (!inCatalog) continue;
        if (inCatalog.purpose !== entry.purpose) {
            rows.push({
                what: entry.resource,
                detail:
                    `登记本与目录的 purpose 不一致。登记本是事实源，把目录改成与它逐字相同：\n` +
                    `      登记本：${entry.purpose}\n` +
                    `      目录  ：${inCatalog.purpose}`,
            });
        }
    }
    return rows;
}

const scanned = scanCode();
let fatal = 0;
let changed = false;

for (const c of CATALOGS) {
    const { catalog, missing, stale, drifted, dormant } = reconcile(c, scanned);

    if (mode === "--write") {
        if (writeCatalog(c, scanned, catalog)) {
            changed = true;
            console.log(`已写入 ${relative(ROOT, c.source)}——**请 review 这段 diff**`);
        }
        continue;
    }

    const report = (title, rows) => {
        if (!rows.length) return;
        console.error(`\n${title}（${rows.length}）：`);
        for (const r of rows) console.error(`  ${r.what}\n    ${r.detail}`);
    };
    report(`【缺声明】代码里要求了但目录没有 — ${c.namespace}`, missing);
    report(`【多声明】目录里有但没有端点要求 — ${c.namespace}`, stale);
    report(`【来源不符】explicit / derived 标错 — ${c.namespace}`, drifted);
    const purposeDrift = checkPurpose(c);
    report(`【用途不一致】登记本与目录两处写了同一句话 — ${c.namespace}`, purposeDrift);
    fatal += missing.length + stale.length + drifted.length + purposeDrift.length;

    if (dormant.length) {
        console.log(`\n休眠资源（${dormant.length}，不算问题）：`);
        for (const r of dormant) console.log(`  ${r.what} —— ${r.detail}`);
    }
}

if (mode === "--write") {
    if (!changed) console.log("目录与代码已一致，无需改动");
    else console.log("跑 pnpm --filter @mosaic-base/platform-permissions build 后再 perm:sync --check");
    process.exit(0);
}

if (fatal) {
    console.error(`\n对账未通过，${fatal} 处。`);
    console.error("补声明用 `pnpm perm:sync --write`，然后**看一遍那段 diff**——");
    console.error("新增一个动作意味着扩大可授权范围，必须是有人过目的决定。");
    process.exit(1);
}
console.log("权限目录对账通过：代码要求的动作与目录逐条一致（含 explicit/derived 来源）");
