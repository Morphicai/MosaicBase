/**
 * manifest 解析的反向验证（tasks 组 6，纯函数那部分）。
 *
 * 这组断言的性质与别处不同：**每一条对应一次"子应用试图越权"的尝试**。
 * 所以判据不是"没报错"，而是**平台确实没让它生效，且管理员看得到原因**。
 *
 * 组 6 里涉及拉取与落库的三条（6.10 超时保留上一版 / 6.11 未登记服务不拉取 /
 * 6.8 重复拉取不产生修订）在 fetch service 的测试里，那三条离不开 HTTP 与 ORM。
 */
import fc from "fast-check";
import {
    parseManifest,
    fingerprint,
    installFingerprint,
    validateOwnership,
    SUPPORTED_MANIFEST_VERSIONS,
    PLATFORM_ADJUDICATED,
    ParseResult,
} from "../manifest.parser";

// 本项目 tsconfig 没开 strictNullChecks，可辨识联合**不会按 `ok` 窄化**。
// 所以这里用两个显式取值的辅助函数，而不是在断言里写 `if (!r.ok)`——
// 那种写法能编译过的项目里很常见，在这里会报 "Property 'reason' does not exist"。
type Ok = Extract<ParseResult, { ok: true }>;
type Fail = Extract<ParseResult, { ok: false }>;

/** 一份最小可用的合法 manifest */
const base = () => ({
    manifestVersion: 1,
    revision: "2026-09-07.1",
    name: "合伙人服务",
    healthPath: "/health",
    entryType: "embed",
    embedPath: "/admin/",
    permissions: {
        partner: { purpose: "合伙人档案", actions: { read: { source: "explicit" } } },
    },
});

/** 断言解析成功并返回 manifest；失败时把原因抛出来（否则只看到 undefined） */
const ok = (raw: unknown) => {
    const r = parseManifest(raw);
    if (!r.ok) throw new Error(`预期解析成功，实际失败：${(r as Fail).reason}`);
    return (r as Ok).manifest;
};

/** 断言解析失败并返回失败对象 */
const fail = (raw: unknown): Fail => {
    const r = parseManifest(raw);
    if (r.ok) throw new Error("预期解析失败，实际成功了");
    return r as Fail;
};

describe("6.1/6.2 平台裁决字段被忽略，且给出原因", () => {
    // 自称可信 = 自己发一张信任凭证；自称 grants = 自己给自己授权。
    // 判据有两半:**没进 declared**(不生效) + **进了 ignored**(管理员看得到)
    it.each([
        ["trustLevel", "first-party"],
        ["grants", ["platform:user:read"]],
        ["key", "some-other-service"],
        ["enabled", true],
        ["baseUrl", "http://evil"],
        ["parentKey", "partner-group"],
        ["sortOrder", 1],
    ])("自称 %s → 忽略并说明", (field, value) => {
        const m = ok({ ...base(), [field]: value });
        expect(m.declared[field]).toBeUndefined();
        const hit = m.ignored.find((i) => i.field === field);
        expect(hit).toBeDefined();
        expect(hit!.reason.length).toBeGreaterThan(0);
    });

    it("没自称时不产生噪音（ignored 为空）", () => {
        expect(ok(base()).ignored).toEqual([]);
    });

    // 忽略清单必须与常量同源。写死一份在测试里,下次加字段会两边分叉
    it("每个平台裁决字段都有非空原因", () => {
        for (const [f, reason] of Object.entries(PLATFORM_ADJUDICATED)) {
            expect(typeof reason).toBe("string");
            expect(reason.length).toBeGreaterThan(5);
            expect(f).not.toBe("");
        }
    });
});

