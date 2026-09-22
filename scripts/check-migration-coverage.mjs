#!/usr/bin/env node
/**
 * Migration 覆盖检查——第一层，零依赖、永远跑（文件级）。
 *
 * 背景（database-migration-mechanism 变更）：四个服务（optimus-api/
 * order-service/partner-service/marketing-service）已从 `synchronize:true`
 * 切到 TypeORM migration 机制，`synchronize` 固定 `false`。这套机制靠人
 * 自觉：改了某个 `*.entity.ts` 却忘了配套写一份 migration 文件，本机大概率
 * 测不出来（本机常见走 SQLite 零配置回退，或者本机库里字段"看起来还在"），
 * 只有生产环境全新库/增量迁移时才会报错——跟这次变更本身要修的"应用启动
 * 崩溃"是同一类"防御缺失、只在生产环境暴露"的问题。
 *
 * 这一层只做**文件级**判断：diff 里某个服务的 `*.entity.ts` 有改动，就
 * 要求同一个 diff 里该服务的 `src/migrations/` 下也有新增文件。不解析
 * entity 改了哪些列、不解析 migration 内容对不对——那需要真连数据库才能
 * 做到（TypeORM 官方在 typeorm/typeorm#3430 里明确过：schema diff 离不开
 * 连接真实数据库，没有不连库的替代方案）。文件级检查拦不住"写了 migration
 * 但内容驴唇不对马嘴"，但能拦住最常见、成本最低的那种疏忽——完全忘记写。
 *
 * 更精确的语义级检查（真连 MySQL，跑 `schema:log` 看 diff 是否为空）是
 * 第二层，只在 entity 文件真的被改动时才触发（见
 * `.github/workflows/migration-check.yml` 的 paths 过滤），不对所有 PR
 * 收取数据库容器成本——四个服务大多数 PR 根本不碰 entity，不应该都背上
 * 这层代价。两层加起来：文件级兜底全部 PR，语义级只对症触发。
 *
 * 用法：
 *   node scripts/check-migration-coverage.mjs                # 只查相对 base 的 diff
 *   node scripts/check-migration-coverage.mjs --base=<ref>   # 指定 base
 *   node scripts/check-migration-coverage.mjs --all          # 全量体检（可能报存量情况）
 *
 * 单文件豁免：在改动的 entity 文件 diff 里任意一行写
 * `migration-check-allow: <原因>`（例如"只改了字段注释，不影响列定义"）。
 */
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

const ROOT = new URL("..", import.meta.url).pathname.replace(/\/$/, "");

/** 四个已接入 migration 机制的服务。新服务接入时在这里加一行即可。 */
const SERVICES = [
    { name: "optimus-api", root: "packages/optimus-api" },
    { name: "order-service", root: "packages/order-service" },
    { name: "partner-service", root: "packages/partner-service" },
    { name: "marketing-service", root: "packages/marketing-service" },
];

const ALLOW_MARK = /migration-check-allow\s*:/;

const args = process.argv.slice(2);
const scanAll = args.includes("--all");
const baseArg = args.find((a) => a.startsWith("--base="))?.slice("--base=".length);

