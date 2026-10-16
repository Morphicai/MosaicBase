#!/usr/bin/env node
/**
 * 权限码形态的静态检查 —— 让"码写对了没有"变成一个可判定的问题。
 *
 *   node scripts/check-perm-codes.mjs
 *
 * 为什么需要它：三段码这套约定，**没有任何东西在运行期会因为写错而报错**。
 * 把 `@Perm("platform:content:read")` 敲成 `ContentManagement`，代码照样编译、
 * 服务照样启动、接口照样返回——只是所有非超管账号从此静默 403。
 * 迁移前那 23 个扁平码就是这么活了一年多的。
 *
 * 判定全部委托给 `@mosaic-base/permission`，不在这里重写一份正则：
 * 检查器和守卫用的必须是同一套合法性定义，否则 CI 绿了线上照样错。
 *
 * 两侧的合法集合不同，**别搞反**：
 *   - 要求侧（`@Perm` / 菜单 requires / 目录 perm_code）→ `validate`，必须具体
 *   - 角色授予侧（`seed-definitions.ts` 的 `roleMenuSeed`）→ `validate`，必须具体
 *   - 服务身份 grants 不在这里检查——它是另一套能力边界，允许后缀通配
 * 写反的后果是"要求"也能写成通配，等于让声明方自己把门放宽。
 *
 * 角色授予侧的数据源是 `packages/optimus-api/src/shared/database/
 * seed-definitions.ts`（onboarding-seed-abstraction spec），不再解析
 * `db/*.sql`——那份数据已经并入了历史上 5 个迁移 SQL 文件对
 * `op_sys_role_menu` 的追加记录，是比散落的 SQL 文件更准确的来源，且与
 * `scripts/perm-snapshot.mjs` 共用同一份提取逻辑（`seed-fixture-data.mjs`），
 * 避免两处各自维护一份读取代码而彼此漂移。
 * 服务目录 `op_sys_service_registry` 的 `perm_code` 仍然只存在于
 * `db/*.sql`（尚未纳入 `seed-definitions.ts` 的改造范围，见
 * `subapp-lifecycle-protocol` spec），这里继续扫 SQL。
 *
 * **形态合法不等于没问题。** 光看码写得对不对，拦不住三类真实事故：
 *   - 越界：子服务声明 `platform:*` 下的码。命名空间是这套设计的安全支点，
 *     越界等于绕过归属——`belongsTo()` 早就写好了，但一直零调用点
 *   - 撞名：新模块选了 `platform:file`，不知道 OSS 已经占着。
 *     授一个 `platform:file:read` 顺带解锁了对方的接口，且没有任何提示
 *   - 手写判定：不走装饰器、自己 `perms.includes(code)`。通配码下恒为 false
 * 后两类各有一段专门的扫描；越界靠 `permissions.registry.json` 的 owner 声明。
 */
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, dirname, resolve, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { buildSeedFixtureData } from "../packages/optimus-api/scripts/lib/seed-fixture-data.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PKGS = join(ROOT, "packages");
const require = createRequire(import.meta.url);
// 让后续 require() 能直接加载 .ts 源文件（seed-definitions.ts），
// 与 export-seed-definitions.mjs/check-seed-fixture-sync.mjs 相同的做法。
require("ts-node/register");

let perm;
try {
    perm = require(join(PKGS, "permission/dist/index.js"));
} catch {
    console.error("@mosaic-base/permission 没有构建产物，先跑 pnpm --filter @mosaic-base/permission build");
    process.exit(2);
}
const { validate } = perm;

/** `@PermResource("ns:res")` 声明的是资源，动作由守卫推导，所以它只有两段 */
const validateResource = (s) => typeof s === "string" && validate(`${s}:read`);

const problems = [];
const flag = (file, line, msg) => problems.push({ file: relative(ROOT, file), line, msg });

function walk(dir, test, out = []) {
    let entries;
    try {
        entries = readdirSync(dir, { withFileTypes: true });
    } catch {
        return out;
    }
    for (const e of entries) {
        if (e.name === "node_modules" || e.name === "dist" || e.name === "build" || e.name.startsWith(".")) continue;
        const p = join(dir, e.name);
        if (e.isDirectory()) walk(p, test, out);
        else if (test(e.name)) out.push(p);
    }
    return out;
}