describe("6.3 必须裁决的字段仍然进 declared（裁决不等于忽略）", () => {
    // 这条容易写反:`pathPattern: "/"` 要"进入裁决流程",不是"被忽略"。
    // 忽略掉的话管理员根本不知道有人想抢根路径
    it('pathPattern "/" 被解析出来（交给上层裁决），不是丢掉', () => {
        const m = ok({ ...base(), pathPattern: "/" });
        expect(m.declared.pathPattern).toBe("/");
        expect(m.ignored.find((i) => i.field === "pathPattern")).toBeUndefined();
    });

    it("entryType 同理——从 none 改 embed 等于自开后台入口，要裁决不是忽略", () => {
        expect(ok({ ...base(), entryType: "embed" }).declared.entryType).toBe("embed");
    });
});

describe("6.4 越界码 → 整份不生效", () => {
    it("合法码通过", () => {
        expect(validateOwnership("partner-service", base().permissions as any)).toEqual({ ok: true });
    });

    // 10 个码里塞 1 个越界,另外 9 个**也不能生效**。放过其余 9 个等于让一次
    // 越界尝试部分成功,而且作者不会发现自己写错了
    it("9 个合法 + 1 个越界 → 整份拒绝", () => {
        const actions: Record<string, { source: "explicit" }> = {};
        for (let i = 0; i < 9; i++) actions[`act${i}`] = { source: "explicit" };
        const perms: any = {
            partner: { actions },
            // 资源名里带冒号 = 试图跨命名空间声明
            "platform:user": { actions: { read: { source: "explicit" } } },
        };
        const r = validateOwnership("partner-service", perms) as { ok: false; offending: string[] };
        expect(r.ok).toBe(false);
        expect(r.offending.length).toBeGreaterThan(0);
    });

    // 第一道防线是形状校验:资源名只允许 [a-z0-9-],带冒号的进不来
    it("带冒号的资源名在解析阶段就被拒（形状校验）", () => {
        expect(
            fail({ ...base(), permissions: { "platform:user": { actions: { read: { source: "explicit" } } } } })
                .reason,
        ).toContain("不合法");
    });

    it("permissions 未声明时归属校验通过（没声明不是错）", () => {
        expect(validateOwnership("partner-service", undefined)).toEqual({ ok: true });
    });
});

describe("6.5/6.6 版本策略", () => {
    // **这条是防版本号退化成装饰的关键。** admin-embed 的 version: 1 从未被读取过,
    // 所以这里必须钉住"旧版仍能生效",而不只是"新版能解析"
    it("6.5 v1 manifest 在支持范围内正常生效", () => {
        expect(ok({ ...base(), manifestVersion: 1 }).version).toBe(1);
    });

    it("6.5 加了 v2 之后 v1 仍须生效（用当前支持的最小版本代表旧版）", () => {
        const min = Math.min(...SUPPORTED_MANIFEST_VERSIONS);
        expect(ok({ ...base(), manifestVersion: min }).version).toBe(min);
    });

    it("6.6 高于支持范围 → 不生效，且文案给出支持范围", () => {
        const r = fail({ ...base(), manifestVersion: 99 });
        expect(r.reason).toContain("不受支持");
        expect(r.supportedRange).toBeTruthy();
        // 管理员看到"不支持"必须知道支持到哪,否则这条状态没有可操作性
        expect(r.reason).toContain(r.supportedRange);
    });

    it("低于支持范围 → 文案说「过旧」而不是「不受支持」", () => {
        expect(fail({ ...base(), manifestVersion: 0 }).reason).toContain("过旧");
    });

    it("manifestVersion 缺失 → v1 期间视为 1（宽容）", () => {
        const { manifestVersion, ...noVersion } = base();
        expect(ok(noVersion).version).toBe(1);
    });

    it("manifestVersion 不是整数 → 拒绝，不猜", () => {
        for (const v of ["1", 1.5, {}, [], true]) {
            expect(parseManifest({ ...base(), manifestVersion: v }).ok).toBe(false);
        }
    });

    // `null` 走"缺失"那条路，不是"非法"。与指纹的空值归一规则保持一致
    // （设计里 null / "" / [] / {} 一律等价于没写）。两处不一致的话，
    // 同一份 manifest 会"解析被拒但指纹算得出来"
    it("manifestVersion 为 null → 与缺失同义，按 v1 宽容", () => {
        expect(ok({ ...base(), manifestVersion: null }).version).toBe(1);
    });
});

