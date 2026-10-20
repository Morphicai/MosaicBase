/**
 * 认证/权限装饰器的识别规则 —— perm-snapshot 与 perm-sync 共用一份。
 *
 * ## 为什么要有这个文件
 *
 * 两个扫描器原先各自手写装饰器名的正则，同一份名单散在 4 处。后果是同一个
 * bug 犯了两次：
 *
 *   1. 漏了 `@RequireSuperAdmin` —— `partner-admin.controller` 的两个清库端点
 *      被类级 `@PermResource` 推导成 `partner-service:partner:write`，
 *      基线于是**声称管理员和运营能进**，而且删掉 `@RequireSuperAdmin()`
 *      不会变红
 *   2. 漏了 `@AnonymousAuth` 与 `@ServiceAuth` —— 15 处声明看不见，
 *      17 个端点掉进 `unmarked`。这次没造成 access 失真（`unmarked` 与 `anon`
 *      都产出 code=null），但 `unmarked` 这个告警类别 100% 变成噪声，
 *      真有人忘了声明会藏在里面
 *
 * 所以这里不再手写名单，而是**从定义处解析**：`auth-mode.decorator.ts` 里
 * 每个模式装饰器都是 `export const X = () => UseAuthMode(AuthMode.Y)` 的固定
 * 形状，照这个形状抓。以后再加第五种模式，会被自动认出来。
 *
 * ## 加了新模式但这里没有对应 kind 时会怎样
 *
 * **抛错，不静默**。这是本文件最重要的性质：新模式如果没在 MODE_KIND 里
 * 给出归类，两个扫描器直接失败并指名道姓，而不是让端点悄悄落进 unmarked。
 * 「静默错分」正是上面两个 bug 的共同形态。
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * 不走 UseAuthMode 的那几个，只能写死——它们各自是独立的 SetMetadata，
 * 没有共同形状可抓。好在数量固定且极少变。
 *
 *   anon       放行，不查码（`@AllowNoPerm` 是"要登录但不查码"，
 *              `@AllowAnonymous`/`@Public` 是"连登录都不要"。
 *              对基线是同一类：都不消费权限码）
 *   superadmin 守卫在码校验**之前**就判 type=0，持什么码都进不来
 *   session    `@AdminSessionAccess(action)`：管理会话自助动作
 *              （status/logout/recover）。它是 applyDecorators 组合
 *              （SetMetadata + AllowNoPerm），AllowNoPerm 不出现在源码行上，
 *              行扫描器看不见——不写死就会掉进 unmarked。语义上比
 *              AllowNoPerm 更严（还要求会话具备对应 action），
 *              所以不能并进 anon 单列一类
 */
const FIXED = {
    AllowNoPerm: "anon",
    AllowAnonymous: "anon",
    AnonymousAuth: "anon",
    Public: "anon",
    RequireSuperAdmin: "superadmin",
    AdminSessionAccess: "session",
};

/** AuthMode 的每个取值归到哪一类。加新模式必须同步加这里，否则抛错 */
const MODE_KIND = {
    // 管理员模式要消费权限码，所以它归 "admin"——注意这**不是**"不改变分类"。
    // 它是一个显式声明：`@AdminAuth` 挂在方法上要能把类级的 @AnonymousAuth
    // 顶回来（守卫的 getAllAndOverride 就是方法优先）。所以调用方拿到 "admin"
    // 时要把 kind 归零、继续解析 @Perm/@PermResource，而不是当成没看见
    ADMIN: "admin",
    CLIENT_USER: "client",
    ANONYMOUS: "anon",
    // 服务身份**不等于**匿名：认不出服务就 401（实测 `GET /service/user-profile/basic/1`
    // 不带 token 是 401）。能做什么另由 @RequireGrant + ServiceGrantGuard 决定，
    // 与角色权限码是两套，所以不进 admin 集合，但要单列一类而不是混进 anon
    SERVICE: "service",
};

/**
 * 从 auth-mode.decorator.ts 抓出「装饰器名 → AuthMode 取值」。
 * @param {string} apiSrc optimus-api 的 src 目录
 */
function readAuthModeDecorators(apiSrc) {
    const file = join(apiSrc, "shared/decorators/auth-mode.decorator.ts");
    const src = readFileSync(file, "utf8");
    const found = {};
    for (const m of src.matchAll(/export const (\w+)\s*=\s*\(\)\s*=>\s*UseAuthMode\(AuthMode\.(\w+)\)/g)) {
        const [, name, mode] = m;
        if (!(mode in MODE_KIND)) {
            throw new Error(
                `扫描器不认识 AuthMode.${mode}（来自 @${name}）。\n` +
                    `请在 scripts/lib/auth-decorators.mjs 的 MODE_KIND 里给它归类。\n` +
                    `不归类的后果：挂了 @${name} 的端点会落进 unmarked，` +
                    `或被类级 @PermResource 推导成一个它实际不需要的码——两种都会让基线说谎。`,
            );
        }
        found[name] = MODE_KIND[mode];
    }
    if (!Object.keys(found).length) {
        throw new Error("没从 auth-mode.decorator.ts 里解析出任何模式装饰器——文件结构变了？");
    }
    return found;
}

/**
 * 建一个分类器。
 *
 * @param {string} apiSrc optimus-api 的 src 目录（模式装饰器的定义处）
 * @returns {{ kindOf: (trimmedLine: string) => string|undefined, names: string[] }}
 *   `kindOf` 返回 `"admin"` = 显式声明要消费权限码（调用方应把继承来的 kind 归零）；
 *   其他字符串 = 归到那一类，不消费码；`undefined` = 这行不是认证装饰器。
 *
 *   **三态是必要的**：`undefined`（没声明，继承类级）与 `"admin"`（声明了要查码，
 *   压过类级）不能混成一个值，否则方法级顶不回类级——而守卫是方法优先。
 */
export function makeAuthDecoratorClassifier(apiSrc) {
    const table = { ...FIXED, ...readAuthModeDecorators(apiSrc) };
    // 长名在前，避免 `@Perm` 之类的前缀把 `@PermResource` 吃掉；
    // 这里虽然都不重叠，但排序省得以后加名字时踩到
    const names = Object.keys(table).sort((a, b) => b.length - a.length);
    // **必须锚定行首**（调用方传进来的是 trim 过的行）。不锚定就会把文档注释里
    // 提到的装饰器当成真声明：database-backup.controller 的类注释写着
    // "这里曾经全员 @AllowNoPerm"（在讲历史），未锚定时它把 kind 置成 anon，
    // 紧随其后的 POST /backups/trigger 整条从 admin 集合里消失。
    // 而**两侧用的是同一个扫描器，所以"迁移前后一致"永远查不出这个洞**。
    const re = new RegExp(`^@(${names.join("|")})\\b`);
    return {
        names,
        kindOf(trimmed) {
            const m = re.exec(trimmed);
            if (!m) return undefined;
            return table[m[1]];
        },
    };
}