// ── 资源清单 ──────────────────────────────────────────────────────
// 形态检查拦不住 namespace 越界。资源本身的事实来源是各应用声明目录：平台用
// platform-permissions，子应用用 manifest；这个文件只保留 namespace 归属与无代码例外。
const REGISTRY = join(ROOT, "permissions.registry.json");
let registry;
try {
    registry = JSON.parse(readFileSync(REGISTRY, "utf8"));
} catch (e) {
    console.error(`读不到 permissions.registry.json：${e.message}`);
    process.exit(2);
}
const nsOwner = new Map(Object.entries(registry.namespaces).map(([ns, v]) => [ns, v.owner]));
const exceptions = new Map((registry.exceptions || []).map((r) => [r.resource, r]));

function declaredCatalogResources() {
    const resources = new Set();
    const platformSource = join(PKGS, "platform-permissions/src/index.ts");
    if (existsSync(platformSource)) {
        for (const m of readFileSync(platformSource, "utf8").matchAll(/^\s{4}["']?([a-z][a-z0-9-]*)["']?\s*:\s*\{/gm)) {
            resources.add(`platform:${m[1]}`);
        }
    }
    for (const entry of readdirSync(PKGS, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const namespace = entry.name;
        const manifest = join(PKGS, namespace, "src/optimus-manifest.json");
        if (!existsSync(manifest)) continue;
        const json = JSON.parse(readFileSync(manifest, "utf8"));
        for (const resource of Object.keys(json.permissions || {})) resources.add(`${namespace}:${resource}`);
    }
    for (const resource of exceptions.keys()) resources.add(resource);
    return resources;
}

const declaredResources = declaredCatalogResources();

/**
 * 包能声明哪个 namespace。
 *
 * 规则来自清单的 `namespaces[].owner`，而不是写死在脚本里——
 * 新拆一个服务时改清单即可，改这里的人才会去想"它归谁"。
 */
function namespaceAllowedFor(pkg, ns) {
    return nsOwner.get(ns) === pkg;
}

// ── 要求侧：后端装饰器 ────────────────────────────────────────────
for (const pkg of readdirSync(PKGS)) {
    const src = join(PKGS, pkg, "src");
    if (!existsSync(src)) continue;
    for (const file of walk(src, (n) => n.endsWith(".ts") || n.endsWith(".tsx"))) {
        const rel = relative(PKGS, file);
        const lines = readFileSync(file, "utf8").split("\n");
        lines.forEach((l, i) => {
            // 注释/文档里的示例不算数——但示例写错了同样会被人抄走，所以只跳过
            // 明显的说明行（以 * 或 // 开头），不跳过整块。
            const s = l.trim();
            if (s.startsWith("*") || s.startsWith("//")) return;

            /** 同一个 resource 的两处校验：登记过没有、namespace 归不归这个包 */
            const checkResource = (resource, line) => {
                const [ns] = resource.split(":");
                if (!namespaceAllowedFor(pkg, ns)) {
                    const owner = nsOwner.get(ns);
                    flag(
                        file,
                        line,
                        owner
                            ? `namespace "${ns}" 属于 ${owner}，${pkg} 不能声明它的码——命名空间边界是归属校验的支点`
                            : `namespace "${ns}" 未在 permissions.registry.json 登记`,
                    );
                    return;
                }
                if (!declaredResources.has(resource)) {
                    flag(
                        file,
                        line,
                        `资源 "${resource}" 未出现在应用权限声明中。先在 platform-permissions 或 manifest 加声明；` +
                            `无代码资源才登记到 permissions.registry.json 的 exceptions`,
                    );
                    return;
                }
            };

            for (const m of l.matchAll(/@Perm\(\s*"([^"]*)"\s*\)/g)) {
                if (!validate(m[1])) {
                    flag(file, i + 1, `@Perm("${m[1]}") 不是合法的具体三段码`);
                    continue;
                }
                checkResource(m[1].split(":").slice(0, 2).join(":"), i + 1);
            }
            for (const m of l.matchAll(/@PermResource\(\s*"([^"]*)"\s*\)/g)) {
                if (!validateResource(m[1])) {
                    flag(file, i + 1, `@PermResource("${m[1]}") 应形如 namespace:resource`);
                    continue;
                }
                checkResource(m[1], i + 1);
            }
        });
    }
}

// 应用权限声明本身就是资源的唯一登记；多个 controller 使用同一资源，
// 由同一个 catalog/manifest 声明明确表达共用，不再在 registry.json 复制 owners。

// ── 手写判定 ──────────────────────────────────────────────────────
// 上面三段只看**码写得对不对**，看不见"码比对得对不对"。三段码迁移时正是
// 这个盲区放跑了三处真实故障：agent-service 的 `perms.includes("AgentConsole")`、
// server-sdk 的 `hasPerm`、perm.controller 的批量校验——它们都不是装饰器，
// 扫描器一个都没碰到，而症状是"除超管外全员静默 403/false"。
//
// 通配码下 `includes` 恒为 false：用户持有 `platform:content:*`，
// 你拿 `platform:content:read` 去 includes，永远比不中。
// 判定必须走 `@mosaic-base/permission` 的 matches。
// 只认**明确表示"主体持有的码"**的变量名。`codes` 这类泛名不列入：
// 勾选框的选中集合、查重用的数组都叫 codes，拿它们比对是对的。
// 一个动不动误报的检查很快会被 --no-verify 掉，宁可窄一点。
const PERM_ARRAY = /\b(perms|permissions|permCodes|userPermissions|heldCodes)\b[\w.?]*\.(includes|indexOf)\s*\(/;

// 扫描范围**不能只看 `<pkg>/src`**。子服务自带的管理前端在
// `<pkg>/admin-app/src`——一个嵌套的 src 目录，按包根下那一层去找会整个漏掉。
// 这个漏洞放跑了第四处真实故障：`partner-service/admin-app/src/App.jsx` 用
// `auth.perms.includes("PartnerManagement")` 给整个管理台设门。那行 2026-08-24
// 写下时是对的，2b51dad 三段码迁移后那个扁平码不再被授予，于是除超管外
// **所有人打开 embed 页都是 403**——迁移当天没人发现，因为唯一在用的账号是超管。
// 子应用的前端恰恰是最该扫的地方：它离平台最远、最容易在迁移时被忘掉。
function srcRootsOf(pkg) {
    const roots = [];
    for (const rel of ["src", join("admin-app", "src")]) {
        const p = join(PKGS, pkg, rel);
        if (existsSync(p)) roots.push(p);
    }
    return roots;
}

for (const src of readdirSync(PKGS).flatMap(srcRootsOf)) {
    // 跳过 `.bak.` 备份文件。它们不参与构建（`routes.bak.new.js` 甚至 import
    // 了早已不存在的 `constants/menus`，根本跑不起来），但里面确实留着旧的
    // 手写判定。让检查器永远报一条无法修的问题，人只会学会忽略它。
    // 这些文件该删，删除不属于本次迁移的范围。
    for (const file of walk(src, (n) => /\.(ts|tsx|js|jsx)$/.test(n) && !/\.(spec|test|bak)\./.test(n))) {
        // 判定核心自己就是 matches 的实现，不该被自己的规则拦住
        if (file.includes(join("packages", "permission", "src"))) continue;
        readFileSync(file, "utf8").split("\n").forEach((l, i) => {
            const s = l.trim();
            if (s.startsWith("*") || s.startsWith("//")) return;
            // `includes("*")` 是纯字面量比对（"是不是超管"），语义明确，不算手写判定。
            // 但豁免必须**先把它从行里去掉再判**，不能拿整行去 test：
            // `perms.includes("*") || perms.includes("PartnerManagement")` 这种写法
            // 一行里两者都有，按整行豁免会把后半截真正的手写判定一起放过——
            // fb8ebc5「补上三处扫描器看不见的手写判定」漏掉的第四处就是这么漏的。
            const stripped = l.replace(/\.(includes|indexOf)\s*\(\s*["'`]\*["'`]\s*\)/g, ".__superadminCheck()");
            const m = PERM_ARRAY.exec(stripped);
            if (!m) return;
            flag(file, i + 1, `疑似手写权限判定 \`${m[0]}…\`——通配码下恒为 false，请改用 @mosaic-base/permission 的 matches`);
        });
    }
}

// ── 动作是否真的存在 ──────────────────────────────────────────────
/**
 * **形态合法 ≠ 这个动作存在。** `platform:activity:write` 三段齐全、小写 slug、
 * 命名空间也没越界，但活动资源在目录里只有 `read`——后端那个 controller 只有
 * 一个 `@Get()`。
 *
 * 为什么这条必须拦：库里 42 个授权码目前**全是资源级通配**，
 * 而 `matches('platform:activity:*', 'platform:activity:write')` 为真。所以
 * 挂在不存在的码上的按钮**今天是亮的**，等缺口 ① 把通配展开成具体码之后
 * 才会永久置灰——那时症状是"某个按钮突然没了"，离原因隔着一次迁移，
 * 基本查不回来。
 *
 * 只对 `platform` 判定：其余命名空间还没有动作目录（`perm-sync` 的 CATALOGS
 * 只有 platform 一条），子应用的动作要等它自己的 manifest 声明。
 * 那之前返回 `null` = 不判，而不是当成不存在。
 */
let CATALOG = null;
try {
    CATALOG = require(join(PKGS, "platform-permissions/dist/index.js")).PLATFORM_CATALOG;
} catch {
    // 没构建就不做这层检查。不硬失败：本脚本的其余四层不依赖目录，
    // 把它们一起拖挂反而让人先去修构建、看不到真正的权限问题
    console.warn("⚠ platform-permissions 没有构建产物，跳过「动作是否存在」检查");
}
/** @returns {boolean|null} true=存在 / false=不存在 / null=该命名空间无目录，不判 */
function actionExists(code) {
    if (!CATALOG) return null;
    const [ns, res, act] = String(code).split(":");
    if (ns !== "platform") return null;
    if (!act || act === "*") return null; // 通配是授予侧的概念，不在这里判
    return Boolean(CATALOG[res]?.actions?.[act]);
}
/** 拿不存在的动作说事时，把该资源实际有哪些动作一并报出来——否则没法自助改对 */
const actionsOf = (code) => Object.keys(CATALOG?.[String(code).split(":")[1]]?.actions || {});

// ── 要求侧：管理端菜单 requires ───────────────────────────────────
const routesFile = join(PKGS, "optimus-ui/src/constants/routes.js");
if (existsSync(routesFile)) {
    readFileSync(routesFile, "utf8").split("\n").forEach((l, i) => {
        const m = /requires:\s*\[([^\]]*)\]/.exec(l);
        if (!m) return;
        for (const q of m[1].matchAll(/'([^']*)'/g)) {
            if (!validate(q[1])) {
                flag(routesFile, i + 1, `requires 里的 "${q[1]}" 不是合法的具体三段码`);
            } else if (actionExists(q[1]) === false) {
                flag(routesFile, i + 1, `requires 里的 "${q[1]}" 目录里没有这个动作（该资源只有 ${actionsOf(q[1]).join("/") || "无"}）`);
            }
        }
    });
}

// ── 要求侧：管理端按钮 hasPerm ────────────────────────────────────
// 按钮级权限是**逐处手写码字符串**的（没有从路由推导，因为角色页那四颗
// 本来就要读两个不同的码）。手写就会写错，而写错的两种后果都不报错：
//   - 码不存在  → 按钮永久置灰（通配展开后才显形，见上）
//   - 码写成别的资源 → 按钮对错误的人开放/关闭
// 所以这里逐个校验，让"接反"变成一个 CI 能判的问题。
const uiSrc = join(PKGS, "optimus-ui/src");

/**
 * 页面目录 → 该目录下的路由要求了哪些资源。
 *
 * 用来拦「接反」：把分类页的按钮挂到 `platform:user:write` 上，形态合法、动作
 * 也存在，两层检查都过——但那颗按钮从此对错误的人开放或关闭。角色页当初为这个
 * 写了一组 jest 断言，可是**CI 不跑前端测试**（只有 perm-codes 与 sdk-usage
 * 两条流水线），所以那组断言只在本地生效。这里把同一件事变成 CI 能判的。
 */
const pageResources = (() => {
    const map = new Map(); // 目录（相对 src） → Set<"ns:res">
    if (!existsSync(routesFile)) return map;
    const src = readFileSync(routesFile, "utf8");
    const comp = {};
    for (const m of src.matchAll(/(\w+): React\.lazy\(\(\) =>\s*\n?\s*import\('\.\.\/([^']+)'\)/g)) {
        comp[m[1]] = m[2];
    }
    const body = src.slice(src.indexOf("export const SYSTEM_ROUTES"));
    for (const m of body.matchAll(/id: '[^']+'[\s\S]*?(?=\n\s*id: '|\n\];)/g)) {
        const c = /component: '([^']+)'/.exec(m[0])?.[1];
        const path = c && comp[c];
        if (!path) continue;
        const codes = [...(/requires:\s*\[([^\]]*)\]/.exec(m[0])?.[1] || "").matchAll(/'([^']*)'/g)];
        // COMPONENT_MAP 里的路径末段可能是目录（`pages/role` → role/index.jsx）
        // 也可能是文件（`pages/document/views/Edit` → Edit.jsx）。**只看字符串分不出**,
        // 按父级一律截断的话 `pages/role` 会退成 `pages`,于是全站资源并进同一个
        // 集合、这层检查恒真。所以问文件系统
        const dir = existsSync(join(uiSrc, path)) ? path : path.slice(0, path.lastIndexOf("/"));
        if (!map.has(dir)) map.set(dir, new Set());
        for (const q of codes) map.get(dir).add(q[1].split(":").slice(0, 2).join(":"));
    }
    return map;
})();

