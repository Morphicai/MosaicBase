import { defineCatalog } from "@mosaic-base/permission";

/**
 * 平台自身（`platform` 命名空间）的权限目录。
 *
 * ## 为什么单独成包
 *
 * 平台的实现横跨两个包：守卫在 `mosaic-core`，菜单 `requires` 在 `optimus-ui`。
 * 两边要引用同一份码，而 UI 不该反向依赖 API 源码——所以目录只能放在它们
 * 共同的下游。
 *
 * 这是对「声明与实现同库同版本」的**有意例外，仅限本包**。
 * 子服务（`partner-service` 等）的目录必须留在它们自己的包里，
 * 因为它们的实现确实就在同一个库。**不要照抄这个包的位置。**
 *
 * ## 动作的来源
 *
 * `explicit` 是代码里显式 `@Perm(...)` 写的；`derived` 是由类级
 * `@PermResource` + HTTP 方法推导出来的——**没人确认过它的语义**。
 * 推导规则是 `GET → read`，其余 `→ write`，所以一个 `GET /export/all`
 * 会被判成 `read`。
 *
 * 这些 `derived` 标记不参与判定，它们是「动作粒度该收敛哪些」的待办清单。
 *
 * ## 改这个文件
 *
 * 它是**权威**，不是代码的镜像：`pnpm perm:sync --check` 对账，不一致就红；
 * `--write` 生成 diff 供人过目。没有「自动同步」那一档——
 * 新增一个动作必须是有人看过的决定。
 */
export const PLATFORM = defineCatalog("platform", {
    mf: {
        purpose: "MF 能力注册表：读取、切换生效及签发私有 Node 消费凭据",
        actions: { read: "explicit", activate: "explicit", grant: "explicit" },
    },
    auth: {
        purpose: "身份供应商、认证方式配置与发布；后台另要求系统超管",
        actions: { read: "derived", write: "derived" },
    },
    backup: {
        purpose: "数据库备份。下载=整库数据,权限门要紧",
        actions: { read: "derived", write: "derived" },
    },
    "client-user": {
        purpose: "C 端用户管理:列表查看、外部身份绑定与启停",
        actions: { read: "derived", write: "derived" },
    },
    contact: {
        purpose: "联系方式与配置中心",
        actions: { read: "derived", write: "derived" },
    },
    content: {
        purpose: "文章、分类和推广内容；推广内容发布单独授权",
        actions: { read: "derived", write: "derived", publish: "explicit" },
    },
    "content-model": {
        purpose: "站内内容模型的管理：定义候选、启用与公开范围、按模型分配记录权限；只管站内模型，应用内容由应用归属约束",
        actions: { define: "explicit", activate: "explicit", grant: "explicit" },
    },
    dictionary: {
        purpose: "数据集合与字典项。集合是容器、字典是内容,共用一把钥匙",
        actions: { read: "derived", write: "derived" },
    },
    document: {
        purpose: "官网文案与文档",
        actions: { read: "derived", write: "derived" },
    },
    file: {
        purpose: "媒体上传与文件管理；不授予存储配置权限",
        actions: { read: "derived", write: "derived" },
    },
    storage: {
        purpose: "存储连接、写入位置、密钥修订及操作恢复",
        actions: { read: "derived", write: "derived" },
    },
    secrets: {
        purpose: "统一密钥管理:分组/键/按环境值,值 write-only;轮换单独授权;绑定权限只允许为资源配置已有或新建密钥,不授予读值",
        actions: { bind: "explicit", read: "derived", rotate: "explicit", write: "derived" },
    },
    deploy: {
        purpose: "部署控制面:Target/代码源/应用注册/集成闸/健康;部署触发动态码 deploy:{env}:{app} 另按 permission-codes 例外校验",
        actions: { approve: "explicit", read: "derived", write: "derived" },
    },
    form: {
        purpose: "动态表单定义",
        actions: { read: "derived", write: "derived" },
    },
    i18n: {
        purpose: "多语言词条",
        actions: { read: "derived", write: "derived" },
    },
    "operation-log": {
        purpose: "操作日志",
        actions: { read: "derived" },
    },
    messaging: {
        purpose: "消息中心的场景、供应商、凭据、模板、发布、试发和应用授权",
        actions: {
            read: "explicit", connection: "explicit", credential: "explicit", scene: "explicit",
            template: "explicit", publish: "explicit", test: "explicit", grant: "explicit", records: "explicit", hook: "explicit",
        },
    },
    // 只有 write。守的是 `PUT /role/:id/perms`——「给角色配权限」这件事,
    // 已从「改角色」(platform:role:write)里拆出来:两者分开,任一单独持有
    // 都不足以把权力绕回自己身上。
    //
    // 没有 read 是**故意的**:/perm 下三个接口都是 @AllowNoPerm(「我有哪些权限」
    // 必须能被已登录的人问自己,否则前端拿不到码就渲染不出任何东西);
    // 而「看某角色配了什么」是 `GET /role/one/:id/perms`,归 platform:role:read。
    // 所以权限管理员的最小组合是 platform:permission:write + platform:role:read。
    permission: {
        purpose: "给角色配置权限码(只有 write;/perm 下的自省接口是 @AllowNoPerm)",
        actions: { write: "explicit" },
    },
    role: {
        purpose: "角色",
        actions: { read: "derived", write: "derived" },
    },
    service: {
        purpose: "服务目录与探测面板",
        actions: { read: "explicit", write: "explicit" },
    },
    "short-link": {
        purpose: "短链",
        actions: { read: "derived", write: "derived" },
    },
    user: {
        purpose: "后台用户",
        actions: { read: "derived", write: "derived" },
    },
} as const);

/** 平台的全部权限码，扁平清单 */
export const PLATFORM_CODES = PLATFORM.$all;

/** 资源 → 用途与动作来源。授权界面与对账工具用 */
export const PLATFORM_CATALOG = PLATFORM.$catalog;
