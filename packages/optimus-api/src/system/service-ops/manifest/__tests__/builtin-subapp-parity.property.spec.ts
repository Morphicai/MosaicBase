/**
 * Feature: subapp-lifecycle-protocol, Property 11: manifest/install
 * 处理流程的行为不依赖 key 是否命中 Builtin_Subapp 配置（design.md
 * "Correctness Properties" 一节 Property 11，对应 Requirement 7.3）。
 *
 * *For any* 两个服务行 a、b，若它们除 key 之外的全部字段（entryType、
 * manifestFetchedAt、installStatus、installFingerprint、manifest 内容等）
 * 完全相同，仅 key 不同且恰好一个命中 Builtin_Subapp 配置声明列表、另一个
 * 不命中，那么：
 * (1) fetchAll() 的查询谓词判断结果（谁被纳入这一轮批量拉取，
 *     `enabled=true AND (entryType IN (embed,zone) OR manifestFetchedAt
 *     IS NULL)`，与 service-manifest-fetch-scope.property.spec.ts / Property 7
 *     使用的同一条查询语句）对 a、b 完全相同；
 * (2) reconcileOne() 的触发判断结果（Property 3 的判断表：desiredFp===null
 *     不触发；in_progress 不触发；指纹相等不触发；否则触发）对 a、b 完全相同。
 *
 * 两条判断谓词都只读 entryType/enabled/manifestFetchedAt/installStatus/
 * manifestFingerprint/installFingerprint/manifest 这些字段，从不读 key
 * 本身去查 builtin-subapps.config.ts——这正是 Requirement 7.3 要求的
 * "manifest/install 处理流程不区分 Builtin_Subapp 与其它服务"。
 *
 * fetchAll 查询谓词部分复用 Property 7 的真实内存 SQLite + QueryBuilder
 * 方式（不 mock，验证 SQL 语义本身）；reconcileOne 部分复用 Property 3
 * 的 mock repo + mock fetch 方式（`service-install-reconciler.property.spec.ts`
 * 同构）。
 */
import "reflect-metadata";
import fc from "fast-check";
import { Brackets, createConnection } from "typeorm";
import { createDatabaseConfig } from "@mosaic-base/database-config";
import { ServiceRegistryEntity } from "../../service-registry.entity";
import { ServiceInstallReconcilerService } from "../../service-install-reconciler.service";
import { builtinSubapps } from "../../builtin-subapps.config";

// Exercise the reusable protocol with explicit fixtures; production business apps are deferred.
jest.mock("../../builtin-subapps.config", () => ({
    builtinSubapps: () => [
        { key: "audit-first", baseUrl: "http://first.internal", scope: "audit-first", gatewayTargets: {} },
        { key: "audit-second", baseUrl: "http://second.internal", scope: "audit-second", gatewayTargets: {} },
    ],
}));

const BUILTIN_SUBAPP_KEYS = builtinSubapps().map((s) => s.key);
const NON_BUILTIN_KEY = "third-party-widget";

/** 与 service-manifest.service.ts 的 fetchAll() 内部完全相同的查询语句(同 Property 7) */
async function fetchScope(repo: import("typeorm").Repository<ServiceRegistryEntity>) {
    return repo
        .createQueryBuilder("r")
        .where("r.enabled = :enabled", { enabled: true })
        .andWhere(
            new Brackets((qb) =>
                qb.where("r.entryType IN (:...types)", { types: ["embed", "zone"] }).orWhere("r.manifestFetchedAt IS NULL"),
            ),
        )
        .getMany();
}

/** reconcileOne() 的 mock repo(与 service-install-reconciler.property.spec.ts 的 mkRepo 同构) */
const mkReconcilerRepo = (row: any) => ({
    update: jest.fn().mockImplementation(async (_where: any, patch: Record<string, unknown>) => {
        Object.assign(row, patch);
        return { affected: 1 };
    }),
});

function stubFetch(impl: () => any) {
    (global as any).fetch = jest.fn().mockImplementation(() => Promise.resolve(impl()));
}
const httpRes = (status: number) => ({ ok: status >= 200 && status < 300, status });