/**
 * 一个页面文件允许挂哪些资源的码。
 *
 * 例外要写在这里并给出理由，而不是把检查放宽——「某些页面就是要跨资源」这句话
 * 一旦成为默认，这层就废了。
 */
const CROSS_RESOURCE_OK = {
    // 角色页的「权限」按钮读 platform:permission:write,与页面自身的
    // platform:role 是**不同资源**。拆码的全部目的就是让只有配权限能力的人
    // 点得了这一颗——挂成 role:write 等于把这次拆码白做
    "pages/role": ["platform:permission"],
};

function resourceAllowedIn(file, code) {
    const rel = relative(uiSrc, file).replace(/\\/g, "/");
    const res = code.split(":").slice(0, 2).join(":");
    for (const [dir, set] of pageResources) {
        if (!rel.startsWith(dir + "/") && rel !== dir) continue;
        if (set.has(res)) return true;
        if ((CROSS_RESOURCE_OK[dir] || []).includes(res)) return true;
        return `该目录下的路由要求的是 ${[...set].join("、")}`;
    }
    return true; // 不在任何已路由目录里（共享组件等），这层不判
}

/**
 * 这个文件是否属于某个**已路由**的页面目录。
 *
 * 「码必须就地写字面量」只对可达页面成立，两类文件天然不满足、且都不该拦：
 *   - **包装件**（`components/common/ActionButtons`）：码由调用方给，内部必然是
 *     变量。它的字面量在调用处，而调用处本身在下面那张标签表里被检查
 *   - **不可达的页面**（`pages/perm/views/MenuManagement.jsx`）：菜单还存在库里
 *     那个时代的产物，`pages/perm/index.jsx` 不在 COMPONENT_MAP 里、也没有任何
 *     地方 import 它。给一个进不去的页面配权限码没有意义
 */
