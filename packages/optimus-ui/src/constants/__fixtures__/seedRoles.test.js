/**
 * `loadSeedRoles()`/`ROLE_NAMES` 的回归快照比较。
 *
 * 这不是单元测试（不逐行验证 `seedRoles.js` 的分组逻辑），而是锁定
 * "改造后 `loadSeedRoles()` 从 `seed-role-menu.generated.json` 读出来的结果"
 * 与 "独立于被测函数、直接从同一份 JSON 重新计算出来的预期值" 完全一致
 * （Requirement 5.2）。
 *
 * 记录数基准（roleMenus 长度）会随 seed-definitions.ts 的合法业务变更调整，
 * 不是一个永久不变的常量：
 *   - 当前基准是 58 条；它会随有意的权限目录变更调整。
 * 这个数字存在的意义是防止 `loadSeedRoles()` 误用一份窄范围快照
 * （例如改造前 23 条的旧格式），不是防止 seed-definitions.ts 本身的
 * 数据变更——后者应该同步更新这里的期望值，而不是被这个测试拦住。
 *
 * 预期值直接来自 `seed-role-menu.generated.json`（而不是重新 import
 * `seedRoles.js` 内部用来计算的同一段逻辑），这样如果 `loadSeedRoles()`
 * 的分组/去重代码本身出了错，测试仍然能捕捉到——用同一份 JSON 数据源
 * 独立地在测试里重新计算一遍"角色 id → 权限码 Set"，而不是断言
 * "被测函数的输出等于被测函数自己的输出"。
 *
 * 这份 JSON 的内容与 `seed-definitions.ts` 的一致性由
 * `scripts/check-seed-fixture-sync.mjs`（CI 步骤）保证，不是本测试的职责。
 */
const { loadSeedRoles, ROLE_NAMES } = require('./seedRoles');
const seedRoleMenu = require('./seed-role-menu.generated.json');

/** 独立于 seedRoles.js 的分组逻辑，直接从 JSON 重新计算预期值 */
function expectedRolesFromFixture() {
    const byRole = new Map();
    const names = {};

    for (const role of seedRoleMenu.roles) {
        byRole.set(role.id, new Set());
        names[role.id] = role.name;
    }

    for (const roleMenu of seedRoleMenu.roleMenus) {
        if (!byRole.has(roleMenu.roleId)) byRole.set(roleMenu.roleId, new Set());
        byRole.get(roleMenu.roleId).add(roleMenu.permissionCode);
    }

    return { byRole, names };
}

describe('loadSeedRoles() 回归快照', () => {
    it('roles 快照本身覆盖预期的 58 条 roleMenus 记录（防止误用改造前 23 条的窄范围快照）', () => {
        // 58 = 72（改造完成时基准 71 - 2 演示数据治理 + 3 Gateway Scope Routing）
        //      - 14（partner-service/platform:agent 相关菜单权限随 release 删减整体移除：
        //            platform:agent:read/write ×2 角色、partner-service:partner:read/write ×2、
        //            partner-service:cache:write ×2、partner-service:external-task:read/write ×2）
        expect(seedRoleMenu.roleMenus).toHaveLength(58);
    });

    it('角色 id 集合排序后等于 [1, 2, 3]', () => {
        const roles = loadSeedRoles();
        expect([...roles.keys()].sort()).toEqual([1, 2, 3]);
    });

    it('ROLE_NAMES matches the English bootstrap role names', () => {
        // loadSeedRoles() 有填充 ROLE_NAMES 的副作用，先调用一次确保已填充
        loadSeedRoles();
        expect(ROLE_NAMES).toEqual({
            1: 'Administrator',
            2: 'Content editor',
            3: 'Member',
        });
    });

    it('每个角色的权限码集合与改造前的解析结果完全一致（逐角色比对）', () => {
        const actual = loadSeedRoles();
        const { byRole: expected } = expectedRolesFromFixture();

        expect([...actual.keys()].sort()).toEqual([...expected.keys()].sort());

        for (const roleId of expected.keys()) {
            expect([...actual.get(roleId)].sort()).toEqual([...expected.get(roleId)].sort());
        }
    });

    it('权限码集合总数与快照一致（58 条 roleMenus 按 roleId 分组后不多不少）', () => {
        const actual = loadSeedRoles();
        const totalCodes = [...actual.values()].reduce((sum, s) => sum + s.size, 0);

        // 快照里存在重复 permissionCode 属于同角色的情况会被 Set 去重，
        // 所以这里用"去重后的 (roleId, code) 对数"而不是直接用 71 比较，
        // 避免测试对"是否存在重复行"这件事做出错误假设
        const uniquePairs = new Set(seedRoleMenu.roleMenus.map((r) => `${r.roleId}:${r.permissionCode}`));
        expect(totalCodes).toBe(uniquePairs.size);
    });
});
