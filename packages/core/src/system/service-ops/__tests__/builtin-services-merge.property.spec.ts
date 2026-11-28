/**
 * Feature: subapp-lifecycle-protocol, Property 8: Builtin_Core_Service
 * 配置声明在合并视图中始终优先于同 key 数据库行（design.md "Correctness
 * Properties" 一节 Property 8，对应 Requirement 6.1, 6.2, 6.4）。
 *
 * *For any* `Builtin_Core_Service` 配置声明列表（固定四项）与*任意*
 * 数据库行集合（可能包含与配置声明同 key、字段值任意不同的行；可能
 * 完全不包含任何配置声明的 key；可能包含配置声明之外的其它 key），
 * `rows()` 合并后的结果满足：
 * (a) 每个配置声明的 key 在结果中出现且其字段值等于配置声明的值,
 *     与数据库中是否存在同 key 行、该行字段值是什么无关;
 * (b) 数据库中不与任何配置声明同 key 的行原样出现在结果中;
 * (c) 结果中每个 key 只出现一次。
 *
 * `rows()` 是 ServiceRegistryService 的私有方法,不直接可测——通过
 * `list()`(唯一透出全部字段、覆盖 rows() 逐行 toEntry() 转换的公开方法)
 * 间接验证合并语义,不 mock 内部实现细节。mock repository 与
 * `service-registry.spec.ts` 的 `mkRepo` 同构(find/findOne 按 where 过滤)。
 */
import fc from "fast-check";
import { ServiceRegistryService } from "../service-registry.service";
import { builtinCoreServices } from "../builtin-services.config";

const BUILTIN_KEYS = builtinCoreServices().map((c) => c.key);

const matches = (row: any, where: any) => !where || Object.entries(where).every(([k, v]) => row[k] === v);
const mkRepo = (r: any[]) => ({
    find: jest.fn().mockImplementation(async (opts?: any) => r.filter((row) => matches(row, opts?.where))),
    findOne: jest.fn().mockImplementation(async ({ where }: any) => r.find((row) => matches(row, where)) ?? null),
    save: jest.fn(),
    create: jest.fn((x: any) => x),
    remove: jest.fn(),
});
const mkEvents = () => ({ emit: jest.fn().mockResolvedValue({ id: 1 }) });
const svc = (dbRows: any[]) => new ServiceRegistryService(mkRepo(dbRows) as any, mkEvents() as any);

/** 任意数据库行:key 可能命中配置声明列表、可能是配置声明之外的其它 key */
const arbitraryDbRow = () =>
    fc.record({
        key: fc.oneof(fc.constantFrom(...BUILTIN_KEYS), fc.string({ minLength: 1, maxLength: 20 }).map((s) => `db-${s}`)),
        sortOrder: fc.integer({ min: -100, max: 100 }),
        id: fc.integer({ min: 1, max: 10_000 }),
        name: fc.string({ minLength: 1, maxLength: 30 }),
        baseUrl: fc.constantFrom("http://db-row-1", "http://db-row-2", "http://stale-value"),
        toolsPath: fc.option(fc.constantFrom("/some/tools/path"), { nil: undefined }),
        enabled: fc.boolean(),
    });

describe("Feature: subapp-lifecycle-protocol, Property 8: Builtin_Core_Service 配置声明在合并视图中始终优先于同 key 数据库行", () => {
    it("配置声明的四个 key 均出现且字段值等于配置声明值;数据库独有的 key 原样出现;每个 key 只出现一次", async () => {
        await fc.assert(
            fc.asyncProperty(fc.array(arbitraryDbRow(), { maxLength: 20 }), async (specs) => {
                // 同一批生成的 key 可能重复(mock repo 用 key 做 findOne 匹配,
                // 数据库层唯一索引本会拒绝重复——按 key 去重,保留最后一条,
                // 这不改变性质本身(性质是关于"任意数据库行集合",去重后仍然
                // 是一个合法的任意集合,且天然满足"key 互不相同"这一现实约束)
                const dedup = new Map<string, (typeof specs)[number]>();
                for (const s of specs) dedup.set(s.key, s);
                const dbRows = [...dedup.values()];

                const list = await svc(dbRows).list();

                // (a) 配置声明的四个 key 均出现,字段值等于配置声明值——
                // 不受数据库中是否存在同 key 行、该行字段值是什么影响
                for (const cfg of builtinCoreServices()) {
                    const found = list.find((r) => r.key === cfg.key);
                    expect(found).toBeTruthy();
                    expect(found!.name).toBe(cfg.name);
                    expect(found!.baseUrl).toBe(cfg.baseUrl);
                    expect(found!.toolsPath).toBe(cfg.toolsPath);
                    expect(found!.sortOrder).toBe(cfg.sortOrder);
                }

                // (b) 数据库独有的 key(不在配置声明列表里)原样出现
                const dbOnly = dbRows.filter((r) => !BUILTIN_KEYS.includes(r.key));
                for (const row of dbOnly) {
                    const found = list.find((r) => r.key === row.key);
                    expect(found).toBeTruthy();
                    expect(found!.name).toBe(row.name);
                    expect(found!.baseUrl).toBe(row.baseUrl);
                }

                // (c) 结果中每个 key 只出现一次
                const keys = list.map((r) => r.key);
                expect(new Set(keys).size).toBe(keys.length);
            }),
            { numRuns: 100 },
        );
    });
});