function inRoutedPage(file) {
    const rel = relative(uiSrc, file).replace(/\\/g, "/");
    for (const dir of pageResources.keys()) if (rel.startsWith(dir + "/") || rel === dir) return true;
    return false;
}

if (existsSync(uiSrc)) {
    const checkCode = (f, line, code, where) => {
        if (!validate(code)) {
            flag(f, line, `${where}("${code}") 不是合法的具体三段码`);
        } else if (actionExists(code) === false) {
            flag(
                f,
                line,
                `${where}("${code}") 目录里没有这个动作（该资源只有 ${actionsOf(code).join("/") || "无"}）` +
                    `——按钮会在缺口①展开通配后永久置灰`,
            );
        } else {
            const ok = resourceAllowedIn(f, code);
            if (ok !== true) {
                flag(
                    f,
                    line,
                    `${where}("${code}") 的资源与本页面不符：${ok}。` +
                        `确有跨资源的理由就写进 check-perm-codes 的 CROSS_RESOURCE_OK 并注明`,
                );
            }
        }
    };
    // 注释行清空后再扫（保留换行，行号不受影响）。`PermButton.jsx` 自己的 JSDoc
    // 里就有 `@example <PermButton code="…">`——把它算成真用法，等于让文档去满足
    // CI。同一形态的错犯过一次：perm-snapshot 的正则没锚定行首，把类注释里
    // 「这里曾经全员 @AllowNoPerm」当成真声明，`POST /backups/trigger` 整条从基线消失
    const blankComments = (src) =>
        src
            .split("\n")
            .map((l) => {
                const t = l.trimStart();
                return t.startsWith("//") || t.startsWith("*") || t.startsWith("/*") ? "" : l;
            })
            .join("\n");

    for (const f of walk(uiSrc, (n) => /\.(jsx?|tsx?)$/.test(n) && !/\.(test|spec)\./.test(n))) {
        const src = blankComments(readFileSync(f, "utf8"));
        const lineOf = (idx) => src.slice(0, idx).split("\n").length;

        // 直接调用（角色页那四颗要读两个不同的码，没走 PermButton）
        for (const m of src.matchAll(/\bhasPerm\(\s*['"]([^'"]+)['"]\s*\)/g)) {
            checkCode(f, lineOf(m.index), m[1], "hasPerm");
        }

        // 按权限置灰的组件：码只出现在 JSX 属性里（组件内部是 `hasPerm(变量)`，
        // 上面那条扫不到）。加新的包装组件时在这里登记一行
        for (const [tag, prop] of [
            ["PermButton", "code"],
            // 共享的行内操作组件（编辑/删除）。它不能写死码，由调用方给——
            // 漏给就等于那两颗按钮悄悄没门，所以同样纳入"数量必须对上"
            ["ActionButtons", "writeCode"],
        ]) {
            let found = 0;
            const re = new RegExp(`<${tag}\\b[\\s\\S]{0,600}?\\b${prop}=\\{?['"]([^'"]+)['"]`, "g");
            for (const m of src.matchAll(re)) {
                found++;
                checkCode(f, lineOf(m.index), m[1], `${tag} ${prop}`);
            }
            // **正则不能静默漏。** JSX 属性可以换行、可以插表达式，一旦某种写法没被
            // 匹配上，那颗按钮就退回"没人检查"——而这正是本层要消灭的状态。
            // 所以数量必须对得上；对不上就报出来让人改写法或改正则
            const used = (src.match(new RegExp(`<${tag}\\b`, "g")) || []).length;
            if (used !== found && inRoutedPage(f)) {
                flag(
                    f,
                    1,
                    `有 ${used} 处 <${tag}>，但只解析出 ${found} 个 ${prop} 字面量——剩下的没被校验。` +
                        `把 ${prop} 写成就地字符串字面量，不要用变量或拼接`,
                );
            }
        }
    }
}