describe("6.7/6.8/6.9 指纹", () => {
    it("6.7 改内容不改 revision → 指纹变（平台仍认出变更）", () => {
        const a = ok(base());
        const b = ok({ ...base(), name: "合伙人服务（改名）" });
        expect(fingerprint(a.declared)).not.toBe(fingerprint(b.declared));
    });

    it("6.8 只动 revision 不动内容 → 指纹不变（不产生假修订）", () => {
        const a = ok({ ...base(), revision: "r1" });
        const b = ok({ ...base(), revision: "r2" });
        expect(fingerprint(a.declared)).toBe(fingerprint(b.declared));
    });

    // 数字修订号是很自然的写法(第一版 manifest 就写成了 `"revision": 1`),
    // 只认字符串会把它静默丢掉——作者在管理端看不到修订号也猜不到是类型问题
    it.each([
        ["字符串", "2026-09-07.1", "2026-09-07.1"],
        ["数字", 7, "7"],
        ["数字 0", 0, "0"],
        ["带空白的字符串", "  r1  ", "r1"],
    ])("revision 是%s → 归一成字符串带出", (_label, input, expected) => {
        expect(ok({ ...base(), revision: input }).revision).toBe(expected);
    });

    it.each([
        ["空字符串", ""],
        ["纯空白", "   "],
        ["布尔", true],
        ["对象", { v: 1 }],
        ["数组", [1]],
        ["NaN", Number.NaN],
    ])("revision 是%s → 丢弃(它只用于展示,宁可没有也不要一个说不清的值)", (_label, input) => {
        expect(ok({ ...base(), revision: input }).revision).toBeUndefined();
    });

    it("6.9 字段顺序不同、内容相同 → 指纹一致", () => {
        const a = ok({ manifestVersion: 1, name: "X", healthPath: "/h", entryType: "none" });
        const b = ok({ entryType: "none", healthPath: "/h", name: "X", manifestVersion: 1 });
        expect(fingerprint(a.declared)).toBe(fingerprint(b.declared));
    });

    it("6.9 嵌套对象的键序也不影响指纹", () => {
        const p1 = { partner: { purpose: "p", actions: { read: { source: "explicit" }, write: { source: "derived" } } } };
        const p2 = { partner: { actions: { write: { source: "derived" }, read: { source: "explicit" } }, purpose: "p" } };
        expect(fingerprint(ok({ ...base(), permissions: p1 }).declared)).toBe(
            fingerprint(ok({ ...base(), permissions: p2 }).declared),
        );
    });

    it("旧 apiPathPrefixes 只作为被忽略字段记录，不进入应用声明", () => {
        const parsed = parseManifest({ ...base(), apiPathPrefixes: ["/biz/order"] });
        expect(parsed.ok).toBe(true);
        if (parsed.ok) {
            expect(parsed.manifest.declared).not.toHaveProperty("apiPathPrefixes");
            expect(parsed.manifest.ignored).toEqual(expect.arrayContaining([
                expect.objectContaining({ field: "apiPathPrefixes" }),
            ]));
        }
    });

    // 这条走完整流水线,验的是 parseV1 已经把平台裁决字段滤掉了
    it("整条链路：平台改 sortOrder 不产生假变更", () => {
        const a = ok(base());
        const b = ok({ ...base(), sortOrder: 99, trustLevel: "first-party", parentKey: "g" });
        expect(fingerprint(a.declared)).toBe(fingerprint(b.declared));
    });

    // **上面那条不能验 fingerprint 自己**:它收到的是 parseV1 过滤后的 declared,
    // 所以哪怕 fingerprint 内部完全不过滤也照样绿(实测:把内部过滤换成
    // Object.assign 后 44 条全过,等于验了个空)。这条直接喂裸对象,
    // 让断言落到函数契约上——将来有人绕过 parse 直接调它,这道过滤才是唯一防线
    it("fingerprint 自己也过滤平台裁决字段（喂裸对象）", () => {
        expect(fingerprint({ name: "X", sortOrder: 99, trustLevel: "first-party", key: "other" })).toBe(
            fingerprint({ name: "X" }),
        );
    });

    it("fingerprint 忽略未知字段（协议外的键不影响判等）", () => {
        expect(fingerprint({ name: "X", somethingNew: 1 })).toBe(fingerprint({ name: "X" }));
    });

    it("空值归一：null / 空串 / 空数组 / 空对象 与「没写」等价", () => {
        const a = ok({ manifestVersion: 1, name: "X" });
        const b = ok({
            manifestVersion: 1,
            name: "X",
            menuTitle: "",
            menuIcon: null,
            permissions: {},
        });
        expect(fingerprint(a.declared)).toBe(fingerprint(b.declared));
    });

    it("字符串两端空白不构成变更", () => {
        const a = ok({ manifestVersion: 1, name: "X" });
        const b = ok({ manifestVersion: 1, name: "  X  " });
        expect(fingerprint(a.declared)).toBe(fingerprint(b.declared));
    });

    // source 参与指纹:显式改推导意味着语义确定性变了,是一次真实变更,应当留痕
    it("source 从 explicit 改 derived → 指纹变", () => {
        const a = ok({ ...base(), permissions: { partner: { actions: { read: { source: "explicit" } } } } });
        const b = ok({ ...base(), permissions: { partner: { actions: { read: { source: "derived" } } } } });
        expect(fingerprint(a.declared)).not.toBe(fingerprint(b.declared));
    });

    it("指纹是 64 位十六进制（SHA-256）", () => {
        expect(fingerprint(ok(base()).declared)).toMatch(/^[0-9a-f]{64}$/);
    });
});

