#!/usr/bin/env node
/**
 * 校验 seed-role-menu.generated.json 与 seed-definitions.ts 是否同步。
 *
 *   node scripts/check-seed-fixture-sync.mjs    # 不一致则非零退出（CI 用）
 *
 * 设计依据：docs/history/legacy-specs/onboarding-seed-abstraction/design.md
 * "跨包消费方案（Requirement 5 的技术方案）"一节——
 * `packages/optimus-ui/src/constants/__fixtures__/seed-role-menu.generated.json`
 * 是 `packages/optimus-api/src/shared/database/seed-definitions.ts` 的生成产物，
 * 而生成产物天然可能与源文件脱节（改了 seed-definitions.ts 忘记重新跑生成
 * 命令）。这条校验存在的意义就是把"忘记同步"从"静默失效"变成"CI 红"
 * （Requirement 5.4），做法是模式：本工具风格与 `scripts/perm-snapshot.mjs
 * --check` 一致——重新从源文件计算一份内存版本，与磁盘上的产物深比较。
 *
 * **本脚本不重新实现"从 seed-definitions.ts 提取数据"的逻辑**——那份逻辑
 * 只在 `packages/optimus-api/scripts/lib/seed-fixture-data.mjs` 维护一份，
 * 本脚本与 `export-seed-definitions.mjs`（生成/写文件）共用它。让"生成"和
 * "比较"分别维护两份提取代码，正是本脚本要防止的那类漂移的另一种形式。
 *
 * ts-node 是 packages/optimus-api 的 devDependency，不是仓库根目录的
 * devDependency——之所以本脚本能在仓库根目录 `require("ts-node/register")`
 * 成功，是因为 pnpm workspace 把它提升到了根 node_modules（已验证）。
 * 这一点若未来 pnpm 提升规则收紧导致本脚本报 `Cannot find module 'ts-node/register'`，
 * 应改为 `createRequire(pathToOptimusApiPackageJson)` 从 optimus-api 包内解析，
 * 而不是继续依赖根 node_modules 的提升结果。
 */
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import path from "node:path";
import { buildSeedFixtureData } from "../packages/optimus-api/scripts/lib/seed-fixture-data.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PKGS = path.join(ROOT, "packages");

const SEED_DEFINITIONS_PATH = path.join(
    PKGS,
    "optimus-api/src/shared/database/seed-definitions.ts",
);
const FIXTURE_PATH = path.join(
    PKGS,
    "optimus-ui/src/constants/__fixtures__/seed-role-menu.generated.json",
);

const require = createRequire(import.meta.url);

// 让后续的 require() 能直接加载 .ts 源文件，复用
// packages/optimus-api/tsconfig.json 的编译选项（与
// export-seed-definitions.mjs 相同的做法）。
require("ts-node/register");

const expected = buildSeedFixtureData(require, SEED_DEFINITIONS_PATH);

let actual;
try {
    actual = JSON.parse(readFileSync(FIXTURE_PATH, "utf8"));
} catch (e) {
    console.error(`读不到 ${path.relative(ROOT, FIXTURE_PATH)}：${e.message}`);
    console.error(`先跑 node packages/optimus-api/scripts/export-seed-definitions.mjs 生成它`);
    process.exit(2);
}

// ── 逐数组比较，产出可操作的差异摘要 ────────────────────────────────

/**
 * 比较两个"带 id 字段的记录数组"，返回新增/删除/修改三类差异。
 * @param {Array<Record<string, unknown>>} expectedRows - 从 seed-definitions.ts 重新计算出的记录
 * @param {Array<Record<string, unknown>>} actualRows - 磁盘上 JSON 文件里的记录
 */
function diffById(expectedRows, actualRows) {
    const expectedById = new Map(expectedRows.map((row) => [row.id, row]));
    const actualById = new Map(actualRows.map((row) => [row.id, row]));

    const added = [];    // 源文件里有、JSON 里没有 —— 需要补写进 JSON
    const removed = [];  // JSON 里有、源文件里没有 —— JSON 里的记录已经过期
    const modified = []; // 两边都有该 id，但字段值不同

    for (const [id, row] of expectedById) {
        if (!actualById.has(id)) {
            added.push(row);
        }
    }
    for (const [id, row] of actualById) {
        if (!expectedById.has(id)) {
            removed.push(row);
        }
    }
    for (const [id, expectedRow] of expectedById) {
        const actualRow = actualById.get(id);
        if (actualRow === undefined) continue;
        const expectedJson = JSON.stringify(expectedRow);
        const actualJson = JSON.stringify(actualRow);
        if (expectedJson !== actualJson) {
            modified.push({ id, expected: expectedRow, actual: actualRow });
        }
    }

    return { added, removed, modified };
}

function reportDiff(label, diff) {
    const { added, removed, modified } = diff;
    if (!added.length && !removed.length && !modified.length) return false;

    console.error(`\n【${label}】不一致：`);
    if (added.length) {
        console.error(`  新增（seed-definitions.ts 里有，JSON 里没有，共 ${added.length} 条）：`);
        for (const row of added) console.error(`    + ${JSON.stringify(row)}`);
    }
    if (removed.length) {
        console.error(`  删除（JSON 里有，seed-definitions.ts 里没有，共 ${removed.length} 条）：`);
        for (const row of removed) console.error(`    - ${JSON.stringify(row)}`);
    }
    if (modified.length) {
        console.error(`  修改（同 id 但字段值不同，共 ${modified.length} 条）：`);
        for (const { id, expected, actual } of modified) {
            console.error(`    * id=${id}`);
            console.error(`        seed-definitions.ts: ${JSON.stringify(expected)}`);
            console.error(`        JSON 文件           : ${JSON.stringify(actual)}`);
        }
    }
    return true;
}

const rolesDiff = diffById(expected.roles, actual.roles ?? []);
const roleMenusDiff = diffById(expected.roleMenus, actual.roleMenus ?? []);

const rolesBad = reportDiff("roles", rolesDiff);
const roleMenusBad = reportDiff("roleMenus", roleMenusDiff);

if (rolesBad || roleMenusBad) {
    console.error(
        `\n${path.relative(ROOT, FIXTURE_PATH)} 与 ` +
            `${path.relative(ROOT, SEED_DEFINITIONS_PATH)} 不一致。`,
    );
    console.error(
        `重新生成：node packages/optimus-api/scripts/export-seed-definitions.mjs，` +
            `然后 review 一遍这段 diff 再提交。`,
    );
    process.exit(1);
}

console.log(
    `✓ 一致：${path.relative(ROOT, FIXTURE_PATH)} 与 ` +
        `${path.relative(ROOT, SEED_DEFINITIONS_PATH)}（roles ${expected.roles.length} 条，` +
        `roleMenus ${expected.roleMenus.length} 条）`,
);
process.exit(0);
