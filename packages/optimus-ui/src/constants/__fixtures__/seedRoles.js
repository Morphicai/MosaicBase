/**
 * 从后端种子 SQL 里解析出「角色 → 权限码」。
 *
 * 为什么解析 SQL 而不是写死一份夹具：这条断言的全部价值在于**对着真实种子数据跑**。
 * 写死就会漂——种子改了、夹具没改，测试照样绿，缺陷照样上线。
 *
 * 为什么不连数据库：单测不该依赖 docker。SQL 文件是种子的事实源，
 * 数据库只是它的一次执行结果。
 *
 * 合法性前提:**这些文件对 op_sys_role_menu 只有 INSERT,没有 DELETE/REPLACE**
 * (已核对 db/*.sql;form_tables.sql 里那条 DELETE 在回滚注释里,不是可执行语句)。
 * 所以按并集解析是对的。哪天有人加了删除语句,这里必须跟着改——
 * 否则算出来的码集合会比实际多,断言就会**假绿**。
 */
const fs = require('fs');
const path = require('path');

const DB_DIR = path.resolve(__dirname, '../../../../optimus-api/db');

/**
 * `(74, 1, 'platform:order:*')` → [roleId, code]
 *
 * 码里的字符集**不要写死**。这里原本是 `[A-Za-z][A-Za-z0-9_]*`，三段码迁移后
 * 码变成 `platform:order:*`，正则一条都匹配不到——解析结果是空的，
 * 而"空集合"不会让断言报错，只会让它变成永远绿的摆设。
 */
const ROW_RE = /\(\s*\d+\s*,\s*(\d+)\s*,\s*'([^']+)'\s*\)/g;

/** 去掉 `--` 行注释,避免把回滚说明里的 SQL 当成真语句 */
function stripComments(sql) {
    return sql
        .split('\n')
        .filter((line) => !line.trimStart().startsWith('--'))
        .join('\n');
}

/**
 * 抠出所有 `INSERT ... op_sys_role_menu ... VALUES ...;` 的值段。
 * 只认这张表——同一个文件里往往还有别的表的 INSERT,行形状还一模一样。
 */
function roleMenuValueBlocks(sql) {
    const blocks = [];
    const re = /INSERT[^;]*?`?op_sys_role_menu`?[^;]*?VALUES([^;]*);/gi;
    let m;
    while ((m = re.exec(sql)) !== null) blocks.push(m[1]);
    return blocks;
}

/**
 * 先从 `op_sys_role` 建出全部角色（**哪怕它一个码都没有**）。
 *
 * 只从 role_menu 反推会漏掉零码角色——「普通用户」在工作台与个人中心改成
 * public 之后正是零码，而"零码角色"恰恰是最该被断言覆盖的一种：
 * 它应当只看得见 public 页面，一个都不能多。
 */
const ROLE_RE = /INSERT[^;]*?`?op_sys_role`?\s*\([^)]*\)\s*VALUES\s*\(\s*(\d+)\s*,\s*'([^']+)'/gi;

function loadSeedRoles() {
    const byRole = new Map();
    const files = fs.readdirSync(DB_DIR).filter((f) => f.endsWith('.sql')).sort();

    for (const file of files) {
        const sql = stripComments(fs.readFileSync(path.join(DB_DIR, file), 'utf8'));
        let r;
        ROLE_RE.lastIndex = 0;
        while ((r = ROLE_RE.exec(sql)) !== null) {
            const id = Number(r[1]);
            if (!byRole.has(id)) byRole.set(id, new Set());
            ROLE_NAMES[id] = r[2];
        }
    }

    for (const file of files) {
        const sql = stripComments(fs.readFileSync(path.join(DB_DIR, file), 'utf8'));
        for (const block of roleMenuValueBlocks(sql)) {
            let row;
            ROW_RE.lastIndex = 0;
            while ((row = ROW_RE.exec(block)) !== null) {
                const roleId = Number(row[1]);
                if (!byRole.has(roleId)) byRole.set(roleId, new Set());
                byRole.get(roleId).add(row[2]);
            }
        }
    }
    return byRole;
}

/** 角色 id → 名称,由 loadSeedRoles 从种子里填 */
const ROLE_NAMES = {};

module.exports = { loadSeedRoles, ROLE_NAMES, DB_DIR };