describe("形状校验：读不懂的权限声明整份不生效", () => {
    // 半解析出来的动作集合会被当成"这个资源只有这些动作",
    // 而缺口① 展开通配时正是拿它当权威 —— 那时少一个动作就是静默收权
    it.each([
        ["permissions 不是对象", { permissions: [] }],
        ["资源定义不是对象", { permissions: { partner: "x" } }],
        ["缺 actions", { permissions: { partner: { purpose: "p" } } }],
        ["actions 为空", { permissions: { partner: { actions: {} } } }],
        ["动作名不合法", { permissions: { partner: { actions: { "Read!": { source: "explicit" } } } } }],
        ["source 缺失", { permissions: { partner: { actions: { read: {} } } } }],
        ["source 取值非法", { permissions: { partner: { actions: { read: { source: "guessed" } } } } }],
    ])("%s → 拒绝", (_label, patch) => {
        expect(parseManifest({ ...base(), ...patch }).ok).toBe(false);
    });

    it.each([[null], [undefined], [[]], ["not an object"], [42]])(
        "manifest 本身不是对象（%p）→ 拒绝",
        (raw) => {
            expect(parseManifest(raw).ok).toBe(false);
        },
    );
});

describe("Property 1: install 声明被正确识别并落入 declared（Requirement 1.1）", () => {
    // 任意合法 install 声明，嵌入合法 manifest 原始输入，应当被识别为
    // 自声明字段，原样落入 declared.install（不被裁决、不被丢弃）
    const arbInstall = fc.record(
        {
            required: fc.boolean(),
            version: fc.double({ noNaN: true, min: -1e9, max: 1e9 }),
        },
        { requiredKeys: ["required"] },
    );

    it("任意合法 install 声明 → declared.install 与输入深度相等", () => {
        fc.assert(
            fc.property(arbInstall, (install) => {
                const r = parseManifest({ ...base(), install });
                expect(r.ok).toBe(true);
                expect((r as Ok).manifest.declared.install).toEqual(install);
            }),
        );
    });
});

