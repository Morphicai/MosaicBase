/**
 * Feature: subapp-lifecycle-protocol, Property 9: upsert/remove 对命中
 * Builtin_Core_Service 的 key 一律拒绝且不产生写入（design.md
 * "Correctness Properties" 一节 Property 9，对应 Requirement 6.3）。
 *
 * *For any* 字符串 `key`：若 `key` 命中 `Builtin_Core_Service` 配置声明
 * 列表（四个固定值之一），*for any* 传入的 `entry` 内容（任意合法或
 * 不合法的 `ServiceEntry`），调用 `upsert(key, entry, by)` 或
 * `remove(key, by)` 都抛出 `BadRequestException`，且数据库中不产生任何
 * 新增/更新/删除；若 `key` 不命中该列表，则不受此拦截影响（结果由现有
 * 校验逻辑决定）。
 *
 * mock repository 与 service-registry.spec.ts 的 mkRepo 同构
 * (find/findOne 按 where 过滤)，额外在 save/create/remove 上做调用计数,
 * 用来断言"零数据库往返"(决策 5:拦截发生在任何数据库查询之前)。
 */
import fc from "fast-check";
import { BadRequestException } from "@nestjs/common";
import { ServiceRegistryService } from "../service-registry.service";
import { builtinCoreServices } from "../builtin-services.config";

const BUILTIN_KEYS = builtinCoreServices().map((c) => c.key);

const matches = (row: any, where: any) => !where || Object.entries(where).every(([k, v]) => row[k] === v);
const mkRepo = (r: any[] = []) => ({
    find: jest.fn().mockImplementation(async (opts?: any) => r.filter((row) => matches(row, opts?.where))),
    findOne: jest.fn().mockImplementation(async ({ where }: any) => r.find((row) => matches(row, where)) ?? null),
    save: jest.fn().mockImplementation(async (x: any) => x),
    insert: jest.fn().mockImplementation(async () => ({identifiers:[{id:1}]})),
    create: jest.fn((x: any) => x),
    remove: jest.fn(),
});
const mkEvents = () => ({ emit: jest.fn().mockResolvedValue({ id: 1 }) });
const svc = (repo: any) => new ServiceRegistryService(repo, mkEvents() as any);

/** 任意 ServiceEntry 内容(合法或不合法都无所谓——拦截不看内容) */
const arbitraryServiceEntry = () =>
    fc.record({
        name: fc.oneof(fc.string({ maxLength: 30 }), fc.constantFrom("")),
        baseUrl: fc.oneof(fc.constantFrom("http://x:1/api", "not-a-url", ""), fc.string({ maxLength: 30 })),
        entryType: fc.option(fc.constantFrom("none", "embed", "zone"), { nil: undefined }),
        trustLevel: fc.option(fc.constantFrom("first-party", "second-party", "third-party"), { nil: undefined }),
        grants: fc.option(fc.array(fc.string({ maxLength: 10 })), { nil: undefined }),
    });

/** 不命中内置列表的任意 key(与四个固定值不同) */
const arbitraryNonBuiltinKey = () =>
    fc.string({ minLength: 1, maxLength: 20 }).filter((s) => !BUILTIN_KEYS.includes(s));

describe("Feature: subapp-lifecycle-protocol, Property 9: upsert/remove 对命中 Builtin_Core_Service 的 key 一律拒绝且不产生写入", () => {
    it("命中内置 key 时,upsert/remove 均抛出 BadRequestException,且不产生任何数据库写入", async () => {
        await fc.assert(
            fc.asyncProperty(fc.constantFrom(...BUILTIN_KEYS), arbitraryServiceEntry(), async (key, entry) => {
                const repo = mkRepo();
                const s = svc(repo);

                await expect(s.upsert(key, entry as any, "tester", { expectedRevision: 0 })).rejects.toThrow(BadRequestException);
                await expect(s.remove(key, "tester", { expectedRevision: 0 })).rejects.toThrow(BadRequestException);

                // 零数据库往返:拦截在方法体第一行,任何数据库查询之前
                expect(repo.findOne).not.toHaveBeenCalled();
                expect(repo.find).not.toHaveBeenCalled();
                expect(repo.save).not.toHaveBeenCalled();
                expect(repo.remove).not.toHaveBeenCalled();
            }),
            { numRuns: 100 },
        );
    });

    it("命中内置 key 时,错误信息包含该 key 且说明由配置声明管理", async () => {
        await fc.assert(
            fc.asyncProperty(fc.constantFrom(...BUILTIN_KEYS), arbitraryServiceEntry(), async (key, entry) => {
                const s = svc(mkRepo());
                await expect(s.upsert(key, entry as any, "tester", { expectedRevision: 0 })).rejects.toThrow(
                    new RegExp(`${key}.*内置核心服务.*配置声明管理`),
                );
                await expect(s.remove(key, "tester", { expectedRevision: 0 })).rejects.toThrow(
                    new RegExp(`${key}.*内置核心服务.*配置声明管理`),
                );
            }),
            { numRuns: 100 },
        );
    });

    it("不命中内置列表的 key 不受此拦截影响(合法输入正常写入成功)", async () => {
        await fc.assert(
            fc.asyncProperty(
                arbitraryNonBuiltinKey().filter((k) => /^[a-z][a-z0-9-]{0,49}$/.test(k)),
                async (key) => {
                    const repo = mkRepo();
                    const s = svc(repo);
                    await expect(s.upsert(key, { name: "X", baseUrl: "http://x:1/api" }, "tester", { expectedRevision: 0 })).resolves.toHaveProperty("configurationRevision");
                    // 走到了既有校验/数据库逻辑,而不是被内置拦截短路掉
                    expect(repo.findOne).toHaveBeenCalled();
                },
            ),
            { numRuns: 50 },
        );
    });
});
