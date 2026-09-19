/**
 * 从 seed-definitions.ts 提取 roleSeed/roleMenuSeed 并转换成
 * seed-role-menu.generated.json 的目标结构。
 *
 * 这是 export-seed-definitions.mjs（生成/写文件）与仓库根目录
 * check-seed-fixture-sync.mjs（比较/不写文件）共用的唯一一份提取逻辑——
 * 两者都不允许各自维护一份从 seed-definitions.ts 读数据的代码，否则
 * "生成逻辑"和"比较逻辑"分叉本身就会变成新的漂移源（design.md
 * "跨包消费方案"一节要防止的正是这类漂移）。
 *
 * 本模块本身**不 require ts-node/register**——是否加载 .ts 源码由调用方
 * （export-seed-definitions.mjs 在 optimus-api 包内调用，
 * check-seed-fixture-sync.mjs 在仓库根目录调用）决定，因为两者的
 * import.meta.url 基准目录不同，`require("ts-node/register")` 本身在两处
 * 调用是无副作用的重复注册（Node 的 require 缓存保证只注册一次），
 * 但 seed-definitions.ts 的路径解析必须由各自的调用方完成。
 */

/**
 * @param {(id: string) => any} require - 调用方的 createRequire(import.meta.url) 结果，
 *   用于 require 出 seed-definitions.ts（调用前必须已经 require("ts-node/register")）。
 * @param {string} seedDefinitionsPath - seed-definitions.ts 的绝对路径。
 * @returns {{ roles: Array<{id:number,name:string,remark:string}>,
 *             roleMenus: Array<{id:number,roleId:number,permissionCode:string}> }}
 */
export function buildSeedFixtureData(require, seedDefinitionsPath) {
    const { roleSeed, roleMenuSeed } = require(seedDefinitionsPath);

    if (!roleSeed || !Array.isArray(roleSeed.rows)) {
        throw new Error(`未能从 ${seedDefinitionsPath} 读取到有效的 roleSeed.rows`);
    }
    if (!roleMenuSeed || !Array.isArray(roleMenuSeed.rows)) {
        throw new Error(`未能从 ${seedDefinitionsPath} 读取到有效的 roleMenuSeed.rows`);
    }

    return {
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
}
