/**
 * 后端真实使用的权限码 —— **从源码扫出来，不写死清单**。
 *
 * 为什么不写死：写死过一次，代价是一个真实缺陷。当时把
 * `PartnerDataManagement` 判成"孤儿码"删出种子，依据是它不在 optimus-api 的
 * `@Perm` 里——但它其实守着 partner-service 的
 * `POST /biz/partner/admin/cache/refresh`。删掉的后果是除超管外没人能刷新积分缓存。
 *
 * 教训很具体：**这个系统是多服务的，"后端"不等于 optimus-api**。
 * 任何"这个码还有人用吗"的判断都必须扫 `packages/*​/src`。
 *
 * ---
 *
 * **本文件与 `seedRoles.js` 的边界**（`onboarding-seed-abstraction` spec）：
 *
 * 同目录下的 `seedRoles.js` 已经改为消费
 * `packages/optimus-api/scripts/export-seed-definitions.mjs` 生成的
 * `seed-role-menu.generated.json`，不再正则解析 `db/*.sql`——这是该 spec
 * Requirement 1"种子数据改为引擎无关的 TypeORM 编程式实现"落地后，
 * Requirement 5 要求同步改造的一部分。
 *
 * 本文件的两个函数**都不需要跟着改，保持现状不变**：
 * - `loadRegistryCodes()` 解析的是 `op_sys_service_registry` 表，这张表
 *   的全部 `INSERT`/`ALTER` 语句分散在 `db/service_ops_tables.sql`、
 *   `db/service_registry_*.sql` 等文件里——这些文件不属于 Requirement 1
 *   的改造范围（Requirement 1 只覆盖 `optimus-minimal.sql` 里
 *   `op_sys_role`/`op_sys_role_menu`/`op_sys_document` 等 9 张系统种子
 *   数据表，不覆盖服务注册表；服务注册表相关的改造属于
 *   `subapp-lifecycle-protocol` spec 的范围，见
 *   `onboarding-seed-abstraction` requirements.md 的"已知不在本 spec
 *   范围内"一节）。
 * - `loadBackendCodes()` 读取的是 `perm-baseline.json` 快照（由
 *   `scripts/perm-snapshot.mjs --write` 生成），与种子数据格式变化完全
 *   无关。
 */
const fs = require('fs');
const path = require('path');

const PKGS = path.resolve(__dirname, '../../../..');

/** 递归找 *.controller.ts */
function controllers(dir, out = []) {
    let entries;
    try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
        return out;
    }
    for (const e of entries) {
        if (e.name === 'node_modules' || e.name === 'dist' || e.name.startsWith('.')) continue;
        const p = path.join(dir, e.name);
        if (e.isDirectory()) controllers(p, out);
        else if (e.name.endsWith('.controller.ts')) out.push(p);
    }
    return out;
}

/**
 * 所有管理端与已纳入快照的子服务端点真实使用的权限码。
 *
 * 不再从 `@PermResource` 只按资源名展开 read/write：现在资源可能只有 read、只有
 * write，或动作集合来自子应用 manifest。`perm-snapshot` 已经按守卫的完整顺序
 * 计算出每个端点的实际 code，测试直接读取它的 endpoints 结果；快照本身由
 * `perm-snapshot --check` 负责防止与源码漂移。
 */
function loadBackendCodes() {
    const snapshot = JSON.parse(
        fs.readFileSync(path.join(PKGS, '../scripts/__snapshots__/perm-baseline.json'), 'utf8'),
    );
    return new Set(snapshot.endpoints.map((entry) => entry.code));
}

/**
 * 把 `VALUES (...),(...);` 切成一行行、一列列。
 *
 * **必须是引号感知的**：值里就有括号和逗号（`'演示活动(外部团队)'`），
 * 拿 `[^()]*` 或直接 `split(',')` 都会在这类行上悄悄切错。
 */
function splitRows(valuesBlock) {
    const rows = [];
    let cur = null, field = '', inStr = false;

    for (let i = 0; i < valuesBlock.length; i++) {
        const ch = valuesBlock[i];
        if (inStr) {
            if (ch === "'" && valuesBlock[i + 1] === "'") { field += "''"; i++; continue; }
            if (ch === "'") { inStr = false; field += ch; continue; }
            field += ch;
            continue;
        }
        if (ch === "'") { inStr = true; field += ch; continue; }
        if (ch === '(' && cur === null) { cur = []; field = ''; continue; }
        if (cur === null) continue;
        if (ch === ',') { cur.push(field.trim()); field = ''; continue; }
        if (ch === ')') { cur.push(field.trim()); rows.push(cur); cur = null; field = ''; continue; }
        field += ch;
    }
    return rows;
}

/**
 * 服务目录里登记的 permCode（子应用入口用，如 `DemoActivity`）。
 *
 * 按**列位置**取值，不用宽松的正则去捞句子里的 PascalCase 串——
 * 那样会把无关字符串也算成合法码，测试就永远绿了，等于没有。
 */
function loadRegistryCodes() {
    const codes = new Set();
    const dbDir = path.resolve(PKGS, 'optimus-api/db');

    for (const f of fs.readdirSync(dbDir).filter((n) => n.endsWith('.sql'))) {
        const sql = fs.readFileSync(path.join(dbDir, f), 'utf8');
        // 找 op_sys_service_registry 的 INSERT，定位 perm_code 是第几列
        const re = /INSERT[^;]*?op_sys_service_registry`?\s*\(([^)]*)\)\s*VALUES([^;]*);/gis;
        let stmt;
        while ((stmt = re.exec(sql)) !== null) {
            const cols = stmt[1].split(',').map((c) => c.trim().replace(/`/g, ''));
            const idx = cols.indexOf('perm_code');
            if (idx < 0) continue;

            for (const vals of splitRows(stmt[2])) {
                const raw = vals[idx];
                if (raw && raw !== 'NULL') codes.add(raw.replace(/^'|'$/g, ''));
            }
        }
    }
    return codes;
}

module.exports = { loadBackendCodes, loadRegistryCodes };
