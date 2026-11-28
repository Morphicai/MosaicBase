import "reflect-metadata";
import fc from "fast-check";
import { SetupService } from "../setup.service";
import { builtinSubapps } from "../../service-ops/builtin-subapps.config";

// Exercise the reusable protocol with explicit fixtures; production business apps are deferred.
jest.mock("../../service-ops/builtin-subapps.config", () => ({
    builtinSubapps: () => [
        { key: "audit-first", baseUrl: "http://first.internal", scope: "audit-first", gatewayTargets: {} },
        { key: "audit-second", baseUrl: "http://second.internal", scope: "audit-second", gatewayTargets: {} },
    ],
}));

/**
 * Feature: subapp-lifecycle-protocol, Property 12: onboard 阶段
 * best-effort 触发失败不影响 initializeSystem 的返回结果（design.md
 * "Correctness Properties" 一节 Property 12，对应 Requirement 8.1, 8.2,
 * 8.3）。
 *
 * *For any* best-effort 触发阶段（对每个已自动登记的 `Builtin_Subapp`
 * 执行同步拉取+安装判断）中任意子集的调用抛出任意异常（模拟网络不可达/
 * 超时/非预期错误），`SetupService.initializeSystem()` 在事务已提交
 * （种子数据写入与管理员账号创建均已成功）的前提下，最终都正常返回
 * （不抛出异常、不触发事务回滚），且返回结果中每个 `Builtin_Subapp`
 * 对应的处理结果摘要，抛出异常的那些标记为失败、其余标记为成功。
 *
 * === 测试基建选择 ===
 *
 * mock `QueryRunner`/`Connection`/`ConfigService`/`DatabaseInitializerService`/
 * `InitializationGuard`/`ServiceRegistryService`/`ServiceManifestService`/
 * `ServiceInstallReconcilerService`，不需要真实数据库连接——本属性测试
 * 只验证 onboard 阶段的异常隔离与返回结果结构，事务提交本身（commit 是否
 * 真的发生）由 mock 的 `queryRunner.commitTransaction` 调用次数断言，不
 * 依赖真实 SQL 执行（与 design.md Testing Strategy 对 Property 12 的测试
 * 基建选择一致："用 mock QueryRunner/ServiceRegistryService 验证调用顺序
 * 与异常隔离，不需要真实数据库连接"）。
 *
 * === 失败注入方式 ===
 *
 * 对显式配置的两项测试 fixture，为每一项生成一个"是否抛异常"的布尔值，抛异常
 * 时 `serviceManifest.fetchOne()` 抛出一个任意错误消息（模拟网络不可达/
 * 超时/非预期错误），不抛异常时正常返回 `unchanged`——因为 `reconcileOne`
 * 只在 `fetchOne` 成功（`applied`/`unchanged`）时才被调用，`fetchOne`
 * 本身抛异常已经足够覆盖 Property 12 描述的"任意子集的调用抛出任意异常"
 * 这一异常来源，不需要额外在 `getRawByKey`/`reconcileOne` 也分别注入
 * 失败——`onboardBuiltinSubapps()` 对每一项都是同一个 try/catch 包裹，
 * 异常来源于调用链上的哪一环并不影响"该项被标记为失败"这一结果。
 */
