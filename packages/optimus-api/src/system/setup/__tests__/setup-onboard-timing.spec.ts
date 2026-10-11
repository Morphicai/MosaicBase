import "reflect-metadata";
import { SetupService } from "../setup.service";
import { builtinSubapps } from "../../service-ops/builtin-subapps.config";

/**
 * Feature: subapp-lifecycle-protocol, 任务 16.2: onboard 触发时机与响应体
 * 结构的单元测试（design.md Testing Strategy 单元测试对应 Requirement
 * 8.1, 8.3）。
 *
 * 覆盖两个场景（属性测试 16.1 覆盖"任意失败子集不影响返回结果"，本文件
 * 覆盖具体的边界场景）：
 * 1. best-effort 触发发生在 commitTransaction() 之后，且种子数据写入
 *    步骤失败时不会触发（Requirement 8.1）
 * 2. 返回结果 builtinSubapps 数组长度等于配置声明数量，每项包含
 *    key/status（Requirement 8.3）
 */
describe("Feature: subapp-lifecycle-protocol, onboard 触发时机与响应体结构", () => {
    beforeEach(() => {
        jest.spyOn(require("../../service-ops/builtin-subapps.config"), "builtinSubapps").mockReturnValue([
            { key: "audit-builtin", baseUrl: "http://audit.internal", scope: "audit", menuTitle: "Audit", permCodes: [], gatewayTargets: {} },
        ]);
    });
    afterEach(() => jest.restoreAllMocks());
    function mkQueryRunner() {
        return {
            isTransactionActive: true,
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
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any;
    }

    function mkService(overrides?: {
        queryRunner?: ReturnType<typeof mkQueryRunner>;
        databaseInitializer?: { initializeDatabase: jest.Mock };
        serviceRegistry?: { getRawByKey: jest.Mock };
        serviceManifest?: { fetchOne: jest.Mock };
        installReconciler?: { reconcileOne: jest.Mock };
    }) {
        const queryRunner = overrides?.queryRunner ?? mkQueryRunner();
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const connectionMock: any = { createQueryRunner: jest.fn().mockReturnValue(queryRunner) };
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const configServiceMock: any = { get: jest.fn().mockReturnValue("test-db") };
        const databaseInitializerMock =
            overrides?.databaseInitializer ??
            ({
            getInstallationState: jest.fn().mockResolvedValue(null),
            initializeDatabase: jest.fn().mockResolvedValue(undefined),
                currentSchemaVersion: "1.0.0",
                currentSeedVersion: "1.0.0",
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
            } as any);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const initializationGuardMock: any = { clearCache: jest.fn().mockResolvedValue(undefined) };
        const serviceRegistryMock =
            overrides?.serviceRegistry ??
            ({
                getRawByKey: jest.fn().mockImplementation(async (key: string) => ({
                    key,
                    baseUrl: `http://${key}.internal`,
                    manifest: null,
                    installStatus: "not_declared",
                    installFingerprint: null,
                })),
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
            } as any);
        const serviceManifestMock =
            overrides?.serviceManifest ??
            ({
                fetchOne: jest.fn().mockResolvedValue({ kind: "unchanged", fingerprint: "fp" }),
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
            } as any);
        const installReconcilerMock =
            overrides?.installReconciler ??
            ({
                reconcileOne: jest.fn().mockResolvedValue({ key: "x", status: "not_declared", triggered: false }),
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
            } as any);

        const service = new SetupService(
            connectionMock,
            configServiceMock,
            databaseInitializerMock,
            initializationGuardMock,
            serviceRegistryMock,
            serviceManifestMock,
            installReconcilerMock,
        );

        return { service, queryRunner, databaseInitializerMock, serviceRegistryMock, serviceManifestMock, installReconcilerMock };
    }

    const dto = { account: "onboardtiming", password: "password123" } as never;

    it("best-effort 触发发生在 commitTransaction() 之后", async () => {
        const callOrder: string[] = [];
        const queryRunner = mkQueryRunner();
        queryRunner.commitTransaction = jest.fn().mockImplementation(async () => {
            callOrder.push("commitTransaction");
        });

        const serviceManifestMock = {
            fetchOne: jest.fn().mockImplementation(async () => {
                callOrder.push("fetchOne");
                return { kind: "unchanged", fingerprint: "fp" };
            }),
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any;

        const { service } = mkService({ queryRunner, serviceManifest: serviceManifestMock });
        await service.initializeSystem(dto);

        const commitIdx = callOrder.indexOf("commitTransaction");
        const fetchIdx = callOrder.indexOf("fetchOne");
        expect(commitIdx).toBeGreaterThanOrEqual(0);
        expect(fetchIdx).toBeGreaterThan(commitIdx);
    });

    it("种子数据写入步骤失败时,best-effort 触发不会发生(Builtin_Subapp 相关方法调用次数为 0)", async () => {
        const databaseInitializerMock = {
            getInstallationState: jest.fn().mockResolvedValue(null),
            initializeDatabase: jest.fn().mockRejectedValue(new Error("模拟种子数据写入失败")),
            currentSchemaVersion: "1.0.0",
            currentSeedVersion: "1.0.0",
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any;
        const serviceRegistryMock = { getRawByKey: jest.fn() };
        const serviceManifestMock = { fetchOne: jest.fn() };
        const installReconcilerMock = { reconcileOne: jest.fn() };

        const { service, queryRunner } = mkService({
            databaseInitializer: databaseInitializerMock,
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            serviceRegistry: serviceRegistryMock as any,
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            serviceManifest: serviceManifestMock as any,
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            installReconciler: installReconcilerMock as any,
        });

        await expect(service.initializeSystem(dto)).rejects.toThrow();

        expect(queryRunner.commitTransaction).not.toHaveBeenCalled();
        expect(queryRunner.rollbackTransaction).toHaveBeenCalledTimes(1);
        expect(serviceRegistryMock.getRawByKey).not.toHaveBeenCalled();
        expect(serviceManifestMock.fetchOne).not.toHaveBeenCalled();
        expect(installReconcilerMock.reconcileOne).not.toHaveBeenCalled();
    });

    it("返回结果 builtinSubapps 数组长度等于配置声明数量,每项包含 key/status", async () => {
        const { service } = mkService();
        const result = await service.initializeSystem(dto);

        const expectedKeys = builtinSubapps().map((c) => c.key);
        expect(result.builtinSubapps).toHaveLength(expectedKeys.length);
        for (const entry of result.builtinSubapps) {
            expect(expectedKeys).toContain(entry.key);
            expect(["ok", "failed"]).toContain(entry.status);
        }
    });
});
