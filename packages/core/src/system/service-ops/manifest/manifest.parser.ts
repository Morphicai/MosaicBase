/**
 * 子应用 manifest 的解析、字段分类、指纹与归属校验。
 *
 * **纯函数，不碰库也不发请求。** 拉取与落库在 `manifest-fetch.service.ts`。
 * 分开是因为组 6 那 11 条反向验证几乎全落在这里——版本分支、越界码、
 * 假变更、字段被忽略，都是"给一份输入看输出"的判定。混进 HTTP 与 ORM 之后，
 * 每条断言都要先起半个应用。
 *
 * 协议定稿见 `openspec/changes/subapp-manifest-registration/design.md`「协议 v1」。
 */
import { createHash } from "crypto";
import { belongsTo, validate as validatePermissionCode } from "@mosaic-base/permission";

/**
 * 平台声明支持哪些协议版本。**只承诺保留上一个版本**：加 v2 时这里变
 * `[1, 2]`，而 `parseV1` 原样保留、只增不改。
 *
 * 不这么做的后果有先例：`admin-embed` 的 `version: 1` 从未被任何代码读取，
 * 版本号退化成装饰。所以 6.5 专门有一条「v1 的 manifest 在支持 v2 的平台上
 * 仍能生效」。
 */
export const SUPPORTED_MANIFEST_VERSIONS = [1] as const;

/**
 * 平台裁决字段：**manifest 里写了也一律忽略**。
 *
 * 这是信任模型的地基，不是洁癖。`trustLevel` 自称 first-party 就等于自己发一张
 * 信任凭证；`grants` 自称就等于自己授权；`key` 自称就能冒充别的服务。
 * 拉取模式没有回给子应用的通道，所以被忽略的字段要**在服务详情里向管理员列出**
 * （5.3），否则子应用作者会一直以为自己配生效了。
 */
export const PLATFORM_ADJUDICATED = {
    key: "服务标识由平台登记时指定——自声明等于可以冒充别的服务",
    baseUrl: "部署地址由平台决定，manifest 里全用相对路径",
    enabled: "启停是运维动作",
    trustLevel: "自称可信等于自己发一张信任凭证",
    grants: "自称授权等于自己给自己授权",
    parentKey: "菜单归属由平台编排",
    sortOrder: "菜单顺序由平台编排",
    apiPathPrefixes: "业务路由由 Controller 与 Gateway scope 通配决定，不接受 manifest 手工分流",
} as const;

/** 自声明字段（会进指纹）。`revision` 不在此列——它是参考信息，不参与判等 */
export const SELF_DECLARED_FIELDS = [
    "name",
    "healthPath",
    "metricsPath",
    "toolsPath",
    "entryType",
    "embedPath",
    "menuTitle",
    "menuIcon",
    "permCode",
    "permCodes",
    "pathPattern",
    "permissions",
    "install", // Install_Declaration:{ required: boolean, version?: number }
] as const;

export type ManifestAction = { source: "explicit" | "derived" };
export type ManifestResource = { purpose?: string; actions: Record<string, ManifestAction> };
export type ManifestPermissions = Record<string, ManifestResource>;

export interface ParsedManifest {
    version: number;
    /** 只含自声明字段，已按 SELF_DECLARED_FIELDS 过滤 */
    declared: Record<string, unknown>;
    /** manifest 里出现过、但被平台裁决忽略的字段 + 原因（要给管理员看） */
    ignored: { field: string; reason: string }[];
    /** `revision` 原样带出，只用于展示 */
    revision?: string;
}

export type ParseResult =
    | { ok: true; manifest: ParsedManifest }
    | { ok: false; reason: string; supportedRange?: string };

/**
 * 修订号归一。接受字符串与有限数字，其余（对象/数组/布尔/NaN）丢弃。
 * 只用于展示与排障对照，不参与判等——判等只看内容指纹。
 */
function normalizeRevision(v: unknown): string | undefined {
    if (typeof v === "string") return v.trim() || undefined;
    if (typeof v === "number" && Number.isFinite(v)) return String(v);
    return undefined;
}

