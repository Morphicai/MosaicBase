/**
 * Feature: subapp-lifecycle-protocol, Property 10: Builtin_Subapp 自动
 * 登记对已存在行只读不写，对不存在行插入初始状态（design.md
 * "Correctness Properties" 一节 Property 10，对应 Requirement 7.1, 7.2）。
 *
 * *For any* `Builtin_Subapp` 配置声明列表（固定两项）与*任意*"数据库
 * 当前已存在哪些 key"的集合，调用 `ensureBuiltinSubappsRegistered()`
 * 之后：
 * (a) 对配置声明中 key 已存在于数据库的项，该行更新前后的全部字段值
 *     （含 manifest 与 install 相关观测字段）完全相同；
 * (b) 对配置声明中 key 不存在于数据库的项，数据库中新增一行，
 *     enabled = true，entryType/scope/menuTitle/menuIcon/permCode/
 *     permCodes/gatewayTargets 取自 `builtinSubapps()` 声明的初始值
 *     （2026-09-21 修复：不再是硬编码的空占位，见 builtin-subapps.config.ts
 *     头注释——内置服务的 Gateway scope 在写代码时就已确定，不应该要求
 *     管理员在全新环境走完 setup 后还要手动登记一次才能让菜单出现），
 *     且全部 manifest 与 install 相关观测字段仍为初始空值；
 * (c) 数据库中原本存在、且不属于配置声明列表的行不受影响。
 *
 * mock repository 与 builtin-services-merge.property.spec.ts、
 * builtin-services-write-guard.property.spec.ts 的 mkRepo 同构
 * (find/findOne 按 where 过滤,save/create 落回内存数组模拟真实插入)。
 */
import fc from "fast-check";
import { ServiceRegistryService } from "../service-registry.service";
import { builtinSubapps } from "../builtin-subapps.config";

const BUILTIN_SUBAPP_KEYS = builtinSubapps().map((s) => s.key);

const matches = (row: any, where: any) => !where || Object.entries(where).every(([k, v]) => row[k] === v);

/** save()/create() 落回同一个内存数组,模拟真实插入——用于断言"新增了一行" */
const mkRepo = (r: any[]) => ({
    find: jest.fn().mockImplementation(async (opts?: any) => r.filter((row) => matches(row, opts?.where))),
    findOne: jest.fn().mockImplementation(async ({ where }: any) => r.find((row) => matches(row, where)) ?? null),
    create: jest.fn((x: any) => ({ ...x })),
    save: jest.fn().mockImplementation(async (row: any) => {
        r.push(row);
        return row;
    }),
    remove: jest.fn(),
});
const mkEvents = () => ({ emit: jest.fn().mockResolvedValue({ id: 1 }) });
const svc = (repo: any) => new ServiceRegistryService(repo as any, mkEvents() as any);

/** 已存在行:任意观测状态组合(installStatus/installFingerprint/manifest 等) */
const arbitraryExistingRow = (key: string) =>
    fc.record({
        key: fc.constantFrom(key),
        id: fc.integer({ min: 1, max: 10_000 }),
        name: fc.string({ minLength: 1, maxLength: 30 }),
        baseUrl: fc.constantFrom("http://existing-1", "http://existing-2"),
        enabled: fc.boolean(),
        entryType: fc.constantFrom("none", "embed", "zone"),
        installStatus: fc.constantFrom("not_declared", "pending", "in_progress", "installed", "failed"),
        installFingerprint: fc.option(fc.string({ minLength: 1, maxLength: 20 }), { nil: null }),
        manifest: fc.option(fc.constantFrom({ permissions: {} }), { nil: null }),
        manifestFingerprint: fc.option(fc.string({ minLength: 1, maxLength: 20 }), { nil: null }),
    });

