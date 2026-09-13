/**
 * 部署 webhook 的密钥校验。
 *
 * 为什么这个端点值得单独测:它是 `@AllowAnonymous("external")` 的 **GET**,也就是说
 * 一个 URL 就能触发部署。密钥曾经硬编码成 `deploy2024` 写在源码里,而仓库
 * 有过公开期——那段时间任何人 `GET /api/hooks/deploy?secret=deploy2024`
 * 就能部署一次。
 *
 * 改成读环境变量之后,真正要钉住的是**未配置时的行为**:那是最容易写反的一处,
 * 而写反的后果是"谁都能部署",且不会有任何报错。
 */
import { UnauthorizedException } from "@nestjs/common";
import { DeployWebhookController } from "../deploy-webhook.controller";

describe("DeployWebhookController 密钥校验", () => {
    const ORIGINAL = process.env.DEPLOY_WEBHOOK_SECRET;

    /** deploy() 真跑起来会执行 git pull + 重启,必须打桩 */
    const svc = { deploy: jest.fn() } as any;

    /**
     * 密钥在**构造时**读进实例字段,所以每个用例要在设好 env 之后再 new。
     * 复用同一个实例会让"改了 env 却没生效"的错误被测试掩盖。
     */
    const make = (secret?: string) => {
        if (secret === undefined) delete process.env.DEPLOY_WEBHOOK_SECRET;
        else process.env.DEPLOY_WEBHOOK_SECRET = secret;
        return new DeployWebhookController(svc);
    };

    beforeEach(() => {
        jest.clearAllMocks();
        svc.deploy.mockResolvedValue({ ok: true });
    });

    afterAll(() => {
        if (ORIGINAL === undefined) delete process.env.DEPLOY_WEBHOOK_SECRET;
        else process.env.DEPLOY_WEBHOOK_SECRET = ORIGINAL;
    });

    it("密钥正确时放行并真的调用部署", async () => {
        const c = make("s3cr3t-value");
        await expect(c.deploy("s3cr3t-value")).resolves.toMatchObject({ ok: true });
        expect(svc.deploy).toHaveBeenCalledTimes(1);
    });

    it("密钥错误时 401,且不触发部署", async () => {
        const c = make("s3cr3t-value");
        await expect(c.deploy("wrong")).rejects.toThrow(UnauthorizedException);
        expect(svc.deploy).not.toHaveBeenCalled();
    });

    // 这条是本文件存在的主要理由。写反了就是"谁都能部署"。
    it("未配置 DEPLOY_WEBHOOK_SECRET 时一律拒绝——不是一律放行", async () => {
        const c = make(undefined);
        for (const attempt of ["", "deploy2024", "anything", undefined as any]) {
            await expect(c.deploy(attempt)).rejects.toThrow(UnauthorizedException);
        }
        expect(svc.deploy).not.toHaveBeenCalled();
    });

    // 空字符串配置等价于没配。否则 `DEPLOY_WEBHOOK_SECRET=` 这种写法
    // 会变成"传空 secret 即可部署",比没配还糟
    it("密钥配成空串时也一律拒绝", async () => {
        const c = make("");
        await expect(c.deploy("")).rejects.toThrow(UnauthorizedException);
        expect(svc.deploy).not.toHaveBeenCalled();
    });

    // 旧值已经在公开期泄露,必须确认它不再是有效密钥
    it("泄露过的旧值 deploy2024 在未配置时不再有效", async () => {
        const c = make(undefined);
        await expect(c.deploy("deploy2024")).rejects.toThrow(UnauthorizedException);
    });

    // 非字符串入参(?secret 缺失、或被塞成数组)不能绕过校验
    it("非字符串入参不放行", async () => {
        const c = make("s3cr3t-value");
        for (const bad of [undefined, null, 123, ["s3cr3t-value"], {}] as any[]) {
            await expect(c.deploy(bad)).rejects.toThrow(UnauthorizedException);
        }
        expect(svc.deploy).not.toHaveBeenCalled();
    });

    // 长度不同的输入不能让 timingSafeEqual 抛错——抛错会变成 500,
    // 而 500 和 401 对探测者来说是两个不同的信号
    it("长度不同的密钥安静地判否,不抛非 401 异常", async () => {
        const c = make("s3cr3t-value");
        await expect(c.deploy("s")).rejects.toThrow(UnauthorizedException);
        await expect(c.deploy("s3cr3t-value-plus-more")).rejects.toThrow(UnauthorizedException);
    });
});