describe("install 形状校验：畸形输入整份不生效（Requirement 1.4）", () => {
    it.each([
        ["required 是字符串", { required: "true" }],
        ["required 是数字", { required: 1 }],
        ["required 是 null", { required: null }],
        ["required 是对象", { required: {} }],
        ["required 是数组", { required: [] }],
        ["required 缺失", {}],
    ])("%s → 拒绝且原因含 install.required", (_label, install) => {
        const r = fail({ ...base(), install });
        expect(r.reason).toContain("install.required");
    });

    it.each([
        ["version 是字符串", { required: true, version: "1" }],
        ["version 是对象", { required: true, version: {} }],
        ["version 是数组", { required: true, version: [] }],
    ])("%s → 拒绝且原因含 install.version", (_label, install) => {
        const r = fail({ ...base(), install });
        expect(r.reason).toContain("install.version");
    });

    it.each([
        ["install 本身是字符串", "yes"],
        ["install 本身是数字", 1],
        ["install 本身是 null", null],
        ["install 本身是数组", []],
    ])("%s → 拒绝且原因说明 install 必须是对象", (_label, install) => {
        expect(fail({ ...base(), install }).reason).toContain("install 必须是对象");
    });

    it("required=true 且 version 缺省 → 合法（version 可选）", () => {
        expect(ok({ ...base(), install: { required: true } }).declared.install).toEqual({ required: true });
    });
});

describe("Property 2: Desired_Install_State 判等只看 required，不看 version（Requirement 1.2）", () => {
    it("仅 version 不同（required 相同）→ installFingerprint 相等", () => {
        fc.assert(
            fc.property(
                fc.boolean(),
                fc.double({ noNaN: true, min: -1e9, max: 1e9 }),
                fc.double({ noNaN: true, min: -1e9, max: 1e9 }),
                (required, versionA, versionB) => {
                    const a = installFingerprint({ install: { required, version: versionA } });
                    const b = installFingerprint({ install: { required, version: versionB } });
                    expect(a).toBe(b);
                },
            ),
        );
    });

    it("required 不同 → installFingerprint 不相等（true vs false/未声明）", () => {
        fc.assert(
            fc.property(
                fc.double({ noNaN: true, min: -1e9, max: 1e9 }),
                fc.double({ noNaN: true, min: -1e9, max: 1e9 }),
                (versionA, versionB) => {
                    const a = installFingerprint({ install: { required: true, version: versionA } });
                    const b = installFingerprint({ install: { required: false, version: versionB } });
                    expect(a).not.toBe(b);
                    expect(b).toBeNull();
                },
            ),
        );
    });

    it("required=true 时指纹恒定（内容维度只剩 required 一项）", () => {
        expect(installFingerprint({ install: { required: true } })).toBe(
            installFingerprint({ install: { required: true, version: 999 } }),
        );
    });

    it("未声明 install → null", () => {
        expect(installFingerprint({})).toBeNull();
    });

    it("required=false → null（与未声明同义）", () => {
        expect(installFingerprint({ install: { required: false } })).toBeNull();
    });

    it("指纹是 64 位十六进制（SHA-256）", () => {
        expect(installFingerprint({ install: { required: true } })).toMatch(/^[0-9a-f]{64}$/);
    });
});

describe("permCodes 与入口权限归属校验", () => {
    it("接受合法 permCodes 并拒绝空数组/非法权限码/跨命名空间权限码", () => {
        const parsed = parseManifest({
            manifestVersion: 1,
            name: "Commerce",
            permCode: "order-service:order:read",
            permCodes: ["order-service:order:read", "order-service:product:read"],
        });
        expect(parsed.ok).toBe(true);
        expect((parsed as Extract<typeof parsed, { ok: true }>).manifest.declared.permCodes).toEqual([
            "order-service:order:read",
            "order-service:product:read",
        ]);
        expect(parseManifest({ manifestVersion: 1, permCodes: [] }).ok).toBe(false);
        expect(parseManifest({ manifestVersion: 1, permCodes: ["order-service:order:*"] }).ok).toBe(false);
        expect(validateOwnership("order-service", undefined, {
            permCode: "order-service:order:read",
            permCodes: ["other-service:order:read"],
        }).ok).toBe(false);
        expect(validateOwnership("order-service", undefined, {
            permCode: "other-service:order:read",
        }).ok).toBe(false);
    });
});