describe("Feature: subapp-lifecycle-protocol, Property 12: onboard 阶段 best-effort 触发失败不影响 initializeSystem 的返回结果", () => {
    const BUILTIN_KEYS = builtinSubapps().map((c) => c.key);

    /** 每个 Builtin_Subapp key → 是否在本轮抛出异常 的任意组合 */
    const arbitraryFailureMap = () =>
        fc.tuple(...BUILTIN_KEYS.map(() => fc.boolean())).map((flags): Record<string, boolean> => {
            const full: Record<string, boolean> = {};
            BUILTIN_KEYS.forEach((key, i) => {
                full[key] = flags[i];
            });
            return full;
        });

    function makeService(failureMap: Record<string, boolean>, failureReason: string) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const queryRunner: any = {
            startTransaction: jest.fn().mockResolvedValue(undefined),
            commitTransaction: jest.fn().mockResolvedValue(undefined),
            rollbackTransaction: jest.fn().mockResolvedValue(undefined),
            release: jest.fn().mockResolvedValue(undefined),
            manager: {
                findOne: jest.fn().mockResolvedValue({ id: "1" }),
                insert: jest.fn().mockResolvedValue({ identifiers: [{ id: 1 }] }),
                save: jest.fn().mockResolvedValue(undefined),
                update: jest.fn().mockResolvedValue(undefined),
                createQueryBuilder: jest.fn().mockReturnValue({
                    select: jest.fn().mockReturnThis(),
                    from: jest.fn().mockReturnThis(),
                    where: jest.fn().mockReturnThis(),
                    getRawOne: jest.fn().mockResolvedValue(null),
                }),
            },
        };
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const connectionMock: any = { createQueryRunner: jest.fn().mockReturnValue(queryRunner) };
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const configServiceMock: any = { get: jest.fn().mockReturnValue("test-db") };
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const databaseInitializerMock: any = {
            getInstallationState: jest.fn().mockResolvedValue(null),
            initializeDatabase: jest.fn().mockResolvedValue(undefined),
            currentSchemaVersion: "1.0.0",
            currentSeedVersion: "1.0.0",
        };
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const initializationGuardMock: any = { clearCache: jest.fn().mockResolvedValue(undefined) };
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const serviceRegistryMock: any = {
            getRawByKey: jest.fn().mockImplementation(async (key: string) => ({
                key,
                baseUrl: `http://${key}.internal`,
                manifest: null,
                installStatus: "not_declared",
                installFingerprint: null,
            })),
        };
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const serviceManifestMock: any = {
            fetchOne: jest.fn().mockImplementation(async (row: { key: string }) => {
                if (failureMap[row.key]) throw new Error(failureReason);
                return { kind: "unchanged", fingerprint: "fp" };
            }),
        };
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const installReconcilerMock: any = {
            reconcileOne: jest.fn().mockResolvedValue({ key: "x", status: "not_declared", triggered: false }),
        };

        const service = new SetupService(
            connectionMock,
            configServiceMock,
            databaseInitializerMock,
            initializationGuardMock,
            serviceRegistryMock,
            serviceManifestMock,
            installReconcilerMock,
        );

        // createAdminUser/setSystemInfo/recordInitializationInfo 内部直接用
        // queryRunner.manager 的方法,上面的 mock 已经覆盖(findOne 返回一个
        // 假管理员角色行,insert/update 都成功),不需要再替换这三个私有方法。
        return { service, queryRunner };
    }

    it("任意子集的 Builtin_Subapp 处理抛出任意异常,initializeSystem 仍正常返回,不回滚,且逐项标记成功/失败", async () => {
        await fc.assert(
            fc.asyncProperty(arbitraryFailureMap(), fc.string({ minLength: 1, maxLength: 50 }), async (failureMap, failureReason) => {
                const { service, queryRunner } = makeService(failureMap, failureReason);

                const dto = { account: "onboardtest", password: "password123" } as never;

                let result: { builtinSubapps: Array<{ key: string; status: string }> } | undefined;
                let threw = false;
                try {
                    result = await service.initializeSystem(dto);
                } catch {
                    threw = true;
                }

                // 不抛出异常,不触发回滚——事务已经在 best-effort 步骤之前提交
                expect(threw).toBe(false);
                expect(queryRunner.commitTransaction).toHaveBeenCalledTimes(1);
                expect(queryRunner.rollbackTransaction).not.toHaveBeenCalled();

                // 返回结果里每个 Builtin_Subapp 都有摘要,且成功/失败标记与
                // 失败注入完全对应
                expect(result).toBeDefined();
                expect(result!.builtinSubapps).toHaveLength(BUILTIN_KEYS.length);
                for (const key of BUILTIN_KEYS) {
                    const entry = result!.builtinSubapps.find((r) => r.key === key);
                    expect(entry).toBeDefined();
                    expect(entry!.status).toBe(failureMap[key] ? "failed" : "ok");
                }
            }),
            { numRuns: 100 },
        );
    });
});