// ── 授予侧：角色权限（seed-definitions.ts） ───────────────────────
// 数据源见文件头注释。只校验码的形态，不重新实现 SeedRunner 的写入语义。
{
    const seedDefinitionsPath = join(PKGS, "optimus-api/src/shared/database/seed-definitions.ts");
    const { roleMenus } = buildSeedFixtureData(require, seedDefinitionsPath);
    // 行号靠在源文件里找该码第一次出现——与下方 SQL 扫描定位精度保持一致
    const seedLines = readFileSync(seedDefinitionsPath, "utf8").split("\n");
    const lineOf = (code) => seedLines.findIndex((l) => l.includes(`"${code}"`)) + 1;
    for (const { id, permissionCode } of roleMenus) {
        if (!validate(permissionCode)) {
            flag(seedDefinitionsPath, lineOf(permissionCode), `角色授予的码 "${permissionCode}"（roleMenuSeed id=${id}）必须是具体三段码`);
        }
    }
}

// ── 要求侧：服务目录种子 SQL ───────────────────────────────────────
// op_sys_service_registry 的 perm_code 尚未纳入 seed-definitions.ts
// 改造范围（见 subapp-lifecycle-protocol spec），继续扫 db/*.sql。
const dbDir = join(PKGS, "optimus-api/db");
const stripComments = (sql) =>
    sql.split("\n").map((l) => (l.trimStart().startsWith("--") ? "" : l)).join("\n");

