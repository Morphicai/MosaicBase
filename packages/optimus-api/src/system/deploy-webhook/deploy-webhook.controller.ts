import { Controller, Get, Query, HttpCode, HttpStatus, Logger, UnauthorizedException } from "@nestjs/common";
import { ApiExcludeController } from "@nestjs/swagger";
import { timingSafeEqual } from "node:crypto";
import { AllowAnonymous } from "../../shared/decorators/allow-anonymous.decorator";
import { DeployWebhookService } from "./deploy-webhook.service";

@ApiExcludeController()
@Controller("hooks")
export class DeployWebhookController {
    private readonly logger = new Logger(DeployWebhookController.name);

    /**
     * 密钥只从环境变量取,**没有默认值**。
     *
     * 这里原先硬编码成 `deploy2024`。这个端点是 `@AllowAnonymous("external")` 的 GET,
     * 所以那一行等于:任何拿到源码的人 `GET /api/hooks/deploy?secret=deploy2024`
     * 就能触发一次部署。仓库公开过一段时间,**旧值必须视为已泄露,不能沿用**。
     *
     * 没配 env 时不放行也不给默认值——一个"默认能用"的部署密钥迟早会被带上生产。
     */
    private readonly secret = process.env.DEPLOY_WEBHOOK_SECRET;

    constructor(private readonly deployWebhookService: DeployWebhookService) {}

    @Get("deploy")
    @HttpCode(HttpStatus.OK)
    @AllowAnonymous("external")
    async deploy(@Query("secret") secret: string) {
        this.logger.log("📨 收到部署请求");

        if (!this.verify(secret)) {
            // 不区分"没配密钥"和"密钥不对"——对外只有一种结果,
            // 否则等于告诉探测者"这台机器没设密钥,再试别的"
            this.logger.warn(
                this.secret
                    ? "❌ 秘钥验证失败"
                    : "❌ DEPLOY_WEBHOOK_SECRET 未配置,拒绝所有部署请求",
            );
            throw new UnauthorizedException("秘钥错误");
        }

        this.logger.log("✅ 秘钥验证通过");
        const result = await this.deployWebhookService.deploy();
        return {
            ...result,
            timestamp: new Date().toISOString(),
        };
    }

    /**
     * 定长比较,避免按字符提前返回泄露密钥长度与前缀。
     * `!==` 在这种"外部可无限次重试"的端点上是能被计时攻击利用的。
     */
    private verify(provided: unknown): boolean {
        if (!this.secret || typeof provided !== "string") return false;
        const a = Buffer.from(provided);
        const b = Buffer.from(this.secret);
        // timingSafeEqual 要求等长,长度本身不敏感(长度不同直接判否即可)
        return a.length === b.length && timingSafeEqual(a, b);
    }
}