/** 版本区间文案。管理员看到「不支持」时必须知道支持到哪 */
function supportedRange(): string {
    const v = [...SUPPORTED_MANIFEST_VERSIONS];
    return v.length === 1 ? `${v[0]}` : `${Math.min(...v)}–${Math.max(...v)}`;
}

/**
 * 解析入口。**按版本分支**，不是"读一个字段然后照最新版解"。
 *
 * 高于/低于支持范围一律不生效，且**调用方要保留上一个生效版本**——
 * 「不生效」不等于「清空」，把已生效的 manifest 抹掉会让一次版本号笔误
 * 变成一次服务下线。
 */
export function parseManifest(raw: unknown): ParseResult {
    if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
        return { ok: false, reason: "manifest 不是一个对象" };
    }
    const obj = raw as Record<string, unknown>;

    // v1 期间对缺失宽容（早期子应用不写这个字段）。**v2 起缺失即不生效**——
    // 那时"没写版本"不再可能是无心之失，而是没跟上协议。
    //
    // `??` 把 `null` 也当成缺失，这是刻意的：指纹的空值归一规则里
    // `null` / `""` / `[]` / `{}` 一律等价于没写。两处不一致的话，同一份
    // manifest 会出现"解析被拒、但指纹算得出来"这种自相矛盾的状态。
    const rawVersion = obj.manifestVersion ?? 1;
    if (typeof rawVersion !== "number" || !Number.isInteger(rawVersion)) {
        return { ok: false, reason: `manifestVersion 必须是整数，收到 ${JSON.stringify(rawVersion)}` };
    }

    const max = Math.max(...SUPPORTED_MANIFEST_VERSIONS);
    const min = Math.min(...SUPPORTED_MANIFEST_VERSIONS);
    if (rawVersion > max) {
        return {
            ok: false,
            reason: `协议版本 ${rawVersion} 不受支持（当前支持 ${supportedRange()}）`,
            supportedRange: supportedRange(),
        };
    }
    if (rawVersion < min) {
        return {
            ok: false,
            reason: `协议版本 ${rawVersion} 过旧（当前支持 ${supportedRange()}）`,
            supportedRange: supportedRange(),
        };
    }

    switch (rawVersion) {
        case 1:
            return parseV1(obj);
        default:
            // 走不到：上面两道区间判断已覆盖。留着是为了加 v2 时忘记加分支会立刻暴露，
            // 而不是静默按 v1 解析一份 v2 的 manifest
            return { ok: false, reason: `没有 v${rawVersion} 的解析分支` };
    }
}

/** v1 解析。**加 v2 时不要改这个函数**，另写 parseV2 */
function parseV1(obj: Record<string, unknown>): ParseResult {
    const declared: Record<string, unknown> = {};
    for (const f of SELF_DECLARED_FIELDS) {
        if (obj[f] !== undefined) declared[f] = obj[f];
    }

    const ignored: { field: string; reason: string }[] = [];
    for (const [field, reason] of Object.entries(PLATFORM_ADJUDICATED)) {
        if (obj[field] !== undefined) ignored.push({ field, reason });
    }

    if (declared.permissions !== undefined) {
        const err = shapeOfPermissions(declared.permissions);
        if (err) return { ok: false, reason: err };
    }

    if (declared.permCode !== undefined && declared.permCode !== null) {
        if (typeof declared.permCode !== "string" || !validatePermissionCode(declared.permCode)) {
            return { ok: false, reason: "permCode 需为具体三段权限码(namespace:resource:action)" };
        }
    }

    if (declared.permCodes !== undefined && declared.permCodes !== null) {
        if (!Array.isArray(declared.permCodes) || declared.permCodes.length === 0) {
            return { ok: false, reason: "permCodes 需为至少包含一个具体权限码的数组" };
        }
        const invalid = declared.permCodes.filter(
            (code) => typeof code !== "string" || !validatePermissionCode(code),
        );
        if (invalid.length) {
            return { ok: false, reason: `permCodes 包含非法权限码: ${invalid.join(", ")}` };
        }
    }

    if (declared.install !== undefined) {
        const err = shapeOfInstall(declared.install);
        if (err) return { ok: false, reason: err };
    }

    return {
        ok: true,
        manifest: {
            version: 1,
            declared,
            ignored,
            // 数字也接受并转成字符串。修订号的自然写法有好几种(递增整数、
            // semver、git SHA),只认字符串会把 `"revision": 1` 静默丢掉——
            // 作者在管理端看不到修订号,也不会知道是因为类型。
            // 存储列是 varchar(64),所以统一成字符串
            revision: normalizeRevision(obj.revision),
        },
    };
}

