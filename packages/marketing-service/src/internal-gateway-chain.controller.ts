import { Controller, Get, Req } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { MosaicServerSdk, MosaicServiceClient } from "@mosaic-base/server-sdk";
import { RequireGrant, ServiceAuth } from "./shared/decorators/auth.decorators";
import { ResultData } from "./shared/utils/result";

/** 仅用于验证跨服务链路：marketing-service → partner-service(points)。不执行业务写入。 */
@ApiTags("营销服务间调用")
@ApiBearerAuth()
@Controller()
export class InternalGatewayChainController {
    private readonly client: MosaicServiceClient;

    constructor(config: ConfigService) {
        const gatewayUrl = (config.get<string>("MOSAIC_GATEWAY_URL") || config.get<string>("MOSAIC_API_URL") || "http://localhost:8084")
            .replace(/\/api\/?$/, "")
            .replace(/\/$/, "");
        const sdk = new MosaicServerSdk({
            baseUrl: `${gatewayUrl}/api`,
            serviceKey: config.get<string>("MOSAIC_SERVICE_KEY") || "marketing-service",
            serviceIdentitySecret: config.get<string>("SERVICE_IDENTITY_SECRET") || config.get<string>("SERVICE_TOKEN_SECRET"),
        });
        this.client = new MosaicServiceClient({ gatewayUrl, sdk });
    }

    @Get("chain-check")
    @ServiceAuth()
    @RequireGrant("points:grant")
    @ApiOperation({ summary: "验证 Gateway → marketing → points 调用链" })
    async check(@Req() req: any): Promise<ResultData> {
        const requestId = String(req.headers["x-mosaic-request-id"] || req.headers["x-request-id"] || "");
        const traceparent = typeof req.headers.traceparent === "string" ? req.headers.traceparent : undefined;
        const result = await this.client.call({
            targetServiceKey: "partner-service",
            scope: "partner",
            path: "/service-check",
            method: "GET",
            requestId: requestId || undefined,
            traceparent,
        });
        return ResultData.ok({ marketing: true, points: result.data, requestId: result.requestId });
    }
}
