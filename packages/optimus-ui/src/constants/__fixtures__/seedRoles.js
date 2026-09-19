/**
 * 从种子数据快照里解析出「角色 → 权限码」。
 *
 * 数据来源：`seed-role-menu.generated.json`——由
 * `packages/optimus-api/scripts/export-seed-definitions.mjs` 从
 * `seed-definitions.ts` 的 `roleSeed`/`roleMenuSeed` 生成，不再正则解析
 * `packages/optimus-api/db/*.sql`（种子数据已改为 TypeORM 编程式实现，
 * 见 `.kiro/specs/onboarding-seed-abstraction/design.md`"跨包消费方案"）。
 *
 * 为什么不连数据库：单测不该依赖 docker。这份 JSON 是种子的事实源快照，
 * 数据库只是它的一次执行结果。
 *
 * CI 有独立的 `scripts/check-seed-fixture-sync.mjs` 校验这份 JSON 与
 * `seed-definitions.ts` 保持一致——本文件只管消费，不管同步。
 */
const seedRoleMenu = require('./seed-role-menu.generated.json');

/**
 * 先从 `roleSeed` 建出全部角色（**哪怕它一个码都没有**）。
 *
 * 只从 roleMenuSeed 反推会漏掉零码角色——「普通用户」在工作台与个人中心改成
 * public 之后正是零码，而"零码角色"恰恰是最该被断言覆盖的一种：
 * 它应当只看得见 public 页面，一个都不能多。
 */
function loadSeedRoles() {
    const byRole = new Map();

    for (const role of seedRoleMenu.roles) {
        byRole.set(role.id, new Set());
        ROLE_NAMES[role.id] = role.name;
    }

    for (const roleMenu of seedRoleMenu.roleMenus) {
        if (!byRole.has(roleMenu.roleId)) byRole.set(roleMenu.roleId, new Set());
        byRole.get(roleMenu.roleId).add(roleMenu.permissionCode);
    }

    return byRole;
}

/** 角色 id → 名称,由 loadSeedRoles 从种子里填 */
const ROLE_NAMES = {};

module.exports = { loadSeedRoles, ROLE_NAMES };