/**
 * `permissions` 的形状校验。形状错就整份不生效——一份读不懂的权限声明比没有更危险，
 * 半解析出来的动作集合会被当成"这个资源只有这些动作"。
 */
function shapeOfPermissions(p: unknown): string | null {
    if (p === null || typeof p !== "object" || Array.isArray(p)) {
        return "permissions 必须是对象";
    }
    for (const [res, body] of Object.entries(p as Record<string, unknown>)) {
        if (!/^[a-z0-9-]+$/.test(res)) {
            return `资源名 ${JSON.stringify(res)} 不合法（只允许小写字母、数字、连字符）`;
        }
        if (body === null || typeof body !== "object" || Array.isArray(body)) {
            return `资源 ${res} 的定义必须是对象`;
        }
        const actions = (body as Record<string, unknown>).actions;
        if (actions === null || typeof actions !== "object" || Array.isArray(actions)) {
            return `资源 ${res} 缺少 actions 对象`;
        }
        const names = Object.keys(actions as Record<string, unknown>);
        if (!names.length) return `资源 ${res} 的 actions 为空`;
        for (const a of names) {
            if (!/^[a-z0-9-]+$/.test(a)) {
                return `动作名 ${JSON.stringify(a)} 不合法（资源 ${res}）`;
            }
            const src = (actions as Record<string, { source?: unknown }>)[a]?.source;
            if (src !== "explicit" && src !== "derived") {
                return `动作 ${res}:${a} 的 source 必须是 explicit 或 derived`;
            }
        }
    }
    return null;
}

/**
 * `install` 字段的形状校验。形状不对整份 reject（决策 2，复用现有
 * `parseV1()` 的 reject 分支，不引入新的裁决态）。
 */
function shapeOfInstall(v: unknown): string | null {
    if (v === null || typeof v !== "object" || Array.isArray(v)) {
        return "install 必须是对象";
    }
    const obj = v as Record<string, unknown>;
    if (typeof obj.required !== "boolean") {
        return `install.required 必须是布尔值，收到 ${JSON.stringify(obj.required)}`;
    }
    // version 可选；提供时必须是数字，但不参与判等（同 revision 处理原则）
    if (obj.version !== undefined && typeof obj.version !== "number") {
        return `install.version 必须是数字，收到 ${JSON.stringify(obj.version)}`;
    }
    return null;
}

/**
 * 权限码归属校验：子应用只能声明**自己命名空间下**的码。
 *
 * 这是「子应用不能声明宽松码蹭可见性」的唯一防线。越界时**整份不生效**
 * （6.4：10 个码里塞 1 个越界，另外 9 个也不能生效）——放过其余 9 个等于
 * 让一次越界尝试仍然部分成功，而且作者不会发现自己写错了。
 *
 * @param serviceKey 平台登记的服务标识，即该子应用的命名空间
 */