for (const f of existsSync(dbDir) ? readdirSync(dbDir).filter((n) => n.endsWith(".sql")) : []) {
    const file = join(dbDir, f);
    const sql = stripComments(readFileSync(file, "utf8"));
    // 行号靠在原文里找该码第一次出现——SQL 一条 INSERT 常跨多行，
    // 精确定位不值得，能指到文件和码就够排查了
    const lineOf = (code) => sql.split("\n").findIndex((l) => l.includes(`'${code}'`)) + 1;

    // 目录的 perm_code 会被当成动态菜单的 requires，所以它属于**要求侧**，必须具体
    for (const stmt of sql.matchAll(/INSERT[^;]*?op_sys_service_registry`?\s*\(([^)]*)\)\s*VALUES([^;]*);/gis)) {
        const cols = stmt[1].split(",").map((c) => c.trim().replace(/`/g, ""));
        const idx = cols.indexOf("perm_code");
        if (idx < 0) continue;
        for (const row of splitRows(stmt[2])) {
            const raw = row[idx];
            if (!raw || raw === "NULL") continue;
            const code = raw.replace(/^'|'$/g, "");
            if (!validate(code)) flag(file, lineOf(code), `服务目录 perm_code "${code}" 必须是具体三段码（它会成为菜单的 requires）`);
        }
    }
}

