#!/usr/bin/env node
/**
 * 导出 seed-definitions.ts 里的 roleSeed/roleMenuSeed 两个常量为 JSON，
 * 供 optimus-ui 侧的 seedRoles.js/backendCodes.js 消费。
 *
 * 设计依据：.kiro/specs/onboarding-seed-abstraction/design.md
 * "跨包消费方案（Requirement 5 的技术方案）"一节。
 *
 * seed-definitions.ts 本身零框架依赖（不 import 任何 @nestjs/*、typeorm 符号，
 * 只是纯 TS 常量模块），因此直接用 ts-node/register 加载源文件即可，
 * 不需要先跑一次完整的 nest build 再 require 编译产物。
 *
 * 只提取 roleSeed/roleMenuSeed 的 rows 数组（不需要 SeedTableDefinition 的
 * table/uniqueBy 元信息）——seedRoles.js/backendCodes.js 不消费其它 7 张表。
 */
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";
import fs from "node:fs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

// ts-node/register 让后续的 require() 能直接加载 .ts 源文件，
// 复用 packages/optimus-api/tsconfig.json 的编译选项。
require("ts-node/register");

const seedDefinitionsPath = path.resolve(
    __dirname,
    "../src/shared/database/seed-definitions.ts",
);
const { roleSeed, roleMenuSeed } = require(seedDefinitionsPath);

if (!roleSeed || !Array.isArray(roleSeed.rows)) {
    throw new Error(`未能从 ${seedDefinitionsPath} 读取到有效的 roleSeed.rows`);
}
if (!roleMenuSeed || !Array.isArray(roleMenuSeed.rows)) {
    throw new Error(`未能从 ${seedDefinitionsPath} 读取到有效的 roleMenuSeed.rows`);
}

const output = {
    roles: roleSeed.rows.map((row) => ({
        id: row.id,
        name: row.name,
        remark: row.remark,
    })),
    roleMenus: roleMenuSeed.rows.map((row) => ({
        id: row.id,
        roleId: row.roleId,
        permissionCode: row.permissionCode,
    })),
};

const outputPath = path.resolve(
    __dirname,
    "../../optimus-ui/src/constants/__fixtures__/seed-role-menu.generated.json",
);

fs.mkdirSync(path.dirname(outputPath), { recursive: true });
fs.writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, "utf8");

console.log(
    `已生成 ${outputPath}（roles: ${output.roles.length} 行，roleMenus: ${output.roleMenus.length} 行）`,
);