export function validateOwnership(
    serviceKey: string,
    permissions: ManifestPermissions | undefined,
    entryPerms?: { permCode?: unknown; permCodes?: unknown },
): { ok: true } | { ok: false; reason: string; offending: string[] } {
    const offending: string[] = [];
    if (permissions) {
        for (const [res, body] of Object.entries(permissions)) {
            for (const action of Object.keys(body.actions || {})) {
                const code = `${serviceKey}:${res}:${action}`;
                if (!belongsTo(code, serviceKey)) offending.push(code);
            }
        }
    }
    if (typeof entryPerms?.permCode === "string" && entryPerms.permCode && !belongsTo(entryPerms.permCode, serviceKey)) {
        offending.push(entryPerms.permCode);
    }
    if (Array.isArray(entryPerms?.permCodes)) {
        for (const code of entryPerms.permCodes) {
            if (typeof code === "string" && code && !belongsTo(code, serviceKey)) offending.push(code);
        }
    }
    // 这里 code 是用 serviceKey 拼出来的，理论上必然属于它。真正会越界的是
    // **资源名里带冒号**（`other-service:thing`）——形状校验已拦下(只允许
    // [a-z0-9-])，这层是第二道:形状规则哪天放宽了,归属仍然守得住
    if (offending.length) {
        return {
            ok: false,
            reason: `声明了不属于本服务命名空间的权限码：${offending.join("、")}`,
            offending,
        };
    }
    return { ok: true };
}

/**
 * 归一化 —— 指纹的全部难点在这里。少一条规则就会有假变更，
 * 而假变更会让"待决变更"列表天天有东西、于是没人再看它。
 *
 * 1. 只取自声明字段（`parseV1` 已做）
 * 2. 对象键按字典序排序，递归
 * 3. 数组保序（声明数组的顺序是内容的一部分）
 * 4. 空值归一：`null` / `""` / `[]` / `{}` 一律丢弃
 * 5. 字符串只做 trim
 * 6. 紧凑 JSON → SHA-256 → hex
 */
function normalize(value: unknown): unknown {
    if (typeof value === "string") {
        const t = value.trim();
        return t === "" ? undefined : t;
    }
    if (value === null || value === undefined) return undefined;
    if (Array.isArray(value)) {
        // 保序。只丢掉归一化后为空的元素
        const arr = value.map(normalize).filter((v) => v !== undefined);
        return arr.length ? arr : undefined;
    }
    if (typeof value === "object") {
        const out: Record<string, unknown> = {};
        for (const k of Object.keys(value as Record<string, unknown>).sort()) {
            const v = normalize((value as Record<string, unknown>)[k]);
            if (v !== undefined) out[k] = v;
        }
        return Object.keys(out).length ? out : undefined;
    }
    return value;
}

/**
 * 指纹。**只对自声明字段算**——含平台裁决字段的话，平台自己改一次
 * `sortOrder` 就会产生一条假的"子应用变更"。
 *
 * `revision` 也不参与：子应用改了内容却忘了改 revision 时，平台仍要认出变更
 * （6.7）；反之只动 revision 不动内容不该产生修订（6.8 的另一半）。
 */
export function fingerprint(declared: Record<string, unknown>): string {
    const picked: Record<string, unknown> = {};
    for (const f of SELF_DECLARED_FIELDS) {
        if (declared[f] !== undefined) picked[f] = declared[f];
    }
    const norm = normalize(picked) ?? {};
    return createHash("sha256").update(JSON.stringify(norm)).digest("hex");
}

/**
 * Desired_Install_State 的窄指纹：只对 `declared.install` 子对象计算，
 * 不是 `fingerprint(整个declared)`。与 `fingerprint()` 是两个不同粒度的
 * 判等：`manifestFingerprint` 判"manifest 整体变了吗"，`installFingerprint`
 * 判"安装声明变了吗"——`install` 字段本身也在 `SELF_DECLARED_FIELDS` 里，
 * 所以 `install` 变化必然导致 `manifestFingerprint` 也变，但反过来不成立
 * （改 `menuTitle` 不该触发重新安装）。
 *
 * 未声明 `install` 或 `required !== true` 时返回 `null`（无 Desired 状态，
 * Requirement 1.3）。`version` 不参与指纹（Requirement 1.2），只取
 * `required` 本身。
 */
export function installFingerprint(declared: Record<string, unknown>): string | null {
    const install = declared.install as { required?: boolean; version?: number } | undefined;
    if (!install || install.required !== true) return null;
    return createHash("sha256").update(JSON.stringify({ required: true })).digest("hex");
}
