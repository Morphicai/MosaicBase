import { Test, TestingModule } from "@nestjs/testing";
import { getRepositoryToken } from "@nestjs/typeorm";
import { Repository } from "typeorm";
import { InstallController } from "./install.controller";
import { ServiceInstallEntity } from "./entities/service-install.entity";

/**
 * subapp-lifecycle-protocol 的 install 端点(Requirement 4.2:幂等,多次
 * 调用不产生副作用或报错)。只测幂等语义本身,不测真实数据库驱动——
 * 具体驱动的重复键 code 差异已经在真实环境验证过(better-sqlite3 是
 * SQLITE_CONSTRAINT_PRIMARYKEY,不是想当然的 SQLITE_CONSTRAINT)。
 *
 * 与 packages/marketing-service/src/install/install.controller.spec.ts 逐字节相同——
 * install.controller.ts 本身除了 SELF_KEY 常量值外逐字节相同(两个子应用
 * 遵循同一份最小协议实现,没有可断言的服务身份差异),这份测试同样没有分叉的
 * 理由。改这份测试时记得同步改另一份，改到出现真实差异那天再拆开各自维护。
 */
describe("InstallController", () => {
    let controller: InstallController;
    let repo: Repository<ServiceInstallEntity>;

    const mkRepo = () => ({ insert: jest.fn() });

    beforeEach(async () => {
        const module: TestingModule = await Test.createTestingModule({
            controllers: [InstallController],
            providers: [{ provide: getRepositoryToken(ServiceInstallEntity), useValue: mkRepo() }],
        }).compile();

        controller = module.get<InstallController>(InstallController);
        repo = module.get(getRepositoryToken(ServiceInstallEntity));
    });

    it("首次调用:insert 成功,返回 { ok: true }", async () => {
        (repo.insert as jest.Mock).mockResolvedValue({});
        const result = await controller.install();
        expect(result).toEqual({ ok: true });
        expect(repo.insert).toHaveBeenCalledTimes(1);
    });

    it.each([
        ["better-sqlite3 主键冲突", { code: "SQLITE_CONSTRAINT_PRIMARYKEY" }],
        ["better-sqlite3 唯一索引冲突", { code: "SQLITE_CONSTRAINT_UNIQUE" }],
        ["mysql2 重复键", { code: "ER_DUP_ENTRY" }],
        ["postgres unique_violation", { code: "23505" }],
    ])("重复调用产生的重复键错误(%s)被吞掉,仍返回 { ok: true }", async (_label, error) => {
        (repo.insert as jest.Mock).mockRejectedValue(error);
        const result = await controller.install();
        expect(result).toEqual({ ok: true });
    });

    it("非重复键异常(如数据库连不上)正常抛出,不被误吞", async () => {
        (repo.insert as jest.Mock).mockRejectedValue({ code: "ECONNREFUSED", message: "connect failed" });
        await expect(controller.install()).rejects.toMatchObject({ code: "ECONNREFUSED" });
    });

    it("code 为 undefined(非驱动错误)时不被误判为重复键,照常抛出", async () => {
        const genericError = new Error("unexpected");
        (repo.insert as jest.Mock).mockRejectedValue(genericError);
        await expect(controller.install()).rejects.toThrow("unexpected");
    });
});
