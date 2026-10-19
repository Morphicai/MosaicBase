/**
 * POST /system/services/:key/install/retry 单测(缺口2 修复:手动立即重装)。
 *
 * mock `registry`/`reconciler`,只钉住 `ServiceOpsController.retryInstall()`
 * 自己的编排逻辑——`reconciler.reconcileOne({force:true})` 的短路判断表已经
 * 在 service-install-reconciler.property.spec.ts 里钉住,这里不重复。
 */
import { BadRequestException, NotFoundException } from "@nestjs/common";
import { ServiceOpsController } from "../service-ops.controller";

const mkController = (opts: { row?: any; installOutcome?: any }) => {
    const registry = { getRawByKey: jest.fn().mockResolvedValue(opts.row ?? null) };
    const reconciler = { reconcileOne: jest.fn().mockResolvedValue(opts.installOutcome ?? { key: "svc", status: "installed", triggered: true }) };
    const controller = new ServiceOpsController(
        {} as any, // events,retryInstall() 不用
        {} as any, // probe,retryInstall() 不用
        registry as any,
        {} as any, // manifests,retryInstall() 不用
        reconciler as any,
        {} as any, // applications, retryInstall() 不用
    );
    return { controller, registry, reconciler };
};

describe("POST /system/services/:key/install/retry", () => {
    it("服务不在目录中 → 404 NotFoundException,不调用 reconciler", async () => {
        const { controller, reconciler } = mkController({ row: null });
        await expect(controller.retryInstall("missing")).rejects.toThrow(NotFoundException);
        expect(reconciler.reconcileOne).not.toHaveBeenCalled();
    });

    it.each(["not_declared", "pending", "in_progress", "installed"])(
        "installStatus=%s(非 failed) → 400 BadRequestException,不调用 reconciler",
        async (installStatus) => {
            const { controller, reconciler } = mkController({ row: { key: "svc", installStatus } });
            await expect(controller.retryInstall("svc")).rejects.toThrow(BadRequestException);
            expect(reconciler.reconcileOne).not.toHaveBeenCalled();
        },
    );

    it("installStatus=failed → 调用 reconciler.reconcileOne(row, {force:true}),返回其结果", async () => {
        const row = { key: "svc", installStatus: "failed" };
        const { controller, reconciler } = mkController({
            row,
            installOutcome: { key: "svc", status: "installed", triggered: true },
        });
        const result: any = await controller.retryInstall("svc");
        expect(reconciler.reconcileOne).toHaveBeenCalledWith(row, { force: true });
        expect(result.data).toEqual({ key: "svc", status: "installed", triggered: true });
    });
});