/** 数据库里另外一批不属于 Builtin_Subapp 配置声明列表的行 */
const arbitraryUnrelatedRow = () =>
    fc.record({
        key: fc.string({ minLength: 1, maxLength: 20 }).map((s) => `other-${s}`),
        id: fc.integer({ min: 1, max: 10_000 }),
        name: fc.string({ minLength: 1, maxLength: 30 }),
        baseUrl: fc.constantFrom("http://unrelated"),
        enabled: fc.boolean(),
        entryType: fc.constantFrom("none", "embed", "zone"),
        installStatus: fc.constantFrom("not_declared", "installed"),
    });

describe("Feature: subapp-lifecycle-protocol, Property 10: Builtin_Subapp 自动登记对已存在行只读不写，对不存在行插入初始状态", () => {
    it("已存在项字段不变,不存在项插入初始状态,不相关行不受影响", async () => {
        await fc.assert(
            fc.asyncProperty(
                fc.subarray(BUILTIN_SUBAPP_KEYS),
                fc.array(arbitraryUnrelatedRow(), { maxLength: 5 }),
                async (preExistingKeys, unrelatedSpecs) => {
                    // 同一批生成的 unrelated key 可能重复——按 key 去重(与其它同构
                    // property spec 的取舍一致,性质是关于"任意数据库行集合",去重
                    // 后仍然是一个合法的任意集合)
                    const dedupUnrelated = new Map<string, (typeof unrelatedSpecs)[number]>();
                    for (const s of unrelatedSpecs) dedupUnrelated.set(s.key, s);
                    const unrelatedRows = [...dedupUnrelated.values()];

                    const existingRows: any[] = [];
                    for (const key of preExistingKeys) {
                        const sample = fc.sample(arbitraryExistingRow(key), 1)[0];
                        existingRows.push(sample);
                    }

                    const db = [...existingRows, ...unrelatedRows];
                    // 快照:更新前的全部字段值(深拷贝,避免引用被后续 save() 意外修改所污染)
                    const before = new Map(db.map((row) => [row.key, { ...row }]));

                    const repo = mkRepo(db);
                    await svc(repo).ensureBuiltinSubappsRegistered();

                    // (a) 已存在项:更新前后全部字段值完全相同
                    for (const key of preExistingKeys) {
                        const row = db.find((r) => r.key === key);
                        expect(row).toEqual(before.get(key));
                    }

                    // (b) 不存在项:新增一行,enabled=true,entryType/scope/
                    // menuTitle/menuIcon/permCode/permCodes/gatewayTargets
                    // 取自 builtinSubapps() 声明值,观测字段(manifest/install)
                    // 仍为初始空值
                    for (const cfg of builtinSubapps().filter((s) => !preExistingKeys.includes(s.key))) {
                        const row = db.find((r) => r.key === cfg.key);
                        expect(row).toBeTruthy();
                        expect(row.enabled).toBe(true);
                        expect(row.entryType).toBe("embed");
                        expect(row.scope).toBe(cfg.scope);
                        expect(row.menuTitle).toBe(cfg.menuTitle);
                        expect(row.menuIcon).toBe(cfg.menuIcon);
                        expect(row.permCode).toBe(cfg.permCode);
                        expect(row.permCodes).toEqual(cfg.permCodes);
                        expect(row.gatewayTargets).toEqual(cfg.gatewayTargets);
                        expect(row.baseUrl).toBe(cfg.baseUrl);
                        expect(row.trustLevel).toBe("first-party");
                        expect(row.installStatus ?? "not_declared").toBe("not_declared");
                        expect(row.manifest ?? null).toBeNull();
                        expect(row.manifestFingerprint ?? null).toBeNull();
                        expect(row.installFingerprint ?? null).toBeNull();
                    }

                    // (c) 不属于配置声明列表的行不受影响
                    for (const row of unrelatedRows) {
                        expect(row).toEqual(before.get(row.key));
                    }

                    // 数据库中恰好只多出"不存在项"对应的行,不多不少
                    const expectedKeys = new Set([
                        ...preExistingKeys,
                        ...unrelatedRows.map((r) => r.key),
                        ...BUILTIN_SUBAPP_KEYS,
                    ]);
                    expect(new Set(db.map((r) => r.key))).toEqual(expectedKeys);
                },
            ),
            { numRuns: 100 },
        );
    });
});
