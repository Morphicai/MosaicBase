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
 * 所有包里真实存在的权限码。两个来源：
 *
 * - `@Perm("ns:res:action")` —— 方法级显式声明，直接就是一个码
 * - `@PermResource("ns:res")` —— 类级声明资源，**动作由守卫按 HTTP 方法推导**，
 *   所以它等价于声明了 `ns:res:read` 和 `ns:res:write` 两个码
 *
 * 漏掉第二种会让 166 个端点里的 145 个凭空消失（绝大多数走类级声明），
 * 断言随之失效。
 */
function loadBackendCodes() {
    const codes = new Set();
    for (const pkg of fs.readdirSync(PKGS)) {
        const src = path.join(PKGS, pkg, 'src');
        for (const f of controllers(src)) {
            const text = fs.readFileSync(f, 'utf8');
            for (const m of text.matchAll(/@Perm\(\s*"([^"]+)"\s*\)/g)) codes.add(m[1]);
            for (const m of text.matchAll(/@PermResource\(\s*"([^"]+)"\s*\)/g)) {
                codes.add(`${m[1]}:read`);
                codes.add(`${m[1]}:write`);
            }
        }
    }
    return codes;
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