/** 引号感知地切 `VALUES (...),(...)`——值里就有括号和逗号（`'演示活动(外部团队)'`） */
function splitRows(block) {
    const rows = [];
    let cur = null, field = "", inStr = false;
    for (let i = 0; i < block.length; i++) {
        const ch = block[i];
        if (inStr) {
            if (ch === "'" && block[i + 1] === "'") { field += "''"; i++; continue; }
            if (ch === "'") { inStr = false; field += ch; continue; }
            field += ch;
            continue;
        }
        if (ch === "'") { inStr = true; field += ch; continue; }
        if (ch === "(" && cur === null) { cur = []; field = ""; continue; }
        if (cur === null) continue;
        if (ch === ",") { cur.push(field.trim()); field = ""; continue; }
        if (ch === ")") { cur.push(field.trim()); rows.push(cur); cur = null; field = ""; continue; }
        field += ch;
    }
    return rows;
}

// ── 报告 ──────────────────────────────────────────────────────────
if (problems.length) {
    console.error(`权限码检查未通过，${problems.length} 处：\n`);
    for (const p of problems) console.error(`  ${p.file}:${p.line}\n    ${p.msg}`);
    console.error("\n三段码形如 namespace:resource:action（小写 slug）。");
    console.error("角色授权必须是具体动作码；服务身份 grants 是独立语义，不由本检查改写。");
    process.exit(1);
}
console.log(
    "权限码检查通过：\n" +
        "  形态  装饰器 / 菜单 requires / 按钮 hasPerm / 种子授予 / 服务目录 perm_code\n" +
        (CATALOG
            ? "  存在  菜单 requires 与按钮 hasPerm 引用的 platform 动作都在权限目录里\n"
            : "  存在  ⚠ 已跳过（platform-permissions 未构建）\n") +
        "  对位  按钮的码与它所在页面的资源一致（跨资源须登记在 CROSS_RESOURCE_OK）\n" +
        "  归属  每个 namespace 只由它的 owner 包声明\n" +
        "  登记  代码里的每个 resource 必须来自应用 catalog/manifest；registry 只管 namespace 与无代码例外\n" +
        "  判定  没有绕过 @mosaic-base/permission 的手写 includes",
);