/** 除 key 外全部字段任意但一致的一组"共享属性" */
const arbitrarySharedFields = () =>
    fc.record({
        entryType: fc.constantFrom("none", "embed", "zone"),
        enabled: fc.boolean(),
        hasFetchedBefore: fc.boolean(),
        installStatus: fc.constantFrom("not_declared", "pending", "in_progress", "installed", "failed"),
        desiredRequired: fc.boolean(), // manifest.install.required
        installFingerprint: fc.option(fc.string({ minLength: 1, maxLength: 10 }), { nil: null }),
    });

describe("Feature: subapp-lifecycle-protocol, Property 11: manifest/install 处理流程的行为不依赖 key 是否命中 Builtin_Subapp 配置", () => {
    let connectionCounter = 0;

    afterEach(() => {
        delete process.env.DATABASE_PROVIDER;
        delete process.env.SQLITE_DATABASE_PATH;
        delete (global as any).fetch;
    });

    it("fetchAll 查询谓词判断结果对 a(命中配置)、b(不命中)完全相同", async () => {
        await fc.assert(
            fc.asyncProperty(arbitrarySharedFields(), async (shared) => {
                process.env.DATABASE_PROVIDER = "sqlite";
                process.env.SQLITE_DATABASE_PATH = ":memory:";

                const connectionName = `builtin-subapp-parity-fetch-${connectionCounter++}`;
                const config = createDatabaseConfig({ entities: [ServiceRegistryEntity] });
                const connection = await createConnection({ ...config, name: connectionName } as never);

                try {
                    const repo = connection.getRepository(ServiceRegistryEntity);
                    const a = BUILTIN_SUBAPP_KEYS[0];
                    const b = NON_BUILTIN_KEY;

                    for (const key of [a, b]) {
                        await repo.insert({
                            key,
                            name: key,
                            baseUrl: "http://svc",
                            enabled: shared.enabled,
                            entryType: shared.entryType as "none" | "embed" | "zone",
                            manifestFetchedAt: shared.hasFetchedBefore ? new Date("2026-01-01T00:00:00Z") : null,
                        });
                    }

                    const actual = await fetchScope(repo);
                    const actualKeys = new Set(actual.map((r) => r.key));

                    // a、b 除 key 外字段完全相同 → 谓词结果对二者必须一致:
                    // 要么都被纳入,要么都不被纳入
                    expect(actualKeys.has(a)).toBe(actualKeys.has(b));
                } finally {
                    await connection.close();
                }
            }),
            { numRuns: 50 },
        );
    });

    it("reconcileOne 触发判断结果对 a(命中配置)、b(不命中)完全相同", async () => {
        await fc.assert(
            fc.asyncProperty(arbitrarySharedFields(), async (shared) => {
                const a = BUILTIN_SUBAPP_KEYS[1];
                const b = NON_BUILTIN_KEY;

                const mkRow = (key: string) =>
                    ({
                        key,
                        name: key,
                        baseUrl: "http://svc:8100",
                        enabled: shared.enabled,
                        entryType: shared.entryType,
                        manifest: shared.desiredRequired ? { install: { required: true } } : null,
                        installStatus: shared.installStatus,
                        installFingerprint: shared.installFingerprint,
                        installedAt: null,
                        installFailedAt: null,
                        installError: null,
                    }) as any;

                const rowA = mkRow(a);
                const rowB = mkRow(b);

                stubFetch(() => httpRes(200));
                const repoA = mkReconcilerRepo(rowA);
                await new ServiceInstallReconcilerService(repoA as any).reconcileOne(rowA);
                const triggeredA = (global as any).fetch.mock.calls.length > 0;

                stubFetch(() => httpRes(200));
                const repoB = mkReconcilerRepo(rowB);
                await new ServiceInstallReconcilerService(repoB as any).reconcileOne(rowB);
                const triggeredB = (global as any).fetch.mock.calls.length > 0;

                // key 不参与 reconcileOne() 的判断逻辑(只读 manifest/installStatus/
                // installFingerprint)——除 key 外字段相同,触发结果必须相同
                expect(triggeredA).toBe(triggeredB);
                expect(rowA.installStatus).toBe(rowB.installStatus);
            }),
            { numRuns: 100 },
        );
    });
});