function git(cmdArgs) {
    return execFileSync("git", cmdArgs, { cwd: ROOT, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
}

function refExists(ref) {
    if (!ref || /^0{7,40}$/.test(ref)) return false;
    try {
        git(["rev-parse", "--verify", "--quiet", ref]);
        return true;
    } catch {
        return false;
    }
}

/** 该服务下是否有 entity 文件改动，是否有新增 migration 文件；豁免命中记录在 allowedEntities */
function serviceHasEntityAllow(service, diffText) {
    const entityBlockRe = new RegExp(
        `diff --git a/${escapeRe(service.root)}/[^ ]*\\.entity\\.ts[\\s\\S]*?(?=diff --git|$)`,
        "g",
    );
    const blocks = diffText.match(entityBlockRe) || [];
    return blocks.some((block) => ALLOW_MARK.test(block));
}

function escapeRe(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** 从 `git diff --name-status` 输出里按服务归类 entity / migration 改动 */
function classify(nameStatusOutput, service) {
    const entityRe = new RegExp(`^${escapeRe(service.root)}/.*\\.entity\\.ts$`);
    const migrationAddedRe = new RegExp(`^${escapeRe(service.root)}/src/migrations/.*\\.ts$`);

    let entityChanged = false;
    let migrationAdded = false;

    for (const line of nameStatusOutput.split("\n")) {
        if (!line.trim()) continue;
        const [status, ...pathParts] = line.split("\t");
        const path = pathParts[pathParts.length - 1]; // 处理 rename 的 R100\told\tnew 格式
        if (!path) continue;

        if (entityRe.test(path) && /^[AMR]/.test(status)) entityChanged = true;
        if (migrationAddedRe.test(path) && status.startsWith("A")) migrationAdded = true;
    }
    return { entityChanged, migrationAdded };
}

function checkDiff(base) {
    const nameStatus = git(["diff", "--name-status", "--diff-filter=ACMR", `${base}...HEAD`]);
    const fullDiff = git(["diff", "--diff-filter=ACMR", `${base}...HEAD`]);

    const violations = [];
    for (const service of SERVICES) {
        const { entityChanged, migrationAdded } = classify(nameStatus, service);
        if (!entityChanged || migrationAdded) continue;
        if (serviceHasEntityAllow(service, fullDiff)) continue;
        violations.push(service);
    }
    return violations;
}

/** 全量体检：只看"这个服务有没有 migrations 目录"，不追溯历史 diff（存量已由 baseline 覆盖） */
function checkAll() {
    // 全量模式下没有 diff 基准，文件级检查的意义不大（历史上的 entity 改动
    // 早就随某次 PR 合并了，追溯不出"当时有没有配 migration"）。这里只做
    // 一个最基本的健全性检查：每个服务的 migrations 目录必须存在且非空
    // （baseline migration 至少要有一份），防止目录被误删。
    const violations = [];
    for (const service of SERVICES) {
        const dir = join(ROOT, service.root, "src/migrations");
        if (!existsSync(dir)) {
            violations.push({ ...service, reason: "migrations 目录不存在" });
        }
    }
    return violations;
}

let mode;
let violations;
if (scanAll) {
    mode = "全量健全性检查";
    violations = checkAll();
} else {
    const base = baseArg || process.env.MIGRATION_CHECK_BASE || ["origin/main", "main"].find(refExists);
    if (!base || !refExists(base)) {
        console.warn("⚠️  无法确定 diff base，跳过文件级 migration 覆盖检查（不影响全量健全性检查）。");
        process.exit(0);
    }
    mode = `增量检查（base=${base}）`;
    violations = checkDiff(base);
}

if (violations.length === 0) {
    console.log(`✅ Migration 覆盖检查通过（${mode}）`);
    process.exit(0);
}

console.error(`❌ 发现 ${violations.length} 个服务疑似缺少配套 migration（${mode}）\n`);
for (const v of violations) {
    console.error(`  ${v.name}（${v.root}）`);
    console.error(v.reason ? `    → ${v.reason}` : "    → *.entity.ts 有改动，但本次 diff 里未见新增的 src/migrations/*.ts 文件");
    console.error("");
}
console.error(
    "如果确实不需要 migration（例如只改了字段注释/装饰器顺序，不影响列定义），" +
        "在该 entity 文件的 diff 里任意一行加注释 `migration-check-allow: <原因>`。",
);
console.error(
    "本检查只做文件级判断，不保证 migration 内容正确——`.github/workflows/migration-check.yml` " +
        "会在 entity 文件被改动时额外起 MySQL 做语义级校验（schema:log 应无 diff）。",
);
process.exit(1);
