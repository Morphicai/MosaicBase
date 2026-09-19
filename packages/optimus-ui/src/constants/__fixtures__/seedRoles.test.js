/**
 * `loadSeedRoles()`/`ROLE_NAMES` 的回归快照比较。
 *
 * 这不是单元测试（不逐行验证 `seedRoles.js` 的分组逻辑），而是锁定
 * "改造前对旧 `optimus-minimal.sql`（含 5 个历史迁移文件追加记录后的
 * 最终状态，71 条 roleMenus）正则解析出来的结果" 与
 * "改造后 `loadSeedRoles()` 从 `seed-role-menu.generated.json` 读出来的结果"
 * 完全一致（Requirement 5.2）。改造前后曾经用子代理跑过一次这个对比
 * （diff 0 差异），这个文件把那次一次性验证变成可重复运行的测试。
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
    it('roles 快照本身覆盖预期的 71 条 roleMenus 记录（防止误用改造前 23 条的窄范围快照）', () => {
        expect(seedRoleMenu.roleMenus).toHaveLength(71);
    });

    it('角色 id 集合排序后等于 [1, 2, 3]', () => {
        const roles = loadSeedRoles();
        expect([...roles.keys()].sort()).toEqual([1, 2, 3]);
    });

    it('ROLE_NAMES 内容符合种子数据（管理员/运营/普通用户）', () => {
        // loadSeedRoles() 有填充 ROLE_NAMES 的副作用，先调用一次确保已填充
        loadSeedRoles();
        expect(ROLE_NAMES).toEqual({
            1: '管理员',
            2: '运营',
            3: '普通用户',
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

    it('权限码集合总数与快照一致（71 条 roleMenus 按 roleId 分组后不多不少）', () => {
        const actual = loadSeedRoles();
        const totalCodes = [...actual.values()].reduce((sum, s) => sum + s.size, 0);

        // 快照里存在重复 permissionCode 属于同角色的情况会被 Set 去重，
        // 所以这里用"去重后的 (roleId, code) 对数"而不是直接用 71 比较，
        // 避免测试对"是否存在重复行"这件事做出错误假设
        const uniquePairs = new Set(seedRoleMenu.roleMenus.map((r) => `${r.roleId}:${r.permissionCode}`));
        expect(totalCodes).toBe(uniquePairs.size);
    });
});
